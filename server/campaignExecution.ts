import { runTrackedWork } from './runtimeDrain';
import type {
  CampaignEnrollment,
  Contact,
  Conversation,
  PresetCampaign,
  Channel,
} from "@shared/schema";
import { CHANNEL_INFO } from "@shared/schema";
import { isCrmListedContact } from "@shared/contactCrmVisibility";
import { parsePresetDelayToMs } from "@shared/campaignDelays";
import {
  coerceReplyWindowErrorToUserMessage,
  userFacingReplyWindowBlockedMessage,
} from "@shared/metaReplyWindowError";
import {
  buildMetaVariableValuesForCampaignTemplate,
  campaignBodyHasUnresolvedPlaceholders,
  interpolateCampaignBody,
  parsePresetCampaignMessagesArray,
} from "@shared/campaignPlaceholders";
import {
  buildReEngagementAfterSuccessfulSend,
  parseConversationReEngagement,
} from "@shared/reEngagement";
import { buildMetaLibraryTemplateSendComponents, type TemplateRowForMetaSend } from "@shared/metaTemplateSend";
import { storage } from "./storage";
import { channelService } from "./channelService";
import { subscriptionService } from "./subscriptionService";
import { getWhatsAppAvailability } from "./whatsappService";
import { sendMetaWhatsAppTemplate } from "./userMeta";
import { prepareMetaTemplateComponentsForGraph } from "./metaTemplateMediaPipeline";
import { withAutomationSendGuard } from "./automationSendGuard";
import { logEntitlementSkip, resolveExecutionEntitlement } from "./paidAutomationGate";
import { nextEntitlementDeferAt } from "@shared/paidAutomationEntitlements";
import {
  contactHasAutomationsPaused,
  shouldFreezeDueCampaignEnrollmentOnPause,
  shouldRearmCampaignEnrollmentAfterContactResume,
} from "@shared/contactAutomationsPause";

const WHATSAPP_CSW_BUFFER_MS = 60 * 60 * 1000;

export type CampaignMessageStep = {
  delay?: string;
  content?: string;
  type?: string;
  whatsappTemplateName?: string;
  whatsappTemplateLanguage?: string;
  whatsappTemplateComponents?: unknown[];
};

function safeErr(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err);
  const trimmed = m.replace(/\bBearer\s+\S+/gi, "Bearer [redacted]").slice(0, 480);
  return trimmed || "Unknown error";
}

function whatsAppFreeFormAllowed(conversation: Conversation | undefined): boolean {
  if (!conversation || conversation.channel !== "whatsapp") return false;
  const raw = conversation.windowExpiresAt;
  if (!raw) return false;
  const expiresAtMs = new Date(raw).getTime();
  const deadlineMs = expiresAtMs - WHATSAPP_CSW_BUFFER_MS;
  return Date.now() < deadlineMs;
}

export function contactBlocksCampaignSends(contact: Contact): { blocked: boolean; reason?: string } {
  if (!isCrmListedContact(contact)) {
    return { blocked: true, reason: "Inbox identities cannot be enrolled in campaigns" };
  }
  const tag = (contact.tag || "").toLowerCase();
  if (/\b(stop|unsubscribe|opt\s*out|do not contact|dnc)\b/i.test(contact.tag || "")) {
    return { blocked: true, reason: "Contact tag indicates opt-out" };
  }
  if (tag.includes("stop") && tag.length <= 40) {
    return { blocked: true, reason: "Contact tag indicates opt-out" };
  }
  const cf =
    contact.customFields && typeof contact.customFields === "object" && !Array.isArray(contact.customFields)
      ? (contact.customFields as Record<string, unknown>)
      : {};
  if (cf.campaignOptOut === true || cf.marketingOptIn === false) {
    return { blocked: true, reason: "Contact opted out of marketing" };
  }
  return { blocked: false };
}

