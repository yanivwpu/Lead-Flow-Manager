import { readiness } from "../shared/communicationReadiness";
import test from "node:test";
import assert from "node:assert/strict";
test("configuration, provider evidence and lifecycle remain distinct", () => {
  const enabled = { isEnabled: true, isConnected: true, healthy: true };
  assert.equal(readiness(enabled), "connected");
  assert.equal(readiness({ ...enabled, conflict: true }), "account_conflict");
  assert.equal(readiness({ ...enabled, expired: true }), "needs_attention");
  assert.equal(
    readiness({ ...enabled, restricted: true }),
    "provider_restricted",
  );
  assert.equal(
    readiness({ ...enabled, healthy: null }),
    "temporarily_unavailable",
  );
  assert.equal(
    readiness({ ...enabled, checks: { subscriptionOk: false } }),
    "setup_incomplete",
  );
  assert.equal(
    readiness({ ...enabled, isConnected: false, pending: true }),
    "authorization_pending",
  );
  assert.equal(readiness({ ...enabled, isConnected: false }), "disconnected");
});
