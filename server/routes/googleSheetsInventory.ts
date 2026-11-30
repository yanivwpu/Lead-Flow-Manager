import { createHmac, timingSafeEqual } from "node:crypto";
import type { Express, Request, Response } from "express";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../drizzle/db";
import { inventorySources, type InventorySource } from "@shared/schema";
import { sheetMappingSchema, sheetTemplate } from "@shared/inventory/googleSheetsInventory";
import { RGE_INVENTORY_SETTINGS_HASH, RGE_TEMPLATE_DETAIL_PATH } from "@shared/rgePaths";
import { requireInboxWorkspace, isInboxAdmin, inboxWorkspaceId } from "../inboxWorkspaceAccess";
import { canManageSheets } from "../inventory/googleSheetsAccess";
import { changeSheetsSync, sheetsSyncView } from "../inventory/googleSheetsSync";
export { canManageSheets, sheetsPilotWorkspaceAllowed } from "../inventory/googleSheetsAccess";
import { getInventorySourceByProvider, encryptSourceCredentials, decryptSourceCredentials } from "../inventory/inventoryDb";
import { isEncrypted } from "../userTwilio";
import {
  SheetsError, listSheetsTabs, newSheetsSecret, readSheetHeaders, readSheetPreview,
  sheetsAuthorizationUrl, sheetsCallbackPath, sheetsOAuthReady, sheetsToken, spreadsheetIdFromUrl, validSheetsState,
  sheetsScope,
} from "../inventory/providers/googleSheetsInventoryAdapter";

const base = "/api/inventory/google-sheets";
const provider = "google_sheets";
const sheetInput = z.object({ url: z.string().trim().max(2048), tabId: z.number().int().min(0).max(2147483647) });
const previewInput = sheetInput.extend({ mapping: sheetMappingSchema });
const confirmInput = previewInput.extend({ authorization: z.literal(true), proof: z.string().regex(/^[a-f0-9]{64}$/), replaceDataset: z.boolean().optional() });

declare module "express-session" {
  interface SessionData {
    rgeSheetsOAuth?: {
      state: string;
      verifier: string;
      actor: string;
      workspace: string;
      session: string;
      expires: number;
    };
  }
}

