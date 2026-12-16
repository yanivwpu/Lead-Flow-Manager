import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { findW2BudgetAmount, getW2QualificationLanguage } from "../server/w2QualificationLanguage";
import { db } from "../drizzle/db";
import { storage } from "../server/storage";
import { subscriptionService } from "../server/subscriptionService";
import { executeWorkflowActions, runW2QualificationEngine, triggerKeywordWorkflows } from "../server/workflowEngine";
import type { Chat, Contact, Workflow } from "../shared/schema";

test("the inbound W2 engine records eligible messages against the installed row and respects its status", async (t) => {
  const userId = "workspace";
  const chat = { id: "legacy-chat", userId } as Chat;
  const contact = { id: "buyer", userId, customFields: {}, leadScore: 0 } as Contact;
  const context = { conversationId: "thread", messageId: "db-message", chatbotOwnsReply: false };
  const workflow = {
    id: "installed-w2", userId, isActive: true, triggerType: "keyword",
    triggerConditions: { templateId: "realtor-growth-engine", templateKey: "W2" },
    actions: [{ type: "run_lead_scoring" }],
  } as Workflow;
  const booking = {
    id: "installed-w3", userId, isActive: true, triggerType: "keyword",
    triggerConditions: { templateId: "realtor-growth-engine", templateKey: "W3", keywords: ["call"] },
    actions: [],
  } as Workflow;
  let history = "";
  let rows = [workflow, booking];
  let scoreReadsRemaining = 0;
  const executions: Array<Parameters<typeof storage.recordW2InboundExecution>[0]> = [];
  t.mock.method(subscriptionService, "getUserLimits", async () => ({ plan: "pro", workflowsEnabled: true }));
  t.mock.method(storage, "getWorkflows", async () => rows);
  t.mock.method(storage, "getActiveWorkflowsByTrigger", async () => rows.filter((row) => row.isActive));
  t.mock.method(storage, "getUserTemplateDataByKey", async () => undefined);
  t.mock.method(storage, "getIntegrationByUserAndType", async () => undefined);
  t.mock.method(storage, "getConversation", async () => ({ channel: "whatsapp" }));
  t.mock.method(storage, "getContactWithConversations", async () => ({ conversations: [{ id: "thread", userId }] }));
  t.mock.method(storage, "getMessages", async () => [{ direction: "inbound", content: history }]);
  t.mock.method(storage, "getContact", async () => scoreReadsRemaining-- > 0 ? contact : undefined);
  const updateContact = t.mock.method(storage, "updateContact", async (..._args: Parameters<typeof storage.updateContact>) => contact);
  t.mock.method(storage, "getAiSettings", async () => ({ autoTaggingEnabled: true }));
  t.mock.method(storage, "updateChat", async () => chat);
  t.mock.method(storage, "createActivityEvent", async () => undefined);
  t.mock.method(storage, "recordW2InboundExecution", async (execution) => { executions.push(execution); });

  const examples = [
    ["I want to buy a condo. My budget is $500,000 and I can move this month.", "$500,000", /working with a lender/],
    ["אני רוצה לקנות דירה. התקציב שלי 2 מיליון וארצה לעבור בחודש הבא.", "2 מיליון", /יועץ משכנתאות/],
    ["Quiero comprar un apartamento. Mi presupuesto es 250 mil euros y quiero mudarme este mes.", "250 mil", /financiamiento/],
  ] as const;

  for (const [message, budget, question] of examples) {
    history = message;
    scoreReadsRemaining = 1;
    await triggerKeywordWorkflows(userId, chat, message, contact, context.conversationId);
    const result = await runW2QualificationEngine(userId, chat, message, contact, {
      ...context, messageId: `inbound-${executions.length}`,
    });
    assert.equal(result.fieldUpdates.leadType, "Buyer");
    assert.equal(result.fieldUpdates.budgetRange, budget);
    assert.equal(result.fieldUpdates.timeline, "asap");
    assert.match(result.qualificationQuestion ?? "", question);
    await setImmediate();
  }
  assert.deepEqual(executions.map(({ workflowId }) => workflowId), ["installed-w2", "installed-w2", "installed-w2"]);
  assert.deepEqual(executions.map(({ messageId }) => messageId),
    ["inbound-0", "inbound-1", "inbound-2"]);

  history = "Call me when you get home. My car budget is $500.";
  await triggerKeywordWorkflows(userId, chat, history, contact, context.conversationId);
  assert.equal((await runW2QualificationEngine(userId, chat, history, contact, context)).qualificationQuestion, null);
  assert.equal(executions.length, 3);

  history = examples[0][0];
  workflow.isActive = false;
  assert.equal((await runW2QualificationEngine(userId, chat, history, contact, context)).scoreAdjustment, 0);
  assert.equal(executions.length, 3);
  workflow.isActive = true;
  assert.equal((await executeWorkflowActions(workflow, chat, {}, contact, context.conversationId)).blockedReason,
    "inbound_message_required");

  scoreReadsRemaining = 1;
  const chatbot = await runW2QualificationEngine(userId, chat, history, contact, { ...context, chatbotOwnsReply: true });
  assert.ok(chatbot.scoreAdjustment > 0);
  assert.equal(chatbot.qualificationQuestion, null);
  assert.equal(executions.length, 4);
  await setImmediate();

  rows = [];
  scoreReadsRemaining = 1;
  const rowless = await runW2QualificationEngine(userId, chat, history, contact, context);
  assert.ok(rowless.scoreAdjustment > 0);
  assert.equal(executions.length, 4);
  await setImmediate();

  // Synthetic only: exercise both diagnostics and check the actual stored qualification.
  const marker = "synthetic-private-marker";
  history = `I'm looking for homes for sale. My budget is $500,000. I'd like to tour this house tomorrow. ${marker}`;
  rows = [workflow, booking];
  scoreReadsRemaining = 1;
  const warn = t.mock.method(console, "warn", (..._args: Parameters<typeof console.warn>) => {});
  const showing = await runW2QualificationEngine(userId, chat, history, contact, {
    ...context, messageId: "synthetic-showing",
  });
  await setImmediate();

  assert.equal(showing.fieldUpdates.leadType, "Buyer");
  assert.equal(showing.fieldUpdates.budgetRange, "$500,000");
  assert.equal(showing.fieldUpdates.appointmentIntent, "showing_requested");
  assert.ok(showing.signalsDetected.includes("SHOWING_REQUEST"));
  assert.ok(showing.signalsDetected.includes("ACTIVE_BUY_SEARCH"));
  assert.equal(showing.scoreAdjustment, 75);
  const writes = updateContact.mock.calls.map(({ arguments: [, patch] }) => patch);
  assert.ok(writes.some((patch) => patch.leadScore === 80 && patch.tag === "Hot Lead"));

  const leadScoreWarnings = warn.mock.calls.map(({ arguments: args }) => args)
    .filter(([label]) => label === "[LeadScore]");
  const signals = leadScoreWarnings.filter(([, event, payload]) =>
    event === "signal_detected" && ["SHOWING_REQUEST", "ACTIVE_BUY_SEARCH"].includes(payload.signal));
  assert.deepEqual(signals.map(([, , payload]) => payload), [
    { userId, contactId: contact.id, signal: "SHOWING_REQUEST" },
    { userId, contactId: contact.id, signal: "ACTIVE_BUY_SEARCH" },
  ]);
  assert.ok(!JSON.stringify(leadScoreWarnings).includes(marker));
});

