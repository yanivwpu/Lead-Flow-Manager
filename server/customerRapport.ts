import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../drizzle/db";
import { contacts, conversations, messages, type Contact, type Message } from "@shared/schema";
import {
  containsCustomerNameQuestion, customerNameQuestions, extractCustomerName, preferredCustomerName,
  type CustomerNameMemory, type CustomerRapport,
} from "@shared/customerRapport";
import { isProspectEmailUnsubscribeSignal } from "@shared/prospectEmailSuppression";
import { readConversationAiControl } from "@shared/webchatAiPolicy";
import { contactHasAutomationsPaused } from "@shared/contactAutomationsPause";
import { contactHasDoNotContact } from "./automationSendGuard";

const acceptedStatuses = ["sent", "delivered", "read"];

export function rapportForName(name: string | null, recentReplies: (string | null)[] = []): CustomerRapport {
  return {
    name,
    canAsk: false,
    recentlyAddressed: !!name && recentReplies.some(text => text?.toLowerCase().includes(name.toLowerCase())),
  };
}

/** Invoked only by authorized reply paths. Derives evidence from persisted turns,
 * never from the suggestion request, provider profile, or a neighboring contact. */
export async function loadCustomerRapport(input: {
  userId: string; conversationId: string; inboundMessageId?: string; allowCapture?: boolean;
  snapshot?: { contact: Contact; control: unknown; channel: string; rows: Message[] };
}, database: Pick<typeof db, "select" | "update"> = db): Promise<CustomerRapport> {
  const { userId, conversationId, inboundMessageId, allowCapture } = input;
  const empty = rapportForName(null);
  try {
    const owned = input.snapshot ?? (await database.select({ contact: contacts, control: conversations.aiControl, channel: conversations.channel }).from(conversations)
      .innerJoin(contacts, and(eq(conversations.contactId, contacts.id), eq(contacts.userId, userId)))
      .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId))).limit(1))[0];
    if (!owned || owned.contact.userId !== userId) return empty;
    const { contact, control } = owned;
    const memory = contact.customerNameMemory as Partial<CustomerNameMemory> | null;
    let name = preferredCustomerName(memory);
    const scoped = and(eq(messages.userId, userId), eq(messages.contactId, contact.id));
    const rows = input.snapshot
      ? input.snapshot.rows.filter(row => row.userId === userId && row.contactId === contact.id && row.conversationId === conversationId)
        .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0) || b.id.localeCompare(a.id)).slice(0, 12)
      : await database.select().from(messages).where(and(scoped, eq(messages.conversationId, conversationId)))
        .orderBy(desc(messages.createdAt), desc(messages.id)).limit(12);
    const recentReplies = rows.filter(row => row.direction === "outbound" && acceptedStatuses.includes(row.status))
      .slice(0, 3).map(row => row.content);
    const inbound = rows[0];
    if (!allowCapture || contactHasAutomationsPaused(contact) || contactHasDoNotContact(contact).blocked ||
        readConversationAiControl(control).paused || !inbound || inbound.direction !== "inbound" ||
        inbound.contentType !== "text" || !inbound.createdAt || isProspectEmailUnsubscribeSignal({ body: inbound.content }) ||
        (inbound.generatedBy && inbound.generatedBy !== "human") || (inboundMessageId && inbound.id !== inboundMessageId)) {
      return rapportForName(name, recentReplies);
    }
    const preceding = rows.slice(1).find(row => row.direction === "inbound" || acceptedStatuses.includes(row.status));
    const directlyAsked = preceding?.direction === "outbound" && preceding.contentType === "text" &&
      containsCustomerNameQuestion(preceding.content);
    const candidate = extractCustomerName(inbound.content, directlyAsked);
    const recordedAt = inbound.createdAt.getTime();
    if (candidate && (!memory?.recordedAt || (candidate.correction && recordedAt > memory.recordedAt))) {
      const next: CustomerNameMemory = { preferredName: candidate.name, recordedAt, channel: owned.channel };
      const [updated] = await database.update(contacts).set({ customerNameMemory: next, updatedAt: new Date() }).where(and(
        eq(contacts.id, contact.id), eq(contacts.userId, userId),
        eq(contacts.automationsPaused, false), eq(contacts.tag, contact.tag), eq(contacts.pipelineStage, contact.pipelineStage),
        sql`coalesce(${contacts.customFields}, '{}'::jsonb) = ${JSON.stringify(contact.customFields ?? {})}::jsonb`,
        sql`${contacts.customerNameMemory} IS NOT DISTINCT FROM ${JSON.stringify(memory ?? {})}::jsonb`,
        sql`EXISTS (SELECT 1 FROM ${conversations} WHERE ${conversations.id} = ${conversationId}
          AND ${conversations.userId} = ${userId} AND ${conversations.contactId} = ${contact.id}
          AND ${conversations.aiControl} = ${JSON.stringify(control)}::jsonb)`,
        sql`NOT EXISTS (SELECT 1 FROM ${messages} WHERE ${scoped} AND ${messages.conversationId} = ${conversationId}
          AND (${messages.createdAt}, ${messages.id}) > ((SELECT evidence.created_at FROM messages AS evidence WHERE evidence.id = ${inbound.id}), ${inbound.id}))`,
      )).returning({ memory: contacts.customerNameMemory });
      if (!updated) {
        const [current] = await database.select({ memory: contacts.customerNameMemory }).from(contacts)
          .where(and(eq(contacts.id, contact.id), eq(contacts.userId, userId))).limit(1);
        return rapportForName(preferredCustomerName(current?.memory), recentReplies);
      }
      name = preferredCustomerName(updated.memory);
    }
    const rapport = { ...rapportForName(name, recentReplies), nameOnly: !!candidate?.nameOnly && candidate.name === name };
    if (memory?.recordedAt || name) return rapport;
    const [asked] = await database.select({ id: messages.id }).from(messages).where(and(
      scoped, eq(messages.direction, "outbound"), inArray(messages.status, acceptedStatuses),
      sql`(${sql.join(Object.values(customerNameQuestions).map(question => sql`strpos(${messages.content}, ${question}) > 0`), sql` OR `)})`,
    )).limit(1);
    return { ...rapport, canAsk: !asked };
  } catch (error) {
    console.warn("[CustomerRapport] Contact context unavailable", { code: (error as { code?: string })?.code });
    return empty;
  }
}
