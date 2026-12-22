import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import {
  ghlWebhookSignatureKeysFromEnv,
  ghlWebhookSignatureReadiness,
  verifyGhlWebhookSignature,
} from "../server/ghlWebhookSignature.ts";

const pair = generateKeyPairSync("ed25519");
const rawBody = Buffer.from('{ "type": "INSTALL" }\n');
const signature = sign(null, rawBody, pair.privateKey).toString("base64");
const pem = pair.publicKey.export({ type: "spki", format: "pem" }).toString();
const keys = ghlWebhookSignatureKeysFromEnv({ GHL_WEBHOOK_ED25519_PUBLIC_KEY: pem.replace(/\n/g, "\\n") });
const headers = { "X-GHL-Signature": signature };

test("accepts a valid signature only over the original bytes", () => {
  assert.deepEqual(verifyGhlWebhookSignature({ rawBody, headers, keys }), { ok: true, method: "ed25519" });
  for (const body of [undefined, Buffer.alloc(0), Buffer.from('{"type":"INSTALL"}')]) {
    assert.equal(verifyGhlWebhookSignature({ rawBody: body, headers, keys }).ok, false);
  }
});

test("rejects malformed, duplicate and wrong-signer signatures", () => {
  const wrong = sign(null, rawBody, generateKeyPairSync("ed25519").privateKey).toString("base64");
  for (const value of ["", "N/A", signature + "!", signature.slice(4), [signature], wrong]) {
    assert.equal(verifyGhlWebhookSignature({ rawBody, headers: { "x-ghl-signature": value }, keys }).ok, false);
  }
  assert.equal(verifyGhlWebhookSignature({ rawBody, headers: { ...headers, "x-ghl-signature": signature }, keys }).ok, false);
});

test("never accepts legacy RSA or a missing, invalid or stale verification key", () => {
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const rsaPem = rsa.publicKey.export({ type: "spki", format: "pem" }).toString();
  const legacy = { "x-wh-signature": sign("sha256", rawBody, rsa.privateKey).toString("base64") };
  for (const h of [{}, legacy, { ...legacy, "x-ghl-signature": "N/A" }]) {
    assert.equal(verifyGhlWebhookSignature({ rawBody, headers: h, keys }).ok, false);
  }
  const previous = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAi2HR1srL4o18O8BRa7gVJY7G7bupbN3H9AwJrHCDiOg=\n-----END PUBLIC KEY-----";
  for (const value of [undefined, "bad", previous, rsaPem]) {
    const config = ghlWebhookSignatureKeysFromEnv({ GHL_WEBHOOK_ED25519_PUBLIC_KEY: value });
    assert.equal(ghlWebhookSignatureReadiness(config).ed25519PublicKeyConfigured, false);
    assert.equal(verifyGhlWebhookSignature({ rawBody, headers, keys: config }).ok, false);
  }
});
