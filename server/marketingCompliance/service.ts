import { randomUUID } from "node:crypto";
import { getEmailChannelCaps } from "../emailChannel/emailChannelConfig";
import { renderProspectOutreachEmailHtml } from "../prospectImport/prospectOutreachEmailHtml";
import { sql } from "drizzle-orm";
import { db } from "../../drizzle/db";
import { addMarketingFooter, assertStagingMarketingRecipient, issueOptOutToken, marketingPublicOrigin, marketingQueueProbeRecipient, readProductionPilotConfig, MarketingEligibilityError, normalizeMarketingEmail } from "./policy";
import { isEmailMailboxSyncStatusSendable } from "@shared/emailMailboxAvailability";
import type { MarketingEligibility } from "@shared/marketingEligibility";
import {
  MarketingActivationError, requireEligibleWorkspaceRecipient, requireProspectMarketingEntitlement,
  requireWorkspaceMarketing, reserveWorkspaceMarketingDelivery, resolveWorkspaceMarketingDelivery,
} from "./workspaceActivation";
import { productionWorkspaceMarketingConfigured, workspaceMarketingConfigured } from "./platformRelease";
import { isMarketingSuppressed, lockMarketingWorkspace } from "./store";

export async function requireMarketingSender(workspace: string, mailbox: string, executor: Pick<typeof db, "execute"> = db) {
  const result = await executor.execute(sql`SELECT brand,postal_address FROM marketing_sender_profiles WHERE workspace_user_id=${workspace} AND mailbox_id=${mailbox} AND verified_at IS NOT NULL`);
  const profile = result.rows[0] as { brand: string; postal_address: string } | undefined;
  if (!profile) throw new MarketingEligibilityError("verifyAddress", "Marketing blocked: verify this sender's physical mailing address in Settings → Marketing sender setup.");
  return profile;
}
export async function assertMarketingQueueSetup(workspace: string) {
  // Resolve the sender first: production acceptance requires an exact mailbox
  // and workspace match. An unrelated user's queue cannot be started.
  const result = await db.execute(sql`SELECT id,sync_status FROM email_mailboxes WHERE workspace_user_id=${workspace} AND is_primary=true LIMIT 1`);
  const mailbox = result.rows[0]?.id;
  if (!mailbox) throw new MarketingEligibilityError("connectMailbox", "Marketing blocked: connect a sender mailbox first.");
  if (workspaceMarketingConfigured()) {
    await requireProspectMarketingEntitlement(workspace);
    await requireWorkspaceMarketing(db, workspace, String(mailbox));
    return;
  }
  const probe = marketingQueueProbeRecipient();
  assertStagingMarketingRecipient(
    [probe], process.env,
    { workspace, mailbox: String(mailbox), phase: "queue" },
  );
  // A pilot cannot resume unrelated paused/queued messages from earlier
  // campaigns. Each queued identity must exactly match the approved list.
  if (process.env.MARKETING_SENDS_ENABLED === "production-pilot") {
    const pilot = readProductionPilotConfig();
    const approved = sql.join(pilot.recipients.map(({ contactId, email }) =>
      sql`(${contactId}::text,${email}::text)`), sql`,`);
    const pending = await db.execute(sql`SELECT 1 FROM prospect_outreach_queue_items AS item
      WHERE item.workspace_user_id=${workspace}
      AND item.queue_status IN ('queued','paused','sending')
      AND NOT EXISTS (
        SELECT 1 FROM (VALUES ${approved}) AS allowed(contact_id,email)
        WHERE allowed.contact_id=item.contact_id
        AND allowed.email=lower(trim(item.recipient_identity_normalized))
      ) LIMIT 1`);
    if (pending.rows.length) throw new MarketingEligibilityError("reviewQueue", "Pilot start blocked: review and remove all non-pilot queued items first");
  }
  try {
    marketingPublicOrigin();
    issueOptOutToken({ workspace, email: probe });
  } catch {
    throw new MarketingEligibilityError("unsubscribeSetup", "Marketing blocked: configure the unsubscribe service.");
  }
  await requireMarketingSender(workspace, String(mailbox));
  if (!isEmailMailboxSyncStatusSendable(String(result.rows[0].sync_status))) {
    throw new MarketingEligibilityError("reconnectMailbox", "Marketing blocked: reconnect the primary sender mailbox.");
  }
}
/** Read-only queue preflight. Live provider health and recipient checks still run at send time. */
export async function getMarketingEligibility(workspace: string): Promise<MarketingEligibility> {
  try {
    await assertMarketingQueueSetup(workspace);
    if (productionWorkspaceMarketingConfigured()) return { status: "active", mode: "production-workspace" };
    return { status: "active", mode: process.env.MARKETING_SENDS_ENABLED === "production-pilot" ? "pilot" : "test" };
  } catch (error) {
    if (error instanceof MarketingActivationError) {
      if (error.code === "releaseHold") return { status: "disabled", reason: "releaseHold" };
      return { status: "actionRequired", reason: "workspaceActivation" };
    }
    if (!(error instanceof MarketingEligibilityError)) {
      return { status: "actionRequired", reason: "unavailable" };
    }
    const { reason } = error;
    const disabled = reason === "releaseHold" || reason === "workspaceRestricted";
    return { status: disabled ? "disabled" : "actionRequired", reason };
  }
}

