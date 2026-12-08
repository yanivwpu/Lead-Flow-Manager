import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../drizzle/db";
import { activityEvents, automationTimerJobs, conversations, messages, type Message } from "@shared/schema";
import { readConversationAiControl } from "@shared/webchatAiPolicy";
import { revokedWhatsAppContent, WHATSAPP_DELETED_PREVIEW, WHATSAPP_REVOKED } from "@shared/whatsappRevocation";
import { logWhatsAppRevocation } from "./whatsappRevocationDiagnostics";
import { WHATSAPP_MEDIA_PURGE_JOB, whatsAppRevokedMediaKeys } from "./whatsappRevokedMedia";

export async function applyWhatsAppMessageMutation(params: {
  userId: string;
  originalId: string;
  revoke: boolean;
  edit: Partial<Message>;
  preview: string;
}) {
  const { userId, originalId, revoke, edit, preview } = params;
  return db.transaction(async tx => {
    const [target] = await tx.select({ id: messages.id, conversationId: conversations.id })
      .from(messages)
      .innerJoin(conversations, and(
        eq(conversations.id, messages.conversationId),
        eq(conversations.contactId, messages.contactId),
        eq(conversations.userId, userId),
        eq(conversations.channel, "whatsapp"),
      ))
      .where(and(eq(messages.userId, userId), eq(messages.externalMessageId, originalId),
        eq(messages.direction, "outbound")))
      .orderBy(asc(messages.createdAt), asc(messages.id))
      .limit(1);
    if (!target) return { outcome: "not_found" } as const;

    // Serialize mutations within the conversation and check the latest row after taking the lock.
    const [conversation] = await tx.select().from(conversations)
      .where(and(eq(conversations.id, target.conversationId), eq(conversations.userId, userId)))
      .for("update");
    if (!conversation) return { outcome: "not_found" } as const;

    const [original] = await tx.select().from(messages)
      .where(and(eq(messages.id, target.id), eq(messages.userId, userId))).for("update");
    if (!original) return { outcome: "not_found" } as const;
    if (revoke) logWhatsAppRevocation("original_matched", userId, originalId);
    const alreadyRevoked = original.errorCode === WHATSAPP_REVOKED;
    // A replay may finish scrubbing a tombstone written by the previous handler.
    if (alreadyRevoked && (!revoke || Object.entries(revokedWhatsAppContent).every(
      ([key, value]) => original[key as keyof Message] === value,
    ))) return { outcome: "duplicate", original } as const;

    await tx.update(messages).set(revoke ? revokedWhatsAppContent : edit)
      .where(and(eq(messages.id, original.id), eq(messages.userId, userId)));

    const [latest] = await tx.select({ id: messages.id }).from(messages)
      .where(and(eq(messages.conversationId, conversation.id), eq(messages.userId, userId)))
      .orderBy(sql`${messages.createdAt} DESC NULLS LAST`, desc(messages.id)).limit(1);

    if (revoke) {
      const keys = whatsAppRevokedMediaKeys(original);
      if (keys.length) {
        const jobId = `${WHATSAPP_MEDIA_PURGE_JOB}:${original.id}`;
        await tx.insert(automationTimerJobs).values({
          id: jobId, dedupKey: jobId, userId, kind: WHATSAPP_MEDIA_PURGE_JOB,
          runAt: new Date(), payload: { messageId: original.id, keys },
        }).onConflictDoNothing();
      } else if (original.mediaUrl || original.mediaThumbnail || original.mediaStorageKey) {
        logWhatsAppRevocation("storage_cleanup_deferred", userId, originalId);
      }

      await tx.update(activityEvents)
        .set({ eventData: sql`${activityEvents.eventData} - 'preview'` })
        .where(and(eq(activityEvents.userId, userId), eq(activityEvents.conversationId, conversation.id),
          eq(activityEvents.eventType, "message"), sql`${activityEvents.eventData}->>'messageId' = ${original.id}`));
      await tx.update(activityEvents)
        .set({ eventData: sql`${activityEvents.eventData} - 'suggestion' - 'summary'` })
        .where(and(eq(activityEvents.userId, userId), eq(activityEvents.conversationId, conversation.id),
          eq(activityEvents.eventType, "ai_suggestion")));
    }

    const latestChanged = latest?.id === original.id;
    if (latestChanged || revoke) {
      await tx.update(conversations).set({
        ...(latestChanged ? { lastMessagePreview: revoke ? WHATSAPP_DELETED_PREVIEW : preview } : {}),
        ...(revoke ? { aiControl: {
          ...(conversation.aiControl ?? {}),
          generationEpoch: readConversationAiControl(conversation.aiControl).generationEpoch + 1,
        } } : {}),
      }).where(and(eq(conversations.id, conversation.id), eq(conversations.userId, userId)));
    }
    return { outcome: "applied", original } as const;
  });
}
