import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { db } from "../drizzle/db";
import { nextRgeProviderHealth, readRgeProviderHealth, recordRgeProviderHealth, RGE_PROVIDER_HEALTH_SCHEMA } from "../server/rgeProviderHealth";

test("a short rate limit does not open an incident, but repeated failures do", () => {
  const first = nextRgeProviderHealth({}, { reason: "provider_rate_limited", startedAt: 0, observedAt: 5 });
  assert.equal(first.incident, undefined);
  const second = nextRgeProviderHealth(first, { reason: "provider_unavailable", startedAt: 20_000, observedAt: 21_000 });
  assert.equal(second.incident, undefined);
  const third = nextRgeProviderHealth(second, { reason: "provider_unavailable", startedAt: 46_000, observedAt: 47_000 });
  assert.deepEqual(third.incident, { reason: "provider_unavailable", openedAt: 47_000 });
});

test("admin incident and recovery survive repeated and overlapping observations", async t => {
  const pg = new PGlite();
  await pg.exec(RGE_PROVIDER_HEALTH_SCHEMA);
  t.after(() => pg.close());
  const fixture = drizzle(pg);
  t.mock.method(db, "execute", fixture.execute.bind(fixture));
  t.mock.method(db, "transaction", fixture.transaction.bind(fixture));
  const alert = t.mock.method(console, "warn", () => {});
  const recovered = t.mock.method(console, "info", () => {});
  await recordRgeProviderHealth({ startedAt: 900, observedAt: 1000, reason: "provider_credits_exhausted" });
  await recordRgeProviderHealth({ startedAt: 1050, observedAt: 1100, reason: "provider_credits_exhausted" });
  await recordRgeProviderHealth({ startedAt: 950, observedAt: 1150 });
  assert.deepEqual((await readRgeProviderHealth()).incident, { openedAt: 1000, reason: "provider_credits_exhausted" });
  assert.equal(alert.mock.callCount(), 1);
  assert.equal(recovered.mock.callCount(), 0);
  await recordRgeProviderHealth({ startedAt: 1300, observedAt: 1400 });
  await recordRgeProviderHealth({ startedAt: 1450, observedAt: 1500 });
  const report = await readRgeProviderHealth();
  assert.equal(report.incident, undefined);
  assert.deepEqual(report.recovered, { openedAt: 1000, recoveredAt: 1400, reason: "provider_credits_exhausted" });
  assert.equal(recovered.mock.callCount(), 1);
});
