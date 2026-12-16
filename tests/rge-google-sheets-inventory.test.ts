import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  sheetMappingSchema, sheetFields, sheetTemplate,
} from "../shared/inventory/googleSheetsInventory";
import { providerSupportsListingSync } from "../shared/inventory/inventoryProviderSchema";
import {
  listSheetsTabs, readSheetHeaders, readSheetPreview, sheetsAuthorizationUrl, sheetsScope, sheetsToken,
  spreadsheetIdFromUrl, validSheetsState,
} from "../server/inventory/providers/googleSheetsInventoryAdapter";
import { detectSheetMapping, previewSheetRows } from "../server/inventory/providers/googleSheetsMapping";

const spreadsheet = "technical-test-sheet-id";

test("only canonical private Google spreadsheet links are accepted", () => {
  assert.equal(spreadsheetIdFromUrl("https://docs.google.com/spreadsheets/d/" + spreadsheet + "/edit#gid=0"), spreadsheet);
  for (const host of ["https://docs.google.com.evil.test", "http://docs.google.com", "https://x@docs.google.com", "https://docs.google.com:444"]) {
    assert.throws(() => spreadsheetIdFromUrl(host + "/spreadsheets/d/" + spreadsheet), /invalidUrl/);
  }
  assert.throws(() => spreadsheetIdFromUrl("https://docs.google.com/spreadsheets/d/e/2PACX/pubhtml"), /invalidUrl/);
});

test("OAuth state is bound to the actor, workspace, initiating session and expiry", () => {
  const stored = { state: "one-time-state", actor: "admin", workspace: "team", session: "session-a", expires: 100 };
  assert.equal(validSheetsState(stored, stored, 99), true);
  for (const field of ["state", "actor", "workspace", "session"]) {
    assert.equal(validSheetsState(stored, { ...stored, [field]: "wrong" }, 99), false, field);
  }
  assert.equal(validSheetsState(stored, stored, 100), false);
  assert.equal(validSheetsState(undefined, stored, 99), false);
});

test("authorization uses only Sheets read access, offline consent and PKCE", async t => {
  for (const [key, value] of Object.entries({
    RGE_GOOGLE_SHEETS_CLIENT_ID: "test-client",
    RGE_GOOGLE_SHEETS_CLIENT_SECRET: "test-secret",
    SESSION_SECRET: "test-session-secret",
    APP_URL: "https://app.example.com",
  })) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  const url = new URL(sheetsAuthorizationUrl("state", "verifier"));
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("scope"), sheetsScope);
  assert.equal(url.searchParams.get("redirect_uri"), "https://app.example.com/api/inventory/google-sheets/oauth/callback");
  assert.ok(!url.href.includes("test-secret") && !url.href.includes("verifier"));

  let response = { scope: "openid", access_token: "access", refresh_token: "refresh" };
  let status = 200;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://oauth2.googleapis.com/token");
    assert.equal(init.redirect, "error");
    return Response.json(response, { status });
  });
  await assert.rejects(sheetsToken({ code: "code", verifier: "pkce" }), /scopeRequired/);
  response = { ...response, scope: sheetsScope };
  assert.deepEqual(await sheetsToken({ code: "code", verifier: "pkce" }), { accessToken: "access", refreshToken: "refresh" });
  status = 400;
  Object.assign(response, { error: "invalid_grant" });
  await assert.rejects(sheetsToken({ refreshToken: "revoked" }), /reconnectRequired/);
});

test("multilingual headers auto-map, ambiguous headers require manual mapping, and mappings are one-to-one", () => {
  assert.deepEqual(detectSheetMapping(["ID de propiedad", "מכירה / השכרה", "Estado", "שטח נכס"]), {
    id: 0, transaction: 1, status: 2, size: 3,
  });
  assert.deepEqual(detectSheetMapping(["Property ID", "Listing ID", "Status"]), { status: 2 });
  assert.ok(sheetMappingSchema.safeParse({ id: 1, status: 2, transaction: 0 }).success);
  assert.ok(!sheetMappingSchema.safeParse({ id: 1, status: 1 }).success);
  assert.ok(!sheetMappingSchema.safeParse({ id: 100 }).success);
  assert.ok(!sheetMappingSchema.safeParse({ refreshToken: 1 }).success);
});

