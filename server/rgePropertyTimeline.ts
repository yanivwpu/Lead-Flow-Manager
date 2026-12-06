import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { inventoryListings, messages, type ActivityEvent } from "@shared/schema";
import { fairHousingConcern } from "@shared/rgeWhatsAppReplyPolicy";
import { db } from "../drizzle/db";

type PropertyMeta = {
  kind?: string;
  listingIds?: string[];
  recommendations?: { listingId: string }[];
  selectedPropertyIds?: string[];
  selectedPropertyId?: string;
  deliveredMessageId?: string;
  needsPropertyClarification?: boolean;
  propertyDeliveryMode?: string;
  source?: string;
};

export async function projectPropertyTimeline(userId: string, contactId: string, events: ActivityEvent[]) {
  const rows = await db.select({
    id: messages.id, conversationId: messages.conversationId, createdAt: messages.createdAt,
    status: messages.status, meta: messages.generationMeta, content: messages.content,
  }).from(messages).where(and(
    eq(messages.userId, userId), eq(messages.contactId, contactId), eq(messages.direction, "outbound"),
    sql`(${messages.generationMeta}->>'propertyDeliveryMode' IN ('auto','approved')
      OR ${messages.generationMeta}->>'source' = 'rge_property_follow_up')`,
  )).orderBy(desc(messages.createdAt)).limit(50);
  const metaById = new Map(rows.map(row => [row.id, row.meta as PropertyMeta]));
  const evidence = [
    ...events.flatMap(event => {
      const meta = event.eventData as PropertyMeta | null;
      if (!meta) return [];
      const selected = meta.selectedPropertyIds?.length ? meta.selectedPropertyIds : meta.selectedPropertyId ? [meta.selectedPropertyId] : [];
      if (meta.kind === "rge_property_response") return [{
        id: event.id, conversationId: event.conversationId, createdAt: event.createdAt,
        propertyStatus: selected.length ? "showing" : meta.needsPropertyClarification ? "clarification" : "interest",
        listingIds: selected.length ? selected : meta.listingIds ?? [],
      }];
      if (meta.kind !== "rge_property_delivery" && meta.kind !== "rge_property_recommendation_review") return [];
      return [{ id: event.id, conversationId: event.conversationId, createdAt: event.createdAt,
        propertyStatus: meta.kind === "rge_property_delivery" ? "delivered" : "prepared",
        listingIds: meta.listingIds ?? meta.recommendations?.map(item => item.listingId) ?? [] }];
    }),
    ...rows.map(row => {
      const meta = metaById.get(row.id);
      return { id: row.id, conversationId: row.conversationId, createdAt: row.createdAt,
        propertyStatus: row.status === "failed" ? "failed" : row.status === "pending" ? "pending" :
          meta?.source === "rge_property_follow_up" ? "followUp" : meta?.propertyDeliveryMode === "approved" ? "approved" : "sent",
        listingIds: meta?.listingIds ?? metaById.get(meta?.deliveredMessageId ?? "")?.listingIds ?? [] };
    }),
  ];
  const listingIds = [...new Set(evidence.flatMap(item => item.listingIds))];
  const listings = listingIds.length ? await db.select({
    id: inventoryListings.id, city: inventoryListings.city, details: inventoryListings.listingDetails,
    cents: inventoryListings.priceCents, currency: inventoryListings.currency,
  }).from(inventoryListings).where(and(eq(inventoryListings.userId, userId), inArray(inventoryListings.id, listingIds))) : [];
  const listingById = new Map(listings.map(listing => [listing.id, listing]));
  const replaced = new Set(evidence.map(item => item.id));
  for (const event of events) {
    if (event.eventType !== "message") continue;
    const data = event.eventData as { direction?: string; preview?: string } | null;
    if (data?.direction === "outbound" && data.preview && rows.some(row =>
      row.conversationId === event.conversationId && row.content?.slice(0, 100) === data.preview &&
      row.createdAt && event.createdAt && Math.abs(event.createdAt.getTime() - row.createdAt.getTime()) < 5_000)) replaced.add(event.id);
  }
  return { replaced, items: evidence.map(({ listingIds: ids, ...item }) => ({
    ...item, eventType: "property",
    properties: ids.flatMap(id => {
      const listing = listingById.get(id);
      if (!listing) return [];
      const sheets = (listing.details as { sheets?: { title?: string; originalPrice?: { amount: string; currency: string } } } | null)?.sheets;
      const title = sheets?.title || listing.city;
      const safeTitle = title && /^[\p{L}\p{M}\p{N} .’'-]{1,100}$/u.test(title) && !fairHousingConcern(title) ? title : null;
      const amount = sheets?.originalPrice ? Number(sheets.originalPrice.amount) : (listing.cents ?? 0) / 100;
      const currency = sheets?.originalPrice?.currency ?? listing.currency;
      return [{ title: safeTitle, amount: Number.isFinite(amount) && amount > 0 ? amount : null,
        currency: currency && /^[A-Z]{3}$/u.test(currency) ? currency : null }];
    }),
  })) };
}
