import { telegramReceipt } from "./telegramReceipt";
import {directGraph,instagramEnabled} from "./instagramDirectApi";
import { getMetaGraphApiBase } from "./metaGraphVersion";
import { MetaWhatsAppTextSendError } from "./userMeta";
import { AmbiguousProviderDeliveryError, MarketingSuppressionError, withGlobalDncContactBoundary, readProviderDeliveryJson } from "./marketingCompliance/store";
import type { Contact } from "@shared/schema";
import { getAppOrigin } from "./urlOrigins";
import { storage } from "./storage";
import { channelService, ChannelAdapter } from "./channelService";
import {
  sendWhatsAppMessage,
  sendWhatsAppMedia,
  getWhatsAppAvailability,
} from "./whatsappService";
import { smsSender } from "./smsSetup";
import { CHANNEL_INFO } from "@shared/schema";
import { extraWhatsAppOutboundAllowed, isPrimaryWhatsAppNumber } from "@shared/paidAutomationEntitlements";
import { logEntitlementSkip, resolveExecutionEntitlement } from "./paidAutomationGate";
import { userFacingReplyWindowBlockedMessage } from "@shared/metaReplyWindowError";
import { buildMetaOutboundSteps, type MetaOutboundStep } from "@shared/metaOutboundMessagePlan";

// Meta's 24-hour messaging window constants
const META_WINDOW_HOURS = 24;
const META_WINDOW_WARNING_HOURS = 4; // Warn when less than 4 hours remaining

// Helper to check Meta messaging window status
interface WindowStatus {
  isActive: boolean;
  expiresAt: Date | null;
  hoursRemaining: number | null;
  isExpiringSoon: boolean; // Less than 4 hours remaining
}

async function checkMetaWindow(conversationId: string): Promise<WindowStatus> {
  const conversation = await storage.getConversation(conversationId);
  
  if (!conversation) {
    return { isActive: false, expiresAt: null, hoursRemaining: null, isExpiringSoon: false };
  }

  // If no window expiry set, assume window is NOT active (user hasn't messaged yet)
  if (!conversation.windowExpiresAt) {
    return { isActive: false, expiresAt: null, hoursRemaining: null, isExpiringSoon: false };
  }

  const now = new Date();
  const expiresAt = new Date(conversation.windowExpiresAt);
  const hoursRemaining = (expiresAt.getTime() - now.getTime()) / (1000 * 60 * 60);

  return {
    isActive: expiresAt > now,
    expiresAt,
    hoursRemaining: Math.max(0, hoursRemaining),
    isExpiringSoon: hoursRemaining > 0 && hoursRemaining < META_WINDOW_WARNING_HOURS,
  };
}

// Update the messaging window when receiving an inbound message
export async function updateMetaWindowOnInbound(conversationId: string): Promise<void> {
  const windowExpiresAt = new Date(Date.now() + META_WINDOW_HOURS * 60 * 60 * 1000);
  await storage.updateConversation(conversationId, {
    windowActive: true,
    windowExpiresAt,
  });
}

// Parse Meta API errors into user-friendly messages (Instagram / Facebook Messenger Graph sends).
function parseMetaError(error: any, metaChannel: "facebook" | "instagram"): string {
  const code = error?.code;
  const subcode = error?.error_subcode;
  const message = error?.message || "";
  const label = CHANNEL_INFO[metaChannel].label;

  // Common Meta error codes
  if (code === 10 || message.includes("permission")) {
    return `${label} permissions error. Please reconnect your ${label} account in Settings.`;
  }
  if (code === 100 && subcode === 2018278) {
    return userFacingReplyWindowBlockedMessage(metaChannel);
  }
  if (code === 100 && message.includes("recipient")) {
    return `Cannot reach this user on ${label}. They may have blocked messages or their account is unavailable.`;
  }
  if (code === 100 && message.toLowerCase().includes("upload attachment")) {
    return `${label} does not support this file type. Only images, videos, and audio can be sent — documents and PDFs are not supported.`;
  }
  if (code === 190) {
    return `${label} access token expired. Please reconnect your account in Settings.`;
  }
  if (code === 551) {
    return `This user cannot receive messages on ${label}. They may need to start the conversation first.`;
  }
  if (message.includes("rate limit") || code === 4) {
    return `Too many messages sent. Please wait a moment before sending more.`;
  }

  return error?.message || `Failed to send ${label} message`;
}

