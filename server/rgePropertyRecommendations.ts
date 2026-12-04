import { customerAuthoredText } from "@shared/buyerPreferenceEvidence";
import { readConversationAiControl } from "@shared/webchatAiPolicy";
import { storage } from "./storage";
import { channelService } from "./channelService";
import { findMatchingListingsForContact } from "./inventory/inventoryMatchingService";
import { readBuyerPreferenceProfile } from "./buyerPreferenceService";
import { contactHasDoNotContact, withAutomationSendGuard } from "./automationSendGuard";
import { coordinatedSend, InboxCoordinationError, replyState } from "./inboxSendCoordination";
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { activityEvents, messages, type Message } from "@shared/schema";
import { canInterpretHousingContinuation, classifyRgeWhatsAppTurn, fairHousingConcern } from "@shared/rgeWhatsAppReplyPolicy";
import type { InventoryMatchResult } from "@shared/inventory/inventoryMatchTypes";
import { db } from "../drizzle/db";

export const propertyProfileFingerprint = (profile: unknown) =>
  createHash("sha256").update(JSON.stringify(profile)).digest("hex");

export type PropertyLocale = "en" | "es" | "he";

export async function previouslySharedPropertyIds(userId: string, contactId: string, ignoreMessageId?: string): Promise<string[]> {
  const rows = await db.select({ meta: messages.generationMeta }).from(messages).where(and(
    eq(messages.userId, userId), eq(messages.contactId, contactId), eq(messages.direction, "outbound"),
    ignoreMessageId ? ne(messages.id, ignoreMessageId) : undefined,
    inArray(messages.status, ["pending", "sent", "delivered", "read"]),
    sql`${messages.generationMeta}->>'propertyDeliveryMode' IN ('auto', 'approved')`,
  )).orderBy(desc(messages.createdAt)).limit(100);
  return [...new Set(rows.flatMap(({ meta }) => (meta as { listingIds?: string[] })?.listingIds ?? []))];
}

