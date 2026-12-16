import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { sql } from "drizzle-orm";
import { createAiCostLedger } from "../server/aiBudget/ledger";
import { AI_COST_SCHEMA_SQL } from "../server/aiBudget/schemaSql";
import { AiBudgetError, aiSettingsSchema, boundAiMessages } from "../server/aiBudget/policy";
import { automaticEmailNoReplyReason } from "../shared/automaticEmailEligibility";

test("mocked provider is reached only after durable concurrent reservation and respects shadow, duplicate and pause controls", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(AI_COST_SCHEMA_SQL);
    const database = drizzle(pg);
    // Both drivers implement the same transaction and SQL execution interface.
    const instance = () => createAiCostLedger(database as unknown as Parameters<typeof createAiCostLedger>[0]);
    const set = async (data: unknown) => {
      await database.execute(sql`UPDATE ai_cost_control SET settings=${JSON.stringify(aiSettingsSchema.parse(data))}::jsonb`);
    };
    let providerAttempts = 0;
    const request = { workspaceId: "trial-workspace", conversationId: "thread", feature: "website_chat",
      mode: "unattended" as const, model: "gpt-4o", estimatedInput: 20, maxOutput: 5 };
    const mock = async (patch: Partial<Parameters<ReturnType<typeof instance>["reserve"]>[0]> = {}, fail = false) => {
      const ledger = instance();
      const id = await ledger.reserve({...request, ...patch});
      providerAttempts++;
      await ledger.settle(id, request.model, fail ? undefined : {prompt_tokens: 20, completion_tokens: 5});
    };
    await set({platform: {daily: 200}, enforceFinancialLimits: true});
    const attempts = await Promise.allSettled(Array.from({length: 12}, () => mock()));
    assert.equal(attempts.filter(x => x.status === "fulfilled").length, 2);
    assert.equal(providerAttempts, 2);
    await assert.rejects(mock(), (err: unknown) => err instanceof AiBudgetError && err.code === "platform_daily");
    await set({platform: {daily: 200}});
    await mock({requestKey: "synthetic-turn"}, true);
    await assert.rejects(mock({requestKey: "synthetic-turn"}), (err: unknown) => err instanceof AiBudgetError && err.code === "duplicate_turn");
    const results = await pg.query<{status: string; reason: string; reserved_microusd: number}>(
      "SELECT status,reason,reserved_microusd FROM ai_cost_attempts WHERE request_key='synthetic-turn' AND status='uncertain'",
    );
    assert.equal(results.rows[0]?.reason, "shadow_platform_daily");
    assert.equal(Number(results.rows[0]?.reserved_microusd), 100);
    await set({unattendedPaused: true, backgroundPaused: true});
    await assert.rejects(mock({}), (err: unknown) => err instanceof AiBudgetError && err.code === "unattended_pause");
    await assert.rejects(mock({mode:"background"}), (err: unknown) => err instanceof AiBudgetError && err.code === "background_pause");
    await mock({mode: "interactive"});
    await pg.exec("DROP TABLE ai_cost_control");
    await assert.rejects(mock(), (err: unknown) => err instanceof AiBudgetError && err.code === "budget_unavailable");
    assert.equal(providerAttempts,4);
  } finally {
    await pg.close();
  }
});

test("prompt bounds keep first instruction and latest user turn", () => {
  const initial = {role:"system" as const, content:"Instructions"};
  const last = {role:"user" as const, content:"הודעה בעברית"};
  assert.deepEqual(boundAiMessages([initial,{role:"assistant",content:"a".repeat(180)},last],150), [initial,last]);
  assert.throws(() => boundAiMessages([initial,last],25),AiBudgetError);
});

test("only reliable envelope signals skip automatic email assistance", () => {
  assert.equal(automaticEmailNoReplyReason({selectedHeaders:{"auto-submitted":"auto-replied"},subject:"Fuera de la oficina"}), "auto_submitted");
  assert.equal(automaticEmailNoReplyReason({selectedHeaders:{"content-type":"multipart/report; report-type=delivery-status"}}), "delivery_status");
  assert.equal(automaticEmailNoReplyReason({sourceType:"website_form",selectedHeaders:{"auto-submitted":"auto-generated"}}), null);
  assert.equal(automaticEmailNoReplyReason({subject:"Fwd: Delivery Status Notification",fromAddress:"human@example.test",
    selectedHeaders:{"auto-submitted":"auto-generated"}}), null);
  assert.equal(automaticEmailNoReplyReason({subject:"Solicitud",fromAddress:"notification@example.test",
    selectedHeaders:{"auto-submitted":"auto-generated","reply-to":"buyer@example.test"}}), null);
  assert.equal(automaticEmailNoReplyReason({subject:"¿Me puede dar un presupuesto?",fromAddress:"notifications@example.test"}), null);
  assert.equal(automaticEmailNoReplyReason({subject:"אפשר לקבוע פגישה?"}), null);
});

test("actual provider request opts out of storage, represents one attempt, and redacts provider text", async () => {
  const { AIProvider } = await import("../server/aiProvider");
  const originalFetch = globalThis.fetch;
  const previousKey = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "sk-synthetic-fixture";
  let calls = 0;
  let reject = false;
  let blocked = false;
  const settled: (number | undefined)[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/v1/chat/completions");
    const payload = JSON.parse(String(init?.body)) as Record<string, unknown>;
    assert.equal(payload.store, false);
    assert.equal(payload.max_completion_tokens, 80);
    calls++;
    if (reject) return Response.json({error:{message:"synthetic-private-prompt-marker"}}, {status: 500});
    return Response.json({choices:[{message:{content:"fixture"}}], usage:{prompt_tokens:7, completion_tokens:2}});
  };
  try {
    const provider = new AIProvider({
      reserve: async () => {
        if (blocked) throw new AiBudgetError("platform_pause");
        return "fixture-attempt";
      },
      settle: async (_id, _model, usage) => { settled.push(usage?.prompt_tokens); },
    });
    const turns = [{role:"user" as const,content:"Synthetic prompt"}];
    assert.equal(await provider.complete("reply", turns, {maxTokens:80}),"fixture");
    reject = true;
    await assert.rejects(provider.complete("reply", turns, {maxTokens:80, logErrors:false}),
      (error: unknown) => error instanceof Error && /HTTP 500/.test(error.message) && !/private-prompt/.test(error.message));
    blocked = true;
    await assert.rejects(provider.complete("reply", turns, {maxTokens:80}), AiBudgetError);
    assert.equal(calls,2,"provider errors do not cause hidden SDK retries and paused calls are not dispatched");
    assert.deepEqual(settled,[7,undefined]);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
    else process.env.AI_INTEGRATIONS_OPENAI_API_KEY = previousKey;
  }
});

test("new visitor sessions and IP addresses still share a widget cap", async () => {
  const { consumeWebchatRateLimits } = await import("../server/webchatAccess");
  const previousRedis = process.env.REDIS_URL;
  delete process.env.REDIS_URL;
  try {
    const allowed = await Promise.all(Array.from({length: 121}, (_, i) => consumeWebchatRateLimits({
      req: { ip: `198.51.100.${i + 1}` } as import("express").Request,
      widgetPublicId: "fixture-widget",
      visitorId: `synthetic-${i}`,
    })));
    assert.equal(allowed.filter(Boolean).length, 120);
  } finally {
    if (previousRedis !== undefined) process.env.REDIS_URL = previousRedis;
  }
});