async function sendMetaGraphMessage(input: {
  workspace: string;
  contact: Contact;
  pageId: string;
  direct?: boolean;
  accessToken: string;
  recipientId: string;
  step: MetaOutboundStep;
  messagingType: string;
  channelLabel: string;
}): Promise<{ ok: true; messageId?: string } | { ok: false; error: string }> {
  const messageBody =
    input.step.kind === "text"
      ? { text: input.step.text }
      : {
          attachment: {
            type: input.step.attachmentType,
            payload: { url: input.step.url },
          },
        };

  const response = await withGlobalDncContactBoundary(input.workspace, input.contact, () => fetch(`${input.direct?directGraph():getMetaGraphApiBase()}/${input.pageId}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${input.accessToken}`,
    },
    body: JSON.stringify({
      recipient: { id: input.recipientId },
      message: messageBody,
      ...(input.direct?{}:{messaging_type: input.messagingType}),
    }),
  }));

  const result = await readProviderDeliveryJson(response);
  if (!response.ok || result.error) {
    const errorMessage = parseMetaError(result.error, input.channelLabel === "Instagram" ? "instagram" : "facebook");
    console.error(`[Outbound] ${input.channelLabel} API error:`, response.status, result.error?.code);
    return { ok: false, error: errorMessage };
  }

  if(!result.message_id)return {ok:false,error:"Provider acceptance was not confirmed."};
  return { ok: true, messageId: result.message_id as string };
}

async function sendMetaOutboundSequence(input: {
  workspace: string;
  contact: Contact;
  pageId: string;
  direct?: boolean;
  accessToken: string;
  recipientId: string;
  content: string;
  contentType?: string;
  mediaUrl?: string;
  messagingType: string;
  channelLabel: "Instagram" | "Facebook Messenger";
}): Promise<{ success: boolean; externalMessageId?: string; error?: string }> {
  const steps = buildMetaOutboundSteps({
    content: input.content,
    mediaUrl: input.mediaUrl,
    contentType: input.contentType,
  });
  if (steps.length === 0) {
    return { success: false, error: "Message must have content or media" };
  }

  let lastMessageId: string | undefined;
  for (const step of steps) {
    const sent = await sendMetaGraphMessage({
      workspace: input.workspace,
      contact: input.contact,
      pageId: input.pageId, direct:input.direct,
      accessToken: input.accessToken,
      recipientId: input.recipientId,
      step,
      messagingType: input.messagingType,
      channelLabel: input.channelLabel,
    });
    if (!sent.ok) {
      return { success: false, error: sent.error };
    }
    lastMessageId = sent.messageId ?? lastMessageId;
  }

  return { success: true, externalMessageId: lastMessageId };
}