type MarketingMessage = {
  workspace: string; mailbox: string; contactId?: string; recipients: string[]; text: string; html?: string | null;
};
type MarketingSender<T> = (message: { text: string; html: string; unsubscribeUrl: string; onDispatch: () => void }) => Promise<T>;
type MarketingTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function checkLegacyMarketingSuppression(tx: MarketingTransaction, workspace: string, email: string) {
  if (await isMarketingSuppressed(workspace, email, tx)) throw new Error("Marketing recipient suppressed");
  const legacy = await tx.execute(sql`SELECT 1 FROM contacts WHERE user_id=${workspace} AND lower(trim(email))=lower(trim(${email})) AND (
    custom_fields @> '{"unsubscribed":true}' OR custom_fields @> '{"optOut":true}' OR custom_fields @> '{"doNotContact":true}' OR custom_fields @> '{"campaignOptOut":true}' OR custom_fields @> '{"marketingOptIn":false}') LIMIT 1`);
  if (legacy.rows.length) throw new Error("Marketing recipient suppressed");
}

async function prepareMarketingMessage(tx: MarketingTransaction, input: MarketingMessage, email: string) {
  const profile = await requireMarketingSender(input.workspace, input.mailbox, tx);
  const token = issueOptOutToken({ workspace: input.workspace, email });
  const unsubscribeUrl = `${marketingPublicOrigin()}/api/marketing/unsubscribe/${token}`;
  const bodies = addMarketingFooter({ ...input, html: input.html || renderProspectOutreachEmailHtml(input.text), brand: profile.brand, address: profile.postal_address, url: unsubscribeUrl });
  // Reserve existing provider-facing mailbox limits as well as workspace usage.
  const now = new Date().toISOString();
  const day = now.slice(0, 10); const hour = now.slice(0, 13);
  const quota = await tx.execute(sql`SELECT messages_sent_today,messages_sent_hour,send_count_day_key,send_count_hour_key FROM email_mailboxes WHERE id=${input.mailbox} AND workspace_user_id=${input.workspace} FOR UPDATE`);
  const mailbox = quota.rows[0];
  if (!mailbox) throw new Error("Marketing sender mailbox unavailable");
  const dayCount = mailbox.send_count_day_key === day ? Number(mailbox.messages_sent_today || 0) : 0;
  const hourCount = mailbox.send_count_hour_key === hour ? Number(mailbox.messages_sent_hour || 0) : 0;
  const caps = getEmailChannelCaps();
  if (hourCount >= caps.hourlySoftCap) throw new Error("Hourly email send limit reached");
  if (dayCount >= caps.dailySoftCap) throw new Error("Daily email send limit reached");
  await tx.execute(sql`UPDATE email_mailboxes SET messages_sent_today=${dayCount + 1},messages_sent_hour=${hourCount + 1},send_count_day_key=${day},send_count_hour_key=${hour} WHERE id=${input.mailbox} AND workspace_user_id=${input.workspace}`);
  return { ...bodies, unsubscribeUrl };
}

function providerRejected(outcome: unknown) {
  return outcome !== null && typeof outcome === "object" && "success" in outcome && outcome.success === false;
}

