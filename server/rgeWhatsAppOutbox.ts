import { and, eq, sql } from "drizzle-orm";
import { db } from "../drizzle/db";
import { aiSettings, automationTimerJobs, type Message } from "@shared/schema";

export const RGE_WHATSAPP_REPLY_JOB = "rge_whatsapp_ai_reply";

export type WhatsAppInboundReceipt = {
  provider: "meta" | "twilio";
  destination: string;
  sender: string;
  receivedAtMs?: number;
};

export type WhatsAppReplyTurn = Required<WhatsAppInboundReceipt> & {
  contactId: string;
  conversationId: string;
  messageId: string;
  first?: boolean;
  owner: "chatbot" | "workflow" | null;
  awaitingArbitration?: boolean;
};

const key = (userId: string, messageId: string) => `${RGE_WHATSAPP_REPLY_JOB}:${userId}:${messageId}`;

/** Runs on the same connection and transaction as the inbound message insert. */
export async function stageWhatsAppReply(
  tx: Pick<typeof db, "select" | "insert">,
  message: Message,
  receipt: WhatsAppInboundReceipt,
  first: boolean,
) {
  if (message.direction !== "inbound" || message.contentType !== "text" || !message.content?.trim()) return;
  const [settings] = await tx.select({ enabled: aiSettings.rgeWhatsAppAutoEnabled, mode: aiSettings.aiMode })
    .from(aiSettings).where(eq(aiSettings.userId, message.userId));
  if (!settings?.enabled || !["auto", "full_auto"].includes(settings.mode)) return;
  const payload: WhatsAppReplyTurn = {
    ...receipt, contactId: message.contactId, conversationId: message.conversationId, messageId: message.id,
    receivedAtMs: receipt.receivedAtMs ?? message.createdAt?.getTime() ?? 0,
    first, owner: null, awaitingArbitration: true,
  };
  await tx.insert(automationTimerJobs).values({
    userId: message.userId, kind: RGE_WHATSAPP_REPLY_JOB, dedupKey: key(message.userId, message.id),
    // Give the normal chatbot/workflow path time to publish ownership. A worker
    // can recover an interrupted turn using the same durable record.
    runAt: new Date(Date.now() + 120_000), payload, maxFailRetries: 3,
  }).onConflictDoNothing({ target: automationTimerJobs.dedupKey });
}

export async function releaseWhatsAppReply(userId: string, turn: WhatsAppReplyTurn) {
  await db.update(automationTimerJobs)
    .set({ runAt: new Date(), payload: sql`${automationTimerJobs.payload} || ${JSON.stringify({ owner: turn.owner, awaitingArbitration: false })}::jsonb` })
    .where(and(eq(automationTimerJobs.userId, userId), eq(automationTimerJobs.dedupKey, key(userId, turn.messageId)),
      eq(automationTimerJobs.status, "pending")));
}

/** A late W2 handler must yield after recovery claims the AI job. */
export async function reserveWhatsAppWorkflowReply(userId: string, messageId: string): Promise<boolean> {
  const predicate = and(eq(automationTimerJobs.userId, userId), eq(automationTimerJobs.dedupKey, key(userId, messageId)));
  const [reserved] = await db.update(automationTimerJobs)
    .set({ payload: sql`${automationTimerJobs.payload} || '{"owner":"workflow"}'::jsonb` })
    .where(and(predicate, eq(automationTimerJobs.status, "pending")))
    .returning({ id: automationTimerJobs.id });
  if (reserved) return true;
  const [existing] = await db.select({ id: automationTimerJobs.id }).from(automationTimerJobs).where(predicate);
  return !existing; // Workspaces with no staged AI job retain their existing W2 behavior.
}
