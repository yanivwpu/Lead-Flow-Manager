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
import { canInterpretHousingContinuation, classifyRgeWhatsAppTurn, fairHousingConcern, housingLanguage } from "@shared/rgeWhatsAppReplyPolicy";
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
  const intro = (matches.length === 1 ? {
    en: "Here is a property that fits your search:",
    es: "Esta propiedad encaja con tu búsqueda:",
    he: "הנה נכס שמתאים לחיפוש שלך:",
  } : {
    en: "Here are a few properties that fit your search:",
    es: "Estas propiedades encajan con tu búsqueda:",
    he: "הנה כמה נכסים שמתאימים לחיפוש שלך:",
  })[language];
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
    const priceLabel = new Intl.NumberFormat(language, { style: "currency", currency, currencyDisplay: "code", minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(amount);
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

async function propertyResponseAnchor(rows: Message[], inbound: Message, preceding: Message | undefined) {
  if (!preceding || preceding.userId !== inbound.userId || preceding.contactId !== inbound.contactId ||
      preceding.conversationId !== inbound.conversationId || preceding.direction !== "outbound" || !["sent", "delivered", "read"].includes(preceding.status)) return;
  const precedingMeta = preceding.generationMeta as {
    source?: string; deliveredMessageId?: string; propertyClarificationFor?: string;
  } | null;
  const referenced = preceding.generatedBy === "ai_brain"
    ? precedingMeta?.source === "rge_property_follow_up" ? precedingMeta.deliveredMessageId : precedingMeta?.propertyClarificationFor
    : undefined;
  // The pending question carries the confirmed batch ID. A recent-message limit
  // must not discard that batch while the pending question is still in scope.
  const batch = referenced ? rows.find(message => message.id === referenced) ?? await storage.getMessage(referenced) : preceding;
  if (!batch || !isDeliveredPropertyMessage(batch) || batch.userId !== inbound.userId ||
      batch.conversationId !== inbound.conversationId || batch.contactId !== inbound.contactId ||
      !batch.createdAt || !inbound.createdAt || inbound.createdAt.getTime() < batch.createdAt.getTime() ||
      inbound.createdAt.getTime() - batch.createdAt.getTime() > 86_400_000) return;
  const meta = batch.generationMeta as {
    listingIds: string[]; propertyEpoch?: number; propertyLocale?: PropertyLocale; propertySearchKind?: "buyer" | "rental";
  };
  return {
    messageId: batch.id, epoch: meta.propertyEpoch, reply: preceding, batch, listingIds: meta.listingIds, locale: meta.propertyLocale ?? "en", kind: meta.propertySearchKind,
  };
}

export async function propertyContinuationAnchor(rows: Message[], inbound: Message) {
  const unanswered: Array<{ id: string; content: string }> = [];
  let index = rows.length - 2;
  for (; index >= 0; index--) {
    const row = rows[index];
    if (row.userId !== inbound.userId || row.contactId !== inbound.contactId ||
        row.conversationId !== inbound.conversationId || !row.createdAt ||
        !inbound.createdAt || row.createdAt > inbound.createdAt) return;
    if (row.direction === "outbound") {
      const meta = row.generationMeta as { source?: string } | null;
      if (row.status === "failed" && row.generatedBy === "ai_brain" && meta?.source === "rge_whatsapp_ai_reply") continue;
      break;
    }
    const content = customerAuthoredText(row.content ?? "");
    if (unanswered.length === 12 || row.contentType !== "text" ||
        (row.generatedBy && row.generatedBy !== "human") || !canInterpretHousingContinuation(content) ||
        classifyRgeWhatsAppTurn(content).kind === "human_review" || fairHousingConcern(content)) return;
    unanswered.unshift({ id: row.id, content: content.slice(0, 600) });
  }
  const delivery = await propertyResponseAnchor(rows, inbound, rows[index]);
  if (delivery) return { ...delivery, unanswered, unansweredCount: unanswered.length };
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
  workspace: string, actorId: string, contactId: string, reviewId: string | undefined, listingIds: string[],
  dependencies: {
    match?: typeof findMatchingListingsForContact;
    coordinate?: typeof coordinatedSend;
    send?: typeof channelService.sendMessage;
    outreach?: { conversationId: string; attemptId: string; note: string };
  } = {},
) {
  const outreach = dependencies.outreach;
  const pending = await getPropertyReview(workspace, contactId);
  const listed = pending && listingIds.every(id => pending.recommendations.some(candidate => candidate.listingId === id));
  const review = listed && (!outreach || outreach.conversationId === pending.conversationId) ? pending : undefined;
  if (reviewId && review?.id !== reviewId) throw new InboxCoordinationError("property_review_expired");
  const conversationId = review?.conversationId ?? outreach?.conversationId;
  if (!conversationId || (!review && listingIds.length !== 1)) throw new InboxCoordinationError("property_review_expired");
  const note = outreach?.note.trim().normalize("NFKC");
  // Editable outreach is a text introduction. The server owns listing facts and links.
  if (note && (fairHousingConcern(note) || /(?:[:/@\\]|\.[\p{L}]{2,}|[\u200B-\u200F\u202A-\u202E\u2060])/u.test(note))) {
    throw new InboxCoordinationError("property_outreach_invalid");
  }
  const target = { workspaceId: workspace, contactId, conversationId, channel: "whatsapp" } as const;
  const resolveDelivery = async () => {
    const [contact, conversation, canonical, recent, latestReview] = await Promise.all([
      storage.getContact(target.contactId), storage.getConversation(target.conversationId),
      storage.getConversationByContactAndChannel(target.contactId, "whatsapp"),
      storage.getMessages(target.conversationId, 30), review ? getPropertyReview(workspace, target.contactId) : undefined,
    ]);
    const inbound = [...recent].reverse().find(message => message.direction === "inbound");
    if (!contact || contact.userId !== workspace || conversation?.userId !== workspace ||
        conversation.contactId !== contact.id || canonical?.id !== conversation.id ||
        !conversation.windowExpiresAt || conversation.windowExpiresAt.getTime() <= Date.now() ||
        contactHasDoNotContact(contact).blocked || !inbound || inbound.userId !== workspace || inbound.contactId !== contactId ||
        (review && (latestReview?.id !== review.id || inbound.id !== review.inboundMessageId))) {
      throw new InboxCoordinationError("property_review_expired");
    }
    const profile = readBuyerPreferenceProfile(contact);
    if ((review && propertyProfileFingerprint(profile) !== review.profileFingerprint) || fairHousingConcern(JSON.stringify(profile))) {
      throw new InboxCoordinationError("property_review_expired");
    }
    const current = await (dependencies.match ?? findMatchingListingsForContact)(contact.id, workspace, {
      includeSheets: true, requireCurrentInventory: true, requireShareLinks: true, listingIds, limit: 3,
    });
    const ordered = listingIds.flatMap(id => current.matches.filter(match => match.listingId === id));
    const locale = review?.locale ?? housingLanguage(inbound.content ?? "");
    const cards = ordered.length === listingIds.length &&
      propertyDeliveryText(ordered, locale, profile.transactionIntent?.value === "rent");
    if (!cards) throw new InboxCoordinationError("property_inventory_changed");
    return { content: [note, cards].filter(Boolean).join("\n\n"), locale, inboundId: inbound.id,
      fingerprint: propertyProfileFingerprint(profile), rental: profile.transactionIntent?.value === "rent" };
  };
  const { content, rental, locale, fingerprint, inboundId } = await resolveDelivery();
  const control = readConversationAiControl((await storage.getConversation(target.conversationId))?.aiControl);
  const revision = (await replyState(target)).revision;
  const attemptId = outreach ? `property-outreach:${outreach.attemptId}` : `${review!.id}:approval`;
  return (dependencies.coordinate ?? coordinatedSend)({
    ...target, actorId, attemptId, revision, approvedPropertyBatch: true, payload: { content, listingIds },
    beforeDispatch: async pendingId => {
      const fresh = await resolveDelivery();
      if (content !== fresh.content || inboundId !== fresh.inboundId || fingerprint !== fresh.fingerprint) throw new InboxCoordinationError("property_inventory_changed");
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
      generationMeta: { listingIds, propertyDeliveryMode: "approved", propertyLocale: locale, propertyReviewId: review?.id,
        propertyProfile: fingerprint, propertyEpoch: control.generationEpoch,
        propertySearchKind: rental ? "rental" : "buyer" },
    }));
    return guarded.ok ? guarded.result : { success: false };
  });
}
