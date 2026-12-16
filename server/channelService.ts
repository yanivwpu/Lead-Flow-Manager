import { smsStopped } from "@shared/smsSender";
import { applyWhatsAppMessageMutation } from "./whatsappMessageMutation";
import { logWhatsAppRevocation } from "./whatsappRevocationDiagnostics";
import { RGE_TEMPLATE_ID } from "@shared/rgePaths";
import { fairHousingConcern } from "@shared/rgeWhatsAppReplyPolicy";
import { coordinatedSend, insideCoordinatedSend, isCoordinatedPropertyApproval, beforeInboxProviderDispatch, InboxCoordinationError } from "./inboxSendCoordination";
import {canonicalMatchedShopifyPhone} from "@shared/shopifyContactPrivacy";
import { runTrackedWork } from "./runtimeDrain";
import { withInboundEvent, telegramInboundExternalId } from "./inboundDedup";
import { storage } from "./storage";
import { subscriptionService } from "./subscriptionService";
import { notifyUser } from "./presence";
import crypto from "crypto";
import {
  type Contact, type Conversation, type Message, type Channel,
  CHANNEL_INFO, CHANNELS, activityEvents, conversations,
} from "@shared/schema";
import {
  AI_HANDOFF_RESOLVED_EVENT,
  isConversationHandoffActive,
} from "@shared/handoffActivity";
import { matchesHandoffKeyword } from "@shared/aiRouting";
import { detectHighConfidenceBookingIntent } from "@shared/bookingIntent";
import { detectSellerConsultationBookingIntent, classifySellerIntent, isPureSellerIntent } from "@shared/sellerIntent";
import { db } from "../drizzle/db";
import { messages as messagesTbl } from "@shared/schema";
import { AGENT_PAGE_FORM_ACCOUNT } from "@shared/agent/agentPageSchema";
import { and, eq, sql } from "drizzle-orm";
import { scheduleHubSpotAutoSync } from "./hubspotAutoSync";
import {
  EMAIL_INBOX_IDENTITY_SOURCE,
  inboxOnlySourceDetails,
} from "@shared/contactCrmVisibility";
import { parseConversationReEngagement } from "@shared/reEngagement";
import {
  isAlreadyCanonicalPermanentUrl,
  persistInboundMedia,
  type PersistInboundMediaAuth,
} from "./mediaStorageService";
import { sanitizeCalendlyBookingLinks } from "@shared/calendlyBookingMessage";
import { decryptCredential, isEncrypted, readTwilioProvider } from "./userTwilio";
import {
  coerceReplyWindowErrorToUserMessage,
  errorLooksLikeReplyWindowOrTemplateBlock,
  isMetaReplyWindowExpiredError,
  userFacingReplyWindowBlockedMessageInbox,
} from "@shared/metaReplyWindowError";
import {
  WEBCHAT_DELIVERY_FAILED_MESSAGE,
  webchatErrorCodeForMessage,
} from "@shared/webchatSendErrors";
import {
  smbEchoTimestampToDate,
  type ParsedSmbMessageEcho,
  type WhatsAppSmbEchoPersistOutcome,
} from "@shared/whatsappSmbMessageEchoes";
import {
  inboundProcessingLog,
  type InboundProcessingResult,
  type InboundProcessingSubState,
} from "@shared/inboundProcessing";
import { resolveWebchatConfiguredAwayReply } from "@shared/webchatReplyPolicy";
import {
  getWebchatInboundReplySettings,
  widgetSettingsForAiDispatch,
  type WebchatInboundReplySettings,
} from "./webchatInboundUserSettings";

type ForceChannelInput = Channel | string | undefined;

/** Simple greeting classification for business auto-reply (inlined so deploy has no extra module). */
type GreetingInboundKind = "none" | "pure" | "impatience";
const PURE_GREETING_RE =
  /^(hi|hello|hey|yo|sup|hola|good morning|good afternoon|good evening|gm|gn|howdy|greetings|good day)[\s!?.]*$/i;

function classifyGreetingInbound(text: string): GreetingInboundKind {
  const t = text.trim();
  if (!t || t.length > 120) return "none";
  const lower = t.toLowerCase();
  const greetingStem =
    /^(hi|hello|hey|good morning|good afternoon|good evening|yo|sup|hola|howdy|greetings|good day)\b/i;
  if (!greetingStem.test(lower)) return "none";
  if (/\?\?/.test(t)) return "impatience";
  if (/\?$/.test(t) && t.length <= 35) return "impatience";
  if (/!{2,}/.test(t) && t.length <= 40) return "impatience";
  if (PURE_GREETING_RE.test(t)) return "pure";
  return "none";
}

function nicheGreetingOpener(industryRaw: string | null | undefined): string {
  const i = (industryRaw || "").toLowerCase();
  if (
    i.includes("real estate") ||
    i.includes("real_estate") ||
    i.includes("realtor") ||
    i.includes("property")
  ) {
    return "Hi! Are you looking to buy or sell?";
  }
  if (i.includes("clinic") || i.includes("health") || i.includes("medical") || i.includes("dental")) {
    return "Hi! How can we help you today?";
  }
  if (i.includes("travel") || i.includes("tour")) {
    return "Hi! Where would you like to go?";
  }
  return "Hi! What can we help you with today?";
}

const LIGHT_GREETING_FOLLOWUP = "Hi again! How can I help?";
const IMPATIENCE_GREETING_REPLY = "Hey! Sorry about that — how can I help?";

const GREETING_ACTIVITY = {
  niche: "auto_greeting_niche",
  light: "auto_greeting_light",
  impatience: "auto_greeting_impatience",
} as const;

async function countMessagesInConversation(conversationId: string): Promise<number> {
  const [row] = await db
    .select({ c: sql<number>`count(*)::int` })
    .from(messagesTbl)
    .where(eq(messagesTbl.conversationId, conversationId));
  return Number(row?.c ?? 0);
}

function isUniqueExternalMessageViolation(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string; message?: string; detail?: string };
  if (e?.code !== "23505") return false;
  const joined = `${e.constraint || ""} ${e.message || ""} ${e.detail || ""}`;
  return joined.includes("messages_user_external_message_id_uq") || joined.includes("external_message_id");
}

function isWebchatVisitorIdentityViolation(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string; message?: string; detail?: string };
  if (e?.code !== "23505") return false;
  const joined = `${e.constraint || ""} ${e.message || ""} ${e.detail || ""}`;
  return joined.includes("contacts_user_id_webchat_id_uidx");
}

function logInboundDuplicateIgnored(provider: string, externalMessageId: string): void {
  console.log(
    JSON.stringify({
      tag: "[InboundDedup]",
      event: "duplicate_ignored",
      provider,
      external_message_id: externalMessageId,
    })
  );
}

function buildInboundResult(params: {
  success: boolean;
  contact: Contact | null;
  conversation: Conversation | null;
  message: Message | null;
  workflowState?: InboundProcessingSubState;
  chatbotState?: InboundProcessingSubState & { willFire: boolean };
  automationState?: InboundProcessingSubState;
  created?: Partial<InboundProcessingResult["created"]>;
  updated?: Partial<InboundProcessingResult["updated"]>;
  deduped?: boolean;
  channel: Channel;
  sourceEventId?: string | null;
  errors?: InboundProcessingResult["errors"];
  isNewConversation?: boolean;
  chatbotWillFire?: boolean;
  turnOwner?: InboundProcessingResult["turnOwner"];
  awayMessageWillFire?: boolean;
}): InboundProcessingResult {
  const chatbotWillFire = params.chatbotWillFire ?? params.chatbotState?.willFire ?? false;
  const result: InboundProcessingResult = {
    success: params.success,
    contact: params.contact,
    conversation: params.conversation,
    message: params.message,
    workflowState: params.workflowState || { status: "skipped", reason: "not_evaluated" },
    chatbotState: params.chatbotState || { status: "skipped", reason: "not_evaluated", willFire: chatbotWillFire },
    automationState: params.automationState || { status: "skipped", reason: "not_evaluated" },
    created: {
      contact: Boolean(params.created?.contact),
      conversation: Boolean(params.created?.conversation),
      message: Boolean(params.created?.message),
    },
    updated: {
      contact: Boolean(params.updated?.contact),
      conversation: Boolean(params.updated?.conversation),
      message: Boolean(params.updated?.message),
    },
    deduped: Boolean(params.deduped),
    channel: params.channel,
    sourceEventId: params.sourceEventId || null,
    errors: params.errors || [],
    isNewConversation: Boolean(params.isNewConversation),
    chatbotWillFire,
    turnOwner: params.turnOwner,
    awayMessageWillFire: Boolean(params.awayMessageWillFire),
  };
  if (!result.contact) inboundProcessingLog("missing_contact", { channel: params.channel, sourceEventId: result.sourceEventId });
  if (!result.conversation) inboundProcessingLog("missing_conversation", { channel: params.channel, sourceEventId: result.sourceEventId });
  if (!result.workflowState || !result.chatbotState || !result.automationState) {
    inboundProcessingLog("missing_state", { channel: params.channel, sourceEventId: result.sourceEventId });
  }
  if (result.workflowState.status === "skipped") {
    inboundProcessingLog("workflow_skipped", { channel: params.channel, sourceEventId: result.sourceEventId, reason: result.workflowState.reason || null });
  }
  if (result.automationState.status === "skipped") {
    inboundProcessingLog("automation_skipped", { channel: params.channel, sourceEventId: result.sourceEventId, reason: result.automationState.reason || null });
  }
  return result;
}

/** Inbox WhatsApp free-form: enforce ~23h from last inbound when DB stores a 24h ceiling (1h safety margin). */
const WHATSAPP_INBOX_CSW_BUFFER_MS = 60 * 60 * 1000;

const WHATSAPP_WINDOW_EXPIRED_MSG = userFacingReplyWindowBlockedMessageInbox("whatsapp");
const CALENDLY_CONTEXT_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;

/** Human-readable last-message preview for media messages. */
function mediaPreviewLabel(contentType?: string): string {
  switch (contentType) {
    case 'image':    return 'Photo';
    case 'video':    return 'Video';
    case 'audio':    return 'Audio';
    case 'document': return 'Document';
    default:         return 'Media';
  }
}

async function rememberCalendlyBookingContext(contact: Contact, context: {
  userId: string;
  contactId: string;
  conversationId: string;
  channel: Channel;
  token: string;
  calendlyUrls: string[];
}): Promise<void> {
  if (context.calendlyUrls.length === 0) return;
  const now = new Date();
  const customFields = ((contact.customFields as Record<string, unknown> | null) || {}) as Record<string, unknown>;
  const existing = Array.isArray(customFields._calendlyBookingContexts)
    ? customFields._calendlyBookingContexts.filter((raw) => {
        const item = raw as Record<string, unknown>;
        const sentAt = typeof item.bookingLinkSentAt === "string" ? Date.parse(item.bookingLinkSentAt) : 0;
        return sentAt > Date.now() - CALENDLY_CONTEXT_RETENTION_MS;
      })
    : [];
  const nextContext = {
    userId: context.userId,
    contactId: context.contactId,
    conversationId: context.conversationId,
    channel: context.channel,
    eventTypeUri: context.calendlyUrls[0] || null,
    trackingToken: context.token,
    bookingLinkSentAt: now.toISOString(),
    calendlyUrls: context.calendlyUrls.slice(0, 3),
  };
  await storage.updateContact(
    context.contactId,
    {
      customFields: {
        ...customFields,
        _calendlyBookingContexts: [nextContext, ...existing].slice(0, 10),
        _w3CalendlyBookingSentAt: now.toISOString(),
      },
    } as any,
    { skipAutomationHooks: true }
  );
  console.log(JSON.stringify({
    tag: "[CalendlyBookingContext]",
    event: "outbound_context_stored",
    userId: context.userId,
    contactId: context.contactId,
    conversationId: context.conversationId,
    channel: context.channel,
    calendlyUrlCount: context.calendlyUrls.length,
  }));
}

export interface SendMessageResult {
  success: boolean;
  messageId?: string;
  conversationId?: string;
  channel: Channel;
  externalMessageId?: string;
  error?: string;
  errorCode?: string;
  providerRejected?: boolean;
  fallbackUsed?: boolean;
}

export interface ChannelAdapter {
  send(params: {
    contactId: string;
    conversationId: string;
    content: string;
    contentType?: string;
    mediaUrl?: string;
    mediaFilename?: string;
    /** Optional rich payload for email (ignored by other adapters). */
    emailRich?: import("@shared/emailChannel").EmailRichSendPayload;
    sentByUserId?: string;
    userId?: string;
  }): Promise<{ success: boolean; externalMessageId?: string; error?: string; errorCode?: string; providerRejected?: boolean; messageId?: string; conversationId?: string }>;
  
  isAvailable(userId: string): Promise<boolean>;
}

class ChannelService {
  private adapters: Map<Channel, ChannelAdapter> = new Map();

