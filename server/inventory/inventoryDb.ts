import { and, desc, eq, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import {
  inventoryListings,
  inventorySources,
  users,
  aiBusinessKnowledge,
  type InventoryListing,
  type InventorySource,
} from "@shared/schema";
import type { NormalizedInventoryListing } from "@shared/inventory/inventoryListingSchema";
import { MATCHABLE_INVENTORY_STATUSES, isMatchableInventoryStatus } from "@shared/inventory/inventoryListingSchema";
import type { SyncAlertStatus } from "@shared/inventory/inventoryOpportunityTypes";
import {
  DEFAULT_MAX_LISTINGS,
  normalizedListingInSyncAreaScope,
  readInventorySyncScope,
  type InventorySyncScope,
} from "@shared/inventory/reso/resoSyncScope";
import { providerSupportsListingSync, type InventoryProvider } from "@shared/inventory/inventoryProviderSchema";
import {
  buildListingPublicSlug,
  isListingShareUuid,
  normalizeListingSlugAddressInput,
} from "@shared/inventory/listingPublicSlug";
import { buildListingCanonicalShareUrl } from "@shared/inventory/listingViewUrl";
import type { PublicListingFlyerAgent } from "@shared/inventory/publicListingFlyer";
import { normalizeListingCompliance } from "@shared/inventory/inventoryListingCompliance";
import {
  canDirectShareListing,
  canResolveIndexedPublicListing,
  canShowPublicStreetAddress,
  getPublicListingAddressSlug,
  getDirectShareRejectionReason,
  getPublicListingPublishRejectionReason,
} from "@shared/inventory/publicListingPublication";
import {
  agentShareExcludedMissingAttributionSql,
  agentShareExcludedMissingInternetDisplaySql,
  publicListingMlsGateSql,
} from "@shared/inventory/publicListingMlsGateSql";
import {
  assertProductionDevSeedListingAllowed,
  isDevSeedProviderListingId,
  isProductionDevSeedGuardEnabled,
} from "@shared/inventory/inventoryDevSeedGuard";
import { buildMatchingPoolProfileSqlConditions } from "@shared/inventory/inventoryMatchingPoolSql";
import {
  profileHasDbPoolHardFilters,
  refineMatchingPoolCandidates,
} from "@shared/inventory/inventoryMatchingPoolFilters";
import type { BuyerMatchCriteria, MatchListingInput } from "@shared/inventory/inventoryMatchScoring";
import { db } from "../../drizzle/db";
import { decryptIntegrationConfig, encryptIntegrationConfig } from "../integrationConfigCrypto";
import { decideInventoryListingPersist } from "@shared/inventory/inventorySyncCap";

function devSeedListingExcludeCondition() {
  if (!isProductionDevSeedGuardEnabled()) return null;
  return sql`${inventoryListings.providerListingId} not like 'dev-seed-%'`;
}

function isBlockedDevSeedListingRow(row: { providerListingId: string }): boolean {
  return isProductionDevSeedGuardEnabled() && isDevSeedProviderListingId(row.providerListingId);
}

export function decryptSourceCredentials(
  credentialsEnc: Record<string, unknown>,
): Record<string, unknown> {
  return decryptIntegrationConfig(credentialsEnc);
}

export function encryptSourceCredentials(
  credentials: Record<string, unknown>,
): Record<string, unknown> {
  return encryptIntegrationConfig(credentials);
}

export async function listInventorySources(userId: string): Promise<InventorySource[]> {
  return db
    .select()
    .from(inventorySources)
    .where(eq(inventorySources.userId, userId))
    .orderBy(desc(inventorySources.updatedAt));
}

export async function getInventorySource(
  userId: string,
  sourceId: string,
): Promise<InventorySource | undefined> {
  const [row] = await db
    .select()
    .from(inventorySources)
    .where(and(eq(inventorySources.id, sourceId), eq(inventorySources.userId, userId)))
    .limit(1);
  return row;
}

export async function getInventorySourceByProvider(
  userId: string,
  provider: string,
): Promise<InventorySource | undefined> {
  const [row] = await db
    .select()
    .from(inventorySources)
    .where(and(eq(inventorySources.userId, userId), eq(inventorySources.provider, provider)))
    .limit(1);
  return row;
}

export async function insertInventorySource(
  values: typeof inventorySources.$inferInsert,
): Promise<InventorySource> {
  const [row] = await db.insert(inventorySources).values(values).returning();
  return row;
}

export async function patchInventorySource(
  sourceId: string,
  userId: string,
  patch: Partial<typeof inventorySources.$inferInsert>,
): Promise<InventorySource | undefined> {
  const [row] = await db
    .update(inventorySources)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(inventorySources.id, sourceId), eq(inventorySources.userId, userId)))
    .returning();
  return row;
}

export async function deleteInventorySource(sourceId: string, userId: string): Promise<boolean> {
  const deleted = await db
    .delete(inventorySources)
    .where(and(eq(inventorySources.id, sourceId), eq(inventorySources.userId, userId)))
    .returning({ id: inventorySources.id });
  return deleted.length > 0;
}

export function listingRowFromNormalized(
  userId: string,
  sourceId: string,
  normalized: NormalizedInventoryListing,
): typeof inventoryListings.$inferInsert {
  const sourceUpdatedAt = normalized.sourceUpdatedAt
    ? new Date(normalized.sourceUpdatedAt)
    : null;
  return {
    userId,
    sourceId,
    provider: normalized.provider,
    providerListingId: normalized.providerListingId,
    status: normalized.status,
    priceCents: normalized.priceCents,
    currency: normalized.currency ?? "USD",
    addressLine1: normalized.address.line1 ?? null,
    addressLine2: normalized.address.line2 ?? null,
    city: normalized.address.city ?? null,
    state: normalized.address.state ?? null,
    zip: normalized.address.zip ?? null,
    country: normalized.address.country ?? (normalized.provider === "google_sheets" ? null : "US"),
    latitude: normalized.latitude,
    longitude: normalized.longitude,
    beds: normalized.beds != null ? String(normalized.beds) : null,
    baths: normalized.baths != null ? String(normalized.baths) : null,
    propertyType: normalized.propertyType,
    propertySubtype: normalized.propertySubtype ?? null,
    squareFeet: normalized.squareFeet ?? null,
    yearBuilt: normalized.yearBuilt ?? null,
    hoaFeeCents: normalized.hoaFeeCents ?? null,
    listingDetails: normalized.listingDetails ?? {},
    description: normalized.description ?? null,
    features: normalized.features,
    photos: normalized.photos,
    listingUrl: normalized.listingUrl ?? null,
    listingCompliance: normalized.listingCompliance ?? {},
    sourceUpdatedAt,
    syncedAt: new Date(),
    updatedAt: new Date(),
  };
}

export type ListingUpsertResult = {
  listingId: string;
  syncAlertStatus: SyncAlertStatus;
  previousPriceCents: number | null;
  currentPriceCents: number | null;
  priceReduced: boolean;
};