test("W2 budget parsing rejects complete malformed or oversized tokens", () => {
  const parse = (text: string) => findW2BudgetAmount(text, getW2QualificationLanguage(text));
  assert.equal(parse("Under $500,000.50."), "$500,000.50");
  assert.equal(parse("Under 500k"), "500k");
  assert.equal(parse("I can pay $500K"), "$500K");
  assert.equal(parse("התקציב שלי ₪ 2,000,000."), "₪ 2,000,000");
  assert.equal(parse("התקציב שלי 2.5 מיליון"), "2.5 מיליון");
  assert.equal(parse("Mi presupuesto es 250.000,50 euros"), "250.000,50 euros");
  assert.equal(parse("Mi presupuesto es €250.000"), "€250.000");

  const commas = ",".repeat(200_000);
  const zeros = "0".repeat(200_000);
  const spaces = " ".repeat(200_000);
  for (const text of [
    `presupuesto ${commas} euros`,
    `תקציב ₪${commas}`,
    `budget ${zeros}k`,
    `$${spaces}500`,
    `budget 500${spaces}million`,
    "budget $12,,000",
    "presupuesto 12,34,56 euros",
    "תקציב ₪...123",
    "under 500kilos",
  ]) {
    assert.equal(parse(text), undefined);
  }
  assert.equal(parse(`budget ${zeros},000k, corrected to $450,000.`), "$450,000");
});

test("W2 execution history and count are idempotent for the persisted inbound message", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const fixtureDb = drizzle(pg);
  await pg.exec(`
    CREATE TABLE workflows (
      id varchar PRIMARY KEY, execution_count integer DEFAULT 0, last_executed_at timestamp
    );
    CREATE TABLE workflow_executions (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(), workflow_id varchar REFERENCES workflows(id),
      chat_id varchar, conversation_id varchar, trigger_data jsonb, actions_executed jsonb,
      status text, error_message text, executed_at timestamp DEFAULT now()
    );
    INSERT INTO workflows (id) VALUES ('w2');
  `);
  t.mock.method(db, "transaction", fixtureDb.transaction.bind(fixtureDb));

  const execution = { workflowId: "w2", chatId: "chat", conversationId: "thread", messageId: "inbound-1", signals: [] };
  await Promise.all(Array.from({ length: 4 }, () => storage.recordW2InboundExecution(execution)));
  const snapshot = () => pg.query(`SELECT execution_count, last_executed_at FROM workflows WHERE id = 'w2'`);
  const first = (await snapshot()).rows;
  assert.equal(first[0].execution_count, 1);
  assert.ok(first[0].last_executed_at);
  await storage.recordW2InboundExecution(execution);
  assert.deepEqual((await snapshot()).rows, first, "a replay must not advance last run");

  await storage.recordW2InboundExecution({ ...execution, messageId: "inbound-2" });
  assert.equal((await snapshot()).rows[0].execution_count, 2);
  const history = await pg.query(`SELECT trigger_data->>'messageId' AS id FROM workflow_executions ORDER BY trigger_data->>'messageId'`);
  assert.deepEqual(history.rows, [{ id: "inbound-1" }, { id: "inbound-2" }]);
});
