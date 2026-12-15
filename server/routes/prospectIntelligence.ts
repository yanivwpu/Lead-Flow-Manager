import type { Express } from "express";
import type { ProspectIntelligenceListFilters } from "@shared/prospectImport";
import { prospectIntelligenceService } from "../prospectImport/prospectIntelligenceService";
import { getProspectImportJob } from "../prospectImport/prospectImportService";
import { getImportJobContactIds, listUnreadProspectConversations } from "../prospectImport/prospectIntelligenceService";
import { requireProspectImportAccess } from "./prospectImportAccess";
import { resolveProspectWorkspaceUserId } from "../prospectImport/prospectWorkspaceScope";

export function registerProspectIntelligenceRoutes(app: Express): void {
  app.post(
    "/api/growth-tools/prospect-import/jobs/:jobId/analyze",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const workspaceUserId = await resolveProspectWorkspaceUserId((req.user as { id: string }).id);
        const importJob = await getProspectImportJob(req.params.jobId, workspaceUserId);
        if (!importJob) return res.status(404).json({ error: "Import job not found" });

        const contactIds = await getImportJobContactIds(req.params.jobId);
        const userId = (req.user as { id: string }).id;
        const job = await prospectIntelligenceService.createProspectIntelligenceJob({
          importJobId: req.params.jobId,
          initiatedByUserId: userId,
          force: req.body?.force === true,
        });

        res.status(202).json({
          job,
          preview: {
            batchName: importJob.batchName,
            contactCount: contactIds.length,
          },
        });
      } catch (err) {
        console.error("[ProspectIntelligence] analyze start error:", err);
        res.status(400).json({ error: err instanceof Error ? err.message : "Failed to start analysis" });
      }
    },
  );

  app.get(
    "/api/growth-tools/prospect-intelligence/jobs/:jobId",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const job = await prospectIntelligenceService.getProspectIntelligenceJob(req.params.jobId);
        if (!job) return res.status(404).json({ error: "Analysis job not found" });
        res.json({ job });
      } catch (err) {
        console.error("[ProspectIntelligence] job status error:", err);
        res.status(500).json({ error: "Failed to load analysis job" });
      }
    },
  );

  app.get(
    "/api/growth-tools/prospect-intelligence/dashboard",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const workspaceUserId = await resolveProspectWorkspaceUserId((req.user as { id: string }).id);
        const counts = await prospectIntelligenceService.getProspectIntelligenceDashboardCounts(
          workspaceUserId,
        );
        res.json(counts);
      } catch (err) {
        console.error("[ProspectIntelligence] dashboard error:", err);
        res.status(500).json({ error: "Failed to load AI dashboard" });
      }
    },
  );

  app.get(
    "/api/growth-tools/prospect-intelligence",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const workspaceUserId = await resolveProspectWorkspaceUserId((req.user as { id: string }).id);
        const filters: ProspectIntelligenceListFilters = {
          priority: req.query.priority as ProspectIntelligenceListFilters["priority"],
          businessType: typeof req.query.businessType === "string" ? req.query.businessType : undefined,
          recommendedOffer:
            typeof req.query.recommendedOffer === "string" ? req.query.recommendedOffer : undefined,
          segment: req.query.segment as ProspectIntelligenceListFilters["segment"],
          needsReviewOnly: req.query.needsReviewOnly === "true",
          importJobId: typeof req.query.importJobId === "string" ? req.query.importJobId : undefined,
          discoverySearchId:
            typeof req.query.discoverySearchId === "string" ? req.query.discoverySearchId : undefined,
          reviewBatchKey:
            typeof req.query.reviewBatchKey === "string" ? req.query.reviewBatchKey : undefined,
          statusFilter: req.query.statusFilter as ProspectIntelligenceListFilters["statusFilter"],
          hasEmail: req.query.hasEmail === "true" ? true : undefined,
          hasPhone: req.query.hasPhone === "true" ? true : undefined,
          missingEmail: req.query.missingEmail === "true" ? true : undefined,
          missingPhone: req.query.missingPhone === "true" ? true : undefined,
          missingWebsite: req.query.missingWebsite === "true" ? true : undefined,
          emailEligible: req.query.emailEligible === "true" ? true : undefined,
          anyEligibleChannel: req.query.anyEligibleChannel === "true" ? true : undefined,
          lifecycle: req.query.lifecycle as ProspectIntelligenceListFilters["lifecycle"],
          sortBy: req.query.sortBy as ProspectIntelligenceListFilters["sortBy"],
          sortDir: req.query.sortDir as ProspectIntelligenceListFilters["sortDir"],
          limit: req.query.limit ? Number(req.query.limit) : undefined,
        };
        const items = await prospectIntelligenceService.listProspectIntelligence(
          filters,
          workspaceUserId,
        );
        res.json({ items });
      } catch (err) {
        console.error("[ProspectIntelligence] list error:", err);
        res.status(500).json({ error: "Failed to list prospect intelligence" });
      }
    },
  );

  app.get(
    "/api/growth-tools/prospect-intelligence/inbox-unread",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const workspace = await resolveProspectWorkspaceUserId((req.user as { id: string }).id);
        res.set("Cache-Control", "private, no-store");
        res.json({ conversations: await listUnreadProspectConversations(workspace) });
      } catch (err) {
        console.error("[ProspectIntelligence] inbox unread error:", err);
        res.status(500).json({ error: "Failed to load unread conversations" });
      }
    },
  );

  app.get(
    "/api/growth-tools/prospect-intelligence/batches",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const workspaceUserId = await resolveProspectWorkspaceUserId((req.user as { id: string }).id);
        const result = await prospectIntelligenceService.listProspectReviewBatches(workspaceUserId);
        res.json(result);
      } catch (err) {
        console.error("[ProspectIntelligence] batches error:", err);
        res.status(500).json({ error: "Failed to list review batches" });
      }
    },
  );

  app.post(
    "/api/growth-tools/prospect-intelligence/bulk-archive",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const actorUserId = (req.user as { id: string }).id;
        const workspaceUserId = await resolveProspectWorkspaceUserId(actorUserId);
        const { bulkArchiveProspects } = await import("../prospectImport/prospectLifecycleService");
        const contactIds = Array.isArray(req.body?.contactIds)
          ? req.body.contactIds.map((id: unknown) => String(id || "").trim()).filter(Boolean)
          : [];
        const modeRaw = String(req.body?.mode || "infer").trim();
        const mode =
          modeRaw === "one_reason" || modeRaw === "no_reason" ? modeRaw : "infer";
        const result = await bulkArchiveProspects({
          workspaceUserId,
          actorUserId,
          contactIds,
          mode,
          oneReason: req.body?.reason ?? null,
          note: req.body?.note ?? null,
          cancelQueue: req.body?.cancelQueue === true,
        });
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "Bulk archive failed",
        });
      }
    },
  );

  app.post(
    "/api/growth-tools/prospect-intelligence/bulk-restore",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const actorUserId = (req.user as { id: string }).id;
        const workspaceUserId = await resolveProspectWorkspaceUserId(actorUserId);
        const { bulkRestoreProspects } = await import("../prospectImport/prospectLifecycleService");
        const contactIds = Array.isArray(req.body?.contactIds)
          ? req.body.contactIds.map((id: unknown) => String(id || "").trim()).filter(Boolean)
          : [];
        const result = await bulkRestoreProspects({
          workspaceUserId,
          actorUserId,
          contactIds,
        });
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "Bulk restore failed",
        });
      }
    },
  );

  app.post(
    "/api/growth-tools/prospect-intelligence/bulk-trash",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const actorUserId = (req.user as { id: string }).id;
        const workspaceUserId = await resolveProspectWorkspaceUserId(actorUserId);
        const { bulkTrashProspects } = await import("../prospectImport/prospectLifecycleService");
        const contactIds = Array.isArray(req.body?.contactIds)
          ? req.body.contactIds.map((id: unknown) => String(id || "").trim()).filter(Boolean)
          : [];
        const result = await bulkTrashProspects({
          workspaceUserId,
          actorUserId,
          contactIds,
          cancelQueue: req.body?.cancelQueue === true,
        });
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "Bulk trash failed",
        });
      }
    },
  );

  app.post(
    "/api/growth-tools/prospect-intelligence/bulk-delete-permanent",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const actorUserId = (req.user as { id: string }).id;
        const workspaceUserId = await resolveProspectWorkspaceUserId(actorUserId);
        const { softDeleteProspects } = await import("../prospectImport/prospectLifecycleService");
        const contactIds = Array.isArray(req.body?.contactIds)
          ? req.body.contactIds.map((id: unknown) => String(id || "").trim()).filter(Boolean)
          : [];
        const expectedCount = Number(req.body?.expectedCount);
        const result = await softDeleteProspects({
          workspaceUserId,
          actorUserId,
          contactIds,
          expectedCount: Number.isFinite(expectedCount) ? expectedCount : -1,
        });
        if (result.forbidden) {
          res.status(403).json({ error: "Owner or admin permission required" });
          return;
        }
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "Delete failed",
        });
      }
    },
  );

  app.post(
    "/api/growth-tools/prospect-intelligence/:contactId/archive",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const actorUserId = (req.user as { id: string }).id;
        const workspaceUserId = await resolveProspectWorkspaceUserId(actorUserId);
        const { archiveProspect } = await import("../prospectImport/prospectLifecycleService");
        const result = await archiveProspect({
          workspaceUserId,
          actorUserId,
          contactId: req.params.contactId,
          reason: req.body?.reason ?? null,
          note: req.body?.note ?? null,
          cancelQueue: req.body?.cancelQueue === true,
        });
        if (!result.ok && result.reason === "not_found") {
          res.status(404).json(result);
          return;
        }
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "Archive failed",
        });
      }
    },
  );

  app.post(
    "/api/growth-tools/prospect-intelligence/:contactId/restore",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const actorUserId = (req.user as { id: string }).id;
        const workspaceUserId = await resolveProspectWorkspaceUserId(actorUserId);
        const { restoreProspect } = await import("../prospectImport/prospectLifecycleService");
        const result = await restoreProspect({
          workspaceUserId,
          actorUserId,
          contactId: req.params.contactId,
        });
        if (!result.ok && result.reason === "not_found") {
          res.status(404).json(result);
          return;
        }
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "Restore failed",
        });
      }
    },
  );

  app.post(
    "/api/growth-tools/prospect-intelligence/:contactId/trash",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const actorUserId = (req.user as { id: string }).id;
        const workspaceUserId = await resolveProspectWorkspaceUserId(actorUserId);
        const { trashProspect } = await import("../prospectImport/prospectLifecycleService");
        const result = await trashProspect({
          workspaceUserId,
          actorUserId,
          contactId: req.params.contactId,
          cancelQueue: req.body?.cancelQueue === true,
        });
        if (!result.ok && result.reason === "not_found") {
          res.status(404).json(result);
          return;
        }
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "Trash failed",
        });
      }
    },
  );

  app.get(
    "/api/growth-tools/prospect-intelligence/:contactId",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const workspaceUserId = await resolveProspectWorkspaceUserId((req.user as { id: string }).id);
        const item = await prospectIntelligenceService.getProspectIntelligenceDetail(
          req.params.contactId,
          workspaceUserId,
        );
        if (!item) return res.status(404).json({ error: "Prospect intelligence not found" });
        res.json(item);
      } catch (err) {
        console.error("[ProspectIntelligence] detail error:", err);
        res.status(500).json({ error: "Failed to load prospect intelligence" });
      }
    },
  );

  app.post(
    "/api/growth-tools/prospect-intelligence/:contactId/reanalyze",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const workspaceUserId = await resolveProspectWorkspaceUserId((req.user as { id: string }).id);
        const body = (req.body || {}) as { deliberateRerun?: boolean };
        const intelligence = await prospectIntelligenceService.reanalyzeProspectContact(
          req.params.contactId,
          workspaceUserId,
          { deliberateRerun: Boolean(body.deliberateRerun) },
        );
        res.json({ intelligence });
      } catch (err) {
        console.error("[ProspectIntelligence] reanalyze error:", err);
        res.status(400).json({ error: err instanceof Error ? err.message : "Re-analysis failed" });
      }
    },
  );

  app.patch(
    "/api/growth-tools/prospect-intelligence/:contactId",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const workspaceUserId = await resolveProspectWorkspaceUserId((req.user as { id: string }).id);
        const { suggestedFirstMessage, suggestedOutreachSubject, suggestedOutreachAngle, reasoningSummary, recommendedOffer } =
          req.body as {
            suggestedFirstMessage?: string;
            suggestedOutreachSubject?: string;
            suggestedOutreachAngle?: string;
            reasoningSummary?: string;
            recommendedOffer?: string;
          };
        const item = await prospectIntelligenceService.patchProspectIntelligence(
          req.params.contactId,
          {
            suggestedFirstMessage,
            suggestedOutreachSubject,
            suggestedOutreachAngle,
            reasoningSummary,
            recommendedOffer,
          },
          workspaceUserId,
        );
        if (!item) return res.status(404).json({ error: "Prospect intelligence not found" });
        res.json(item);
      } catch (err) {
        console.error("[ProspectIntelligence] patch error:", err);
        res.status(400).json({ error: err instanceof Error ? err.message : "Update failed" });
      }
    },
  );

  app.post(
    "/api/growth-tools/prospect-intelligence/:contactId/approve",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const userId = (req.user as { id: string }).id;
        const workspaceUserId = await resolveProspectWorkspaceUserId(userId);
        const suggestedFirstMessage =
          typeof req.body?.suggestedFirstMessage === "string"
            ? req.body.suggestedFirstMessage
            : undefined;
        const suggestedOutreachSubject =
          typeof req.body?.suggestedOutreachSubject === "string"
            ? req.body.suggestedOutreachSubject
            : undefined;
        const item = await prospectIntelligenceService.approveProspectIntelligence(
          req.params.contactId,
          userId,
          {
            suggestedFirstMessage,
            suggestedOutreachSubject,
            workspaceUserId,
          },
        );
        res.json({ item });
      } catch (err) {
        console.error("[ProspectIntelligence] approve error:", err);
        res.status(400).json({ error: err instanceof Error ? err.message : "Approve failed" });
      }
    },
  );

  app.post(
    "/api/growth-tools/prospect-intelligence/:contactId/needs-review",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const workspaceUserId = await resolveProspectWorkspaceUserId((req.user as { id: string }).id);
        await prospectIntelligenceService.markProspectNeedsReview(
          req.params.contactId,
          workspaceUserId,
        );
        const item = await prospectIntelligenceService.getProspectIntelligenceDetail(
          req.params.contactId,
          workspaceUserId,
        );
        res.json({ item });
      } catch (err) {
        console.error("[ProspectIntelligence] needs-review error:", err);
        res.status(400).json({ error: err instanceof Error ? err.message : "Update failed" });
      }
    },
  );

  app.post(
    "/api/growth-tools/prospect-intelligence/:contactId/qualification",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const userId = (req.user as { id: string }).id;
        const workspaceUserId = await resolveProspectWorkspaceUserId(userId);
        const decision = String(req.body?.decision || "").trim().toLowerCase();
        if (
          decision !== "qualified" &&
          decision !== "needs_review" &&
          decision !== "not_qualified"
        ) {
          res.status(400).json({
            error: "decision must be qualified, needs_review, or not_qualified",
          });
          return;
        }
        const item = await prospectIntelligenceService.setProspectQualificationDecision(
          req.params.contactId,
          decision,
          { userId, workspaceUserId },
        );
        if (!item) {
          res.status(404).json({ error: "Not found" });
          return;
        }
        res.json({ item });
      } catch (err) {
        console.error("[ProspectIntelligence] qualification error:", err);
        res.status(400).json({ error: err instanceof Error ? err.message : "Update failed" });
      }
    },
  );

  app.get(
    "/api/growth-tools/prospect-intelligence/:contactId/enrichment",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const workspaceUserId = await resolveProspectWorkspaceUserId((req.user as { id: string }).id);
        const item = await prospectIntelligenceService.getProspectIntelligenceDetail(
          req.params.contactId,
          workspaceUserId,
        );
        if (!item) {
          res.status(404).json({ error: "Not found" });
          return;
        }
        const intel = item.intelligence;
        res.json({
          enrichmentStatus: intel.enrichmentStatus || "none",
          websiteAnalyzedAt: intel.websiteAnalyzedAt || null,
          websiteUrlUsed: intel.websiteUrlUsed || null,
          emailFound: Boolean(intel.enrichmentEmailFound),
          phoneFound: Boolean(intel.enrichmentPhoneFound),
          enrichmentResult: intel.enrichmentResult || null,
          errorMessage: intel.enrichmentErrorMessage || null,
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : "Failed" });
      }
    },
  );

  app.post(
    "/api/growth-tools/prospect-intelligence/:contactId/enrichment/retry",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const userId = (req.user as { id: string }).id;
        const workspaceUserId = await resolveProspectWorkspaceUserId(userId);
        const { retryFailedEnrichment } = await import("../prospectImport/prospectEnrichmentService");
        const job = await retryFailedEnrichment({
          contactId: req.params.contactId,
          workspaceUserId,
          initiatedByUserId: userId,
        });
        if (!job) {
          res.status(400).json({
            error: "Enrichment retry is not available for this prospect right now.",
          });
          return;
        }
        res.json({ job });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "Enrichment retry failed",
        });
      }
    },
  );

  app.patch(
    "/api/growth-tools/prospect-intelligence/:contactId/website",
    requireProspectImportAccess,
    async (req, res) => {
      try {
        const userId = (req.user as { id: string }).id;
        const workspaceUserId = await resolveProspectWorkspaceUserId(userId);
        const websiteUrl = String((req.body as { websiteUrl?: string })?.websiteUrl || "").trim();
        const { saveProspectOfficialWebsite } = await import(
          "../prospectImport/prospectEnrichmentService"
        );
        const saved = await saveProspectOfficialWebsite({
          contactId: req.params.contactId,
          workspaceUserId,
          websiteUrl,
        });
        const item = await prospectIntelligenceService.getProspectIntelligenceDetail(
          req.params.contactId,
          workspaceUserId,
        );
        res.json({ ...saved, item });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "Could not save website",
        });
      }
    },
  );
}
