import { and, desc, eq } from "drizzle-orm";
import { db } from "../drizzle/db";
import { automationTimerJobs, type AutomationTimerJob } from "@shared/schema";
import { approvedHousingReply, classifyRgeWhatsAppTurn, housingReplyChoices } from "@shared/rgeWhatsAppReplyPolicy";
import { contactHasAutomationsPaused } from "@shared/contactAutomationsPause";
import { isConversationHandoffActive } from "@shared/handoffActivity";
import { readConversationAiControl } from "@shared/webchatAiPolicy";
import { AI_BRAIN_PRO_CREDIT_BONUS, INBOX_AI_REPLY_GENERATIONS_MONTHLY, countInboxAiReplyGenerations } from "@shared/pricingEntitlements";
import { RGE_TEMPLATE_ID } from "@shared/rgePaths";
import { detectHighConfidenceBookingIntent } from "@shared/bookingIntent";
import { storage } from "./storage";
import { evaluateGrowthEngineAccess } from "./growthEngineEntitlements";
import { deriveWhatsappConnectedReason } from "./whatsappService";
import { consumeRateLimit } from "./rateLimitMiddleware";
import { coordinatedSend, replyState, InboxCoordinationError } from "./inboxSendCoordination";
import { contactHasDoNotContact, withAutomationSendGuard } from "./automationSendGuard";
import { evaluateFullAutoSend, businessKnowledgeFromAiRecord } from "./aiAutoSendGate";
import { hasInboxHumanTyping } from "./presence";
import { channelService } from "./channelService";

const KIND = "rge_whatsapp_ai_reply";
type TurnJob = {
  contactId: string;
  conversationId: string;
  messageId: string;
  provider: "meta" | "twilio";
  destination: string;
  owner: "chatbot" | "workflow" | null;
  receivedAtMs: number;
  sender: string;
};

export async function rgeWhatsAppAutoStatus(userId: string) {
  const [settings, install, user, access] = await Promise.all([
    storage.getAiSettings(userId), storage.getTemplateInstall(userId, RGE_TEMPLATE_ID), storage.getUserForSession(userId),
    evaluateGrowthEngineAccess(userId, { readOnly: true }),
  ]);
  if (install?.installStatus !== "installed" || !user || deriveWhatsappConnectedReason(user) === "none") {
    return { installed: install?.installStatus === "installed", available: false, enabled: settings?.rgeWhatsAppAutoEnabled === true, state: "unavailable", reason: null };
  }
  const enabled = settings?.rgeWhatsAppAutoEnabled === true;
  if (!access.ok || !access.limits.effectiveHasAIBrain) {
    return { installed: true, available: false, enabled, state: "unavailable", reason: "entitlement" };
  }
  const auto = settings?.aiMode === "full_auto" || settings?.aiMode === "auto";
  const [latest] = enabled ? await db.select({ status: automationTimerJobs.status, reason: automationTimerJobs.lastError })
    .from(automationTimerJobs).where(and(eq(automationTimerJobs.userId, userId), eq(automationTimerJobs.kind, KIND)))
    .orderBy(desc(automationTimerJobs.createdAt)).limit(1) : [];
  const settingsHold = settings?.businessHoursOnly ? "business_hours_policy" :
    user.autoReplyEnabled || (user.businessHoursEnabled && user.awayMessageEnabled) ? "canned_reply_configured" : null;
  return {
    installed: true, available: true, enabled, state: enabled && auto && !settingsHold ? "enabled" : "paused",
    reason: enabled && auto ? settingsHold ?? (latest?.status === "skipped" ? latest.reason : null) : null,
  };
}

export async function wantsUnattendedRgeWhatsApp(userId: string) {
  const settings = await storage.getAiSettings(userId);
  return settings?.rgeWhatsAppAutoEnabled === true && ["full_auto", "auto"].includes(settings.aiMode);
}