test("preview preserves Unicode and leading zeros and validates international money, units, status and URLs", () => {
  const result = previewSheetRows([
    {
      id: "0007", transaction: "alquiler", status: "פעיל", country: "México", city: "Mérida",
      title: "דירה", price: "1200.50", currency: "MXN", period: "semana",
      size: 100, sizeUnit: "m²", primaryImage: "https://media.example.com/home.jpg",
      url: "https://127.0.0.1/private",
    },
    { id: "008", transaction: "rent", status: "active", price: "1,234", currency: "ZZZ", period: "sometimes" },
    { id: "008", transaction: "sale", status: "weird" },
    { transaction: "sale", status: "active" },
    { id: "010", transaction: "sale", status: "rented", price: "1000", currency: "JPY" },
    { id: "011", transaction: "rent", status: "active", price: 100, currency: "ILS" },
  ]);
  assert.deepEqual([result.total, result.valid, result.warnings, result.invalid], [6, 2, 1, 4]);
  const [first, second] = result.samples;
  assert.equal(first.providerListingId, "0007");
  assert.equal(first.title, "דירה");
  assert.equal(first.squareFeet, 1076);
  assert.deepEqual(first.price, { amount: "1200.50", currency: "MXN", rentalPeriod: "week" });
  assert.equal(first.listingUrl, undefined);
  assert.equal(second.status, "off_market");
  assert.deepEqual(second.address, {});
  assert.deepEqual(new Set(result.issues.map(issue => issue.code)),
    new Set(["url", "duplicate", "currency", "period", "number", "status", "missing"]));
  assert.equal(result.issues.filter(issue => issue.code === "duplicate").length, 2);
  assert.deepEqual(result.duplicateIds, ["008"]);
  assert.equal(result.duplicateCount, 1);
});

test("mocked Google reads use selected stable tab and mapped columns only", async t => {
  const requested: URL[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const request = new URL(url);
    requested.push(request);
    assert.equal(request.origin, "https://sheets.googleapis.com");
    assert.deepEqual(init.headers, { Authorization: "Bearer mocked" });
    const ranges = request.searchParams.getAll("ranges");
    if (!ranges.length) return Response.json({ sheets: [
      { properties: { sheetId: 0, title: "Datos d'avis", sheetType: "GRID", gridProperties: { rowCount: 3, columnCount: 4 } } },
      { properties: { sheetId: 8, title: "Other", sheetType: "OBJECT" } },
    ] });
    if (ranges[0].endsWith("A1:D1")) return Response.json({ sheets: [{ properties: { sheetId: 0 }, data: [
      { rowData: [{ values: ["ID", "Custom", "Status", "Private"].map(formattedValue => ({ formattedValue })) }] },
    ] }] });
    assert.deepEqual(ranges, ["'Datos d''avis'!A2:A3", "'Datos d''avis'!B2:B3", "'Datos d''avis'!C2:C3"]);
    return Response.json({ sheets: [{ properties: { sheetId: 0 }, data: [
      { startRow: 1, rowData: [{ values: [{ formattedValue: "0001", effectiveValue: { numberValue: 1 } }] }] },
      { startRow: 1, startColumn: 1, rowData: [{ values: [{ formattedValue: "Venta" }] }] },
      { startRow: 1, startColumn: 2, rowData: [{ values: [{ formattedValue: "Activo" }] }] },
    ] }] });
  });
  const [tab, ...others] = await listSheetsTabs(spreadsheet, "mocked");
  assert.equal(tab.id, 0);
  assert.deepEqual(others, []);
  assert.deepEqual((await readSheetHeaders(spreadsheet, "mocked", tab)).mapping, { id: 0, status: 2 });
  const { preview, mappedHeaders } = await readSheetPreview(spreadsheet, "mocked", tab, { id: 0, transaction: 1, status: 2 });
  assert.equal(preview.samples[0].providerListingId, "0001");
  assert.deepEqual(mappedHeaders, { id: "ID", transaction: "Custom", status: "Status" });
  assert.equal(requested.length, 4);
});