async function findUserLibraryTemplateRow(
  userId: string,
  tplName: string,
  lang: string
): Promise<TemplateRowForMetaSend | undefined> {
  const rows = await storage.getMessageTemplates(userId);
  const langNorm = (lang || "en").toLowerCase().replace("_", "-").split("-")[0] || "en";
  const lower = tplName.trim().toLowerCase();
  const hit = rows.find((r) => {
    const rl = (r.language || "en").toLowerCase().replace("_", "-").split("-")[0] || "en";
    return r.name?.trim().toLowerCase() === lower && rl === langNorm;
  });
  if (!hit) return undefined;
  return {
    name: hit.name,
    bodyText: hit.bodyText,
    headerType: hit.headerType,
    headerContent: hit.headerContent,
    buttons: hit.buttons,
    templateType: hit.templateType,
    carouselCards: hit.carouselCards,
    category: hit.category,
  };
}

async function ensureConversationForCampaign(
  userId: string,
  contactId: string,
  channel: Channel
): Promise<Conversation> {
  let conv = await storage.getConversationByContactAndChannel(contactId, channel);
  if (!conv) {
    conv = await storage.createConversation({
      userId,
      contactId,
      channel,
      status: "open",
    });
    await subscriptionService.incrementConversationUsage(userId);
  }
  return conv;
}

