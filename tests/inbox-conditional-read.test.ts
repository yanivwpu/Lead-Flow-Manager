import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { inboxReadHeaders, rememberInboxValidator } from "../client/src/lib/inboxConditionalRead";

test("conditional Inbox reads suppress unchanged bodies without caching unauthorized or changed data", async () => {
  const app = express();
  let unread = 0;
  app.get("/fixture", rateLimit({ windowMs: 60_000, limit: 10 }), (req, res) => {
    if (req.get("X-Fixture-Auth") !== "1") return res.sendStatus(401);
    res.setHeader("Cache-Control", "no-store");
    return res.json([{ id: "row", unread }]);
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const url = `http://127.0.0.1:${address.port}/fixture`;
    const first = await fetch(url, { headers: { "X-Fixture-Auth": "1" } });
    const snapshot = await first.json();
    rememberInboxValidator(snapshot, first.headers.get("ETag"));
    const headers = inboxReadHeaders(snapshot, false);
    assert.ok(headers.has("If-None-Match"));
    assert.equal((await fetch(url, { headers, cache: "no-store" })).status, 401);
    headers.set("X-Fixture-Auth", "1");
    const unchanged = await fetch(url, { headers, cache: "no-store" });
    assert.equal(unchanged.status, 304);
    assert.equal(await unchanged.text(), "");
    unread++;
    const changed = await fetch(url, { headers, cache: "no-store" });
    assert.deepEqual(await changed.json(), [{ id: "row", unread: 1 }]);
    assert.equal(inboxReadHeaders([...snapshot], false).has("If-None-Match"), false);
  } finally {
    server.close();
  }
});