test("template and localization cover all fields while Sheets stays off the MLS sync path", () => {
  assert.ok(sheetTemplate.startsWith("\uFEFFProperty ID,"));
  for (const provider of ["mls_grid", "trestle", "bridge_interactive"] as const) assert.ok(providerSupportsListingSync(provider));
  assert.equal(providerSupportsListingSync("google_sheets"), false);
  assert.equal(providerSupportsListingSync("csv"), false);
  const read = (language: string) => JSON.parse(readFileSync("client/src/locales/" + language + ".json", "utf8")).rgeSheets;
  const en = read("en");
  for (const language of ["es", "he"]) {
    const localized = read(language);
    assert.deepEqual(Object.keys(localized), Object.keys(en));
    assert.deepEqual(Object.keys(localized.fields), sheetFields);
    for (const [key, value] of Object.entries(localized.fields)) assert.notEqual(value, en.fields[key], language + ":" + key);
  }
  assert.match(readFileSync("client/src/lib/i18n.ts", "utf8"), /he: .*dir: 'rtl'/);
});

const pilotOwner = "11111111-1111-4111-8111-111111111111";
const pilotTrial = "22222222-2222-4222-8222-222222222222";
const pilotExpired = "33333333-3333-4333-8333-333333333333";
const pilotNotInstalled = "44444444-4444-4444-8444-444444444444";
const outsidePilot = "55555555-5555-4555-8555-555555555555";
const pilotEnvKey = "RGE_GOOGLE_SHEETS_PILOT_WORKSPACE_IDS";

test("pilot allowlist requires exact workspace IDs and fails closed on malformed configuration", async () => {
  process.env.DATABASE_URL ||= "postgresql://test:test@127.0.0.1:1/test";
  const { sheetsPilotWorkspaceAllowed } = await import("../server/routes/googleSheetsInventory");
  assert.equal(sheetsPilotWorkspaceAllowed(pilotOwner, ` ${pilotOwner}, ${pilotTrial} `), true);
  assert.equal(sheetsPilotWorkspaceAllowed(outsidePilot, pilotOwner), false);
  for (const value of [undefined, "", " ", "*", pilotOwner + ",", pilotOwner + ",*"]) {
    assert.equal(sheetsPilotWorkspaceAllowed(pilotOwner, value), false);
  }
});

test("workspace management requires manager permissions and RGE eligibility, and honors a configured allowlist", async t => {
  process.env.DATABASE_URL ||= "postgresql://test:test@127.0.0.1:1/test";
  const original = process.env[pilotEnvKey];
  delete process.env[pilotEnvKey];
  t.after(() => { if (original === undefined) delete process.env[pilotEnvKey]; else process.env[pilotEnvKey] = original; });
  const { canManageSheets } = await import("../server/routes/googleSheetsInventory");
  const workspaces: string[] = [];
  const installed = async (workspace: string) => {
    workspaces.push(workspace);
    return { ok: workspace !== pilotNotInstalled };
  };
  const entitlement = async (workspace: string, options: { readOnly: boolean }) => {
    assert.equal(options.readOnly, true);
    return { ok: workspace === pilotOwner || workspace === pilotTrial };
  };
  assert.equal(await canManageSheets(pilotOwner, true, installed, entitlement), true);
  workspaces.length = 0;
  process.env[pilotEnvKey] = [pilotOwner, pilotTrial, pilotExpired, pilotNotInstalled].join(",");
  assert.equal(await canManageSheets(pilotOwner, false, installed, entitlement), false);
  assert.equal(await canManageSheets(outsidePilot, true, installed, entitlement), false);
  assert.deepEqual(workspaces, []);
  assert.equal(await canManageSheets(pilotOwner, true, installed, entitlement), true);
  assert.equal(await canManageSheets(pilotTrial, true, installed, entitlement), true);
  assert.equal(await canManageSheets(pilotExpired, true, installed, entitlement), false);
  assert.equal(await canManageSheets(pilotNotInstalled, true, installed, entitlement), false);
  assert.deepEqual(workspaces, [pilotOwner, pilotTrial, pilotExpired, pilotNotInstalled]);
});