export type ListingUpsertOutcome =
  | { outcome: "inserted"; result: ListingUpsertResult }
  | { outcome: "updated"; result: ListingUpsertResult }
  | { outcome: "skipped_cap" }
  | { outcome: "skipped_out_of_scope" }
  | { outcome: "skipped_ineligible" }
  | { outcome: "skipped_paused" }
  | { outcome: "skipped_not_matchable" };

export type InventoryListingUpsertPolicy = Pick<InventorySyncScope, "maxListings" | "cities" | "zipCodes"> & {
  syncPaused?: boolean;
};

export type SourceListingStats = {
  total: number;
  matchable: number;
};

/** In-memory matchable count cache — increment when inserting matchable listings. */
export type MatchableCountCache = { value: number };

export async function countMatchableListingsForSource(sourceId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventoryListings)
    .where(
      and(
        eq(inventoryListings.sourceId, sourceId),
        inArray(inventoryListings.status, [...MATCHABLE_INVENTORY_STATUSES]),
      ),
    );
  return row?.count ?? 0;
}

export async function countListingStatsBySourceForUser(
  userId: string,
): Promise<Record<string, SourceListingStats>> {
  const rows = await db
    .select({
      sourceId: inventoryListings.sourceId,
      total: sql<number>`count(*)::int`,
      matchable: sql<number>`count(*) filter (where ${inventoryListings.status} in ('active', 'coming_soon'))::int`,
    })
    .from(inventoryListings)
    .where(and(eq(inventoryListings.userId, userId), ne(inventoryListings.provider, "google_sheets")))
    .groupBy(inventoryListings.sourceId);

  const out: Record<string, SourceListingStats> = {};
  for (const row of rows) {
    out[row.sourceId] = { total: row.total, matchable: row.matchable };
  }
  return out;
}

/** @deprecated Use countListingStatsBySourceForUser — kept for callers expecting total-only map. */
export async function countListingsBySourceForUser(
  userId: string,
): Promise<Record<string, number>> {
  const stats = await countListingStatsBySourceForUser(userId);
  const out: Record<string, number> = {};
  for (const [sourceId, s] of Object.entries(stats)) {
    out[sourceId] = s.total;
  }
  return out;
}

/** Max listings to score for buyer matching — highest cap among user's listing-sync sources. */
export async function resolveMatchingListingLimitForUser(userId: string): Promise<number> {
  const sources = await listInventorySources(userId);
  let limit = DEFAULT_MAX_LISTINGS;
  for (const source of sources) {
    if (!providerSupportsListingSync(source.provider as InventoryProvider)) continue;
    const scope = readInventorySyncScope((source.config || {}) as Record<string, unknown>);
    limit = Math.max(limit, scope.maxListings);
  }
  return limit;
}

async function updateExistingInventoryListing(
  existing: typeof inventoryListings.$inferSelect,
  row: ReturnType<typeof listingRowFromNormalized>,
  now: Date,
): Promise<ListingUpsertResult> {
  let syncAlertStatus: SyncAlertStatus = "existing";
  let previousPriceCents: number | null = existing.previousPriceCents ?? null;
  let lastPriceChangeAt: Date | null = existing.lastPriceChangeAt ?? null;

  if (
    existing.priceCents != null &&
    row.priceCents != null &&
    existing.priceCents !== row.priceCents
  ) {
    syncAlertStatus = "price_changed";
    previousPriceCents = existing.priceCents;
    lastPriceChangeAt = now;
  }

  const currentPriceCents = row.priceCents ?? null;
  const priceReduced =
    syncAlertStatus === "price_changed" &&
    previousPriceCents != null &&
    currentPriceCents != null &&
    currentPriceCents < previousPriceCents;

  const [updated] = await db
    .update(inventoryListings)
    .set({
      status: row.status,
      priceCents: row.priceCents,
      currency: row.currency,
      addressLine1: row.addressLine1,
      addressLine2: row.addressLine2,
      city: row.city,
      state: row.state,
      zip: row.zip,
      country: row.country,
      latitude: row.latitude,
      longitude: row.longitude,
      beds: row.beds,
      baths: row.baths,
      propertyType: row.propertyType,
      propertySubtype: row.propertySubtype,
      squareFeet: row.squareFeet,
      yearBuilt: row.yearBuilt,
      hoaFeeCents: row.hoaFeeCents,
      listingDetails: row.listingDetails,
      description: row.description,
      features: row.features,
      photos: row.photos,
      listingUrl: row.listingUrl,
      listingCompliance: row.listingCompliance,
      sourceUpdatedAt: row.sourceUpdatedAt,
      syncAlertStatus,
      previousPriceCents: syncAlertStatus === "price_changed" ? previousPriceCents : existing.previousPriceCents,
      lastPriceChangeAt,
      syncedAt: now,
      updatedAt: now,
    })
    .where(eq(inventoryListings.id, existing.id))
    .returning({ id: inventoryListings.id });

  return {
    listingId: updated.id,
    syncAlertStatus,
    previousPriceCents: syncAlertStatus === "price_changed" ? previousPriceCents : null,
    currentPriceCents,
    priceReduced,
  };
}

const INVENTORY_SOURCE_CAP_LOCK_NS = 871514;

