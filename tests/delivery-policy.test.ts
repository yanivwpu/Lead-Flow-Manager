import test from "node:test";
import assert from "node:assert/strict";
import twilio from "twilio";
import {
  validTwilioForm,
  receipt,
  channelPreference,
} from "../server/deliveryPolicy";
import { readFileSync } from "node:fs";

for (const path of [
  "/api/webhook/inbox/twilio",
  "/api/webhook/twilio/incoming",
  "/api/webhook/twilio/status",
]) {
  test("Twilio authenticates the exact URL and form " + path, () => {
    const origin = "https://example.invalid",
      body = { MessageSid: "fixture", From: "sender" };
    const signature = twilio.getExpectedTwilioSignature(
      "fixture",
      origin + path,
      body,
    );
    assert.ok(validTwilioForm(origin, path, body, signature, "fixture"));
    assert.ok(
      !validTwilioForm(
        origin,
        path,
        { ...body, From: "changed" },
        signature,
        "fixture",
      ),
    );
    assert.ok(!validTwilioForm(origin, path, body, signature, "other"));
    assert.ok(!validTwilioForm(origin, path, body, "", "fixture"));
  });
}
test("replayed or late delivery reports cannot regress terminal state", () => {
  let state = "sent";
  for (const s of [
    "queued",
    "delivered",
    "undelivered",
    "sent",
    "delivered",
    "read",
    "failed",
  ]) {
    const event = receipt(s);
    if (event?.from.includes(state)) state = event.status;
  }
  assert.equal(state, "read");
  assert.equal(receipt("undelivered")?.status, "failed");
});
test("generic settings cannot claim a channel, move workspace, or supply credentials", () => {
  for (const p of [
    { config: {} },
    { isConnected: true },
    { isEnabled: true, userId: "other" },
    { fallbackEnabled: true },
  ])
    assert.equal(channelPreference("facebook", p), null);
  assert.deepEqual(channelPreference("telegram", { isEnabled: false }), {
    isEnabled: false,
  });
});
test("dispatch cannot fabricate provider receipts or retry a different medium", () => {
  const source = readFileSync("server/channelService.ts", "utf8");
  assert.doesNotMatch(
    source,
    /externalMessageId: .sim_|dispatchMessage\(userId, fallbackChannel/,
  );
});