function saveSession(req: Request) {
  return new Promise<void>((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
}

function scopedSource(workspace: string) {
  return and(eq(inventorySources.userId, workspace), eq(inventorySources.provider, provider));
}

function sourceConfig(source?: InventorySource) {
  return source?.config as Record<string, unknown> | undefined;
}

function workspaceRoute(access: typeof canManageSheets, handler: (req: Request, res: Response, workspace: string) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    try {
      const workspace = inboxWorkspaceId(req);
      if (!await access(workspace, isInboxAdmin(req))) throw new SheetsError("accessRequired", 403);
      const expectedWorkspace = req.get("X-RGE-Sheets-Workspace");
      if (expectedWorkspace !== undefined && expectedWorkspace !== workspace) throw new SheetsError("workspaceChanged", 409);
      await handler(req, res, workspace);
    } catch (error) {
      if (error instanceof z.ZodError) res.status(400).json({ code: "invalidInput" });
      else if (error instanceof SheetsError) res.status(error.status).json({ code: error.code });
      else res.status(500).json({ code: "unexpected" });
    }
  };
}

async function withAccess(workspace: string) {
  const source = await getInventorySourceByProvider(workspace, provider);
  const config = sourceConfig(source);
  const encrypted = (source?.credentialsEnc as Record<string, unknown> | undefined)?.refreshToken;
  if (!source || typeof config?.grant !== "string" || typeof encrypted !== "string" || !isEncrypted(encrypted)) {
    throw new SheetsError("reconnectRequired", 409);
  }
  const { refreshToken } = decryptSourceCredentials({ refreshToken: encrypted });
  if (typeof refreshToken !== "string" || !refreshToken || refreshToken === encrypted) throw new SheetsError("reconnectRequired", 409);
  try {
    const { accessToken } = await sheetsToken({ refreshToken });
    return { accessToken, grant: config.grant };
  } catch (error) {
    if (error instanceof SheetsError && ["reconnectRequired", "scopeRequired"].includes(error.code)) {
      await db.update(inventorySources).set({ connectionStatus: "error", updatedAt: new Date() })
        .where(and(scopedSource(workspace), sql`${inventorySources.config}->>'grant' = ${config.grant}`));
    }
    throw error;
  }
}

async function readSelectedTab(workspace: string, input: z.infer<typeof sheetInput>) {
  const spreadsheetId = spreadsheetIdFromUrl(input.url);
  const { accessToken, grant } = await withAccess(workspace);
  const tab = (await listSheetsTabs(spreadsheetId, accessToken)).find(item => item.id === input.tabId);
  if (!tab) throw new SheetsError("tabMissing");
  return { spreadsheetId, tab, accessToken, grant };
}

function previewProof(req: Request, grant: string, digest: string) {
  return createHmac("sha256", grant).update(req.sessionID + ":" + digest).digest("hex");
}

export function registerGoogleSheetsInventoryRoutes(app: Express, access = canManageSheets) {
  app.get(base, requireInboxWorkspace, workspaceRoute(access, async (_req, res, workspace) => {
    const source = await getInventorySourceByProvider(workspace, provider);
    const config = sourceConfig(source);
    const dataset = config?.dataset as { spreadsheetId: string; tabId: number; mapping: unknown; title?: string } | undefined;
    res.json({
      workspaceId: workspace, available: sheetsOAuthReady(), status: source?.connectionStatus ?? "disconnected",
      dataset: dataset && { spreadsheetId: dataset.spreadsheetId, tabId: dataset.tabId, mapping: dataset.mapping, title: dataset.title },
      sync: sheetsSyncView(source),
    });
  }));

  app.post(base + "/oauth", requireInboxWorkspace, workspaceRoute(access, async (req, res, workspace) => {
    const pending = {
      state: newSheetsSecret(), verifier: newSheetsSecret(), actor: req.user!.id,
      workspace, session: req.sessionID, expires: Date.now() + 10 * 60 * 1000,
    };
    const url = sheetsAuthorizationUrl(pending.state, pending.verifier);
    await db.insert(inventorySources).values({
      userId: workspace, provider, displayName: "Google Sheets", isActive: false,
      config: { pending: pending.state },
    }).onConflictDoUpdate({
      target: [inventorySources.userId, inventorySources.provider],
      set: { config: sql`${inventorySources.config} || jsonb_build_object('pending', ${pending.state}::text)`, updatedAt: new Date() },
    });
    req.session.rgeSheetsOAuth = pending;
    await saveSession(req);
    res.json({ url });
  }));

  app.get(sheetsCallbackPath, requireInboxWorkspace, async (req, res) => {
    const returnTo = (value: string) => RGE_TEMPLATE_DETAIL_PATH + "?sheets=" + value + "#" + RGE_INVENTORY_SETTINGS_HASH;
    res.setHeader("Referrer-Policy", "no-referrer");
    try {
      const workspace = inboxWorkspaceId(req);
      const pending = req.session.rgeSheetsOAuth;
      if (!pending || typeof req.query.state !== "string" || !validSheetsState(pending, {
        state: req.query.state, actor: req.user!.id, workspace, session: req.sessionID,
      })) return res.redirect(303, returnTo("invalidState"));
      if (!await access(workspace, isInboxAdmin(req))) throw new SheetsError("accessRequired", 403);
      delete req.session.rgeSheetsOAuth;
      await saveSession(req);
      if (typeof req.query.code !== "string" || req.query.code.length > 4096) return res.redirect(303, returnTo("authorizationCancelled"));
      const token = await sheetsToken({ code: req.query.code, verifier: pending.verifier });
      if (!await access(workspace, isInboxAdmin(req))) throw new SheetsError("accessRequired", 403);
      const credentialsEnc = encryptSourceCredentials({ refreshToken: token.refreshToken });
      const config = JSON.stringify({ grant: newSheetsSecret(), grantActor: pending.actor, scope: sheetsScope, sync: { mode: "inactive" } });
      const [saved] = await db.update(inventorySources).set({
        credentialsEnc, config: sql`(${inventorySources.config} - 'pending') || ${config}::jsonb`,
        connectionStatus: sql`case when ${inventorySources.config} ? 'dataset' then 'connected' else 'configuring' end`,
        lastSyncAt: null, lastSyncStats: {}, lastSyncStatus: null, lastSyncError: null, updatedAt: new Date(),
      }).where(and(scopedSource(workspace), sql`${inventorySources.config}->>'pending' = ${pending.state}`))
        .returning({ id: inventorySources.id });
      return res.redirect(303, returnTo(saved ? "authorized" : "invalidState"));
    } catch (error) {
      return res.redirect(303, returnTo(error instanceof SheetsError ? error.code : "unexpected"));
    }
  });

  app.post(base + "/tabs", requireInboxWorkspace, workspaceRoute(access, async (req, res, workspace) => {
    const { url } = sheetInput.pick({ url: true }).parse(req.body);
    const id = spreadsheetIdFromUrl(url);
    const { accessToken } = await withAccess(workspace);
    const tabs = await listSheetsTabs(id, accessToken);
    res.json({ tabs: tabs.map(({ id, title }) => ({ id, title })) });
  }));

  app.post(base + "/headers", requireInboxWorkspace, workspaceRoute(access, async (req, res, workspace) => {
    const { spreadsheetId, tab, accessToken } = await readSelectedTab(workspace, sheetInput.parse(req.body));
    res.json(await readSheetHeaders(spreadsheetId, accessToken, tab));
  }));

  app.post(base + "/preview", requireInboxWorkspace, workspaceRoute(access, async (req, res, workspace) => {
    const input = previewInput.parse(req.body);
    const { spreadsheetId, tab, accessToken, grant } = await readSelectedTab(workspace, input);
    const { preview, digest } = await readSheetPreview(spreadsheetId, accessToken, tab, input.mapping);
    res.json({ preview, proof: previewProof(req, grant, digest) });
  }));

  app.post(base + "/confirm", requireInboxWorkspace, workspaceRoute(access, async (req, res, workspace) => {
    const input = confirmInput.parse(req.body);
    const { spreadsheetId, tab, accessToken, grant } = await readSelectedTab(workspace, input);
    const { preview, mappedHeaders, digest } = await readSheetPreview(spreadsheetId, accessToken, tab, input.mapping);
    if (!timingSafeEqual(Buffer.from(input.proof, "hex"), Buffer.from(previewProof(req, grant, digest), "hex"))) {
      throw new SheetsError("previewChanged", 409);
    }
    if (!preview.valid) throw new SheetsError("noValidRows");
    const dataset = { spreadsheetId, tabId: tab.id, title: tab.title, mapping: input.mapping, mappedHeaders, version: 1 };
    const saved = await db.transaction(async tx => {
      const [source] = await tx.select().from(inventorySources).where(scopedSource(workspace)).for("update");
      const config = sourceConfig(source);
      if (!source || config?.grant !== grant) throw new SheetsError("reconnectRequired", 409);
      const previous = config.dataset as { spreadsheetId: string; tabId: number } | undefined;
      const replacing = !!previous && (previous.spreadsheetId !== spreadsheetId || previous.tabId !== tab.id);
      if (replacing && !input.replaceDataset) throw new SheetsError("replaceDatasetRequired", 409);
      const [result] = await tx.update(inventorySources).set({
        config: { ...config, dataset, datasetGeneration: replacing ? newSheetsSecret() : config.datasetGeneration ?? newSheetsSecret(),
          attestation: { actor: req.user!.id, at: new Date().toISOString(), version: 1 }, sync: { mode: "inactive" } },
        connectionStatus: "connected", lastSyncAt: null, lastSyncStatus: null, lastSyncError: null, lastSyncStats: {},
        updatedAt: new Date(),
      }).where(eq(inventorySources.id, source.id)).returning();
      return result;
    });
    res.json({ status: "connected", dataset: { spreadsheetId, tabId: tab.id, title: tab.title, mapping: input.mapping }, sync: sheetsSyncView(saved) });
  }));

  app.post(base + "/sync", requireInboxWorkspace, workspaceRoute(access, async (req, res, workspace) => {
    const action = z.enum(["activate", "sync", "pause", "resume"]).parse(req.body?.action);
    res.json({ sync: await changeSheetsSync(workspace, action) });
  }));

  app.delete(base, requireInboxWorkspace, workspaceRoute(access, async (_req, res, workspace) => {
    await db.update(inventorySources).set({
      credentialsEnc: {},
      config: sql`jsonb_strip_nulls(jsonb_build_object('reservation', ${inventorySources.config}->'reservation'))`,
      connectionStatus: "disconnected_by_user", isActive: false,
      lastSyncAt: null, lastSyncStatus: null, lastSyncError: null, lastSyncStats: {}, updatedAt: new Date(),
    }).where(scopedSource(workspace));
    res.json({ status: "disconnected_by_user" });
  }));

  app.get(base + "/template", requireInboxWorkspace, workspaceRoute(access, async (_req, res) => {
    res.type("text/csv; charset=utf-8").attachment("rge-property-inventory.csv").send(sheetTemplate);
  }));
}