  getPrimaryChannel(contact: Contact): Channel {
    if (contact.primaryChannelOverride) {
      const override = contact.primaryChannelOverride as Channel;
      // Only use the override if the contact actually has an identifier for that channel.
      // If the override points to a channel with no contact ID (e.g. override="facebook"
      // but facebookId is null), fall through to the natural channel so we don't send
      // to a dead-end and get "Contact X ID not found" errors.
      const channelIdField: Record<string, keyof Contact> = {
        whatsapp:  'whatsappId',
        instagram: 'instagramId',
        facebook:  'facebookId',
        sms:       'phone',
        telegram:  'telegramId',
        calendly:  'email',
        email:     'email',
      };
      const idField = channelIdField[override];
      const hasId = !idField || !!contact[idField];
      if (hasId) return override;
    }
    return (contact.lastIncomingChannel || contact.primaryChannel || 'whatsapp') as Channel;
  }

  getMessagingChannels(): Channel[] {
    return CHANNELS.filter(ch => CHANNEL_INFO[ch].isMessaging);
  }

  async getEnabledChannels(userId: string): Promise<Channel[]> {
    const settings = await storage.getChannelSettings(userId);
    const enabledChannels: Channel[] = ['whatsapp'];
    
    for (const setting of settings) {
      if (setting.isEnabled && setting.isConnected) {
        enabledChannels.push(setting.channel as Channel);
      }
    }
    
    return Array.from(new Set(enabledChannels));
  }

  async getFallbackChannels(userId: string): Promise<Channel[]> {
    const settings = await storage.getChannelSettings(userId);
    return settings
      .filter(s => s.fallbackEnabled && s.isConnected)
      .sort((a, b) => (a.fallbackPriority || 0) - (b.fallbackPriority || 0))
      .map(s => s.channel as Channel);
  }

  /** Sync checks only — used for delivery fallback so we never SMS/WhatsApp/etc. without identifiers. */
  private contactHasIdentifiersForChannel(contact: Contact, channel: Channel): boolean {
    if (channel === 'webchat') {
      return (
        contact.lastIncomingChannel === 'webchat' ||
        contact.primaryChannel === 'webchat' ||
        contact.source === 'webchat'
      );
    }
    if (channel === 'gohighlevel') return !!contact.ghlId;
    if (channel === 'email') return !!contact.email;
    const channelIdField: Partial<Record<Channel, keyof Contact>> = {
      whatsapp: 'whatsappId',
      instagram: 'instagramId',
      facebook: 'facebookId',
      sms: 'phone',
      telegram: 'telegramId',
      calendly: 'email',
      email: 'email',
    };
    const idField = channelIdField[channel];
    if (!idField) return true;
    return !!contact[idField];
  }

  /** Validates outbound-only constraints when the client forces a channel (no silent fallback). */
  private async validateForcedOutboundChannel(
    userId: string,
    contact: Contact,
    channel: Channel
  ): Promise<{ ok: true } | { ok: false; reason: string; code?: string }> {
    if (!CHANNEL_INFO[channel]?.isMessaging) {
      return { ok: false, reason: 'This channel cannot be used for outbound messaging' };
    }

    if (channel === 'webchat') {
      const {
        isWebchatConfiguredForWorkspace,
        evaluateWebchatStoredReplyGate,
        contactHasWebchatSessionSignals,
        readWebchatVisitorId,
      } = await import("./webchatSession");
      const {
        WEBCHAT_NOT_CONFIGURED_MESSAGE,
      } = await import("@shared/webchatSendErrors");

      const conv = await storage.getConversationByContactAndChannel(contact.id, 'webchat');

      if (!(await isWebchatConfiguredForWorkspace(userId))) {
        return {
          ok: false,
          reason: WEBCHAT_NOT_CONFIGURED_MESSAGE,
          code: "webchat_not_configured",
        };
      }

      if (!contactHasWebchatSessionSignals(contact, conv) && !readWebchatVisitorId(contact)) {
        return {
          ok: false,
          reason: 'This contact has no web chat session — cannot send on Web Chat',
          code: "webchat_session_inactive",
        };
      }

      const gate = await evaluateWebchatStoredReplyGate({
        workspaceUserId: userId,
        contact,
        conversation: conv ?? null,
      });
      if (!gate.ok) {
        return {
          ok: false,
          reason: gate.error,
          code: gate.code,
        };
      }
    } else if (channel === 'gohighlevel' && !contact.ghlId) {
      return { ok: false, reason: 'Contact has no CRM identifier — cannot send on this channel' };
    } else {
      const channelIdField: Partial<Record<Channel, keyof Contact>> = {
        whatsapp: 'whatsappId',
        instagram: 'instagramId',
        facebook: 'facebookId',
        sms: 'phone',
        telegram: 'telegramId',
        calendly: 'email',
        email: 'email',
      };
      const idField = channelIdField[channel];
      if (idField && !contact[idField]) {
        return { ok: false, reason: 'Contact has no identifier for this channel — choose another channel or update the contact' };
      }
    }

    if (channel !== 'webchat') {
      const enabled = await this.getEnabledChannels(userId);
      if (!enabled.includes(channel)) {
        return { ok: false, reason: `${CHANNEL_INFO[channel].label} is not connected for this workspace` };
      }
    }

    const adapter = this.adapters.get(channel);
    if (adapter) {
      const available = await adapter.isAvailable(userId);
      if (!available) {
        return { ok: false, reason: `${CHANNEL_INFO[channel].label} is not available — check connection settings` };
      }
    }

    return { ok: true };
  }

  /**
   * Inbox/contact free-form WhatsApp: block outside customer service window (23h effective vs 24h stored).
   * Does not apply to other channels or to internal callers that omit enforceWhatsAppCustomerServiceWindow.
   */
  private assertWhatsAppInboxCustomerServiceWindow(conversation: Conversation): {
    ok: true;
  } | {
    ok: false;
    reason: string;
  } {
    if (conversation.channel !== 'whatsapp') return { ok: true };
    const raw = conversation.windowExpiresAt;
    if (!raw) {
      return { ok: false, reason: 'no_window_expires_at' };
    }
    const expiresAtMs = new Date(raw).getTime();
    const freeFormDeadlineMs = expiresAtMs - WHATSAPP_INBOX_CSW_BUFFER_MS;
    if (Date.now() >= freeFormDeadlineMs) {
      return { ok: false, reason: 'outside_customer_service_window' };
    }
    return { ok: true };
  }