async function sendCampaignWhatsApp(params: {
  userId: string;
  contactId: string;
  contact: Contact;
  campaign: PresetCampaign;
  body: string;
  step: CampaignMessageStep;
}): Promise<{ ok: true; externalMessageId?: string } | { ok: false; error: string }> {
  const { userId, contactId, contact, campaign, body, step } = params;
  const channel = (campaign.channel || "whatsapp") as Channel;
  const conv = await ensureConversationForCampaign(userId, contactId, "whatsapp");
  const allowFreeform = whatsAppFreeFormAllowed(conv);

  if (allowFreeform) {
    const result = await channelService.sendMessage({
      generatedBy: "campaign",
      userId,
      contactId,
      content: body,
      contentType: "text",
      forceChannel: "whatsapp",
      suppressFallback: true,
      enforceWhatsAppCustomerServiceWindow: false,
    });
    if (result.success) {
      return { ok: true, externalMessageId: result.externalMessageId };
    }
    return { ok: false, error: result.error || "WhatsApp send failed" };
  }

  const tplName =
    typeof step.whatsappTemplateName === "string" && step.whatsappTemplateName.trim()
      ? step.whatsappTemplateName.trim()
      : "";

  if (!tplName) {
    return {
      ok: false,
      error: userFacingReplyWindowBlockedMessage("whatsapp"),
    };
  }

  const wa = await getWhatsAppAvailability(userId);
  if (wa.provider !== "meta") {
    return {
      ok: false,
      error:
        "Outside the WhatsApp reply window. Template sends require Meta WhatsApp (Cloud API); Twilio cannot send this template path yet.",
    };
  }

  const phone = contact.phone?.startsWith("+") ? contact.phone : contact.phone ? `+${contact.phone}` : "";
  if (!phone) {
    return { ok: false, error: "Contact has no phone number for WhatsApp" };
  }

  const lang =
    typeof step.whatsappTemplateLanguage === "string" && step.whatsappTemplateLanguage.trim()
      ? step.whatsappTemplateLanguage.trim()
      : (campaign.language || "en").replace("_", "-").split("-")[0] || "en";

  let components = Array.isArray(step.whatsappTemplateComponents)
    ? (step.whatsappTemplateComponents as any[])
    : undefined;

  if ((!components || components.length === 0) && tplName) {
    const row = await findUserLibraryTemplateRow(userId, tplName, lang);
    if (row) {
      const vv = buildMetaVariableValuesForCampaignTemplate(
        row,
        contact,
        campaign.placeholderDefaults as Record<string, unknown> | null
      );
      const built = buildMetaLibraryTemplateSendComponents(row, vv, undefined);
      if (built.components?.length) {
        components = built.components as any[];
      }
      if (built.error) {
        console.warn(
          `[CAMPAIGN_META_TEMPLATE] ${JSON.stringify({
            phase: "auto_components_failed",
            template: tplName,
            lang,
            error: built.error,
          })}`
        );
      }
    } else {
      console.warn(
        `[CAMPAIGN_META_TEMPLATE] ${JSON.stringify({
          phase: "template_row_not_found",
          template: tplName,
          lang,
          userId,
        })}`
      );
    }
  }

  console.log(
    `[CAMPAIGN_WA_SEND] ${JSON.stringify({
      phase: "meta_template_dispatch",
      userId,
      contactId,
      template: tplName,
      lang,
      contactName: contact.name,
      bodyPreview: body.slice(0, 160),
      bodyHasUnresolvedCrmTokens: campaignBodyHasUnresolvedPlaceholders(body),
      componentsCount: Array.isArray(components) ? components.length : 0,
    })}`
  );

  const messageRow = await storage.createMessage({
    conversationId: conv.id,
    contactId,
    userId,
    direction: "outbound",
    generatedBy: "campaign",
    content: body,
    contentType: "template",
    templateId: tplName,
    status: "pending",
  });

  try {
    const rowForPipe = await findUserLibraryTemplateRow(userId, tplName, lang);
    if (Array.isArray(components) && components.length > 0 && rowForPipe) {
      const pipe = await prepareMetaTemplateComponentsForGraph({
        userId,
        templateName: tplName,
        components: components as Record<string, unknown>[],
        templateRow: rowForPipe,
      });
      if (!pipe.ok) {
        await storage.updateMessage(messageRow.id, {
          status: "failed",
          errorMessage: pipe.errorMessage,
          errorCode: pipe.errorCode,
        });
        return { ok: false, error: pipe.errorMessage };
      }
      components = pipe.components as any[];
    }

    const sendResult = await sendMetaWhatsAppTemplate(userId, phone, tplName, lang, components);
    await storage.updateMessage(messageRow.id, {
      status: "sent",
      externalMessageId: sendResult.messageId,
      sentAt: new Date(),
    });
    await storage.updateConversation(conv.id, {
      lastMessageAt: new Date(),
      lastMessagePreview: body.slice(0, 100),
      lastMessageDirection: "outbound",
      reEngagement: buildReEngagementAfterSuccessfulSend(
        tplName,
        parseConversationReEngagement(conv.reEngagement)
      ) as any,
    });
    return { ok: true, externalMessageId: sendResult.messageId };
  } catch (err: unknown) {
    const msg = safeErr(err);
    await storage.updateMessage(messageRow.id, {
      status: "failed",
      errorMessage: msg,
    });
    return { ok: false, error: msg };
  }
}

async function sendCampaignChannelMessage(params: {
  userId: string;
  contactId: string;
  campaign: PresetCampaign;
  body: string;
}): Promise<{ ok: true; externalMessageId?: string } | { ok: false; error: string }> {
  const { userId, contactId, campaign, body } = params;
  const ch = campaign.channel as Channel;
  const result = await channelService.sendMessage({
        generatedBy: "campaign",
    userId,
    contactId,
    content: body,
    contentType: "text",
    forceChannel: ch,
    suppressFallback: true,
    enforceWhatsAppCustomerServiceWindow: false,
  });

  if (result.success) {
    return { ok: true, externalMessageId: result.externalMessageId };
  }
  const label = CHANNEL_INFO[ch]?.label || ch;
  const raw = result.error || `Could not send on ${label}`;
  return {
    ok: false,
    error: coerceReplyWindowErrorToUserMessage(ch, raw),
  };
}

