import test from "node:test";
import assert from "node:assert/strict";
import { smsEligible, smsStopped, smsInboundReady } from "../shared/smsSender";
const sender = {
  phoneNumber: "+15555550112",
  capabilities: { sms: true },
  smsUrl: "https://example.invalid/webhook",
  smsMethod: "POST",
};
test("capability and incoming route must both match", () => {
  assert.ok(smsInboundReady(sender, sender.smsUrl));
  assert.ok(!smsEligible({ ...sender, capabilities: { sms: false } }));
  assert.ok(!smsInboundReady(sender, "wrong"));
  assert.ok(
    !smsInboundReady(
      { ...sender, smsApplicationSid: "override" },
      sender.smsUrl,
    ),
  );
  assert.ok(!smsInboundReady({ ...sender, smsMethod: "GET" }, sender.smsUrl));
});
test("explicit opt outs block replies without misreading ordinary speech", () => {
  for (const text of ["stop", "STOPALL", "cancel", "Quit", "baja", "הסר"])
    assert.ok(smsStopped(text));
  assert.ok(!smsStopped("stop by tomorrow"));
});
