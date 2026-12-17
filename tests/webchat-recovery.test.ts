import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { validateTransfer } from "../client/src/lib/webchatRecovery";

const widgetId = "wgt_" + "a".repeat(48);
const visitorId = randomUUID();
const id = "opt_" + randomUUID();
const parentUrl = "https://merchant.example.org/fresh";
const entry = {
  widgetId, visitorId, id, text: "Draft", attempts: 0, nextAttemptAt: 0,
  createdAt: new Date().toISOString(),
  body: { visitorId, clientMessageId: id, message: "Draft", parentUrl },
};

test("recovery resumes only the original visitor and public widget", () => {
  assert.deepEqual(validateTransfer(entry, widgetId), { widgetId, visitorId, parentUrl });
  assert.throws(() => validateTransfer(entry, "wgt_" + "b".repeat(48)));
  for (const patch of [{ visitorId: randomUUID() }, { message: "other" },
    { clientMessageId: "opt_" + randomUUID() }, { parentUrl: [parentUrl] },
    { parentUrl: "javascript:void(0)" }, { parentUrl: "https://user:pass@example.org" }]) {
    assert.throws(() => validateTransfer({ ...entry, body: { ...entry.body, ...patch } }, widgetId));
  }
});

test("recovery rejects retries, predictable IDs and ambiguous sends", () => {
  for (const patch of [{ attempts: 1 }, { nextAttemptAt: 42 }, { id: "opt_123" }]) {
    assert.throws(() => validateTransfer({ ...entry, ...patch }, widgetId));
  }
  const weak = "visitor_123_abc";
  assert.throws(() => validateTransfer({ ...entry, visitorId: weak,
    body: { ...entry.body, visitorId: weak } }, widgetId));
});
