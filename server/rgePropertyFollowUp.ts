import { addressCustomer, preferredCustomerName } from "@shared/customerRapport";
import { rapportForName } from "./customerRapport";
import { and, eq, sql } from "drizzle-orm";
import { activityEvents, automationTimerJobs, messages, type AutomationTimerJob, type Message } from "@shared/schema";
import { contactHasAutomationsPaused } from "@shared/contactAutomationsPause";
import { isConversationHandoffActive } from "@shared/handoffActivity";
import { readConversationAiControl } from "@shared/webchatAiPolicy";
import { db } from "../drizzle/db";
import { storage } from "./storage";
import { channelService } from "./channelService";
import { coordinatedSend, InboxCoordinationError, replyState } from "./inboxSendCoordination";
import { contactHasDoNotContact, withAutomationSendGuard } from "./automationSendGuard";
import { hasInboxHumanTyping } from "./presence";
import { rgeWhatsAppAutoStatus } from "./rgeWhatsAppAutoReply";
import { deriveWhatsappConnectedReason } from "./whatsappService";
import { readBuyerPreferenceProfile } from "./buyerPreferenceService";
import { isDeliveredPropertyMessage, propertyProfileFingerprint, type PropertyLocale } from "./rgePropertyRecommendations";
import { findMatchingListingsForContact } from "./inventory/inventoryMatchingService";

export const PROPERTY_FOLLOW_UP_JOB = "rge_property_follow_up";
const defaultDelayMinutes = 5;

/** Persist the confirmed message status and its one follow-up timer together. */
export async function recordConfirmedPropertyDelivery(row: Message, patch: Partial<Message>) {
  if (!isDeliveredPropertyMessage({ ...row, ...patch })) return false;
  const settings = await storage.getAiSettings(row.userId);
  const delayMinutes = settings?.rgePropertyFollowUpMinutes ?? defaultDelayMinutes;
  await db.transaction(async tx => {
    const [current] = await tx.select({
      status: messages.status, deliveredAt: messages.deliveredAt, readAt: messages.readAt, generationMeta: messages.generationMeta,
    }).from(messages).where(and(
      eq(messages.id, row.id), eq(messages.userId, row.userId), eq(messages.conversationId, row.conversationId),
    )).for("update");
    if (!current) return;
    if (current.status !== "read" || patch.status === "read") {
      await tx.update(messages).set(patch).where(eq(messages.id, row.id));
    }
    const meta = current.generationMeta as { listingIds: string[]; propertyDeliveryMode: string; propertyReviewId?: string };
    await tx.insert(activityEvents).values({
      id: `rge-property-delivered:${row.userId}:${row.id}`, userId: row.userId,
      contactId: row.contactId, conversationId: row.conversationId, actorType: "system", eventType: "note",
      eventData: {
        kind: "rge_property_delivery", listingIds: meta.listingIds, deliveryMode: meta.propertyDeliveryMode,
        propertyReviewId: meta.propertyReviewId, messageId: row.id,
      },
    }).onConflictDoNothing({ target: activityEvents.id });
    if (meta.propertyReviewId) {
      await tx.update(activityEvents).set({
        eventData: sql`${activityEvents.eventData} || ${JSON.stringify({ status: "delivered", deliveredMessageId: row.id })}::jsonb`,
      }).where(and(
        eq(activityEvents.id, meta.propertyReviewId), eq(activityEvents.userId, row.userId),
        eq(activityEvents.contactId, row.contactId), eq(activityEvents.conversationId, row.conversationId),
        sql`${activityEvents.eventData}->>'kind' = 'rge_property_recommendation_review'`,
      ));
    }
    if (delayMinutes === 0) return;
    const received = current.deliveredAt ?? current.readAt ?? patch.deliveredAt ?? patch.readAt ?? new Date();
    await tx.insert(automationTimerJobs).values({
      userId: row.userId, kind: PROPERTY_FOLLOW_UP_JOB, dedupKey: `${PROPERTY_FOLLOW_UP_JOB}:${row.userId}:${row.id}`,
      runAt: new Date(Math.min(Date.now(), received.getTime()) + delayMinutes * 60_000),
      payload: { contactId: row.contactId, conversationId: row.conversationId, deliveredMessageId: row.id },
      maxFailRetries: 0,
    }).onConflictDoNothing({ target: automationTimerJobs.dedupKey });
  });
  return true;
}

