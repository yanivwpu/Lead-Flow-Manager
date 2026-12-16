import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assertBotOwnership,
  botRequest,
  leadInput,
} from "../server/providerLifecycle";
import { readFileSync } from "node:fs";
test("bot owner and callback must agree", () => {
  const row = { userId: "a", config: { botId: 42 } };
  assertBotOwnership("42", "a", [row], "own", "own");
  assertBotOwnership("43", "b", [row], "", "new");
  assert.throws(() => assertBotOwnership("42", "b", [row], "", "new"));
  assert.throws(() => assertBotOwnership("43", "a", [row], "", "new"));
  assert.throws(() => assertBotOwnership("42", "a", [row], "external", "own"));
});
test("bot API preserves updates and does not surface provider secrets", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init: RequestInit) => {
      assert.equal(JSON.parse(String(init.body)).drop_pending_updates, false);
      return Response.json({ description: "sensitive" }, { status: 401 });
    },
  );
  await assert.rejects(
    botRequest("42:synthetic", "setWebhook", { drop_pending_updates: false }),
    /^Error: invalid_bot$/,
  );
});
test("lead key is retry stable and contact validation rejects empty submissions", () => {
  assert.equal(leadInput({}), null);
  assert.equal(leadInput({ email: "not an email" }), null);
  const lead = { lead_id: "id", email: "Test@example.invalid" };
  assert.equal(
    leadInput(lead)?.key,
    leadInput({ ...lead, name: "other" })?.key,
  );
  assert.notEqual(
    leadInput(lead)?.key,
    leadInput({ ...lead, lead_id: "next" })?.key,
  );
  assert.equal(leadInput(lead)?.email, "test@example.invalid");
});
test("test lead cannot activate a channel or set WhatsApp as primary", () => {
  const handler = readFileSync("server/routes.ts", "utf8")
    .split('app.post("/api/integrations/tiktok/test-lead"')[1]
    .split("res.status(201)")[0];
  assert.match(handler, /tiktok_test/);
  assert.doesNotMatch(handler, /upsertChannelSetting|whatsapp/);
});
