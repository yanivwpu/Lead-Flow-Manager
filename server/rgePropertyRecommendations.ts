import { preferredCustomerName } from "@shared/customerRapport";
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
import { resolveDeliveredPropertyReference } from "./rgePropertyReaction";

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

export function verifiedPropertyFirstName(
  contact: { id: string; userId: string; name?: string | null; customerNameMemory?: unknown },
  history: Message[],
  conversationId: string,
) {
  if ((contact.customerNameMemory as { recordedAt?: number } | null)?.recordedAt) {
    return preferredCustomerName(contact.customerNameMemory) ?? undefined;
  }
  const name = contact.name?.trim();
  if (!name || !/^[\p{L}\p{M}’'-]+(?: +[\p{L}\p{M}’'-]+){0,3}$/u.test(name) ||
      /\b(?:llc|ltd|inc|corp|group|realty|properties|homes|team|agency|company|brokerage)\b|בע״מ|נדל״ן/iu.test(name)) return;
  const firstName = name.split(/ +/)[0];
  if (firstName.length > 40) return;
  for (const message of [...history].reverse()) {
    if (message.direction !== "inbound" || message.userId !== contact.userId || message.contactId !== contact.id ||
        message.conversationId !== conversationId || (message.generatedBy && message.generatedBy !== "human")) continue;
    const introduction = customerAuthoredText(message.content).match(/(?:^|[.!?\n] *)(?:my (?:first )?name is|me llamo|mi nombre es|קוראים לי|שמי) +([^.!?,;\n]+)(?=$|[.!?,;\n])/iu);
    if (!introduction) continue;
    const stated = introduction[1].trim().normalize("NFKC").toLocaleLowerCase();
    if ([name, firstName].some(value => value.normalize("NFKC").toLocaleLowerCase() === stated)) return firstName;
    return;
  }
}

export function propertyOutreachDraft(matches: InventoryMatchResult[], language: PropertyLocale, rental: boolean, firstName?: string, additional = false) {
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
    return [matches.length === 1 ? facts : `${index + 1}. ${facts}`, conditionalReason, shareUrl].filter(Boolean).join("\n");
  });
  if (!cards.length || cards.some(card => !card)) return;
  const single = matches.length === 1;
  const beds = single ? matches[0].listing.beds : null;
  const bedroomCount = beds != null && Number(beds) > 0 && Number.isInteger(Number(beds)) ? Number(beds) : null;
  const house = single && matches[0].listing.propertyType?.toLowerCase() === "house";
  const intro = {
    en: single
      ? `I found ${additional ? "another" : "a"} ${bedroomCount ? `${bedroomCount}-bedroom ` : ""}${house ? "house" : "property"} that looks like a good fit for your search.`
      : additional ? "I found a few more options that fit your search." : "I found a few properties that fit what you're looking for.",
    es: single
      ? `Encontré ${additional ? (house ? "otra casa" : "otra propiedad") : (house ? "una casa" : "una propiedad")}${bedroomCount ? ` de ${bedroomCount} ${bedroomCount === 1 ? "dormitorio" : "dormitorios"}` : ""} que parece encajar con tu búsqueda.`
      : additional ? "Encontré más opciones que encajan con tu búsqueda." : "Encontré varias propiedades que encajan con lo que buscas.",
    he: single
      ? `מצאתי ${house ? "בית" : "נכס"}${additional ? " נוסף" : ""}${bedroomCount ? ` עם ${bedroomCount} חדרי שינה` : ""} שנראה מתאים לחיפוש שלך.`
      : additional ? "מצאתי עוד כמה אפשרויות שמתאימות לחיפוש שלך." : "מצאתי כמה נכסים שמתאימים למה שחיפשת.",
  }[language];
  const close = {
    en: "Let me know what you think. I’d be happy to answer questions or help coordinate a showing.",
    es: "Cuéntame qué te parece. Con gusto responderé tus preguntas o te ayudaré a coordinar una visita.",
    he: "אשמח לשמוע מה דעתך, לענות על שאלות ולעזור בתיאום ביקור בנכס.",
  }[language];
  const greeting = firstName ? `${{ en: "Hi", es: "Hola", he: "שלום" }[language]} ${firstName},\n\n` : "";
  return { note: `${greeting}${intro} ${close}`, attachment: cards.join("\n\n") };
}

export function propertyDeliveryText(matches: InventoryMatchResult[], language: PropertyLocale, rental: boolean, firstName?: string, additional = false) {
  const draft = propertyOutreachDraft(matches, language, rental, firstName, additional);
  return draft && `${draft.note}\n\n${draft.attachment}`;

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
    verifiedSearch?: boolean;
    recommendations: { listingId: string }[];
  };
  if (data.status !== "pending_approval" || !data.profileFingerprint) return;
  return { id: review.id, conversationId: review.conversationId, ...data };
}

