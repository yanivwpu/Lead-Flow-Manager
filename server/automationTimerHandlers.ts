import { withAiCallContext } from "./aiBudget/context";
import { readConversationAiControl } from "@shared/webchatAiPolicy";
import { isConversationHandoffActive } from "@shared/handoffActivity";
import { isInventoryContactEligible } from "./inventory/inventoryContactEligibility";
import type { AutomationTimerJob } from "@shared/schema";
import { storage } from "./storage";
import { sendUserWhatsAppMessage } from "./userTwilio";
import { sendMetaWhatsAppMessage } from "./userMeta";
import { withAutomationSendGuard } from "./automationSendGuard";
import { logEntitlementSkip, resolveExecutionEntitlement } from "./paidAutomationGate";
import { ENTITLEMENT_BLOCKED_REASON } from "@shared/paidAutomationEntitlements";

type W2Payload = {
  userId: string;
  contactId: string;
  conversationId: string;
  inboundMessageId: string;
  first: boolean;
  text: string;
  twilioDigits?: string;
  metaFrom?: string;
};

async function w2SendBlockReason(userId: string, contactId: string, conversationId?: string) {
  const settings = await storage.getAiSettings(userId);
  if (!settings?.rgeWhatsAppAutoEnabled || !["auto", "full_auto"].includes(settings.aiMode)) {
    return "w2_send_not_authorized";
  }
  if (settings.businessHoursOnly) return "business_hours_policy";
  const conversation = conversationId ? await storage.getConversation(conversationId) : undefined;
  if (!conversation || conversation.userId !== userId || conversation.contactId !== contactId ||
      conversation.channel !== "whatsapp") return "conversation_unavailable";
  if (readConversationAiControl(conversation.aiControl).paused ||
      isConversationHandoffActive(await storage.getActivityEvents(contactId, 80), conversation.id)) {
    return "human_takeover";
  }
  if (!conversation.windowExpiresAt || conversation.windowExpiresAt.getTime() <= Date.now()) {
    return "whatsapp_window_closed";
  }
  return null;
}

export async function scheduleW2FollowUpTimers(params: {
  userId: string;
  contactId: string;
  conversationId?: string;
  inboundMessageId?: string;
  first?: boolean;
  qualificationText: string | null;
  routingText: string | null;
  twilioDigits?: string;
  metaFrom?: string;
  snapshotInboundAt: Date | null;
}): Promise<boolean> {
  const { userId, contactId, conversationId, inboundMessageId, first = false, routingText, twilioDigits, metaFrom, snapshotInboundAt } = params;
  let qualificationText = params.qualificationText;
  const contact = await storage.getContact(contactId);
  if (!contact || contact.userId !== userId) return false;
  if (qualificationText && !(await isInventoryContactEligible(contact))) qualificationText = null;
  if (!qualificationText?.trim() && !routingText?.trim()) return false;
  if (!conversationId || !inboundMessageId || await w2SendBlockReason(userId, contactId, conversationId)) return false;
  await storage.cancelPendingAutomationTimerJobsForUserContactKinds(userId, contactId, [
    "w2_qualification",
    "w2_routing",
  ]);

  const text = routingText?.trim() || qualificationText?.trim();
  if (!text) return false;
  const kind = routingText?.trim() ? "w2_routing" : "w2_qualification";
  await storage.createAutomationTimerJob({
    userId,
    kind,
    runAt: new Date(Date.now() + (kind === "w2_routing" ? 3_500 : 3_000)),
    status: "pending",
    dedupKey: `w2:${userId}:${inboundMessageId}`,
    payload: { userId, contactId, conversationId, inboundMessageId, first, text, twilioDigits, metaFrom } satisfies W2Payload,
    snapshotLastInboundAt: snapshotInboundAt ?? undefined,
    stuckRecoveries: 0,
    failCount: 0,
    maxFailRetries: 3,
  });
  return true;
}

async function sendW2Outbound(
  payload: W2Payload,
  dedupKind: string,
): Promise<{ sent: boolean; skipReason?: string }> {
  const block = await w2SendBlockReason(payload.userId, payload.contactId, payload.conversationId);
  if (block) return { sent: false, skipReason: block };
  const contact = await storage.getContact(payload.contactId);
  if (!contact || contact.userId !== payload.userId ||
      (dedupKind === "w2_qual" && !(await isInventoryContactEligible(contact)))) {
    return { sent: false, skipReason: "contact_intent_ineligible" };
  }
  if (!payload.inboundMessageId) return { sent: false, skipReason: "w2_inbound_unavailable" };
  const dedupKey = `w2-send:${payload.userId}:${payload.inboundMessageId}`;
  const res = await withAutomationSendGuard({
    userId: payload.userId,
    contactId: payload.contactId,
    conversationId: payload.conversationId,
    channel: "whatsapp",
    source: "delayed_job",
    idempotencyKey: dedupKey,
  }, async () => {
    const latestBlock = await w2SendBlockReason(payload.userId, payload.contactId, payload.conversationId);
    if (latestBlock) return latestBlock;
    const inbound = payload.inboundMessageId && await storage.getMessage(payload.inboundMessageId);
    if (!inbound || inbound.userId !== payload.userId || inbound.contactId !== payload.contactId ||
        inbound.conversationId !== payload.conversationId || inbound.direction !== "inbound" || !inbound.content) {
      return "w2_inbound_unavailable";
    }
    const { canSendLegacyW2WhatsApp } = await import("./rgeWhatsAppAutoReply");
    if (!(await canSendLegacyW2WhatsApp(payload.userId, inbound.content, payload.first, payload.conversationId))) {
      return "w2_send_not_authorized";
    }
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
  return res.result ? { sent: false, skipReason: res.result } : { sent: true };
}

export async function processAutomationTimerJob(job: AutomationTimerJob): Promise<void> {
  // Retire any jobs left by a pre-release build without accessing object storage.
  if (job.kind === "whatsapp_revoked_media_purge") {
    return storage.markAutomationTimerJobSkipped(job.id, "storage_cleanup_deferred");
  }
  if (job.kind === "rge_property_follow_up") {
    const { processPropertyFollowUp } = await import("./rgePropertyFollowUp");
    return processPropertyFollowUp(job);
  }
  if (job.kind === "rge_whatsapp_ai_reply") {
    const { processRgeWhatsAppReply } = await import("./rgeWhatsAppAutoReply");
    return withAiCallContext({ workspaceId: job.userId, conversationId: (job.payload as { conversationId?: string } | null)?.conversationId, feature: "rge_whatsapp", mode: "unattended" }, () => processRgeWhatsAppReply(job));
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

  if ((job.kind === "w2_qualification" || job.kind === "w2_routing") &&
      (job.payload as W2Payload).userId !== job.userId) {
    await storage.markAutomationTimerJobSkipped(job.id, "tenant_mismatch");
    return;
  }
  if (job.kind === "w2_qualification") {
    const send = await sendW2Outbound(job.payload as W2Payload, "w2_qual");
    if (!send.sent) {
      await storage.markAutomationTimerJobSkipped(job.id, send.skipReason || "automation_send_guard");
      return;
    }
    await storage.markAutomationTimerJobCompleted(job.id);
    return;
  }
  if (job.kind === "w2_routing") {
    const send = await sendW2Outbound(job.payload as W2Payload, "w2_route");
    if (!send.sent) {
      await storage.markAutomationTimerJobSkipped(job.id, send.skipReason || "automation_send_guard");
      return;
    }
    await storage.markAutomationTimerJobCompleted(job.id);
    return;
  }

  await storage.markAutomationTimerJobSkipped(job.id, `unknown_kind:${job.kind}`);
}