async function insertMatchableListingWithinCap(
  userId: string,
  sourceId: string,
  row: ReturnType<typeof listingRowFromNormalized>,
  now: Date,
  maxListings: number,
  matchableCountCache: MatchableCountCache,
): Promise<ListingUpsertOutcome> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${INVENTORY_SOURCE_CAP_LOCK_NS}, hashtext(${sourceId}))`);
    const [countRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(inventoryListings)
      .where(
        and(
          eq(inventoryListings.sourceId, sourceId),
          inArray(inventoryListings.status, [...MATCHABLE_INVENTORY_STATUSES]),
        ),
      );
    const activeStored = countRow?.count ?? 0;
    matchableCountCache.value = activeStored;
    if (activeStored >= maxListings) {
      return { outcome: "skipped_cap" as const };
    }

    const [inserted] = await tx
      .insert(inventoryListings)
      .values({
        ...row,
        userId,
        sourceId,
        syncAlertStatus: "new",
        firstSeenAt: now,
      })
      .returning({ id: inventoryListings.id });

    matchableCountCache.value = activeStored + 1;
    return {
      outcome: "inserted" as const,
      result: {
        listingId: inserted.id,
        syncAlertStatus: "new" as const,
        previousPriceCents: null,
        currentPriceCents: row.priceCents ?? null,
        priceReduced: false,
      },
    };
  });
}

export async function countStoredListingsByStatusForSource(
  sourceId: string,
): Promise<Record<string, number>> {
  const rows = await db
    .select({
      status: inventoryListings.status,
      count: sql<number>`count(*)::int`,
    })
    .from(inventoryListings)
    .where(eq(inventoryListings.sourceId, sourceId))
    .groupBy(inventoryListings.status);
  const out: Record<string, number> = {};
  for (const row of rows) {
    out[row.status] = row.count;
  }
  return out;
}

export async function upsertInventoryListingWithPolicy(
  userId: string,
  sourceId: string,
  normalized: NormalizedInventoryListing,
  policy: InventoryListingUpsertPolicy,
  matchableCountCache: MatchableCountCache,
): Promise<ListingUpsertOutcome> {
  const listingGuard = assertProductionDevSeedListingAllowed(normalized.providerListingId);
  if (!listingGuard.ok) {
    throw new Error(listingGuard.message);
  }

  const row = listingRowFromNormalized(userId, sourceId, normalized);
  const now = new Date();

  const [existing] = await db
    .select({ id: inventoryListings.id, status: inventoryListings.status, priceCents: inventoryListings.priceCents, previousPriceCents: inventoryListings.previousPriceCents, lastPriceChangeAt: inventoryListings.lastPriceChangeAt })
    .from(inventoryListings)
    .where(
      and(
        eq(inventoryListings.sourceId, sourceId),
        eq(inventoryListings.providerListingId, normalized.providerListingId),
      ),
    )
    .limit(1);

  if (!existing) {
    const decision = decideInventoryListingPersist({
      exists: false,
      inScope: normalizedListingInSyncAreaScope(normalized, policy),
      incomingStatus: normalized.status,
      activeStoredCount: matchableCountCache.value,
      maxListings: policy.maxListings,
      syncPaused: policy.syncPaused === true,
      listingCompliance: normalized.listingCompliance,
    });
    if (decision.action === "skip") {
      if (decision.reason === "out_of_scope") return { outcome: "skipped_out_of_scope" };
      if (decision.reason === "over_cap") return { outcome: "skipped_cap" };
      if (decision.reason === "paused") return { outcome: "skipped_paused" };
      if (decision.reason === "not_matchable") return { outcome: "skipped_not_matchable" };
      return { outcome: "skipped_ineligible" };
    }

    return insertMatchableListingWithinCap(
      userId,
      sourceId,
      row,
      now,
      policy.maxListings,
      matchableCountCache,
    );
  }

  const wasMatchable = isMatchableInventoryStatus(existing.status as NormalizedInventoryListing["status"]);
  const updateResult = await updateExistingInventoryListing(existing as typeof inventoryListings.$inferSelect, row, now);
  const nowMatchable = isMatchableInventoryStatus(normalized.status);
  if (!wasMatchable && nowMatchable) {
    matchableCountCache.value += 1;
  } else if (wasMatchable && !nowMatchable) {
    matchableCountCache.value = Math.max(0, matchableCountCache.value - 1);
  }

  return { outcome: "updated", result: updateResult };
}

export async function upsertInventoryListing(
  userId: string,
  sourceId: string,
  normalized: NormalizedInventoryListing,
): Promise<ListingUpsertResult> {
  const listingGuard = assertProductionDevSeedListingAllowed(normalized.providerListingId);
  if (!listingGuard.ok) {
    throw new Error(listingGuard.message);
  }

  const row = listingRowFromNormalized(userId, sourceId, normalized);
  const now = new Date();

  const [existing] = await db
    .select()
    .from(inventoryListings)
    .where(
      and(
        eq(inventoryListings.sourceId, sourceId),
        eq(inventoryListings.providerListingId, normalized.providerListingId),
      ),
    )
    .limit(1);

  if (!existing) {
    const [inserted] = await db
      .insert(inventoryListings)
      .values({
        ...row,
        syncAlertStatus: "new",
        firstSeenAt: now,
      })
      .returning({ id: inventoryListings.id });
    return {
      listingId: inserted.id,
      syncAlertStatus: "new",
      previousPriceCents: null,
      currentPriceCents: row.priceCents ?? null,
      priceReduced: false,
    };
  }

  const updateResult = await updateExistingInventoryListing(existing, row, now);
  return updateResult;
}

export async function markListingsInactiveExcept(
  sourceId: string,
  seenProviderListingIds: string[],
): Promise<number> {
  const now = new Date();
  if (seenProviderListingIds.length === 0) {
    const result = await db
      .update(inventoryListings)
      .set({ status: "inactive", updatedAt: now })
      .where(
        and(eq(inventoryListings.sourceId, sourceId), sql`${inventoryListings.status} <> 'inactive'`),
      );
    return result.rowCount ?? 0;
  }
  const result = await db
    .update(inventoryListings)
    .set({ status: "inactive", updatedAt: now })
    .where(
      and(
        eq(inventoryListings.sourceId, sourceId),
        notInArray(inventoryListings.providerListingId, seenProviderListingIds),
        sql`${inventoryListings.status} <> 'inactive'`,
      ),
    );
  return result.rowCount ?? 0;
}

export type ListInventoryListingsParams = {
  userId: string;
  sourceId?: string;
  status?: string;
  city?: string;
  page: number;
  limit: number;
};

/** Columns required for buyer matching (excludes flyer-only fields from migration 0038). */
const MATCHING_LISTING_SELECT = {
  id: inventoryListings.id,
  userId: inventoryListings.userId,
  sourceId: inventoryListings.sourceId,
  provider: inventoryListings.provider,
  providerListingId: inventoryListings.providerListingId,
  status: inventoryListings.status,
  priceCents: inventoryListings.priceCents,
  currency: inventoryListings.currency,
  addressLine1: inventoryListings.addressLine1,
  addressLine2: inventoryListings.addressLine2,
  city: inventoryListings.city,
  state: inventoryListings.state,
  zip: inventoryListings.zip,
  country: inventoryListings.country,
  latitude: inventoryListings.latitude,
  longitude: inventoryListings.longitude,
  beds: inventoryListings.beds,
  baths: inventoryListings.baths,
  propertyType: inventoryListings.propertyType,
  description: inventoryListings.description,
  features: inventoryListings.features,
  photos: inventoryListings.photos,
  listingUrl: inventoryListings.listingUrl,
  sourceUpdatedAt: inventoryListings.sourceUpdatedAt,
  syncedAt: inventoryListings.syncedAt,
  firstSeenAt: inventoryListings.firstSeenAt,
  syncAlertStatus: inventoryListings.syncAlertStatus,
  previousPriceCents: inventoryListings.previousPriceCents,
  lastPriceChangeAt: inventoryListings.lastPriceChangeAt,
  publicSlug: inventoryListings.publicSlug,
  listingCompliance: inventoryListings.listingCompliance,
  publishPublicly: inventoryListings.publishPublicly,
  publishedAt: inventoryListings.publishedAt,
  createdAt: inventoryListings.createdAt,
  updatedAt: inventoryListings.updatedAt,
} as const;

type CoreInventoryListingRow = Omit<
  InventoryListing,
  "propertySubtype" | "squareFeet" | "yearBuilt" | "hoaFeeCents" | "listingDetails"
>;

/** Map matching row (with optional flyer columns) to InventoryListing. */
function inventoryListingFromMatchingRow(
  row: CoreInventoryListingRow & Partial<FlyerExtraListingFields>,
): InventoryListing {
  return {
    ...row,
    publicSlug: row.publicSlug ?? null,
    propertySubtype: row.propertySubtype ?? null,
    squareFeet: row.squareFeet ?? null,
    yearBuilt: row.yearBuilt ?? null,
    hoaFeeCents: row.hoaFeeCents ?? null,
    listingDetails: row.listingDetails ?? {},
    listingCompliance: normalizeListingCompliance(row.listingCompliance),
    publishPublicly: row.publishPublicly ?? false,
    publishedAt: row.publishedAt ?? null,
  };
}

const FLYER_EXTRA_LISTING_SELECT = {
  propertySubtype: inventoryListings.propertySubtype,
  squareFeet: inventoryListings.squareFeet,
  yearBuilt: inventoryListings.yearBuilt,
  hoaFeeCents: inventoryListings.hoaFeeCents,
  listingDetails: inventoryListings.listingDetails,
  listingCompliance: inventoryListings.listingCompliance,
} as const;

type FlyerExtraListingFields = Pick<
  InventoryListing,
  | "propertySubtype"
  | "squareFeet"
  | "yearBuilt"
  | "hoaFeeCents"
  | "listingDetails"
  | "listingCompliance"
>;

const EMPTY_FLYER_EXTRA_FIELDS: FlyerExtraListingFields = {
  propertySubtype: null,
  squareFeet: null,
  yearBuilt: null,
  hoaFeeCents: null,
  listingDetails: {},
  listingCompliance: {},
};

async function tryLoadFlyerExtraFields(listingId: string): Promise<FlyerExtraListingFields> {
  try {
    const [row] = await db
      .select(FLYER_EXTRA_LISTING_SELECT)
      .from(inventoryListings)
      .where(eq(inventoryListings.id, listingId))
      .limit(1);
    if (!row) return EMPTY_FLYER_EXTRA_FIELDS;
    return {
      propertySubtype: row.propertySubtype ?? null,
      squareFeet: row.squareFeet ?? null,
      yearBuilt: row.yearBuilt ?? null,
      hoaFeeCents: row.hoaFeeCents ?? null,
      listingDetails: row.listingDetails ?? {},
      listingCompliance: normalizeListingCompliance(row.listingCompliance),
    };
  } catch (error) {
    console.warn("[public-listing] flyer columns unavailable (apply migration 0038 for extended details)", {
      listingId,
      error: error instanceof Error ? error.message : String(error),
    });
    return EMPTY_FLYER_EXTRA_FIELDS;
  }
}

export type MatchingPoolFetchOptions = {
  limit?: number;
  criteria?: BuyerMatchCriteria;
};

export type MatchingPoolFetchResult = {
  listings: InventoryListing[];
  dbCandidatesAfterHardFilters: number;
  cappedAfterHardFilters: boolean;
};

function matchingPoolBaseConditions(userId: string) {
  const conditions = [
    eq(inventoryListings.userId, userId),
    inArray(inventoryListings.status, [...MATCHABLE_INVENTORY_STATUSES]),
    publicListingMlsGateSql(),
  ];
  const devSeedExclude = devSeedListingExcludeCondition();
  if (devSeedExclude) conditions.push(devSeedExclude);
  return conditions;
}

async function countMatchingPoolCandidates(
  userId: string,
  criteria?: BuyerMatchCriteria,
): Promise<number> {
  const conditions = matchingPoolBaseConditions(userId);
  if (criteria && profileHasDbPoolHardFilters(criteria)) {
    conditions.push(...buildMatchingPoolProfileSqlConditions(criteria));
  }
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventoryListings)
    .where(and(...conditions));
  return row?.count ?? 0;
}

async function selectMatchingPoolRows(
  userId: string,
  limit: number,
  criteria?: BuyerMatchCriteria,
): Promise<InventoryListing[]> {
  const conditions = matchingPoolBaseConditions(userId);
  if (criteria && profileHasDbPoolHardFilters(criteria)) {
    conditions.push(...buildMatchingPoolProfileSqlConditions(criteria));
  }

  const runSelect = async (withFlyer: boolean) => {
    const rows = await db
      .select(
        withFlyer
          ? { ...MATCHING_LISTING_SELECT, ...FLYER_EXTRA_LISTING_SELECT }
          : MATCHING_LISTING_SELECT,
      )
      .from(inventoryListings)
      .where(and(...conditions))
      .orderBy(desc(inventoryListings.syncedAt))
      .limit(limit);
    return rows.map((row) => inventoryListingFromMatchingRow(row));
  };

  try {
    return await runSelect(true);
  } catch (error) {
    console.warn("[inventory-matching] flyer columns unavailable; matching without sqft/listingDetails", {
      error: error instanceof Error ? error.message : String(error),
    });
    return runSelect(false);
  }
}

/** Load shareable listings for scoring — profile hard filters at SQL before synced_at cap. */
export async function fetchMatchingPoolListings(
  userId: string,
  options: MatchingPoolFetchOptions = {},
): Promise<MatchingPoolFetchResult> {
  const limit = options.limit ?? 2500;
  const criteria = options.criteria;
  const dbCandidatesAfterHardFilters = await countMatchingPoolCandidates(userId, criteria);
  const cappedAfterHardFilters = dbCandidatesAfterHardFilters > limit;

  let listings = await selectMatchingPoolRows(userId, limit, criteria);
  if (criteria && profileHasDbPoolHardFilters(criteria)) {
    const matchInputs = listings.map((row) => ({
      ...row,
      beds: row.beds != null ? Number(row.beds) : null,
      baths: row.baths != null ? Number(row.baths) : null,
    })) as MatchListingInput[];
    const refinedIds = new Set(
      refineMatchingPoolCandidates(matchInputs, criteria).map((row) => row.id),
    );
    listings = listings.filter((row) => refinedIds.has(row.id));
  }

  return {
    listings,
    dbCandidatesAfterHardFilters,
    cappedAfterHardFilters,
  };
}

export async function fetchActiveListingsForMatching(
  userId: string,
  limit = 2500,
): Promise<InventoryListing[]> {
  const result = await fetchMatchingPoolListings(userId, { limit });
  return result.listings;
}

export async function countActiveListingsForUser(userId: string): Promise<number> {
  const conditions = [
    eq(inventoryListings.userId, userId),
    ne(inventoryListings.provider, "google_sheets"),
    inArray(inventoryListings.status, [...MATCHABLE_INVENTORY_STATUSES]),
  ];
  const devSeedExclude = devSeedListingExcludeCondition();
  if (devSeedExclude) conditions.push(devSeedExclude);

  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventoryListings)
    .where(and(...conditions));
  return row?.count ?? 0;
}

export type AgentShareExclusionCounts = {
  agentShareEligible: number;
  excludedInactive: number;
  excludedMissingInternetDisplay: number;
  excludedMissingAttribution: number;
};

/** Per-workspace Copilot pool diagnostics — rows that pass the MLS direct-share gate. */
export async function getAgentShareExclusionCountsForUser(
  userId: string,
): Promise<AgentShareExclusionCounts> {
  const conditions = [eq(inventoryListings.userId, userId), ne(inventoryListings.provider, "google_sheets")];
  const devSeedExclude = devSeedListingExcludeCondition();
  if (devSeedExclude) conditions.push(devSeedExclude);

  const [row] = await db
    .select({
      agentShareEligible: sql<number>`count(*) filter (where ${publicListingMlsGateSql()})::int`,
      excludedInactive: sql<number>`count(*) filter (where ${inventoryListings.status} not in ('active', 'coming_soon'))::int`,
      excludedMissingInternetDisplay: sql<number>`count(*) filter (where ${agentShareExcludedMissingInternetDisplaySql()})::int`,
      excludedMissingAttribution: sql<number>`count(*) filter (where ${agentShareExcludedMissingAttributionSql()})::int`,
    })
    .from(inventoryListings)
    .where(and(...conditions));

  return {
    agentShareEligible: row?.agentShareEligible ?? 0,
    excludedInactive: row?.excludedInactive ?? 0,
    excludedMissingInternetDisplay: row?.excludedMissingInternetDisplay ?? 0,
    excludedMissingAttribution: row?.excludedMissingAttribution ?? 0,
  };
}

export async function countInventorySourcesForUser(userId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventorySources)
    .where(eq(inventorySources.userId, userId));
  return row?.count ?? 0;
}

export async function countAllListingsForUser(userId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventoryListings)
    .where(and(eq(inventoryListings.userId, userId), ne(inventoryListings.provider, "google_sheets")));
  return row?.count ?? 0;
}

/** Active listing-sync sources ready for scheduled reconciliation. */
export async function listListingSyncSourcesForReconciliation(): Promise<InventorySource[]> {
  const rows = await db
    .select()
    .from(inventorySources)
    .where(
      and(
        sql`${inventorySources.provider} in ('mls_grid', 'trestle', 'bridge_interactive')`,
        eq(inventorySources.isActive, true),
        sql`${inventorySources.connectionStatus} = 'connected'`,
      ),
    );

  return rows.filter((row) => {
    const cfg = (row.config || {}) as Record<string, unknown>;
    if (cfg.syncPaused === true) return false;
    return cfg.initialImportComplete === true;
  });
}

/** @deprecated Use listListingSyncSourcesForReconciliation */
export async function listMlsGridSourcesForReconciliation(): Promise<InventorySource[]> {
  return listListingSyncSourcesForReconciliation();
}

export async function listInventoryListings(
  params: ListInventoryListingsParams,
): Promise<{ rows: InventoryListing[]; total: number }> {
  const { userId, sourceId, status, city, page, limit } = params;
  const offset = (page - 1) * limit;
  const conditions = [eq(inventoryListings.userId, userId), ne(inventoryListings.provider, "google_sheets")];
  if (sourceId) conditions.push(eq(inventoryListings.sourceId, sourceId));
  if (status) conditions.push(eq(inventoryListings.status, status));
  if (city) conditions.push(eq(inventoryListings.city, city));
  const where = and(...conditions);

  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventoryListings)
    .where(where);

  const rows = await db
    .select()
    .from(inventoryListings)
    .where(where)
    .orderBy(desc(inventoryListings.syncedAt))
    .limit(limit)
    .offset(offset);

  return { rows, total: countRow?.count ?? 0 };
}

export async function getInventoryListing(
  userId: string,
  listingId: string,
): Promise<InventoryListing | undefined> {
  const [row] = await db
    .select(MATCHING_LISTING_SELECT)
    .from(inventoryListings)
    .where(and(eq(inventoryListings.id, listingId), eq(inventoryListings.userId, userId), ne(inventoryListings.provider, "google_sheets")))
    .limit(1);
  if (!row || isBlockedDevSeedListingRow(row)) return undefined;
  return inventoryListingFromMatchingRow(row);
}

/** Public share page listing select — includes flyer columns in one query when available. */
const PUBLIC_SHARE_LISTING_SELECT = {
  ...MATCHING_LISTING_SELECT,
  propertySubtype: inventoryListings.propertySubtype,
  squareFeet: inventoryListings.squareFeet,
  yearBuilt: inventoryListings.yearBuilt,
  hoaFeeCents: inventoryListings.hoaFeeCents,
  listingDetails: inventoryListings.listingDetails,
  listingCompliance: inventoryListings.listingCompliance,
} as const;

function mapPublicShareListingRow(
  row: CoreInventoryListingRow & Partial<FlyerExtraListingFields>,
): InventoryListing {
  const core = inventoryListingFromMatchingRow(row);
  return {
    ...core,
    propertySubtype: row.propertySubtype ?? null,
    squareFeet: row.squareFeet != null ? Number(row.squareFeet) : null,
    yearBuilt: row.yearBuilt != null ? Number(row.yearBuilt) : null,
    hoaFeeCents: row.hoaFeeCents != null ? Number(row.hoaFeeCents) : null,
    listingDetails: row.listingDetails ?? {},
    listingCompliance: normalizeListingCompliance(row.listingCompliance),
  };
}

/** Authenticated listing fetch including flyer spec columns (sqft, HOA, year built). */
export async function getInventoryListingWithFlyerFields(
  userId: string,
  listingId: string,
): Promise<InventoryListing | undefined> {
  try {
    const [row] = await db
      .select(PUBLIC_SHARE_LISTING_SELECT)
      .from(inventoryListings)
      .where(and(eq(inventoryListings.id, listingId), eq(inventoryListings.userId, userId), ne(inventoryListings.provider, "google_sheets")))
      .limit(1);
    if (!row || isBlockedDevSeedListingRow(row)) return undefined;
    return mapPublicShareListingRow(row);
  } catch (error) {
    console.warn("[inventory] flyer column select failed; loading core listing + extras", {
      listingId,
      error: error instanceof Error ? error.message : String(error),
    });
    const listing = await getInventoryListing(userId, listingId);
    if (!listing) return undefined;
    const extras = await tryLoadFlyerExtraFields(listingId);
    return { ...listing, ...extras };
  }
}

/** Assign an address slug once when MLS permission and address fields allow. */
export async function ensurePublicSlugForListing(listingId: string): Promise<string | null> {
  const [row] = await db
    .select({
      id: inventoryListings.id,
      publicSlug: inventoryListings.publicSlug,
      listingCompliance: inventoryListings.listingCompliance,
      addressLine1: inventoryListings.addressLine1,
      addressLine2: inventoryListings.addressLine2,
      city: inventoryListings.city,
      state: inventoryListings.state,
      zip: inventoryListings.zip,
    })
    .from(inventoryListings)
    .where(eq(inventoryListings.id, listingId))
    .limit(1);

  if (!row?.id || !canShowPublicStreetAddress(row.listingCompliance)) return null;

  const existingSlug = row.publicSlug?.trim();
  if (existingSlug) return existingSlug;

  const slugInput = normalizeListingSlugAddressInput({
    id: row.id,
    addressLine1: row.addressLine1,
    addressLine2: row.addressLine2,
    city: row.city,
    state: row.state,
    zip: row.zip,
  });

  const slug = buildListingPublicSlug(slugInput);
  if (!slug) {
    console.info("[inventory] public_slug not generated — insufficient address fields", {
      listingId,
      hasLine1: Boolean(slugInput.addressLine1?.trim()),
      hasCity: Boolean(slugInput.city?.trim()),
      hasState: Boolean(slugInput.state?.trim()),
      hasZip: Boolean(slugInput.zip?.trim()),
    });
    return null;
  }

  try {
    const [updated] = await db
      .update(inventoryListings)
      .set({ publicSlug: slug, updatedAt: new Date() })
      .where(and(eq(inventoryListings.id, listingId), isNull(inventoryListings.publicSlug)))
      .returning({ publicSlug: inventoryListings.publicSlug });

    return updated?.publicSlug?.trim() ?? slug;
  } catch (error) {
    console.warn("[inventory] public_slug persist failed", {
      listingId,
      slug,
      error: error instanceof Error ? error.message : String(error),
    });
    const [existing] = await db
      .select({ publicSlug: inventoryListings.publicSlug })
      .from(inventoryListings)
      .where(eq(inventoryListings.id, listingId))
      .limit(1);
    return existing?.publicSlug?.trim() ?? null;
  }
}

export async function getWorkspacePublishListingsPublicly(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ publishListingsPublicly: aiBusinessKnowledge.publishListingsPublicly })
    .from(aiBusinessKnowledge)
    .where(eq(aiBusinessKnowledge.userId, userId))
    .limit(1);
  return row?.publishListingsPublicly === true;
}

export async function setWorkspacePublishListingsPublicly(
  userId: string,
  enabled: boolean,
): Promise<void> {
  await db
    .insert(aiBusinessKnowledge)
    .values({ userId, publishListingsPublicly: enabled })
    .onConflictDoUpdate({
      target: aiBusinessKnowledge.userId,
      set: { publishListingsPublicly: enabled, updatedAt: new Date() },
    });
}

export async function setListingPublication(
  userId: string,
  listingId: string,
  publishPublicly: boolean,
): Promise<InventoryListing | undefined> {
  const listing = await getInventoryListing(userId, listingId);
  if (!listing) return undefined;

  const now = new Date();
  const patch: Partial<typeof inventoryListings.$inferInsert> = {
    publishPublicly,
    publishedAt: publishPublicly ? now : null,
    updatedAt: now,
  };

  if (publishPublicly) {
    const workspaceOn = await getWorkspacePublishListingsPublicly(userId);
    if (!workspaceOn) {
      throw new Error("Enable workspace public listing publishing in Business Profile first");
    }
    const rejection = getPublicListingPublishRejectionReason({
      status: listing.status,
      listingCompliance: normalizeListingCompliance(listing.listingCompliance),
    });
    if (rejection) {
      throw new Error(rejection);
    }
    await ensurePublicSlugForListing(listingId);
  }

  await db
    .update(inventoryListings)
    .set(patch)
    .where(and(eq(inventoryListings.id, listingId), eq(inventoryListings.userId, userId), ne(inventoryListings.provider, "google_sheets")));

  return getInventoryListing(userId, listingId);
}

export type ListingPublicationStats = {
  totalSynced: number;
  totalStoredRows: number;
  activeStored: number;
  listingsScanned: number;
  mlsEligible: number;
  publishedOnAgentPage: number;
  hiddenUnpublished: number;
  /** MLS-eligible listings not yet published (same as hiddenUnpublished). */
  eligibleToPublish: number;
  workspacePublishEnabled: boolean;
};

function listingCountConditions(userId: string) {
  const conditions = [eq(inventoryListings.userId, userId), ne(inventoryListings.provider, "google_sheets")];
  const devSeedExclude = devSeedListingExcludeCondition();
  if (devSeedExclude) conditions.push(devSeedExclude);
  return conditions;
}

export async function getListingPublicationStats(userId: string): Promise<ListingPublicationStats> {
  const workspaceOn = await getWorkspacePublishListingsPublicly(userId);
  const base = listingCountConditions(userId);
  const eligible = eligiblePublicationConditions(userId);

  const [totalRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventoryListings)
    .where(and(...base));

  const [activeRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventoryListings)
    .where(and(...base, inArray(inventoryListings.status, [...MATCHABLE_INVENTORY_STATUSES])));

  const [mlsRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventoryListings)
    .where(and(...eligible));

  const [publishedRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventoryListings)
    .where(and(...eligible, eq(inventoryListings.publishPublicly, true)));

  const [hiddenRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventoryListings)
    .where(and(...eligible, eq(inventoryListings.publishPublicly, false)));

  const mlsEligible = mlsRow?.count ?? 0;
  const publishedOnAgentPage = workspaceOn ? (publishedRow?.count ?? 0) : 0;
  const hiddenUnpublished = hiddenRow?.count ?? 0;
  const totalStoredRows = totalRow?.count ?? 0;
  const activeStored = activeRow?.count ?? 0;

  return {
    totalSynced: totalStoredRows,
    totalStoredRows,
    activeStored,
    listingsScanned: 0,
    mlsEligible,
    publishedOnAgentPage,
    hiddenUnpublished,
    eligibleToPublish: hiddenUnpublished,
    workspacePublishEnabled: workspaceOn,
  };
}

export type BulkPublishEligibleListingsResult = {
  published: number;
  eligibleBefore: number;
};

export async function bulkPublishEligibleListings(
  userId: string,
): Promise<BulkPublishEligibleListingsResult> {
  const workspaceOn = await getWorkspacePublishListingsPublicly(userId);
  if (!workspaceOn) {
    throw new Error("Enable workspace public listing publishing in Business Profile first");
  }

  const rows = await db
    .select({
      id: inventoryListings.id,
      status: inventoryListings.status,
      listingCompliance: inventoryListings.listingCompliance,
    })
    .from(inventoryListings)
    .where(and(...eligiblePublicationConditions(userId), eq(inventoryListings.publishPublicly, false)));

  const eligibleBefore = rows.length;
  const now = new Date();
  let published = 0;

  for (const row of rows) {
    const rejection = getPublicListingPublishRejectionReason({
      status: row.status,
      listingCompliance: normalizeListingCompliance(row.listingCompliance),
    });
    if (rejection) continue;

    await ensurePublicSlugForListing(row.id);
    await db
      .update(inventoryListings)
      .set({
        publishPublicly: true,
        publishedAt: now,
        updatedAt: now,
      })
      .where(and(eq(inventoryListings.id, row.id), eq(inventoryListings.userId, userId)));
    published += 1;
  }

  return { published, eligibleBefore };
}

export type BulkUnpublishListingsResult = {
  unpublished: number;
};

export async function bulkUnpublishAllListings(userId: string): Promise<BulkUnpublishListingsResult> {
  const now = new Date();
  const updated = await db
    .update(inventoryListings)
    .set({
      publishPublicly: false,
      publishedAt: null,
      updatedAt: now,
    })
    .where(and(eq(inventoryListings.userId, userId), eq(inventoryListings.publishPublicly, true)))
    .returning({ id: inventoryListings.id });

  return { unpublished: updated.length };
}

function eligiblePublicationConditions(userId: string) {
  const conditions = [
    eq(inventoryListings.userId, userId),
    inArray(inventoryListings.status, [...MATCHABLE_INVENTORY_STATUSES]),
    publicListingMlsGateSql(),
  ];
  const devSeedExclude = devSeedListingExcludeCondition();
  if (devSeedExclude) conditions.push(devSeedExclude);
  return conditions;
}

async function applyDirectShareMlsGate(
  listing: InventoryListing | undefined,
): Promise<InventoryListing | undefined> {
  if (!listing || listing.provider === "google_sheets") return undefined;
  if (
    !canDirectShareListing({
      status: listing.status,
      listingCompliance: normalizeListingCompliance(listing.listingCompliance),
    })
  ) {
    return undefined;
  }
  return listing;
}

function isShareablePublicListingRow(row: { status: string; providerListingId: string }): boolean {
  if (row.status !== "active" && row.status !== "coming_soon") return false;
  if (isBlockedDevSeedListingRow(row as InventoryListing)) return false;
  return true;
}

/** Public share page — active/coming_soon listings only. */
export async function getPublicShareListing(listingId: string): Promise<InventoryListing | undefined> {
  try {
    const [row] = await db
      .select(PUBLIC_SHARE_LISTING_SELECT)
      .from(inventoryListings)
      .where(eq(inventoryListings.id, listingId))
      .limit(1);
    if (!row || isBlockedDevSeedListingRow(row)) return undefined;
    if (!isShareablePublicListingRow(row)) return undefined;
    return applyDirectShareMlsGate(mapPublicShareListingRow(row));
  } catch (error) {
    console.warn("[public-listing] combined share listing select failed; retrying without flyer columns", {
      listingId,
      error: error instanceof Error ? error.message : String(error),
    });
    try {
      const [row] = await db
        .select(MATCHING_LISTING_SELECT)
        .from(inventoryListings)
        .where(eq(inventoryListings.id, listingId))
        .limit(1);
      if (!row || isBlockedDevSeedListingRow(row)) return undefined;
      if (!isShareablePublicListingRow(row)) return undefined;

      const extras = await tryLoadFlyerExtraFields(listingId);
      return applyDirectShareMlsGate({ ...inventoryListingFromMatchingRow(row), ...extras });
    } catch (fallbackError) {
      console.error("[public-listing] failed to load listing row", {
        listingId,
        error: fallbackError instanceof Error ? fallbackError.message : String(fallbackError),
      });
      throw fallbackError;
    }
  }
}

/** Resolve public listing by UUID (first) or public_slug (second). */
export async function resolvePublicShareListing(
  identifier: string,
): Promise<InventoryListing | undefined> {
  const trimmed = identifier.trim();
  if (!trimmed) return undefined;
  if (isListingShareUuid(trimmed)) {
    return getPublicShareListing(trimmed);
  }
  return getPublicShareListingBySlug(trimmed);
}

async function getPublicShareListingBySlug(slug: string): Promise<InventoryListing | undefined> {
  const normalizedSlug = slug.trim().toLowerCase();
  if (!normalizedSlug) return undefined;

  try {
    const [row] = await db
      .select(PUBLIC_SHARE_LISTING_SELECT)
      .from(inventoryListings)
      .where(sql`lower(${inventoryListings.publicSlug}) = ${normalizedSlug}`)
      .limit(1);
    if (!row || isBlockedDevSeedListingRow(row)) return undefined;
    if (!isShareablePublicListingRow(row)) return undefined;
    // Retire restricted legacy address URLs. Redirecting them to the UUID can
    // loop for visitors who cached the former permanent UUID-to-slug redirect.
    if (!getPublicListingAddressSlug(row.publicSlug, row.listingCompliance)) return undefined;
    return applyDirectShareMlsGate(mapPublicShareListingRow(row));
  } catch (error) {
    console.warn("[public-listing] slug lookup failed", {
      slug,
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

export type PublicListingSitemapEntry = {
  id: string;
  publicSlug: string | null;
  listingCompliance: InventoryListing["listingCompliance"];
  lastmod: Date;
};

function publicShareableListingConditions() {
  const conditions = [
    inArray(inventoryListings.status, [...MATCHABLE_INVENTORY_STATUSES]),
  ];
  const devSeedExclude = devSeedListingExcludeCondition();
  if (devSeedExclude) conditions.push(devSeedExclude);
  return conditions;
}

function publishedSitemapListingConditions() {
  const conditions = [
    ...publicShareableListingConditions(),
    eq(inventoryListings.publishPublicly, true),
    publicListingMlsGateSql(),
  ];
  return conditions;
}

export async function countPublicShareableListings(): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventoryListings)
    .innerJoin(aiBusinessKnowledge, eq(inventoryListings.userId, aiBusinessKnowledge.userId))
    .where(
      and(
        ...publishedSitemapListingConditions(),
        eq(aiBusinessKnowledge.publishListingsPublicly, true),
      ),
    );
  return row?.count ?? 0;
}

export async function fetchPublicListingSitemapEntries(
  offset: number,
  limit: number,
): Promise<PublicListingSitemapEntry[]> {
  const rows = await db
    .select({
      id: inventoryListings.id,
      publicSlug: inventoryListings.publicSlug,
      listingCompliance: inventoryListings.listingCompliance,
      lastmod: sql<Date>`GREATEST(
        ${inventoryListings.updatedAt},
        ${inventoryListings.syncedAt},
        COALESCE(${inventoryListings.sourceUpdatedAt}, ${inventoryListings.syncedAt})
      )`,
    })
    .from(inventoryListings)
    .innerJoin(aiBusinessKnowledge, eq(inventoryListings.userId, aiBusinessKnowledge.userId))
    .where(
      and(
        ...publishedSitemapListingConditions(),
        eq(aiBusinessKnowledge.publishListingsPublicly, true),
      ),
    )
    .orderBy(desc(inventoryListings.updatedAt))
    .limit(limit)
    .offset(offset);

  return rows.map((row) => ({
    id: row.id,
    publicSlug: row.publicSlug ?? null,
    listingCompliance: row.listingCompliance,
    lastmod: row.lastmod instanceof Date ? row.lastmod : new Date(row.lastmod),
  }));
}

export type ListingDirectShareMeta = {
  allowed: boolean;
  blockedReason: string | null;
};

export function getListingDirectShareMeta(listing: InventoryListing): ListingDirectShareMeta {
  const blockedReason = getDirectShareRejectionReason({
    status: listing.status,
    listingCompliance: normalizeListingCompliance(listing.listingCompliance),
  });
  return {
    allowed: blockedReason == null,
    blockedReason,
  };
}

/** Create or reuse slug and return a direct-share URL (does not set publishPublicly). */
export async function createDirectShareLinkForUserListing(
  userId: string,
  listingId: string,
  appOrigin: string,
): Promise<{ shareUrl: string; publicSlug: string | null; indexedPublicListing: boolean }> {
  const listing = await getInventoryListing(userId, listingId);
  if (!listing) {
    throw new Error("Listing not found");
  }

  const rejection = getDirectShareRejectionReason({
    status: listing.status,
    listingCompliance: normalizeListingCompliance(listing.listingCompliance),
  });
  if (rejection) {
    throw new Error(rejection);
  }

  const publicSlug = await ensurePublicSlugForListing(listingId);
  const refreshed = (await getInventoryListing(userId, listingId)) ?? listing;
  const workspaceOn = await getWorkspacePublishListingsPublicly(userId);
  const indexedPublicListing = canResolveIndexedPublicListing({
    workspacePublishListingsPublicly: workspaceOn,
    listingPublishPublicly: refreshed.publishPublicly,
    status: refreshed.status,
    listingCompliance: normalizeListingCompliance(refreshed.listingCompliance),
  });

  const resolvedSlug = getPublicListingAddressSlug(
    publicSlug,
    refreshed.listingCompliance,
  );
  const shareUrl = buildListingCanonicalShareUrl({ listingId, publicSlug: resolvedSlug }, appOrigin);

  return {
    shareUrl,
    publicSlug: resolvedSlug,
    indexedPublicListing,
  };
}

export type PublicListingFlyerData = {
  listing: InventoryListing;
  agent: PublicListingFlyerAgent;
  companyLogoUrl: string | null;
  shareUrl: string;
  indexedPublicListing: boolean;
};

/** Authenticated agent preview — no MLS publish gate; not for public discovery. */
export async function getAuthenticatedListingFlyerPreviewData(
  userId: string,
  listingId: string,
  appOrigin: string,
): Promise<PublicListingFlyerData | undefined> {
  const listing = await getInventoryListingWithFlyerFields(userId, listingId);
  if (!listing || isBlockedDevSeedListingRow(listing)) return undefined;

  const publicSlug = await ensurePublicSlugForListing(listingId);
  const resolvedSlug = getPublicListingAddressSlug(
    publicSlug,
    listing.listingCompliance,
  );
  const shareUrl = buildListingCanonicalShareUrl(
    { listingId: listing.id, publicSlug: resolvedSlug },
    appOrigin,
  );

  const { resolvePublicListingAgent } = await import("../businessProfileService");
  const resolved = await resolvePublicListingAgent(listing.userId);
  const { companyLogoUrl, ...agent } = resolved;

  return {
    listing: { ...listing, publicSlug: resolvedSlug },
    agent,
    companyLogoUrl,
    shareUrl,
    indexedPublicListing: false,
  };
}

/** Listing + sanitized agent branding for public flyer (no CRM contact data). */
export async function getPublicListingFlyerData(
  identifier: string,
  appOrigin: string,
): Promise<PublicListingFlyerData | undefined> {
  let listing: InventoryListing | undefined;
  try {
    listing = await resolvePublicShareListing(identifier);
  } catch (error) {
    console.error("[public-listing] resolvePublicShareListing failed", {
      identifier,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
  if (!listing) {
    console.info("[public-listing] listing not found or not shareable", { identifier });
    return undefined;
  }

  const publicSlug = await ensurePublicSlugForListing(listing.id);
  const resolvedSlug = getPublicListingAddressSlug(
    publicSlug,
    listing.listingCompliance,
  );
  const shareUrl = buildListingCanonicalShareUrl(
    { listingId: listing.id, publicSlug: resolvedSlug },
    appOrigin,
  );

  try {
    const { resolvePublicListingAgent } = await import("../businessProfileService");
    const resolved = await resolvePublicListingAgent(listing.userId);
    const { companyLogoUrl, ...agent } = resolved;
    const workspaceOn = await getWorkspacePublishListingsPublicly(listing.userId);
    const indexedPublicListing = canResolveIndexedPublicListing({
      workspacePublishListingsPublicly: workspaceOn,
      listingPublishPublicly: listing.publishPublicly,
      status: listing.status,
      listingCompliance: normalizeListingCompliance(listing.listingCompliance),
    });

    return {
      listing: { ...listing, publicSlug: resolvedSlug },
      agent,
      companyLogoUrl,
      shareUrl,
      indexedPublicListing,
    };
  } catch (error) {
    console.error("[public-listing] failed to load agent profile for flyer", {
      listingId: listing.id,
      identifier,
      userId: listing.userId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

export async function getInventoryListingsByIds(
  userId: string,
  listingIds: string[],
): Promise<InventoryListing[]> {
  if (listingIds.length === 0) return [];
  const rows = await db
    .select()
    .from(inventoryListings)
    .where(and(eq(inventoryListings.userId, userId), inArray(inventoryListings.id, listingIds), ne(inventoryListings.provider, "google_sheets")));
  if (!isProductionDevSeedGuardEnabled()) return rows;
  return rows.filter((row) => !isDevSeedProviderListingId(row.providerListingId));
}

/** Active listings flagged new or price-reduced since last sync — for opportunity rebuild. */
export async function fetchActiveListingsWithOpportunityAlerts(
  userId: string,
  sourceId?: string,
): Promise<InventoryListing[]> {
  const conditions = [
    eq(inventoryListings.userId, userId),
    inArray(inventoryListings.status, [...MATCHABLE_INVENTORY_STATUSES]),
    or(
      eq(inventoryListings.syncAlertStatus, "new"),
      and(
        eq(inventoryListings.syncAlertStatus, "price_changed"),
        sql`${inventoryListings.previousPriceCents} IS NOT NULL`,
        sql`${inventoryListings.priceCents} IS NOT NULL`,
        sql`${inventoryListings.priceCents} < ${inventoryListings.previousPriceCents}`,
      ),
    ),
  ];
  if (sourceId) conditions.push(eq(inventoryListings.sourceId, sourceId));
  const devSeedExclude = devSeedListingExcludeCondition();
  if (devSeedExclude) conditions.push(devSeedExclude);

  return db
    .select()
    .from(inventoryListings)
    .where(and(...conditions, publicListingMlsGateSql()))
    .orderBy(desc(inventoryListings.syncedAt));
}
