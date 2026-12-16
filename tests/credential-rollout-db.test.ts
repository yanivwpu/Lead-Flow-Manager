import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { prepareDbTestEnvironment } from "./helpers/dbTestGuard";

test("reader rollback preserves mixed legacy and v2 credentials without rewriting either", {
  skip: !process.env.TEST_DATABASE_URL,
}, async (t) => {
  prepareDbTestEnvironment("credential reader rollback");
  const original = process.env;
  process.env = { ...original, META_ENCRYPTION_KEY: "synthetic-only-credential-rehearsal-00000" };
  delete process.env.CHANNEL_V2_WRITES_ENABLED;
  t.after(() => { process.env = original; });
  const { db } = await import("../drizzle/db");
  const { users, channelSettings } = await import("../shared/schema");
  const { storage } = await import("../server/storage");
  const [owner] = await db.insert(users).values({
    name: "Rollback fixture", email: randomUUID() + "@example.test", password: "unused",
  }).returning({ id: users.id });
  t.after(async () => {
    await db.delete(channelSettings).where(eq(channelSettings.userId, owner.id));
    await db.delete(users).where(eq(users.id, owner.id));
  });
  const legacy = { botToken: "fixture-legacy" };
  const current = { accessToken: "fixture-current" };
  await db.insert(channelSettings).values({ userId: owner.id, channel: "telegram", config: legacy });
  const snapshot = () => db.select().from(channelSettings)
    .where(eq(channelSettings.userId, owner.id)).orderBy(channelSettings.id);
  assert.deepEqual((await storage.getChannelSetting(owner.id, "telegram"))?.config, legacy);
  process.env.CHANNEL_V2_WRITES_ENABLED = "true";
  await storage.upsertChannelSetting(owner.id, "instagram", { config: current });
  delete process.env.CHANNEL_V2_WRITES_ENABLED;
  const before = await snapshot();
  assert.equal(before.length, 2);
  assert.match(JSON.stringify(before), /channel-v2:/);
  assert.ok(!JSON.stringify(before).includes(current.accessToken));
  const rows = await storage.getChannelSettings(owner.id);
  assert.deepEqual(rows.find(row => row.channel === "telegram")?.config, legacy);
  assert.deepEqual(rows.find(row => row.channel === "instagram")?.config, current);
  await assert.rejects(storage.upsertChannelSetting(owner.id, "instagram", {
    config: { accessToken: "replacement" },
  }), /updates paused/);
  process.env.META_ENCRYPTION_KEY = "wrong-synthetic-only-credential-key-0000";
  await assert.rejects(storage.getChannelSetting(owner.id, "instagram"));
  assert.deepEqual(await snapshot(), before);
});
