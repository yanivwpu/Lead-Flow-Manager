import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { activityEvents, contacts, messages } from "@shared/schema";
import { customerAuthoredText } from "@shared/buyerPreferenceEvidence";
import { preferredCustomerName } from "@shared/customerRapport";
import { db } from "../drizzle/db";
import { readBuyerPreferenceProfile } from "./buyerPreferenceService";
import { rapportForName } from "./customerRapport";
import {
  HOUSING_CONTINUATION_HISTORY_LIMIT, applyHousingContinuation, housingContinuationAnchor, housingNameRecallContext,
  renderHousingApprovalReply, renderHousingNameRecall,
} from "./rgeWhatsAppConversation";
import { useSavedHousingPreferences } from "./rgeWhatsAppPreferenceMemory";

// Called only by the existing isolated RGE QA startup acceptance check.
export async function runRgeQaPropertyRecallAcceptance() {
  const owner = "2f863f66-7e8f-4bff-80f9-87905ddd97ac";
  const preferenceId = "a719f674-955e-475d-96f0-3f0c85926a4f";
  const recallId = "84359d1b-6b36-4627-a02f-1f6034478f85";
  const report = await db.transaction(async tx => {
    const rows = (await tx.select().from(messages).where(and(eq(messages.userId, owner), sql`
      ${messages.conversationId} = (SELECT inbound.conversation_id FROM messages AS inbound
        WHERE inbound.user_id = ${owner} AND inbound.id = ${recallId} AND inbound.direction = 'inbound')
      AND ${messages.createdAt} <= (SELECT inbound.created_at FROM messages AS inbound WHERE inbound.id = ${recallId})
    `)).orderBy(desc(messages.createdAt), desc(messages.id)).limit(HOUSING_CONTINUATION_HISTORY_LIMIT)).reverse();
    const inquiry = rows.at(-1);
    const preferenceIndex = rows.findIndex(row => row.id === preferenceId && row.direction === "inbound");
    if (inquiry?.id !== recallId || preferenceIndex < 0) return { outcome: "missing_inbounds" };
    const approval = rows.slice(preferenceIndex + 1).find(row => row.direction === "outbound" &&
      (row.generationMeta as { inboundMessageId?: string } | null)?.inboundMessageId === preferenceId);
    const meta = approval?.generationMeta as { inboundMessageId?: string; housingContext?: { epoch: number } } | null;
    if (!approval || meta?.inboundMessageId !== preferenceId || !meta.housingContext) return { outcome: "missing_approval" };
    const anchor = housingContinuationAnchor(rows, meta.housingContext.epoch);
    const recall = housingNameRecallContext(anchor, customerAuthoredText(inquiry.content));
    if (!recall || anchor?.reply.id !== approval.id) return { outcome: "missing_recall_context" };
    const [contact] = await tx.select().from(contacts).where(and(
      eq(contacts.id, inquiry.contactId), eq(contacts.userId, owner),
    )).limit(1);
    const [review] = await tx.select({
      status: sql<string>`${activityEvents.eventData}->>'status'`,
      count: sql<number>`jsonb_array_length(${activityEvents.eventData}->'recommendations')`,
    }).from(activityEvents).where(and(eq(activityEvents.userId, owner), eq(activityEvents.contactId, inquiry.contactId),
      eq(activityEvents.conversationId, inquiry.conversationId),
      eq(activityEvents.id, `rge_whatsapp_ai_reply:${owner}:${preferenceId}:property-review`))).limit(1);
    const [oldRecall] = await tx.select({ recovery: sql<string>`${messages.generationMeta}->>'recovery'` })
      .from(messages).where(and(eq(messages.userId, owner), eq(messages.conversationId, inquiry.conversationId),
        eq(messages.direction, "outbound"), inArray(messages.status, ["sent", "delivered", "read"]),
        sql`${messages.generationMeta}->>'inboundMessageId' = ${recallId}`)).limit(1);
    const name = preferredCustomerName(contact?.customerNameMemory);
    if (!contact || !name || !review?.count) {
      return { outcome: "missing_saved_name_or_review" };
    }
    const recentReplies = rows.slice(0, preferenceIndex).filter(row => row.direction === "outbound" &&
      ["sent", "delivered", "read"].includes(row.status)).slice(-3).map(row => row.content);
    const preference = customerAuthoredText(rows[preferenceIndex].content);
    const prior = housingContinuationAnchor(rows.slice(0, preferenceIndex + 1), meta.housingContext.epoch);
    if (!prior) return { outcome: "missing_preference_context" };
    const continued = applyHousingContinuation(prior.context, preference, {}, false);
    const nextContext = { ...recall.context, criteria: {
      ...recall.context.criteria, pool: continued?.criteria.pool,
      propertyType: continued?.criteria.propertyType ?? recall.context.criteria.propertyType,
    } };
    const firstReply = renderHousingApprovalReply(nextContext, preference, true, rapportForName(name, recentReplies));
    const replayRows = rows.map(row => row.id === approval.id ? {
      ...row, content: firstReply, generationMeta: { ...meta, housingContext: nextContext },
    } : row);
    const replayAnchor = housingContinuationAnchor(replayRows, meta.housingContext.epoch);
    const replay = housingNameRecallContext(replayAnchor, customerAuthoredText(inquiry.content));
    if (!replay) return { outcome: "replay_held" };
    const secondReply = renderHousingNameRecall(replay.request,
      useSavedHousingPreferences(replay.context, readBuyerPreferenceProfile(contact)), name);
    return { outcome: "passed", previousRecovery: oldRecall?.recovery, review, replies: [firstReply, secondReply] };
  }, { accessMode: "read only" });
  console.info("[RgeQaPropertyRecallAcceptance]", JSON.stringify(report));
}
