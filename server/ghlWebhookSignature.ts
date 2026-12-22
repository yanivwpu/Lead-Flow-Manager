/** Verify only X-GHL-Signature over the unmodified request bytes.
 * https://github.com/GoHighLevel/highlevel-api-sdk/blob/2b1b8e2bdf50617a330a7bfb66f9e9b49e1c01c3/lib/webhook/webhook-manager.ts
 */
import crypto from "node:crypto";

export type GhlWebhookSignatureKeys = { ed25519PublicKeyPem: string };

export type GhlWebhookSignatureResult =
  | { ok: true; method: "ed25519" }
  | { ok: false; reason: "missing_raw_body" | "missing_signature" | "invalid_signature" };

export function ghlWebhookSignatureKeysFromEnv(
  env: Record<string, string | undefined> = process.env,
): GhlWebhookSignatureKeys {
  return {
    ed25519PublicKeyPem: (env.GHL_WEBHOOK_ED25519_PUBLIC_KEY ?? "").replace(/\\n/g, "\n").trim(),
  };
}

function parseKey({ ed25519PublicKeyPem }: GhlWebhookSignatureKeys) {
  if (!/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END PUBLIC KEY-----$/.test(ed25519PublicKeyPem.trim())) {
    return null;
  }
  try {
    const key = crypto.createPublicKey(ed25519PublicKeyPem);
    if (key.asymmetricKeyType !== "ed25519") return null;
    // Never accept the pre-rotation key through a stale environment override.
    if (key.export({ type: "spki", format: "der" }).toString("base64") ===
        "MCowBQYDK2VwAyEAi2HR1srL4o18O8BRa7gVJY7G7bupbN3H9AwJrHCDiOg=") return null;
    return key;
  } catch {
    return null;
  }
}

export function ghlWebhookSignatureReadiness(keys = ghlWebhookSignatureKeysFromEnv()) {
  return { ed25519PublicKeyConfigured: Boolean(parseKey(keys)), rsaPublicKeyConfigured: false };
}

export function verifyGhlWebhookSignature(input: {
  rawBody: Buffer | undefined;
  headers: Record<string, unknown>;
  keys?: GhlWebhookSignatureKeys;
}): GhlWebhookSignatureResult {
  const { rawBody } = input;
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
    return { ok: false, reason: "missing_raw_body" };
  }
  const headers = Object.entries(input.headers).filter(([name]) => name.toLowerCase() === "x-ghl-signature");
  if (!headers.length) return { ok: false, reason: "missing_signature" };
  const invalid = { ok: false, reason: "invalid_signature" } as const;
  const value = headers[0][1];
  if (headers.length !== 1 || typeof value !== "string") return invalid;
  const encoded = value.trim();
  if (!/^[A-Za-z0-9+/]{86}==$/.test(encoded)) return invalid;
  const signature = Buffer.from(encoded, "base64");
  if (signature.toString("base64") !== encoded) return invalid;
  const key = parseKey(input.keys ?? ghlWebhookSignatureKeysFromEnv());
  if (!key) return invalid;
  try {
    return crypto.verify(null, rawBody, key, signature) ? { ok: true, method: "ed25519" } : invalid;
  } catch {
    return invalid;
  }
}