export async function processCampaignEnrollmentStep(enrollmentId: string): Promise<void> {
  const enrollment = await storage.getCampaignEnrollmentById(enrollmentId);
  if (!enrollment || enrollment.status !== "active") return;

  const entitlement = await resolveExecutionEntitlement(enrollment.userId);
  if (!entitlement.paidAutomationAllowed) {
    logEntitlementSkip({
      feature: "campaign",
      userId: enrollment.userId,
      jobId: enrollment.id,
      extra: { campaignId: enrollment.campaignId, action: "defer_keep_active" },
    });
    await storage.updateCampaignEnrollment(enrollment.id, {
      nextRunAt: nextEntitlementDeferAt(),
    });
    return;
  }

  const campaign = await storage.getPresetCampaignForUser(enrollment.campaignId, enrollment.userId);
  if (!campaign) {
    await storage.updateCampaignEnrollment(enrollment.id, {
      status: "cancelled",
      nextRunAt: null,
    });
    return;
  }

  if (campaign.status === "paused" || campaign.status === "completed" || campaign.status === "draft") {
    return;
  }

  if (campaign.channel === "whatsapp") {
    const availability = await getWhatsAppAvailability(enrollment.userId);
    if (availability.reason === "whatsapp_account_health_blocked") {
      // Keep the current step and configuration. An operator can rearm it after
      // reviewing whether the original content is still relevant.
      await storage.updateCampaignEnrollment(enrollment.id, { nextRunAt: null });
      return;
    }
  }

  const contact = await storage.getContact(enrollment.contactId);
  if (!contact || contact.userId !== enrollment.userId) {
    await storage.updateCampaignEnrollment(enrollment.id, { status: "failed", nextRunAt: null });
    return;
  }
  if (!isCrmListedContact(contact)) {
    await storage.updateCampaignEnrollment(enrollment.id, { status: "cancelled", nextRunAt: null });
    return;
  }

  if (contactHasAutomationsPaused(contact)) {
    await storage.updateCampaignEnrollment(enrollment.id, {
      nextRunAt: null,
    });
    return;
  }

  const messages = parsePresetCampaignMessagesArray(campaign.messages) as CampaignMessageStep[];
  if (messages.length === 0) {
    await storage.updateCampaignEnrollment(enrollment.id, { status: "completed", nextRunAt: null });
    return;
  }

  const idx = enrollment.currentStepIndex;
  if (idx >= messages.length) {
    await storage.updateCampaignEnrollment(enrollment.id, {
      status: "completed",
      nextRunAt: null,
      lastRunAt: new Date(),
    });
    return;
  }

  const step = messages[idx] || {};
  const rawContent = typeof step.content === "string" ? step.content : "";
  const body = interpolateCampaignBody(
    rawContent,
    campaign.placeholderDefaults as Record<string, unknown> | null,
    contact
  );
  if (campaignBodyHasUnresolvedPlaceholders(body)) {
    console.warn(
      `[CAMPAIGN_INTERPOLATE] ${JSON.stringify({
        phase: "post_pass_still_has_tokens",
        campaignId: campaign.id,
        contactId: contact.id,
        stepIndex: idx,
        preview: body.slice(0, 200),
      })}`
    );
  }

  const scheduledFor = enrollment.nextRunAt ?? new Date();
  const pendingEvent = await storage.createCampaignStepEvent({
    enrollmentId: enrollment.id,
    campaignId: campaign.id,
    contactId: contact.id,
    stepIndex: idx,
    status: "pending",
    scheduledFor,
  });

  let sendResult: { ok: true; externalMessageId?: string } | { ok: false; error: string };

  const guardedSend = await withAutomationSendGuard(
    {
      userId: enrollment.userId,
      contactId: contact.id,
      channel: (campaign.channel || "whatsapp") as Channel,
      source: "campaign",
      idempotencyKey: `campaign:${enrollment.id}:step:${idx}`,
    },
    async () => {
      if ((campaign.channel || "whatsapp") === "whatsapp") {
        return sendCampaignWhatsApp({
          userId: enrollment.userId,
          contactId: contact.id,
          contact,
          campaign,
          body,
          step,
        });
      }
      return sendCampaignChannelMessage({
        userId: enrollment.userId,
        contactId: contact.id,
        campaign,
        body,
      });
    }
  );

  if (!guardedSend.ok) {
    const paused = guardedSend.reason === "automations_paused";
    await storage.updateCampaignStepEvent(pendingEvent.id, {
      status: "skipped",
      errorMessage: `Automation send blocked: ${guardedSend.reason}${guardedSend.detail ? ` (${guardedSend.detail})` : ""}`,
      sentAt: null,
    });
    await storage.updateCampaignEnrollment(enrollment.id, {
      status: paused || guardedSend.reason === "duplicate" ? "active" : "cancelled",
      nextRunAt: null,
      lastRunAt: new Date(),
    });
    return;
  }
  sendResult = guardedSend.result;

  if (!sendResult.ok) {
    const ch = (campaign.channel || "whatsapp") as Channel;
    const errMsg = coerceReplyWindowErrorToUserMessage(ch, sendResult.error);
    await storage.updateCampaignStepEvent(pendingEvent.id, {
      status: "failed",
      errorMessage: errMsg,
      sentAt: null,
    });
    await storage.updateCampaignEnrollment(enrollment.id, {
      status: "failed",
      nextRunAt: null,
      lastRunAt: new Date(),
    });
    return;
  }

  await storage.updateCampaignStepEvent(pendingEvent.id, {
    status: "sent",
    sentAt: new Date(),
    providerMessageId: sendResult.externalMessageId ?? null,
    errorMessage: null,
  });

  const nextIdx = idx + 1;
  const delayAfterThisStepMs =
    nextIdx < messages.length
      ? parsePresetDelayToMs(messages[nextIdx]?.delay)
      : 0;

  if (nextIdx >= messages.length) {
    await storage.updateCampaignEnrollment(enrollment.id, {
      currentStepIndex: nextIdx,
      status: "completed",
      nextRunAt: null,
      lastRunAt: new Date(),
    });
    return;
  }

  const nextRun = new Date(Date.now() + delayAfterThisStepMs);
  await storage.updateCampaignEnrollment(enrollment.id, {
    currentStepIndex: nextIdx,
    status: "active",
    nextRunAt: nextRun,
    lastRunAt: new Date(),
  });
}

