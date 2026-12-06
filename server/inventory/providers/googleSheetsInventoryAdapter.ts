import { createHash, randomBytes } from "node:crypto";
import type { InventoryProviderAdapter } from "./types";
import { getAppOrigin } from "../../urlOrigins";
import { requiredSheetFields, type SheetField, type SheetMapping } from "@shared/inventory/googleSheetsInventory";
import { normalizedInventoryListingSchema, type NormalizedInventoryListing } from "@shared/inventory/inventoryListingSchema";
import { detectSheetMapping, previewSheetRows } from "./googleSheetsMapping";

export const sheetsScope = "https://www.googleapis.com/auth/spreadsheets.readonly";
export const sheetsCallbackPath = "/api/inventory/google-sheets/oauth/callback";
export const newSheetsSecret = () => randomBytes(32).toString("base64url");
export const sheetsDigest = (value: string) => createHash("sha256").update(value).digest("base64url");

export class SheetsError extends Error {
  constructor(public code: string, public status = 400) { super(code); }
}

function oauthConfig() {
  const clientId = process.env.RGE_GOOGLE_SHEETS_CLIENT_ID?.trim();
  const clientSecret = process.env.RGE_GOOGLE_SHEETS_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret || !(process.env.TWILIO_ENCRYPTION_KEY || process.env.SESSION_SECRET)?.trim()) return null;
  return { clientId, clientSecret, redirectUri: getAppOrigin() + sheetsCallbackPath };
}

export const sheetsOAuthReady = () => !!oauthConfig();

type OAuthState = { state: string; actor: string; workspace: string; session: string; expires: number };

export function validSheetsState(
  stored: OAuthState | undefined,
  request: Omit<OAuthState, "expires">,
  now = Date.now(),
) {
  return !!stored && stored.expires > now && stored.state === request.state && stored.actor === request.actor &&
    stored.workspace === request.workspace && stored.session === request.session;
}

export function sheetsAuthorizationUrl(state: string, verifier: string) {
  const config = oauthConfig();
  if (!config) throw new SheetsError("oauthUnavailable", 503);
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: sheetsScope,
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: sheetsDigest(verifier),
    code_challenge_method: "S256",
  });
  return "https://accounts.google.com/o/oauth2/v2/auth?" + params.toString();
}

async function googleResponse(url: string, init?: RequestInit) {
  try {
    return await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(12000) });
  } catch {
    throw new SheetsError("googleUnavailable", 502);
  }
}

export async function sheetsToken(grant: { code: string; verifier: string } | { refreshToken: string }) {
  const config = oauthConfig();
  if (!config) throw new SheetsError("oauthUnavailable", 503);
  const params = new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret });
  if ("code" in grant) {
    params.set("grant_type", "authorization_code");
    params.set("code", grant.code);
    params.set("code_verifier", grant.verifier);
    params.set("redirect_uri", config.redirectUri);
  } else {
    params.set("grant_type", "refresh_token");
    params.set("refresh_token", grant.refreshToken);
  }
  const response = await googleResponse("https://oauth2.googleapis.com/token", { method: "POST", body: params });
  if (response.status === 429) throw new SheetsError("sheetsRateLimited", 429);
  const token = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (token.error === "invalid_grant") throw new SheetsError("reconnectRequired", 409);
    throw new SheetsError("googleUnavailable", 502);
  }
  if (("code" in grant || token.scope !== undefined) &&
    (typeof token.scope !== "string" || !token.scope.split(/\s+/).includes(sheetsScope))) {
    throw new SheetsError("scopeRequired", 403);
  }
  if (typeof token.access_token !== "string" || !token.access_token ||
    ("code" in grant && (typeof token.refresh_token !== "string" || !token.refresh_token))) {
    throw new SheetsError("reconnectRequired", 409);
  }
  return { accessToken: token.access_token as string, refreshToken: token.refresh_token as string | undefined };
}

export function spreadsheetIdFromUrl(value: string) {
  try {
    const url = new URL(value);
    const id = url.pathname.match(/^\/spreadsheets\/d\/([A-Za-z0-9_-]{10,128})(?:\/(?:edit|view))?\/?$/)?.[1];
    if (url.origin === "https://docs.google.com" && !url.username && !url.password && id) return id;
  } catch { /* invalid URL */ }
  throw new SheetsError("invalidUrl");
}

