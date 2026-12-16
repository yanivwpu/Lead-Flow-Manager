import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import test from "node:test";
import { prepareDbTestEnvironment } from "./helpers/dbTestGuard";

test("Sheets reconciles stable private inventory and fences independent PostgreSQL claims", {
  skip: !process.env.TEST_DATABASE_URL, timeout: 90_000,
}, async t => {
  const { databaseUrl } = prepareDbTestEnvironment("RGE Sheets synchronization");
  const pool = new Pool({ connectionString: databaseUrl });
  const schema = "rge_sheets_" + randomUUID().replaceAll("-", "");
  await pool.query(`CREATE SCHEMA "${schema}"`);
  const scopedUrl = new URL(databaseUrl);
  scopedUrl.searchParams.set("options", "-c timezone=UTC -c search_path=" + schema);
  const fixture = new Pool({ connectionString: scopedUrl.toString() });
  const original = process.env;
  process.env = { ...original, CHANNEL_V2_WRITES_ENABLED: "true" };
  t.after(() => { process.env = original; });
  process.env.DATABASE_URL = scopedUrl.toString();
  process.env.INVENTORY_CONNECTOR_ENABLED = "true";
  process.env.RGE_GOOGLE_SHEETS_CLIENT_ID = "fixture-id";
  process.env.RGE_GOOGLE_SHEETS_CLIENT_SECRET = "fixture-secret";
  process.env.TWILIO_ENCRYPTION_KEY = "synthetic-sheets-sync-fixture-only-000";
  const owner = randomUUID();
  const other = randomUUID();
  process.env.RGE_GOOGLE_SHEETS_PILOT_WORKSPACE_IDS = owner;
  const { db } = await import("../drizzle/db");
  t.after(async () => {
    await db.$client.end();
    await fixture.end();
    await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    await pool.end();
  });
  await fixture.query("create table users(id varchar primary key, deletion_requested_at timestamp); create table integrations(id varchar primary key); create table contacts(id varchar primary key)");
  for (const migration of ["0031_inventory_sources", "0032_inventory_listings", "0033_contact_inventory_saved_matches", "0038_inventory_listing_flyer_fields",
    "0041_inventory_listing_public_slug", "0045_inventory_listing_compliance"]) {
    await fixture.query(readFileSync(new URL("../migrations/" + migration + ".sql", import.meta.url), "utf8"));
  }
  await fixture.query(`alter table inventory_listings alter column price_cents type bigint,
    add column previous_price_cents bigint, add column last_price_change_at timestamp,
    add column sync_alert_status text not null default 'existing', add column publish_publicly boolean not null default false,
    add column published_at timestamp`);
  await fixture.query("insert into users(id) values ($1),($2)", [owner, other]);
  const { storage } = await import("../server/storage");
  const { subscriptionService } = await import("../server/subscriptionService");
  const { encryptSourceCredentials, getInventorySourceByProvider, getInventoryListing, getPublicShareListing, fetchMatchingPoolListings } =
    await import("../server/inventory/inventoryDb");
  const { changeSheetsSync, claimSheetsSource, runSheetsInventoryTick, sheetsSyncView, loadSheetsListingsForAgentMatching } = await import("../server/inventory/googleSheetsSync");
  t.mock.method(storage, "getTemplateInstall", async () => ({ installStatus: "installed" }));
  t.mock.method(subscriptionService, "getUserLimits", async () => ({ plan: "pro", workflowsEnabled: true }));
  const header = ["Property ID", "Sale / Rent", "Status", "Price", "Currency", "Rental Period", "Property Size", "Size Unit"];
  const fields = ["id", "transaction", "status", "price", "currency", "period", "size", "sizeUnit"];
  const config = {
    grant: "fixture-grant", attestation: { actor: owner, at: new Date().toISOString(), version: 1 },
    dataset: { spreadsheetId: "example-private-sheet", tabId: 7, version: 1,
      mapping: Object.fromEntries(fields.map((field, index) => [field, index])),
      mappedHeaders: Object.fromEntries(fields.map((field, index) => [field, header[index]])) },
  };
  for (const userId of [owner, other]) {
    await fixture.query("insert into inventory_sources (user_id, provider, connection_status, config, credentials_enc, is_active) values ($1,'google_sheets','connected',$2,$3,false)", [
      userId, userId === owner ? config : { ...config, datasetGeneration: "outside-pilot", sync: { mode: "active", next: new Date(0).toISOString() } },
      encryptSourceCredentials({ refreshToken: "synthetic-refresh" }),
    ]);
  }
  let rows = [
    ["0001", "Rent", "Active", "5234.50", "ILS", "Monthly", "100", "sqm"],
    ["0002", "Sale", "Active", "200000", "EUR", "", "", ""],
  ];
  let fail = "none";
  let holdRead: (() => Promise<void>) | undefined;
  const google = t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    const request = new URL(url);
    if (request.hostname === "oauth2.googleapis.com") {
      assert.equal((init?.body as URLSearchParams).get("refresh_token"), "synthetic-refresh");
      if (fail === "revoked") return Response.json({ error: "invalid_grant" }, { status: 400 });
      return Response.json({ access_token: "synthetic-access" });
    }
    assert.equal(request.hostname, "sheets.googleapis.com");
    const ranges = request.searchParams.getAll("ranges");
    if (!ranges.length) return Response.json({ sheets: [{ properties: { sheetId: 7, title: "Renamed tab", sheetType: "GRID", gridProperties: { rowCount: 6, columnCount: 8 } } }] });
    if (ranges.length === 1) return Response.json({ sheets: [{ properties: { sheetId: 7 }, data: [{ rowData: [{ values: header.map(formattedValue => ({ formattedValue })) }] }] }] });
    if (holdRead) await holdRead();
    if (fail === "temporary") return Response.json({}, { status: 500 });
    if (fail === "limited") return Response.json({}, { status: 429 });
    const data = fields.map((_, startColumn) => ({
      startRow: 1, startColumn, rowData: rows.map(row => ({ values: [{ formattedValue: row[startColumn] }] })),
    }));
    if (fail === "partial") data.pop();
    return Response.json({ sheets: [{ properties: { sheetId: 7 }, data }] });
  });
  const stored = async () => (await fixture.query("select * from inventory_listings where user_id=$1 order by provider_listing_id", [owner])).rows;
  const view = async () => sheetsSyncView(await getInventorySourceByProvider(owner, "google_sheets"));
  const run = async () => { await changeSheetsSync(owner, "sync"); await runSheetsInventoryTick(); };
  assert.deepEqual(await loadSheetsListingsForAgentMatching(owner), []);
  await assert.rejects(changeSheetsSync(other, "sync"), /accessRequired/);
  await runSheetsInventoryTick();
  assert.equal(google.mock.callCount(), 0, "Phase 2 source and non-allowlisted queued source stay untouched");
  await changeSheetsSync(owner, "activate");
  await runSheetsInventoryTick();
  const initial = await stored();
  assert.equal(initial.length, 2, JSON.stringify({ view: await view(), calls: google.mock.callCount() }));
  assert.equal(initial[0].listing_details.sheets.originalPropertyId, "0001");
  assert.deepEqual(initial[0].listing_details.sheets.originalPrice, { amount: "5234.50", currency: "ILS", rentalPeriod: "month" });
  assert.equal(initial[0].price_cents, null);
  assert.equal(initial[0].country, null);
  assert.equal(initial[0].square_feet, 1076);
  assert.equal((await view()).available, 2);
  assert.equal((await view()).state, "success");
  assert.equal(await getInventoryListing(owner, initial[0].id), undefined);
  assert.equal(await getInventoryListing(other, initial[0].id), undefined);
  await fixture.query("update inventory_listings set publish_publicly=true, listing_compliance=$2 where id=$1", [
    initial[0].id, { provider: "mls_grid", mlgCanView: true, internetDisplay: true,
      listOfficeName: "Fixture office", mlsSourceName: "Fixture feed", mlsListingId: "synthetic" },
  ]);
  assert.equal(await getPublicShareListing(initial[0].id), undefined);
  assert.equal((await fetchMatchingPoolListings(owner)).listings.length, 0);
  assert.deepEqual((await loadSheetsListingsForAgentMatching(owner)).map(row => row.id).sort(), initial.map(row => row.id).sort());
  assert.deepEqual(await loadSheetsListingsForAgentMatching(other), []);

  const { findMatchingListingsForContact, findMatchingListingsForContactActionContext } = await import("../server/inventory/inventoryMatchingService");
  const contactId = randomUUID();
  const preference = { source: "explicit", confidence: 1, updatedAt: new Date().toISOString() };
  const buyer = { id: contactId, userId: owner, buyerPreferenceProfile: {
    schemaVersion: 1, profileStatus: "ready", agentConfirmedAt: preference.updatedAt,
    transactionIntent: { ...preference, value: "rent" },
    priceMax: { ...preference, value: 5500, evidence: "up to ₪5,500 per month" },
  } };
  t.mock.method(storage, "getContact", async (id: string) => id === contactId ? buyer : undefined);
  const matches = await findMatchingListingsForContact(contactId, owner, { agentInbox: { includeMls: true } });
  assert.equal(matches.matchCount, 1);
  assert.equal(matches.matches[0].listingId, initial[0].id);
  assert.deepEqual(matches.matches[0].listing.sheets?.price, { amount: "5234.50", currency: "ILS", rentalPeriod: "month" });
  assert.equal(matches.matches[0].directShareAllowed, false);
  assert.equal(matches.matches[0].shareUrl, undefined);
  assert.equal((await findMatchingListingsForContact(contactId, other, { agentInbox: { includeMls: false } })).httpStatus, 403);
  assert.equal((await findMatchingListingsForContact(contactId, owner)).matchCount, 0);
  assert.equal((await findMatchingListingsForContactActionContext(contactId, owner)).actionContext.matches.length, 0);
  const recommendations = await findMatchingListingsForContactActionContext(contactId, owner, { includeSheets: true });
  assert.deepEqual(recommendations.actionContext.matches, matches.matches);
  const foreign = await findMatchingListingsForContactActionContext(contactId, other, { includeSheets: true });
  assert.equal(foreign.httpStatus, 403);
  assert.deepEqual(foreign.actionContext.matches, []);

  rows[1][3] = "invalid amount";
  await run();
  assert.equal((await stored())[1].status, "active", "invalid historical record is retained");
  assert.deepEqual((await loadSheetsListingsForAgentMatching(owner)).map(row => row.id), [initial[0].id]);
  rows[1][3] = "200000";

  rows = [rows[1], [...rows[0]]];
  rows[1][2] = "Rented";
  rows[1][3] = "6000";
  await run();
  let current = await stored();
  assert.deepEqual(current.map(row => row.id), initial.map(row => row.id));
  assert.equal(current[0].status, "off_market");
  assert.equal(current[0].publish_publicly, false);
  assert.equal(current[0].listing_details.sheets.originalPrice.amount, "6000");
  rows = [["0001", "Rent", "Active", "oops", "ILS", "Monthly", "", ""]];
  await run();
  current = await stored();
  assert.equal(current[0].status, "off_market", "invalid known IDs retain their previous status");
  assert.equal(current[1].status, "inactive", "deleted rows are inactivated");
  assert.equal((await view()).invalid, 1);
  assert.deepEqual(await loadSheetsListingsForAgentMatching(owner), []);
  const lastSuccess = (await view()).lastSuccessfulAt;
  rows = [];
  for (const error of ["temporary", "partial", "limited"]) {
    fail = error;
    await run();
    assert.equal((await view()).lastSuccessfulAt, lastSuccess);
    assert.equal((await view()).total, 1);
  }
  // Advance the rate-limit backoff in the fixture, so a manual request may proceed.
  await fixture.query("update inventory_sources set config=jsonb_set(config,'{sync,next}',to_jsonb($2::text)) where user_id=$1", [owner, new Date(0).toISOString()]);
  fail = "none";
  rows = [["0001", "Sale", "Sold", "", "", "", "", ""], ["0001", "Sale", "Active", "", "", "", "", ""]];
  await run();
  assert.equal((await view()).error, "identity");
  assert.equal((await view()).lastSuccessfulAt, lastSuccess);
  rows.pop();
  await run();
  assert.equal((await stored())[0].status, "sold");
  rows = [];
  await run();
  assert.equal((await view()).total, 0);
  assert.ok((await stored()).every(row => row.status === "inactive"));

  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  const blocked = new Promise<void>(resolve => { release = resolve; });
  holdRead = () => { enter(); return blocked; };
  rows = [["0001", "Sale", "Active", "", "", "", "", ""]];
  await changeSheetsSync(owner, "sync");
  const running = runSheetsInventoryTick();
  try {
    await entered;
    assert.equal(await claimSheetsSource([owner]), undefined, "independent database claimant cannot overlap");
    await changeSheetsSync(owner, "pause");
    assert.deepEqual(await loadSheetsListingsForAgentMatching(owner), []);
    await changeSheetsSync(owner, "resume");
    assert.equal(await claimSheetsSource([owner]), undefined, "pause/resume leaves the in-flight reservation in place");
  } finally {
    release();
    holdRead = undefined;
  }
  await running;
  assert.equal((await stored())[0].status, "inactive", "resumed configuration fences the old run");
  await runSheetsInventoryTick();
  assert.equal((await stored())[0].status, "active");
  const source = (await getInventorySourceByProvider(owner, "google_sheets"))!;
  const staleAt = Date.parse((await view()).lastSuccessfulAt!) + 3_600_000;
  assert.equal(sheetsSyncView(source, staleAt).freshness, "unconfirmed");
  assert.deepEqual(await loadSheetsListingsForAgentMatching(owner, new Date(staleAt)), []);
  fail = "revoked";
  await run();
  assert.equal((await view()).error, "reconnect");
  assert.equal((await view()).available, 0);
  assert.equal((await view()).mode, "paused");
  // Reconnect fixture and exercise the actual disconnect handler while a worker holds a reservation.
  fail = "none";
  await fixture.query("update inventory_sources set connection_status='connected' where user_id=$1 and provider='google_sheets'", [owner]);
  await changeSheetsSync(owner, "resume");
  let enterDisconnect!: () => void;
  let releaseDisconnect!: () => void;
  const disconnectRead = new Promise<void>(resolve => { enterDisconnect = resolve; });
  const disconnectBarrier = new Promise<void>(resolve => { releaseDisconnect = resolve; });
  holdRead = () => { enterDisconnect(); return disconnectBarrier; };
  rows = [["0001", "Sale", "Sold", "", "", "", "", ""]];
  const disconnectJob = runSheetsInventoryTick();
  try {
    await disconnectRead;
    const { registerGoogleSheetsInventoryRoutes } = await import("../server/routes/googleSheetsInventory");
    let disconnect!: Function;
    registerGoogleSheetsInventoryRoutes({
      get() {}, post() {}, delete(_path: string, ...handlers: Function[]) { disconnect = handlers.at(-1)!; },
    } as any, async () => true);
    await disconnect({ get: () => undefined, user: { id: owner }, inboxWorkspace: { workspaceUserId: owner, role: "owner" } },
      { json(data: unknown) { assert.deepEqual(data, { status: "disconnected_by_user" }); } });
    assert.equal((await view()).freshness, "unconfirmed");
    assert.equal((await view()).available, 0);
  } finally {
    releaseDisconnect();
    holdRead = undefined;
  }
  await disconnectJob;
  assert.equal((await stored())[0].status, "active", "a disconnected job cannot overwrite retained history");
  assert.deepEqual((await getInventorySourceByProvider(owner, "google_sheets"))?.credentialsEnc, {});
  assert.deepEqual(await loadSheetsListingsForAgentMatching(owner), []);

  assert.equal((await fixture.query("select count(*)::int as count from inventory_listings where user_id=$1", [other])).rows[0].count, 0);
});
