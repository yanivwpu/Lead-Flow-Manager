import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, scryptSync } from "node:crypto";
import {
  sealConfig,
  reveal,
  encryptCredential,
  decryptCredential,
} from "../server/channelSecrets";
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
