import { and, eq, getTableColumns, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "../../drizzle/db";
import { inventoryListings, inventorySources, type InventorySource } from "@shared/schema";
import { MATCHABLE_INVENTORY_STATUSES, isMatchableInventoryStatus, type InventoryListingStatus } from "@shared/inventory/inventoryListingSchema";
import { sheetMappingSchema } from "@shared/inventory/googleSheetsInventory";
import { SHEETS_SYNC_INTERVAL_MS, sheetsInventoryIsFresh, type SheetsInventorySyncView, type SheetsSyncAction } from "@shared/inventory/googleSheetsSync";
import { getInboxWorkspaceAccess } from "../inboxWorkspaceAccess";
import { isEncrypted } from "../userTwilio";
import { canManageSheets, sheetsWorkspaceRestriction } from "./googleSheetsAccess";
import { decryptSourceCredentials, getInventorySourceByProvider, listingRowFromNormalized } from "./inventoryDb";
import { getInventoryProviderAdapter } from "./inventoryProviderRegistry";
import {
  newSheetsSecret, SheetsError, sheetsOAuthReady, sheetsToken, type SheetsDataset,
} from "./providers/googleSheetsInventoryAdapter";

const provider = "google_sheets";
const claimDurationMs = 3 * 60_000;
const maxConcurrent = 2;

type SyncConfig = {
  mode: "inactive" | "active" | "paused";
  next?: string;
  run?: string;
  failures?: number;
  lastSuccess?: string;
};
type Config = {
  grant?: string;
  grantActor?: string;
  dataset?: SheetsDataset;
  datasetGeneration?: string;
  attestation?: { actor: string; at: string; version: number };
  sync?: SyncConfig;
  reservation?: { lease: string; expires: string };
};

function configOf(source: InventorySource): Config {
  return source.config as Config;
}

function readyToSync(config: Config): config is Config & { dataset: SheetsDataset; attestation: NonNullable<Config["attestation"]> } {
  return !!config.grant && config.dataset?.version === 1 && !!config.dataset.mappedHeaders &&
    sheetMappingSchema.safeParse(config.dataset.mapping).success && config.attestation?.version === 1 && !!config.attestation.actor;
}

async function sheetsGrantIsAuthorized(source: InventorySource) {
  const config = configOf(source);
  const actor = config.grantActor ?? config.attestation?.actor;
  if (!actor || !await canManageSheets(source.userId, true)) return false;
  const membership = await getInboxWorkspaceAccess(actor, source.userId);
  return membership?.role === "owner" || membership?.role === "admin";
}

export function sheetsSyncView(source?: InventorySource, now = Date.now()): SheetsInventorySyncView {
  const config = source ? configOf(source) : undefined;
  const sync = config?.sync;
  const mode = sync?.mode ?? "inactive";
  const lastSuccess = sync?.lastSuccess ?? null;
  const fresh = source?.connectionStatus === "connected" && mode !== "inactive" &&
    sheetsInventoryIsFresh(lastSuccess ? new Date(lastSuccess) : null, now);
  const stats = (source?.lastSyncStats ?? {}) as { total?: number; available?: number; invalid?: number; warnings?: number };
  const total = stats.total ?? 0;
  const available = fresh ? stats.available ?? 0 : 0;
  const running = !!sync?.run && config?.reservation?.lease === sync.run &&
    config.reservation.expires > new Date(now).toISOString();
  const error = source?.lastSyncError;
  return {
    mode,
    state: running ? "running" : mode === "active" && sync?.next && Date.parse(sync.next) <= now ? "queued" :
      source?.lastSyncStatus === "success" ? "success" : source?.lastSyncStatus === "failed" ? "failed" : "idle",
    freshness: fresh ? "fresh" : "unconfirmed",
    total, available, unavailable: total - available,
    invalid: stats.invalid ?? 0, warnings: stats.warnings ?? 0,
    lastSuccessfulAt: lastSuccess,
    nextSyncAt: mode === "active" ? sync?.next ?? null : null,
    error: error === "retry" || error === "mapping" || error === "identity" || error === "reconnect" || error === "rateLimit" ? error : null,
  };
}

/** Private inventory from the most recent complete snapshot of the current authorized dataset. */
export async function getActiveSheetsMatchingSource(userId: string) {
  if (!sheetsOAuthReady()) return;
  const source = await getInventorySourceByProvider(userId, provider);
  if (!source || source.connectionStatus !== "connected") return;
  const config = configOf(source);
  if (!readyToSync(config) || !config.datasetGeneration || config.sync?.mode !== "active" ||
    !await sheetsGrantIsAuthorized(source)) return;
  return { source, grant: config.grant, generation: config.datasetGeneration, lastSuccess: config.sync.lastSuccess };
}

export async function loadSheetsListingsForAgentMatching(userId: string, now = new Date()) {
  const active = await getActiveSheetsMatchingSource(userId);
  if (!active) return [];
  const { source, grant, generation, lastSuccess } = active;
  const lastSync = source.lastSyncAt;
  if (!lastSync || lastSuccess !== lastSync.toISOString() || !sheetsInventoryIsFresh(lastSync, now.getTime())) return [];

  const rows = await db.select({ listing: inventoryListings }).from(inventoryListings)
    .innerJoin(inventorySources, eq(inventoryListings.sourceId, inventorySources.id))
    .where(and(
      sourceIdentity(source),
      eq(inventorySources.connectionStatus, "connected"),
      eq(inventorySources.lastSyncAt, lastSync),
      sql`${inventorySources.config}->'sync'->>'mode' = 'active'`,
      sql`${inventorySources.config}->>'grant' = ${grant}`,
      sql`${inventorySources.config}->>'datasetGeneration' = ${generation}`,
      sql`starts_with(${inventoryListings.providerListingId}, ${generation + ":"})`,
      eq(inventoryListings.userId, userId),
      eq(inventoryListings.provider, provider),
      eq(inventoryListings.syncedAt, lastSync),
      inArray(inventoryListings.status, [...MATCHABLE_INVENTORY_STATUSES]),
    ));
  return rows.map(({ listing }) => listing);
}

export async function changeSheetsSync(workspace: string, action: SheetsSyncAction) {
  if (!await canManageSheets(workspace, true)) throw new SheetsError("accessRequired", 403);
  return db.transaction(async tx => {
    const [source] = await tx.select().from(inventorySources)
      .where(and(eq(inventorySources.userId, workspace), eq(inventorySources.provider, provider))).for("update");
    if (!source) throw new SheetsError("mappingRequired", 409);
    const config = configOf(source);
    const old = config.sync;
    if (!readyToSync(config)) throw new SheetsError("mappingRequired", 409);
    if (action !== "pause" && (source.connectionStatus !== "connected" || !sheetsOAuthReady() || !await sheetsGrantIsAuthorized(source))) {
      throw new SheetsError("reconnectRequired", 409);
    }
    if ((action === "sync" || action === "pause") && old?.mode !== "active" ||
      action === "resume" && old?.mode !== "paused") {
      throw new SheetsError("syncUnavailable", 409);
    }
    if (action === "activate" && old && old.mode !== "inactive") return sheetsSyncView(source);
    const now = new Date();
    if (action === "sync" && (sheetsSyncView(source, now.getTime()).state === "running" ||
      (source.lastSyncError === "rateLimit" && old?.next && old.next > now.toISOString()))) return sheetsSyncView(source);
    const sync: SyncConfig = action === "pause" ? { mode: "paused", lastSuccess: old?.lastSuccess } :
      { mode: "active", lastSuccess: old?.lastSuccess, next: now.toISOString() };
    const [saved] = await tx.update(inventorySources).set({
      config: { ...config, datasetGeneration: config.datasetGeneration ?? newSheetsSecret(), sync },
      updatedAt: now,
    }).where(eq(inventorySources.id, source.id)).returning();
    return sheetsSyncView(saved);
  });
}

export async function claimSheetsSource(workspaces?: string[], now = new Date()) {
  const restriction = sheetsWorkspaceRestriction();
  const ids = restriction && workspaces ? restriction.filter(id => workspaces.includes(id)) : restriction ?? workspaces;
  if (ids?.length === 0) return;
  const iso = now.toISOString();
  return db.transaction(async tx => {
    // Serialize slot allocation across worker processes. Network I/O stays outside this transaction.
    const result = await tx.execute(sql`select pg_try_advisory_xact_lock(431725, 3) as locked`);
    if (result.rows[0]?.locked !== true) return;
    const expires = sql<string>`${inventorySources.config}->'reservation'->>'expires'`;
    const [running] = await tx.select({ count: sql<number>`count(*)::int` }).from(inventorySources)
      .where(and(eq(inventorySources.provider, provider), sql`${expires} > ${iso}`));
    if (running.count >= maxConcurrent) return;
    const next = sql<string>`${inventorySources.config}->'sync'->>'next'`;
    const [source] = await tx.select().from(inventorySources).where(and(
      eq(inventorySources.provider, provider), ids && inArray(inventorySources.userId, ids),
      eq(inventorySources.connectionStatus, "connected"),
      sql`${inventorySources.config}->'sync'->>'mode' = 'active'`,
      sql`${next} <= ${iso}`, or(isNull(expires), sql`${expires} <= ${iso}`),
    )).orderBy(next, inventorySources.id).limit(1).for("update", { skipLocked: true });
    if (!source) return;
    const config = configOf(source);
    const lease = newSheetsSecret();
    const [claimed] = await tx.update(inventorySources).set({
      config: { ...config, sync: { ...config.sync, run: lease },
        reservation: { lease, expires: new Date(now.getTime() + claimDurationMs).toISOString() } },
      updatedAt: now,
    }).where(eq(inventorySources.id, source.id)).returning();
    return claimed;
  });
}

function claimStillCurrent(source: InventorySource, original: InventorySource, now: Date) {
  const a = configOf(source);
  const b = configOf(original);
  return source.connectionStatus === "connected" && a.sync?.mode === "active" && !!a.reservation &&
    a.reservation.expires > now.toISOString() && !!b.reservation?.lease &&
    a.reservation.lease === b.reservation.lease && a.sync.run === b.reservation.lease &&
    a.datasetGeneration === b.datasetGeneration && a.grant === b.grant;
}

function sourceIdentity(source: InventorySource) {
  return and(eq(inventorySources.id, source.id), eq(inventorySources.userId, source.userId), eq(inventorySources.provider, provider));
}

type Snapshot = import("./providers/types").AuthoritativeInventorySnapshot;

export function planSheetsChanges(
  generation: string, existing: { providerListingId: string; status: string }[], snapshot: Snapshot,
) {
  const namespace = generation + ":";
  const known = new Set(existing.filter(row => row.providerListingId.startsWith(namespace)).map(row => row.providerListingId));
  const present = new Set([...snapshot.present].map(id => namespace + id));
  return {
    inserted: snapshot.records.filter(row => !known.has(namespace + row.providerListingId)).length,
    removed: existing.filter(row => row.status !== "inactive" && !present.has(row.providerListingId)).map(row => row.providerListingId),
    available: snapshot.records.filter(row => isMatchableInventoryStatus(row.status as InventoryListingStatus)).length,
  };
}

async function commitSnapshot(original: InventorySource, snapshot: Snapshot) {
  const timestamp = new Date();
  await db.transaction(async tx => {
    const [source] = await tx.select().from(inventorySources).where(sourceIdentity(original)).for("update");
    if (!source || !claimStillCurrent(source, original, new Date())) return;
    if (!await sheetsGrantIsAuthorized(source)) throw new SheetsError("reconnectRequired");
    const config = configOf(source);
    if (!readyToSync(config) || !config.datasetGeneration) return;
    const ownerScope = and(eq(inventoryListings.sourceId, source.id),
      eq(inventoryListings.userId, source.userId), eq(inventoryListings.provider, provider));
    const existing = await tx.select({ providerListingId: inventoryListings.providerListingId, status: inventoryListings.status })
      .from(inventoryListings).where(ownerScope);
    const { inserted, removed, available } = planSheetsChanges(config.datasetGeneration, existing, snapshot);
    const adapter = getInventoryProviderAdapter(provider);
    const ctx = { userId: source.userId, source, config, credentials: {} };
    const rows = snapshot.records.map(raw => {
      const normalized = adapter.normalizeListing(raw, ctx);
      if (!normalized) throw new SheetsError("ambiguousInventory");
      const row = listingRowFromNormalized(source.userId, source.id, normalized);
      return { ...row, providerListingId: config.datasetGeneration + ":" + normalized.providerListingId, syncedAt: timestamp,
        syncAlertStatus: "existing", publishPublicly: false, publishedAt: null,
        publicSlug: normalized.listingDetails?.sheets?.publicShare ? "sheet-" + newSheetsSecret().toLowerCase() : null };
    });
    if (rows.length) {
      const columns = getTableColumns(inventoryListings);
      const immutable = new Set(["id", "userId", "sourceId", "provider", "providerListingId"]);
      const set = Object.fromEntries(Object.keys(rows[0]).filter(key => !immutable.has(key)).map(key => [
        key, sql`excluded.${sql.identifier(columns[key as keyof typeof columns].name)}`,
      ]));
      set.publicSlug = sql`CASE WHEN excluded.public_slug IS NULL THEN NULL
        ELSE coalesce(${inventoryListings.publicSlug}, excluded.public_slug) END`;
      for (let offset = 0; offset < rows.length; offset += 150) {
        await tx.insert(inventoryListings).values(rows.slice(offset, offset + 150)).onConflictDoUpdate({
          target: [inventoryListings.sourceId, inventoryListings.providerListingId], set,
          setWhere: and(eq(inventoryListings.userId, source.userId), eq(inventoryListings.provider, provider)),
        });
      }
    }
    for (let offset = 0; offset < removed.length; offset += 500) {
      await tx.update(inventoryListings).set({ status: "inactive", updatedAt: timestamp })
        .where(and(ownerScope, inArray(inventoryListings.providerListingId, removed.slice(offset, offset + 500))));
    }
    if (!claimStillCurrent(source, original, new Date()) || !await sheetsGrantIsAuthorized(source)) {
      throw new SheetsError("reconnectRequired");
    }
    await tx.update(inventorySources).set({
      lastSyncAt: timestamp, lastSyncStatus: "success", lastSyncError: null,
      lastSyncStats: { total: snapshot.present.size, available, invalid: snapshot.invalid, warnings: snapshot.warnings,
        inserted, updated: rows.length - inserted, removed: removed.length },
      updatedAt: timestamp,
      config: { ...config, dataset: { ...config.dataset, title: snapshot.tabTitle },
        sync: { mode: "active", lastSuccess: timestamp.toISOString(), next: new Date(timestamp.getTime() + SHEETS_SYNC_INTERVAL_MS).toISOString() } },
    }).where(sourceIdentity(source));
  });
}

async function recordFailure(original: InventorySource, error: unknown) {
  const code = error instanceof SheetsError ? error.code : "unexpected";
  const revoke = ["reconnectRequired", "scopeRequired", "sheetAccess"].includes(code);
  const category = revoke ? "reconnect" : code === "sheetsRateLimited" ? "rateLimit" :
    code === "mappingRequired" || code === "tabMissing" || code === "sheetTooLarge" ? "mapping" :
    code === "ambiguousInventory" ? "identity" : "retry";
  await db.transaction(async tx => {
    const now = new Date();
    const [source] = await tx.select().from(inventorySources).where(sourceIdentity(original)).for("update");
    if (!source || !claimStillCurrent(source, original, now)) return;
    const config = configOf(source);
    const failures = (config.sync?.failures ?? 0) + 1;
    const delay = Math.min(SHEETS_SYNC_INTERVAL_MS, 60_000 * 2 ** Math.min(failures - 1, 5)) + Math.floor(Math.random() * 30_000);
    await tx.update(inventorySources).set({
      connectionStatus: revoke ? "error" : "connected",
      lastSyncStatus: "failed", lastSyncError: category, updatedAt: now,
      config: { ...config, sync: revoke ? { mode: "paused", lastSuccess: config.sync?.lastSuccess } :
        { mode: "active", lastSuccess: config.sync?.lastSuccess, failures, next: new Date(now.getTime() + delay).toISOString() } },
    }).where(sourceIdentity(source));
  });
}

async function syncClaim(source: InventorySource) {
  try {
    if (!await sheetsGrantIsAuthorized(source)) throw new SheetsError("reconnectRequired");
    const config = configOf(source);
    if (!readyToSync(config)) throw new SheetsError("mappingRequired");
    const encrypted = (source.credentialsEnc as Record<string, unknown>).refreshToken;
    if (typeof encrypted !== "string" || !isEncrypted(encrypted)) throw new SheetsError("reconnectRequired");
    const { refreshToken } = decryptSourceCredentials({ refreshToken: encrypted });
    if (typeof refreshToken !== "string" || !refreshToken || refreshToken === encrypted) throw new SheetsError("reconnectRequired");
    const { accessToken } = await sheetsToken({ refreshToken });
    const adapter = getInventoryProviderAdapter(provider);
    if (!adapter.fetchAuthoritativeSnapshot) throw new SheetsError("syncUnavailable");
    await commitSnapshot(source, await adapter.fetchAuthoritativeSnapshot({
      userId: source.userId, source, config, credentials: { accessToken },
    }));
  } catch (error) {
    await recordFailure(source, error);
  } finally {
    const lease = configOf(source).reservation?.lease;
    if (lease) await db.update(inventorySources).set({ config: sql`${inventorySources.config} - 'reservation'` })
      .where(and(sourceIdentity(source), sql`${inventorySources.config}->'reservation'->>'lease' = ${lease}`));
  }
}

let ticking = false;
export async function runSheetsInventoryTick() {
  if (ticking || !sheetsOAuthReady()) return;
  ticking = true;
  const jobs: Promise<void>[] = [];
  try {
    for (let slot = 0; slot < maxConcurrent; slot++) {
      const source = await claimSheetsSource();
      if (!source) break;
      jobs.push(syncClaim(source).catch(() => { console.error("[sheets-sync] could not finalize job"); }));
    }
  } finally {
    await Promise.all(jobs);
    ticking = false;
  }
}
