// Run with the existing QA service identity. Keep recorded customer text in QA.
import type { Message } from "../shared/schema";
import type { PropertyReentryTrace } from "../server/rgeWhatsAppPropertyReentry";
import { isDedicatedRgeQa, rgeQaJobId, rgeQaOwner as workspace, rgeQaRevision } from "../server/rgeQaEnvironment";

const print = console.log.bind(console);
const safeReason = (value?: string | null) => value && /^[a-z_]{1,65}$/u.test(value) ? value : null;

async function audit(jobId: string, requestedRevision: string, mode: string) {
  const env = process.env;
  if (!isDedicatedRgeQa(env)) return { result: "blocked", reason: "wrong_qa_runtime" };
  const candidate = process.env.RGE_QA_RUNNER_REVISION;
  if (!rgeQaRevision(candidate) || requestedRevision !== candidate) return { result: "blocked", reason: "revision_mismatch" };
  if (!["audit", "preview", "provider"].includes(mode)) return { result: "blocked", reason: "unknown_mode" };
  if (mode === "provider") {
    const { resolveOpenAiApiKey } = await import("../shared/openaiApiKey");
    const { aiProvider } = await import("../server/aiProvider");
    const { callRgeModel, replayWithoutProviderAlerts } = await import("../server/rgeModelValidation");
    const key = resolveOpenAiApiKey();
    const response = await replayWithoutProviderAlerts(() => callRgeModel(() => aiProvider.complete("automation",
      [{ role: "user", content: "Reply with the single word OK." }], { maxTokens: 5, timeoutMs: 8_000, logErrors: false })));
    return { result: response.output ? "passed" : "held", candidate, deliveryDisabled: true,
      model: aiProvider.getModelConfig("automation").model, credentialSource: key.ok ? key.source : null,
      reason: response.provider?.reason ?? null };
  }
  if (!rgeQaJobId(jobId)) return { result: "blocked", reason: "supply_one_timer_job_uuid" };
  env.PGOPTIONS = "-c default_transaction_read_only=on -c statement_timeout=10000";
  const { db } = await import("../drizzle/db");
  const { and, desc, eq, lte, sql } = await import("drizzle-orm");
  const { automationTimerJobs, messages } = await import("../shared/schema");
  if ((await db.execute(sql`SELECT current_setting('transaction_read_only') = 'on' AS enabled`)).rows[0]?.enabled !== true) {
    return { result: "blocked", reason: "database_did_not_confirm_read_only" };
  }
  const [job] = await db.select().from(automationTimerJobs).where(and(eq(automationTimerJobs.id, jobId),
    eq(automationTimerJobs.userId, workspace), eq(automationTimerJobs.kind, "rge_whatsapp_ai_reply"))).limit(1);
  if (!job) return { result: "blocked", reason: "qa_job_missing" };
  const turn = job.payload as { contactId: string; conversationId: string; messageId: string; receivedAtMs: number };
  if (![turn.contactId, turn.conversationId, turn.messageId].every(rgeQaJobId) ||
      job.dedupKey !== `rge_whatsapp_ai_reply:${workspace}:${turn.messageId}`) {
    return { result: "blocked", reason: "job_scope_mismatch" };
  }
  const { storage } = await import("../server/storage");
  const { readConversationAiControl } = await import("../shared/webchatAiPolicy");
  const { customerAuthoredText } = await import("../shared/buyerPreferenceEvidence");
  const { HOUSING_CONTINUATION_HISTORY_LIMIT, housingContinuationAnchor } = await import("../server/rgeWhatsAppConversation");
  const [contact, conversation, inbound, currentHistory] = await Promise.all([
    storage.getContact(turn.contactId), storage.getConversation(turn.conversationId), storage.getMessage(turn.messageId),
    storage.getMessages(turn.conversationId, HOUSING_CONTINUATION_HISTORY_LIMIT),
  ]);
  const scoped = (row: Message) => row.userId === workspace && row.contactId === turn.contactId &&
    row.conversationId === turn.conversationId && !!row.createdAt;
  if (contact?.userId !== workspace || conversation?.userId !== workspace || conversation.contactId !== contact.id ||
      conversation.channel !== "whatsapp" || !inbound || !scoped(inbound) || inbound.direction !== "inbound") {
    return { result: "blocked", reason: "conversation_scope_mismatch" };
  }
  const currentTurn = currentHistory.at(-1)?.id === inbound.id;
  const history = currentTurn ? currentHistory : (await db.select().from(messages).where(and(
    eq(messages.conversationId, conversation.id), lte(messages.createdAt, inbound.createdAt!),
  )).orderBy(desc(messages.createdAt)).limit(HOUSING_CONTINUATION_HISTORY_LIMIT)).reverse();
  if (!history.every(scoped) || history.at(-1)?.id !== inbound.id ||
      history.at(-2)?.createdAt?.getTime() === inbound.createdAt!.getTime()) {
    return { result: "blocked", reason: "history_order_or_scope_ambiguous" };
  }
  const epoch = readConversationAiControl(conversation.aiControl).generationEpoch;
  let rejection: { reason: string; rowId?: string } | undefined;
  const anchor = housingContinuationAnchor(history, epoch, (reason, row) => { rejection = { reason, rowId: row?.id }; });
  const lastOutbound = [...history.slice(0, -1)].reverse().find(row => row.direction === "outbound");
  const unanswered = history.slice(lastOutbound ? history.indexOf(lastOutbound) + 1 : 0, -1);
  const normalized = (row: Message) => customerAuthoredText(row.content).normalize("NFKC").toLowerCase().trim();
  const meta = lastOutbound?.generationMeta as { source?: string; housingContext?: unknown } | undefined;
  const { readBuyerPreferenceProfile } = await import("../server/buyerPreferenceService");
  const { extractPropertyTypesFromText, heuristicPatchFromInboundText } = await import("../shared/buyerPreferenceExtractionNormalize");
  const profile = readBuyerPreferenceProfile(contact);
  const provenance = await Promise.all((["propertyTypes", "financingStatus"] as const).map(async field => {
    const saved = profile[field];
    if (!saved) return { field, state: "absent" };
    const origin = saved.messageId && (!saved.conversationId || saved.conversationId === turn.conversationId)
      ? await storage.getMessage(saved.messageId) : undefined;
    const linked = origin && scoped(origin) && origin.direction === "inbound" && (!origin.generatedBy || origin.generatedBy === "human")
      && origin.createdAt! <= inbound.createdAt! ? origin : undefined;
    const text = linked ? normalized(linked) : "";
    const evidence = saved.evidence?.normalize("NFKC").trim().toLowerCase();
    const matches = (content: string) => field === "propertyTypes"
      ? (profile.propertyTypes?.value.length ?? 0) > 0 && profile.propertyTypes!.value.every(type => extractPropertyTypesFromText(content).includes(type))
      : heuristicPatchFromInboundText(content).financingStatus?.value === profile.financingStatus?.value;
    return { field, state: saved.source, hasMessageReference: !!saved.messageId, verifiedLinkedInbound: !!linked,
      storedEvidenceAppearsInLinkedInbound: !!evidence && text.includes(evidence), linkedInboundContainsMatchingSignal: !!text && matches(text),
      earlierInboundContainsMatchingSignal: history.slice(0, -1).some(row => row.direction === "inbound" &&
        (!row.generatedBy || row.generatedBy === "human") && matches(normalized(row))) };
  }));
  type TraceEvent = Parameters<PropertyReentryTrace>[0];
  type Replay = { outcome: string; reason?: string; propertyReview?: { status: string; listingCount: number };
    modelCalls: number; trace: TraceEvent[] };
  let replay: Replay | undefined;
  let historicalReplay: Replay | undefined;
  if (mode === "preview") {
    const { previewRgeWhatsAppReentry } = await import("../server/rgeWhatsAppAutoReply");
    const run = async (historicalRows?: Message[]): Promise<Replay> => {
      const trace: TraceEvent[] = [];
      let result: Omit<Replay, "modelCalls" | "trace"> | undefined;
      await previewRgeWhatsAppReentry(job, report => {
        result = report.outcome === "held" ? { outcome: report.outcome, reason: safeReason(report.reason) ?? "preview_held" } :
          { outcome: report.outcome, propertyReview: report.propertyReview };
      }, { historicalRows, trace: event => trace.push(event) });
      return { ...(result ?? { outcome: "held", reason: "preview_report_missing" }), trace,
        modelCalls: trace.reduce((count, event) => count + (event.stage === "reentry_intent" ? event.attempts : 0), 0) };
    };
    replay = await run();
    if (!anchor && replay?.outcome === "held" && ["whatsapp_window_closed", "turn_superseded"].includes(replay.reason ?? "")) {
      // The current result preserves the live window. A separate read-only plan uses the stored rows as of the inbound.
      historicalReplay = await run(history);
    }
  }
  const result = mode === "preview" ? replay?.outcome === "ready" ? "passed" : "held" : "inspected";
  return { result, candidate, activeRevision: env.RAILWAY_GIT_COMMIT_SHA ?? null, readOnly: true, deliveryDisabled: true,
    jobId, inboundId: inbound.id, job: { status: safeReason(job.status), reason: safeReason(job.lastError) }, historyCount: history.length,
    historySource: currentTurn ? "current_worker_query" : "stored_as_of_inbound", epochSource: "current_conversation",
    anchorId: anchor?.reply.id ?? null, rejection, unansweredBeforeInbound: unanswered.length,
    identicalUnanswered: unanswered.filter(row => row.direction === "inbound" && normalized(row) === normalized(inbound)).length,
    lastOutbound: lastOutbound && { id: lastOutbound.id, status: lastOutbound.status, origin: lastOutbound.generatedBy,
      source: safeReason(meta?.source), hasHousingContext: Boolean(meta?.housingContext),
      ageMsAtInbound: inbound.createdAt!.getTime() - lastOutbound.createdAt!.getTime() }, provenance, replay, historicalReplay,
  };
}

console.log = console.info = console.warn = console.error = () => {};
audit(process.argv[2] ?? "", process.argv[3] ?? "", process.argv[4] ?? "audit").then(report => {
  print(JSON.stringify(report));
  process.exit(report.result === "inspected" || report.result === "passed" || report.result === "held" ? 0 : 1);
}, () => {
  print(JSON.stringify({ result: "blocked", reason: "read_only_audit_error" }));
  process.exit(1);
});