export async function processPropertyFollowUp(job: AutomationTimerJob) {
  const { contactId, conversationId, deliveredMessageId } = job.payload as {
    contactId: string; conversationId: string; deliveredMessageId: string;
  };
  const target = { workspaceId: job.userId, contactId, conversationId, channel: "whatsapp" } as const;
  const skip = (reason: string) => storage.markAutomationTimerJobSkipped(job.id, reason);
  const validate = async (pendingMessageId?: string) => {
    const [contact, conversation, canonical, recent, activity, settings, status, user] = await Promise.all([
      storage.getContact(contactId), storage.getConversation(conversationId),
      storage.getConversationByContactAndChannel(contactId, "whatsapp"),
      storage.getMessages(conversationId, 3), storage.getActivityEvents(contactId, 30),
      storage.getAiSettings(job.userId), rgeWhatsAppAutoStatus(job.userId), storage.getUserForSession(job.userId),
    ]);
    const delivered = recent.filter(message => message.id !== pendingMessageId).at(-1);
    if (!contact || contact.userId !== job.userId || conversation?.userId !== job.userId ||
        conversation.contactId !== contactId || canonical?.id !== conversationId ||
        delivered?.id !== deliveredMessageId || delivered.userId !== job.userId ||
        delivered.contactId !== contactId || !isDeliveredPropertyMessage(delivered)) {
      throw new InboxCoordinationError("property_follow_up_superseded");
    }
    const meta = delivered.generationMeta as {
      propertyLocale?: PropertyLocale; propertyProfile?: string; propertyEpoch?: number; listingIds: string[];
      propertyVerifiedSearchInboundId?: string;
    };
    const control = readConversationAiControl(conversation.aiControl);
    if (!user || deriveWhatsappConnectedReason(user) !== "meta" || !status.available ||
        !settings?.rgeWhatsAppAutoEnabled || !["auto", "full_auto"].includes(settings.aiMode) ||
        settings.rgePropertyFollowUpMinutes === 0 || settings.businessHoursOnly || user.autoReplyEnabled || (user.businessHoursEnabled && user.awayMessageEnabled) ||
        !conversation.windowExpiresAt || conversation.windowExpiresAt.getTime() <= Date.now() ||
        contactHasDoNotContact(contact).blocked || contactHasAutomationsPaused(contact) || control.paused ||
        meta.propertyEpoch !== control.generationEpoch || isConversationHandoffActive(activity, conversationId) ||
        await hasInboxHumanTyping(job.userId, conversationId) ||
        meta.propertyProfile !== propertyProfileFingerprint(readBuyerPreferenceProfile(contact))) {
      throw new InboxCoordinationError("property_follow_up_blocked");
    }
    const current = await findMatchingListingsForContact(contactId, job.userId, {
      listingIds: meta.listingIds, requireCurrentInventory: true, includeSheets: true, requireShareLinks: true, limit: 3,
      verifiedSearch: typeof meta.propertyVerifiedSearchInboundId === "string"
        ? { inboundId: meta.propertyVerifiedSearchInboundId, conversationId } : undefined,
    });
    if (!current.matches.length) throw new InboxCoordinationError("property_inventory_changed");
    const rapport = rapportForName(preferredCustomerName(contact.customerNameMemory), [delivered.content]);
    return { epoch: control.generationEpoch, locale: meta.propertyLocale ?? "en", single: meta.listingIds.length === 1, rapport };
  };
  try {
    const recent = await storage.getMessages(conversationId, 10);
    if (recent.some(message => {
      const meta = message.generationMeta as { source?: string; deliveredMessageId?: string } | null;
      return message.userId === job.userId && message.contactId === contactId && message.conversationId === conversationId &&
        message.direction === "outbound" && ["sent", "delivered", "read"].includes(message.status) &&
        meta?.source === PROPERTY_FOLLOW_UP_JOB && meta.deliveredMessageId === deliveredMessageId;
    })) return storage.markAutomationTimerJobCompleted(job.id);
    const { epoch, locale, single, rapport } = await validate();
    const before = await replyState(target);
    if (before.uncertain) return skip("delivery_unknown");
    const attemptId = job.dedupKey;
    const baseContent = (single ? {
      en: "Did this property catch your eye? If you’d like to see it, I can pass a showing request to your Realtor.",
      es: "¿Te interesó esta propiedad? Si quieres visitarla, puedo pasarle la solicitud a tu agente inmobiliario.",
      he: "הנכס הזה מצא חן בעיניך? אם תרצה לראות אותו, אוכל להעביר למתווך בקשה לביקור.",
    } : {
      en: "Did any of the properties catch your eye? If there’s one you’d like to see, I can pass a showing request to your Realtor.",
      es: "¿Te interesó alguna de las propiedades? Si quieres visitar alguna, puedo pasarle la solicitud a tu agente inmobiliario.",
      he: "אחד מהנכסים מצא חן בעיניך? אם תרצה לראות נכס מסוים, אוכל להעביר למתווך בקשה לביקור.",
    })[locale];
    const content = addressCustomer(baseContent, rapport);
    const result = await coordinatedSend({
      ...target, ai: true, aiEpoch: epoch, attemptId, revision: before.revision, payload: { content },
      beforeDispatch: async pendingId => {
        const current = await validate(pendingId);
        if (addressCustomer(baseContent, current.rapport) !== content) {
          throw new InboxCoordinationError("reply_context_changed");
        }
      },
    }, async () => {
      const guarded = await withAutomationSendGuard({
        userId: job.userId, contactId, conversationId, channel: "whatsapp", source: "delayed_job", idempotencyKey: attemptId,
      }, () => channelService.sendMessage({
        userId: job.userId, contactId, content, forceChannel: "whatsapp", suppressFallback: true,
        enforceWhatsAppCustomerServiceWindow: true, generatedBy: "ai_brain",
        generationMeta: { source: PROPERTY_FOLLOW_UP_JOB, deliveredMessageId },
      }));
      return guarded.ok ? guarded.result : { success: false };
    });
    if (!result.success) return skip("property_follow_up_not_sent");
    return storage.markAutomationTimerJobCompleted(job.id);
  } catch (error) {
    return skip(error instanceof InboxCoordinationError ? error.code : "property_follow_up_unavailable");
  }
}