async function withWorkspaceMarketingEmail<T>(input: MarketingMessage, send: MarketingSender<T>): Promise<T> {
  const { workspace, mailbox, contactId, recipients } = input;
  if (!contactId || recipients.length !== 1) throw new Error("Marketing requires one verified contact recipient.");
  const email = normalizeMarketingEmail(recipients[0]);
  const id = randomUUID();
  await requireProspectMarketingEntitlement(workspace);

  // Commit the reservation before any provider I/O. A crash never makes an
  // uncertain attempt eligible for retry.
  const reservation = await db.transaction(async tx => {
    await lockMarketingWorkspace(tx, workspace);
    const activation = await requireWorkspaceMarketing(tx, workspace, mailbox);
    await requireEligibleWorkspaceRecipient(tx, workspace, contactId, email);
    await reserveWorkspaceMarketingDelivery(tx, { id, workspace, mailbox, contactId, email, monthlyLimit: activation.monthlyLimit });
    return activation;
  });

  let dispatched = false;
  let rejected: { value: T } | undefined;
  const definiteRejection = new Error("definite_provider_rejection");
  try {
    await requireProspectMarketingEntitlement(workspace);
    return await db.transaction(async tx => {
      await lockMarketingWorkspace(tx, workspace);
      const activation = await requireWorkspaceMarketing(tx, workspace, mailbox);
      if (activation.revision !== reservation.revision || activation.platformRevision !== reservation.platformRevision) throw new Error("Marketing activation changed. Review before retrying.");
      await requireEligibleWorkspaceRecipient(tx, workspace, contactId, email);
      const message = await prepareMarketingMessage(tx, input, email);
      const outcome = await send({ ...message, onDispatch: () => { dispatched = true; } });
      if (providerRejected(outcome)) {
        rejected = { value: outcome };
        throw definiteRejection;
      }
      await resolveWorkspaceMarketingDelivery(tx, workspace, id, "accepted");
      return outcome;
    });
  } catch (error) {
    const ambiguous = dispatched && error !== definiteRejection;
    await resolveWorkspaceMarketingDelivery(db, workspace, id, ambiguous ? "ambiguous" : "rejected")
      .catch(() => { /* The committed reservation still prevents duplicate delivery. */ });
    if (ambiguous) throw new Error("ambiguous_provider_delivery: reconcile provider delivery before retry");
    if (error === definiteRejection && rejected) return rejected.value;
    throw error;
  }
}

export async function withCompliantMarketingEmail<T>(input: MarketingMessage, send: MarketingSender<T>): Promise<T> {
  if (workspaceMarketingConfigured()) return withWorkspaceMarketingEmail(input, send);
  assertStagingMarketingRecipient(
    input.recipients, process.env,
    { workspace: input.workspace, mailbox: input.mailbox, contactId: input.contactId, phase: "send" },
  );
  let dispatched = false;
  let rejected: { value: T } | undefined;
  const definiteRejection = new Error("definite_provider_rejection");
  try {
    return await db.transaction(async tx => {
      await lockMarketingWorkspace(tx, input.workspace);
      const email = input.recipients[0];
      if (process.env.MARKETING_SENDS_ENABLED === "production-pilot") {
        // Under the same workspace lock as the Gmail provider call, enforce
        // one successful outreach email per pre-reviewed contact for the pilot.
        const pilot = readProductionPilotConfig();
        if (!input.contactId || !pilot.recipients.some(r => r.contactId === input.contactId && r.email === email.toLowerCase())) {
          throw new Error("Pilot contact identity not allowlisted");
        }
        const history = await tx.execute(sql`SELECT id FROM prospect_outreach_queue_items
          WHERE workspace_user_id=${input.workspace}
          AND contact_id=${input.contactId}
          AND selected_channel='email' AND queue_status='sent' LIMIT 1`);
        if (history.rows.length) throw new Error("Pilot contact has already received outreach");
      }
      await checkLegacyMarketingSuppression(tx, input.workspace, email);
      const message = await prepareMarketingMessage(tx, input, email);
      const outcome = await send({ ...message, onDispatch: () => { dispatched = true; } });
      if (providerRejected(outcome)) {
        rejected = { value: outcome };
        throw definiteRejection;
      }
      return outcome;
    });
  } catch (error) {
    if (error === definiteRejection && rejected) return rejected.value;
    if (dispatched) throw new Error("ambiguous_provider_delivery: reconcile provider delivery before retry");
    throw error;
  }
}
