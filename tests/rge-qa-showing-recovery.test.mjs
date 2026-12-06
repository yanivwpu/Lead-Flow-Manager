import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { recoverQaBlockedShowing } from "../scripts/recover-qa-blocked-showing.mjs";

test("QA repair releases only a proven local block and leaves jobs, messages and uncertain sends intact", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE messages (id text, user_id text, contact_id text, conversation_id text, direction text,
      created_at timestamp, content text, status text, generation_meta jsonb, external_message_id text, error_message text);
    CREATE TABLE automation_timer_jobs (id text, user_id text, kind text, payload jsonb, status text, last_error text);
    CREATE TABLE inbox_send_attempts (id text, workspace_id text, contact_id text, conversation_id text,
      actor_id text, state text, result jsonb, updated_at timestamp);
  `);
  const user = "2f863f66-7e8f-4bff-80f9-87905ddd97ac";
  const contact = "532eccfa-0c0f-47af-901c-d0ec7934ba53";
  const conversation = "71294251-bef8-4a79-93d6-abca14ddbc8d";
  const prefix = `rge_whatsapp_ai_reply:${user}:`;
  const link = "https://qa.example.com/share/listings/sheet-e92oqhfxyr1qog04baznoqh0w8m33iag98ywu7vgikg";
  for (const [id, status, externalId, error] of [
    ["blocked", "failed", null, "rge_qa_recipient_blocked"],
    ["uncertain", "failed", null, "network timeout"],
    ["accepted", "failed", "provider-id", "rge_qa_recipient_blocked"],
  ]) {
    await db.query("INSERT INTO messages (id,user_id,contact_id,conversation_id,direction,content) VALUES ($1,$2,$3,$4,'inbound',$5)", [id,user,contact,conversation,link]);
    await db.query("INSERT INTO messages (id,user_id,contact_id,conversation_id,direction,status,external_message_id,error_message,generation_meta) VALUES ($1,$2,$3,$4,'outbound',$5,$6,$7,$8)", [
      id + "-out",user,contact,conversation,status,externalId,error,{ source: "rge_whatsapp_ai_reply", inboundMessageId: id },
    ]);
    await db.query("INSERT INTO inbox_send_attempts VALUES ($1,$2,$3,$4,NULL,'unknown',$5,NULL)", [prefix + id,user,contact,conversation,{ errorCode: "delivery_unknown" }]);
  }
  await db.query("INSERT INTO messages (id,user_id,contact_id,conversation_id,direction,created_at,content) VALUES ('fresh',$1,$2,$3,'inbound','2026-12-06 04:36:30',$4)", [user,contact,conversation,link]);
  await db.query("INSERT INTO automation_timer_jobs VALUES ('fresh-job',$1,'rge_whatsapp_ai_reply','{\"messageId\":\"fresh\"}','skipped','delivery_unknown')", [user]);
  const result = await recoverQaBlockedShowing(db);
  assert.deepEqual(result.jobs, [{ inbound_id: "fresh", job_id: "fresh-job", status: "skipped", outcome: "delivery_unknown", attempt_state: null, attempt_error: null, outbound_rows: 0 }]);
  assert.equal(result.definitively_blocked_attempts_reclassified, 1);
  assert.equal((await recoverQaBlockedShowing(db)).definitively_blocked_attempts_reclassified, 0);
  assert.deepEqual((await db.query("SELECT state FROM inbox_send_attempts ORDER BY id")).rows.map(row => row.state), ["unknown", "failed", "unknown"]);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM messages")).rows[0].count, 7);
});
