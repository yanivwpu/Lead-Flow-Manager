/**
 * RGE W4: widen no-reply enrollment from stage_in to stage_not_in.
 * Run: npx tsx tests/rge-w4-no-reply-enrollment.test.ts
 */
import assert from "node:assert/strict";
import {
  RGE_W4_EXCLUDED_PIPELINE_STAGES,
  noReplyStageConditionsAllow,
  rgeW4NoReplyConditions,
} from "../shared/rgeNoReplyWorkflows";
import { scheduleNoReplyJobsAfterTeamOutbound } from "../server/automationNoReply";
import { storage } from "../server/storage";
import { subscriptionService } from "../server/subscriptionService";
import type { Workflow } from "@shared/schema";

const w4Conditions = rgeW4NoReplyConditions();
const w4Workflow: Workflow = {
  id: "wf-w4",
  userId: "user-1",
  name: "Re-engagement Follow-Up",
  description: null,
  isActive: true,
  triggerType: "no_reply",
  triggerConditions: {
    type: "no_reply",
    delayHours: 20,
    anchor: "last_inbound",
    templateId: "realtor-growth-engine",
    templateKey: "W4",
    rgeConditions: w4Conditions,
  },
  actions: [],
  createdAt: new Date(),
  updatedAt: new Date(),
};

assert.deepEqual(w4Conditions, [
  { type: "stage_not_in", stages: [...RGE_W4_EXCLUDED_PIPELINE_STAGES] },
]);

for (const stage of [
  "Proposal",
  "Open",
  "New Lead",
  "Responded",
  "Qualified (Hot)",
  "Qualified (Warm)",
  "Appointment Set",
  "Nurture / Follow-Up",
  "Under Contract",
]) {
  assert.equal(
    noReplyStageConditionsAllow(w4Conditions, { pipelineStage: stage }),
    true,
    `W4 should allow stage: ${stage}`,
  );
}

for (const stage of RGE_W4_EXCLUDED_PIPELINE_STAGES) {
  assert.equal(
    noReplyStageConditionsAllow(w4Conditions, { pipelineStage: stage }),
    false,
    `W4 should block stage: ${stage}`,
  );
}

type FakeNoReplyJob = {
  workflowId: string;
  contactId: string;
  status: string;
};

const originalGetUserLimits = subscriptionService.getUserLimits.bind(subscriptionService);
const originalGetContact = storage.getContact.bind(storage);
const originalCancelPending = storage.cancelPendingNoReplyJobsForContact.bind(storage);
const originalCancelPendingWf = storage.cancelPendingNoReplyJobsForContactWorkflows.bind(storage);
const originalGetActiveWorkflows = storage.getActiveWorkflowsByTrigger.bind(storage);
const originalCreateNoReplyJob = storage.createNoReplyJob.bind(storage);
const originalGetByKey = storage.getNoReplyJobByIdempotencyKey.bind(storage);
const originalRequeue = storage.requeueNoReplyJob.bind(storage);

const createdJobs: FakeNoReplyJob[] = [];
const byKey = new Map<string, any>();

(subscriptionService as any).getUserLimits = async () => ({ workflowsEnabled: true });
(storage as any).getContact = async () => ({
  userId: "user-1",
  buyerPreferenceProfile: { schemaVersion: 1, profileStatus: "empty", agentConfirmedAt: "2026-11-16T00:00:00Z" },
  id: "contact-proposal",
  pipelineStage: "Proposal",
  lastIncomingAt: new Date("2026-06-18T00:12:10Z"),
});
(storage as any).cancelPendingNoReplyJobsForContact = async () => 0;
(storage as any).cancelPendingNoReplyJobsForContactWorkflows = async () => 0;
(storage as any).getActiveWorkflowsByTrigger = async () => [w4Workflow];
(storage as any).getNoReplyJobByIdempotencyKey = async (key: string) => byKey.get(key);
(storage as any).requeueNoReplyJob = async () => undefined;
(storage as any).createNoReplyJob = async (job: { workflowId: string; contactId: string; status: string; idempotencyKey: string }) => {
  createdJobs.push({
    workflowId: job.workflowId,
    contactId: job.contactId,
    status: job.status,
  });
  const row = { ...job, id: `nr_${createdJobs.length}`, createdAt: new Date() };
  byKey.set(job.idempotencyKey, row);
  return row;
};

try {
  await scheduleNoReplyJobsAfterTeamOutbound({
    userId: "user-1",
    contactId: "contact-proposal",
    conversationId: "conv-1",
    channel: "facebook",
  });

  assert.equal(createdJobs.length, 1, "Proposal-stage contact should schedule one W4 no-reply job");
  assert.equal(createdJobs[0]!.workflowId, w4Workflow.id);
  assert.equal(createdJobs[0]!.status, "pending");

  (subscriptionService as any).getUserLimits = async () => ({
    workflowsEnabled: true, growthEngineEntitlementOverrideEnabled: true, growthEngineEntitlementOverrideGrant: false,
  });
  byKey.clear();
  (storage as any).getActiveWorkflowsByTrigger = async () => [
    w4Workflow,
    { ...w4Workflow, id: "ordinary", triggerConditions: { anchor: "last_inbound", delayHours: 20 } },
  ];
  await scheduleNoReplyJobsAfterTeamOutbound({
    userId: "user-1", contactId: "contact-proposal", conversationId: "conv-1", channel: "facebook",
  });
  assert.deepEqual(createdJobs.map(job => job.workflowId), [w4Workflow.id, "ordinary"]);
  console.log("PASS rge-w4-no-reply-enrollment: Proposal and other active stages enroll W4; terminal stages blocked.");
} finally {
  (subscriptionService as any).getUserLimits = originalGetUserLimits;
  (storage as any).getContact = originalGetContact;
  (storage as any).cancelPendingNoReplyJobsForContact = originalCancelPending;
  (storage as any).cancelPendingNoReplyJobsForContactWorkflows = originalCancelPendingWf;
  (storage as any).getActiveWorkflowsByTrigger = originalGetActiveWorkflows;
  (storage as any).createNoReplyJob = originalCreateNoReplyJob;
  (storage as any).getNoReplyJobByIdempotencyKey = originalGetByKey;
  (storage as any).requeueNoReplyJob = originalRequeue;
}