async function readSpreadsheet(id: string, accessToken: string, params: URLSearchParams) {
  if (!/^[A-Za-z0-9_-]{10,128}$/.test(id)) throw new SheetsError("invalidUrl");
  const response = await googleResponse("https://sheets.googleapis.com/v4/spreadsheets/" + id + "?" + params, {
    headers: { Authorization: "Bearer " + accessToken },
  });
  if (response.status === 429) throw new SheetsError("sheetsRateLimited", 429);
  if (response.status === 401) throw new SheetsError("reconnectRequired", 409);
  if (response.status === 403 || response.status === 404) throw new SheetsError("sheetAccess", 403);
  if (!response.ok || !response.body) throw new SheetsError("googleUnavailable", 502);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4_000_000) {
        await reader.cancel();
        throw new SheetsError("sheetTooLarge");
      }
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } catch (error) {
    if (error instanceof SheetsError) throw error;
    throw new SheetsError("googleUnavailable", 502);
  }
}

type Tab = { id: number; title: string; rows: number; columns: number };

export async function listSheetsTabs(id: string, accessToken: string): Promise<Tab[]> {
  const data = await readSpreadsheet(id, accessToken, new URLSearchParams({
    fields: "sheets(properties(sheetId,title,sheetType,gridProperties(rowCount,columnCount)))",
  }));
  return (data.sheets ?? []).flatMap(({ properties: p }: any) =>
    p?.sheetType === "GRID" && Number.isSafeInteger(p.sheetId) && typeof p.title === "string" &&
      Number.isSafeInteger(p.gridProperties?.rowCount) && Number.isSafeInteger(p.gridProperties?.columnCount)
      ? [{ id: p.sheetId, title: p.title, rows: p.gridProperties.rowCount, columns: p.gridProperties.columnCount }] : [],
  );
}

