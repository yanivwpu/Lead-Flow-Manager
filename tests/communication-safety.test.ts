import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { telegramReceipt } from "../server/telegramReceipt";
import { telegramInboundExternalId } from "../server/inboundDedup";

test("Telegram requires a provider receipt and scopes duplicate IDs to chats", () => {
  assert.deepEqual(
    telegramReceipt(true, { ok: true, result: { message_id: 31 } }),
    { success: true, externalMessageId: "31" },
  );
  assert.equal(
    telegramReceipt(false, { ok: true, result: { message_id: 31 } }).success,
    false,
  );
  assert.equal(telegramReceipt(true, { ok: true }).success, false);
  const id = telegramInboundExternalId("chat", "12");
  assert.equal(telegramInboundExternalId("chat", id), id);
  assert.notEqual(id, telegramInboundExternalId("other", "12"));
});
test("Meta diagnostics cannot expose raw payloads or simulate a subscription", () => {
  const source = ["server/routes.ts", "server/routes/channels.ts"]
    .map((p) => readFileSync(p, "utf8"))
    .join("\n");
  assert.doesNotMatch(
    source,
    /api\/debug\/meta\/|instagram\/diagnostics|demo_token|rawTruncated|whachat-fb-verify-salt/,
  );
  assert.match(
    source,
    /String\(row.id\) === appId && row.subscribed_fields.includes\("messages"\)/,
  );
});
