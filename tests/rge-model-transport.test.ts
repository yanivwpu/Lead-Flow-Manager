import assert from "node:assert/strict";
import test from "node:test";
import { callRgeModel, replayWithoutProviderAlerts, setRgeProviderObserver } from "../server/rgeModelValidation";

test("provider cooldown honors Retry-After and stops rapid calls after exhausted credits", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  let calls = 0;
  const throttled = await callRgeModel(async () => {
    calls++;
    throw { status: 429, headers: new Headers({ "Retry-After": "90" }) };
  });
  assert.deepEqual(throttled, {
    output: null, provider: { reason: "provider_rate_limited", retryAfterMs: 90_000 },
  });
  now += 60_000;
  assert.deepEqual(await callRgeModel(async () => { calls++; }), {
    output: null, provider: { reason: "provider_rate_limited", retryAfterMs: 30_000 },
  });
  assert.equal(calls, 1);
  now += 30_000;
  assert.deepEqual(await callRgeModel(async () => { calls++; return "healthy"; }), { output: "healthy" });

  const exhausted = await callRgeModel(async () => {
    calls++;
    throw { status: 429, code: "credit_balance_exhausted" };
  });
  assert.equal(exhausted.provider?.reason, "provider_credits_exhausted");
  assert.equal((await callRgeModel(async () => { calls++; })).provider?.reason, "provider_credits_exhausted");
  assert.equal(calls, 3);
});

test("read-only replay does not record live provider observations or inherit a live cooldown", async t => {
  const now = Date.now() + 600_000;
  t.mock.method(Date, "now", () => now);
  const record = t.mock.fn();
  setRgeProviderObserver(record);
  t.after(() => setRgeProviderObserver(undefined));
  await callRgeModel(async () => { throw { status: 429, code: "credit_balance_exhausted" }; });
  assert.deepEqual(await replayWithoutProviderAlerts(() => callRgeModel(async () => "ready")), { output: "ready" });
  assert.equal(record.mock.callCount(), 1);
});
