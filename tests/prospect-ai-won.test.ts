/**
 * Prospect AI Won / outcome tracking — pure helper tests (no DB).
 * Run: npx tsx tests/prospect-ai-won.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import {
  buildProspectAiWonStats,
  computeProspectAiOutreachFlags,
  formatProspectAiRate,
  isProspectAiAttributedContact,
  isProspectAiOutcome,
  prospectAiRate,
  resolveProspectAiWonTimeRangeStart,
  PROSPECT_AI_IMPORT_PROVIDER,
  PROSPECT_AI_OUTCOMES,
} from "../shared/prospectAI";

function testOutcomesEnum() {
  assert.ok(PROSPECT_AI_OUTCOMES.includes("won"));
  assert.ok(PROSPECT_AI_OUTCOMES.includes("lost"));
  assert.ok(PROSPECT_AI_OUTCOMES.includes("active"));
  assert.equal(isProspectAiOutcome("won"), true);
  assert.equal(isProspectAiOutcome("nope"), false);
  assert.equal(isProspectAiOutcome(null), false);
}

function testRates() {
  assert.equal(prospectAiRate(1, 0), null);
  assert.equal(prospectAiRate(0, 0), null);
  assert.equal(prospectAiRate(5, 10), 0.5);
  assert.equal(prospectAiRate(1, -1), null);
  assert.equal(formatProspectAiRate(null), "—");
  assert.equal(formatProspectAiRate(0.5), "50%");
  assert.equal(formatProspectAiRate(0.123), "12.3%");

  const stats = buildProspectAiWonStats({
    outreachSent: 10,
    replied: 4,
    qualified: 2,
    won: 1,
  });
  assert.equal(stats.replyRate, 0.4);
  assert.equal(stats.winRate, 0.1);
  assert.equal(stats.qualifiedToWon, 0.5);

  const empty = buildProspectAiWonStats({
    outreachSent: 0,
    replied: 0,
    qualified: 0,
    won: 0,
  });
  assert.equal(empty.replyRate, null);
  assert.equal(empty.winRate, null);
  assert.equal(empty.qualifiedToWon, null);
}

function testAttribution() {
  assert.equal(isProspectAiAttributedContact(null), false);
  assert.equal(isProspectAiAttributedContact({}), false);

  assert.equal(
    isProspectAiAttributedContact({
      sourceDetails: { prospectImportProvider: PROSPECT_AI_IMPORT_PROVIDER },
    }),
    true,
  );

  assert.equal(
    isProspectAiAttributedContact({
      customFields: { prospectAi: { placeId: "x", discoveryResultId: "r1" } },
    }),
    true,
  );

  assert.equal(
    isProspectAiAttributedContact({
      sourceDetails: {
        prospectImport: { discoverySearchId: "s1" },
      },
    }),
    true,
  );

  // GHL-style import without prospectAi meta — not attributed
  assert.equal(
    isProspectAiAttributedContact({
      sourceDetails: { prospectImportProvider: "ghl" },
      customFields: { prospectImport: { provider: "ghl" } },
      tag: "Imported-GHL",
    }),
    false,
  );
}

function testOutreachFlags() {
  assert.deepEqual(computeProspectAiOutreachFlags({ outreachStatus: "not_sent" }), {
    isSent: false,
    isReplied: false,
  });
  assert.deepEqual(computeProspectAiOutreachFlags({ outreachStatus: "outreach_sent" }), {
    isSent: true,
    isReplied: false,
  });
  assert.deepEqual(computeProspectAiOutreachFlags({ outreachStatus: "replied" }), {
    isSent: true,
    isReplied: true,
  });
  assert.deepEqual(
    computeProspectAiOutreachFlags({
      outreachStatus: "not_sent",
      outreachSentAt: new Date(),
    }),
    { isSent: true, isReplied: false },
  );
  assert.deepEqual(
    computeProspectAiOutreachFlags({
      outreachStatus: "outreach_sent",
      repliedAt: new Date(),
    }),
    { isSent: true, isReplied: true },
  );
}

function testTimeRange() {
  const now = new Date("2026-07-20T12:00:00.000Z");
  assert.equal(resolveProspectAiWonTimeRangeStart("all_time", now), null);
  assert.equal(resolveProspectAiWonTimeRangeStart(undefined, now), null);

  const month = resolveProspectAiWonTimeRangeStart("this_month", now);
  assert.ok(month);
  assert.equal(month!.toISOString(), "2026-07-01T00:00:00.000Z");

  const last30 = resolveProspectAiWonTimeRangeStart("last_30_days", now);
  assert.ok(last30);
  assert.equal(last30!.getTime(), now.getTime() - 30 * 24 * 60 * 60 * 1000);
}

async function testWonRoutesUseAuthenticatedWorkspace() {
  const source = readFileSync("server/routes/prospectAI.ts", "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  type Request = { user: { id: string }; query: Record<string, string> };
  type Handler = (req: Request, res: { json: (body: unknown) => void }) => Promise<void>;
  const routes = new Map<string, { middleware: unknown; handler: Handler }>();
  const workspaces: string[] = [];
  const requireAuth = () => {};
  const exports: {registerProspectAiRoutes?: (app: unknown) => void} = {};
  const modules = {
    "../auth": { requireAuth },
    "../prospectAI/prospectAIService": {
      getActiveUnsentDiscoveryBatch: async (workspace: string) => { workspaces.push(workspace); return {}; },
      getProspectAiActivity: async (workspace: string) => { workspaces.push(workspace); return {}; },
    },
    "../prospectAI/prospectAiOutcomeService": {
      getProspectAiWonStats: async (workspace: string) => { workspaces.push(workspace); return {}; },
      listWonCustomers: async ({workspaceUserId}: {workspaceUserId: string}) => { workspaces.push(workspaceUserId); return []; },
    },
    "../prospectImport/prospectWorkspaceScope": { resolveProspectWorkspaceUserId: async () => "legacy-workspace" },
  };
  runInNewContext(compiled, {exports, require: (name: keyof typeof modules) => modules[name] ?? {}});
  exports.registerProspectAiRoutes?.({
    get: (path: string, middleware: unknown, handler: Handler) => routes.set(path, {middleware, handler}),
    post: () => {},
    put: () => {},
    patch: () => {},
  });
  for (const endpoint of ["discover/active", "activity", "won/stats", "won/customers"]) {
    const route = routes.get(`/api/growth-engines/prospect-ai/${endpoint}`);
    assert.ok(route);
    assert.equal(route.middleware, requireAuth);
    for (const workspace of ["workspace-a", "workspace-b", "unactivated-workspace"]) {
      await route.handler({user: {id: workspace}, query:{workspaceUserId:"legacy-workspace"}}, {json: () => {}});
    }
  }
  assert.deepEqual(workspaces, Array.from({ length: 4 }, () => ["workspace-a", "workspace-b", "unactivated-workspace"]).flat());
}

function main() {
  testOutcomesEnum();
  testRates();
  testAttribution();
  testOutreachFlags();
  testTimeRange();
  console.log("prospect-ai-won.test.ts: all passed");
}

main();
await testWonRoutesUseAuthenticatedWorkspace();

async function testLegacyScopeRequiresIndependentAuthorization() {
  const source = readFileSync("server/prospectImport/prospectWorkspaceScope.ts", "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  type Actor = { email?: string; isAdmin?: boolean };
  const exports: {
    resolveProspectWorkspaceUserId: (id: string, actor?: Actor) => Promise<string>;
    canAccessProspectWorkspaceTools: (actor: Actor & { userId: string }) => Promise<boolean>;
  } = {} as typeof exports;
  const active = new Set(["workspace-a", "workspace-b"]);
  const modules = {
    "drizzle-orm": { eq: (_column: unknown, id: string) => id },
    "@shared/schema": { prospectAiActivations: {} },
    "@shared/prospectAI": { isProspectAiPlanEligible: (plan: string) => plan === "pro" },
    "../../drizzle/db": {
      db: { select: () => ({ from: () => ({
        where: (id: string) => ({ limit: async () => active.has(id) ? [{ status: "active" }] : [] }),
      }) }) },
    },
    "../subscriptionService": { subscriptionService: { getUserLimits: async () => ({ plan: "pro" }) } },
    "@shared/prospectImportAccess": {
      canAccessProspectImportTools: (actor: Actor, session: Actor) =>
        actor.email === "staff@example.test" || session.isAdmin === true,
    },
    "./prospectImportService": { resolveProspectImportDestinationUserId: async () => "legacy-workspace" },
  };
  runInNewContext(compiled, {exports, require: (name: keyof typeof modules) => modules[name]});
  for (const workspace of ["workspace-a", "workspace-b"]) {
    assert.equal(await exports.canAccessProspectWorkspaceTools({userId: workspace}), true);
    assert.equal(await exports.resolveProspectWorkspaceUserId(workspace), workspace);
  }
  assert.equal(await exports.canAccessProspectWorkspaceTools({userId: "unactivated"}), false);
  assert.equal(await exports.resolveProspectWorkspaceUserId("unactivated"), "unactivated");
  active.delete("workspace-a");
  assert.equal(await exports.resolveProspectWorkspaceUserId("workspace-a"), "workspace-a");
  assert.equal(await exports.resolveProspectWorkspaceUserId("staff", {email: "staff@example.test"}), "legacy-workspace");
}

await testLegacyScopeRequiresIndependentAuthorization();

async function testReviewCampaignAndInboxRoutes() {
  type Request = {
    user: { id: string };
    query: Record<string, string>;
    params: Record<string, string>;
  };
  type Handler = (req: Request, res: Response) => Promise<void>;
  type Response = {
    json: (body: unknown) => void;
    status: (status: number) => Response;
    set: () => void;
  };
  const routes = new Map<string, { guard: unknown; handler: Handler }>();
  const requireProspectImportAccess = () => {};
  const resolveProspectRequestWorkspace = async (req: Request) => req.user.id;
  const modules = {
    "./prospectImportAccess": { requireProspectImportAccess, resolveProspectRequestWorkspace },
    "../prospectImport/prospectIntelligenceService": {
      prospectIntelligenceService: {
        listProspectIntelligence: async (_filters: unknown, workspace: string) => [workspace],
        getProspectIntelligenceJob: async (jobId: string, workspace: string) =>
          jobId === workspace ? { id: jobId } : null,
      },
      listUnreadProspectConversations: async (workspace: string) => [workspace],
    },
    "../prospectImport/prospectOutreachQueueService": {
      prospectOutreachQueueService: {
        listQueueItems: async ({ workspaceUserId }: { workspaceUserId: string }) => [workspaceUserId],
      },
    },
  };
  const app = {
    get: (path: string, guard: unknown, handler: Handler) => routes.set(path, { guard, handler }),
    post: () => {},
    patch: () => {},
  };
  for (const [file, register] of [
    ["prospectIntelligence", "registerProspectIntelligenceRoutes"],
    ["prospectBulkOutreach", "registerProspectBulkOutreachRoutes"],
  ]) {
    const source = readFileSync(`server/routes/${file}.ts`, "utf8");
    const compiled = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const exports: Record<string, (app: unknown) => void> = {};
    runInNewContext(compiled, {exports, require: (name: keyof typeof modules) => modules[name] ?? {}});
    exports[register](app);
  }
  async function request(path: string, workspace: string, jobId = workspace) {
    const route = routes.get(`/api/growth-tools/${path}`);
    assert.ok(route, path);
    assert.equal(route.guard, requireProspectImportAccess);
    let status = 200;
    let body: unknown;
    const res: Response = {
      json: (value) => { body = value; },
      status: (code) => { status = code; return res; },
      set: () => {},
    };
    await route.handler({
      user: { id: workspace },
      query: { workspaceUserId: "legacy-workspace" },
      params: { jobId },
    }, res);
    return { status, body: JSON.stringify(body) };
  }
  for (const [workspace, other] of [["workspace-a", "workspace-b"], ["workspace-b", "workspace-a"]]) {
    for (const [path, field] of [
      ["prospect-intelligence", "items"],
      ["prospect-intelligence/inbox-unread", "conversations"],
      ["prospect-outreach/queue", "items"],
    ]) {
      assert.deepEqual(await request(path, workspace), {
        status: 200, body: JSON.stringify({ [field]: [workspace] }),
      });
    }
    assert.equal((await request("prospect-intelligence/jobs/:jobId", workspace)).status, 200);
    assert.equal((await request("prospect-intelligence/jobs/:jobId", workspace, other)).status, 404);
  }
}

await testReviewCampaignAndInboxRoutes();
