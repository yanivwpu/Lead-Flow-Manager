/** Real PostgreSQL semantics in PGlite; no external database or provider calls.
 * Advisory locking is stubbed: concurrent real-worker acceptance is a release gate. */
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import cookieParser from "cookie-parser";
import { csrfProtection } from "../server/csrfProtection";
import { sql } from "drizzle-orm";
import { readFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { build } from "esbuild";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { getTableConfig } from "drizzle-orm/pg-core";
import { chats, dripEnrollments, contacts, prospectIntelligence, prospectOutreachQueueItems, flowJobs, noReplyJobs, automationTimerJobs, campaignEnrollments } from "../shared/schema";
const pg = new PGlite();
const db = drizzle(pg);
(globalThis as any).__marketingTest = { db };
await mkdir("work", { recursive: true });
const scratch = await mkdtemp(join(process.cwd(), "work", "marketing-db-"));
try {
  await pg.exec("CREATE TABLE users(id varchar PRIMARY KEY,name text,twilio_account_sid text DEFAULT 'fake',twilio_auth_token text DEFAULT 'fake',twilio_connected boolean DEFAULT true,twilio_whatsapp_number text DEFAULT '+12025550000',meta_connected boolean DEFAULT true,whatsapp_provider text DEFAULT 'twilio'); CREATE TABLE prospect_outreach_settings(workspace_user_id varchar PRIMARY KEY,outreach_instructions jsonb,paused boolean,queue_running boolean); CREATE TABLE email_mailboxes(id varchar PRIMARY KEY,workspace_user_id varchar,is_primary boolean DEFAULT true,sync_status text DEFAULT 'connected',email_address text,provider_account_id text,provider text DEFAULT 'gmail',scopes text,messages_sent_today integer,messages_sent_hour integer,send_count_day_key text,send_count_hour_key text); CREATE FUNCTION pg_advisory_xact_lock(bigint) RETURNS int LANGUAGE SQL AS 'SELECT 1'; INSERT INTO users VALUES ('a'),('b');");
  for (const table of [chats, dripEnrollments, contacts, prospectIntelligence, prospectOutreachQueueItems, flowJobs, noReplyJobs, automationTimerJobs, campaignEnrollments]) {
    const config = getTableConfig(table);
    await pg.exec(`CREATE TABLE ${config.name} (${config.columns.map(c => `"${c.name}" ${c.getSQLType()}`).join(",")})`);
  }
  await pg.exec("INSERT INTO contacts(id,user_id,email,custom_fields) VALUES ('history','a','History@Example.com','{\"unsubscribed\":true}')");
  await pg.exec("INSERT INTO contacts(id,user_id,email,custom_fields) VALUES ('old-bounce','a','old-bounce@example.com','{\"emailBounced\":true}')");
  await pg.exec("INSERT INTO contacts(id,user_id,email,phone,custom_fields) VALUES ('email-only-phone','a','email-phone@example.com','+12025550321','{\"unsubscribed\":true}'),('global-dnc','a','global@example.com','+12025550987','{\"doNotContact\":true}')");

  await pg.exec(await readFile("migrations/0113_marketing_compliance.sql", "utf8"));
  await pg.exec("ALTER TABLE contacts ADD PRIMARY KEY (id)");
  assert.equal((await pg.query("SELECT * FROM marketing_suppressions")).rows.length, 5, "email-only opt-outs and explicit global DNC identities backfilled");
  const historical = (await pg.query<{email_normalized: string; scope: string}>("SELECT email_normalized,scope FROM marketing_suppressions WHERE workspace_user_id='a'")).rows;
  const scopeOf = (key: string) => historical.find(r => r.email_normalized === key)?.scope;
  assert.equal(scopeOf("history@example.com"), "email", "historic email unsubscribe must not silently become global DNC");
  assert.equal(scopeOf("email-phone@example.com"), "email");
  assert.equal(scopeOf("phone:+12025550321"), undefined, "an email-only opt-out must not disable WhatsApp/SMS");
  assert.equal(scopeOf("global@example.com"), "all");
  assert.equal(scopeOf("phone:+12025550987"), "all", "explicit global DNC must include known phone identity");
  assert.equal(scopeOf("old-bounce@example.com"), "email");

  await pg.exec(`INSERT INTO contacts(id,user_id,email,phone,custom_fields) VALUES
    ('a1','a','Person@Example.com','+12025550123','{}'),('a2','a',' person@example.com ','12025550123','{}'),('b1','b','person@example.com','+12025550123','{}');
    INSERT INTO prospect_intelligence(contact_id,outreach_status) VALUES ('a1','not_sent');
    INSERT INTO prospect_outreach_queue_items(id,workspace_user_id,contact_id,recipient_identity_normalized,queue_status) VALUES ('q1','a','a1','person@example.com','queued'),('q2','a','a2','person@example.com','sending'),('qb','b','b1','person@example.com','queued');
    INSERT INTO flow_jobs(id,user_id,contact_id,status) VALUES ('f1','a','a1','pending');
    INSERT INTO no_reply_jobs(id,user_id,contact_id,status) VALUES ('n1','a','a2','running');
    INSERT INTO automation_timer_jobs(id,user_id,status,payload) VALUES ('t1','a','pending','{"contactId":"a1"}');
    INSERT INTO campaign_enrollments(id,user_id,contact_id,status) VALUES ('c1','a','a1','active');`);
  const output = join(scratch, "store.mjs");
  await build({ entryPoints: ["server/marketingCompliance/store.ts"], outfile: output, bundle: true, platform: "node", format: "esm", packages: "external", plugins: [{ name: "isolated-db", setup(b) {
    b.onLoad({ filter: /[/\\]drizzle[/\\]db\.ts$/ }, () => ({ contents: "export const db=globalThis.__marketingTest.db;", loader: "ts" }));
  } }] });
  await pg.exec("ALTER TABLE prospect_outreach_queue_items DROP COLUMN link_rendering_snapshot");
  await pg.exec(await readFile("migrations/0114_prospect_link_rendering_snapshot.sql", "utf8"));
  await pg.exec(await readFile("migrations/0114_prospect_link_rendering_snapshot.sql", "utf8"));
  const {verifyMarketingSchema} = await import("../scripts/verify-marketing-schema");
  assert((await verifyMarketingSchema(pg)).ready);
  await pg.exec("ALTER TABLE prospect_outreach_queue_items ALTER COLUMN link_rendering_snapshot DROP NOT NULL");
  await assert.rejects(verifyMarketingSchema(pg),/marketing_snapshot_schema_invalid/);
  await pg.exec("ALTER TABLE prospect_outreach_queue_items ALTER COLUMN link_rendering_snapshot SET NOT NULL");
  const store = await import(pathToFileURL(output).href);
  assert(await store.isContactDurablySuppressed({userId:"a",email:"old-bounce@example.com"},"transactional_email"));
  await pg.exec("INSERT INTO chats(id,user_id,whatsapp_phone) VALUES ('legacy-a','a','12025550123'),('legacy-b','b','12025550123'); INSERT INTO drip_enrollments(id,chat_id,status) VALUES ('da','legacy-a','active'),('db','legacy-b','active')");
  const input = { workspace: "a", email: "PERSON@example.com", reason: "unsubscribe", source: "fixture", scope: "all" };
  await store.suppressMarketingIdentity(input);
  await store.suppressMarketingIdentity(input);
  assert(await store.isMarketingSuppressed("a", " person@example.com "));
  assert(!await store.isMarketingSuppressed("b", "person@example.com"));
  assert(await store.isContactDurablySuppressed({ userId: "a", phone: "+12025550123" }, "sms"));
  assert(await store.isContactDurablySuppressed({userId:"a",phone:"12025550123"}, "sms"));
  const get = async (table: string, id: string) => (await pg.query<any>(`SELECT * FROM ${table} WHERE id=$1`, [id])).rows[0];
  assert.equal((await get("drip_enrollments", "da")).status,"cancelled");
  assert.equal((await get("drip_enrollments", "db")).status,"active");
  assert.equal((await get("contacts", "a1")).custom_fields.doNotContact, true);
  assert.equal((await get("contacts", "a2")).custom_fields.unsubscribed, true);
  assert.deepEqual((await get("contacts", "b1")).custom_fields, {});
  assert.equal((await get("prospect_outreach_queue_items", "q1")).queue_status, "skipped");
  assert.equal((await get("prospect_outreach_queue_items", "q2")).queue_status, "skipped");
  assert.equal((await get("prospect_outreach_queue_items", "qb")).queue_status, "queued");
  for (const [table, id] of [["flow_jobs", "f1"], ["no_reply_jobs", "n1"], ["automation_timer_jobs", "t1"]]) assert.equal((await get(table, id)).status, "skipped");
  assert.equal((await get("campaign_enrollments", "c1")).status, "cancelled");
  const lifecycle = (await pg.query<any>("SELECT outreach_status,lifecycle_status FROM prospect_intelligence WHERE contact_id='a1'")).rows[0];
  assert.equal(lifecycle.outreach_status, "not_sent", "opt-out must preserve sent/reply audit instead of inventing a lifecycle state");
  assert.equal(lifecycle.lifecycle_status, "archived", "suppressed prospects leave active Review");
  await pg.exec("DELETE FROM contacts WHERE user_id='a'; INSERT INTO contacts(id,user_id,email) VALUES ('reimport','a','person@example.com')");
  assert(await store.isContactDurablySuppressed({ userId: "a", email: "person@example.com" }, "email"), "reimport cannot bypass ledger");
  const count = (await pg.query<any>("SELECT count(*)::int AS n FROM marketing_suppressions WHERE email_normalized='person@example.com'")).rows[0].n;
  assert.equal(count, 1, "idempotent ledger");
  // Exercise actual route handlers without opening network sockets.
  process.env.MARKETING_OPTOUT_SECRET = "isolated integration test secret at least 32 bytes";
  const { issueOptOutToken } = await import("../server/marketingCompliance/policy");
  const ts = (await import("typescript")).default;
  const eligibilitySource = ts.createSourceFile("eligibility.ts",await readFile("server/prospectImport/prospectOutreachEligibilityService.ts","utf8"),ts.ScriptTarget.Latest,true);
  const suppressionFunction = eligibilitySource.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "contactSuppressionState")!;
  const pureSuppressionSource = suppressionFunction.getText(eligibilitySource);
  const routeOutput = join(scratch, "routes.mjs");
  await build({ stdin: { contents: 'export * from "./server/marketingCompliance/routes"; export * from "./server/marketingCompliance/workspaceActivation"; export * from "./server/marketingCompliance/workspaceRoutes"; export * from "./server/marketingCompliance/service"; export {registerChannelAdapters} from "./server/channelAdapters"; export {contactSuppressionState} from "./server/prospectImport/prospectOutreachEligibilityService"; export {applyProspectEmailSuppression,suppressContactByEmailInWorkspace,suppressCorrelatedGmailBounce} from "./server/prospectImport/prospectEmailSuppressionService"; export {evaluateAutomationSendGuard} from "./server/automationSendGuard"; export {gmailEmailProvider} from "./server/emailChannel/gmailProvider"; export {sendUserWhatsAppMessage,sendUserWhatsAppMedia} from "./server/userTwilio"; export {sendMetaWhatsAppMessage,sendMetaWhatsAppMedia,sendMetaWhatsAppTemplate,sendMetaInteractiveMessage} from "./server/userMeta";', resolveDir: process.cwd(), loader: "ts" }, outfile: routeOutput, bundle: true, platform: "node", format: "esm", packages: "external", plugins: [{ name: "isolated-services", setup(b) {
    b.onLoad({filter:/prospectOutreachEligibilityService\.ts$/},()=>({contents:'import {contactHasDoNotContact} from "../automationSendGuard";\n'+pureSuppressionSource,loader:"ts"}));
    b.onLoad({ filter: /[/\\]drizzle[/\\]db\.ts$/ }, () => ({ contents: "export const db=globalThis.__marketingTest.db;", loader: "ts" }));
    b.onLoad({ filter: /[/\\]emailChannel[/\\]mailboxStore\.ts$/ }, () => ({ contents: "export async function getEmailMailboxById(id) { return {id,workspaceUserId:'a'}; } export async function listEmailMailboxes() { return []; } export async function getPrimaryEmailMailbox(){return null}", loader: "ts" }));
    b.onLoad({ filter: /subscriptionService\.ts$/ }, () => ({ contents: "export const subscriptionService={getUserLimits:async()=>({plan:'pro'})}", loader: "ts" }));
    b.onLoad({ filter: /emailChannel[/\\]oauth\.ts$/ }, () => ({ contents: "export async function getValidMailboxAccessToken(){return {accessToken:'fixture'}}", loader: "ts" }));
    b.onLoad({ filter: /prospectImportAccess\.ts$/ }, () => ({ contents: "export function requireProspectImportAccess(req,res,next){next()}", loader: "ts" }));
    b.onLoad({ filter: /prospectWorkspaceScope\.ts$/ }, () => ({ contents: "export async function resolveProspectWorkspaceUserId(){return 'a'}; export async function isProspectAiActivatedForWorkspace(){return true}", loader: "ts" }));
    b.onLoad({filter:/[/\\]channelService\.ts$/},()=>({contents:"export const channelService={registerAdapter:(channel,adapter)=>globalThis.__marketingTest.adapters.set(channel,adapter)}",loader:"ts"}));
    b.onResolve({filter:/^twilio$/}, () => ({path:"twilio",namespace:"fake"}));
    b.onLoad({filter:/.*/,namespace:"fake"}, () => ({contents:"export default function(){return {messages:{create:async()=>{if(globalThis.__marketingTest.transportFailure)throw new Error('ECONNRESET');return {sid:'fake',status:'sent'}}}}}",loader:"ts"}));
    b.onLoad({ filter: /[/\\]server[/\\]storage\.ts$/ }, () => ({ contents: "const user={twilioAccountSid:'fake',twilioAuthToken:'fake',twilioConnected:true,twilioWhatsappNumber:'+12025550000',metaAccessToken:'fake',metaConnected:true,metaPhoneNumberId:'fake'}; export const storage={getContact:async()=>globalThis.__marketingTest.contact||null,updateContact:async(id,patch)=>({...globalThis.__marketingTest.contact,...patch}),getConversation:async()=>({id:'wa',userId:'a',contactId:globalThis.__marketingTest.contact?.id,channel:'whatsapp',status:'active',windowExpiresAt:new Date(Date.now()+3600000)}),getChannelSetting:async(owner,channel)=>channel==='sms'&&owner==='a'?{isConnected:true,isEnabled:true,config:{verifiedAt:'fixture',sender:'+12025550000',accountSid:'AC'+'a'.repeat(32),authToken:'fixture'}}:undefined,getChannelSettings:async()=>['instagram','facebook','telegram'].map(channel=>({channel,isConnected:true,isEnabled:true,config:{accessToken:'fake',pageId:'fake',botToken:'fake'}})),getUser:async()=>user,getUserForSession:async()=>user};", loader: "ts" }));
  } }] });
  const routes = await import(pathToFileURL(routeOutput).href);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("Unexpected provider network call"); };
  try {
    for (const invoke of [() => routes.sendUserWhatsAppMessage("a","12025550123","test"), () => routes.sendUserWhatsAppMedia("a","12025550123","https://example.com/image"), () => routes.sendMetaWhatsAppMessage("a","12025550123","test"), () => routes.sendMetaWhatsAppMedia("a","12025550123","https://example.com/image","image"), () => routes.sendMetaWhatsAppTemplate("a","12025550123","test"), () => routes.sendMetaInteractiveMessage("a","12025550123","button",{})]) await assert.rejects(invoke(), /durable global do-not-contact/);
    assert.equal((await routes.sendUserWhatsAppMessage("b","12025550123","test")).sid,"fake");
    (globalThis as any).__marketingTest.adapters = new Map();
    (globalThis as any).__marketingTest.contact = {id:"a1",userId:"a",phone:"12025550123",email:"person@example.com",instagramId:"ig",facebookId:"fb",telegramId:"tg"};
    routes.registerChannelAdapters();
    for (const channel of ["sms","instagram","facebook","telegram"]) {
      const blocked = await (globalThis as any).__marketingTest.adapters.get(channel).send({contactId:"a1",conversationId:"wa",content:"test"});
      assert.equal(blocked.success,false,channel+" adapter must enforce durable DNC before provider dispatch");
      assert.match(blocked.error,/durable global do-not-contact/);
    }
    // Test actual provider wrappers, including Meta's retry-error translation.
    globalThis.fetch = async () => {throw new Error("timeout")};
    for (const invoke of [() => routes.sendMetaWhatsAppMessage("b","12025550123","test"), () => routes.sendMetaWhatsAppTemplate("b","12025550123","test")]) await assert.rejects(invoke(),/ambiguous_provider_delivery/);
    (globalThis as any).__marketingTest.transportFailure = true;
    await assert.rejects(routes.sendUserWhatsAppMessage("b","12025550123","test"),/ambiguous_provider_delivery/);
    (globalThis as any).__marketingTest.contact = {id:"fresh",userId:"a",phone:"12025550999",email:"fresh@example.com",instagramId:"ig",facebookId:"fb",telegramId:"tg"};
    for (const channel of ["sms","instagram","facebook","telegram"]) {
      const outcome = await (globalThis as any).__marketingTest.adapters.get(channel).send({contactId:"fresh",conversationId:"wa",content:"test"});
      assert.equal(outcome.success,false);
      assert.match(outcome.error,/ambiguous_provider_delivery/,channel);
    }
    globalThis.fetch = async () => ({ok:true,status:200,json:async()=>{throw new Error("connection reset while reading accepted response")}}) as Response;
    for (const invoke of [() => routes.sendMetaWhatsAppMessage("b","12025550123","test"), () => routes.sendMetaWhatsAppTemplate("b","12025550123","test")]) await assert.rejects(invoke(),/ambiguous_provider_delivery/);
    for (const channel of ["instagram","facebook","telegram"]) {
      const outcome = await (globalThis as any).__marketingTest.adapters.get(channel).send({contactId:"fresh",conversationId:"wa",content:"test"});
      assert.match(outcome.error,/ambiguous_provider_delivery/,channel+" accepted response body loss");
    }
    delete (globalThis as any).__marketingTest.transportFailure;
    delete (globalThis as any).__marketingTest.contact;

  } finally { globalThis.fetch = originalFetch; }
  (globalThis as any).__marketingTest.contact = {id:"bounce-contact",userId:"a",email:"form@example.com",customFields:{}};
  await routes.applyProspectEmailSuppression({contactId:"bounce-contact",reason:"bounce",bouncedEmail:"actual-recipient@example.com"});
  assert(await store.isMarketingSuppressed("a","actual-recipient@example.com"));
  assert(!await store.isMarketingSuppressed("a","form@example.com"));
  await pg.exec("INSERT INTO contacts(id,user_id,email,custom_fields) VALUES ('email-scope','a','email-only@example.com','{}'); INSERT INTO prospect_intelligence(contact_id,lifecycle_status) VALUES ('email-scope','active')");
  await store.suppressMarketingIdentity({workspace:"a",email:"email-only@example.com",scope:"email",reason:"unsubscribe",source:"fixture"});
  assert.equal((await pg.query<any>("SELECT lifecycle_status FROM prospect_intelligence WHERE contact_id='email-scope'")).rows[0].lifecycle_status,"active","email-only suppression must not archive unrelated channel eligibility");
  (globalThis as any).__marketingTest.contact = {id:"email-only",userId:"a",email:"email-only@example.com",phone:"+12025550124",customFields:{emailUnsubscribed:true}};
  const scopedWorkflow = await routes.evaluateAutomationSendGuard({userId:"a",contactId:"email-only",conversationId:"wa",source:"workflow",idempotencyKey:"wa-after-email-opt-out"});
  assert.equal(scopedWorkflow.ok,true,"email-only opt-out must not block a WhatsApp conversation when channel is omitted");
  delete (globalThis as any).__marketingTest.contact;
  await routes.suppressContactByEmailInWorkspace({workspaceUserId:"a",email:"deleted-late-bounce@example.com",reason:"bounce"});
  assert(await store.isMarketingSuppressed("a","deleted-late-bounce@example.com"),"late bounce must persist without any contact");
  await routes.applyProspectEmailSuppression({workspaceUserId:"a",contactId:"deleted",bouncedEmail:"concurrently-deleted@example.com",reason:"bounce"});
  assert(await store.isMarketingSuppressed("a","concurrently-deleted@example.com"));
  assert.equal(getTableConfig((await import("../shared/schema")).marketingSuppressions).checks.length,1,"generated Railway schema must enforce the same scope constraint as 0113");
  assert.equal(getTableConfig((await import("../shared/schema")).marketingSenderProfiles).checks.length,1,"generated Railway schema must enforce the same address constraint as 0113");
  await pg.exec("INSERT INTO contacts(id,user_id,email,phone,custom_fields) VALUES ('text-stop','a','text-stop@example.com','+12025550888','{}')");
  const {prospectEmailUnsubscribeScope} = await import("../shared/prospectEmailSuppression");
  await store.suppressMarketingIdentity({workspace:"a",email:"text-stop@example.com",reason:"unsubscribe",source:"email_reply",scope:prospectEmailUnsubscribeScope("Stop sending me text messages")});
  assert(await store.isContactDurablySuppressed({userId:"a",phone:"+12025550888"},"sms"),"inbound texting opt-out must expand to linked phone");
  // Permanent delivery failures survive deletion/reimport and later opt-outs.
  for (const email of ["deleted-late-bounce@example.com", "concurrently-deleted@example.com"]) {
    assert(await store.isContactDurablySuppressed({userId:"a",email},"transactional_email"));
    let sent = false;
    await assert.rejects(store.withGlobalDncEmailBoundary("a",[email],async()=>{sent=true;return {success:true}}), /durable/);
    assert.equal(sent,false);
    await store.suppressMarketingIdentity({workspace:"a",email,reason:"unsubscribe",source:"fixture",scope:"email"});
    assert(await store.isContactDurablySuppressed({userId:"a",email},"transactional_email"),"unsubscribe cannot erase permanent failure reason");
    assert(!await store.isContactDurablySuppressed({userId:"b",email},"transactional_email"));
  }
  await store.suppressMarketingIdentity({workspace:"a",email:"email-only@example.com",reason:"invalid_recipient",source:"fixture",scope:"email"});
  assert(await store.isContactDurablySuppressed({userId:"a",email:"email-only@example.com"},"transactional_email"),"a later bounce must upgrade an existing unsubscribe");
  await store.suppressMarketingIdentity({workspace:"a",email:"manual-ok@example.com",reason:"unsubscribe",source:"fixture",scope:"email"});
  assert(!await store.isContactDurablySuppressed({userId:"a",email:"manual-ok@example.com"},"transactional_email"));
  assert((await store.withGlobalDncEmailBoundary("a",["manual-ok@example.com"],async mark=>{mark();return {success:true}})).success);
  // No network: inject transport loss at the actual locked dispatch callbacks.
  for (const boundary of [
    send=>store.withGlobalDncPhoneBoundary("b","12025550123",send),
    send=>store.withGlobalDncContactBoundary("b",{userId:"b",email:"transport@example.com"},send),
    send=>store.withGlobalDncEmailBoundary("b",["transport@example.com"],send),
  ]) {
    for (const message of ["timeout", "ECONNRESET"]) await assert.rejects(boundary(async mark=>{mark();throw new Error(message)}),/ambiguous_provider_delivery/);
    const rejected = Object.assign(new Error("Provider rejected request"),{status:400});
    await assert.rejects(boundary(async()=>{throw rejected}),error=>error===rejected);
    assert.equal((await boundary(async()=>({success:false,error:"definite rejection"}))).success,false);
  }
  const localError = new Error("Invalid MIME header");
  await assert.rejects(store.withGlobalDncEmailBoundary("b",["transport@example.com"],async()=>{throw localError}),error=>error===localError);
  const scopedContact = {userId:"a",email:"email-only@example.com",customFields:{suppressed:true,emailBounced:true,suppressionScope:"email"}};
  assert.equal(routes.contactSuppressionState(scopedContact,"sms").suppressed,false);
  assert.equal(routes.contactSuppressionState(scopedContact,"email").suppressed,true);
  const scopedRows = [{id:"email-only",email:"email-only@example.com"}];
  assert((await store.batchSuppressedContactIds("a",scopedRows,"email")).has("email-only"));
  assert(!(await store.batchSuppressedContactIds("a",scopedRows,"sms")).has("email-only"));
  const registered = new Map<string, Function[]>();
  const app = Object.fromEntries(["get", "post", "put"].map(method => [method, (path: string, ...handlers: Function[]) => registered.set(method + path, handlers)]));
  routes.registerMarketingComplianceRoutes(app);
  (globalThis as any).__marketingTest.contact = {id:"empty",userId:"a"};
  let identityStatus = 200; let identityBody: any;
  const identityRes = {status(n:number){identityStatus=n;return this},json(v:any){identityBody=v;return this}};
  await registered.get("get/api/marketing/contacts/:contactId/suppression")!.at(-1)!({user:{id:"a"},params:{contactId:"empty"}},identityRes);
  assert.equal(identityBody.canSuppress, false);
  await registered.get("post/api/marketing/contacts/:contactId/dnc")!.at(-1)!({user:{id:"a"},params:{contactId:"empty"}},identityRes);
  assert.equal(identityStatus,400);
  delete (globalThis as any).__marketingTest.contact;
  const unsubscribeApp = express();
  unsubscribeApp.use(cookieParser(), csrfProtection);
  routes.registerMarketingComplianceRoutes(unsubscribeApp);
  unsubscribeApp.post("/api/marketing/unsubscribe/:token/neighbor", (_req, res) => res.sendStatus(204));
  const unsubscribeServer = unsubscribeApp.listen(0, "127.0.0.1");
  await once(unsubscribeServer, "listening");
  const address = unsubscribeServer.address();
  assert(address && typeof address !== "string");
  const unsubscribeOrigin = `http://127.0.0.1:${address.port}`;
  const confirmation = () => new URLSearchParams({ "List-Unsubscribe": "One-Click" });
  const routeFor = (token: string) => `${unsubscribeOrigin}/api/marketing/unsubscribe/${token}`;
  const browserHeaders = { Origin: "null", "Sec-Fetch-Site": "same-origin" };
  const cookie = "connect.sid=fixture-session-for-another-workspace";
  const routeToken = issueOptOutToken({ workspace: "a", email: "fresh@example.com" });

  try {
    const page = await fetch(routeFor(routeToken));
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("referrer-policy"), "no-referrer");
    assert.match(await page.text(), /Confirm unsubscribe/);
    assert(!await store.isMarketingSuppressed("a", "fresh@example.com"), "GET scanner must not suppress");
    const malformed = await fetch(routeFor(routeToken), { method: "POST", body: new URLSearchParams(), headers: { ...browserHeaders, Cookie: cookie } });
    assert.equal(malformed.status, 400);
    const tampered = (routeToken[0] === "A" ? "B" : "A") + routeToken.slice(1);
    assert.equal((await fetch(routeFor(tampered), { method: "POST", body: confirmation(), headers: { ...browserHeaders, Cookie: cookie } })).status, 400);
    assert(!await store.isMarketingSuppressed("a", "fresh@example.com"));

    for (const carriesSession of [true, false]) {
      const email = carriesSession ? "fresh@example.com" : "cookie-free@example.com";
      const token = issueOptOutToken({ workspace: "a", email });
      const headers = carriesSession ? { ...browserHeaders, Cookie: cookie } : browserHeaders;
      const response = await fetch(routeFor(token) + "?workspace=b", { method: "POST", body: confirmation(), headers });
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type") || "", /^text\/html/);
      assert.match(await response.text(), /Your preference has been saved/);
      assert(await store.isMarketingSuppressed("a", email));
      assert(!await store.isMarketingSuppressed("b", email), "session/query cannot retarget token");
    }
    const providerForm = new FormData();
    providerForm.set("List-Unsubscribe", "One-Click");
    const providerToken = issueOptOutToken({ workspace: "a", email: "provider@example.com" });
    assert.equal((await fetch(routeFor(providerToken), { method: "POST", body: providerForm })).status, 200);
    assert(await store.isMarketingSuppressed("a", "provider@example.com"));
    assert.equal((await fetch(routeFor(routeToken), { method: "POST", body: confirmation() })).status, 200);
    const repeated = await pg.query<{ count: number }>("SELECT count(*)::int AS count FROM marketing_suppressions WHERE workspace_user_id='a' AND email_normalized='fresh@example.com' AND scope='email' AND reason='unsubscribe' AND source='one_click'");
    assert.equal(repeated.rows[0].count, 1);
    assert.equal((await fetch(routeFor(routeToken) + "/neighbor", { method: "POST", body: confirmation(), headers: { ...browserHeaders, Cookie: cookie } })).status, 403);
  } finally {
    await new Promise<void>((resolve) => unsubscribeServer.close(() => resolve()));
  }
  process.env.NODE_ENV="test"; process.env.APP_ENV="staging";
  process.env.MARKETING_SENDS_ENABLED="staging-only"; process.env.MARKETING_TEST_RECIPIENT="allowed@example.com";
  process.env.MARKETING_PUBLIC_ORIGIN="https://staging.example.com";
  let sent=0;
  const send = async (message: {text:string;html:string;unsubscribeUrl:string}) => { sent++; assert(message.text.includes("123 Test Road")); assert(message.html.includes("<footer>")); assert(message.unsubscribeUrl.startsWith("https://staging.example.com/api/marketing/unsubscribe/")); return {success:true}; };
  const marketing = { workspace:"a", mailbox:"m1", recipients:["allowed@example.com"], text:"Hello", html:"<p>Hello</p>" };
  await assert.rejects(routes.withCompliantMarketingEmail(marketing, send), /physical mailing address/);
  assert.equal(sent,0);
  await pg.exec("INSERT INTO email_mailboxes(id,workspace_user_id) VALUES ('m1','a'); INSERT INTO marketing_sender_profiles VALUES ('a','m1','Sender','123 Test Road',now(),'a')");
  assert.deepEqual(await routes.getMarketingEligibility("a"), {status:"active",mode:"test"});
  process.env.MARKETING_TEST_RECIPIENT = "fresh@example.com";
  await assert.rejects(routes.withCompliantMarketingEmail({ ...marketing, recipients: ["fresh@example.com"] }, send), /suppressed/);
  assert.equal(sent, 0, "browser-confirmed opt-out must block future provider dispatch");
  process.env.MARKETING_TEST_RECIPIENT = "allowed@example.com";
  await assert.rejects(routes.withCompliantMarketingEmail(marketing, message => routes.gmailEmailProvider.sendNewEmail({accessToken:"fake",from:"sender@example.com",payload:{mailboxId:"m1",to:["allowed@example.com"],subject:"Bad\nHeader"},textBody:message.text,htmlBody:message.html,onDispatch:message.onDispatch})), /Unsafe email header/);
  await routes.withCompliantMarketingEmail(marketing, send);
  assert.equal(sent,1);
  await store.suppressMarketingIdentity({workspace:"a", email:"allowed@example.com",reason:"unsubscribe",source:"test"});
  await assert.rejects(routes.withCompliantMarketingEmail(marketing, send), /suppressed/);
  assert.equal(sent,1,"last provider boundary blocks a queued recipient after opt-out");
  await pg.exec("INSERT INTO prospect_outreach_queue_items(id,workspace_user_id,sender_mailbox_id,recipient_identity_normalized,subject_snapshot,message_snapshot) VALUES ('preview','a','m1','allowed@example.com','Saved subject','Saved message')");
  await pg.exec(`UPDATE prospect_outreach_queue_items SET message_snapshot='Template https://example.com/reset?token=abc!',link_rendering_snapshot='{"campaignLinkUrl":"","preserveAuthoredUrls":true}' WHERE id='preview'; INSERT INTO prospect_outreach_settings(workspace_user_id,outreach_instructions) VALUES ('a','{"mode":"ai_compose","linkUrl":"https://example.com/changed"}')`);
  let previewStatus=200; let previewBody:any;
  const previewRes={status(n:number){previewStatus=n;return this},json(v:any){previewBody=v;return this}};
  await registered.get("get/api/marketing/queue/:itemId/preview")!.at(-1)!({user:{id:"allowlisted-caller"},params:{itemId:"preview"}},previewRes);
  assert.equal(previewStatus,200,"preview must use the surrounding Prospect workspace resolver");
  assert.equal(previewBody.subject,"Saved subject");
  assert(previewBody.text.includes("123 Test Road"));
  assert(previewBody.html.includes('href="https://example.com/reset?token=abc!"'),"preview must retain the draft rendering snapshot after workspace mode/link changes");
  process.env.NODE_ENV="production";
  await assert.rejects(routes.withCompliantMarketingEmail(marketing, send), /disabled/);
  assert.equal(sent,1);
  assert.deepEqual(await routes.getMarketingEligibility("a"), {status:"disabled",reason:"releaseHold"});
  process.env.APP_ENV = "production";
  process.env.MARKETING_SENDS_ENABLED = "production-pilot";
  assert.deepEqual(await routes.getMarketingEligibility("a"), {status:"actionRequired",reason:"pilotSetup"});
  process.env.MARKETING_PILOT_WORKSPACE_ID = "a";
  process.env.MARKETING_PILOT_MAILBOX_ID = "m1";
  process.env.MARKETING_PILOT_EXPIRES_AT = new Date(Date.now() + 3_600_000).toISOString();
  process.env.MARKETING_PILOT_CONTACTS_JSON = JSON.stringify([{contactId:"approved_contact",email:"pilot@example.com"}]);
  await pg.exec("INSERT INTO email_mailboxes(id,workspace_user_id) VALUES ('other','b')");
  assert.deepEqual(await routes.getMarketingEligibility("b"), {status:"disabled",reason:"workspaceRestricted"});
  assert.deepEqual(await routes.getMarketingEligibility("a"), {status:"active",mode:"pilot"});
  await pg.exec("INSERT INTO prospect_outreach_queue_items(id,workspace_user_id,contact_id,recipient_identity_normalized,queue_status) VALUES ('off-pilot','a','approved_contact','wrong@example.com','paused')");
  assert.deepEqual(await routes.getMarketingEligibility("a"), {status:"actionRequired",reason:"reviewQueue"});
  await assert.rejects(routes.assertMarketingQueueSetup("a"), /non-pilot queued items/);
  await pg.exec("DELETE FROM prospect_outreach_queue_items WHERE id='off-pilot'");
  const pilot = {...marketing, contactId:"approved_contact", recipients:["pilot@example.com"]};
  await assert.rejects(routes.withCompliantMarketingEmail({...pilot, contactId:"wrong_contact"}, send), /not reviewed/);
  await assert.rejects(routes.withCompliantMarketingEmail({...pilot, workspace:"b", mailbox:"other"}, send), /unapproved workspace/);
  await routes.withCompliantMarketingEmail(pilot, send);
  assert.equal(sent,2);
  process.env.MARKETING_PILOT_EXPIRES_AT = new Date(Date.now() - 1).toISOString();
  assert.deepEqual(await routes.getMarketingEligibility("a"), {status:"actionRequired",reason:"pilotSetup"});
  await assert.rejects(routes.withCompliantMarketingEmail(pilot, send), /expiry/);
  assert.equal(sent,2);

  // Owner and administrator mutations exercise real route handlers against
  // two unrelated workspaces using the local database and mocked OAuth.
  routes.registerMarketingWorkspaceRoutes(app);
  const action = async (method: string, path: string, user: string, body: object = {}, params: object = {}, isAdmin = false) => {
    let status = 200;
    let data: any;
    const response = { set(){return this}, status(value: number){status=value;return this}, sendStatus(value: number){status=value;return this}, json(value: any){data=value;return this} };
    await registered.get(method+path)!.at(-1)!({user:{id:user},isAuthenticated:()=>Boolean(user),session:{isAdmin},body,params,query:{}},response);
    return {status,data};
  };
  const setup = "/api/marketing/activation";
  const consent = "/api/marketing/contacts/:contactId/consent";
  const suspension = "/api/admin/marketing/workspaces/:workspaceId/suspension";
  const monthLimit = "/api/admin/marketing/workspaces/:workspaceId/monthly-limit";
  const version = routes.MARKETING_COMPLIANCE_VERSION;
  await pg.exec(`UPDATE email_mailboxes SET scopes=CASE WHEN workspace_user_id='a' THEN 'https://www.googleapis.com/auth/gmail.modify' ELSE 'https://www.googleapis.com/auth/gmail.send' END, email_address=id || '@example.com',provider_account_id=id;
    INSERT INTO marketing_sender_profiles VALUES ('b','other','Second Sender','456 Test Road',now(),'b');
    INSERT INTO contacts(id,user_id,email) VALUES ('ga-a','a','shared@example.com'),('ga-b','b','shared@example.com'),('ga-a2','a','second@example.com'),('ga-a3','a','third@example.com');`);
  const activationBody = {enabled:true, mailboxId:"m1", acceptedVersion:version, workspaceId:"b"};
  await pg.exec("UPDATE prospect_outreach_settings SET queue_running=true,paused=false WHERE workspace_user_id='a'");
  const policyFixtures = async () => Promise.all(["users","contacts","email_mailboxes","marketing_suppressions",
    "marketing_sender_profiles","prospect_outreach_settings","prospect_outreach_queue_items"]
    .map(async table => (await pg.query(`SELECT * FROM ${table} ORDER BY 1,2`)).rows));
  const existingRows = await policyFixtures();
  const migration = await readFile("migrations/0120_marketing_workspace_activation.sql", "utf8");
  await pg.exec(migration);
  await pg.exec(migration);
  assert.deepEqual(await policyFixtures(),existingRows,"replaying the additive migration preserves existing customer records");

  const adminList = "/api/admin/marketing/workspaces";
  const auditPath = "/api/admin/marketing/workspaces/:workspaceId/audit";
  for (const mode of ["disabled","production-pilot","production-test-only","staging-workspace"]) {
    process.env.MARKETING_SENDS_ENABLED = mode;
    assert.deepEqual((await action("get",setup,"a")).data,{available:false});
    assert.deepEqual((await action("get",adminList,"admin",{}, {}, true)).data,{available:false});
    assert.equal((await action("put",setup,"a",activationBody)).data.code,"releaseHold");
    assert.equal((await action("put",setup,"a",{enabled:false})).status,403);
    for (const suspended of [true,false]) {
      assert.equal((await action("put",suspension,"admin",{suspended,reason:"fixture"},{workspaceId:"a"},true)).status,403);
    }
    assert.equal((await action("put",monthLimit,"admin",{limit:1},{workspaceId:"a"},true)).status,403);
    assert.equal((await action("put",consent,"a",{optIn:false},{contactId:"ga-a"})).status,403);
    assert.equal((await action("get",auditPath,"admin",{},{workspaceId:"a"},true)).status,403);
  }
  assert.deepEqual(await policyFixtures(),existingRows,"held controls leave the legacy production queue and mailboxes intact");
  assert.equal((await pg.query("SELECT * FROM marketing_workspace_activations")).rows.length,0);
  assert.equal((await pg.query("SELECT * FROM marketing_activation_events")).rows.length,0);
  process.env.APP_ENV = "staging";
  await assert.rejects(routes.enableWorkspaceMarketing("a","m1",version), /release hold/);
  process.env.NODE_ENV = "test";

  assert.equal((await action("put",setup,"",activationBody)).status,401);
  assert.equal((await action("put",setup,"b",activationBody)).status,409,"a foreign sender cannot be activated");
  assert.equal((await action("put",setup,"a",{...activationBody,acceptedVersion:"stale"})).status,409);
  assert.equal((await action("put",setup,"a",activationBody)).status,200);
  assert.equal((await action("put",setup,"b",{...activationBody,mailboxId:"other"})).status,200);
  const activation = await action("get",setup,"a");
  assert.equal(activation.data.enabled,true);
  assert.equal(activation.data.acceptedVersion,version);
  assert.equal(activation.data.status,"active");
  assert.equal(activation.data.usage.monthly,0);
  assert.equal((await action("get",adminList,"a")).status,403);
  assert.equal((await action("get",adminList,"admin",{},{},true)).data.rows.length,2);
  assert.equal((await action("put",suspension,"a",{suspended:true,reason:"fixture"},{workspaceId:"b"})).status,403);

  const evidence = {optIn:true, sourceReference:"fixture signup", consentAt:new Date(Date.now()-3600_000).toISOString()};
  assert.equal((await action("put",consent,"b",evidence,{contactId:"ga-a"})).status,409);
  assert.equal((await action("put",consent,"a",evidence,{contactId:"ga-a"})).status,200);
  assert.equal((await action("put",consent,"b",evidence,{contactId:"ga-b"})).status,200);
  const ga = {...marketing,contactId:"ga-a",recipients:["shared@example.com"]};
  process.env.NODE_ENV = "production";
  await assert.rejects(routes.disableWorkspaceMarketing("a"), /release hold/);
  await assert.rejects(routes.setWorkspaceMarketingSuspension("a",true,"admin","fixture"), /release hold/);
  assert.deepEqual((await pg.query("SELECT enabled,suspended FROM marketing_workspace_activations WHERE workspace_user_id='a'")).rows,
    [{enabled:true,suspended:false}]);
  await assert.rejects(routes.withCompliantMarketingEmail(ga, send), /disabled/, "persistent activation cannot bypass production hold");
  process.env.NODE_ENV = "test"; process.env.APP_ENV = "staging";
  await routes.assertMarketingQueueSetup("a");
  await pg.exec("UPDATE marketing_sender_profiles SET postal_address='987 Changed Road' WHERE workspace_user_id='b'");
  await assert.rejects(routes.assertMarketingQueueSetup("b"), /sender changed/);
  await pg.exec("UPDATE marketing_sender_profiles SET postal_address='456 Test Road' WHERE workspace_user_id='b'");
  await assert.rejects(routes.withCompliantMarketingEmail({...ga,contactId:"ga-b"},send), /this workspace/);
  await assert.rejects(routes.withCompliantMarketingEmail({...ga,contactId:"ga-a2",recipients:["second@example.com"]},send), /opt-in/);
  await pg.exec("UPDATE prospect_outreach_settings SET queue_running=true,paused=false WHERE workspace_user_id='a'");
  assert.equal((await action("put",suspension,"admin",{suspended:true,reason:"fixture"},{workspaceId:"a"},true)).status,200);
  assert.deepEqual((await pg.query("SELECT paused,queue_running FROM prospect_outreach_settings WHERE workspace_user_id='a'")).rows,[{paused:true,queue_running:false}]);
  await assert.rejects(routes.withCompliantMarketingEmail(ga,send), /suspended/);
  assert.equal((await action("put",setup,"a",activationBody)).status,409);
  await routes.withCompliantMarketingEmail({...ga,workspace:"b",mailbox:"other",contactId:"ga-b"}, async message => {
    assert.match(message.text,/456 Test Road/);
    assert.match(message.html,/Unsubscribe/);
    return {success:true};
  });
  assert.equal((await action("put",suspension,"admin",{suspended:false,reason:"fixture"},{workspaceId:"a"},true)).status,200);
  assert.equal((await action("put",monthLimit,"admin",{limit:1},{workspaceId:"a"},true)).status,200);
  const race = await Promise.allSettled([routes.withCompliantMarketingEmail(ga,send),routes.withCompliantMarketingEmail(ga,send)]);
  assert.equal(race.filter(outcome=>outcome.status==="fulfilled").length,1);
  assert.equal(sent,3,"only one dispatch for the same workspace recipient");
  const audit = (await action("get",auditPath,"admin",{},{workspaceId:"a"},true)).data;
  assert.equal(audit.usage.monthlyAccepted,1);
  assert.equal(audit.events[0].action,"set_monthly_limit");
  assert.equal(audit.attempts[0].status,"accepted");
  assert(!JSON.stringify(audit).includes("shared@example.com"));
  assert.equal((await action("put",consent,"a",{...evidence,expectedEmail:"old@example.com"},{contactId:"ga-a2"})).status,409);
  assert(!JSON.stringify(audit).includes("123 Test Road"));
  assert.equal((await action("put",consent,"a",evidence,{contactId:"ga-a2"})).status,200);
  const second = {...ga,contactId:"ga-a2",recipients:["second@example.com"]};
  await assert.rejects(routes.withCompliantMarketingEmail(second,send), /limit reached/);
  assert.equal((await action("put",monthLimit,"admin",{limit:null},{workspaceId:"a"},true)).status,200);
  const rejected = await routes.withCompliantMarketingEmail(second,async message=>{
    message.onDispatch();
    return {success:false,error:"provider declined"};
  });
  assert.equal(rejected.success,false);
  await assert.rejects(routes.withCompliantMarketingEmail(second,async message=>{
    message.onDispatch();
    throw new Error("provider timed out");
  }), /ambiguous_provider_delivery/);
  await assert.rejects(routes.withCompliantMarketingEmail(second,send), /delivery attempt/);
  const third = {...ga,contactId:"ga-a3",recipients:["third@example.com"]};
  assert.equal((await action("put",consent,"a",evidence,{contactId:"ga-a3"})).status,200);
  await pg.exec("INSERT INTO contacts(id,user_id,email,source) VALUES ('ga-shopify','a','third@example.com','shopify')");
  await assert.rejects(routes.withCompliantMarketingEmail(third,send), /Shopify customer/);
  await pg.exec("DELETE FROM contacts WHERE id='ga-shopify'");
  await pg.exec(`INSERT INTO contacts(id,user_id,email,custom_fields) VALUES ('ga-duplicate','a','third@example.com','{"emailBounced":true}')`);
  await assert.rejects(routes.withCompliantMarketingEmail(third,send), /suppressed/);
  await pg.exec("DELETE FROM contacts WHERE id='ga-duplicate'");
  assert.equal((await action("put",consent,"a",{optIn:false},{contactId:"ga-a3"})).status,200);
  await assert.rejects(routes.withCompliantMarketingEmail(third,send), /opt-in/);
  await store.suppressMarketingIdentity({workspace:"a",email:"third@example.com",scope:"email",reason:"unsubscribe",source:"test"});
  await assert.rejects(routes.withCompliantMarketingEmail(third,send), /suppressed/);
  assert.equal((await action("put",setup,"a",{enabled:false})).status,200);
  await assert.rejects(routes.withCompliantMarketingEmail(ga,send), /Enable marketing/);
  assert.equal((await action("get",setup,"b")).data.enabled,true);
  assert.deepEqual((await db.execute(sql`SELECT action FROM marketing_activation_events WHERE workspace_user_id='a' ORDER BY id`)).rows.map(row=>row.action),
    ["enable","suspend","restore","set_monthly_limit","set_monthly_limit","disable"]);
  process.env.MARKETING_SENDS_ENABLED = "disabled";
  await assert.rejects(routes.withCompliantMarketingEmail({...ga,workspace:"b",mailbox:"other",contactId:"ga-b"},send), /disabled/);
  console.log("ok - tenant activation, owner/admin boundaries, consent, queue suspension, durable quotas and duplicate protection");

  const platformPath = "/api/admin/marketing/platform-release";
  await pg.exec(await readFile("migrations/0121_marketing_platform_release.sql","utf8"));
  assert.equal((await action("put",platformPath,"admin",{enabled:true,reason:"fixture"},{},true)).status,403);
  Object.assign(process.env,{NODE_ENV:"production",APP_ENV:"production",MARKETING_SENDS_ENABLED:"production-workspace"});
  for (const key of ["MARKETING_PILOT_WORKSPACE_ID","MARKETING_PILOT_MAILBOX_ID","MARKETING_PILOT_EXPIRES_AT","MARKETING_PILOT_CONTACTS_JSON"]) delete process.env[key];
  await pg.exec(`INSERT INTO contacts(id,user_id,email) VALUES ('prod-a','a','ready@example.com'),
    ('prod-b','b','ready@example.com'),('prod-no-consent','b','unknown@example.com');`);
  const prodA = {...ga,contactId:"prod-a",recipients:["ready@example.com"]};
  const prodB = {...prodA,workspace:"b",mailbox:"other",contactId:"prod-b"};
  let productionFixtureCalls = 0;
  const mockDispatch = async (message: {onDispatch:()=>void}) => { message.onDispatch(); productionFixtureCalls++; return {success:true}; };
  assert.equal((await action("get",platformPath,"admin",{},{},true)).data.enabled,false);
  assert.equal((await action("put",platformPath,"a",{enabled:true,reason:"fixture"})).status,403);
  assert.equal((await action("put",platformPath,"admin",{enabled:true,reason:" "},{},true)).status,400);
  for (const [workspace,contactId] of [["a","prod-a"],["b","prod-b"]]) {
    assert.equal((await action("put",consent,workspace,evidence,{contactId})).status,200);
  }
  await assert.rejects(routes.withCompliantMarketingEmail(prodA,mockDispatch), /Enable marketing/);
  await assert.rejects(routes.withCompliantMarketingEmail(prodB,mockDispatch), /Platform marketing sending is paused/);
  assert.equal((await action("put",platformPath,"admin",{enabled:true,reason:"isolated acceptance"},{},true)).status,200);
  await assert.rejects(routes.withCompliantMarketingEmail(prodA,mockDispatch), /Enable marketing/);
  assert.equal((await action("put",setup,"a",activationBody)).status,200);
  await assert.rejects(routes.withCompliantMarketingEmail({...prodB,contactId:"prod-no-consent",recipients:["unknown@example.com"]},mockDispatch), /opt-in/);
  assert.deepEqual(await routes.getMarketingEligibility("a"),{status:"active",mode:"production-workspace"});
  await routes.withCompliantMarketingEmail(prodA,mockDispatch);
  assert.equal((await action("put",platformPath,"admin",{enabled:false,reason:"emergency fixture"},{},true)).status,200);
  await assert.rejects(routes.withCompliantMarketingEmail(prodB,mockDispatch), /Platform marketing sending is paused/);
  assert.equal((await action("put",platformPath,"admin",{enabled:true,reason:"restore fixture"},{},true)).status,200);
  await routes.withCompliantMarketingEmail(prodB,mockDispatch);
  await assert.rejects(routes.withCompliantMarketingEmail(prodA,mockDispatch), /delivery attempt/);
  assert.equal(productionFixtureCalls,2);
  const platformAudit = (await action("get",platformPath,"admin",{},{},true)).data;
  assert.deepEqual(platformAudit.events.map((event:{enabled:boolean})=>event.enabled),[true,false,true]);
  assert.equal(platformAudit.events[1].reason,"emergency fixture");
  process.env.MARKETING_SENDS_ENABLED = "disabled";
  await assert.rejects(routes.withCompliantMarketingEmail(prodB,mockDispatch),/disabled/);
  console.log("ok - persistent production policy with mocked provider, independent owners, global hold, and audited emergency pause");
  const priorFetch = globalThis.fetch;
  try {
    const request = {
      accessToken:"fixture",from:"from@example.com",
      payload:{mailboxId:"m1",to:["ready@example.com"],subject:"Fixture",marketingUnsubscribeUrl:"https://example.com/unsubscribe"},
      textBody:"Testing the mocked Gmail response.",
    };
    for (const [status,body] of [[503,{}],[408,{}],[200,{}]] as const) {
      globalThis.fetch = async () => new Response(JSON.stringify(body),{status});
      await assert.rejects(routes.gmailEmailProvider.sendNewEmail(request),/ambiguous_provider_delivery/);
    }
    globalThis.fetch = async () => new Response('{"id":"fixture-id","threadId":"fixture-thread"}',{status:200});
    assert.equal((await routes.gmailEmailProvider.sendNewEmail(request)).providerMessageId,"fixture-id");
    globalThis.fetch = async () => new Response('{"error":{"message":"invalid recipient"}}',{status:400});
    assert.equal((await routes.gmailEmailProvider.sendNewEmail(request)).success,false);
  } finally {
    globalThis.fetch = priorFetch;
  }


  // Run the entire production Retry handler with real queue reads/writes.
  const queueAst = ts.createSourceFile("queue.ts",await readFile("server/prospectImport/prospectOutreachQueueService.ts","utf8"),ts.ScriptTarget.Latest,true);
  const claimFunction = queueAst.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==="claimNextDueQueueItem")!;
  const claimOutput = join(scratch,"claim.mjs");
  await build({stdin:{contents:`
    import {and,eq,lte,ne,or,sql} from 'drizzle-orm';
    import {prospectOutreachQueueItems} from '../../shared/schema';
    const db=globalThis.__marketingTest.db;
    const runtimeDrain={isDraining:false};
    const getOutreachSettings=async()=>({dailySendLimit:100,hourlySendLimit:50});
    const isProspectOutreachQueueArmed=()=>true;
    const resolveExecutionEntitlement=async()=>({paidAutomationAllowed:true});
    const resolveWorkspaceTimeZone=async()=>'UTC';
    const countProspectSentToday=()=>0;
    const prospectBulkOutreachLog=()=>({});
    ${claimFunction.getText(queueAst)}`,resolveDir:join(process.cwd(),"server/prospectImport"),loader:"ts"},outfile:claimOutput,bundle:true,platform:"node",format:"esm",packages:"external",plugins:[{name:"claim-fixture",setup(b){
      b.onLoad({filter:/[/\\]drizzle[/\\]db\.ts$/},()=>({contents:"export const db=globalThis.__marketingTest.db",loader:"ts"}));
    }}]});
  const {claimNextDueQueueItem} = await import(pathToFileURL(claimOutput).href);
  await pg.exec(`INSERT INTO prospect_outreach_queue_items(id,workspace_user_id,selected_channel,queue_status,scheduled_at) VALUES
    ('claim-email','b','email','queued',now()-interval '3 hours'),
    ('claim-sms','b','sms','queued',now()-interval '2 hours'),
    ('claim-wa','b','whatsapp','queued',now()-interval '1 hour');
    UPDATE marketing_platform_release SET sending_enabled=false;`);
  process.env.MARKETING_SENDS_ENABLED = "production-workspace";
  assert.equal((await claimNextDueQueueItem("b")).id,"claim-sms");
  assert.equal((await claimNextDueQueueItem("b")).id,"claim-wa");
  assert.equal((await get("prospect_outreach_queue_items","claim-email")).queue_status,"queued");
  assert.equal(await claimNextDueQueueItem("b"),null);
  await pg.exec("UPDATE marketing_platform_release SET sending_enabled=true");
  assert.equal((await claimNextDueQueueItem("b")).id,"claim-email");
  process.env.MARKETING_SENDS_ENABLED = "disabled";
  const retryFunction = queueAst.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==="retryFailedQueueItem")!;
  const retryOutput = join(scratch,"retry.mjs");
  (globalThis as any).__marketingTest.contactSuppressionState = routes.contactSuppressionState;
  await build({stdin:{contents:`import {and,eq} from 'drizzle-orm'; import {prospectOutreachQueueItems} from './shared/schema'; const db=globalThis.__marketingTest.db; const storage={getContact:async()=>globalThis.__marketingTest.contact}; ${retryFunction.getText(queueAst)}`,resolveDir:process.cwd(),loader:"ts"},outfile:retryOutput,bundle:true,platform:"node",format:"esm",packages:"external",plugins:[{name:"retry-fixture",setup(b){
    b.onResolve({filter:/prospectOutreachEligibilityService$/},()=>({path:"eligibility",namespace:"fixture"}));
    b.onLoad({filter:/.*/,namespace:"fixture"},()=>({contents:"export const contactSuppressionState=globalThis.__marketingTest.contactSuppressionState",loader:"ts"}));
    b.onResolve({filter:/marketingCompliance\/store$/},()=>({path:join(process.cwd(),"server/marketingCompliance/store.ts")}));
    b.onLoad({filter:/[/\\]drizzle[/\\]db\.ts$/},()=>({contents:"export const db=globalThis.__marketingTest.db",loader:"ts"}));
  }}]});
  const {retryFailedQueueItem} = await import(pathToFileURL(retryOutput).href);
  const bounceRecipient = "prospect-qa-bounce-01@whachatcrm.com";
  await pg.exec(`CREATE TABLE email_message_details(message_id varchar PRIMARY KEY, rfc_message_id text, provider_thread_id text);
    INSERT INTO email_message_details VALUES ('bounce-message','<qa-fixture@example.com>','sent-thread');
    INSERT INTO contacts(id,user_id,email) VALUES ('qa-bounce','a','${bounceRecipient}');
    INSERT INTO prospect_outreach_queue_items
      (id,workspace_user_id,contact_id,selected_channel,sender_mailbox_id,recipient_identity_normalized,queue_status,attempts,max_attempts,sent_at,message_id)
      VALUES ('bounce-sent','a','qa-bounce','email','mb','${bounceRecipient}','sent',1,3,'2026-12-15 06:23:49','bounce-message'),
             ('bounce-queued','a','qa-bounce','email','mb','${bounceRecipient}','queued',0,3,NULL,NULL),
             ('bounce-failed','a','qa-bounce','email','mb','${bounceRecipient}','failed',1,3,NULL,NULL);`);
  const bounce = {
    providerThreadId:"dsn-thread", sentAt:new Date("2026-12-15T06:24:14Z"),
    permanentDeliveryFailure:{recipient:bounceRecipient,originalMessageId:"<qa-fixture@example.com>"},
  };
  await routes.suppressCorrelatedGmailBounce({id:"wrong-mailbox",workspaceUserId:"a"},bounce);
  assert(!await store.isMarketingSuppressed("a",bounceRecipient));
  await routes.suppressCorrelatedGmailBounce({id:"mb",workspaceUserId:"a"},bounce);
  await routes.suppressCorrelatedGmailBounce({id:"mb",workspaceUserId:"a"},bounce);
  assert.deepEqual((await pg.query(
    "SELECT scope,reason,source FROM marketing_suppressions WHERE email_normalized=$1",[bounceRecipient],
  )).rows,[{scope:"email",reason:"bounce",source:"persist_inbound_dsn"}]);
  assert(!await store.isMarketingSuppressed("b",bounceRecipient));
  assert.equal((await get("prospect_outreach_queue_items","bounce-sent")).queue_status,"sent");
  assert.equal((await get("prospect_outreach_queue_items","bounce-sent")).attempts,1);
  assert.equal((await get("prospect_outreach_queue_items","bounce-sent")).last_error,"gmail_permanent_bounce");
  assert.equal((await get("prospect_outreach_queue_items","bounce-queued")).queue_status,"skipped");
  (globalThis as any).__marketingTest.contact = {id:"qa-bounce",userId:"a",email:bounceRecipient,customFields:{}};
  assert.equal((await retryFailedQueueItem({queueItemId:"bounce-failed",workspaceUserId:"a"})).reason,"contact_suppressed");
  const mode = process.env.MARKETING_SENDS_ENABLED;
  const testRecipient = process.env.MARKETING_TEST_RECIPIENT;
  const appEnv = process.env.APP_ENV;
  const nodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "test";
  process.env.APP_ENV = "staging";
  process.env.MARKETING_SENDS_ENABLED = "staging-only";
  process.env.MARKETING_TEST_RECIPIENT = bounceRecipient;
  try {
    await assert.rejects(routes.withCompliantMarketingEmail(
      {workspace:"a",mailbox:"mb",contactId:"qa-bounce",recipients:[bounceRecipient],text:"QA"},
      async () => assert.fail("suppressed recipient reached provider"),
    ),/suppressed/i);
  } finally {
    for (const [key,value] of Object.entries({APP_ENV:appEnv,NODE_ENV:nodeEnv,MARKETING_SENDS_ENABLED:mode,MARKETING_TEST_RECIPIENT:testRecipient})) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
  await pg.exec("INSERT INTO contacts(id,user_id,email,phone,custom_fields) VALUES ('retry-scope','a','retry-scope@example.com','+12025550777','{}')");
  await store.suppressMarketingIdentity({workspace:"a",email:"retry-scope@example.com",scope:"email",reason:"unsubscribe",source:"fixture"});
  (globalThis as any).__marketingTest.contact={id:"retry-scope",userId:"a",email:"retry-scope@example.com",phone:"+12025550777",customFields:{suppressed:true,suppressionScope:"email",emailUnsubscribed:true}};
  for(const channel of ["email","sms","whatsapp"]) {
    await pg.query("INSERT INTO prospect_outreach_queue_items(id,workspace_user_id,contact_id,selected_channel,queue_status,attempts,max_attempts,last_error) VALUES ($1,'a','retry-scope',$2,'failed',1,3,'email_suppressed')",["retry-"+channel,channel]);
    const result=await retryFailedQueueItem({queueItemId:"retry-"+channel,workspaceUserId:"a"});
    assert.equal(result.retried,channel!=="email",channel+" retry must respect actual suppression channel");
    assert.equal((await get("prospect_outreach_queue_items","retry-"+channel)).queue_status,channel==="email"?"failed":"queued");
  }
  await store.suppressMarketingIdentity({workspace:"a",email:"retry-scope@example.com",scope:"all",reason:"dnc",source:"fixture"});
  (globalThis as any).__marketingTest.contact.customFields={}; // simulate reimport/stale CRM flags
  await pg.exec("UPDATE prospect_outreach_queue_items SET queue_status='failed',last_error='provider_failure' WHERE id='retry-sms'");
  assert.equal((await retryFailedQueueItem({queueItemId:"retry-sms",workspaceUserId:"a"})).reason,"contact_suppressed","durable global DNC must still block a phone retry with empty contact flags");
  console.log("ok - migration, historical backfill, tenant isolation, duplicate/reimport/phone suppression, atomic queue/job cancellation");
} finally { await pg.close(); await rm(scratch, { recursive: true, force: true }); }
