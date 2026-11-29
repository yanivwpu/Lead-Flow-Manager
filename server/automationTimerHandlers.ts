import { isInventoryContactEligible } from "./inventory/inventoryContactEligibility";
import type { AutomationTimerJob } from "@shared/schema";
import { storage } from "./storage";
import { sendUserWhatsAppMessage } from "./userTwilio";
import { sendMetaWhatsAppMessage } from "./userMeta";
import { withAutomationSendGuard } from "./automationSendGuard";
import { logEntitlementSkip, resolveExecutionEntitlement } from "./paidAutomationGate";
import { ENTITLEMENT_BLOCKED_REASON } from "@shared/paidAutomationEntitlements";

type W2QualPayload = {
  userId: string;
  contactId: string;
  text: string;
  twilioDigits?: string;
  metaFrom?: string;
};

type W2RoutePayload = {
  userId: string;
  contactId: string;
  text: string;
  twilioDigits?: string;
  metaFrom?: string;
};

export async function scheduleW2FollowUpTimers(params: {
  userId: string;
  contactId: string;
  qualificationText: string | null;
  routingText: string | null;
  twilioDigits?: string;
  metaFrom?: string;
  snapshotInboundAt: Date | null;
}): Promise<void> {
  const { userId, contactId, routingText, twilioDigits, metaFrom, snapshotInboundAt } = params;
  let qualificationText = params.qualificationText;
  const contact = await storage.getContact(contactId);
  if (!contact || contact.userId !== userId) return;
  if (qualificationText && !(await isInventoryContactEligible(contact))) qualificationText = null;
  if (!qualificationText?.trim() && !routingText?.trim()) return;
  await storage.cancelPendingAutomationTimerJobsForUserContactKinds(userId, contactId, [
    "w2_qualification",
    "w2_routing",
  ]);

  const baseKey = `${userId}:${contactId}:${Date.now()}`;

  if (qualificationText?.trim()) {
    const runAt = new Date(Date.now() + 3_000);
    const dedupKey = `w2q:${baseKey}`;
    await storage.createAutomationTimerJob({
      userId,
      kind: "w2_qualification",
      runAt,
      status: "pending",
      dedupKey,
      payload: {
        userId,
        contactId,
        text: qualificationText,
        twilioDigits,
        metaFrom,
      } satisfies W2QualPayload,
      snapshotLastInboundAt: snapshotInboundAt ?? undefined,
      stuckRecoveries: 0,
      failCount: 0,
      maxFailRetries: 3,
    });
  }

  if (routingText?.trim()) {
    const delayMs = qualificationText?.trim() ? 6_000 : 3_500;
    const runAt = new Date(Date.now() + delayMs);
    const dedupKey = `w2r:${baseKey}`;
    await storage.createAutomationTimerJob({
      userId,
      kind: "w2_routing",
      runAt,
      status: "pending",
      dedupKey,
      payload: {
        userId,
        contactId,
        text: routingText,
        twilioDigits,
        metaFrom,
      } satisfies W2RoutePayload,
      snapshotLastInboundAt: snapshotInboundAt ?? undefined,
      stuckRecoveries: 0,
      failCount: 0,
      maxFailRetries: 3,
    });
  }
}

async function sendW2Outbound(
  payload: W2QualPayload | W2RoutePayload,
  dedupKind: string,
): Promise<{ sent: boolean; skipReason?: string }> {
  const contact = await storage.getContact(payload.contactId);
  if (!contact || contact.userId !== payload.userId ||
      (dedupKind === "w2_qual" && !(await isInventoryContactEligible(contact)))) {
    return { sent: false, skipReason: "contact_intent_ineligible" };
  }
  const dedupKey = `${dedupKind}:${payload.userId}:${payload.contactId}:${payload.text.slice(0, 120)}`;
  const res = await withAutomationSendGuard({
    userId: payload.userId,
    contactId: payload.contactId,
    channel: "whatsapp",
    source: "delayed_job",
    idempotencyKey: dedupKey,
  }, async () => {
    if (payload.metaFrom) {
      await sendMetaWhatsAppMessage(payload.userId, payload.metaFrom, payload.text);
    } else if (payload.twilioDigits) {
      await sendUserWhatsAppMessage(payload.userId, payload.twilioDigits, payload.text);
    } else {
      throw new Error("no_send_target");
    }
  });
  if (!res.ok) {
    console.log(JSON.stringify({ tag: "[W2Timer]", skipped: true, dedupKey, reason: res.reason }));
    return { sent: false, skipReason: res.reason };
  }
  return { sent: true };
}

export async function processAutomationTimerJob(job: AutomationTimerJob): Promise<void> {
  if (job.kind === "rge_whatsapp_ai_reply") {
    const { processRgeWhatsAppReply } = await import("./rgeWhatsAppAutoReply");
    return processRgeWhatsAppReply(job);
  }
  const entitlement = await resolveExecutionEntitlement(job.userId);
  if (!entitlement.paidAutomationAllowed) {
    logEntitlementSkip({
      feature: "timer_job",
      userId: job.userId,
      jobId: job.id,
      extra: { kind: job.kind, action: "skip_terminal" },
    });
    await storage.markAutomationTimerJobSkipped(job.id, ENTITLEMENT_BLOCKED_REASON);
    return;
  }

  const contact = await storage.getContact((job.payload as any).contactId as string);
  if (!contact) {
    await storage.markAutomationTimerJobSkipped(job.id, "contact_missing");
    return;
  }
  if (contact.userId !== job.userId) {
    await storage.markAutomationTimerJobSkipped(job.id, "tenant_mismatch");
    return;
  }
  if (
    job.snapshotLastInboundAt &&
    contact.lastIncomingAt &&
    contact.lastIncomingAt.getTime() > job.snapshotLastInboundAt.getTime()
  ) {
    await storage.markAutomationTimerJobSkipped(job.id, "stop_on_reply");
    return;
  }

  if (job.kind === "w2_qualification") {
    const send = await sendW2Outbound(job.payload as W2QualPayload, "w2_qual");
    if (!send.sent) {
      await storage.markAutomationTimerJobSkipped(job.id, send.skipReason || "automation_send_guard");
      return;
    }
    await storage.markAutomationTimerJobCompleted(job.id);
    return;
  }
  if (job.kind === "w2_routing") {
    const send = await sendW2Outbound(job.payload as W2RoutePayload, "w2_route");
    if (!send.sent) {
      await storage.markAutomationTimerJobSkipped(job.id, send.skipReason || "automation_send_guard");
      return;
    }
    await storage.markAutomationTimerJobCompleted(job.id);
    return;
  }

  await storage.markAutomationTimerJobSkipped(job.id, `unknown_kind:${job.kind}`);
}
