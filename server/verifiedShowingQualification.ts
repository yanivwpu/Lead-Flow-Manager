import { and, eq, sql } from "drizzle-orm";
import { bucketFromNumericScore, hasManualLeadTag, systemTagForQualification, VERIFIED_SHOWING_SCORE_FLOOR } from "@shared/leadQualification";
import { canManuallyAdmitToPipeline, isManuallyRemovedFromPipeline } from "@shared/followUpTasks";
import { contacts } from "@shared/schema";
import type { db } from "../drizzle/db";

export async function persistVerifiedShowingQualification(
  tx: Pick<typeof db, "select" | "update">, workspaceId: string, contactId: string,
  conversationId: string, inboundMessageId: string,
  settings: { leadQualificationEnabled?: boolean | null; autoTaggingEnabled?: boolean | null } | undefined,
  now = new Date(),
) {
  if (settings && settings.leadQualificationEnabled !== false) {
    const [fresh] = await tx.select({
      leadScore: contacts.leadScore, tag: contacts.tag, stage: contacts.pipelineStage,
      customStage: contacts.pipelineCustomStageId, sourceDetails: contacts.sourceDetails,
    }).from(contacts).where(and(eq(contacts.userId, workspaceId), eq(contacts.id, contactId))).for("update");
    if (fresh && canManuallyAdmitToPipeline(fresh) &&
        !/^(?:unqualified|disqualified|archived|lost|closed lost)$/iu.test(fresh.stage.trim())) {
      const score = Math.max(fresh.leadScore ?? 0, VERIFIED_SHOWING_SCORE_FLOOR);
      const tag = settings.autoTaggingEnabled !== false && !hasManualLeadTag(fresh.sourceDetails) &&
        /^(?:new|cold(?: lead)?|warm(?: lead)?)?$/iu.test(fresh.tag.trim())
        ? systemTagForQualification(bucketFromNumericScore(score), score) : null;
      const qualifyStage = !fresh.customStage && !isManuallyRemovedFromPipeline(fresh) &&
        /^(?:lead|new lead|contacted)$/iu.test(fresh.stage.trim());
      await tx.update(contacts).set({
        leadScore: score, ...(tag ? { tag } : {}), ...(qualifyStage ? { pipelineStage: "Qualified" } : {}),
        sourceDetails: sql`coalesce(${contacts.sourceDetails}, '{}'::jsonb) || ${JSON.stringify({
          verifiedShowingQualification: { conversationId, inboundMessageId },
        })}::jsonb`,
        updatedAt: now,
      }).where(and(eq(contacts.userId, workspaceId), eq(contacts.id, contactId)));
    }
  }
}