export function propertyDeliveryText(matches: InventoryMatchResult[], language: PropertyLocale, rental: boolean) {
  const intro = {
    en: "Here are a few properties that fit your search:",
    es: "Estas propiedades encajan con tu búsqueda:",
    he: "הנה כמה נכסים שמתאימים לחיפוש שלך:",
  }[language];
  const labels = {
    en: { beds: "bedrooms", baths: "bathrooms", day: "per day", week: "per week", month: "per month", year: "per year" },
    es: { beds: "dormitorios", baths: "baños", day: "por día", week: "por semana", month: "por mes", year: "por año" },
    he: { beds: "חדרי שינה", baths: "חדרי רחצה", day: "ליום", week: "לשבוע", month: "לחודש", year: "לשנה" },
  }[language];
  const cards = matches.map(({ listing, shareUrl, reasons }, index) => {
    const price = listing.sheets?.price;
    const amount = price ? Number(price.amount) : (listing.priceCents ?? 0) / 100;
    const currency = price?.currency ?? listing.currency;
    if (!shareUrl || !currency || !/^[A-Z]{3}$/.test(currency) || !Number.isFinite(amount) || amount <= 0) return;
    const period = rental ? (listing.sheets ? price?.rentalPeriod : "month") : undefined;
    if (rental && !period) return;
    const priceLabel = new Intl.NumberFormat(language, { style: "currency", currency, currencyDisplay: "code" }).format(amount);
    const city = listing.city?.trim();
    const safeCity = city && /^[\p{L}\p{M} .’'-]{1,100}$/u.test(city) ? city : null;
    const facts = [
      safeCity, [priceLabel, period && labels[period]].filter(Boolean).join(" "),
      listing.beds != null && `${listing.beds} ${labels.beds}`,
      listing.baths != null && `${listing.baths} ${labels.baths}`,
    ].filter(Boolean).join(" · ");
    if (fairHousingConcern(facts)) return;
    const conditionalReason = reasons.includes("Within conditional budget with a verified pool") ? {
      en: "Fits your higher budget for a property with a pool.",
      es: "Encaja en tu presupuesto ampliado para una propiedad con piscina.",
      he: "מתאים לתקציב הגבוה יותר שהגדרת לנכס עם בריכה.",
    }[language] : undefined;
    return [`${index + 1}. ${facts}`, conditionalReason, shareUrl].filter(Boolean).join("\n");
  });
  if (!cards.length || cards.some(card => !card)) return;
  return [intro, ...cards].join("\n\n");
}

export function isDeliveredPropertyMessage(message: Message | undefined) {
  const meta = message?.generationMeta as { propertyDeliveryMode?: string; listingIds?: string[] } | undefined;
  return !!message && message.direction === "outbound" && ["delivered", "read"].includes(message.status) &&
    !!meta?.listingIds?.length && ["auto", "approved"].includes(meta.propertyDeliveryMode ?? "");
}

export async function getPropertyReview(userId: string, contactId: string) {
  const [review] = await db.select().from(activityEvents).where(and(
    eq(activityEvents.userId, userId), eq(activityEvents.contactId, contactId),
    sql`${activityEvents.eventData}->>'kind' = 'rge_property_recommendation_review'`,
  )).orderBy(desc(activityEvents.createdAt)).limit(1);
  if (!review?.conversationId) return;
  const data = review.eventData as {
    status: string; inboundMessageId: string; profileFingerprint?: string; locale?: PropertyLocale;
    recommendations: { listingId: string }[];
  };
  if (data.status !== "pending_approval" || !data.profileFingerprint) return;
  return { id: review.id, conversationId: review.conversationId, ...data };
}

export function propertyResponseAnchor(rows: Message[], inbound: Message, epoch?: number) {
  const preceding = rows.at(-2);
  if (!preceding || preceding.userId !== inbound.userId || preceding.contactId !== inbound.contactId ||
      preceding.conversationId !== inbound.conversationId || preceding.direction !== "outbound" || !["sent", "delivered", "read"].includes(preceding.status)) return;
  const precedingMeta = preceding.generationMeta as {
    source?: string; deliveredMessageId?: string; propertyClarificationFor?: string;
  } | null;
  const referenced = precedingMeta?.source === "rge_property_follow_up"
    ? precedingMeta.deliveredMessageId : precedingMeta?.propertyClarificationFor;
  const batch = referenced ? rows.find(message => message.id === referenced) : preceding;
  if (!batch || !isDeliveredPropertyMessage(batch) || batch.userId !== inbound.userId ||
      batch.conversationId !== inbound.conversationId || batch.contactId !== inbound.contactId ||
      !batch.createdAt || !inbound.createdAt || inbound.createdAt.getTime() < batch.createdAt.getTime() ||
      inbound.createdAt.getTime() - batch.createdAt.getTime() > 86_400_000) return;
  const meta = batch.generationMeta as {
    listingIds: string[]; propertyEpoch?: number; propertyLocale?: PropertyLocale; propertyProfile?: string;
  };
  if (epoch !== undefined && meta.propertyEpoch !== epoch) return;
  return {
    messageId: batch.id, reply: preceding, batch, listingIds: meta.listingIds, locale: meta.propertyLocale ?? "en", profile: meta.propertyProfile,
    awaitingSelection: precedingMeta?.propertyClarificationFor === batch.id,
  };
}

export function propertyContinuationAnchor(rows: Message[], inbound: Message) {
  const unanswered: Array<{ id: string; content: string }> = [];
  let index = rows.length - 2;
  for (; index >= 0 && rows[index].direction === "inbound"; index--) {
    const row = rows[index];
    const content = customerAuthoredText(row.content ?? "");
    if (unanswered.length === 6 || row.userId !== inbound.userId || row.contactId !== inbound.contactId ||
        row.conversationId !== inbound.conversationId || row.contentType !== "text" ||
        !row.createdAt || !inbound.createdAt || row.createdAt > inbound.createdAt ||
        (row.generatedBy && row.generatedBy !== "human") || !canInterpretHousingContinuation(content) ||
        classifyRgeWhatsAppTurn(content).kind === "human_review" || fairHousingConcern(content)) return;
    unanswered.unshift({ id: row.id, content: content.slice(0, 600) });
  }
  const delivery = propertyResponseAnchor([...rows.slice(0, index + 1), inbound], inbound);
  if (delivery) return { ...delivery, unanswered, unansweredCount: unanswered.length };
}

export function isUnspecifiedPropertyInterest(inquiry: string) {
  return /^(?:yes(?:,? (?:please|i(?:'d| would) like to see (?:one|it|the property)))?|i(?:'m| am) interested|i want to see one|s[ií](?:,? (?:por favor|me interesa|quiero ver (?:una|la propiedad)))?|me interesa|כן(?:,? (?:בבקשה|אני רוצה לראות (?:נכס|אותו)))?|אני מעוניי(?:ן|נת))[.!?]*$/iu.test(inquiry.trim());
}

export function propertySelectionIndex(inquiry: string) {
  const value = inquiry.trim().toLowerCase().replace(/[.!?]+$/u, "");
  const number = value.match(/^(?:(?:number|número|מספר)\s+)?([1-3])$/u);
  if (number) return Number(number[1]) - 1;
  const ordinals = [
    /^(?:(?:the )?first(?: one)?|(?:la )?primera|הראשונ[הן])$/iu,
    /^(?:(?:the )?second(?: one)?|(?:la )?segunda|השני(?:יה)?)$/iu,
    /^(?:(?:the )?third(?: one)?|(?:la )?tercera|השלישי(?:ת)?)$/iu,
  ];
  return ordinals.findIndex(ordinal => ordinal.test(value));
}

export async function propertyReviewAlreadySent(workspace: string, contactId: string, reviewId: string) {
  const [row] = await db.select({ id: messages.id }).from(messages).where(and(
    eq(messages.userId, workspace), eq(messages.contactId, contactId), eq(messages.direction, "outbound"),
    inArray(messages.status, ["pending", "sent", "delivered", "read"]),
    sql`${messages.generationMeta}->>'propertyReviewId' = ${reviewId}`,
  )).limit(1);
  return !!row;
}

export async function approvePropertyReview(
  workspace: string, actorId: string, contactId: string, reviewId: string, listingIds: string[],
  dependencies: {
    match?: typeof findMatchingListingsForContact;
    coordinate?: typeof coordinatedSend;
    send?: typeof channelService.sendMessage;
  } = {},
) {
  const review = await getPropertyReview(workspace, contactId);
  if (!review || review.id !== reviewId || listingIds.some(id =>
    !review.recommendations.some(candidate => candidate.listingId === id))) throw new InboxCoordinationError("property_review_expired");

  const target = { workspaceId: workspace, contactId, conversationId: review.conversationId, channel: "whatsapp" } as const;
  const resolveDelivery = async () => {
    const [contact, conversation, canonical, recent, latestReview] = await Promise.all([
      storage.getContact(target.contactId), storage.getConversation(target.conversationId),
      storage.getConversationByContactAndChannel(target.contactId, "whatsapp"),
      storage.getMessages(target.conversationId, 30), getPropertyReview(workspace, target.contactId),
    ]);
    if (!contact || contact.userId !== workspace || conversation?.userId !== workspace ||
        conversation.contactId !== contact.id || canonical?.id !== conversation.id ||
        !conversation.windowExpiresAt || conversation.windowExpiresAt.getTime() <= Date.now() ||
        contactHasDoNotContact(contact).blocked || latestReview?.id !== review.id ||
        [...recent].reverse().find(message => message.direction === "inbound")?.id !== review.inboundMessageId) {
      throw new InboxCoordinationError("property_review_expired");
    }
    const profile = readBuyerPreferenceProfile(contact);
    if (propertyProfileFingerprint(profile) !== review.profileFingerprint || fairHousingConcern(JSON.stringify(profile))) {
      throw new InboxCoordinationError("property_review_expired");
    }
    const current = await (dependencies.match ?? findMatchingListingsForContact)(contact.id, workspace, {
      includeSheets: true, requireCurrentInventory: true, requireShareLinks: true, listingIds, limit: 3,
    });
    const ordered = listingIds.flatMap(id => current.matches.filter(match => match.listingId === id));
    const content = ordered.length === listingIds.length &&
      propertyDeliveryText(ordered, review.locale ?? "en", profile.transactionIntent?.value === "rent");
    if (!content) throw new InboxCoordinationError("property_inventory_changed");
    return content;
  };
  const content = await resolveDelivery();
  const control = readConversationAiControl((await storage.getConversation(target.conversationId))?.aiControl);
  const revision = (await replyState(target)).revision;
  const attemptId = `${review.id}:approval`;
  return (dependencies.coordinate ?? coordinatedSend)({
    ...target, actorId, attemptId, revision, approvedPropertyBatch: true, payload: { content, listingIds },
    beforeDispatch: async pendingId => {
      if (content !== await resolveDelivery()) throw new InboxCoordinationError("property_inventory_changed");
      const previous = await previouslySharedPropertyIds(workspace, target.contactId, pendingId);
      if (listingIds.some(id => previous.includes(id))) throw new InboxCoordinationError("properties_already_shared");
    },
  }, async () => {
    const guarded = await withAutomationSendGuard({
      userId: workspace, contactId: target.contactId, conversationId: target.conversationId,
      channel: "whatsapp", source: "delayed_job", idempotencyKey: attemptId,
    }, () => (dependencies.send ?? channelService.sendMessage.bind(channelService))({
      userId: workspace, contactId: target.contactId, forceChannel: "whatsapp", suppressFallback: true,
      enforceWhatsAppCustomerServiceWindow: true, sentByUserId: actorId, generatedBy: "human", content,
      generationMeta: { listingIds, propertyDeliveryMode: "approved", propertyLocale: review.locale ?? "en", propertyReviewId: review.id,
        propertyProfile: review.profileFingerprint, propertyEpoch: control.generationEpoch },
    }));
    return guarded.ok ? guarded.result : { success: false };
  });
}
