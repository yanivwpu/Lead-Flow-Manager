import { and, desc, eq, sql } from "drizzle-orm";
import { activityEvents, automationTimerJobs, messages } from "@shared/schema";
import { containsCustomerNameQuestion, extractCustomerName, preferredCustomerName } from "@shared/customerRapport";
import { customerAuthoredText } from "@shared/buyerPreferenceEvidence";
import { canInterpretHousingContinuation, classifyRgeWhatsAppTurn, fairHousingConcern, isContextualHousingCandidate, renewedHousingSearchArea } from "@shared/rgeWhatsAppReplyPolicy";
import { readConversationAiControl } from "@shared/webchatAiPolicy";
import { db } from "../../drizzle/db";
import { readBuyerPreferenceProfile } from "../buyerPreferenceService";
import { resolvePublicFlyerShowing } from "../inventory/publicFlyerShowing";
import { propertyContinuationAnchor } from "../rgePropertyRecommendations";
import { flyerShowingReference } from "../rgePropertyReaction";
import { contextualHousingEvidence, HOUSING_CONTINUATION_HISTORY_LIMIT, housingContinuationAnchor, housingNameAcknowledgment, resolveHousingConversation } from "../rgeWhatsAppConversation";
import { storage } from "../storage";

export async function readRgeQaEligibility(workspace: string, messageId: string) {
  const inbound = await storage.getMessage(messageId);
  if (inbound?.userId !== workspace || inbound.direction !== "inbound" ||
      inbound.contentType !== "text" || !inbound.createdAt) return;
  const [conversation, contact] = await Promise.all([
    storage.getConversation(inbound.conversationId), storage.getContact(inbound.contactId),
  ]);
  if (conversation?.userId !== workspace || conversation.contactId !== inbound.contactId ||
      conversation.channel !== "whatsapp" || contact?.userId !== workspace) return;

  // Keep the boundary in Postgres so sub-millisecond precision is preserved.
  // The worker reads this window in descending order and reverses it.
  const rows = (await db.select().from(messages).where(and(
    eq(messages.userId, workspace), eq(messages.contactId, contact.id),
    eq(messages.conversationId, conversation.id),
    sql`${messages.createdAt} <= (SELECT ${messages.createdAt} FROM ${messages} WHERE ${messages.id} = ${messageId})`,
  )).orderBy(desc(messages.createdAt)).limit(HOUSING_CONTINUATION_HISTORY_LIMIT)).reverse();
  const epoch = readConversationAiControl(conversation.aiControl).generationEpoch;
  const raw = inbound.content ?? "";
  const authored = customerAuthoredText(raw);
  const targetIsLast = rows.at(-1)?.id === inbound.id;
  const resolved = targetIsLast ? resolveHousingConversation(rows, epoch) : undefined;
  const kind = resolved?.classification.kind;
  let anchorRejection: { reason: string; messageId?: string } | undefined;
  const anchor = targetIsLast ? housingContinuationAnchor(rows, epoch, (reason, row) => {
    anchorRejection = { reason, messageId: row?.id };
  }) : undefined;
  if (messageId === "39bbbd89-ba4a-4ac3-a022-894b1c6af814") {
    const [job] = await db.select({ status: automationTimerJobs.status, reason: automationTimerJobs.lastError })
      .from(automationTimerJobs).where(and(eq(automationTimerJobs.userId, workspace),
        eq(automationTimerJobs.dedupKey, `rge_whatsapp_ai_reply:${workspace}:${messageId}`))).limit(1);
    const promptDelivered = Boolean(anchor && !anchor.unansweredCount && containsCustomerNameQuestion(anchor.reply.content));
    const extracted = extractCustomerName(authored, promptDelivered);
    const savedName = preferredCustomerName(contact.customerNameMemory);
    const promptSource = (anchor?.reply.generationMeta as { inboundMessageId?: string } | null)?.inboundMessageId;
    const [review] = promptSource ? await db.select({
      status: sql<string>`${activityEvents.eventData}->>'status'`,
      listingCount: sql<number>`CASE WHEN jsonb_typeof(${activityEvents.eventData}->'recommendations') = 'array'
        THEN jsonb_array_length(${activityEvents.eventData}->'recommendations') END`,
    }).from(activityEvents).where(and(eq(activityEvents.userId, workspace), eq(activityEvents.contactId, contact.id),
      eq(activityEvents.conversationId, conversation.id),
      eq(activityEvents.id, `rge_whatsapp_ai_reply:${workspace}:${promptSource}:property-review`))).limit(1) : [];
    const draft = housingNameAcknowledgment(anchor, authored, savedName);
    return { revision: process.env.RAILWAY_GIT_COMMIT_SHA, inboundId: messageId, job,
      promptDelivered, nameOnly: extracted?.nameOnly ?? false,
      savedNameMatchesAnswer: !!savedName && savedName === extracted?.name,
      recommendationReview: review ?? null,
      replay: { decision: draft ? "name_acknowledgment_eligible" : "hold", draft, anchorRejection },
    };
  }
  const flyer = flyerShowingReference(authored);
  const property = kind === "unverified_intent" && canInterpretHousingContinuation(authored)
    ? await propertyContinuationAnchor(rows, inbound, flyer) : undefined;
  const profile = readBuyerPreferenceProfile(contact);
  const transaction = profile.transactionIntent;
  const areas = profile.targetAreas;
  const confirmedIntent = transaction?.source !== "inferred" && transaction?.value;
  const hasPropertyAnchor = Boolean(property && (property.kind || confirmedIntent));
  const publicShowing = Boolean(flyer && !property && kind && kind !== "human_review" &&
    !fairHousingConcern(authored) && await resolvePublicFlyerShowing(workspace, flyer));
  const evidence = contextualHousingEvidence(raw);
  const decision = !targetIsLast ? "target_not_last_in_history" :
    flyer && !property && !publicShowing && !fairHousingConcern(authored) ? "public_flyer_unavailable" :
    kind !== "unverified_intent" ? kind : publicShowing ? "public_showing" :
    hasPropertyAnchor || anchor ? "continuation_classifier_eligible" :
    evidence ? "contextual_classifier_eligible" : "no_eligible_anchor";

  return {
    revision: process.env.RAILWAY_GIT_COMMIT_SHA,
    inbound: { id: inbound.id, at: inbound.createdAt, raw: raw.slice(0, 2000),
      authored: authored.slice(0, 2000), truncated: raw.length > 2000,
      // Offsets make invisible whitespace and punctuation differences visible.
      specialCharacters: [...raw.slice(0, 2000)].flatMap((char, index) =>
        /[^a-zA-Z0-9 .,!?'\-]/u.test(char) ? [{ index, codePoint: char.codePointAt(0)?.toString(16) }] : []),
    },
    history: rows.map(row => ({ id: row.id, at: row.createdAt, direction: row.direction,
      status: row.status, contentType: row.contentType, generatedBy: row.generatedBy,
      inboundIntent: row.direction === "inbound" ? classifyRgeWhatsAppTurn(row.content ?? "").kind : undefined,
    })),
    currentEpoch: epoch,
    currentBuyerPreferences: {
      transaction: transaction && { value: transaction.value, source: transaction.source, at: transaction.updatedAt },
      areas: areas && { value: areas.value.slice(0, 3), source: areas.source, at: areas.updatedAt },
    },
    replay: { decision, classification: kind, candidate: isContextualHousingCandidate(raw),
      renewedSearchArea: renewedHousingSearchArea(raw), contextualEvidence: evidence,
      priorIntent: anchor?.context.kind ?? resolved?.verifiedContext?.kind,
      anchorId: anchor?.reply.id, anchorRejection, propertyAnchorId: hasPropertyAnchor ? property?.reply.id : undefined,
    },
  };
}
