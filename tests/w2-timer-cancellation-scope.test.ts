import assert from "node:assert/strict";
import { processAutomationTimerJob, scheduleW2FollowUpTimers } from "../server/automationTimerHandlers";
import { subscriptionService } from "../server/subscriptionService";
import { storage } from "../server/storage";

type FakeTimerJob = {
  id: string;
  userId: string;
  contactId: string;
  kind: string;
  status: string;
  payload: Record<string, unknown>;
};

const originalCreateAutomationTimerJob = storage.createAutomationTimerJob.bind(storage);
const originalCancelPendingAutomationTimerJobsForUserContactKinds =
  storage.cancelPendingAutomationTimerJobsForUserContactKinds.bind(storage);

const jobs: FakeTimerJob[] = [];
const cancellationCalls: Array<{ userId: string; contactId: string; kinds: string[] }> = [];

(storage as any).createAutomationTimerJob = async (job: any) => {
  const row: FakeTimerJob = {
    id: `job_${jobs.length + 1}`,
    userId: job.userId,
    contactId: String(job.payload?.contactId || ""),
    kind: job.kind,
    status: job.status,
    payload: job.payload || {},
  };
  jobs.push(row);
  return { ...job, id: row.id, createdAt: new Date() };
};

(storage as any).cancelPendingAutomationTimerJobsForUserContactKinds = async (
  userId: string,
  contactId: string,
  kinds: string[]
) => {
  cancellationCalls.push({ userId, contactId, kinds });
  let cancelled = 0;
  for (const job of jobs) {
    if (
      job.userId === userId &&
      job.contactId === contactId &&
      job.status === "pending" &&
      kinds.includes(job.kind)
    ) {
      job.status = "cancelled";
      cancelled++;
    }
  }
  return cancelled;
};

let settings = { aiMode: "full_auto", rgeWhatsAppAutoEnabled: true };
const originalLimits = subscriptionService.getUserLimits;
const originalReads = {
  markAutomationTimerJobSkipped: storage.markAutomationTimerJobSkipped,
  getAiSettings: storage.getAiSettings,
  getContact: storage.getContact,
  getConversation: storage.getConversation,
  getActivityEvents: storage.getActivityEvents,
};
(storage as any).getAiSettings = async () => settings;
(storage as any).getContact = async (id: string) => ({ id, userId: "user_scope", phone: "+15550000101" });
(storage as any).getConversation = async (id: string) => ({
  id, contactId: id, userId: "user_scope", channel: "whatsapp",
  windowExpiresAt: new Date(Date.now() + 60_000),
});
(storage as any).getActivityEvents = async () => [];