class WhatsAppAdapter implements ChannelAdapter {
  async send(params: {
    contactId: string;
    conversationId: string;
    content: string;
    contentType?: string;
    mediaUrl?: string;
    mediaFilename?: string;
  }): Promise<{ success: boolean; externalMessageId?: string; error?: string; errorCode?: string; providerRejected?: boolean }> {
    try {
      const conversation = await storage.getConversation(params.conversationId);
      if (!conversation) {
        return { success: false, error: "Conversation not found" };
      }

      const contact = await storage.getContact(params.contactId);
      if (!contact || !contact.phone) {
        return { success: false, error: "Contact phone number not found" };
      }

      const phone = contact.phone.startsWith("+") ? contact.phone : `+${contact.phone}`;
      const isMedia = !!(params.mediaUrl && params.contentType !== "text");

      // Multi-number: use the specific business number this conversation is tied to
      const fromNumber = conversation.channelAccountId || undefined;
      if (fromNumber) {
        console.log(`[WhatsAppAdapter] Using channelAccountId=${fromNumber} as from-number (multi-number conversation)`);
        const entitlement = await resolveExecutionEntitlement(conversation.userId);
        const owner = await storage.getUserForSession(conversation.userId);
        const isPrimary = isPrimaryWhatsAppNumber(owner?.twilioWhatsappNumber, fromNumber);
        if (
          !extraWhatsAppOutboundAllowed({
            maxWhatsappNumbers: entitlement.maxWhatsappNumbers,
            isPrimaryNumber: isPrimary,
          })
        ) {
          logEntitlementSkip({
            feature: "whatsapp_extra",
            userId: conversation.userId,
            extra: {
              conversationId: conversation.id,
              action: "extra_whatsapp_outbound_blocked",
              preserved: true,
            },
          });
          return {
            success: false,
            error: "Extra WhatsApp numbers are inactive on your current plan. Primary number remains connected.",
          };
        }
      }

      if (isMedia) {
        const mediaType = (params.contentType === "video" ? "video"
          : params.contentType === "audio" ? "audio"
          : params.contentType === "document" ? "document"
          : "image") as "image" | "video" | "audio" | "document";
        console.log(
          `[WhatsAppAdapter] Sending media — to=${phone} type=${mediaType}` +
          ` filename="${params.mediaFilename || "(none)"}" url=${params.mediaUrl}`
        );
        const result = await sendWhatsAppMedia(
          conversation.userId, phone, params.mediaUrl!, mediaType, params.content || undefined, fromNumber, params.mediaFilename
        );
        if (!result.success) {
          console.error(
            `[WhatsAppAdapter] Media send failed — provider=${result.provider} to=${phone}` +
            ` type=${mediaType} error="${result.error}"`
          );
          return { success: false, error: result.error };
        }
        console.log(
          `[WhatsAppAdapter] Media sent OK — provider=${result.provider} to=${phone}` +
          ` type=${mediaType} messageId=${result.messageId}`
        );
        return { success: true, externalMessageId: result.messageId };
      }

      const result = await sendWhatsAppMessage(conversation.userId, phone, params.content, fromNumber);
      if (!result.success) {
        console.error(`[WhatsAppAdapter] Text send failed — provider=${result.provider} to=${phone} error="${result.error}"`);
        return { success: false, error: result.error };
      }
      console.log(`[WhatsAppAdapter] Text sent OK — provider=${result.provider} to=${phone} messageId=${result.messageId}`);
      return { success: true, externalMessageId: result.messageId };
    } catch (error: any) {
      if (error instanceof MetaWhatsAppTextSendError) {
        return {
          success: false, error: error.message,
          errorCode: [error.code, error.subcode].filter(v => v !== undefined).join(":") || undefined,
          providerRejected: error.status >= 400 && error.status < 500 && [190, 10, 200, 131005].includes(error.code ?? 0),
        };
      }
      console.error(`[WhatsAppAdapter] Unexpected error — conversationId=${params.conversationId} error="${error.message}"`);
      return { success: false, error: error.message || "Failed to send WhatsApp message" };
    }
  }

  async isAvailable(userId: string): Promise<boolean> {
    const result = await getWhatsAppAvailability(userId);
    console.log(`[WhatsAppAdapter] isAvailable: provider=${result.provider}, available=${result.available}`);
    return result.available;
  }
}

class SMSAdapter implements ChannelAdapter {
  async send(params: {
    contactId: string;
    conversationId: string;
    content: string;
    contentType?: string;
    mediaUrl?: string;
    mediaFilename?: string;
  }): Promise<{ success: boolean; externalMessageId?: string; error?: string }> {
    try {
      const conversation = await storage.getConversation(params.conversationId);
      if (!conversation) {
        return { success: false, error: "Conversation not found" };
      }

      const contact = await storage.getContact(params.contactId);
      if (!contact || !contact.phone) {
        return { success: false, error: "Contact phone number not found" };
      }

      const setup=await smsSender(conversation.userId);
      if(!setup || contact.userId!==conversation.userId || conversation.contactId!==contact.id ||
         (conversation.channelAccountId && conversation.channelAccountId!==setup.sender)) {
        return {success:false,error:"Verify the SMS sender for this conversation in Settings."};
      }
      const {client,sender:fromNumber}=setup;

      const phone = contact.phone.startsWith("+") ? contact.phone : `+${contact.phone}`;

      const messageOptions: any = {
        statusCallback: getAppOrigin() + "/api/webhook/twilio/status",
        from: fromNumber,
        to: phone,
        body: params.content,
      };

      if (params.mediaUrl) {
        messageOptions.mediaUrl = [params.mediaUrl];
      }

      const result = await withGlobalDncContactBoundary(conversation.userId, contact, () => client.messages.create(messageOptions));

      return {
        success: true,
        externalMessageId: result.sid,
      };
    } catch (error: any) {
      if (error instanceof MarketingSuppressionError || error instanceof AmbiguousProviderDeliveryError) return {success:false,error:error.message};
      console.error("SMS send rejected");
      return {
        success: false,
        error: "SMS failed. Check sender registration and recipient consent.",
      };
    }
  }

