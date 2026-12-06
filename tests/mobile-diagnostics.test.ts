import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { once } from "node:events";
import {
  markInboxAuthorized, sendTimedInboxJson, startInboxPoolWait, startInboxRequestTiming,
  timeInboxEnrichment, timeInboxSql,
} from "../server/inboxRequestTiming";

test("Inbox timing is bounded and only emitted for opted-in authorized responses", async () => {
  const saved = process.env.MOBILE_DIAGNOSTICS_ENABLED;
  process.env.MOBILE_DIAGNOSTICS_ENABLED = "1";
  const app = express();
  app.set("json replacer", (key: string, value: unknown) => key === "privateFixture" ? undefined : value);
  app.get("/api/inbox", rateLimit({ windowMs: 60_000, limit: 5, standardHeaders: "draft-7", legacyHeaders: false }), (req, _res, next) => {
    const fixtureAuth = req.get("X-Fixture-Auth");
    if (fixtureAuth) Object.assign(req, {
      user: { id: "fixture", email: fixtureAuth === "owner" ? "yanivharamaty@gmail.com" : "customer@example.test",
        emailVerifiedAt: new Date() },
      isAuthenticated: () => true,
    });
    next();
  }, startInboxRequestTiming, async (req, res) => {
    if (!req.get("X-Fixture-Auth")) return res.sendStatus(403);
    markInboxAuthorized();
    await timeInboxEnrichment(() => timeInboxSql(Promise.resolve().then(() => startInboxPoolWait()?.())));
    return sendTimedInboxJson(res, { ok: true, privateFixture: "removed" });
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api/inbox?q=privateFixture`;
  try {
    const ordinary = await fetch(url, { headers: { "X-Fixture-Auth": "owner" } });
    assert.equal(ordinary.headers.get("Server-Timing"), null);
    const denied = await fetch(url, { headers: { "X-CRM-Diagnostics": "1" } });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get("Server-Timing"), null);
    const customer = await fetch(url, { headers: { "X-CRM-Diagnostics": "1", "X-Fixture-Auth": "customer" } });
    assert.equal(customer.status, 200);
    assert.equal(customer.headers.get("Server-Timing"), null);
    const optedIn = await fetch(url, { headers: { "X-CRM-Diagnostics": "1", "X-Fixture-Auth": "owner" } });
    assert.deepEqual(await optedIn.json(), { ok: true });
    assert.match(optedIn.headers.get("Server-Timing") ?? "",
      /^crm_auth;dur=\d+, crm_pool;dur=\d+, crm_sql;dur=\d+, crm_enrich;dur=\d+, crm_json;dur=\d+$/);
    process.env.MOBILE_DIAGNOSTICS_ENABLED = "0";
    const disabled = await fetch(url, { headers: { "X-CRM-Diagnostics": "1", "X-Fixture-Auth": "owner" } });
    assert.equal(disabled.headers.get("Server-Timing"), null);
    process.env.MOBILE_DIAGNOSTICS_ENABLED = "1";
    const blocked = await fetch(url, { headers: { "X-CRM-Diagnostics": "1", "X-Fixture-Auth": "owner" } });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("Retry-After")) > 0);
    assert.equal(blocked.headers.get("Server-Timing"), null);
  } finally {
    if (saved === undefined) delete process.env.MOBILE_DIAGNOSTICS_ENABLED;
    else process.env.MOBILE_DIAGNOSTICS_ENABLED = saved;
    server.close();
  }
});