try {
  (subscriptionService as any).getUserLimits = async () => ({plan: "pro", workflowsEnabled: true});
  const userId = "user_scope";
  const contactA = "contact_a";
  const contactB = "contact_b";

  await scheduleW2FollowUpTimers({
    userId,
    contactId: contactA,
    conversationId: contactA,
    inboundMessageId: "message-a",
    qualificationText: null,
    routingText: "Routing for A",
    snapshotInboundAt: new Date("2026-05-16T12:00:00Z"),
  });

  await scheduleW2FollowUpTimers({
    userId,
    contactId: contactB,
    conversationId: contactB,
    inboundMessageId: "message-b",
    qualificationText: null,
    routingText: "Routing for B",
    snapshotInboundAt: new Date("2026-05-16T12:01:00Z"),
  });

  assert.equal(
    jobs.filter((job) => job.contactId === contactA && job.status === "pending").length,
    1,
    "Scheduling W2 timers for contact B must not cancel contact A timers"
  );

  await scheduleW2FollowUpTimers({
    userId,
    contactId: contactA,
    conversationId: contactA,
    inboundMessageId: "message-a-new",
    qualificationText: null,
    routingText: "Replacement routing for A",
    snapshotInboundAt: new Date("2026-05-16T12:02:00Z"),
  });

  assert.deepEqual(
    cancellationCalls.map((call) => ({ userId: call.userId, contactId: call.contactId, kinds: call.kinds })),
    [
      { userId, contactId: contactA, kinds: ["w2_qualification", "w2_routing"] },
      { userId, contactId: contactB, kinds: ["w2_qualification", "w2_routing"] },
      { userId, contactId: contactA, kinds: ["w2_qualification", "w2_routing"] },
    ],
    "W2 cancellation must always include userId, contactId, and workflow kinds"
  );

  assert.equal(
    jobs.filter((job) => job.contactId === contactA && job.status === "pending").length,
    1,
    "Rescheduling contact A should leave only the replacement A timers pending"
  );
  assert.equal(
    jobs.filter((job) => job.contactId === contactA && job.status === "cancelled").length,
    1,
    "Rescheduling contact A should cancel the previous A timers"
  );
  assert.equal(
    jobs.filter((job) => job.contactId === contactB && job.status === "pending").length,
    1,
    "Rescheduling contact A must not cancel contact B timers"
  );

  for (const aiMode of ["manual", "suggest_only"]) {
    settings = { aiMode, rgeWhatsAppAutoEnabled: true };
    assert.equal(await scheduleW2FollowUpTimers({
      userId, contactId: contactA, conversationId: contactA, inboundMessageId: "blocked",
      qualificationText: null, routingText: "Must not queue", snapshotInboundAt: null,
    }), false, aiMode);
  }
  settings = { aiMode: "full_auto", rgeWhatsAppAutoEnabled: false };
  assert.equal(await scheduleW2FollowUpTimers({
    userId, contactId: contactA, conversationId: contactA, inboundMessageId: "blocked",
    qualificationText: null, routingText: "Must not queue", snapshotInboundAt: null,
  }), false, "Full Auto without the RGE opt-in cannot queue");
  assert.equal(jobs.length, 3);

  (subscriptionService as any).getUserLimits = async () => ({plan: "pro", workflowsEnabled: true});
  const skipped: string[] = [];
  (storage as any).markAutomationTimerJobSkipped = async (_id: string, reason: string) => { skipped.push(reason); };
  for (const aiMode of ["suggest_only", "manual"]) {
    settings = { aiMode, rgeWhatsAppAutoEnabled: false };
    await processAutomationTimerJob(jobs[0] as any);
    await processAutomationTimerJob({ ...jobs[0], kind: "w2_qualification", payload: {
      ...jobs[0].payload, conversationId: undefined,
    } } as any);
  }
  assert.deepEqual(skipped, Array(4).fill("w2_send_not_authorized"), "both kinds recheck the current mode");
  settings = { aiMode: "full_auto", rgeWhatsAppAutoEnabled: true };
  await processAutomationTimerJob({ ...jobs[0], payload: { ...jobs[0].payload, conversationId: undefined } } as any);
  assert.equal(skipped.at(-1), "conversation_unavailable", "old jobs cannot gain permission after Full Auto is enabled");

  // Disable after enqueue. Both a new timer and the already queued one must stop.
  (subscriptionService as any).getUserLimits = async () => ({
    plan: "pro", workflowsEnabled: true,
    growthEngineEntitlementOverrideEnabled: true, growthEngineEntitlementOverrideGrant: false,
  });
  assert.equal(await scheduleW2FollowUpTimers({
    userId, contactId: contactA, conversationId: contactA, inboundMessageId: "blocked-by-override",
    qualificationText: null, routingText: "Must not queue", snapshotInboundAt: null,
  }), false);
  await processAutomationTimerJob(jobs[0] as any);
  assert.equal(skipped.at(-1), "w2_send_not_authorized");
  assert.equal(jobs.length, 3);
  console.log("PASS W2 timer cancellation is scoped by userId, contactId, and workflow kind.");
} finally {
  Object.assign(storage, originalReads);
  subscriptionService.getUserLimits = originalLimits;
  (storage as any).createAutomationTimerJob = originalCreateAutomationTimerJob;
  (storage as any).cancelPendingAutomationTimerJobsForUserContactKinds =
    originalCancelPendingAutomationTimerJobsForUserContactKinds;
}
