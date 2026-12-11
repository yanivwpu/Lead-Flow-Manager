// Run with the existing QA service identity. Keep recorded customer text in QA.
import type { Message } from "../shared/schema";
import { isDedicatedRgeQa, rgeQaJobId, rgeQaOwner as workspace, rgeQaRevision } from "../server/rgeQaEnvironment";

const print = console.log.bind(console);
const safeReason = (value?: string | null) => value && /^[a-z_]{1,65}$/u.test(value) ? value : null;

async function audit(jobId: string, requestedRevision: string, mode: string) {
  const env = process.env;
  if (!isDedicatedRgeQa(env)) return { result: "blocked", reason: "wrong_qa_runtime" };
  const candidate = process.env.RGE_QA_RUNNER_REVISION;
  if (!rgeQaRevision(candidate) || requestedRevision !== candidate) return { result: "blocked", reason: "revision_mismatch" };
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
  let replay: { outcome: string; reason?: string; propertyReview?: { status: string; listingCount: number } } | undefined;
  let recordedEligibility: { result: string; reason?: string; currentMatchCount?: number } | undefined;
  if (mode === "preview") {
    const { previewRgeWhatsAppReentry } = await import("../server/rgeWhatsAppAutoReply");
    const currentReports: NonNullable<typeof replay>[] = [];
    await previewRgeWhatsAppReentry(job, report => {
      currentReports.push(report.outcome === "ready" ? { outcome: report.outcome, propertyReview: report.propertyReview } : report);
    });
    replay = currentReports[0];
    if (!anchor && replay?.outcome === "held" && ["whatsapp_window_closed", "turn_superseded"].includes(replay.reason ?? "")) {
      // Keep the real, current send fence intact. Separately inspect the older turn with its own persisted history.
      const { resolveHousingConversation } = await import("../server/rgeWhatsAppConversation");
      const { resolvePropertyReentrySnapshot, interpretPropertyReentry } = await import("../server/rgeWhatsAppPropertyReentry");
      const { isInventoryContactEligible } = await import("../server/inventory/inventoryContactEligibility");
      const { replayWithoutProviderAlerts } = await import("../server/rgeModelValidation");
      const { findMatchingListingsForContact } = await import("../server/inventory/inventoryMatchingService");
      const snapshot = resolveHousingConversation(history, epoch).classification.kind === "unverified_intent" &&
        await resolvePropertyReentrySnapshot(contact, inbound, history, epoch);
      if (snapshot && await isInventoryContactEligible(contact, snapshot.profile)) {
        const action = await replayWithoutProviderAlerts(() => interpretPropertyReentry(customerAuthoredText(inbound.content)));
        if (action.accepted) {
          const matches = await findMatchingListingsForContact(contact.id, workspace, { includeSheets: true, requireCurrentInventory: true, limit: 3 });
          recordedEligibility = { result: "eligible", currentMatchCount: matches.matches.length };
        } else {
          recordedEligibility = { result: "held", reason: action.provider?.reason ?? action.failure ?? "classifier_declined" };
        }
      } else {
        recordedEligibility = { result: "held", reason: "verified_search_unavailable" };
      }
    }
  }
  return { result: "inspected", candidate, activeRevision: env.RAILWAY_GIT_COMMIT_SHA ?? null, readOnly: true, deliveryDisabled: true,
    jobId, inboundId: inbound.id, job: { status: safeReason(job.status), reason: safeReason(job.lastError) }, historyCount: history.length,
    historySource: currentTurn ? "current_worker_query" : "stored_as_of_inbound", epochSource: "current_conversation",
    anchorId: anchor?.reply.id ?? null, rejection, unansweredBeforeInbound: unanswered.length,
    identicalUnanswered: unanswered.filter(row => row.direction === "inbound" && normalized(row) === normalized(inbound)).length,
    lastOutbound: lastOutbound && { id: lastOutbound.id, status: lastOutbound.status, origin: lastOutbound.generatedBy,
      source: safeReason(meta?.source), hasHousingContext: Boolean(meta?.housingContext),
      ageMsAtInbound: inbound.createdAt!.getTime() - lastOutbound.createdAt!.getTime() }, replay, recordedEligibility,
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
