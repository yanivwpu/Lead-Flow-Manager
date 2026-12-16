import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, scryptSync } from "node:crypto";
import {
  sealConfig,
  reveal,
  encryptCredential,
  decryptCredential,
} from "../server/channelSecrets";
process.env.CHANNEL_V2_WRITES_ENABLED = "true";
process.env.META_ENCRYPTION_KEY = "fixture-".repeat(6);
for (const channel of ["telegram", "instagram", "facebook", "sms"]) {
  test(
    channel + " reads legacy rows, seals credentials on write and binds owner",
    () => {
      const config = {
        botToken: "private-synthetic",
        accessToken: "private-synthetic",
        pageId: "123",
      };
      const row = { userId: "a", channel, config };
      assert.deepEqual(reveal(row), row);
      const stored = sealConfig("a", channel, config);
      assert.ok(!JSON.stringify(stored).includes("private-synthetic"));
      assert.deepEqual(reveal({ ...row, config: stored }), row);
      assert.throws(() => reveal({ ...row, userId: "b", config: stored }));
      assert.deepEqual(sealConfig("a", channel, stored), stored);
    },
  );
}
test("reader-first and rollback refuse new secrets but read mixed rows", () => {
  const row = {userId:"a", channel:"telegram", config:{botToken:"fixture"}};
  const stored = sealConfig(row.userId,row.channel,row.config);
  const integration = encryptCredential("fixture");
  delete process.env.CHANNEL_V2_WRITES_ENABLED;
  try {
    assert.deepEqual(reveal(row),row);
    assert.deepEqual(reveal({...row,config:stored}),row);
    assert.equal(decryptCredential(integration),"fixture");
    assert.throws(()=>sealConfig(row.userId,row.channel,row.config),/paused/);
    assert.throws(()=>encryptCredential("fixture"),/paused/);
    assert.throws(()=>decryptCredential("channel-v3:invalid"),/Unknown/);
    assert.throws(()=>decryptCredential(integration+"!"),/Invalid/);
    assert.deepEqual(sealConfig("a","telegram",stored),stored);
  } finally {
    process.env.CHANNEL_V2_WRITES_ENABLED = "true";
  }
});
test("Twilio legacy read, key failure and session fallback prevention", () => {
  process.env.SESSION_SECRET = "legacy-fixture";
  const iv = Buffer.alloc(16),
    cipher = createCipheriv(
      "aes-256-gcm",
      scryptSync(process.env.SESSION_SECRET, "salt", 32),
      iv,
    );
  const ciphertext = Buffer.concat([cipher.update("old"), cipher.final()]);
  const old = [iv, cipher.getAuthTag(), ciphertext]
    .map((b) => b.toString("hex"))
    .join(":");
  assert.equal(decryptCredential(old), "old");
  const next = encryptCredential("new");
  assert.equal(decryptCredential(next), "new");
  delete process.env.META_ENCRYPTION_KEY;
  delete process.env.TWILIO_ENCRYPTION_KEY;
  assert.throws(() => encryptCredential("no fallback"));
  assert.throws(() => decryptCredential(next));
});