test("all Sheets endpoints deny a non-pilot effective workspace before any Google or inventory access", async t => {
  process.env.DATABASE_URL ||= "postgresql://test:test@127.0.0.1:1/test";
  const original = process.env[pilotEnvKey];
  process.env[pilotEnvKey] = pilotOwner;
  t.after(() => { if (original === undefined) delete process.env[pilotEnvKey]; else process.env[pilotEnvKey] = original; });
  const [{ registerGoogleSheetsInventoryRoutes }, { db }] = await Promise.all([
    import("../server/routes/googleSheetsInventory"), import("../drizzle/db"),
  ]);
  const denySideEffect = () => { throw new Error("Unexpected side effect"); };
  const effects = [
    t.mock.method(globalThis, "fetch", denySideEffect),
    ...(["select", "insert", "update", "delete"] as const).map(method => t.mock.method(db, method, denySideEffect)),
  ];
  const handlers = new Map<string, Function>();
  const capture = (method: string) => (path: string, ...registered: Function[]) =>
    handlers.set(method + " " + path, registered.at(-1)!);
  registerGoogleSheetsInventoryRoutes({ get: capture("GET"), post: capture("POST"), delete: capture("DELETE") } as any);

  const base = "/api/inventory/google-sheets";
  const req = {
    user: { id: pilotOwner },
    inboxWorkspace: { actorUserId: pilotOwner, workspaceUserId: outsidePilot, role: "admin" },
    sessionID: "test-session",
    query: { state: "test-state", code: "test-code" },
    session: { rgeSheetsOAuth: {
      state: "test-state", verifier: "test-verifier", actor: pilotOwner, workspace: outsidePilot,
      session: "test-session", expires: Date.now() + 60_000,
    } },
  };
  assert.equal(handlers.size, 10);
  for (const [route, handler] of handlers) {
    let status = 0;
    let data: unknown;
    const res = {
      status: (code: number) => { status = code; return res; },
      json: (value: unknown) => { data = value; },
      redirect: (code: number, location: string) => { status = code; data = location; },
      setHeader: () => {},
    };
    await handler(req, res);
    if (route === "GET " + base + "/oauth/callback") {
      assert.equal(status, 303);
      assert.match(String(data), /[?&]sheets=accessRequired#/);
    } else {
      assert.equal(status, 403, route);
      assert.deepEqual(data, { code: "accessRequired" }, route);
    }
  }
  assert.ok(effects.every(effect => effect.mock.callCount() === 0));
});

test("workspace preview reads only the owner source and never writes inventory", async t => {
  process.env.DATABASE_URL ||= "postgresql://test:test@127.0.0.1:1/test";
  for (const [key, value] of Object.entries({
    RGE_GOOGLE_SHEETS_CLIENT_ID: "test-client",
    RGE_GOOGLE_SHEETS_CLIENT_SECRET: "test-secret",
    CHANNEL_V2_WRITES_ENABLED: "true",
    TWILIO_ENCRYPTION_KEY: "synthetic-sheets-preview-fixture-only-000",
    SESSION_SECRET: "test-session-secret",
  })) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  const [{ registerGoogleSheetsInventoryRoutes }, { db }, { encryptSourceCredentials }, { PgDialect }] = await Promise.all([
    import("../server/routes/googleSheetsInventory"), import("../drizzle/db"),
    import("../server/inventory/inventoryDb"), import("drizzle-orm/pg-core"),
  ]);
  const encrypted = encryptSourceCredentials({ refreshToken: "test-refresh" });
  assert.notEqual(encrypted.refreshToken, "test-refresh");
  const queried: unknown[][] = [];
  t.mock.method(db, "select", () => ({ from: () => ({ where: (condition: any) => ({
    limit: async () => {
      const { params } = new PgDialect().sqlToQuery(condition);
      queried.push(params);
      return params[0] === "team-a" ? [{ config: { grant: "server-only-secret" }, credentialsEnc: encrypted }] : [];
    },
  }) }) }));
  const writes = ["insert", "update", "delete"].map(operation =>
    t.mock.method(db, operation as "insert", () => { throw new Error("Unexpected preview write"); }),
  );
  t.mock.method(globalThis, "fetch", async (href: string, init: RequestInit) => {
    const url = new URL(href);
    if (url.hostname === "oauth2.googleapis.com") {
      assert.equal((init.body as URLSearchParams).get("refresh_token"), "test-refresh");
      return Response.json({ access_token: "google-mock-access" });
    }
    const ranges = url.searchParams.getAll("ranges");
    if (!ranges.length) return Response.json({ sheets: [{ properties: {
      sheetId: 0, title: "Inventory", sheetType: "GRID", gridProperties: { rowCount: 2, columnCount: 3 },
    } }] });
    const cell = (formattedValue: string) => ({ formattedValue });
    if (ranges.length === 1) return Response.json({ sheets: [{ properties: { sheetId: 0 }, data: [
      { rowData: [{ values: ["ID", "Listing Type", "Status"].map(cell) }] },
    ] }] });
    return Response.json({ sheets: [{ properties: { sheetId: 0 }, data: ["0001", "Sale", "Active"].map(
      (value, startColumn) => ({ startRow: 1, startColumn, rowData: [{ values: [cell(value)] }] }),
    ) }] });
  });
  const handlers = new Map<string, Function>();
  const capture = (path: string, ...registered: Function[]) => handlers.set(path, registered.at(-1)!);
  registerGoogleSheetsInventoryRoutes({ get: capture, post: capture, delete: capture } as any, async (_workspace, manager) => manager);
  async function preview(workspaceUserId: string, role: string, expectedWorkspace?: string) {
    let status = 200;
    let data: any;
    const res = { status: (code: number) => { status = code; return res; }, json: (value: unknown) => { data = value; } };
    await handlers.get("/api/inventory/google-sheets/preview")!({
      user: { id: "test-actor" }, sessionID: "mock-session", inboxWorkspace: { workspaceUserId, role },
      get: () => expectedWorkspace,
      body: { url: "https://docs.google.com/spreadsheets/d/" + spreadsheet, tabId: 0, mapping: { id: 0, transaction: 1, status: 2 } },
    }, res);
    return { status, data };
  }
  assert.equal((await preview("team-a", "member")).status, 403);
  assert.deepEqual(await preview("team-b", "admin", "team-a"), { status: 409, data: { code: "workspaceChanged" } });
  assert.equal((await preview("team-b", "admin")).status, 409);
  const result = await preview("team-a", "admin");
  assert.equal(result.status, 200);
  assert.equal(result.data.preview.valid, 1);
  assert.equal(result.data.preview.samples[0].providerListingId, "0001");
  assert.doesNotMatch(JSON.stringify(result), /test-refresh|google-mock-access|server-only-secret/);
  assert.deepEqual(queried, [["team-b", "google_sheets"], ["team-a", "google_sheets"]]);
  assert.ok(writes.every(method => method.mock.callCount() === 0));
});

test("Sheets matching uses explicit transaction, localized property type and comparable rental budgets", async () => {
  const { extractBuyerMatchCriteria, scoreListingAgainstCriteria } = await import("../shared/inventory/inventoryMatchScoring");
  const preference = { source: "explicit" as const, confidence: 1, updatedAt: new Date().toISOString() };
  const criteria = extractBuyerMatchCriteria({
    schemaVersion: 1, profileStatus: "ready",
    targetAreas: { ...preference, value: ["Tel Aviv", "México", "חיפה"] },
    propertyTypes: { ...preference, value: ["condo"] },
    transactionIntent: { ...preference, value: "rent" },
    priceMax: { ...preference, value: 2600, evidence: "2,600 ILS al mes" },
  });
  const rental = {
    id: "rental", providerListingId: "local-1", status: "active",
    sheets: { price: { amount: "600", currency: "ILS", rentalPeriod: "week" as const } },
    priceCents: null, addressLine1: "הרצל 1", addressLine2: null, city: "חיפה", state: null, zip: "00001",
    country: "IL", beds: 2, baths: 1, propertyType: "דירה", listingUrl: null,
    description: null, photos: [], features: [],
    listingDetails: { listingTransactionType: "rent" as const },
  };
  assert.ok(scoreListingAgainstCriteria(rental, criteria)?.reasons.includes("Within budget"));
  assert.ok(scoreListingAgainstCriteria({ ...rental, city: "Me\u0301xico", propertyType: "departamento" }, criteria));
  assert.equal(scoreListingAgainstCriteria({ ...rental, city: null, addressLine1: null }, criteria), null);
  assert.equal(scoreListingAgainstCriteria({ ...rental, listingDetails: { listingTransactionType: "sale" } }, criteria), null);
  assert.equal(scoreListingAgainstCriteria({ ...rental, sheets: { price: null } }, criteria), null);
  for (const price of [
    { ...rental.sheets.price, currency: "EUR" },
    { ...rental.sheets.price, amount: "600.01" },
  ]) {
    assert.equal(scoreListingAgainstCriteria({ ...rental, sheets: { price } }, criteria), null);
  }
});

test("buyer preference persistence preserves explicitly stated international budget units", async () => {
  const { mergeBuyerPreferenceProfile } = await import("../shared/buyerPreferenceMerge");
  const { resolveMatchingBudgetBounds } = await import("../shared/buyerPreferenceBudget");
  const { emptyBuyerPreferenceProfile } = await import("../shared/buyerPreferenceSchema");
  const preference = { source: "explicit" as const, confidence: 1, updatedAt: new Date().toISOString() };
  const rental = mergeBuyerPreferenceProfile(emptyBuyerPreferenceProfile(), {
    transactionIntent: { ...preference, value: "rent", evidence: "looking to rent" },
    priceMax: { ...preference, value: 250000, evidence: "up to 250,000 JPY per month" },
  });
  assert.equal(resolveMatchingBudgetBounds(rental).priceMax, 250000);

  const sale = mergeBuyerPreferenceProfile(rental, {
    transactionIntent: { ...preference, value: "buy", evidence: "want to buy land" },
    priceMax: { ...preference, value: 1500, evidence: "up to €1,500" },
  });
  assert.equal(resolveMatchingBudgetBounds(sale).priceMax, 1500);
});

test("localized budgets preserve stated units and optional amenities stay out of hard matching gates", async () => {
  const { heuristicPatchFromInboundText } = await import("../shared/buyerPreferenceExtractionNormalize");
  const { sheetsBudgetTerms } = await import("../shared/inventory/sheetsMatchPrice");
  const { extractBuyerMatchCriteria } = await import("../shared/inventory/inventoryMatchScoring");
  const { emptyBuyerPreferenceProfile } = await import("../shared/buyerPreferenceSchema");
  for (const budget of ["€1900", "1.900 €", "1900 euros"]) {
    const patch = heuristicPatchFromInboundText("Quiero alquilar un piso en Madrid por " + budget);
    assert.equal(patch.priceMax?.value, 1900, budget);
    assert.equal(sheetsBudgetTerms([patch.priceMax?.evidence], true).currency, "EUR", budget);
  }
  assert.deepEqual(sheetsBudgetTerms(["₪3200 לשבוע"], true), { currency: "ILS", period: "week" });
  assert.deepEqual(sheetsBudgetTerms(["1.900 euros mensuales"], true), { currency: "EUR", period: "month" });
  assert.deepEqual(sheetsBudgetTerms(["$1900"], true), { currency: null, period: null });
  for (const currency of ["USD", "EUR", "ILS", "GBP", "CAD", "AUD"]) {
    assert.equal(sheetsBudgetTerms([currency + " 1900"], true).currency, currency);
  }
  const field = { source: "explicit" as const, updatedAt: "2026-12-03T12:30:00Z", confidence: 1 };
  const profile = {
    ...emptyBuyerPreferenceProfile(),
    priceMax: { ...field, value: 850_000 },
    budgetCurrency: { ...field, value: "USD" },
    conditionalBudgets: { ...field, value: [{ maximum: 900_000, currency: "USD", period: null, condition: "if there is a pool" }] },
    preferredAmenities: { ...field, value: ["pool"] },
  };
  const criteria = extractBuyerMatchCriteria(profile);
  assert.equal(criteria.priceMax, 850_000);
  assert.equal(criteria.features.pool, true);
  assert.equal(criteria.hardRequirePool, false);
  assert.equal(extractBuyerMatchCriteria({ ...profile, mustHaves: { ...field, value: ["pool"] } }).hardRequirePool, true);
});