  async sendMessage(params: {
    userId: string;
    contactId: string;
    content?: string;
    contentType?: string;
    mediaUrl?: string;
    mediaType?: string;
    mediaFilename?: string;
    mediaStorageKey?: string;
    mediaMimeType?: string;
    mediaSize?: number;
    forceChannel?: ForceChannelInput;
    /** When true (e.g. inbox user picked a channel), validate availability and never delivery-fallback to another channel. */
    suppressFallback?: boolean;
    /** When true (Unified Inbox / POST /api/contacts/:id/send), block WhatsApp free-form outside CSW. */
    enforceWhatsAppCustomerServiceWindow?: boolean;
    templateVariables?: Record<string, any>;
    /** Optional email-rich payload (subject, html, to/cc, mailboxId, replyMode). */
    emailRich?: import("@shared/emailChannel").EmailRichSendPayload;
    sentByUserId?: string;
    generatedBy?: string;
    generationMeta?: Record<string, unknown>;
  }): Promise<SendMessageResult> {
 return runTrackedWork("server/channelService.ts:sendMessage", async () => {
    const {
      userId,
      contactId,
      contentType = 'text',
      mediaUrl,
      mediaType,
      mediaFilename,
      mediaStorageKey,
      mediaMimeType,
      mediaSize,
      forceChannel,
      suppressFallback,
      enforceWhatsAppCustomerServiceWindow,
      templateVariables,
      emailRich,
      sentByUserId,
      generatedBy,
      generationMeta,
    } = params;
    let content = params.content ?? '';

    if (!content && !mediaUrl && !emailRich?.htmlBody && !emailRich?.textBody) {
      return { success: false, channel: 'whatsapp', error: 'Message must have content or media' };
    }

    const contact = await storage.getContact(contactId);
    if (!contact) {
      return { success: false, channel: 'whatsapp', error: 'Contact not found' };
    }
    if (contact.userId !== userId) {
      return { success: false, channel: 'whatsapp', error: 'Contact not found' };
    }

    const rawForce = forceChannel;
    const trimmedForce =
      rawForce === undefined || rawForce === null
        ? ''
        : String(rawForce).trim();
    const explicitForce = trimmedForce.length > 0;

    let targetChannel: Channel;
    if (explicitForce) {
      if (!(CHANNELS as readonly string[]).includes(trimmedForce)) {
        return { success: false, channel: 'whatsapp', error: 'Invalid channel' };
      }
      targetChannel = trimmedForce as Channel;
    } else {
      targetChannel = this.getPrimaryChannel(contact);
    }

    // Native email: dedicated send path (creates its own message rows + Gmail API).
    if (targetChannel === 'email') {
      const { getPrimaryEmailMailbox } = await import('./emailChannel/mailboxStore');
      const { sendEmailViaMailbox } = await import('./emailChannel/sendService');
      const mailboxId = emailRich?.mailboxId || (await getPrimaryEmailMailbox(userId))?.id;
      if (!mailboxId) {
        return { success: false, channel: 'email', error: 'No connected email mailbox' };
      }
      const result = await sendEmailViaMailbox({
        workspaceUserId: userId,
        sentByUserId,
        generatedBy,
        generationMeta,
        contactId,
        mailboxId,
        content: content || emailRich?.textBody || '',
        rich: {
          ...(emailRich || { mailboxId }),
          mailboxId,
          replyMode: emailRich?.replyMode || (emailRich?.providerThreadId ? 'reply' : 'new'),
        },
      });

      if (
        result.success &&
        result.conversationId &&
        emailRich?.prospectOutreach === true &&
        (emailRich?.replyMode || "new") === "new"
      ) {
        try {
          const { markProspectOutreachSent } = await import(
            "./prospectImport/prospectIntelligenceService"
          );
          console.info(
            JSON.stringify({
              tag: "[ProspectOutreachLifecycle]",
              event: "send_succeeded",
              contactId,
              conversationId: result.conversationId,
              messageId: result.messageId || null,
            }),
          );
          await markProspectOutreachSent({
            contactId,
            conversationId: result.conversationId,
            messageId: result.messageId || null,
            source: "channelService.sendMessage",
          });
        } catch (err) {
          console.error("[ProspectOutreachLifecycle] mark sent failed", err);
        }
      } else if (emailRich?.prospectOutreach === true && !result.success) {
        console.info(
          JSON.stringify({
            tag: "[ProspectOutreachLifecycle]",
            event: "send_failed",
            contactId,
            reason: result.error || "send_failed",
          }),
        );
      }

      return {
        success: result.success,
        channel: 'email',
        messageId: result.messageId,
        conversationId: result.conversationId,
        error: result.error,
        externalMessageId: result.externalMessageId,
      };
    }

    const pinChannelNoFallback = explicitForce && suppressFallback === true;

    if (explicitForce) {
      const forced = trimmedForce as Channel;
      if (pinChannelNoFallback) {
        const gate = await this.validateForcedOutboundChannel(userId, contact, forced);
        if (!gate.ok) {
          console.warn(
            `[sendMessage] blocked contactId=${contactId} selectedChannel=${forced} reason=${gate.reason}`
          );
          return {
            success: false,
            channel: forced,
            error: gate.reason,
            errorCode: gate.code,
          };
        }
      }
      targetChannel = forced;
    }

    console.log(
      `[sendMessage] start contactId=${contactId} selectedChannel=${explicitForce ? targetChannel : '(auto)'} resolvedChannel=${targetChannel} suppressFallback=${pinChannelNoFallback}`
    );

    let conversation = await storage.getConversationByContactAndChannel(contactId, targetChannel);
    if (!conversation) {
      conversation = await storage.createConversation({
        userId,
        contactId,
        channel: targetChannel,
        status: 'open',
      });
      await subscriptionService.incrementConversationUsage(userId);
    }

    if (!insideCoordinatedSend()) {
      return coordinatedSend({ workspaceId:userId,contactId,channel:targetChannel,conversationId:conversation.id,actorId:sentByUserId,ai:generatedBy==="ai_brain",leaseId:typeof generationMeta?.leaseId==="string"?generationMeta.leaseId:undefined,payload:{content,contentType,mediaUrl,templateVariables,emailRich} },()=>this.sendMessage(params));
    }
    if (enforceWhatsAppCustomerServiceWindow === true && targetChannel === 'whatsapp') {
      const waWin = this.assertWhatsAppInboxCustomerServiceWindow(conversation);
      if (!waWin.ok) {
        console.warn(
          `[sendMessage] whatsapp_window_blocked contactId=${contactId} conversationId=${conversation.id} ` +
            `selectedChannel=${explicitForce ? targetChannel : '(auto)'} finalChannel=whatsapp ` +
            `windowExpiresAt=${conversation.windowExpiresAt ?? 'null'} reason=${waWin.reason}`
        );
        const preview = content || (mediaUrl ? mediaPreviewLabel(contentType) : "");
        const failed = await storage.createMessage({
          conversationId: conversation.id,
          contactId,
          userId,
          direction: "outbound",
          sentByUserId: sentByUserId || undefined,
          generatedBy: generatedBy || (sentByUserId ? "human" : undefined),
          content,
          contentType,
          mediaUrl,
          mediaType,
          mediaFilename,
          mediaStorageKey,
          mediaMimeType,
          mediaSize,
          status: "failed",
          errorMessage: WHATSAPP_WINDOW_EXPIRED_MSG,
          errorCode: "meta_reply_window",
        });
        await storage.updateConversation(conversation.id, {
          lastMessageAt: new Date(),
          lastMessagePreview: preview.substring(0, 100),
          lastMessageDirection: "outbound",
        });
        return {
          success: false,
          channel: "whatsapp",
          error: WHATSAPP_WINDOW_EXPIRED_MSG,
          messageId: failed.id,
        };
      }
    }

    const bookingContextToken = crypto.randomBytes(12).toString("hex");
    const calendlyLinks = sanitizeCalendlyBookingLinks(content);
    if (calendlyLinks.calendlyUrls.length > 0) {
      content = calendlyLinks.content;
      await rememberCalendlyBookingContext(contact, {
        userId,
        contactId,
        conversationId: conversation.id,
        channel: targetChannel,
        token: bookingContextToken,
        calendlyUrls: calendlyLinks.calendlyUrls,
      }).catch((err) =>
        console.warn(`[CalendlyBookingContext] store failed contactId=${contactId}: ${err instanceof Error ? err.message : String(err)}`)
      );
    }

    if (targetChannel === "webchat") {
      const {
        evaluateWebchatStoredReplyGate,
        isWebchatOutboundDuplicate,
      } = await import("./webchatSession");
      const storeGate = await evaluateWebchatStoredReplyGate({
        workspaceUserId: userId,
        contact,
        conversation,
      });
      if (!storeGate.ok) {
        return {
          success: false,
          channel: "webchat",
          error: storeGate.error,
          errorCode: storeGate.code,
        };
      }
      const recent = await storage.getMessages(conversation.id, 20);
      const origin = generatedBy || (sentByUserId ? "human" : null);
      const duplicate = recent.find((row) =>
        row.userId === userId &&
        row.contactId === contactId &&
        row.sentByUserId === (sentByUserId || null) &&
        (row.generatedBy || (row.sentByUserId ? "human" : null)) === origin &&
        isWebchatOutboundDuplicate({ candidate: row, content, mediaUrl }),
      );
      if (duplicate) {
        return {
          success: true,
          messageId: duplicate.id,
          channel: "webchat",
          externalMessageId: duplicate.externalMessageId || undefined,
        };
      }
    }

    const message = await storage.createMessage({
      conversationId: conversation.id,
      contactId,
      userId,
      direction: 'outbound',
      content,
      contentType,
      mediaUrl,
      mediaType,
      mediaFilename,
      mediaStorageKey,
      mediaMimeType,
      mediaSize,
      status: 'pending',
      sentByUserId: sentByUserId || undefined,
      generatedBy: generatedBy || (sentByUserId ? "human" : undefined),
      generationMeta: generationMeta || undefined,
      ...(templateVariables ? { templateVariables } : {}),
    });

    let sendResult: Awaited<ReturnType<ChannelService["dispatchMessage"]>>;
    try {
      sendResult = await this.dispatchMessage(userId, targetChannel, {
        contactId,
        conversationId: conversation.id,
        content,
        contentType,
        mediaUrl,
        mediaFilename,
        pendingOutboundMessageId: message.id,
      });
    } catch (error) {
      const errorCode = error instanceof InboxCoordinationError ? error.code : "dispatch_failed";
      if (targetChannel === "whatsapp") {
        // Persist only internal codes. Provider bodies, message text and credentials never belong in this log.
        const frames = error instanceof Error ? (error.stack || "").split("\n").flatMap(line => {
          const frame = /^    at .*[/\\]([\w.-]+\.(?:ts|js|cjs|mjs):[0-9]+:[0-9]+)\)?$/.exec(line)?.[1];
          return frame ? [frame] : [];
        }).slice(0, 8) : [];
        console.warn("[WhatsApp dispatch] stopped", {
          messageId: message.id, conversationId: conversation.id, userId,
          inboundMessageId: generationMeta?.source === "rge_whatsapp_ai_reply" ? generationMeta.inboundMessageId : undefined,
          errorCode, frames,
        });
      }
      await storage.updateMessage(message.id, {
        status: "failed",
        errorMessage: "Send stopped before completion",
        ...(targetChannel === "whatsapp" ? { errorCode } : {}),
      });
      throw error;
    }

    const preview = content || (mediaUrl ? mediaPreviewLabel(contentType) : '');

    if (sendResult.success) {
      console.log(
        `[sendMessage] success contactId=${contactId} finalChannel=${targetChannel} messageId=${message.id}`
      );
      console.log(`[Debug] Outgoing message sent — messageId: ${message.id}, conversationId: ${conversation.id}, channel: ${targetChannel}`);
      await storage.updateMessage(message.id, {
        status: 'sent',
        externalMessageId: sendResult.externalMessageId,
        sentAt: new Date(),
      });

      await storage.updateConversation(conversation.id, {
        lastMessageAt: new Date(),
        lastMessagePreview: preview.substring(0, 100),
        lastMessageDirection: 'outbound',
        ...((targetChannel === "webchat" &&
          (await import("./webchatSession")).webchatConversationShouldReopenOnOutbound(conversation))
          ? { status: "open" as const }
          : {}),
      });
      console.log(`[Debug] Conversation summary updated after outbound — conversationId: ${conversation.id}, preview: "${preview.substring(0, 60)}"`);

      await this.logActivity(userId, contactId, conversation.id, 'message', {
        direction: 'outbound',
        channel: targetChannel,
        messageId: message.id,
        preview: content.substring(0, 100),
      });

      const propertyApproval = isCoordinatedPropertyApproval({
        workspaceId: userId, contactId, conversationId: conversation.id, channel: targetChannel,
      }, sentByUserId);
      if (!propertyApproval) {
        await this.resolveHandoffIfActive(userId, contactId, conversation.id, "agent_outbound_message");
      }

      if (sentByUserId && !propertyApproval) {
        const { pauseAiControl } = await import("@shared/webchatAiPolicy");
        const { abortWebchatGeneration } = await import("./webchatGenerationAbort");
        abortWebchatGeneration(conversation.id);
        const latest = (await storage.getConversation(conversation.id)) || conversation;
        await storage.updateConversation(conversation.id, {
          aiControl: pauseAiControl({
            reason: "human_reply",
            actor: "user",
            userId: sentByUserId,
          }, latest.aiControl),
        });
        await this.logActivity(userId, contactId, conversation.id, "ai_paused", {
          reason: "human_reply",
          pausedByUserId: sentByUserId,
        });
      }

      void import("./automationNoReply").then(({ scheduleNoReplyJobsAfterTeamOutbound }) =>
        scheduleNoReplyJobsAfterTeamOutbound({
          userId,
          contactId,
          conversationId: conversation.id,
          channel: targetChannel,
        }).catch(() => {})
      );

      // Mirror outbound message to GHL if contact has a GHL ID (fire-and-forget)
      if (contact.ghlId) {
        import('./ghlSync').then(({ ghlSyncOutboundMessage }) => {
          ghlSyncOutboundMessage(userId, contact.ghlId!, content, targetChannel).catch(() => {});
        }).catch(() => {});
      }

      return {
        success: true,
        messageId: message.id,
        channel: targetChannel,
        externalMessageId: sendResult.externalMessageId,
      };
    }

    if (pinChannelNoFallback) {
      const rawErr = sendResult.error || "";
      const displayErr =
        targetChannel === "webchat"
          ? rawErr || WEBCHAT_DELIVERY_FAILED_MESSAGE
          : coerceReplyWindowErrorToUserMessage(targetChannel, rawErr || "Message delivery failed");
      const windowClass =
        targetChannel !== "webchat" &&
        !!rawErr &&
        (isMetaReplyWindowExpiredError(rawErr) || errorLooksLikeReplyWindowOrTemplateBlock(rawErr));
      const webchatCode =
        targetChannel === "webchat" ? webchatErrorCodeForMessage(displayErr) : undefined;
      await storage.updateMessage(message.id, {
        status: "failed",
        errorMessage: displayErr,
        ...(windowClass ? { errorCode: "meta_reply_window" as const } : sendResult.errorCode ? { errorCode: sendResult.errorCode } : {}),
        ...(webchatCode ? { errorCode: webchatCode } : {}),
      });
      console.warn(
        `[sendMessage] failed contactId=${contactId} finalChannel=${targetChannel} error=${sendResult.error || 'unknown'}`
      );
      return {
        success: false,
        messageId: message.id,
        channel: targetChannel,
        error: displayErr,
        errorCode: webchatCode || sendResult.errorCode,
        ...(sendResult.providerRejected ? { providerRejected: true } : {}),
      };
    }

    const fallbackChannels = await this.getFallbackChannels(userId);
    for (const fallbackChannel of fallbackChannels) {
      if (fallbackChannel === targetChannel) continue;
      if (!this.contactHasIdentifiersForChannel(contact, fallbackChannel)) continue;

      let fallbackConv = await storage.getConversationByContactAndChannel(contactId, fallbackChannel);
      if (!fallbackConv) {
        fallbackConv = await storage.createConversation({
          userId,
          contactId,
          channel: fallbackChannel,
          status: 'open',
        });
        await subscriptionService.incrementConversationUsage(userId);
      }

      const fallbackResult = await this.dispatchMessage(userId, fallbackChannel, {
        contactId,
        conversationId: fallbackConv.id,
        content,
        contentType,
        mediaUrl,
        mediaFilename,
      });

      if (fallbackResult.success) {
        console.log(
          `[sendMessage] success contactId=${contactId} finalChannel=${fallbackChannel} messageId=${message.id} (fallback from ${targetChannel})`
        );
        await storage.updateMessage(message.id, {
          status: 'sent',
          externalMessageId: fallbackResult.externalMessageId,
          sentAt: new Date(),
          sentViaFallback: true,
          fallbackChannel: fallbackChannel,
        });

        await storage.updateConversation(fallbackConv.id, {
          lastMessageAt: new Date(),
          lastMessagePreview: content.substring(0, 100),
          lastMessageDirection: 'outbound',
        });

        await this.logActivity(userId, contactId, fallbackConv.id, 'channel_switch', {
          from: targetChannel,
          to: fallbackChannel,
          reason: 'delivery_fallback',
        });

        await this.resolveHandoffIfActive(userId, contactId, fallbackConv.id, "agent_outbound_message");

        void import("./automationNoReply").then(({ scheduleNoReplyJobsAfterTeamOutbound }) =>
          scheduleNoReplyJobsAfterTeamOutbound({
            userId,
            contactId,
            conversationId: fallbackConv.id,
            channel: fallbackChannel,
          }).catch(() => {})
        );

        return {
          success: true,
          messageId: message.id,
          channel: fallbackChannel,
          externalMessageId: fallbackResult.externalMessageId,
          fallbackUsed: true,
        };
      }
    }

    await storage.updateMessage(message.id, {
      status: "failed",
      errorMessage: coerceReplyWindowErrorToUserMessage(
        targetChannel,
        sendResult.error || "Message delivery failed"
      ),
      ...(sendResult.error &&
      (isMetaReplyWindowExpiredError(sendResult.error) ||
        errorLooksLikeReplyWindowOrTemplateBlock(sendResult.error))
        ? { errorCode: "meta_reply_window" as const }
        : {}),
    });

    console.warn(
      `[sendMessage] failed contactId=${contactId} finalChannel=${targetChannel} error=${sendResult.error || "unknown"}`
    );

    return {
      success: false,
      messageId: message.id,
      channel: targetChannel,
      error: coerceReplyWindowErrorToUserMessage(targetChannel, sendResult.error || "Message delivery failed"),
    };

 });
}

  private async dispatchMessage(
    userId: string,
    channel: Channel,
    params: {
      contactId: string;
      conversationId: string;
      content: string;
      contentType?: string;
      mediaUrl?: string;
      mediaFilename?: string;
      pendingOutboundMessageId?: string;
    }
  ): Promise<{ success: boolean; externalMessageId?: string; error?: string; errorCode?: string; providerRejected?: boolean }> {
    const freshContact = await storage.getContact(params.contactId);
    if (!freshContact || freshContact.userId !== userId) return { success: false, error: "Contact not found" };
    const { contactHasDoNotContact } = await import("./automationSendGuard");
    const { isContactDurablySuppressed } = await import("./marketingCompliance/store");
    if (contactHasDoNotContact(freshContact).blocked || await isContactDurablySuppressed(freshContact, channel)) return { success: false, error: "Recipient opted out" };
    const adapter = this.adapters.get(channel);
    if (adapter) {
      const { pendingOutboundMessageId, ...outbound } = params;
      await beforeInboxProviderDispatch(pendingOutboundMessageId);
      return adapter.send(outbound);
    }

    return {
      success: true,
      externalMessageId: `sim_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    };
  }

  private async persistInboundMediaIfNeeded(p: {
    userId: string;
    channel: Channel;
    contentType: string;
    mediaUrl?: string;
    mediaFilename?: string;
    mediaStorageKey?: string | null;
    platformMediaId?: string;
    telegramMedia?: { botToken: string; fileId: string };
  }): Promise<{
    mediaUrl?: string;
    mediaFilename?: string;
    providerMediaUrl?: string | null;
    providerMediaId?: string | null;
    mediaMimeType?: string | null;
    mediaSize?: number | null;
    mediaStorageKey?: string | null;
    mediaStoredAt?: Date | null;
    mediaType?: string | null;
  }> {
    const rawMediaUrl = p.mediaUrl?.trim() || "";
    const rawProviderMediaId = p.platformMediaId?.trim() || "";
    const hasMedia = !!rawMediaUrl || !!rawProviderMediaId || !!p.telegramMedia?.fileId;
    if (
      !hasMedia ||
      p.contentType === "text" ||
      p.contentType === "form" ||
      p.contentType === "form_result" ||
      p.contentType === "buttons"
    ) {
      return {};
    }

    const mediaType =
      p.contentType === "image" ||
      p.contentType === "video" ||
      p.contentType === "audio" ||
      p.contentType === "document" ||
      p.contentType === "sticker"
        ? p.contentType
        : "document";

    if (rawMediaUrl && isAlreadyCanonicalPermanentUrl(rawMediaUrl)) {
      return {
        mediaUrl: rawMediaUrl,
        mediaFilename: p.mediaFilename,
        providerMediaUrl: null,
        providerMediaId: rawProviderMediaId || null,
        mediaType,
        mediaStorageKey: p.mediaStorageKey || undefined,
      };
    }

    let auth: PersistInboundMediaAuth = { kind: "public" };
    if (p.channel === "whatsapp" && rawProviderMediaId) {
      auth = { kind: "meta-whatsapp-user", userId: p.userId };
    } else if (p.channel === "facebook" || p.channel === "instagram") {
      const setting = await storage.getChannelSetting(p.userId, p.channel);
      const token = (setting?.config as { accessToken?: string } | null | undefined)?.accessToken;
      auth = token ? { kind: "meta-page-bearer", accessToken: token } : { kind: "public" };
    } else if (p.telegramMedia?.botToken && p.telegramMedia.fileId) {
      auth = { kind: "telegram", botToken: p.telegramMedia.botToken, fileId: p.telegramMedia.fileId };
    } else if ((p.channel === "whatsapp" || p.channel === "sms") && rawMediaUrl && /twilio\.com/i.test(rawMediaUrl)) {
      const url = new URL(rawMediaUrl);
      if (url.protocol !== "https:" || !/^api(?:\.[a-z0-9-]+)*\.twilio\.com$/i.test(url.hostname)) return {};
      const sms = p.channel === "sms" ? await storage.getChannelSetting(p.userId,"sms") : undefined;
      const cfg = sms?.config as {accountSid?:string; authToken?:string} | undefined;
      const user = await readTwilioProvider(p.userId);
      const accountSid = sms?.isConnected && sms.isEnabled ? cfg?.accountSid : user?.twilioAccountSid;
      const token = sms?.isConnected && sms.isEnabled ? cfg?.authToken : user?.twilioAuthToken;
      if (accountSid && token && url.pathname.includes("/Accounts/" + accountSid + "/")) {
        auth = {kind:"twilio-basic",accountSid,authToken:isEncrypted(token)?decryptCredential(token):token};
      }
    }

    const persisted = await persistInboundMedia({
      userId: p.userId,
      channel: p.channel,
      providerMediaUrl: rawMediaUrl || null,
      providerMediaId: rawProviderMediaId || p.telegramMedia?.fileId || null,
      mediaType,
      filename: p.mediaFilename || null,
      auth,
    });

    if (!persisted) {
      console.warn(
        JSON.stringify({
          tag: "[InboundMediaPersist]",
          event: "failed",
          userId: p.userId,
          channel: p.channel,
          hasProviderUrl: !!rawMediaUrl,
          hasProviderMediaId: !!rawProviderMediaId,
        })
      );
      return rawMediaUrl
        ? {
            mediaUrl: rawMediaUrl,
            mediaFilename: p.mediaFilename,
            providerMediaUrl: rawMediaUrl,
            providerMediaId: rawProviderMediaId || null,
            mediaType,
          }
        : {};
    }

    console.log(
      JSON.stringify({
        tag: "[InboundMediaPersist]",
        event: "stored",
        userId: p.userId,
        channel: p.channel,
        mediaStorageKey: persisted.mediaStorageKey,
        providerMediaId: persisted.providerMediaId,
      })
    );

    return {
      mediaUrl: persisted.mediaUrl,
      mediaFilename: persisted.mediaFilename ?? p.mediaFilename,
      providerMediaUrl: persisted.providerMediaUrl,
      providerMediaId: persisted.providerMediaId,
      mediaMimeType: persisted.mediaMimeType,
      mediaSize: persisted.mediaSize,
      mediaStorageKey: persisted.mediaStorageKey,
      mediaStoredAt: persisted.mediaStoredAt,
      mediaType,
    };
  }

  async processIncomingMessage(params: {
    userId: string;
    channel: Channel;
    channelContactId: string;
    channelAccountId?: string; // the business number/account that received the message (for multi-number isolation)
    contactName?: string;
    content: string;
    contentType?: string;
    mediaUrl?: string;
    mediaFilename?: string; // Actual filename for documents/attachments
    mediaStorageKey?: string | null;
    templateVariables?: Record<string, unknown>;
    platformMediaId?: string; // Platform-assigned media ID for proxy fetching (e.g. WhatsApp Meta mediaId)
    externalMessageId?: string;
    /** Telegram file_id + bot token — downloaded and stored like other channels */
    telegramMedia?: { botToken: string; fileId: string };
    /** Meta Messenger / IG attachment.type (image, video, …) — stored on messages.media_type when not superseded by persist */
    attachmentType?: string;
    /**
     * Calendly inbound: attach to this CRM contact when known (RGE W3 utm_content),
     * instead of creating a duplicate Calendly-only contact.
     */
    preferredContactId?: string;
    /** Commerce mirror on existing messaging threads — skips chatbot, keyword workflows, AI handoff, auto-reply. */
    inboundMode?: "commerce";
    whatsappReceipt?: import("./rgeWhatsAppOutbox").WhatsAppInboundReceipt;
    /** Public webchat attribution — e.g. agent page embed sets `agent_page`. */
    webchatLeadSource?: "agent_page" | "agent_page_embed" | "website";
    webchatPageContext?: import("@shared/webchatPageContext").WebchatPageContext;
    /** Server-resolved private Agent Page intake. Public Web Chat never supplies this. */
    agentPageForm?: { contact: Contact; conversation: Conversation; contactCreated: boolean; conversationCreated: boolean };
    preferredChatbotFlowId?: string;
    visitorLocale?: string;
    skipNewChatTrigger?: boolean;
    validatedPageRuleAction?: import("@shared/webchatPageRuleAction").TrustedPageRuleAction | null;
  }): Promise<InboundProcessingResult> {
    const inbound = params.channel === "telegram" && params.externalMessageId
      ? { ...params, externalMessageId: telegramInboundExternalId(params.channelContactId, params.externalMessageId) }
      : params;
    return runTrackedWork("inbound", () => withInboundEvent(inbound.userId, inbound.channel, inbound.externalMessageId, () => this.processIncomingMessageOnce(inbound)));
  }

  private async processIncomingMessageOnce(params: Parameters<ChannelService["processIncomingMessage"]>[0]): Promise<InboundProcessingResult> {
    const {
      userId,
      channel,
      content,
      contentType = "text",
      mediaUrl,
      mediaFilename,
      mediaStorageKey: inboundMediaStorageKey,
      templateVariables,
      platformMediaId,
      externalMessageId,
      channelAccountId,
      telegramMedia,
      attachmentType,
      preferredContactId,
      inboundMode,
      webchatLeadSource,
      webchatPageContext,
      agentPageForm,
      preferredChatbotFlowId,
      visitorLocale,
      skipNewChatTrigger,
      validatedPageRuleAction,
    } = params;
    const isCommerceInbound = inboundMode === "commerce";
    let { channelContactId, contactName } = params;
    const inboundErrors: InboundProcessingResult["errors"] = [];

    // Normalise phone-based identifiers to digits-only so "+923364127888" and
    // "923364127888" always resolve to the same contact record.
    if (channel === 'whatsapp' || channel === 'sms') {
      channelContactId = channelContactId.replace(/\D/g, '');
    }
    if (channel === 'calendly') {
      channelContactId = channelContactId.trim().toLowerCase();
    }

    console.log(`[Inbound] Webhook received — channel: ${channel}, from: ${channelContactId}, userId: ${userId}, messageId: ${externalMessageId}`);

    // Deduplicate: skip if this external message ID was already processed
    if (externalMessageId) {
      const existing = await storage.getMessageByUserExternalId(userId, externalMessageId, channel);
      if (existing) {
        logInboundDuplicateIgnored(channel, externalMessageId);
        // Return existing data so callers can still ACK 200 safely
        const conv = await storage.getConversation(existing.conversationId);
        const cont = await storage.getContact(existing.contactId);
        return buildInboundResult({
          success: Boolean(cont && conv),
          contact: cont || null,
          conversation: conv || null,
          message: existing,
          workflowState: { status: "skipped", reason: "deduped" },
          chatbotState: { status: "skipped", reason: "deduped", willFire: false },
          automationState: { status: "skipped", reason: "deduped" },
          deduped: true,
          channel,
          sourceEventId: externalMessageId,
          errors: cont && conv ? [] : [{ code: "dedupe_state_missing", message: "Existing message was found but contact or conversation could not be reloaded.", recoverable: true, stage: "dedupe" }],
        });
      }
    }

    console.log(`[Inbound] Channel identified: ${channel} — starting processIncomingMessage`);

    if (agentPageForm && (channel !== "webchat" || agentPageForm.contact.userId !== userId ||
      agentPageForm.conversation.userId !== userId || agentPageForm.conversation.contactId !== agentPageForm.contact.id ||
      agentPageForm.conversation.channel !== channel || agentPageForm.conversation.channelAccountId !== AGENT_PAGE_FORM_ACCOUNT)) {
      throw new Error("Invalid Agent Page form conversation");
    }
    let contact: Contact | undefined = agentPageForm?.contact;
    let contactCreated = agentPageForm?.contactCreated ?? false;

    if (channel === "calendly" && preferredContactId) {
      const pc = await storage.getContact(preferredContactId);
      if (pc && pc.userId === userId) {
        contact = pc;
        const em = channelContactId.trim().toLowerCase();
        const patch: Partial<Contact> = {
          lastIncomingChannel: channel,
          lastIncomingAt: new Date(),
        };
        if (em.includes("@") && (!pc.email || !String(pc.email).trim())) {
          patch.email = em;
        }
        await storage.updateContact(pc.id, patch);
        console.log(
          `[Inbox Worker] preferredContactId=${preferredContactId} for Calendly inbound (email hint=${em})`
        );
      } else {
        console.warn(`[Inbox Worker] preferredContactId invalid or wrong user — falling back to channel lookup`);
      }
    }

    if (!contact) {
      contact = await storage.getContactByChannelId(userId, channel, channelContactId);
    }
    
    if (!contact) {
      console.log(`[Inbox Worker] Contact not found for channelId=${channelContactId}, creating new contact`);
      const channelIdField = this.getChannelIdField(channel);
      const phoneFields =
        channel === "whatsapp" || channel === "sms" ? { phone: channelContactId as string } : {};
      const channelIdPatch =
        channel === "calendly"
          ? { email: channelContactId }
          : { [channelIdField]: channelContactId as string };
      const webchatCustomFields =
        channel === "webchat"
          ? (await import("@shared/agent/webchatLeadContext")).buildWebchatLeadCustomFields(
              webchatLeadSource,
              channelContactId,
            )
          : undefined;
      const webchatSourceDetails =
        channel === "webchat"
          ? (await import("@shared/webchatIdentityPromotion")).inboxOnlyWebchatSourceDetails({
              ...((await import("@shared/webchatContactLookup")).mergeWebchatVisitorSourceDetails(
                webchatLeadSource === "agent_page"
                  ? { leadSource: "Agent Page" }
                  : webchatLeadSource === "agent_page_embed"
                    ? { leadSource: "Embedded Agent Page" }
                    : {},
                channelContactId,
              )),
            })
          : undefined;
      const webchatDisplayName =
        channel === "webchat"
          ? (await import("@shared/agent/webchatLeadContext")).resolveWebchatVisitorDisplayName(
              webchatLeadSource,
            )
          : contactName || channelContactId;
      try {
        contact = await storage.createContact({
          userId,
          name: webchatDisplayName,
          ...phoneFields,
          ...channelIdPatch,
          primaryChannel: channel,
          lastIncomingChannel: channel,
          lastIncomingAt: new Date(),
          source: channel === "email" ? EMAIL_INBOX_IDENTITY_SOURCE : channel,
          ...(webchatCustomFields ? { customFields: webchatCustomFields } : {}),
          ...(webchatSourceDetails
            ? { sourceDetails: webchatSourceDetails }
            : channel === "email"
              ? { sourceDetails: inboxOnlySourceDetails() }
              : {}),
        });
        contactCreated = true;
        console.log(`[Inbox Worker] Contact created — contactId: ${contact.id}, name: "${contact.name}"`);
      } catch (err) {
        if (channel === "webchat" && isWebchatVisitorIdentityViolation(err)) {
          contact = await storage.getContactByChannelId(userId, channel, channelContactId);
        }
        if (!contact) throw err;
        console.log(`[Inbox Worker] Contact matched after identity race — contactId: ${contact.id}`);
      }

      if (contactCreated) {
        await this.logActivity(userId, contact.id, undefined, 'lead_created', {
          source: channel,
          channelContactId,
        });
      }
    } else if (!agentPageForm) {
      console.log(`[Inbox Worker] Contact matched — contactId: ${contact.id}, name: "${contact.name}"`);
      const { shouldPromoteProspectOnlyIdentity } = await import("@shared/contactCrmVisibility");
      if (shouldPromoteProspectOnlyIdentity({ contact, direction: "inbound" })) {
        const { promoteInboxIdentityToCrm } = await import("./emailChannel/contactMatch");
        contact = await promoteInboxIdentityToCrm(contact, channel === "email" ? "email" : "import");
      }
      const contactUpdates: Partial<Contact> = {
        lastIncomingChannel: channel,
        lastIncomingAt: new Date(),
        ...(channel === "calendly" && preferredContactId
          ? {}
          : { primaryChannel: channel }),
      };
      if (channel === "webchat") {
        const { buildWebchatLeadCustomFields } = await import("@shared/agent/webchatLeadContext");
        const { mergeWebchatVisitorSourceDetails } = await import("@shared/webchatContactLookup");
        contactUpdates.customFields = buildWebchatLeadCustomFields(
          webchatLeadSource,
          channelContactId,
          (contact.customFields as Record<string, unknown> | undefined) || {},
        );
        const sourceExtra: Record<string, unknown> = {};
        if (webchatLeadSource === "agent_page") sourceExtra.leadSource = "Agent Page";
        if (webchatLeadSource === "agent_page_embed") sourceExtra.leadSource = "Embedded Agent Page";
        contactUpdates.sourceDetails = mergeWebchatVisitorSourceDetails(
          (contact.sourceDetails as Record<string, unknown> | undefined) || {},
          channelContactId,
          sourceExtra,
        );
        const { lazyInboxOnlyDetailsForLegacyWebchat } = await import("@shared/webchatIdentityPromotion");
        const lazyInboxOnly = lazyInboxOnlyDetailsForLegacyWebchat({
          ...contact,
          sourceDetails: contactUpdates.sourceDetails,
          customFields: contactUpdates.customFields || contact.customFields,
        });
        if (lazyInboxOnly) contactUpdates.sourceDetails = lazyInboxOnly;
        if (!contact.webchatId) {
          contactUpdates.webchatId = channelContactId;
        }
      }
      // If this contact was matched via the phone fallback (whatsappId was null),
      // backfill the whatsappId now so subsequent inbound lookups hit the fast path.
      if(channel==='whatsapp'){
        const canonicalPhone=canonicalMatchedShopifyPhone(contact,channelContactId);
        if(canonicalPhone)contactUpdates.phone=canonicalPhone;
      }
      if (channel === 'whatsapp' && !contact.whatsappId) {
        contactUpdates.whatsappId = channelContactId;
        console.log(`[Inbox Worker] Backfilling whatsappId=${channelContactId} on contact ${contact.id} (matched via phone fallback)`);
      }
      await storage.updateContact(contact.id, contactUpdates);
    }

    if (channel === "webchat" && contact && !validatedPageRuleAction && !agentPageForm) {
      try {
        const { extractIdentityHints } = await import("@shared/agent/webchatLeadContext");
        const { acceptExtractedIdentity, collectValidatedIdentity } = await import(
          "@shared/webchatIdentityPromotion"
        );
        const hints = acceptExtractedIdentity(extractIdentityHints(content), { confidence: 0.8 });
        const incoming = collectValidatedIdentity(hints);
        if (incoming.email || incoming.phone || incoming.name) {
          const patch: Record<string, string> = {};
          if (incoming.email && !collectValidatedIdentity({ email: contact.email }).email) patch.email = incoming.email;
          if (incoming.phone && !collectValidatedIdentity({ phone: contact.phone }).phone) patch.phone = incoming.phone;
          if (incoming.name && !collectValidatedIdentity({ name: contact.name }).name) patch.name = incoming.name;
          if (Object.keys(patch).length) {
            const updated = await storage.updateContact(contact.id, patch, { expectedWorkspaceUserId: userId });
            if (updated) contact = updated;
          }
          const { maybePromoteWebchatVisitorIdentity } = await import("./webchatIdentityPromotionService");
          const promoted = await maybePromoteWebchatVisitorIdentity({
            userId,
            contactId: contact.id,
            identifiedFrom: "conversation_extraction",
          });
          if (promoted) contact = promoted;
        }
      } catch {
        /* extraction is best-effort and must not block inbound */
      }
    }
    if (agentPageForm?.contactCreated) {
      await this.logActivity(userId, contact.id, undefined, "lead_created", { source: AGENT_PAGE_FORM_ACCOUNT });
    }

    if (!contact) {
      return buildInboundResult({
        success: false,
        contact: null,
        conversation: null,
        message: null,
        channel,
        sourceEventId: externalMessageId || null,
        errors: [{ code: "contact_missing", message: "Contact missing after inbound resolve", recoverable: false, stage: "contact" }],
      });
    }
    const isOptOutRequest = (channel === "sms" && smsStopped(content)) || (channel === "sms" || channel === "whatsapp") && (await import("@shared/prospectEmailSuppression")).isProspectEmailUnsubscribeSignal({ body: content });
    if (isOptOutRequest) {
      const { suppressMarketingIdentity } = await import("./marketingCompliance/store");
      const { inboundStopIdentity } = await import("./marketingCompliance/policy");
      await suppressMarketingIdentity({ workspace: userId, ...inboundStopIdentity(channelContactId, contact.email), reason: "dnc", source: `${channel}_stop`, scope: "all" });
      contact = (await storage.getContact(contact.id)) || contact;
    }
    const inboundContactId = contact.id;

    // For WhatsApp/SMS with a channelAccountId (multi-number), isolate by destination number
    const acctId = (channel === 'whatsapp' || channel === 'sms') ? channelAccountId : undefined;
    let conversation = agentPageForm?.conversation ?? await storage.getConversationByContactAndChannel(contact.id, channel, acctId);
    let isNewConversation = agentPageForm?.conversationCreated ?? false;
    /** True when an awaited WhatsApp template re-engagement just reopened via inbound (clears awaiting state + optional toast). */
    let shouldNotifyReplyWindowReopened = false;
    if (!conversation) {
      console.log(`[Inbox Worker] No existing conversation, creating new one for contactId=${contact.id}, channel=${channel}, channelAccountId=${acctId}`);
      conversation = await storage.createConversation({
        userId,
        contactId: contact.id,
        channel,
        channelAccountId: acctId,
        status: 'open',
        windowActive: true,
        windowExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      });
      isNewConversation = true;
      console.log(`[Inbox Worker] Conversation created — conversationId: ${conversation.id}`);
    } else if (!agentPageForm) {
      console.log(`[Inbox Worker] Existing conversation found — conversationId: ${conversation.id}`);
      const priorRe = parseConversationReEngagement(conversation.reEngagement);
      shouldNotifyReplyWindowReopened = priorRe?.state === "template_sent_awaiting_reply";
      await storage.updateConversation(conversation.id, {
        windowActive: true,
        windowExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        ...(shouldNotifyReplyWindowReopened ? { reEngagement: {} } : {}),
      });
    }
    if (isNewConversation) await subscriptionService.incrementConversationUsage(userId);

    let persisted: {
      mediaUrl?: string;
      mediaFilename?: string;
      providerMediaUrl?: string | null;
      providerMediaId?: string | null;
      mediaMimeType?: string | null;
      mediaSize?: number | null;
      mediaStorageKey?: string | null;
      mediaStoredAt?: Date | null;
      mediaType?: string | null;
    } = {};
    try {
      persisted = await this.persistInboundMediaIfNeeded({
        userId,
        channel,
        contentType,
        mediaUrl,
        mediaFilename,
        mediaStorageKey: inboundMediaStorageKey,
        platformMediaId,
        telegramMedia,
      });
    } catch (err: unknown) {
      const messageText = (err as Error)?.message || String(err);
      console.warn("[Inbound] persistInboundMediaIfNeeded error:", messageText);
      inboundErrors.push({
        code: "media_persistence_failed",
        message: messageText,
        recoverable: true,
        stage: "media_persistence",
      });
    }

    const priorMessageCount = await countMessagesInConversation(conversation.id);

    const finalMediaUrl = persisted.mediaUrl ?? mediaUrl;
    const finalMediaFilename = persisted.mediaFilename ?? mediaFilename;

    const providerTime = params.whatsappReceipt?.receivedAtMs;
    const preferenceEventAt = channel === "whatsapp" && providerTime && Number.isFinite(providerTime) &&
      providerTime > 0 && providerTime <= Date.now() + 120_000 ? new Date(providerTime).toISOString() : undefined;
    let message: Message;
    try {
      message = await storage.createMessage({
        conversationId: conversation.id,
        contactId: contact.id,
        userId,
        direction: "inbound",
        content,
        contentType,
        mediaUrl: finalMediaUrl,
        mediaFilename: finalMediaFilename,
        platformMediaId,
        mediaType: persisted.mediaType ?? attachmentType ?? undefined,
        providerMediaUrl: persisted.providerMediaUrl ?? undefined,
        providerMediaId: persisted.providerMediaId ?? undefined,
        mediaMimeType: persisted.mediaMimeType ?? undefined,
        mediaSize: persisted.mediaSize ?? undefined,
        mediaStorageKey: persisted.mediaStorageKey ?? inboundMediaStorageKey ?? undefined,
        mediaStoredAt: persisted.mediaStoredAt ?? undefined,
        status: "delivered",
        externalMessageId,
        ...(preferenceEventAt ? { generationMeta: { preferenceEventAt } } : {}),
        ...(templateVariables ? { templateVariables } : {}),
      }, channel === "whatsapp" && !isCommerceInbound && params.whatsappReceipt
        ? { ...params.whatsappReceipt, first: isNewConversation } : undefined);
    } catch (err: unknown) {
      if (externalMessageId && isUniqueExternalMessageViolation(err)) {
        logInboundDuplicateIgnored(channel, externalMessageId);
        const existing = await storage.getMessageByUserExternalId(userId, externalMessageId, channel);
        if (existing) {
          const existingConversation = (await storage.getConversation(existing.conversationId)) || conversation;
          const existingContact = (await storage.getContact(existing.contactId)) || contact;
          return buildInboundResult({
            success: Boolean(existingContact && existingConversation),
            contact: existingContact || null,
            conversation: existingConversation || null,
            message: existing,
            workflowState: { status: "skipped", reason: "deduped_unique_race" },
            chatbotState: { status: "skipped", reason: "deduped_unique_race", willFire: false },
            automationState: { status: "skipped", reason: "deduped_unique_race" },
            deduped: true,
            channel,
            sourceEventId: externalMessageId,
            errors: existingContact && existingConversation ? [] : [{ code: "dedupe_state_missing", message: "Unique conflict resolved to an existing message, but contact or conversation could not be reloaded.", recoverable: true, stage: "dedupe_unique" }],
          });
        }
      }
      throw err;
    }

    if (channel === "email") {
      console.log(
        `[Inbound] DB write success — messageId: ${message.id}, conversationId: ${conversation.id}, contactId: ${contact.id}, channel=email, textLen=${(content || "").length}, textRedacted=true`,
      );
    } else {
      console.log(
        `[Inbound] DB write success — messageId: ${message.id}, conversationId: ${conversation.id}, contactId: ${contact.id}, preview: "${content.substring(0, 80)}"`,
      );
    }

    if (channel === "webchat" && contentType !== "form_result" && !agentPageForm) {
      const { syncWebchatContactIdentity } = await import("./webchatLeadService");
      contact = await syncWebchatContactIdentity({
        userId,
        contact,
        inboundText: content,
        channelContactId,
        leadSource: webchatLeadSource,
      });
      const { touchWebchatVisitorSession } = await import("./webchatSession");
      await touchWebchatVisitorSession(contact.id);
    }

    const latestInbound = {
      lastMessageAt: new Date(),
      lastMessagePreview: (content || (finalMediaUrl ? mediaPreviewLabel(contentType) : "")).substring(0, 100),
      lastMessageDirection: "inbound",
    };
    if (agentPageForm) {
      await db.update(conversations).set({
        ...latestInbound,
        unreadCount: sql`coalesce(${conversations.unreadCount}, 0) + 1`,
        updatedAt: new Date(),
      }).where(and(eq(conversations.id, conversation.id), eq(conversations.userId, userId)));
    } else {
      await storage.updateConversation(conversation.id, { ...latestInbound, unreadCount: (conversation.unreadCount || 0) + 1 });
    }
    if (channel === "email") {
      console.log(
        `[Inbound] Conversation/thread updated — conversationId: ${conversation.id}, unreadCount: ${(conversation.unreadCount || 0) + 1}, channel=email, textLen=${(content || "").length}, textRedacted=true`,
      );
    } else {
      console.log(
        `[Inbound] Conversation/thread updated — conversationId: ${conversation.id}, unreadCount: ${(conversation.unreadCount || 0) + 1}, preview: "${content.substring(0, 60)}"`,
      );
    }

    if (!isCommerceInbound) {
      const { incrementInboxNewActivity } = await import("./inboxNewActivity");
      const inboxNewActivityCount = await incrementInboxNewActivity(userId, 1);
      notifyUser(userId, {
        type: 'new_message',
        conversationId: conversation.id,
        contactId: contact.id,
        inboxNewActivityCount,
        ...(shouldNotifyReplyWindowReopened ? { replyWindowReopened: true } : {}),
      });
    }

    await this.logActivity(userId, contact.id, conversation.id, 'message', {
      direction: 'inbound',
      channel,
      preview: content.substring(0, 100),
    });

    if (isOptOutRequest) return buildInboundResult({
      success: true, contact, conversation, message, channel,
      sourceEventId: externalMessageId || null,
      workflowState: { status: "skipped", reason: "recipient_opt_out" },
      chatbotState: { status: "skipped", reason: "recipient_opt_out", willFire: false },
      automationState: { status: "skipped", reason: "recipient_opt_out" }, errors: [],
    });

    if (channel === "whatsapp" && fairHousingConcern(content) &&
        (await storage.getTemplateInstall(userId, RGE_TEMPLATE_ID))?.installStatus === "installed") {
      return buildInboundResult({
        success: true, contact, conversation, message, channel, isNewConversation,
        sourceEventId: externalMessageId || null,
        workflowState: { status: "skipped", reason: "fair_housing_request_not_applied" },
        chatbotState: { status: "skipped", reason: "fair_housing_request_not_applied", willFire: false },
        automationState: { status: "skipped", reason: "fair_housing_request_not_applied" }, errors: [],
      });
    }

    {
      const inboundTrimmed = (content || "").trim();
      const triggerSource = `channelService:${channel}`;
      if (isCommerceInbound) {
        void import("./buyerPreferenceService").then(({ debugLogBuyerPreference }) =>
          debugLogBuyerPreference("extraction_skipped", {
            contactId: inboundContactId,
            userId,
            triggerSource,
            reason: "commerce_inbound",
            channel,
            textLen: inboundTrimmed.length,
          }),
        );
      } else if (inboundTrimmed.length > 0 && inboundTrimmed.length < 12) {
        void import("./buyerPreferenceService").then(({ debugLogBuyerPreference }) =>
          debugLogBuyerPreference("extraction_skipped", {
            contactId: inboundContactId,
            userId,
            triggerSource,
            reason: "inbound_text_too_short",
            channel,
            textLen: inboundTrimmed.length,
            note: "channelService requires >= 12 chars (or media-only with empty text)",
          }),
        );
      } else {
        const { resolveSellerIntentForContact, shouldSkipBuyerPipelineForSellerLead } = await import(
          "./sellerPreferenceService"
        );
        const sellerIntent = resolveSellerIntentForContact(contact, inboundTrimmed);
        const skipBuyer = shouldSkipBuyerPipelineForSellerLead(sellerIntent);
        if (skipBuyer) {
          const { syncSellerPreferencesForInboundMessage } = await import("./sellerPreferenceService");
          await syncSellerPreferencesForInboundMessage({
            contact,
            inboundText: inboundTrimmed,
            conversationId: conversation.id,
            sellerIntent,
          }).catch(() => {});
        } else {
          const { processInboundBuyerPreferencesOnMessage } = await import("./buyerPreferenceService");
          await processInboundBuyerPreferencesOnMessage({
            userId,
            contact,
            conversationId: conversation.id,
            messageId: message.id,
            inboundText: content,
            triggerSource,
          }).catch((err) => {
            console.warn("[BuyerPreference] inbound sync failed", {
              contactId: inboundContactId,
              messageId: message.id,
              error: err instanceof Error ? err.message : String(err),
            });
          });
        }
        if (!skipBuyer && sellerIntent === "seller_and_buyer") {
          const { syncSellerPreferencesForInboundMessage } = await import("./sellerPreferenceService");
          await syncSellerPreferencesForInboundMessage({
            contact,
            inboundText: inboundTrimmed,
            conversationId: conversation.id,
            sellerIntent,
          }).catch(() => {});
        }
      }
    }

    if (isCommerceInbound || agentPageForm) {
      const reason = agentPageForm ? "agent_page_form_no_outbound" : "commerce_inbound";
      return buildInboundResult({
        success: true,
        contact,
        conversation,
        message,
        workflowState: { status: "skipped", reason },
        chatbotState: { status: "skipped", reason, willFire: false },
        automationState: { status: "skipped", reason },
        created: { contact: contactCreated, conversation: isNewConversation, message: true },
        updated: { contact: true, conversation: true, message: false },
        channel,
        sourceEventId: externalMessageId || null,
        errors: inboundErrors,
        isNewConversation,
        chatbotWillFire: false,
      });
    }

    // ── Human handoff (conversation-level) ───────────────────────────────────
    // Runs immediately on inbound message receipt so it can override any AI work
    // before auto-send gates or suggestion generation.
    let handoffTriggered = false;
    try {
      const aiSettings = await storage.getAiSettings(userId);
      const { aiService } = await import("./aiService");
      const handoff = await aiService.checkHandoffNeeded(content || "", aiSettings || undefined);
      if (handoff.shouldHandoff) {
        handoffTriggered = true;
        const keywords = (aiSettings?.handoffKeywords || ["call me", "human", "agent", "speak to someone"])
          .map((k) => String(k || "").trim())
          .filter(Boolean);
        const matchedKeyword =
          keywords.find((k) => matchesHandoffKeyword(content || "", [k])) || handoff.reason || "routing_assign_agent";

        console.info("[HANDOFF_TRIGGERED]", {
          contactId: contact.id,
          matchedKeyword,
          channel,
          ...(channel === "email"
            ? { textLen: (content || "").length, textRedacted: true }
            : { message: (content || "").slice(0, 500) }),
        });

        await this.startHumanHandoff(userId, contact.id, conversation.id, {
          matchedKeyword,
          ...(channel === "email"
            ? { textLen: (content || "").length, textRedacted: true }
            : { message: (content || "").slice(0, 500) }),
          reason: handoff.reason || "handoff_keyword_match",
        });
      }
    } catch (err: any) {
      console.warn("[HANDOFF_TRIGGERED] check failed", err?.message || err);
    }

    // Handoff means: stop all automated responses (AI, chatbot, auto-replies).
    // The conversation is effectively "Snoozed" and a human should take over.
    if (handoffTriggered) {
      void import("./automationNoReply").then(({ onInboundMessageForNoReplyTimers }) =>
        onInboundMessageForNoReplyTimers({
          userId,
          contactId: inboundContactId,
          conversationId: conversation.id,
          channel,
          reschedule: false,
        }).catch(() => {})
      );
      scheduleHubSpotAutoSync(userId, contact.id);
      return buildInboundResult({
        success: true,
        contact,
        conversation,
        message,
        workflowState: { status: "skipped", reason: "handoff_triggered" },
        chatbotState: { status: "skipped", reason: "handoff_triggered", willFire: false },
        automationState: { status: "skipped", reason: "handoff_triggered" },
        created: { contact: contactCreated, conversation: isNewConversation, message: true },
        updated: { contact: true, conversation: true, message: false },
        channel,
        sourceEventId: externalMessageId || null,
        errors: inboundErrors,
        isNewConversation,
        chatbotWillFire: false,
      });
    }

    await this.resolveHandoffIfActive(
      userId,
      contact.id,
      conversation.id,
      "customer_normal_message"
    );

    // Evaluate chatbot trigger once — used both to fire the flow and to let
    // callers gate their own outbound messages without an extra DB round-trip.
    if (!contact) {
      return buildInboundResult({
        success: false,
        contact: null,
        conversation: null,
        message: null,
        channel,
        sourceEventId: externalMessageId || null,
        errors: [{ code: "contact_missing", message: "Contact missing after inbound resolve", recoverable: false, stage: "contact" }],
      });
    }

    if (webchatPageContext && Object.keys(webchatPageContext).length > 0) {
      const neighborhoodFields = webchatPageContext.agentNeighborhoodName ? {
        customFields: {
          ...((contact.customFields as Record<string, unknown>) || {}),
          leadSource: `Agent Page · ${webchatPageContext.agentNeighborhoodName}`,
          agentNeighborhoodName: webchatPageContext.agentNeighborhoodName,
          agentNeighborhood: webchatPageContext.agentNeighborhood,
          leadSourceDetail: webchatPageContext.pageTitle,
          agentNeighborhoodUrl: webchatPageContext.latestUrl,
        },
      } : {};
      const merged = {
        ...((contact.webchatContext as Record<string, unknown>) || {}),
        ...webchatPageContext,
      };
      const updated = await storage.updateContact(
        contact.id,
        { webchatContext: merged, ...neighborhoodFields },
        { expectedWorkspaceUserId: userId, skipAutomationHooks: true },
      );
      if (updated) contact = updated;
    }

    if (channel === "webchat") {
      const existingAction = Boolean(
        contact.webchatContext &&
          typeof contact.webchatContext === "object" &&
          (contact.webchatContext as { pageAction?: unknown }).pageAction,
      );
      if (validatedPageRuleAction || existingAction) {
        const { bindPageRuleActionToInbound, stampWebchatPageAction } = await import(
          "@shared/webchatPageRuleAction"
        );
        const stamp = validatedPageRuleAction
          ? bindPageRuleActionToInbound(validatedPageRuleAction, message.id)
          : null;
        const stamped = stampWebchatPageAction(
          (contact.webchatContext as Record<string, unknown>) || {},
          stamp,
        );
        const updated = await storage.updateContact(
          contact.id,
          { webchatContext: stamped },
          { expectedWorkspaceUserId: userId, skipAutomationHooks: true },
        );
        if (updated) contact = updated;
      }
    }

    const { evaluateChatbotInboundArbitration, triggerChatbotFlows } = await import('./chatbotEngine');
    const bookingIntent =
      detectHighConfidenceBookingIntent(content) || detectSellerConsultationBookingIntent(content);
    const priorControl = (await import("@shared/webchatAiPolicy")).readConversationAiControl(conversation.aiControl);
    const { mergeConversationLanguage } = await import("@shared/conversationLanguage");
    const conversationLanguage = mergeConversationLanguage(
      priorControl.conversationLanguage,
      content,
      visitorLocale,
    );
    let skipApprovedAssetIntent = false;
    if (channel === "webchat" && !bookingIntent) {
      const { loadExplicitApprovedAssetSkipFlag } = await import("./marketingAssets/explicitAssetTurn");
      skipApprovedAssetIntent = await loadExplicitApprovedAssetSkipFlag({
        userId,
        inboundText: content,
        locale: conversationLanguage,
      });
    }
    const chatbotCtx = {
      userId,
      contactId: contact.id,
      conversationId: conversation.id,
      channel,
      message: content,
      isNewConversation,
      preferredFlowId: isNewConversation ? preferredChatbotFlowId : undefined,
      skipNewChatTrigger: skipNewChatTrigger === true,
      skipBookingIntent: bookingIntent,
      skipApprovedAssetIntent,
      awaitExecution: true,
      sourceEventId: externalMessageId || message.id,
      inboundMessageId: message.id,
      locale: conversationLanguage,
    };
    const chatbotArb = await evaluateChatbotInboundArbitration(chatbotCtx);
    const chatbotResult = bookingIntent
      ? { triggered: false, visitorFacing: false, reason: "booking_fast_path_priority" as const }
      : skipApprovedAssetIntent
        ? { triggered: false, visitorFacing: false, reason: "approved_asset_request_priority" as const }
        : await triggerChatbotFlows(chatbotCtx);
    const { decideWebchatTurnOwner } = await import("@shared/webchatTurnOwner");
    const turn = decideWebchatTurnOwner({
      bookingIntent,
      chatbot: chatbotResult,
    });
    const chatbotWillFire = turn.chatbotOwnsReply;
    const latestForTurn = (await storage.getConversation(conversation.id)) || conversation;
    const { readConversationAiControl } = await import("@shared/webchatAiPolicy");
    const turnControl = readConversationAiControl(latestForTurn.aiControl);
    let nextJourney = turnControl.activeJourney;
    if (channel === "webchat") {
      const {
        applyCompareJourneyInbound,
        applyJourneyInbound,
        markJourneyStatus,
        readActiveJourney,
        resolveCurrentTurnJourney,
        startFindSolutionJourney,
        startPricingCompareJourney,
        startPricingSavingsJourney,
      } = await import("@shared/webchatActiveJourney");
      const { detectSavingsIntentChange, extractSavingsSlots } = await import("@shared/webchatSavingsJourney");
      const {
        detectPricingCompareIntentChange,
        detectSavingsFollowUpFromCompare,
      } = await import("@shared/webchatPricingCompare");
      const visitorId = String(contact.webchatId || channelContactId || "");
      const { resolveCurrentTurnStructuredAskIntent } = await import("@shared/chatbotAskQuestion");
      const latestContactForJourney = (await storage.getContact(contact.id)) || contact;
      const askJourney = resolveCurrentTurnStructuredAskIntent({
        customFields: latestContactForJourney.customFields, inboundMessageId: message.id,
        sourceEventId: externalMessageId,
      });

      if (validatedPageRuleAction?.kind === "calculate_savings") {
        nextJourney = startPricingSavingsJourney({
          userId,
          visitorId,
          conversationId: conversation.id,
          ruleKey: validatedPageRuleAction.ruleKey,
          actionIndex: validatedPageRuleAction.actionIndex,
          originInboundId: message.id,
          locale: conversationLanguage,
        });
        if (chatbotWillFire || bookingIntent) {
          const active = readActiveJourney(nextJourney);
          if (active) nextJourney = markJourneyStatus(active, "paused");
        }
      } else if (
        validatedPageRuleAction?.kind === "compare_plans" ||
        validatedPageRuleAction?.kind === "features_pricing"
      ) {
        nextJourney = startPricingCompareJourney({
          userId,
          visitorId,
          conversationId: conversation.id,
          ruleKey: validatedPageRuleAction.ruleKey,
          actionIndex: validatedPageRuleAction.actionIndex,
          originInboundId: message.id,
          locale: conversationLanguage,
        });
        if (chatbotWillFire || bookingIntent) {
          const active = readActiveJourney(nextJourney);
          if (active) nextJourney = markJourneyStatus(active, "paused");
        }
      } else if (validatedPageRuleAction?.kind === "find_solution" ||
        (askJourney.trusted && askJourney.kind === "find_solution")) {
        nextJourney = startFindSolutionJourney({
          userId, visitorId, conversationId: conversation.id,
          ruleKey: validatedPageRuleAction?.ruleKey || "structured_ask:visitor_intent",
          actionIndex: validatedPageRuleAction?.actionIndex ?? 0,
          originInboundId: message.id, locale: conversationLanguage,
        });
        // The initiating chatbot may deliver the qualification question itself.
        // Ownership still suppresses AI on this turn, without losing the next answer.
        if (bookingIntent) {
          const solution = readActiveJourney(nextJourney);
          if (solution) nextJourney = markJourneyStatus(solution, "paused");
        }
      } else if (validatedPageRuleAction) {
        const existing = readActiveJourney(turnControl.activeJourney);
        if (existing) nextJourney = markJourneyStatus(existing, "paused");
      } else {
        const existing = readActiveJourney(turnControl.activeJourney);
        const current = resolveCurrentTurnJourney({
          journey: existing,
          userId,
          visitorId,
          conversationId: conversation.id,
          inboundMessageId: message.id,
        });
        if (existing && current.trusted) {
          if (chatbotWillFire || bookingIntent) {
            nextJourney = markJourneyStatus(existing, "paused");
          } else if (existing.kind === "pricing_savings") {
            if (detectSavingsIntentChange(content)) {
              nextJourney = markJourneyStatus(existing, "paused");
            } else {
              nextJourney = applyJourneyInbound({
                journey: existing,
                inboundMessageId: message.id,
                extracted: extractSavingsSlots(content),
              }).journey;
            }
          } else if (existing.kind === "pricing_compare") {
            if (detectPricingCompareIntentChange(content)) {
              nextJourney = markJourneyStatus(existing, "paused");
            } else if (detectSavingsFollowUpFromCompare(content)) {
              nextJourney = startPricingSavingsJourney({
                userId,
                visitorId,
                conversationId: conversation.id,
                ruleKey: existing.ruleKey,
                actionIndex: existing.actionIndex,
                originInboundId: message.id,
                locale: conversationLanguage || existing.locale,
              });
            } else {
              nextJourney = applyCompareJourneyInbound({
                journey: existing,
                inboundMessageId: message.id,
              }).journey;
            }
          }
        } else if (existing && !current.trusted) {
          nextJourney = existing;
        }
      }
    }
    await storage.updateConversation(conversation.id, {
      aiControl: {
        ...turnControl,
        lastTurnOwner: turn.owner,
        conversationLanguage,
        activeJourney: nextJourney,
      },
    });
    console.info("[INBOUND_AUTOMATION]", {
      tag: "channel_inbound",
      conversationId: conversation.id,
      contactId: contact.id,
      flowMatched: chatbotArb.flowMatched,
      bookingIntent,
      chatbotWillFire,
      turnOwner: turn.owner,
      aiAutoSuppressed: chatbotWillFire,
      reason: bookingIntent
        ? "booking_fast_path_priority"
        : skipApprovedAssetIntent
          ? "approved_asset_request_priority"
          : chatbotResult.reason || chatbotArb.reason,
    });

    if (bookingIntent) {
      void import("./bookingFastPath").then(({ queueBookingFastPathReply }) =>
        queueBookingFastPathReply({
          userId,
          contact,
          conversation,
          inboundText: content,
          messageId: message.id,
          messageAt: message.createdAt ?? new Date(),
          channel,
        }),
      );
    }

    // ── Away reply (optional) and AI Brain are independent ───────────────────
    // Chatbot ownership still suppresses both. "No away reply configured" only
    // means do not send a static away message — it must not skip AI Auto.
    let awayMessageWillFire = false;
    let awayConfigured = false;
    if (!chatbotWillFire) {
      let inboundSettings: WebchatInboundReplySettings | undefined;
      if (channel === "webchat") {
        try {
          inboundSettings = await getWebchatInboundReplySettings(userId);
        } catch {
          console.error("[AIAutoReply]", {
            evaluated: true,
            outcome: "failure",
            errorClass: "settings_exception",
            outboundPersisted: false,
            publicPollingEligible: false,
          });
        }
        awayConfigured = Boolean(
          inboundSettings?.businessHoursEnabled && inboundSettings?.awayMessageEnabled,
        );
        awayMessageWillFire = Boolean(
          inboundSettings && resolveWebchatConfiguredAwayReply(inboundSettings).send,
        );
        console.info("[AwayReply]", {
          configured: awayConfigured,
          willSend: awayMessageWillFire,
          chatbotOwns: false,
        });
      }
      this._scheduleAutoReply({
        userId,
        contact,
        conversation,
        channel,
        inboundContent: content,
        priorMessageCount,
      }).catch((err: Error) => console.error("[AwayReply] Scheduling error:", err.message));
      if (channel === "webchat") {
        try {
          const { dispatchWebchatInboundAi } = await import("./webchatInboundReplyDispatch");
          await dispatchWebchatInboundAi({
            userId,
            contact,
            conversation,
            inboundMessageId: message.id,
            inboundText: content,
            contentType,
            channel,
            chatbotOwnsReply: chatbotWillFire,
            turnOwner: turn.owner,
            awayConfigured,
            awayReplyWillSend: awayMessageWillFire,
            widgetSettings: widgetSettingsForAiDispatch(inboundSettings?.widgetSettings),
          });
        } catch {
          console.error("[AIAutoReply]", {
            evaluated: true,
            outcome: "failure",
            errorClass: "dispatch_exception",
            outboundPersisted: false,
            publicPollingEligible: false,
          });
        }
      }
    } else {
      console.info("[AwayReply]", { configured: false, willSend: false, chatbotOwns: true });
      console.info("[AIAutoReply]", {
        evaluate: false,
        reason: "chatbot_owns",
        chatbotOwns: true,
        awayConfigured: false,
        awayWillSend: false,
      });
    }

    void import("./automationNoReply").then(({ onInboundMessageForNoReplyTimers }) =>
      onInboundMessageForNoReplyTimers({
        userId,
        contactId: contact.id,
        conversationId: conversation.id,
        channel,
        reschedule: true,
      }).catch(() => {})
    );

    scheduleHubSpotAutoSync(userId, contact.id);
    return buildInboundResult({
      success: true,
      contact,
      conversation,
      message,
      workflowState: { status: "processed", reason: isNewConversation ? "new_conversation_and_keyword_dispatchers_available" : "keyword_dispatcher_available" },
      chatbotState: { status: "processed", reason: chatbotArb.reason, willFire: chatbotWillFire },
      automationState: {
        status: "processed",
        reason: chatbotWillFire ? "chatbot_matched_auto_reply_suppressed" : "auto_reply_and_no_reply_timer_evaluated",
        details: {
          noReplyTimersNotified: true,
          hubspotSyncScheduled: true,
          mediaPersistenceFailed: inboundErrors.some((e) => e.code === "media_persistence_failed"),
        },
      },
      created: { contact: contactCreated, conversation: isNewConversation, message: true },
      updated: { contact: true, conversation: true, message: false },
      channel,
      sourceEventId: externalMessageId || null,
      errors: inboundErrors,
      isNewConversation,
      chatbotWillFire,
      turnOwner: turn.owner,
      awayMessageWillFire,
    });
  }

  private async _scheduleAutoReply(params: {
    userId: string;
    contact: Contact;
    conversation: Conversation;
    channel: Channel;
    inboundContent: string;
    /** Message rows in this conversation before the current inbound was inserted */
    priorMessageCount: number;
  }): Promise<void> {
    return runTrackedWork("delayed-auto-reply", async () => {
    const { userId, contact, conversation, channel, inboundContent, priorMessageCount } = params;

    try {
      const user = await storage.getUser(userId);
      if (!user) return;

      let shouldReply = false;
      let replyText = "";
      let source: "away_message" | "auto_reply" | null = null;
      let greetingActivityToLog: string | null = null;

      // 1. Away message (outside business hours) takes priority — unchanged copy path
      if (user.businessHoursEnabled && user.awayMessageEnabled) {
        const away = resolveWebchatConfiguredAwayReply(user);
        if (channel === "webchat") {
          if (away.send) {
            shouldReply = true;
            replyText = away.text;
            source = "away_message";
          }
        } else {
          const now = new Date();
          const tz = user.timezone || "America/New_York";
          const local = new Date(now.toLocaleString("en-US", { timeZone: tz }));
          const day = local.getDay();
          const time = local.toTimeString().slice(0, 5); // "HH:mm"
          const days = (user.businessDays as number[]) || [1, 2, 3, 4, 5];
          const start = user.businessHoursStart || "09:00";
          const end = user.businessHoursEnd || "17:00";

          if (!days.includes(day) || time < start || time > end) {
            shouldReply = true;
            replyText =
              user.awayMessage ||
              "Thanks for reaching out! We're currently away but will respond as soon as we're back.";
            source = "away_message";
          }
        }
      }

      // Website Chat never sends an implicit identity prompt or greeting fallback.
      // Remaining CRM auto-reply (greetings / legacy autoReplyMessage) is WhatsApp-oriented.
      if (channel === "webchat") {
        if (!shouldReply || !replyText || !source) {
          console.info("[AwayReply]", {
            configured: Boolean(user.businessHoursEnabled && user.awayMessageEnabled),
            willSend: false,
            sent: false,
            reason: "not_configured",
          });
          return;
        }
      } else {
      // 2. Always-on auto-reply — greeting-aware when inbound looks like a simple greeting
      if (!shouldReply && user.autoReplyEnabled) {
        const trimmed = (inboundContent || "").trim();
        const gKind = classifyGreetingInbound(trimmed);

        if (trimmed && gKind !== "none") {
          const events = await storage.getActivityEvents(contact.id, 300);
          const cid = conversation.id;
          const hasEvt = (t: string) =>
            events.some((e) => e.conversationId === cid && e.eventType === t);

          if (gKind === "impatience" && !hasEvt(GREETING_ACTIVITY.impatience)) {
            shouldReply = true;
            replyText = IMPATIENCE_GREETING_REPLY;
            source = "auto_reply";
            greetingActivityToLog = GREETING_ACTIVITY.impatience;
          } else if (gKind === "pure") {
            if (priorMessageCount === 0 && !hasEvt(GREETING_ACTIVITY.niche)) {
              const bk = await storage.getAiBusinessKnowledge(userId);
              shouldReply = true;
              replyText = nicheGreetingOpener(bk?.industry);
              source = "auto_reply";
              greetingActivityToLog = GREETING_ACTIVITY.niche;
            } else if (priorMessageCount > 0 && !hasEvt(GREETING_ACTIVITY.light)) {
              shouldReply = true;
              replyText = LIGHT_GREETING_FOLLOWUP;
              source = "auto_reply";
              greetingActivityToLog = GREETING_ACTIVITY.light;
            }
          }
        }

        // Non-greeting inbound: keep legacy auto-reply body
        if (!shouldReply && classifyGreetingInbound(trimmed) === "none") {
          shouldReply = true;
          replyText =
            user.autoReplyMessage || "Thanks for your message! We'll get back to you shortly.";
          source = "auto_reply";
        }
      }
      }

      if (!shouldReply || !replyText || !source) {
        if (!user.businessHoursEnabled && !user.autoReplyEnabled) {
          console.log(
            `[AutoReply] Skipped — disabled (autoReplyEnabled=false, businessHoursEnabled=false) userId=${userId} channel=${channel}`
          );
        } else if (!user.autoReplyEnabled && !(user.businessHoursEnabled && user.awayMessageEnabled)) {
          console.log(`[AutoReply] Skipped — no rule matched userId=${userId} channel=${channel}`);
        } else if (user.autoReplyEnabled && classifyGreetingInbound((inboundContent || "").trim()) !== "none") {
          console.log(
            `[AutoReply] Skipped — greeting already handled or capped conversationId=${conversation.id}`
          );
        }
        return;
      }

      const delayMs = (user.autoReplyDelay || 0) * 1000;
      const self = this;
      const activityAfterSend = greetingActivityToLog;

      await new Promise<void>(resolve => {
      setTimeout(async () => {
        try {
          const replyLog = source === "away_message" ? "[AwayReply]" : "[AutoReply]";
          console.log(
            `${replyLog} Sending (${source}) — userId=${userId} channel=${channel} contactId=${contact.id} conversationId=${conversation.id}`
          );
          const result = await self.sendMessage({
            userId,
            contactId: contact.id,
            content: replyText,
            forceChannel: channel,
          });
          if (result.success) {
            console.log(
              `${replyLog} Sent (${source}) via ${channel} conversationId=${conversation.id}`
            );
            if (activityAfterSend) {
              await self.logActivity(userId, contact.id, conversation.id, activityAfterSend, {
                kind: activityAfterSend,
              });
            }
          } else {
            console.error(`${replyLog} Send failed (${source}) via ${channel}: ${result.error}`);
          }
        } catch (err) {
          console.error(`${source === "away_message" ? "[AwayReply]" : "[AutoReply]"} Send error:`, err);
        } finally { resolve(); }
      }, delayMs);
      });
    } catch (err) {
      console.error("[AwayReply] _scheduleAutoReply error:", err);
    }
    });
  }

  private getChannelIdField(channel: Channel): string {
    switch (channel) {
      case 'whatsapp': return 'whatsappId';
      case 'instagram': return 'instagramId';
      case 'facebook': return 'facebookId';
      case 'telegram': return 'telegramId';
      case 'calendly': return 'email';
      case 'shopify': return 'email';
      case 'email': return 'email';
      case 'webchat': return 'webchatId';
      default: return 'phone';
    }
  }

  /**
   * Persist a Coexistence WhatsApp Business App outbound echo as an Inbox outbound message.
   * Dedupes on (userId, externalMessageId). Does not treat the customer `to` as inbound.
   */
  async persistWhatsAppBusinessAppOutboundEcho(params: {
    userId: string;
    phoneNumberId: string;
    echo: ParsedSmbMessageEcho;
  }): Promise<{
    outcome: WhatsAppSmbEchoPersistOutcome;
    reason?: string;
    messageId?: string;
    conversationId?: string;
    contactId?: string;
  }> {
    const { userId, phoneNumberId, echo } = params;

    if (echo.action === "skip") {
      return { outcome: "skipped", reason: echo.skipReason || "unsupported_echo_type" };
    }

    if (echo.action === "edit" || echo.action === "revoke") {
      const originalId = echo.originalMessageId;
      const revoke = echo.action === "revoke";
      if (!originalId) return { outcome: "skipped", reason: "missing_original_message_id" };
      if (revoke) logWhatsAppRevocation("revoke_received", userId, originalId);
      const result = await applyWhatsAppMessageMutation({
        userId,
        originalId,
        revoke,
        edit: {
          content: echo.content,
          contentType: echo.contentType,
          ...(echo.mediaId ? { platformMediaId: echo.mediaId } : {}),
          ...(echo.mediaFilename ? { mediaFilename: echo.mediaFilename } : {}),
        },
        preview: (echo.content || mediaPreviewLabel(echo.contentType)).slice(0, 100),
      });
      if (result.outcome === "not_found") {
        if (revoke) logWhatsAppRevocation("original_not_found", userId, originalId);
        return { outcome: "skipped", reason: `${echo.action}_original_not_found` };
      }
      const { original } = result;
      if (result.outcome === "duplicate") {
        logWhatsAppRevocation("duplicate_event", userId, originalId);
        return { outcome: "deduped", reason: "already_revoked" };
      }
      if (revoke) logWhatsAppRevocation("revocation_applied", userId, originalId);
      notifyUser(userId, {
        type: "message_content_changed",
        messageId: original.id,
        conversationId: original.conversationId,
        contactId: original.contactId,
        revoked: revoke,
        aiEpoch: result.aiEpoch,
      });
      return {
        outcome: revoke ? "revoked" : "edited",
        messageId: original.id,
        conversationId: original.conversationId,
        contactId: original.contactId,
      };
    }

    const customerPhone = String(echo.to || "").replace(/\D/g, "");
    if (!customerPhone) {
      return { outcome: "skipped", reason: "missing_customer_phone" };
    }
    const occurredAt = smbEchoTimestampToDate(echo.timestamp);

    if (echo.id) {
      const existing = await storage.getMessageByUserExternalId(userId, echo.id);
      if (existing) {
        return {
          outcome: "deduped",
          reason: "external_message_id",
          messageId: existing.id,
          conversationId: existing.conversationId,
          contactId: existing.contactId,
        };
      }
    }

    let contact = await storage.getContactByChannelId(userId, "whatsapp", customerPhone);
    if (!contact) {
      contact = await storage.createContact({
        userId,
        name: customerPhone,
        phone: customerPhone,
        whatsappId: customerPhone,
        primaryChannel: "whatsapp",
        source: "whatsapp",
      });
    } else if (!contact.whatsappId) {
      await storage.updateContact(contact.id, { whatsappId: customerPhone });
      contact = (await storage.getContact(contact.id)) || contact;
    }

    let conversation = await storage.getConversationByContactAndChannel(
      contact.id,
      "whatsapp",
      phoneNumberId,
    );
    if (!conversation) {
      conversation = await storage.createConversation({
        userId,
        contactId: contact.id,
        channel: "whatsapp",
        channelAccountId: phoneNumberId,
        status: "open",
      });
      await subscriptionService.incrementConversationUsage(userId);
    }

    let persistedMedia: {
      mediaUrl?: string;
      mediaFilename?: string;
      providerMediaId?: string | null;
      mediaMimeType?: string | null;
      mediaSize?: number | null;
      mediaStorageKey?: string | null;
      mediaStoredAt?: Date | null;
      mediaType?: string | null;
    } = {};
    if (echo.mediaId) {
      try {
        persistedMedia = await this.persistInboundMediaIfNeeded({
          userId,
          channel: "whatsapp",
          contentType: echo.contentType,
          platformMediaId: echo.mediaId,
          mediaFilename: echo.mediaFilename,
        });
      } catch (err: unknown) {
        console.warn(
          "[SmbMessageEcho] media persist failed",
          err instanceof Error ? err.message : String(err),
        );
      }
    }

    const preview = (echo.content || mediaPreviewLabel(echo.contentType)).substring(0, 100);
    let message;
    try {
      message = await storage.createMessage({
        conversationId: conversation.id,
        contactId: contact.id,
        userId,
        direction: "outbound",
        content: echo.content,
        contentType: echo.contentType,
        mediaUrl: persistedMedia.mediaUrl,
        mediaFilename: persistedMedia.mediaFilename ?? echo.mediaFilename,
        platformMediaId: echo.mediaId,
        mediaType: persistedMedia.mediaType ?? (echo.mediaId ? echo.contentType : undefined),
        providerMediaId: persistedMedia.providerMediaId ?? echo.mediaId,
        mediaMimeType: persistedMedia.mediaMimeType ?? undefined,
        mediaSize: persistedMedia.mediaSize ?? undefined,
        mediaStorageKey: persistedMedia.mediaStorageKey ?? undefined,
        mediaStoredAt: persistedMedia.mediaStoredAt ?? undefined,
        status: "sent",
        externalMessageId: echo.id || undefined,
        sentAt: occurredAt,
      });
    } catch (err: unknown) {
      if (echo.id && isUniqueExternalMessageViolation(err)) {
        const raced = await storage.getMessageByUserExternalId(userId, echo.id);
        if (raced) {
          return {
            outcome: "deduped",
            reason: "external_message_id_unique_race",
            messageId: raced.id,
            conversationId: raced.conversationId,
            contactId: raced.contactId,
          };
        }
      }
      throw err;
    }

    await storage.updateConversation(conversation.id, {
      lastMessageAt: occurredAt,
      lastMessagePreview: preview,
      lastMessageDirection: "outbound",
    });

    await this.logActivity(userId, contact.id, conversation.id, "message", {
      direction: "outbound",
      channel: "whatsapp",
      source: "smb_message_echoes",
      messageId: message.id,
      preview: preview.substring(0, 100),
    });

    await this.resolveHandoffIfActive(userId, contact.id, conversation.id, "business_app_outbound_echo");

    notifyUser(userId, {
      type: "new_message",
      conversationId: conversation.id,
      contactId: contact.id,
    });

    void import("./automationNoReply").then(({ scheduleNoReplyJobsAfterTeamOutbound }) =>
      scheduleNoReplyJobsAfterTeamOutbound({
        userId,
        contactId: contact.id,
        conversationId: conversation.id,
        channel: "whatsapp",
      }).catch(() => {}),
    );

    return {
      outcome: "persisted",
      messageId: message.id,
      conversationId: conversation.id,
      contactId: contact.id,
    };
  }

  async logActivity(
    userId: string,
    contactId: string,
    conversationId: string | undefined,
    eventType: string,
    eventData: Record<string, any>,
    actorType: string = 'system',
    actorId?: string
  ): Promise<void> {
    await storage.createActivityEvent({
      userId,
      contactId,
      conversationId: conversationId || undefined,
      eventType,
      eventData,
      actorType,
      actorId,
    });
  }

  async startHumanHandoff(userId: string, contactId: string, conversationId: string, eventData: Record<string, unknown>) {
    const { pauseAiControl, readConversationAiControl } = await import("@shared/webchatAiPolicy");
    const awaitingPreferredTime = eventData.awaitingPreferredTime === true;
    const recorded = await db.transaction(async (tx) => {
      const [conversation] = await tx.select({ aiControl: conversations.aiControl }).from(conversations)
        .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId), eq(conversations.contactId, contactId)))
        .for("update");
      if (!conversation) return null;

      const [existing] = typeof eventData.inboundMessageId === "string" ? await tx.select({
        id: activityEvents.id, type: activityEvents.eventType, data: activityEvents.eventData,
      }).from(activityEvents).where(and(
        eq(activityEvents.userId, userId), eq(activityEvents.contactId, contactId), eq(activityEvents.conversationId, conversationId),
        sql`${activityEvents.eventData}->>'inboundMessageId' = ${eventData.inboundMessageId}`,
        sql`(${activityEvents.eventType} = 'ai_handoff' OR
          (${activityEvents.eventType} = 'note' AND ${activityEvents.eventData}->>'kind' = 'rge_realtor_contact_requested'))`,
      )).limit(1) : [];
      if (existing && (awaitingPreferredTime ||
          (existing.data as { awaitingPreferredTime?: boolean }).awaitingPreferredTime !== true)) {
        return { eventType: existing.type, paused: false };
      }

      const control = readConversationAiControl(conversation.aiControl);
      const superseded = typeof eventData.generationEpoch === "number" && eventData.generationEpoch !== control.generationEpoch;
      const eventType = awaitingPreferredTime || superseded ? "note" : "ai_handoff";
      if (existing) {
        await tx.update(activityEvents).set({ eventType, eventData, createdAt: new Date() })
          .where(eq(activityEvents.id, existing.id));
      } else {
        await tx.insert(activityEvents).values({ userId, contactId, conversationId, eventType, eventData, actorType: "system" });
      }
      const paused = eventType === "ai_handoff" && !control.paused;
      if (paused) {
        await tx.update(conversations).set({
          aiControl: pauseAiControl({ reason: "visitor_handoff", actor: "visitor" }, conversation.aiControl),
          updatedAt: new Date(),
        }).where(eq(conversations.id, conversationId));
      }
      return { eventType, paused };
    });
    if (!recorded) return false;
    if (recorded.paused) {
      const { abortWebchatGeneration } = await import("./webchatGenerationAbort");
      abortWebchatGeneration(conversationId);
    }
    const type = recorded.eventType === "ai_handoff" ? "ai_control_changed" : "note_changed";
    notifyUser(userId, { type, conversationId, contactId });
    return true;
  }

  /**
   * Clears human-handoff escalation when the conversation is no longer in an active handoff state.
   * Appends `ai_handoff_resolved` so timeline ordering reflects recovery.
   */
  async resolveHandoffIfActive(
    userId: string,
    contactId: string,
    conversationId: string,
    reason: string
  ): Promise<void> {
    try {
      const events = await storage.getActivityEvents(contactId, 120);
      if (!isConversationHandoffActive(events, conversationId)) return;
      const active = events.find(event => (!event.conversationId || event.conversationId === conversationId) &&
        event.eventType === "ai_handoff");
      if (reason === "customer_normal_message" &&
          (active?.eventData as { reason?: string } | null)?.reason === "rge_realtor_contact_requested") return;
      await this.logActivity(userId, contactId, conversationId, AI_HANDOFF_RESOLVED_EVENT, {
        reason,
      });
      console.info("[HANDOFF_RESOLVED]", { contactId, conversationId, reason });
    } catch (err: unknown) {
      console.warn("[HANDOFF_RESOLVED] failed", (err as Error)?.message || err);
    }
  }

  registerAdapter(channel: Channel, adapter: ChannelAdapter): void {
    this.adapters.set(channel, adapter);
  }
}

export const channelService = new ChannelService();
