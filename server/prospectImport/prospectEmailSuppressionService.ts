/**
 * Persist suppression flags onto a contact (durable customFields).
 */
import type { Contact, EmailMailbox } from "@shared/schema";
import type { NormalizedEmailMessage } from "@shared/emailChannel";
import { sql } from "drizzle-orm";
import { db } from "../../drizzle/db";
import {
  buildProspectEmailSuppressionCustomFields,
  type ProspectEmailSuppressionReason,
} from "@shared/prospectEmailSuppression";
import { storage } from "../storage";
import { prospectBulkOutreachLog } from "@shared/prospectBulkOutreach";

export async function applyProspectEmailSuppression(params: {
  contactId: string;
  workspaceUserId?: string;
  scope?: "email" | "all";
  reason: ProspectEmailSuppressionReason;
  detail?: string;
  bouncedEmail?: string | null;
  source?: string;
}): Promise<{ updated: boolean; contact?: Contact }> {
  const contact = await storage.getContact(params.contactId);

  // Persist the identity ledger before idempotent per-contact shortcuts.
  const ledgerEmail = ["bounce", "invalid_recipient"].includes(params.reason) ? params.bouncedEmail || contact?.email : contact?.email;
  const workspace = contact?.userId || params.workspaceUserId;
  if (ledgerEmail && workspace) {
    const { suppressMarketingIdentity } = await import("../marketingCompliance/store");
    await suppressMarketingIdentity({ workspace, email: ledgerEmail,
      reason: params.reason, source: params.source || "inbound", scope: params.scope || (["bounce", "invalid_recipient"].includes(params.reason) ? "email" : "all") });
  }
  if (!contact) return { updated: false };
  const fresh = await storage.getContact(contact.id);
  if (params.reason === "unsubscribe" && params.scope === "email") return { updated: true, contact: fresh || contact };
  const cf = (fresh?.customFields || contact.customFields || {}) as Record<string, unknown>;
  // Idempotent: already suppressed for same reason type.
  if (
    (params.reason === "bounce" || params.reason === "invalid_recipient") &&
    (cf.emailBounced === true || cf.bounced === true)
  ) {
    return { updated: false, contact };
  }
  if (params.reason === "unsubscribe" && (cf.unsubscribed === true || cf.optOut === true)) {
    return { updated: false, contact };
  }

  const nextFields = buildProspectEmailSuppressionCustomFields(cf, {
    reason: params.reason,
    detail: params.detail,
    bouncedEmail: params.bouncedEmail,
  });

  const updated = await storage.updateContact(contact.id, {
    customFields: nextFields,
  } as any);

  console.info(
    JSON.stringify(
      prospectBulkOutreachLog("eligibility_rejected", {
        contactId: params.contactId,
        reason: params.reason,
        status: "suppressed",
        // safe fields only
        source: params.source || "unknown",
      }),
    ),
  );

  return { updated: true, contact: updated };
}

export async function suppressContactByEmailInWorkspace(params: {
  workspaceUserId: string;
  email: string;
  reason: ProspectEmailSuppressionReason;
  detail?: string;
  source?: string;
  bouncedQueueItemId?: string;
}): Promise<{ updated: number }> {
  const { suppressMarketingIdentity } = await import("../marketingCompliance/store");
  await suppressMarketingIdentity({workspace:params.workspaceUserId,email:params.email,reason:params.reason,source:params.source || "inbound",bouncedQueueItemId:params.bouncedQueueItemId,scope:["bounce","invalid_recipient"].includes(params.reason) ? "email" : "all"});
  const { findContactsByEmail } = await import("../emailChannel/contactMatch");
  const contacts = await findContactsByEmail(params.workspaceUserId, params.email);
  let updated = 0;
  for (const c of contacts) {
    const res = await applyProspectEmailSuppression({
      contactId: c.id,
      workspaceUserId: params.workspaceUserId,
      reason: params.reason,
      detail: params.detail,
      bouncedEmail: params.email,
      source: params.source,
    });
    if (res.updated) updated += 1;
  }
  return { updated };
}

/** Match provider evidence to a prior accepted email without rewriting send history. */
export async function suppressCorrelatedGmailBounce(mailbox: EmailMailbox, message: NormalizedEmailMessage) {
  const failure = message.permanentDeliveryFailure;
  if (!failure) return;

  const earliestSend = new Date(message.sentAt.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const latestSend = message.sentAt.toISOString();
  const match = await db.execute(sql`
    SELECT q.id,
           COALESCE(d.rfc_message_id = ${failure.originalMessageId}, false)
             OR COALESCE(d.provider_thread_id = ${message.providerThreadId}, false) AS exact
    FROM prospect_outreach_queue_items q
    LEFT JOIN email_message_details d ON d.message_id = q.message_id
    WHERE q.workspace_user_id = ${mailbox.workspaceUserId}
      AND q.sender_mailbox_id = ${mailbox.id}
      AND q.selected_channel = 'email'
      AND q.recipient_identity_normalized = ${failure.recipient}
      AND q.queue_status = 'sent' AND q.attempts > 0
      AND (${failure.originalMessageId}::text IS NULL OR d.rfc_message_id IS NULL
        OR d.rfc_message_id = ${failure.originalMessageId})
      AND q.sent_at BETWEEN ${earliestSend}::timestamp AND ${latestSend}::timestamp
    ORDER BY exact DESC
    LIMIT 2
  `);
  const [first, second] = match.rows;
  if (!first || typeof first.id !== "string" || (second && (!first.exact || second.exact))) {
    console.info("[GmailBounce] No unique Prospect AI send matched permanent delivery failure");
    return;
  }
  await suppressContactByEmailInWorkspace({
    workspaceUserId: mailbox.workspaceUserId,
    email: failure.recipient,
    reason: "bounce",
    detail: "gmail_permanent_delivery_failure",
    bouncedQueueItemId: first.id,
    source: "persist_inbound_dsn",
  });
  console.info("[GmailBounce] Correlated permanent delivery failure and persisted suppression", {
    queueItemId: first.id,
  });
}
