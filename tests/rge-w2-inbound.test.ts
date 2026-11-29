import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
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
  const executions: Array<Parameters<typeof storage.logWorkflowExecution>[0]> = [];
  const increments: string[] = [];
  t.mock.method(subscriptionService, "getUserLimits", async () => ({ plan: "pro", workflowsEnabled: true }));
  t.mock.method(storage, "getWorkflows", async () => rows);
  t.mock.method(storage, "getActiveWorkflowsByTrigger", async () => rows.filter((row) => row.isActive));
  t.mock.method(storage, "getUserTemplateDataByKey", async () => undefined);
  t.mock.method(storage, "getIntegrationByUserAndType", async () => undefined);
  t.mock.method(storage, "getConversation", async () => ({ channel: "whatsapp" }));
  t.mock.method(storage, "getContactWithConversations", async () => ({ conversations: [{ id: "thread", userId }] }));
  t.mock.method(storage, "getMessages", async () => [{ direction: "inbound", content: history }]);
  t.mock.method(storage, "getContact", async () => scoreReadsRemaining-- > 0 ? contact : undefined);
  t.mock.method(storage, "updateContact", async () => contact);
  t.mock.method(storage, "updateChat", async () => chat);
  t.mock.method(storage, "createActivityEvent", async () => undefined);
  t.mock.method(db, "transaction", async (callback) => callback(db));
  t.mock.method(storage, "logWorkflowExecution", async (execution) => { executions.push(execution); });
  t.mock.method(storage, "incrementWorkflowExecution", async (id) => { increments.push(id); });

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
  assert.deepEqual(increments, ["installed-w2", "installed-w2", "installed-w2"]);
  assert.deepEqual(executions.map(({ triggerData }) => (triggerData as { messageId: string }).messageId),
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
});