function a1Column(index: number): string {
  return (index < 26 ? "" : a1Column(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + index % 26);
}

function qualifiedRange(tab: Tab, range: string) {
  return "'" + tab.title.replace(/'/g, "''") + "'!" + range;
}

async function readGrid(id: string, token: string, tab: Tab, ranges: string[]) {
  const params = new URLSearchParams({ fields: "sheets(properties(sheetId),data(startRow,startColumn,rowData(values(formattedValue,effectiveValue))))" });
  for (const range of ranges) params.append("ranges", qualifiedRange(tab, range));
  const data = await readSpreadsheet(id, token, params);
  const sheet = data.sheets?.find((item: any) => item.properties?.sheetId === tab.id);
  if (!sheet || !Array.isArray(sheet.data) || sheet.data.length !== ranges.length) throw new SheetsError("tabMissing");
  return sheet.data as { startRow?: number; startColumn?: number; rowData?: { values?: Cell[] }[] }[];
}

type Cell = { formattedValue?: string; effectiveValue?: { numberValue?: number; stringValue?: string; errorValue?: unknown } };

export async function readSheetHeaders(id: string, token: string, tab: Tab) {
  const [grid] = await readGrid(id, token, tab, ["A1:" + a1Column(Math.min(tab.columns, 100) - 1) + "1"]);
  const headers = (grid.rowData?.[0]?.values ?? []).map(cell => (cell.formattedValue ?? "").trim().slice(0, 250));
  return { headers, mapping: detectSheetMapping(headers) };
}

export async function readSheetPreview(id: string, token: string, tab: Tab, mapping: SheetMapping, collect?: Parameters<typeof previewSheetRows>[1]) {
  if (tab.rows > 5000) throw new SheetsError("sheetTooLarge");
  const { headers } = await readSheetHeaders(id, token, tab);
  if (requiredSheetFields.some(field => mapping[field] === undefined) ||
    Object.values(mapping).some(index => !headers[index])) throw new SheetsError("mappingRequired");
  const entries = Object.entries(mapping) as [SheetField, number][];
  const fields = new Map(entries.map(([field, column]) => [column, field]));
  const rows: Partial<Record<SheetField, unknown>>[] = Array.from({ length: Math.max(0, tab.rows - 1) }, () => ({}));
  if (rows.length) {
    const grid = await readGrid(id, token, tab, entries.map(([, index]) => {
      const column = a1Column(index);
      return column + "2:" + column + tab.rows;
    }));
    const seen = new Set<number>();
    for (const column of grid) {
      const index = column.startColumn ?? 0;
      const field = fields.get(index);
      if (!field || seen.has(index) || column.startRow !== 1 ||
        (column.rowData !== undefined && (!Array.isArray(column.rowData) || column.rowData.length > rows.length))) throw new SheetsError("googleUnavailable", 502);
      seen.add(index);
      column.rowData?.forEach(({ values }, offset) => {
        const cell = values?.[0];
        if (!cell || !rows[offset]) return;
        if (cell.effectiveValue?.errorValue) throw new SheetsError("ambiguousInventory");
        rows[offset][field] = ["id", "postal", "updated"].includes(field) ? cell.formattedValue :
          cell.effectiveValue?.numberValue ?? cell.effectiveValue?.stringValue ?? cell.formattedValue;
      });
    }
  }
  const preview = previewSheetRows(rows, collect);
  const mappedHeaders = Object.fromEntries(entries.map(([field, index]) => [field, headers[index]]));
  return { preview, mappedHeaders, digest: sheetsDigest(JSON.stringify({ id, tab: tab.id, mappedHeaders, mapping, rows })) };
}

export type SheetsDataset = {
  spreadsheetId: string;
  tabId: number;
  mapping: SheetMapping;
  mappedHeaders: Record<string, string>;
  version: 1;
  title?: string;
};

export async function fetchSheetsSnapshot(dataset: SheetsDataset, accessToken: string) {
  const tab = (await listSheetsTabs(dataset.spreadsheetId, accessToken)).find(item => item.id === dataset.tabId);
  if (!tab) throw new SheetsError("tabMissing");
  const records: Record<string, unknown>[] = [];
  const present = new Set<string>();
  let identityMissing = false;
  const { preview, mappedHeaders } = await readSheetPreview(dataset.spreadsheetId, accessToken, tab, dataset.mapping, (id, valid) => {
    if (!id || id.length > 250) identityMissing = true;
    else present.add(id);
    if (valid) records.push(valid);
  });
  const refreshedTab = (await listSheetsTabs(dataset.spreadsheetId, accessToken)).find(item => item.id === tab.id);
  if (!refreshedTab || refreshedTab.rows !== tab.rows || refreshedTab.columns !== tab.columns) {
    throw new SheetsError("mappingRequired");
  }
  const { headers } = await readSheetHeaders(dataset.spreadsheetId, accessToken, refreshedTab);
  if (Object.keys(mappedHeaders).some(field => mappedHeaders[field] !== dataset.mappedHeaders[field] ||
    headers[dataset.mapping[field as SheetField]!] !== mappedHeaders[field])) {
    throw new SheetsError("mappingRequired");
  }
  if (identityMissing || preview.duplicateCount) throw new SheetsError("ambiguousInventory");
  return { tabTitle: tab.title, records, present, invalid: preview.invalid, warnings: preview.warnings };
}

/** Sheets uses complete snapshots and its durable claim; it is excluded from the RESO scheduler. */
export const googleSheetsInventoryAdapter: InventoryProviderAdapter = {
  provider: "google_sheets",
  async validateConnection() { return { ok: false, message: "Use Google Sheets setup to validate access." }; },
  async fetchListings() { throw new SheetsError("syncUnavailable", 409); },
  async fetchAuthoritativeSnapshot(ctx) {
    const dataset = ctx.config.dataset as SheetsDataset | undefined;
    const { accessToken } = ctx.credentials;
    if (!dataset || typeof accessToken !== "string") throw new SheetsError("mappingRequired");
    return fetchSheetsSnapshot(dataset, accessToken);
  },
  normalizeListing(raw) {
    const record = raw as Record<string, unknown>;
    if (!record || record.provider !== "google_sheets" || typeof record.providerListingId !== "string") return null;
    return normalizedInventoryListingSchema.parse({
      provider: "google_sheets",
      providerListingId: record.providerListingId,
      status: record.status as NormalizedInventoryListing["status"],
      // Preserve decimal money separately. Legacy priceCents must never reinterpret it as USD.
      priceCents: null,
      currency: typeof record.currency === "string" ? record.currency : "",
      address: record.address as NormalizedInventoryListing["address"],
      latitude: (record.latitude as number | undefined) ?? null,
      longitude: (record.longitude as number | undefined) ?? null,
      beds: (record.beds as number | undefined) ?? null,
      baths: (record.baths as number | undefined) ?? null,
      propertyType: (record.propertyType as string | undefined) ?? null,
      squareFeet: record.squareFeet as number | undefined,
      yearBuilt: record.yearBuilt as number | undefined,
      description: record.description as string | undefined,
      features: record.features as string[],
      photos: record.photos as NormalizedInventoryListing["photos"],
      listingUrl: record.listingUrl as string | undefined,
      sourceUpdatedAt: record.sourceUpdatedAt as string | undefined,
      listingDetails: {
        ...(record.listingDetails as NormalizedInventoryListing["listingDetails"]),
        sheets: {
          originalPropertyId: record.providerListingId,
          publicShare: record.publicShare === true,
          publicDetails: record.publicDetails === true,
          publicPhotos: record.publicPhotos === true,
          title: record.title,
          neighborhood: record.neighborhood,
          originalPrice: record.price,
          originalSize: record.size,
          originalLotSize: record.lot,
        },
      },
    });
  },
};