/**
 * Pause: freeze due/active drips without cancelling or advancing.
 * Resume: rearm frozen enrollments (nextRunAt null) so the current step can send once.
 * Does not replay skipped no-reply/timer jobs.
 */
export async function syncCampaignEnrollmentsForContactAutomationPause(params: {
  userId: string;
  contactId: string;
  paused: boolean;
}): Promise<void> {
  const rows = await storage.getCampaignEnrollmentsForContact(params.userId, params.contactId);
  const now = new Date();
  for (const row of rows) {
    if (params.paused) {
      if (shouldFreezeDueCampaignEnrollmentOnPause(row, now)) {
        await storage.updateCampaignEnrollment(row.id, { nextRunAt: null });
      }
      continue;
    }
    if (shouldRearmCampaignEnrollmentAfterContactResume(row)) {
      await storage.updateCampaignEnrollment(row.id, { nextRunAt: now });
    }
  }
}

export async function runCampaignSchedulerTick(limit = 30): Promise<{ ran: number }> {
 return runTrackedWork("server/campaignExecution.ts:runCampaignSchedulerTick", async () => {
  const ids = await storage.listDueCampaignEnrollmentIds(limit);
  let ran = 0;
  for (const id of ids) {
    try {
      await processCampaignEnrollmentStep(id);
      ran++;
    } catch (e) {
      console.error(`[CampaignScheduler] step failed enrollment=${id}`, safeErr(e));
    }
  }
  return { ran };

 });
}