export async function canPreferUnattendedRgeWhatsApp(userId: string, text: string, first: boolean) {
  const { kind } = classifyRgeWhatsAppTurn(text);
  if (kind === "unverified_intent" || kind === "human_review") return false;
  const [settings, user, install, access] = await Promise.all([
    storage.getAiSettings(userId), storage.getUserForSession(userId),
    storage.getTemplateInstall(userId, RGE_TEMPLATE_ID), evaluateGrowthEngineAccess(userId, { readOnly: true }),
  ]);
  return settings?.rgeWhatsAppAutoEnabled === true && ["full_auto", "auto"].includes(settings.aiMode) &&
    !settings.businessHoursOnly && install?.installStatus === "installed" && access.ok && access.limits.effectiveHasAIBrain &&
    !!user && !user.autoReplyEnabled && !(user.businessHoursEnabled && user.awayMessageEnabled) &&
    deriveWhatsappConnectedReason(user) !== "none" && !(await rgeWhatsAppWorkflowOwnsReply(userId, false, text)) &&
    (!first || !(await hasCustomRgeIntro(userId)));
}

async function hasCustomRgeIntro(userId: string) {
  const firstChatWorkflows = await storage.getActiveWorkflowsByTrigger(userId, "new_chat");
  return firstChatWorkflows.some((workflow) => {
    const rule = workflow.triggerConditions as { templateId?: string; templateKey?: string };
    if (rule?.templateId !== RGE_TEMPLATE_ID || rule.templateKey !== "W1" || !Array.isArray(workflow.actions)) return false;
    return workflow.actions.some((action) => action?.type === "send_message_template" &&
      (action.templateKey !== "intro_fast_reply" || Boolean(action.whatsappTemplateName)));
  });
}

export async function enqueueRgeWhatsAppReply(userId: string, turn: TurnJob, first: boolean, text: string) {
  if (!(await wantsUnattendedRgeWhatsApp(userId))) return;
  if (!turn.owner && await rgeWhatsAppWorkflowOwnsReply(userId, first, text)) turn = { ...turn, owner: "workflow" };
  await db.insert(automationTimerJobs).values({
    userId, kind: KIND, runAt: new Date(), dedupKey: `${KIND}:${userId}:${turn.messageId}`, payload: turn,
    maxFailRetries: 1,
  }).onConflictDoNothing({ target: automationTimerJobs.dedupKey });
}

/** W1/W3 reserve their existing outbound turn. W2/routing ownership comes from their actual result. */
export async function rgeWhatsAppWorkflowOwnsReply(userId: string, first: boolean, text: string) {
  if (detectHighConfidenceBookingIntent(text)) return true;
  if (classifyRgeWhatsAppTurn(text).kind === "fair_housing") return false;
  const workflows = await storage.getActiveWorkflowsByTrigger(userId, "keyword");
  if (workflows.some((workflow) => {
    const rule = workflow.triggerConditions as { templateId?: string; templateKey?: string; keywords?: string[] };
    return rule?.templateId === RGE_TEMPLATE_ID && ["W3", "W7"].includes(rule.templateKey || "") &&
      rule.keywords?.some((word) => word && text.toLowerCase().includes(word.toLowerCase()));
  })) return true;
  if (!first) return false;
  return (await storage.getActiveWorkflowsByTrigger(userId, "new_chat")).some((workflow) => {
    const rule = workflow.triggerConditions as { templateId?: string; templateKey?: string };
    return rule?.templateId === RGE_TEMPLATE_ID && rule.templateKey === "W1";
  });
}

type ReplyDependencies = {
  readReplyState: typeof replyState;
  coordinate: typeof coordinatedSend;
  guardSend: typeof withAutomationSendGuard;
  send: typeof channelService.sendMessage;
  rateLimit: typeof consumeRateLimit;
  humanTyping: typeof hasInboxHumanTyping;
  generate?: typeof import("./aiService").aiService.suggestReply;
};

