import { and, eq } from "drizzle-orm";
import { automationTimerJobs } from "@shared/schema";
import { db } from "../drizzle/db";
import { previewRgeWhatsAppRecall } from "./rgeWhatsAppAutoReply";

// Called only by the existing isolated RGE QA startup acceptance check.
// Run the actual worker on the recorded job, with delivery and mutation disabled.
export async function runRgeQaPropertyRecallAcceptance() {
  const owner = "2f863f66-7e8f-4bff-80f9-87905ddd97ac";
  const inboundId = "1deb72b4-8b52-42f7-8635-06a2bec804c3";
  const [job] = await db.select().from(automationTimerJobs).where(and(
    eq(automationTimerJobs.userId, owner),
    eq(automationTimerJobs.dedupKey, `rge_whatsapp_ai_reply:${owner}:${inboundId}`),
  )).limit(1);
  if (!job) {
    console.info("[RgeQaPropertyRecallAcceptance]", { outcome: "missing_job" });
    return;
  }
  await previewRgeWhatsAppRecall(job, result => {
    console.info("[RgeQaPropertyRecallAcceptance]", JSON.stringify({ inboundId, previousJob: job.lastError, ...result }));
  });
}
