/** Classify provider metadata on the actual message envelope, never quoted text. */
export function automaticEmailNoReplyReason(detail: {
  selectedHeaders?: unknown;
  subject?: string | null;
  fromAddress?: string | null;
  sourceType?: string | null;
}): string | null {
  // First-party lead forms and classified intake notifications represent a real inquiry.
  if (detail.sourceType) return null;
  const values = detail.selectedHeaders && typeof detail.selectedHeaders === "object"
    ? detail.selectedHeaders as Record<string, unknown> : {};
  const header = (name: string) => String(values[name] ?? "").trim().toLowerCase();
  const type = header("content-type");
  if (/^multipart\/report\b.*report-type\s*=\s*"?delivery-status/.test(type)) return "delivery_status";
  const subject = String(detail.subject ?? "").trim();
  const sender = String(detail.fromAddress ?? "").trim();
  // Forwarded mail and notifications with a distinct reply target may carry a real lead.
  if (/^(?:fwd?|rv|enc|העברה)\s*:/i.test(subject)) return null;
  const replyTo = header("reply-to");
  if (replyTo.includes("@") && !replyTo.includes(sender.toLowerCase())) return null;
  const auto = header("auto-submitted").split(";")[0].trim();
  if (auto === "auto-replied" || auto === "auto-generated") return "auto_submitted";
  if (/^(?:mailer-daemon|postmaster)@/i.test(sender) &&
    /^(?:delivery status notification\b|undelivered mail returned to sender\b|mail delivery failed\b|failure notice\b)/i.test(subject)) {
    return "delivery_status";
  }
  if (header("list-id") && /^(?:bulk|list)$/.test(header("precedence"))) return "bulk_notification";
  return null;
}