async function propertyResponseAnchor(rows: Message[], inbound: Message, preceding: Message | undefined) {
  if (!preceding || preceding.userId !== inbound.userId || preceding.contactId !== inbound.contactId ||
      preceding.conversationId !== inbound.conversationId || preceding.direction !== "outbound" || !["sent", "delivered", "read"].includes(preceding.status)) return;
  const precedingMeta = preceding.generationMeta as {
    source?: string; deliveredMessageId?: string; propertyClarificationFor?: string; propertyContextFor?: string;
  } | null;
  const factualReply = preceding.generatedBy === "ai_brain" && precedingMeta?.source === "rge_whatsapp_ai_reply" &&
    !!precedingMeta.propertyContextFor;
  const referenced = preceding.generatedBy === "ai_brain"
    ? precedingMeta?.source === "rge_property_follow_up" ? precedingMeta.deliveredMessageId :
      factualReply ? precedingMeta?.propertyContextFor : precedingMeta?.propertyClarificationFor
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
    propertyVerifiedSearchInboundId?: string;
  };
  return {
    messageId: batch.id, epoch: meta.propertyEpoch, reply: preceding, batch, listingIds: meta.listingIds,
    locale: meta.propertyLocale ?? "en", kind: meta.propertySearchKind, factualReply,
    verifiedSearch: typeof meta.propertyVerifiedSearchInboundId === "string"
      ? { inboundId: meta.propertyVerifiedSearchInboundId, conversationId: batch.conversationId } : undefined,
  };
}

export async function propertyContinuationAnchor(rows: Message[], inbound: Message, flyerReference?: string) {
  if (flyerReference) {
    for (const row of [...rows].reverse()) {
      if (!isDeliveredPropertyMessage(row) || !row.content?.includes(flyerReference)) continue;
      const delivery = await propertyResponseAnchor(rows, inbound, row);
      if (delivery && resolveDeliveredPropertyReference(flyerReference, delivery.listingIds, [], row.content).length === 1) {
        return { ...delivery, unanswered: [], unansweredCount: 0 };
      }
    }
    return;
  }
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
    outreach?: { conversationId: string; attemptId: string; note: string; attachment?: string };
  } = {},
) {
  const outreach = dependencies.outreach;
  const pending = await getPropertyReview(workspace, contactId);
  const listed = pending && listingIds.every(id => pending.recommendations.some(candidate => candidate.listingId === id));
  const review = listed && (!outreach || outreach.conversationId === pending.conversationId) ? pending : undefined;
  if (reviewId && review?.id !== reviewId) throw new InboxCoordinationError("property_review_expired");
  const conversationId = review?.conversationId ?? outreach?.conversationId;
  if (!conversationId || (!review && listingIds.length !== 1)) throw new InboxCoordinationError("property_review_expired");
  const note = outreach?.note.trim();
  const normalizedNote = note?.normalize("NFKC");
  // Editable outreach is a text introduction. The server owns listing facts and links.
  if (normalizedNote && (fairHousingConcern(normalizedNote) || /(?:[:/@\\]|\.[\p{L}]{2,}|[\u200B-\u200F\u202A-\u202E\u2060])/u.test(normalizedNote))) {
    throw new InboxCoordinationError("property_outreach_invalid");
  }
  const target = { workspaceId: workspace, contactId, conversationId, channel: "whatsapp" } as const;
  const verifiedSearch = review?.verifiedSearch === true ? { inboundId: review.inboundMessageId, conversationId } : undefined;
  const resolveDelivery = async (pendingId?: string) => {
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
      includeSheets: true, requireCurrentInventory: true, requireShareLinks: true, listingIds, limit: 3, verifiedSearch,
    });
    const ordered = listingIds.flatMap(id => current.matches.filter(match => match.listingId === id));
    const locale = review?.locale ?? housingLanguage(inbound.content ?? "");
    const previous = await previouslySharedPropertyIds(workspace, contactId, pendingId);
    const draft = ordered.length === listingIds.length && propertyOutreachDraft(
      ordered, locale, profile.transactionIntent?.value === "rent",
      previous.length ? undefined : verifiedPropertyFirstName(contact, recent, conversationId), previous.length > 0,
    );
    if (!draft || (outreach?.attachment !== undefined && outreach.attachment !== draft.attachment)) {
      throw new InboxCoordinationError("property_inventory_changed");
    }
    const content = [note ?? draft.note, draft.attachment].filter(Boolean).join("\n\n");
    return { content, locale, inboundId: inbound.id,
      fingerprint: propertyProfileFingerprint(profile), rental: profile.transactionIntent?.value === "rent" };
  };
  const { content, rental, locale, fingerprint, inboundId } = await resolveDelivery();
  const control = readConversationAiControl((await storage.getConversation(target.conversationId))?.aiControl);
  const revision = (await replyState(target)).revision;
  const attemptId = outreach ? `property-outreach:${outreach.attemptId}` : `${review!.id}:approval`;
  return (dependencies.coordinate ?? coordinatedSend)({
    ...target, actorId, attemptId, revision, approvedPropertyBatch: true, payload: { content, listingIds },
    beforeDispatch: async pendingId => {
      const fresh = await resolveDelivery(pendingId);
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
        ...(verifiedSearch && { propertyVerifiedSearchInboundId: verifiedSearch.inboundId }),
        propertySearchKind: rental ? "rental" : "buyer" },
    }));
    return guarded.ok ? guarded.result : { success: false };
  });
}