export async function processRgeWhatsAppReply(job: AutomationTimerJob, dependencies: ReplyDependencies = {
  readReplyState: replyState,
  coordinate: coordinatedSend,
  guardSend: withAutomationSendGuard,
  send: channelService.sendMessage.bind(channelService),
  rateLimit: consumeRateLimit,
  humanTyping: hasInboxHumanTyping,
}) {
  const turn = job.payload as TurnJob;
  const skip = (reason: string) => storage.markAutomationTimerJobSkipped(job.id, reason);
  const target = { workspaceId: job.userId, contactId: turn.contactId, conversationId: turn.conversationId, channel: "whatsapp" };
  if (turn.owner) return skip(`${turn.owner}_owns_reply`);
  const load = async () => {
    const [contact, conversation, settings, user, install, access, rows, activity, canonical] = await Promise.all([
      storage.getContact(turn.contactId), storage.getConversation(turn.conversationId), storage.getAiSettings(job.userId),
      storage.getUserForSession(job.userId), storage.getTemplateInstall(job.userId, RGE_TEMPLATE_ID),
      evaluateGrowthEngineAccess(job.userId, { readOnly: true }), storage.getMessages(turn.conversationId, 12),
      storage.getActivityEvents(turn.contactId, 20), storage.getConversationByContactAndChannel(turn.contactId, "whatsapp"),
    ]);
    if (!contact || !conversation || contact.userId !== job.userId || conversation.userId !== job.userId ||
        conversation.contactId !== contact.id || conversation.channel !== "whatsapp" || canonical?.id !== conversation.id) {
      return { reason: "conversation_unavailable" } as const;
    }
    if (!access.ok || !access.limits.effectiveHasAIBrain || install?.installStatus !== "installed") return { reason: "entitlement" } as const;
    if (settings?.rgeWhatsAppAutoEnabled !== true || !["full_auto", "auto"].includes(settings.aiMode)) return { reason: "paused" } as const;
    if (!user || deriveWhatsappConnectedReason(user) !== turn.provider ||
        (turn.provider === "meta" ? user.metaPhoneNumberId !== turn.destination :
          !conversation.channelAccountId || conversation.channelAccountId !== turn.destination)) return { reason: "provider_unavailable" } as const;
    const digits = (value: string | null | undefined) => (value || "").replace(/[^0-9]/g, "");
    if (!digits(contact.phone) || digits(contact.phone) !== digits(turn.sender)) return { reason: "provider_unavailable" } as const;
    if (settings.businessHoursOnly) return { reason: "business_hours_policy" } as const;
    if (user.autoReplyEnabled || (user.businessHoursEnabled && user.awayMessageEnabled)) return { reason: "canned_reply_configured" } as const;
    const control = readConversationAiControl(conversation.aiControl);
    if (control.paused || contactHasAutomationsPaused(contact) || isConversationHandoffActive(activity, conversation.id)) {
      return { reason: "human_takeover" } as const;
    }
    if (await dependencies.humanTyping(job.userId, conversation.id)) return { reason: "human_typing" } as const;
    if (contactHasDoNotContact(contact).blocked) return { reason: "opt_out" } as const;
    if (!Number.isFinite(turn.receivedAtMs) || turn.receivedAtMs > Date.now() + 120_000 || turn.receivedAtMs <= Date.now() - (86_400_000 - 120_000) ||
        !conversation.windowExpiresAt || !(conversation.windowExpiresAt.getTime() > Date.now() + 120_000)) {
      return { reason: "whatsapp_window_closed" } as const;
    }
    const inbound = rows.at(-1);
    if (!inbound || inbound.id !== turn.messageId || inbound.direction !== "inbound" || inbound.userId !== job.userId ||
        (inbound.generatedBy && inbound.generatedBy !== "human") || inbound.contentType !== "text") {
      return { reason: "turn_superseded" } as const;
    }
    return { inbound, settings, control } as const;
  };

  const state = await load();
  if (!state.inbound) return skip(state.reason);
  const inboundText = state.inbound.content || "";
  const classification = classifyRgeWhatsAppTurn(inboundText);
  if (classification.kind === "unverified_intent") return skip(classification.kind);
  if (classification.kind === "human_review") {
    await storage.createActivityEvent({
      userId: job.userId, contactId: turn.contactId, conversationId: turn.conversationId, actorType: "system",
      eventType: "note", eventData: { kind: "whatsapp_ai_held", title: "WhatsApp AI held for human review" },
    });
    return skip(classification.kind);
  }
  const before = await dependencies.readReplyState(target);
  if (before.uncertain) return skip("delivery_unknown");
  if (before.latestReply?.createdAt && state.inbound.createdAt && before.latestReply.createdAt >= state.inbound.createdAt) return skip("already_replied");
  if (!(await dependencies.rateLimit(`rge-wa-ai:${job.userId}`, 30, 3_600_000)).allowed) return skip("rate_limit");

  // Never pass contact history, inferred profiles or inventory into the model.
  // Model output must independently satisfy the exact localized reply contract.
  const choices = housingReplyChoices(classification, inboundText);
  let draft = choices[0];
  if (classification.kind !== "fair_housing") {
    const usage = await storage.getCurrentAiUsage(job.userId);
    if (usage?.usageLimitReached || countInboxAiReplyGenerations(usage) >= INBOX_AI_REPLY_GENERATIONS_MONTHLY.pro + AI_BRAIN_PRO_CREDIT_BONUS) return skip("usage_limit");
    const knowledge = await storage.getAiBusinessKnowledge(job.userId);
    const history = [{ role: "user", content: inboundText }];
    const generate = dependencies.generate ?? (async (...args) => {
      const { aiService } = await import("./aiService");
      return aiService.suggestReply(...args);
    });
    const generated = await generate(
      job.userId, turn.conversationId,
      [{ role: "system", content: `Select the single most appropriate approved housing response for the current inquiry. Copy it exactly, with no additions: ${JSON.stringify(choices)}` }, ...history],
      knowledge || undefined, state.settings, undefined, classification.locale, undefined, undefined, "whatsapp",
    ).catch(() => null);
    if (!generated) return skip("generation_unavailable");
    if (generated.modelGenerationSucceeded) await storage.incrementAiUsage(job.userId, "repliesSuggested");
    draft = generated.suggestion.trim();
    if (!approvedHousingReply(classification, draft, [], inboundText) || generated.sendApprovedAssetId || generated.requiresPaymentLinkApproval) {
      return skip("reply_policy_hold");
    }
    const gate = evaluateFullAutoSend({
      businessMode: "auto", channel: "whatsapp", conversationHistory: history, suggestion: draft,
      confidence: generated.confidence, confidenceProvided: generated.confidenceProvided,
      knowledgeGrounded: generated.knowledgeGrounded, groundingViolations: generated.groundingViolations,
      businessKnowledge: businessKnowledgeFromAiRecord(knowledge || undefined),
      verifiedRgeWhatsAppIntent: true,
    });
    if (!generated.modelGenerationSucceeded || generated.confidenceProvided !== true ||
        !Number.isFinite(generated.confidence) || generated.confidence < 0.8 || !gate.allowed) return skip("confidence_or_grounding");
  }

  const validateBeforeSend = async () => {
    const live = await load();
    if (!live.inbound || live.inbound.content !== inboundText) throw new InboxCoordinationError(live.reason || "turn_superseded");
    if (!approvedHousingReply(classifyRgeWhatsAppTurn(live.inbound.content), draft, [], inboundText)) {
      throw new InboxCoordinationError("reply_policy_hold");
    }
  };
  try {
    const result = await dependencies.coordinate({
      ...target, ai: true, aiEpoch: state.control.generationEpoch, revision: before.revision,
      attemptId: `${KIND}:${job.userId}:${turn.messageId}`, payload: { content: draft },
      beforeDispatch: validateBeforeSend,
    }, async () => {
      await validateBeforeSend();
      const guarded = await dependencies.guardSend({
        userId: job.userId, contactId: turn.contactId, conversationId: turn.conversationId, channel: "whatsapp",
        source: "delayed_job", idempotencyKey: `${KIND}:${job.userId}:${turn.messageId}`,
      }, () => dependencies.send({
        userId: job.userId, contactId: turn.contactId, forceChannel: "whatsapp", suppressFallback: true,
        enforceWhatsAppCustomerServiceWindow: true, content: draft, generatedBy: "ai_brain",
        generationMeta: { inboundMessageId: turn.messageId, source: KIND, policy: classification.kind, listingIds: [] },
      }));
      return guarded.ok ? { ...guarded.result, reason: "provider_hold" } : { success: false, reason: guarded.reason };
    });
    if (!result.success) return skip(result.reason || "provider_hold");
    if (classification.kind === "fair_housing") {
      await storage.createActivityEvent({
        userId: job.userId, contactId: turn.contactId, conversationId: turn.conversationId, actorType: "system",
        eventType: "note", eventData: {
          kind: "fair_housing_request_not_applied", title: "Fair Housing protection — request not applied",
          recommendationIds: [], actor: "ai_brain",
        },
      }).catch(() => undefined);
      return skip("fair_housing_request_not_applied");
    }
    return storage.markAutomationTimerJobCompleted(job.id);
  } catch (error) {
    return skip(error instanceof InboxCoordinationError ? error.code : "delivery_unknown");
  }
}
