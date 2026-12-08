import { createHmac } from "node:crypto";

export function logWhatsAppRevocation(
  event: "revoke_received" | "original_matched" | "original_not_found" |
    "revocation_applied" | "duplicate_event" | "media_access_blocked" | "storage_cleanup_deferred",
  userId: string,
  originalMessageId: string,
): void {
  const key = process.env.WHATSAPP_REVOCATION_LOG_KEY || process.env.SESSION_SECRET || process.env.META_APP_SECRET;
  const fingerprint = key && originalMessageId
    ? createHmac("sha256", key)
      .update(JSON.stringify(["whatsapp-revocation", userId, originalMessageId]))
      .digest("hex").slice(0, 32)
    : undefined;
  console.info(JSON.stringify({ tag: "[WhatsAppRevocation]", event, fingerprint }));
}
