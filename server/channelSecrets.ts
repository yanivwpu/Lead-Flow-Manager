import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
  scryptSync,
} from "node:crypto";
const prefix = "channel-v2:";

// First release and rollback use the same reader. Never downgrade a protected
// value to plaintext or silently select a different key to enable writes.
export function channelWritesEnabled() {
  return process.env.CHANNEL_V2_WRITES_ENABLED === "true";
}
function key(domain: string) {
  const dedicated =
    domain === "telegram"
      ? process.env.TELEGRAM_ENCRYPTION_KEY
      : domain === "twilio"
        ? process.env.TWILIO_ENCRYPTION_KEY
        : undefined;
  const master = dedicated || process.env.META_ENCRYPTION_KEY;
  if (!master || Buffer.byteLength(master) < 32)
    throw Error("Channel encryption key unavailable");
  return Buffer.from(
    hkdfSync("sha256", master, "whachatcrm-channel-v2", domain, 32),
  );
}
function seal(value: string, domain: string, aad: string) {
  if (!channelWritesEnabled()) throw Error("Credential updates paused during reader rollout");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(domain), iv);
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return (
    prefix + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")
  );
}
function open(value: string, domain: string, aad: string) {
  const encoded = value.slice(prefix.length);
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length < 29 || bytes.toString("base64") !== encoded) {
    throw Error("Invalid channel credential envelope");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key(domain),
    bytes.subarray(0, 12),
  );
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([
    decipher.update(bytes.subarray(28)),
    decipher.final(),
  ]).toString("utf8");
}
const protectedFields = [
  "accessToken",
  "access_token",
  "pageAccessToken",
  "page_access_token",
  "refreshToken",
  "appSecret",
  "botToken",
  "webhookVerifyToken",
  "verifyToken",
  "authToken",
];
function transform(
  owner: string,
  channel: string,
  config: unknown,
  write: boolean,
) {
  if (
    !config ||
    typeof config !== "object" ||
    !["facebook", "instagram", "telegram", "sms"].includes(channel)
  )
    return config;
  const result = { ...config } as Record<string, unknown>;
  for (const field of protectedFields) {
    const value = result[field];
    if (typeof value !== "string" || !value) continue;
    if (/^channel-v\d+:/.test(value) && !value.startsWith(prefix)) throw Error("Unknown channel credential version");
    const aad = JSON.stringify([owner, channel, field]);
    if (value.startsWith(prefix)) {
      const decoded = open(value, channel, aad);
      if (!write) result[field] = decoded;
    } else if (write) result[field] = seal(value, channel, aad);
  }
  return result;
}
export const sealConfig = (owner: string, channel: string, config: unknown) =>
  transform(owner, channel, config, true);
export function reveal<
  T extends { userId: string; channel: string; config: unknown },
>(row: T): T {
  return {
    ...row,
    config: transform(row.userId, row.channel, row.config, false),
  };
}

// Maintain the interface also used by the legacy integrations store.
export function encryptCredential(value: string) {
  return seal(value, "twilio", "integration");
}
export function isEncrypted(value: string) {
  return (
    /^channel-v\d+:/.test(value) ||
    /^[a-f0-9]{32}:[a-f0-9]{32}:[a-f0-9]+$/i.test(value)
  );
}
export function decryptCredential(value: string) {
  if (value.startsWith(prefix)) return open(value, "twilio", "integration");
  if (/^channel-v\d+:/.test(value)) throw Error("Unknown integration credential version");
  if (!isEncrypted(value)) return value;
  const [iv, tag, body] = value.split(":").map((s) => Buffer.from(s, "hex"));
  for (const secret of new Set([
    process.env.TWILIO_ENCRYPTION_KEY,
    process.env.SESSION_SECRET,
    process.env.CHANNEL_LEGACY_READ_KEY,
  ])) {
    if (!secret) continue;
    try {
      const cipher = createDecipheriv(
        "aes-256-gcm",
        scryptSync(secret, "salt", 32),
        iv,
      );
      cipher.setAuthTag(tag);
      return Buffer.concat([cipher.update(body), cipher.final()]).toString(
        "utf8",
      );
    } catch {
      continue;
    }
  }
  throw Error("Stored integration credential could not be authenticated");
}