  async isAvailable(userId: string): Promise<boolean> {
    return !!(await smsSender(userId));
  }
}

class WebChatAdapter implements ChannelAdapter {
  async send(params: {
    contactId: string;
    conversationId: string;
    content: string;
    contentType?: string;
    mediaUrl?: string;
    mediaFilename?: string;
  }): Promise<{ success: boolean; externalMessageId?: string; error?: string }> {
    try {
      const conversation = await storage.getConversation(params.conversationId);
      if (!conversation) {
        const { WEBCHAT_DELIVERY_FAILED_MESSAGE } = await import("@shared/webchatSendErrors");
        return { success: false, error: WEBCHAT_DELIVERY_FAILED_MESSAGE };
      }

      const contact = await storage.getContact(params.contactId);
      if (!contact) {
        const { WEBCHAT_DELIVERY_FAILED_MESSAGE } = await import("@shared/webchatSendErrors");
        return { success: false, error: WEBCHAT_DELIVERY_FAILED_MESSAGE };
      }

      const {
        isWebchatConfiguredForWorkspace,
        evaluateWebchatStoredReplyGate,
      } = await import("./webchatSession");
      const {
        WEBCHAT_NOT_CONFIGURED_MESSAGE,
        WEBCHAT_DELIVERY_FAILED_MESSAGE,
      } = await import("@shared/webchatSendErrors");

      if (!(await isWebchatConfiguredForWorkspace(conversation.userId))) {
        return { success: false, error: WEBCHAT_NOT_CONFIGURED_MESSAGE };
      }

      const gate = await evaluateWebchatStoredReplyGate({
        workspaceUserId: conversation.userId,
        contact,
        conversation,
      });
      if (!gate.ok) {
        return { success: false, error: gate.error };
      }

      const {
        WEBCHAT_MEDIA_UNAVAILABLE_MESSAGE,
        WEBCHAT_MEDIA_UNSUPPORTED_MESSAGE,
      } = await import("@shared/webchatSendErrors");
      const { isWebchatDeliverableMediaContentType } = await import("@shared/webchatDocumentPolicy");
      const { webchatVisitorMediaIsAvailable } = await import("./webchatVisitorMedia");
      const contentType = params.contentType || (params.mediaUrl ? "image" : "text");
      if (params.mediaUrl || isWebchatDeliverableMediaContentType(contentType)) {
        if (!isWebchatDeliverableMediaContentType(contentType)) {
          return { success: false, error: WEBCHAT_MEDIA_UNSUPPORTED_MESSAGE };
        }
        const available = await webchatVisitorMediaIsAvailable({
          userId: conversation.userId,
          mediaUrl: params.mediaUrl,
          contentType,
        });
        if (!available) {
          return { success: false, error: WEBCHAT_MEDIA_UNAVAILABLE_MESSAGE };
        }
      }

      return {
        success: true,
        externalMessageId: `webchat_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      };
    } catch (error: unknown) {
      console.error("Web Chat send error:", error);
      const { WEBCHAT_DELIVERY_FAILED_MESSAGE } = await import("@shared/webchatSendErrors");
      return { success: false, error: WEBCHAT_DELIVERY_FAILED_MESSAGE };
    }
  }

  async isAvailable(userId: string): Promise<boolean> {
    const { isWebchatConfiguredForWorkspace } = await import("./webchatSession");
    return isWebchatConfiguredForWorkspace(userId);
  }
}

class InstagramAdapter implements ChannelAdapter {
  async send(params: {
    contactId: string;
    conversationId: string;
    content: string;
    contentType?: string;
    mediaUrl?: string;
    mediaFilename?: string;
  }): Promise<{ success: boolean; externalMessageId?: string; error?: string; windowStatus?: WindowStatus }> {
    try {
      const conversation = await storage.getConversation(params.conversationId);
      if (!conversation) {
        return { success: false, error: "Conversation not found" };
      }

      const contact = await storage.getContact(params.contactId);
      if (!contact || !contact.instagramId) {
        return { success: false, error: "Contact Instagram ID not found" };
      }

      // Check 24-hour messaging window (Meta policy)
      const windowStatus = await checkMetaWindow(params.conversationId);
      if (!windowStatus.isActive) {
        return {
          success: false,
          error: userFacingReplyWindowBlockedMessage("instagram"),
          windowStatus,
        };
      }

      const settings = await storage.getChannelSettings(conversation.userId);
      const instagramSettings = settings.find(s => s.channel === 'instagram');

      if (!instagramSettings?.config) {
        console.error(`[Outbound] Instagram credential lookup FAILED for userId=${conversation.userId} — no channelSettings record found for channel=instagram. Hint: Connect Instagram via Integrations page.`);
        return { success: false, error: "Instagram not configured. Please connect your Instagram account in Settings > Integrations." };
      }

      const config = instagramSettings.config as any;
      if (!config.accessToken) {
        console.error(`[Outbound] Instagram credential lookup FAILED for userId=${conversation.userId} — accessToken missing from channelSettings.config.`);
        return { success: false, error: "Instagram access token missing. Please reconnect your Instagram account." };
      }
      const direct=config.method==="instagram_login";
      if(!instagramSettings.isEnabled||!instagramSettings.isConnected||contact.userId!==conversation.userId||conversation.contactId!==contact.id||
        (direct&&(!instagramEnabled()||!config.directId||!(Date.parse(config.expiresAt)>Date.now())))){
        return {success:false,error:"Check Instagram authorization in Settings."};
      }
      if (!direct&&!config.pageId) {
        console.error(`[Outbound] Instagram credential lookup FAILED for userId=${conversation.userId} — pageId missing from channelSettings.config.`);
        return { success: false, error: "Instagram page ID missing. Please reconnect your Instagram account." };
      }

      let accessToken: string = config.accessToken;
      let pageId: string = direct?config.directId:config.pageId;

      // Self-healing: if pageId was incorrectly stored as the Instagram account ID
      // (a known historical bug), resolve the real Facebook Page ID via Meta's /me endpoint
      // using the stored page access token, then persist the fix so it only runs once.
      if (!direct && config.instagramAccountId && pageId === config.instagramAccountId) {
        console.warn(`[Outbound] Instagram pageId equals instagramAccountId (${pageId}) — this is wrong. Attempting auto-repair via /me API…`);
        try {
          const meResp = await fetch(
            `${getMetaGraphApiBase()}/me?fields=id,name&access_token=${encodeURIComponent(accessToken)}`
          );
          const meData = (await meResp.json()) as any;
          if (meResp.ok && meData?.id && meData.id !== config.instagramAccountId) {
            const realPageId: string = meData.id;
            pageId = realPageId;
            // Persist the fix so subsequent sends use the correct ID immediately
            const updatedConfig = { ...config, pageId: realPageId };
            await storage.upsertChannelSetting(conversation.userId, 'instagram', {
              config: updatedConfig,
            });
            console.log(`[Outbound] Auto-repaired Instagram pageId: ${config.pageId} → ${realPageId}`);
          } else {
            console.warn(`[Outbound] /me did not return a usable page ID — response: ${JSON.stringify(meData)}`);
          }
        } catch (repairErr: any) {
          console.warn(`[Outbound] Auto-repair fetch failed (non-fatal):`, repairErr.message);
        }
      }

      console.log(`[Outbound] Instagram credentials loaded — userId=${conversation.userId}, pageId=${pageId}`);
      const recipientId = contact.instagramId;

      // Instagram via Messenger Platform only supports image, video, and audio attachments.
      // Documents (PDF, DOCX, etc.) are NOT supported — detect early and return a clear error.
      if (params.mediaUrl) {
        const ct = (params.contentType || '').toLowerCase();
        const ext = (params.mediaUrl.split('?')[0].split('.').pop() || '').toLowerCase();
        const isDocByContentType = ct === 'document' || ct.includes('pdf') || ct.includes('msword') ||
          ct.includes('spreadsheet') || ct.includes('presentation') || ct.includes('text/plain');
        const isDocByExt = ['pdf','doc','docx','xls','xlsx','ppt','pptx','txt','csv','zip'].includes(ext);
        if (isDocByContentType || isDocByExt) {
          return {
            success: false,
            error: 'Instagram does not support sending documents or PDF files. You can send images, videos, or audio only.',
            windowStatus,
          };
        }
      }

      // Map contentType to the correct Instagram attachment type (default: image)
      let igAttachmentType = 'image';
      if (params.contentType) {
        const ct = params.contentType.toLowerCase();
        if (ct === 'video' || ct.includes('video')) igAttachmentType = 'video';
        else if (ct === 'audio' || ct.includes('audio')) igAttachmentType = 'audio';
      } else if (params.mediaUrl) {
        const ext = (params.mediaUrl.split('?')[0].split('.').pop() || '').toLowerCase();
        if (['mp4','mov','avi','webm'].includes(ext)) igAttachmentType = 'video';
        else if (['mp3','ogg','wav','aac','m4a'].includes(ext)) igAttachmentType = 'audio';
      }

      // Use RESPONSE messaging type (within 24-hour window) or MESSAGE_TAG for allowed cases
      const messagingType = windowStatus.isExpiringSoon ? 'RESPONSE' : 'RESPONSE';

      const sendResult = await sendMetaOutboundSequence({
        workspace: conversation.userId,
        contact,
        pageId,
        accessToken,
        recipientId,
        content: params.content,
        contentType: params.contentType || igAttachmentType,
        mediaUrl: params.mediaUrl,
        messagingType,
        channelLabel: "Instagram",direct,
      });

      if (!sendResult.success) {
        return { success: false, error: sendResult.error, windowStatus };
      }

      return {
        success: true,
        externalMessageId: sendResult.externalMessageId,
        windowStatus,
      };
    } catch (error: any) {
      console.error("Instagram send error:", error);
      return {
        success: false,
        error: parseMetaError(error, "instagram"),
      };
    }
  }

  async isAvailable(userId: string): Promise<boolean> {
    const settings = await storage.getChannelSettings(userId);
    const instagramSettings = settings.find(s => s.channel === 'instagram');
    const config = instagramSettings?.config as any;
    return !!(instagramSettings?.isConnected && config?.accessToken && (config?.pageId || (config.method==="instagram_login"&&instagramEnabled()&&config.directId)));
  }

  // Check window status without sending (for UI)
  async getWindowStatus(conversationId: string): Promise<WindowStatus> {
    return checkMetaWindow(conversationId);
  }
}

class FacebookAdapter implements ChannelAdapter {
  async send(params: {
    contactId: string;
    conversationId: string;
    content: string;
    contentType?: string;
    mediaUrl?: string;
    mediaFilename?: string;
  }): Promise<{ success: boolean; externalMessageId?: string; error?: string; windowStatus?: WindowStatus }> {
    try {
      const conversation = await storage.getConversation(params.conversationId);
      if (!conversation) {
        return { success: false, error: "Conversation not found" };
      }

      const contact = await storage.getContact(params.contactId);
      if (!contact || !contact.facebookId) {
        return { success: false, error: "Contact Facebook ID not found" };
      }

      // Check 24-hour messaging window (Meta policy)
      const windowStatus = await checkMetaWindow(params.conversationId);
      if (!windowStatus.isActive) {
        return {
          success: false,
          error: userFacingReplyWindowBlockedMessage("facebook"),
          windowStatus,
        };
      }

      const settings = await storage.getChannelSettings(conversation.userId);
      const facebookSettings = settings.find(s => s.channel === 'facebook');

      if (!facebookSettings?.config) {
        console.error(`[Outbound] Facebook credential lookup FAILED for userId=${conversation.userId} — no channelSettings record found for channel=facebook. Hint: Connect Facebook via Integrations page.`);
        return { success: false, error: "Facebook Messenger not configured. Please connect your Facebook Page in Settings > Integrations." };
      }

      const config = facebookSettings.config as any;
      if (!config.accessToken) {
        console.error(`[Outbound] Facebook credential lookup FAILED for userId=${conversation.userId} — accessToken missing from channelSettings.config.`);
        return { success: false, error: "Facebook access token missing. Please reconnect your Facebook Page." };
      }
      if (!config.pageId) {
        console.error(`[Outbound] Facebook credential lookup FAILED for userId=${conversation.userId} — pageId missing from channelSettings.config.`);
        return { success: false, error: "Facebook page ID missing. Please reconnect your Facebook Page." };
      }

      console.log(`[Outbound] Facebook credentials loaded — userId=${conversation.userId}, pageId=${config.pageId}`);
      const accessToken = config.accessToken;
      const pageId = config.pageId;
      const recipientId = contact.facebookId;

      // Facebook Messenger only supports image, video, and audio attachments.
      // Documents (PDF, DOCX, etc.) are NOT supported via the Messenger API.
      if (params.mediaUrl) {
        const ct = (params.contentType || '').toLowerCase();
        const ext = (params.mediaUrl.split('?')[0].split('.').pop() || '').toLowerCase();
        const isDocByContentType = ct === 'document' || ct.includes('pdf') || ct.includes('msword') ||
          ct.includes('spreadsheet') || ct.includes('presentation') || ct.includes('text/plain');
        const isDocByExt = ['pdf','doc','docx','xls','xlsx','ppt','pptx','txt','csv','zip'].includes(ext);
        if (isDocByContentType || isDocByExt) {
          return {
            success: false,
            error: 'Facebook Messenger does not support sending documents or PDF files. You can send images, videos, or audio only.',
            windowStatus,
          };
        }
      }

      // Map contentType to the correct Messenger attachment type (default: image)
      let fbAttachmentType = 'image';
      if (params.contentType) {
        const ct = params.contentType.toLowerCase();
        if (ct === 'video' || ct.includes('video')) fbAttachmentType = 'video';
        else if (ct === 'audio' || ct.includes('audio')) fbAttachmentType = 'audio';
      } else if (params.mediaUrl) {
        const ext = (params.mediaUrl.split('?')[0].split('.').pop() || '').toLowerCase();
        if (['mp4','mov','avi','webm'].includes(ext)) fbAttachmentType = 'video';
        else if (['mp3','ogg','wav','aac','m4a'].includes(ext)) fbAttachmentType = 'audio';
      }

      // Use RESPONSE messaging type (within 24-hour window)
      const messagingType = 'RESPONSE';

      const sendResult = await sendMetaOutboundSequence({
        workspace: conversation.userId,
        contact,
        pageId,
        accessToken,
        recipientId,
        content: params.content,
        contentType: params.contentType || fbAttachmentType,
        mediaUrl: params.mediaUrl,
        messagingType,
        channelLabel: "Facebook Messenger",
      });

      if (!sendResult.success) {
        return { success: false, error: sendResult.error, windowStatus };
      }

      return {
        success: true,
        externalMessageId: sendResult.externalMessageId,
        windowStatus,
      };
    } catch (error: any) {
      console.error("Facebook send error:", error);
      return {
        success: false,
        error: parseMetaError(error, "facebook"),
      };
    }
  }

  async isAvailable(userId: string): Promise<boolean> {
    const settings = await storage.getChannelSettings(userId);
    const facebookSettings = settings.find(s => s.channel === 'facebook');
    const config = facebookSettings?.config as any;
    return !!(facebookSettings?.isConnected && config?.accessToken && config?.pageId);
  }

  // Check window status without sending (for UI)
  async getWindowStatus(conversationId: string): Promise<WindowStatus> {
    return checkMetaWindow(conversationId);
  }
}

class TiktokAdapter implements ChannelAdapter {
  async send(params: {
    contactId: string;
    conversationId: string;
    content: string;
    contentType?: string;
    mediaUrl?: string;
    mediaFilename?: string;
  }): Promise<{ success: boolean; externalMessageId?: string; error?: string }> {
    return { 
      success: false, 
      error: "TikTok is configured for lead intake only. Choose a channel with recipient consent."
    };
  }

  async isAvailable(userId: string): Promise<boolean> {
    return false;
  }
}

class TelegramAdapter implements ChannelAdapter {
  async send(params: {
    contactId: string;
    conversationId: string;
    content: string;
    contentType?: string;
    mediaUrl?: string;
    mediaFilename?: string;
  }): Promise<{ success: boolean; externalMessageId?: string; error?: string }> {
    try {
      const conversation = await storage.getConversation(params.conversationId);
      if (!conversation) {
        return { success: false, error: "Conversation not found" };
      }

      const contact = await storage.getContact(params.contactId);
      if (!contact || contact.userId !== conversation.userId || conversation.contactId !== contact.id || !contact.telegramId) {
        return { success: false, error: "Contact Telegram ID not found" };
      }

      const settings = await storage.getChannelSettings(conversation.userId);
      const telegramSettings = settings.find(s => s.channel === 'telegram');
      
      if (!telegramSettings?.isConnected || !telegramSettings.isEnabled || !telegramSettings.config || !(telegramSettings.config as any).botToken) {
        return { success: false, error: "Telegram bot not configured" };
      }

      const botToken = (telegramSettings.config as any).botToken;
      const chatId = contact.telegramId;

      const response = await withGlobalDncContactBoundary(conversation.userId, contact, () => fetch(
        `https://api.telegram.org/bot${botToken}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text: params.content,
          }),
        }
      ));

      const result = await readProviderDeliveryJson(response);

      return telegramReceipt(response.ok, result);
    } catch (error) {
      if (error instanceof MarketingSuppressionError || error instanceof AmbiguousProviderDeliveryError) return {success:false,error:error.message};
      return { success: false, error: "Telegram delivery is uncertain. Check the chat before retrying." };
    }
  }

  async isAvailable(userId: string): Promise<boolean> {
    const settings = await storage.getChannelSettings(userId);
    const telegramSettings = settings.find(s => s.channel === 'telegram');
    return !!(telegramSettings?.isConnected && telegramSettings.isEnabled && (telegramSettings.config as any)?.botToken);
  }
}

