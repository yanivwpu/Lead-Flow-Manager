import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../drizzle/db";
import { contacts, conversations, messages, users } from "@shared/schema";
import { addCustomerNameQuestion, customerNameQuestions } from "@shared/customerRapport";
import { loadCustomerRapport } from "./customerRapport";

export async function runRgeQaCustomerRapportAcceptance() {
  if (process.env.RAILWAY_PROJECT_ID !== "628f296c-d744-4868-96b4-c5f7bbd06253" ||
      process.env.RAILWAY_ENVIRONMENT_ID !== "a1b6e020-ede9-4c83-9652-e5ab6f185217" ||
      process.env.RAILWAY_SERVICE_ID !== "354b8058-f60a-49e6-935d-7d834bbe5598" ||
      process.env.RAILWAY_ENVIRONMENT_NAME !== "qa") return;
  const target = new URL(process.env.DATABASE_URL ?? "");
  if (target.hostname !== "postgres.railway.internal" || target.pathname !== "/rge_qa") return;
  try {
    await (await import("./rgeQaPropertyRecallAcceptance")).runRgeQaPropertyRecallAcceptance();
  } catch (error) {
    console.error("[RgeQaPropertyRecallAcceptance]", { outcome: "failed", code: (error as { code?: string })?.code });
  }
  const rollback = new Error("qa_rapport_rollback");
  let check = "fixtures";
  try {
    await db.transaction(async tx => {
      const ownerId = randomUUID();
      const outsiderId = randomUUID();
      await tx.insert(users).values([ownerId, outsiderId].map(id => ({
        id, name: "QA fixture", email: `${id}@example.invalid`, password: "disabled",
      })));
      const makeContact = async (name: string) => {
        const [contact] = await tx.insert(contacts).values({ userId: ownerId, name }).returning();
        return contact;
      };
      const makeThread = async (contactId: string, channel: string) => {
        const [thread] = await tx.insert(conversations).values({ userId: ownerId, contactId, channel }).returning();
        return thread;
      };
      const customer = await makeContact("WhatsApp User");
      const other = await makeContact("Acme Realty");
      const whatsapp = await makeThread(customer.id, "whatsapp");
      const webchat = await makeThread(customer.id, "webchat");
      const shop = await makeThread(other.id, "webchat");
      let createdAt = Date.now() - 60_000;
      const record = async (thread: typeof whatsapp, content: string, direction = "inbound", status = "sent") => {
        const [message] = await tx.insert(messages).values({
          userId: ownerId, contactId: thread.contactId, conversationId: thread.id, content, direction, status,
          createdAt: new Date(++createdAt),
        }).returning({ id: messages.id });
        return message.id;
      };
      const evaluate = (thread: typeof whatsapp, inboundMessageId?: string, userId = ownerId) => loadCustomerRapport({
        userId, conversationId: thread.id, inboundMessageId, allowCapture: true,
      }, tx);

      check = "question_and_short_reply";
      for (let index = 0; index < 14; index++) await record(whatsapp, "Earlier customer turn");
      await record(whatsapp, customerNameQuestions.en, "outbound", "failed");
      const first = await record(whatsapp, "Do you have two-bedroom apartments?");
      const initial = await evaluate(whatsapp, first);
      assert.equal(initial.name, null);
      assert.equal(initial.canAsk, true);
      assert.equal(addCustomerNameQuestion("We can help you look.", initial, "en"),
        `We can help you look.\n\n${customerNameQuestions.en}`);
      await record(whatsapp, customerNameQuestions.en, "outbound");
      const answer = await record(whatsapp, "John");
      const confirmed = await evaluate(whatsapp, answer);
      assert.equal(confirmed.name, "John");
      assert.equal(confirmed.nameOnly, true);
      assert.equal(confirmed.canAsk, false);

      check = "continuity_and_isolation";
      const followup = await record(webchat, "Do you have more options?");
      assert.equal((await evaluate(webchat, followup)).name, "John");
      assert.equal((await evaluate(webchat, followup, outsiderId)).name, null);
      const order = await record(shop, "¿Hacen envíos?");
      assert.equal((await evaluate(shop, order)).name, null);
      await record(shop, customerNameQuestions.es, "outbound", "failed");
      assert.equal((await evaluate(shop, await record(shop, "¿Cuál es el costo?"))).canAsk, true);
      await record(shop, customerNameQuestions.es, "outbound");
      const decline = await record(shop, "Prefiero no decirlo.");
      const declined = await evaluate(shop, decline);
      assert.equal(declined.name, null);
      assert.equal(declined.canAsk, false);

      check = "owner_edit_customer_correction_and_pause";
      await tx.update(contacts).set({
        name: "Jonathan", customerNameMemory: { preferredName: "Jonathan", recordedAt: ++createdAt },
      }).where(eq(contacts.id, customer.id));
      const ordinary = await record(whatsapp, "My name is John.");
      assert.equal((await evaluate(whatsapp, ordinary)).name, "Jonathan");
      const correction = await record(whatsapp, "Please call me Johnny.");
      assert.equal((await evaluate(whatsapp, correction)).name, "Johnny");
      const spanish = await record(shop, "Me llamo Ana.");
      assert.equal((await evaluate(shop, spanish)).name, "Ana");
      await tx.update(conversations).set({ aiControl: { paused: true } }).where(eq(conversations.id, shop.id));
      const hebrew = await record(shop, "אפשר לקרוא לי שרה");
      assert.equal((await evaluate(shop, hebrew)).name, "Ana");
      await tx.update(conversations).set({ aiControl: {} }).where(eq(conversations.id, shop.id));
      assert.equal((await evaluate(shop, hebrew)).name, "שרה");
      const [saved] = await tx.select().from(contacts).where(eq(contacts.id, customer.id));
      assert.equal(saved.name, "Jonathan");
      assert.equal((saved.customerNameMemory as { preferredName: string }).preferredName, "Johnny");
      throw rollback;
    });
  } catch (error) {
    if (error === rollback) {
      console.info("[RgeQaCustomerRapportAcceptance]", { outcome: "passed", fixtures: "rolled_back" });
    } else {
      console.error("[RgeQaCustomerRapportAcceptance]", { outcome: "failed", check, code: (error as { code?: string })?.code });
    }
  }
}