class EmailAdapter implements ChannelAdapter {
  async send(_params: {
    contactId: string;
    conversationId: string;
    content: string;
    contentType?: string;
    mediaUrl?: string;
    mediaFilename?: string;
  }): Promise<{ success: boolean; externalMessageId?: string; error?: string }> {
    // Native email uses channelService.sendMessage early-branch → sendEmailViaMailbox.
    // This adapter exists for isAvailable checks and registry completeness.
    return {
      success: false,
      error: "Email sends must go through channelService email path",
    };
  }

  async isAvailable(userId: string): Promise<boolean> {
    const { getPrimaryEmailMailbox } = await import("./emailChannel/mailboxStore");
    const mailbox = await getPrimaryEmailMailbox(userId);
    return !!(mailbox && ["connected", "syncing"].includes(mailbox.syncStatus));
  }
}

export function registerChannelAdapters(): void {
  channelService.registerAdapter('whatsapp', new WhatsAppAdapter());
  channelService.registerAdapter('sms', new SMSAdapter());
  channelService.registerAdapter('webchat', new WebChatAdapter());
  channelService.registerAdapter('telegram', new TelegramAdapter());
  channelService.registerAdapter('instagram', new InstagramAdapter());
  channelService.registerAdapter('facebook', new FacebookAdapter());
  channelService.registerAdapter('tiktok', new TiktokAdapter());
  channelService.registerAdapter('email', new EmailAdapter());
  
  console.log("Channel adapters registered: whatsapp, sms, webchat, telegram, instagram, facebook, tiktok, email");
}
