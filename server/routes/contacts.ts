import { validatedConversationalName } from "@shared/customerRapport";
import { z } from "zod";
import { coordinatedSend, humanSendInput, InboxCoordinationError } from "../inboxSendCoordination";
import { notifyUser } from "../presence";
import { contactPatchSchema } from "../contactPatchSecurity";
import { defaultPipelineLayout, pipelineLayoutSchema, isCustomPipelineStageId } from "@shared/pipelineLayout";
import { canManuallyAdmitToPipeline, isSalesOpportunity, isPassiveEmailIdentity, isManuallyRemovedFromPipeline } from "@shared/followUpTasks";
import { AGENT_PAGE_FORM_ACCOUNT } from "@shared/agent/agentPageSchema";
import { getInboxWorkspaceAccess, requireInboxWorkspace, inboxWorkspaceId, isInboxAdmin } from "../inboxWorkspaceAccess";
import { shopifyContactContext } from "@shared/contactDetails";
import { normalizeShopifyShopDomain } from "@shared/shopifyBilling";
import { customerPrivacyLocked } from "../shopifyPrivacyRequests";
import { createContactDetailsHandler } from "../contactDetailsRoute";
import { getCrmContactsActivityPage, parseCrmActivityCursor } from "../crmContactsActivity";
import type { Express } from "express";
import {
  filterCrmListedContacts,
  isCrmListedContact,
  isEmailInboxIdentitySource,
  savedContactSourceDetails,
} from "@shared/contactCrmVisibility";
import { collectValidatedIdentity, meetsWebchatPromotionThreshold } from "@shared/webchatIdentityFields";
import { normalizeEmailAddress } from "@shared/emailChannel";
import {
  findContactsByEmail,
  pickPreferredEmailContact,
  promoteInboxIdentityToCrm,
} from "../emailChannel/contactMatch";
import { sql, eq, and, inArray, desc } from "drizzle-orm";
import { CHANNELS, contactNotes, campaignEnrollments, contacts, conversations, activityEvents, workspacePipelineLayouts, type Contact } from "@shared/schema";
import {
  CONTACTS_BULK_DELETE_MAX,
  deleteContactSafely,
  deleteContactsSafely,
} from "../contactDeleteService";
import { resolveEmailRichFromSendBody } from "@shared/emailChannel";
import { db } from "../../drizzle/db";
import { storage } from "../storage";
import { channelService } from "../channelService";
import { scheduleHubSpotAutoSync, contactPatchAffectsHubSpot } from "../hubspotAutoSync";
import { withAutomationSendGuard, type AutomationSendGuardSource } from "../automationSendGuard";
import { buildContactAutomationPausePatch } from "@shared/contactAutomationsPause";
import {
  MIN_HOT_TAG_SCORE,
  shouldApplySystemScoreTag, hasManualLeadTag,
  systemTagForQualification,
} from "@shared/leadQualification";
import OpenAI from "openai";
import { isActiveFutureAppointment } from "@shared/activeAppointment";
import {
  clearActiveAppointmentsForContact,
  clearBookedMeetingsForContact,
  deleteAppointmentWithContactCleanup,
} from "../contactAppointmentSync";

const openai = new OpenAI({
  apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
});

async function resolveEntityForNotes(id: string): Promise<{ userId: string } | null> {
  const contact = await storage.getContact(id);
  if (contact) return { userId: contact.userId };
  const chat = await storage.getChat(id);
  if (chat) return { userId: chat.userId };
  return null;
}

async function withActiveCampaignEnrollments(workspaceId: string, listed: Contact[]) {
  const listedIds = listed.map((contact) => contact.id);
  let activeEnrollmentIds = new Set<string>();
  if (listedIds.length > 0) {
    try {
      const enrollmentRows = await db
        .selectDistinct({ contactId: campaignEnrollments.contactId })
        .from(campaignEnrollments)
        .where(and(
          eq(campaignEnrollments.userId, workspaceId),
          eq(campaignEnrollments.status, "active"),
          inArray(campaignEnrollments.contactId, listedIds),
        ));
      activeEnrollmentIds = new Set(enrollmentRows.map((row) => row.contactId).filter(Boolean));
    } catch (error) {
      console.warn("[contacts] active enrollment lookup failed:", error);
    }
  }
  return listed.map((contact) => ({
    ...contact,
    hasActiveCampaignEnrollment: activeEnrollmentIds.has(contact.id),
  }));
}

export function registerContactRoutes(app: Express): void {
  // Get all contacts
  app.get("/api/contacts", requireInboxWorkspace, async (req, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const limit = parseInt(req.query.limit as string) || 1000;
      const contacts = await storage.getContacts(inboxWorkspaceId(req), limit);
      const listed = filterCrmListedContacts(contacts);
      res.json(await withActiveCampaignEnrollments(inboxWorkspaceId(req), listed));
    } catch (error) {
      console.error("Error fetching contacts:", error);
      res.status(500).json({ error: "Failed to fetch contacts" });
    }
  });

  // Contacts list paging, using the workspace's inbound activity order.
  app.get("/api/contacts/activity", requireInboxWorkspace, async (req, res) => {
    if (!req.user) return res.status(401).json({ error: "Unauthorized" });
    const { afterAt, afterId } = req.query;
    const cursor = parseCrmActivityCursor(afterAt, afterId);
    if ((afterAt !== undefined || afterId !== undefined) && !cursor) {
      return res.status(400).json({ error: "Invalid Contacts page cursor" });
    }
    try {
      const workspaceId = inboxWorkspaceId(req);
      const page = await getCrmContactsActivityPage(db, workspaceId, cursor ?? undefined);
      res.json({
        contacts: await withActiveCampaignEnrollments(workspaceId, page.contacts),
        nextCursor: page.nextCursor,
      });
    } catch (error) {
      console.error("Error fetching Contacts activity:", error);
      res.status(500).json({ error: "Failed to fetch contacts" });
    }
  });

  // Search contacts — must be BEFORE /:id
  app.get("/api/contacts/search", requireInboxWorkspace, async (req, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const query = req.query.q as string;
      if (!query) {
        return res.status(400).json({ error: "Search query required" });
      }
      const contacts = await storage.searchContacts(inboxWorkspaceId(req), query);
      res.json(filterCrmListedContacts(contacts));
    } catch (error) {
      console.error("Error searching contacts:", error);
      res.status(500).json({ error: "Failed to search contacts" });
    }
  });

  // Notes summary — MUST be before /:id to avoid Express treating "notes-summary" as an id param
  app.get("/api/contacts/notes-summary", requireInboxWorkspace, async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const rows = await db
        .select({
          contactId: contactNotes.contactId,
          count: sql<number>`count(*)::int`,
        })
        .from(contactNotes)
        .where(eq(contactNotes.workspaceId, inboxWorkspaceId(req)))
        .groupBy(contactNotes.contactId);
      const summary: Record<string, number> = {};
      rows.forEach((r) => { if (r.contactId) summary[r.contactId] = r.count; });
      res.json(summary);
    } catch (error) {
      console.error("Error fetching notes summary:", error);
      // Empty map keeps Contacts usable if DB/schema drifts; client treats non-OK as {} anyway.
      res.status(200).json({});
    }
  });

  // Bulk hard-delete — MUST be before /:id so "bulk-delete" is not treated as an id
  app.post("/api/contacts/bulk-delete", async (req, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const result = await deleteContactsSafely(req.user.id, req.body?.contactIds);
      if (!result.ok) {
        if (result.code === "over_limit") {
          return res.status(400).json({
            error: `Cannot delete more than ${CONTACTS_BULK_DELETE_MAX} contacts at once`,
            max: CONTACTS_BULK_DELETE_MAX,
            count: result.count,
          });
        }
        if (result.code === "not_owned_or_missing") {
          return res.status(403).json({
            error: "One or more contacts were not found or not owned",
          });
        }
        return res.status(400).json({ error: "contactIds must be a non-empty array of contact ids" });
      }
      res.json({ deleted: result.deleted });
    } catch (error) {
      console.error("Error bulk-deleting contacts:", error);
      res.status(500).json({ error: "Failed to delete contacts" });
    }
  });

  // RGE buyer preference memory (Inventory Intelligence Phase 1)
  app.get("/api/contacts/:id/buyer-preferences", async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const contact = await storage.getContact(req.params.id);
      if (!contact) return res.status(404).json({ error: "Contact not found" });
      if (contact.userId !== req.user.id) return res.status(404).json({ error: "Not found" });

      const {
        loadBuyerPreferenceProfileForSearch,
        readBuyerPreferenceProfileRaw,
        shouldRunBuyerPreferencePipeline,
      } = await import("../buyerPreferenceService");
      const { buildBuyerPreferenceSearchChips } = await import("@shared/buyerPreferenceDisplay");

      const rawProfile = readBuyerPreferenceProfileRaw(contact);
      const profile = await loadBuyerPreferenceProfileForSearch(contact);
      const gate = await shouldRunBuyerPreferencePipeline(req.user.id, contact);
      const { readSellerPreferenceProfile } = await import("../sellerPreferenceService");
      const { sellerProfileHasData } = await import("@shared/sellerPreferenceSchema");
      const { isRgeInstalledForUser } = await import("../buyerPreferenceService");
      const seller = readSellerPreferenceProfile(contact);
      const sellerProfile = sellerProfileHasData(seller) && await isRgeInstalledForUser(req.user.id) ? seller : undefined;
      const chips = buildBuyerPreferenceSearchChips(profile);

      res.json({
        eligible: gate.ok,
        eligibilityVersion: 2,
        sellerProfile,
        reason: gate.reason,
        profile,
        rawProfile,
        chips,
        buyerMatchingTraceId: (await import("../buyerMatchingTraceRegistry")).resolveBuyerMatchingTraceId(
          req.params.id,
        ),
      });
    } catch (error) {
      console.error("Error fetching buyer preferences:", error);
      res.status(500).json({ error: "Failed to fetch buyer preferences" });
    }
  });

  app.patch("/api/contacts/:id/buyer-preferences", async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const contact = await storage.getContact(req.params.id);
      if (!contact) return res.status(404).json({ error: "Contact not found" });
      if (contact.userId !== req.user.id) return res.status(404).json({ error: "Not found" });

      const {
        buildExplicitPatchFromSimpleBody,
        applyManualBuyerPreferencePatch,
      } = await import("../buyerPreferenceService");

      // An authenticated manual preference edit is explicit agent confirmation.
      // Automatic extraction and matching still require contact intent.
      const { isRgeInstalledForUser, isRealEstateIndustry } = await import("../buyerPreferenceService");
      const knowledge = await storage.getAiBusinessKnowledge(req.user.id);
      const gate = { ok: await isRgeInstalledForUser(req.user.id) || isRealEstateIndustry(knowledge?.industry), reason: "workspace_not_capable" };
      if (!gate.ok) {
        return res.status(403).json({ error: "Buyer preferences not enabled for this workspace", reason: gate.reason });
      }

      const { buyerPreferenceExtractionPatchSchema } = await import("@shared/buyerPreferenceSchema");
      const { fairHousingConcern } = await import("@shared/rgeWhatsAppReplyPolicy");
      if (fairHousingConcern(JSON.stringify(req.body ?? {}))) {
        return res.status(400).json({ error: "Discriminatory preferences cannot be saved" });
      }
      const patch = buildExplicitPatchFromSimpleBody(req.body || {});
      const clearFields = req.body?.clearFields ?? [];
      if (!Array.isArray(clearFields) || !clearFields.every(key =>
        typeof key === "string" && Object.prototype.hasOwnProperty.call(buyerPreferenceExtractionPatchSchema.shape, key))) {
        return res.status(400).json({ error: "Invalid preference fields to clear" });
      }
      if (!Object.keys(patch).length && !clearFields.length && req.body?.confirmRealEstateEnrollment !== true) {
        return res.status(400).json({ error: "No valid preference fields in body" });
      }

      const profile = await applyManualBuyerPreferencePatch(req.user.id, contact.id, patch, clearFields);
      if (!profile) return res.status(404).json({ error: "Contact not found" });

      const refreshed = await storage.getContact(contact.id);
      const { readBuyerPreferenceProfileRaw, loadBuyerPreferenceProfileForSearch } = await import(
        "../buyerPreferenceService"
      );
      const { buildBuyerPreferenceSearchChips } = await import("@shared/buyerPreferenceDisplay");
      const owned = refreshed?.userId === req.user.id ? refreshed : contact;
      const rawProfile = owned === refreshed ? readBuyerPreferenceProfileRaw(owned) : profile;
      const normalized = await loadBuyerPreferenceProfileForSearch(owned, profile);
      res.json({
        profile: normalized,
        rawProfile,
        chips: buildBuyerPreferenceSearchChips(normalized),
        buyerMatchingTraceId: (await import("../buyerMatchingTraceRegistry")).resolveBuyerMatchingTraceId(
          contact.id,
        ),
      });
    } catch (error) {
      console.error("Error updating buyer preferences:", error);
      res.status(500).json({ error: "Failed to update buyer preferences" });
    }
  });

  app.post("/api/contacts/:id/buyer-preferences/extract", async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const contact = await storage.getContact(req.params.id);
      if (!contact) return res.status(404).json({ error: "Contact not found" });
      if (contact.userId !== req.user.id) return res.status(404).json({ error: "Not found" });

      const {
        shouldRunBuyerPreferencePipeline,
        runBuyerPreferenceExtraction,
        loadBuyerPreferenceProfileForSearch,
        readBuyerPreferenceProfileRaw,
      } = await import("../buyerPreferenceService");
      const { buildBuyerPreferenceSearchChips } = await import("@shared/buyerPreferenceDisplay");

      const gate = await shouldRunBuyerPreferencePipeline(req.user.id, contact);
      if (!gate.ok) {
        return res.status(403).json({ error: "Buyer preferences not enabled for this workspace", reason: gate.reason });
      }

      await runBuyerPreferenceExtraction(req.user.id, contact.id, {
        inboundText: typeof req.body?.inboundText === "string" ? req.body.inboundText : undefined,
        triggerSource: "api:buyer-preferences/extract",
      });
      const refreshed = await storage.getContact(contact.id);
      const owned = refreshed?.userId === req.user.id ? refreshed : contact;
      const rawProfile = readBuyerPreferenceProfileRaw(owned);
      const profile = await loadBuyerPreferenceProfileForSearch(owned);
      res.json({
        profile,
        rawProfile,
        chips: buildBuyerPreferenceSearchChips(profile),
        buyerMatchingTraceId: (await import("../buyerMatchingTraceRegistry")).resolveBuyerMatchingTraceId(
          contact.id,
        ),
      });
    } catch (error) {
      console.error("Error extracting buyer preferences:", error);
      res.status(500).json({ error: "Failed to extract buyer preferences" });
    }
  });

  // RGE inventory matching (Phase 2 — internal preview only, no outbound messaging)
  app.get("/api/contacts/:id/inventory-matches", requireInboxWorkspace, async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const { findMatchingListingsForContact } = await import("../inventory/inventoryMatchingService");
      const { resolveBuyerMatchingTraceId } = await import("../buyerMatchingTraceRegistry");
      const traceId = resolveBuyerMatchingTraceId(req.params.id);
      const offset = Math.max(0, parseInt(String(req.query.offset ?? "0"), 10) || 0);
      const limit = Math.max(1, Math.min(parseInt(String(req.query.limit ?? "10"), 10) || 10, 50));
      const shuffleRaw = req.query.shuffleSeed;
      const shuffleSeed =
        shuffleRaw != null && String(shuffleRaw).trim() !== ""
          ? parseInt(String(shuffleRaw), 10)
          : undefined;
      const includeDiagnostics = req.query.includeDiagnostics === "1";
      const workspace = inboxWorkspaceId(req);
      const result = await findMatchingListingsForContact(req.params.id, workspace, {
        agentInbox: { includeMls: workspace === req.user.id },
        traceId,
        offset,
        limit,
        shuffleSeed: Number.isFinite(shuffleSeed) ? shuffleSeed : undefined,
        includeDiagnostics,
      });
      if (result.httpStatus === 404) {
        return res.status(404).json({ error: "Contact not found" });
      }
      if (result.httpStatus === 403) {
        return res.status(403).json({ error: "Forbidden" });
      }
      const { httpStatus: _h, ...body } = result;
      res.json({ ...body, buyerMatchingTraceId: result.buyerMatchingTraceId ?? traceId });
    } catch (error) {
      console.error("Error fetching inventory matches:", error);
      res.status(500).json({ error: "Failed to fetch inventory matches" });
    }
  });

  app.get("/api/contacts/:id/inventory-matches/review", requireInboxWorkspace, async (req, res) => {
    // MLS matches in the existing Inbox path are owner-scoped.
    const workspace = inboxWorkspaceId(req);
    if (!req.user || workspace !== req.user.id) return res.sendStatus(403);
    try {
      const { getPropertyReview, previouslySharedPropertyIds, propertyReviewAlreadySent } = await import("../rgePropertyRecommendations");
      const review = await getPropertyReview(workspace, req.params.id);
      if (!review || await propertyReviewAlreadySent(workspace, req.params.id, review.id)) {
        return res.json({ review: null });
      }
      const shared = await previouslySharedPropertyIds(workspace, req.params.id);
      const listingIds = review.recommendations.map(value => value.listingId).filter(id => !shared.includes(id));
      res.json({ review: listingIds.length ? { id: review.id, listingIds } : null });
    } catch {
      res.sendStatus(500);
    }
  });

  app.post("/api/contacts/:id/inventory-matches/review", requireInboxWorkspace, async (req, res) => {
    const workspace = inboxWorkspaceId(req);
    if (!req.user || workspace !== req.user.id) return res.sendStatus(403);
    const selection = z.union([
      z.object({ reviewId: z.string().max(500), listingIds: z.array(z.string().uuid()).min(1).max(3) }).strict(),
      z.object({ listingIds: z.tuple([z.string().uuid()]), outreach: z.object({
        conversationId: z.string().uuid(), attemptId: z.string().uuid(), note: z.string().max(600), attachment: z.string().max(4000).optional(),
      }).strict() }).strict(),
    ]).safeParse(req.body);
    if (!selection.success) return res.sendStatus(400);
    const { listingIds } = selection.data;
    if (new Set(listingIds).size !== listingIds.length) return res.sendStatus(400);
    try {
      const { approvePropertyReview } = await import("../rgePropertyRecommendations");
      const result = await approvePropertyReview(workspace, req.user.id, req.params.id,
        "reviewId" in selection.data ? selection.data.reviewId : undefined, listingIds,
        "outreach" in selection.data ? { outreach: selection.data.outreach } : undefined);
      res.status(result.success ? 200 : 409).json(result);
    } catch (error) {
      if (error instanceof InboxCoordinationError) return res.status(409).json({ error: error.code });
      console.error("[property-review] send failed");
      res.sendStatus(500);
    }
  });

  app.get("/api/contacts/:id/inventory-matches/saved", async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const { getSavedListingMatchesForContact } = await import("../inventory/inventorySavedMatchService");
      const result = await getSavedListingMatchesForContact(req.params.id, req.user.id);
      if (!result.ok) return res.status(result.status).json({ error: result.error });
      res.json({ matches: result.matches, totalSaved: result.totalSaved, unavailable: result.unavailable });
    } catch (error) {
      console.error("Error fetching saved inventory matches:", error);
      res.status(500).json({ error: "Failed to load saved properties" });
    }
  });

  app.post("/api/contacts/:id/inventory-matches/saved", async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const { saveListingMatchForContact } = await import("../inventory/inventorySavedMatchService");
      const listingId = typeof req.body?.listingId === "string" ? req.body.listingId : "";
      const score = typeof req.body?.score === "number" ? req.body.score : Number(req.body?.score);
      const reasons = Array.isArray(req.body?.reasons)
        ? req.body.reasons.filter((r: unknown) => typeof r === "string")
        : [];
      if (!listingId) return res.status(400).json({ error: "listingId is required" });

      const result = await saveListingMatchForContact(req.params.id, req.user.id, {
        listingId,
        score: Number.isFinite(score) ? score : 0,
        reasons,
      });
      if (!result.ok) return res.status(result.status).json({ error: result.error });
      res.status(201).json({ saved: true, listingId });
    } catch (error) {
      console.error("Error saving inventory match:", error);
      res.status(500).json({ error: "Failed to save match" });
    }
  });

  app.delete("/api/contacts/:id/inventory-matches/saved/:listingId", async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const { unsaveListingMatchForContact } = await import("../inventory/inventorySavedMatchService");
      const result = await unsaveListingMatchForContact(
        req.params.id,
        req.user.id,
        req.params.listingId,
      );
      if (!result.ok) return res.status(result.status).json({ error: result.error });
      res.json({ removed: result.removed });
    } catch (error) {
      console.error("Error removing saved inventory match:", error);
      res.status(500).json({ error: "Failed to remove saved match" });
    }
  });

  app.post("/api/contacts/:id/inventory-matches/:listingId/draft", async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const { inventoryMatchDraftRequestSchema } = await import("@shared/inventory/inventoryDraftTypes");
      const { generateInventoryMatchDraft } = await import("../inventory/inventoryDraftService");

      const { getInventoryListing } = await import("../inventory/inventoryDb");
      const listing = await getInventoryListing(req.user.id, req.params.listingId);
      const contact = await storage.getContact(req.params.id);
      if (contact?.userId !== req.user.id) return res.sendStatus(404);
      const { findMatchingListingsForContact } = await import("../inventory/inventoryMatchingService");
      const { getPropertyReview, previouslySharedPropertyIds, propertyOutreachDraft, verifiedPropertyFirstName } = await import("../rgePropertyRecommendations");
      const { readBuyerPreferenceProfile } = await import("../buyerPreferenceService");
      const { housingLanguage } = await import("@shared/rgeWhatsAppReplyPolicy");
      const [current, conversation, review, shared] = await Promise.all([
        findMatchingListingsForContact(contact.id, req.user.id, {
          includeSheets: true, requireCurrentInventory: true, requireShareLinks: true, listingIds: [req.params.listingId], limit: 1,
        }),
        storage.getConversationByContactAndChannel(contact.id, "whatsapp"),
        getPropertyReview(req.user.id, contact.id),
        previouslySharedPropertyIds(req.user.id, contact.id),
      ]);
      if (shared.includes(req.params.listingId)) return res.json({ previouslyShared: true });
      const match = current.matches[0];
      if (match?.shareUrl && conversation?.userId === req.user.id && conversation.contactId === contact.id) {
        const history = await storage.getMessages(conversation.id, 30);
        const inbound = [...history].reverse().find(message => message.direction === "inbound");
        const inReview = review?.conversationId === conversation.id && review.recommendations.some(item => item.listingId === match.listingId);
        const profile = readBuyerPreferenceProfile(contact);
        const locale = (inReview ? review.locale : undefined) ?? housingLanguage(inbound?.content ?? "");
        const approvalDraft = propertyOutreachDraft([match], locale,
          profile.transactionIntent?.value === "rent", shared.length ? undefined : verifiedPropertyFirstName(contact, history, conversation.id), shared.length > 0);
        if (approvalDraft) return res.json({
          approvalDraft, viewUrl: match.shareUrl, matchBullets: match.reasons,
        });
      }
      if (!listing) return res.sendStatus(404);

      const parsed = inventoryMatchDraftRequestSchema.safeParse(req.body ?? {});
      const body = parsed.success ? parsed.data : {};

      const result = await generateInventoryMatchDraft(
        req.params.id,
        req.params.listingId,
        req.user.id,
        {
          reasons: body.reasons,
          opportunityType: body.opportunityType,
          priceReductionLabel: body.priceReductionLabel,
        },
      );

      if ("error" in result) {
        return res.status(result.httpStatus ?? 500).json({ error: result.error });
      }

      res.json(result);
    } catch (error) {
      console.error("Error generating inventory match draft:", error);
      res.status(500).json({ error: "Failed to generate draft" });
    }
  });

  app.get("/api/contacts/:id/inventory-opportunities", async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const { findInventoryOpportunitiesForContact } = await import("../inventory/inventoryOpportunityService");
      const result = await findInventoryOpportunitiesForContact(req.params.id, req.user.id);
      if (result.httpStatus === 404) {
        return res.status(404).json({ error: "Contact not found" });
      }
      if (result.httpStatus === 403) {
        return res.status(403).json({ error: "Forbidden" });
      }
      const { httpStatus: _h, ...body } = result;
      res.json(body);
    } catch (error) {
      console.error("Error fetching inventory opportunities:", error);
      res.status(500).json({ error: "Failed to fetch inventory opportunities" });
    }
  });

  app.patch("/api/contacts/:id/inventory-opportunities/:opportunityId", async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const { updateInventoryOpportunityStatus } = await import("../inventory/inventoryOpportunityService");
      const status = typeof req.body?.status === "string" ? req.body.status : "";
      if (!status) return res.status(400).json({ error: "status is required" });

      const result = await updateInventoryOpportunityStatus(
        req.params.id,
        req.user.id,
        req.params.opportunityId,
        status as "viewed" | "saved" | "dismissed",
      );
      if (!result.ok) return res.status(result.status).json({ error: result.error });
      res.json({ updated: true, status });
    } catch (error) {
      console.error("Error updating inventory opportunity:", error);
      res.status(500).json({ error: "Failed to update opportunity" });
    }
  });

  // Get single contact with all conversations
  app.get("/api/contacts/:id", requireInboxWorkspace, async (req, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const result = await storage.getContactWithConversations(req.params.id);
      if (!result) {
        return res.status(404).json({ error: "Contact not found" });
      }
      if (result.contact.userId !== inboxWorkspaceId(req)) {
        return res.status(404).json({ error: "Not found" });
      }
      res.json(result);
    } catch (error) {
      console.error("Error fetching contact:", error);
      res.status(500).json({ error: "Failed to fetch contact" });
    }
  });

  app.get("/api/contacts/:id/details", requireInboxWorkspace, createContactDetailsHandler({
    getContact: async (id, userId) => (await db.select().from(contacts).where(and(eq(contacts.id, id), eq(contacts.userId, userId))).limit(1))[0],
    getConversations: (id, userId) => db.select().from(conversations).where(and(eq(conversations.contactId, id), eq(conversations.userId, userId))).orderBy(desc(conversations.lastMessageAt)),
    getActivityEvents: (id, userId, limit) => db.select().from(activityEvents).where(and(eq(activityEvents.contactId, id), eq(activityEvents.userId, userId))).orderBy(desc(activityEvents.createdAt)).limit(limit),
    projectPropertyTimeline: async (...args) => (await import("../rgePropertyTimeline")).projectPropertyTimeline(...args),
    isPrivacyLocked: async (contact) => {
      const context = shopifyContactContext(contact);
      if (!context.linked) return false;
      const shop = normalizeShopifyShopDomain(context.store || (await storage.getUser(contact.userId))?.shopifyShop);
      // A missing store cannot be checked against the privacy ledger: fail closed.
      return !shop || await customerPrivacyLocked(shop, { id: context.customerId, email: contact.email, phone: contact.phone });
    },
  }));

  // Create new contact (reuse + promote an Inbox identity with the same email)
  app.post("/api/contacts", async (req, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const email = typeof req.body?.email === "string" ? req.body.email : "";
      if (email.trim()) {
        const existing = await findContactsByEmail(req.user.id, email);
        const saved = pickPreferredEmailContact(existing.filter(isCrmListedContact)) || existing.find(isCrmListedContact);
        if (saved) {
          let contact = saved;
          const patch: Record<string, unknown> = {};
          if (typeof req.body.name === "string" && req.body.name.trim()) patch.name = req.body.name.trim();
          if (typeof req.body.phone === "string") patch.phone = req.body.phone;
          if (Object.keys(patch).length > 0) {
            contact = (await storage.updateContact(contact.id, patch as any)) || contact;
          }
          scheduleHubSpotAutoSync(req.user.id, contact.id);
          return res.status(201).json(contact);
        }
        const inboxIdentity = existing.find((c) => !isCrmListedContact(c));
        if (inboxIdentity) {
          const requestedName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
          const requestedPhone = typeof req.body?.phone === "string" ? req.body.phone : "";
          const nextIdentity = collectValidatedIdentity({
            name: requestedName || inboxIdentity.name,
            email: email || inboxIdentity.email,
            phone: requestedPhone || inboxIdentity.phone,
          });
          if (!meetsWebchatPromotionThreshold(nextIdentity)) {
            return res.status(400).json({ error: "insufficient_identity", code: "insufficient_identity" });
          }
          let contact = await promoteInboxIdentityToCrm(inboxIdentity, "email");
          const patch: Record<string, unknown> = {};
          if (typeof req.body.name === "string" && req.body.name.trim()) patch.name = req.body.name.trim();
          if (typeof req.body.phone === "string") patch.phone = req.body.phone;
          if (Object.keys(patch).length > 0) {
            contact = (await storage.updateContact(contact.id, patch as any)) || contact;
          }
          scheduleHubSpotAutoSync(req.user.id, contact.id);
          return res.status(201).json(contact);
        }
      }
      const requestedSource = typeof req.body?.source === "string" ? req.body.source : "";
      const contact = await storage.createContact({
        ...req.body,
        userId: req.user.id,
        source: isEmailInboxIdentitySource(requestedSource) ? "manual" : requestedSource || "manual",
        sourceDetails: savedContactSourceDetails(req.body.sourceDetails),
      });
      scheduleHubSpotAutoSync(req.user.id, contact.id);
      res.status(201).json(contact);
    } catch (error) {
      console.error("Error creating contact:", error);
      res.status(500).json({ error: "Failed to create contact" });
    }
  });

  app.post("/api/contacts/:id/save-to-contacts", async (req, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const contact = await storage.getContact(req.params.id);
      if (!contact || contact.userId !== req.user.id) {
        return res.status(404).json({ error: "Not found" });
      }

      const requestedName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
      const requestedEmail = typeof req.body?.email === "string" ? req.body.email.trim() : "";
      const requestedPhone = typeof req.body?.phone === "string" ? req.body.phone : "";
      const nextEmail = requestedEmail ? normalizeEmailAddress(requestedEmail) : "";
      if (requestedEmail && !nextEmail) {
        return res.status(400).json({ error: "Enter a valid email address" });
      }
      const nextIdentity = collectValidatedIdentity({
        name: requestedName || contact.name,
        email: nextEmail || contact.email,
        phone: requestedPhone || contact.phone,
      });
      if (!isCrmListedContact(contact) && !meetsWebchatPromotionThreshold(nextIdentity)) {
        return res.status(400).json({ error: "insufficient_identity", code: "insufficient_identity" });
      }

      let saved = isCrmListedContact(contact)
        ? contact
        : await promoteInboxIdentityToCrm(contact, "email");

      const patch: Record<string, unknown> = {};
      if (requestedName) patch.name = requestedName;
      if (nextEmail && nextEmail !== normalizeEmailAddress(saved.email || "")) {
        const others = await findContactsByEmail(req.user.id, nextEmail);
        const conflict = others.find((row) => row.id !== saved.id && isCrmListedContact(row));
        if (conflict) {
          return res.status(409).json({ error: "A saved contact already uses that email" });
        }
        patch.email = nextEmail;
      }
      if (Object.keys(patch).length > 0) {
        saved = (await storage.updateContact(saved.id, patch as any)) || saved;
      }
      scheduleHubSpotAutoSync(req.user.id, saved.id);
      return res.json(saved);
    } catch (error) {
      console.error("Error saving contact to CRM:", error);
      return res.status(500).json({ error: "Failed to save contact" });
    }
  });

  // Update contact
  app.patch("/api/contacts/:id", requireInboxWorkspace, async (req, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const contact = await storage.getContact(req.params.id);
      if (!contact) {
        return res.status(404).json({ error: "Contact not found" });
      }
      if (contact.userId !== inboxWorkspaceId(req)) {
        return res.status(404).json({ error: "Not found" });
      }
      const identityVersion = req.get("X-Contact-Updated-At");
      const expectedUpdatedAt = identityVersion ? new Date(identityVersion) : undefined;
      if (expectedUpdatedAt && Number.isNaN(expectedUpdatedAt.getTime())) return res.status(400).json({ error: "Invalid contact version" });
      if (identityVersion && (shopifyContactContext(contact).linked || contact.updatedAt?.getTime() !== expectedUpdatedAt?.getTime())) {
        return res.status(409).json({ error: "Customer information changed. Refresh before editing; Shopify identity is synchronized from the store." });
      }
      // Coerce date strings → Date objects for timestamp columns
      const parsedPatch = contactPatchSchema.safeParse(req.body);
      if (!parsedPatch.success) return res.status(400).json({ error: "Invalid contact fields", fields: parsedPatch.error.flatten() });
      const { pipelineLayoutMove, pipelineRemove, ...contactFields } = parsedPatch.data;
      const body: Record<string, any> = { ...contactFields };
      if (pipelineRemove) {
        if (!req.is("application/json") || pipelineLayoutMove || Object.keys(body).length || identityVersion) {
          return res.status(400).json({ error: "Use a standalone JSON pipeline removal" });
        }
        const removed = await storage.updateContact(contact.id, {}, {
          expectedWorkspaceUserId: inboxWorkspaceId(req), expectedActorUserId: req.user.id,
          removeFromPipeline: true, skipAutomationHooks: true,
        });
        if (!removed) return res.status(403).json({ error: "Workspace permission changed" });
        notifyUser(inboxWorkspaceId(req), { type: "contact_updated", contactId: removed.id });
        return res.json(removed);
      }
      if (pipelineLayoutMove) {
        if (!req.is("application/json")) return res.status(400).json({ error: "JSON pipeline move required" });
        if (Object.keys(body).length || pipelineLayoutMove.workspaceId !== inboxWorkspaceId(req)) return res.status(409).json({ error: "Workspace or pipeline changed" });
        const [layout] = await db.select().from(workspacePipelineLayouts).where(eq(workspacePipelineLayouts.workspaceId, inboxWorkspaceId(req))).limit(1);
        const stages = layout ? pipelineLayoutSchema.parse(layout.stages) : defaultPipelineLayout();
        const column = (layout?.revision ?? 0) === pipelineLayoutMove.revision
          ? stages.find(stage => stage.id === pipelineLayoutMove.columnId)
          : undefined;
        if (!column) return res.status(409).json({ error: "Pipeline changed; refresh before moving" });
        if (pipelineLayoutMove.admit ? !canManuallyAdmitToPipeline(contact) : column.canonicalStage && !isSalesOpportunity(contact)) {
          return res.status(409).json({ error: "Contact is not eligible for this pipeline move" });
        }
        body.pipelineStage = column.canonicalStage ?? column.id;
        body.pipelineCustomStageId = column.canonicalStage ? column.id : null;
      } else if (Object.prototype.hasOwnProperty.call(body, "pipelineStage")) {
        if (isCustomPipelineStageId(body.pipelineStage)) return res.status(400).json({ error: "Use the configured pipeline column" });
        body.pipelineCustomStageId = null;
      }
      if (Object.prototype.hasOwnProperty.call(body, "assignedTo")) {
        const target = body.assignedTo;
        if (target !== null && (typeof target !== "string" || !await getInboxWorkspaceAccess(target, inboxWorkspaceId(req)))) {
          return res.status(400).json({ error: "Assignee must be an active workspace teammate" });
        }
        if (!isInboxAdmin(req) && ((target !== null && target !== req.user.id) ||
            (contact.assignedTo !== null && contact.assignedTo !== req.user.id))) {
          return res.status(403).json({ error: "Only workspace admins can reassign another teammate's work" });
        }
      }
      delete body.automationsPausedAt;
      delete body.automationsPausedByUserId;
      if (Object.prototype.hasOwnProperty.call(req.body, "automationsPaused")) {
        Object.assign(
          body,
          buildContactAutomationPausePatch(req.body.automationsPaused === true, req.user.id),
        );
      }
      if (body.followUpDate !== undefined) {
        body.followUpDate = body.followUpDate ? new Date(body.followUpDate) : null;
      }
      const sourceDetails = contact.sourceDetails as Record<string, unknown> | null;
      // Explicit authenticated stage selection, not automatic score/tag changes.
      const legacyStageAdmission = !pipelineLayoutMove && !identityVersion &&
        (isPassiveEmailIdentity(contact) || isManuallyRemovedFromPipeline(contact)) &&
        canManuallyAdmitToPipeline(contact) && typeof body.pipelineStage === "string" &&
        body.pipelineStage !== contact.pipelineStage && Object.keys(body).every(key => key === "pipelineStage" || key === "pipelineCustomStageId");
      const storedCustomPhone = (contact.customFields as { phone?: unknown } | null)?.phone;
      if (contact.source === "webchat" || sourceDetails?.agentPageForm === true) {
        if (("phone" in body && body.phone !== contact.phone) || ("customFields" in body && body.customFields?.phone !== storedCustomPhone)) {
          body.sourceDetails = { ...sourceDetails, agentPagePhoneManuallyEdited: true };
        }
        if ("name" in body && body.name !== contact.name) {
          body.sourceDetails = { ...(body.sourceDetails ?? sourceDetails), agentPageNameManuallyEdited: true };
        }
      }
      if (sourceDetails?.rgeNewLeadReviewRecommended && ("followUp" in body || "followUpDate" in body)) {
        body.sourceDetails = { ...(body.sourceDetails ?? sourceDetails), rgeNewLeadReviewRecommended: null };
      }

      if ("tag" in body) {
        body.sourceDetails = { ...(body.sourceDetails ?? sourceDetails), leadTagManuallyManaged: true };
      }

      const clearingFollowUp =
        ("followUpDate" in body && body.followUpDate === null && contact.followUpDate != null) ||
        ("followUp" in body &&
          (body.followUp === null || body.followUp === "") &&
          contact.followUp != null &&
          contact.followUp !== "");

      // Facebook: user-edited names are stamped so Meta profile enrichment never overwrites them.
      if (
        contact.facebookId &&
        typeof body.name === "string" &&
        body.name.trim() &&
        body.name.trim() !== (contact.name || "").trim()
      ) {
        const { mergeFacebookDisplayNameSource } = await import("@shared/facebookContactNaming");
        body.sourceDetails = mergeFacebookDisplayNameSource(
          body.sourceDetails ?? contact.sourceDetails,
          "manual",
        );
      }

      if (typeof body.name === "string" && body.name.trim() !== contact.name.trim()) {
        Object.assign(body, { customerNameMemory: {
          preferredName: validatedConversationalName(body.name), recordedAt: Date.now(),
        } });
      }
      const updated = await storage.updateContact(req.params.id, body, {
        expectedWorkspaceUserId: inboxWorkspaceId(req), expectedActorUserId: req.user.id,
        ...(pipelineLayoutMove ? { expectedPipelineLayoutRevision: pipelineLayoutMove.revision, admitToPipeline: pipelineLayoutMove.admit } : legacyStageAdmission ? { admitToPipeline: true } : {}),
        ...(identityVersion ? { expectedUpdatedAt, requireUnsyncedIdentity: true } : {}),
      });
      if (!updated && pipelineLayoutMove) return res.status(409).json({ error: "Pipeline or workspace changed; refresh before moving" });
      if (!updated && !identityVersion) return res.status(403).json({ error: "Workspace or assignment permission changed" });
      if (identityVersion && !updated) return res.status(409).json({ error: "Customer information changed. Refresh before editing." });
      if (updated && (contact.assignedTo !== updated.assignedTo ||
          contact.pipelineStage !== updated.pipelineStage ||
          contact.pipelineCustomStageId !== updated.pipelineCustomStageId ||
          pipelineLayoutMove?.admit)) {
        notifyUser(inboxWorkspaceId(req), { type: "contact_updated", contactId: updated.id });
      }
      if (clearingFollowUp) await clearActiveAppointmentsForContact(inboxWorkspaceId(req), req.params.id);

      if (
        updated &&
        Object.prototype.hasOwnProperty.call(req.body, "automationsPaused") &&
        Boolean(contact.automationsPaused) !== Boolean(updated.automationsPaused)
      ) {
        try {
          const { syncCampaignEnrollmentsForContactAutomationPause } = await import(
            "../campaignExecution"
          );
          await syncCampaignEnrollmentsForContactAutomationPause({
            userId: inboxWorkspaceId(req),
            contactId: contact.id,
            paused: updated.automationsPaused === true,
          });
        } catch (e) {
          console.warn(
            "[contacts.patch] campaign pause sync failed:",
            (e as Error)?.message || e,
          );
        }
      }

      // Phase 1 + Phase 5: Diff-checked outbound sync to GHL.
      // Phase 3: pipelineStage changes also sync to GHL opportunity.
      // Only fire for fields that actually changed value. This diff check is the
      // primary loop-prevention mechanism — the ghlRoutes.ts webhook path calls
      // storage.updateContact() directly and never reaches this code path, so
      // changes originating from GHL cannot bounce back.
      if (contact.ghlId) {
        const fieldsToSync: import('../ghlSync').GhlContactFields = {};
        if ('name' in req.body && req.body.name !== contact.name)
          fieldsToSync.name = req.body.name;
        if ('email' in req.body && req.body.email !== contact.email)
          fieldsToSync.email = req.body.email;
        if ('phone' in req.body && req.body.phone !== contact.phone)
          fieldsToSync.phone = req.body.phone;
        if ('tag' in req.body && req.body.tag !== contact.tag)
          fieldsToSync.tags = req.body.tag ? [req.body.tag as string] : [];

        if (Object.keys(fieldsToSync).length > 0) {
          import('../ghlSync').then(({ ghlSyncContactFields }) => {
            ghlSyncContactFields(inboxWorkspaceId(req), contact.ghlId!, fieldsToSync).catch(() => {});
          }).catch(() => {});
        }

        // Phase 3: Sync pipelineStage change → GHL opportunity (create or update)
        if (
          'pipelineStage' in body &&
          body.pipelineStage !== contact.pipelineStage
        ) {
          import('../ghlSync').then(({ ghlSyncPipelineStage }) => {
            ghlSyncPipelineStage(
              inboxWorkspaceId(req),
              contact.id,
              contact.ghlId!,
              body.pipelineStage as string,
            ).catch(() => {});
          }).catch(() => {});
        }
      }

      if (contactPatchAffectsHubSpot(body as Record<string, unknown>)) {
        scheduleHubSpotAutoSync(inboxWorkspaceId(req), req.params.id);
      }

      res.json(updated);
    } catch (error) {
      console.error("Error updating contact:", error);
      res.status(500).json({ error: "Failed to update contact" });
    }
  });

  /**
   * System score auto-tag (safe mode).
   * - Never overwrites non-system/manual/workflow tags.
   * - Only applies to New/empty or existing system score tags.
   * - Enforces a minimum confidence threshold.
   *
   * This endpoint is intentionally contact-scoped (Unified Inbox) and does not
   * touch pipelineStage. DB schema is unchanged.
   */
  app.post("/api/contacts/:id/system-score-tag", async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });

      const contact = await storage.getContact(req.params.id);
      if (!contact) return res.status(404).json({ error: "Contact not found" });
      if (contact.userId !== req.user.id) return res.status(404).json({ error: "Not found" });

      if (hasManualLeadTag(contact.sourceDetails) || (await storage.getAiSettings(contact.userId))?.autoTaggingEnabled === false) {
        return res.json({ applied: false, skipped: true, reason: "automatic_tagging_unavailable" });
      }

      const bucket = String(req.body?.bucket || "").toLowerCase();
      const score = typeof req.body?.score === "number" ? req.body.score : undefined;
      const confidence = typeof req.body?.confidence === "number" ? req.body.confidence : undefined;
      const reasons = Array.isArray(req.body?.reasons)
        ? req.body.reasons.filter((r: unknown) => typeof r === "string")
        : [];
      const tagDiagnostics = Array.isArray(req.body?.tagDiagnostics)
        ? req.body.tagDiagnostics.filter((r: unknown) => typeof r === "string")
        : [];

      const SYSTEM_TAGS = ["Hot Lead", "Warm Lead", "Unqualified"] as const;
      const isSystemTag = (t: string | null | undefined) => SYSTEM_TAGS.includes((t || "") as any);
      const isNeutralTag = (t: string | null | undefined) => {
        const v = (t || "").trim();
        return v === "" || v.toLowerCase() === "new";
      };

      const numericScore = score ?? 0;
      const bucketTyped = (["hot", "warm", "cold", "unqualified"].includes(bucket)
        ? bucket
        : "cold") as "hot" | "warm" | "cold" | "unqualified";

      const desiredTag = systemTagForQualification(bucketTyped, numericScore);

      const oldTag = (contact as any).tag as string;
      const scoreSource =
        typeof req.body?.scoreSource === "string" ? req.body.scoreSource : null;

      const policy = shouldApplySystemScoreTag({
        desiredTag,
        currentTag: oldTag,
        crmLeadScore:
          typeof contact.leadScore === "number" && Number.isFinite(contact.leadScore)
            ? contact.leadScore
            : null,
        scoreSource,
        confidence,
      });

      if (!policy.apply) {
        console.info("[system-score-tag] skipped", {
          contactId: contact.id,
          reason: policy.reason,
          oldTag,
          bucket,
          score,
          confidence,
          scoreSource,
          crmLeadScore: contact.leadScore ?? null,
          tagDiagnostics,
          reasons: reasons.slice(0, 4),
        });
        return res.json({
          applied: false,
          skipped: true,
          reason: policy.reason,
          oldTag,
          newTag: desiredTag,
          bucket,
          score,
          confidence,
          tagDiagnostics,
        });
      }

      if (desiredTag === "Hot Lead" && numericScore < MIN_HOT_TAG_SCORE) {
        console.info("[system-score-tag] skipped", {
          contactId: contact.id,
          reason: "score_below_hot_minimum",
          oldTag,
          score: numericScore,
          minHotScore: MIN_HOT_TAG_SCORE,
          tagDiagnostics,
        });
        return res.json({
          applied: false,
          skipped: true,
          reason: "score_below_hot_minimum",
          oldTag,
          newTag: null,
          bucket,
          score,
          confidence,
          tagDiagnostics,
        });
      }

      const eligibleCurrent = isNeutralTag(oldTag) || isSystemTag(oldTag);
      if (!eligibleCurrent) {
        return res.json({
          applied: false,
          skipped: true,
          reason: "current_tag_not_eligible",
          oldTag,
          newTag: null,
          bucket,
          score,
          confidence,
        });
      }

      if (desiredTag == null) {
        return res.json({
          applied: false,
          skipped: true,
          reason: "no_system_tag",
          oldTag,
          newTag: null,
          bucket,
          score,
          confidence,
        });
      }

      const updated = await storage.updateContact(contact.id, { tag: desiredTag });
      scheduleHubSpotAutoSync(req.user.id, contact.id);

      console.info("[system-score-tag] applied", {
        contactId: contact.id,
        oldTag,
        newTag: desiredTag,
        bucket,
        score,
        confidence,
        scoreSource,
        reasons: reasons.slice(0, 4),
        tagDiagnostics,
        reason: policy.reason,
      });

      res.json({
        applied: true,
        oldTag,
        newTag: desiredTag,
        bucket,
        score,
        confidence,
        tagDiagnostics,
        contact: updated,
      });
    } catch (error) {
      console.error("[system-score-tag] error", error);
      res.status(500).json({ error: "Failed to apply system score tag" });
    }
  });

  // Delete contact (permanent hard delete — same service as bulk-delete)
  app.delete("/api/contacts/:id", async (req, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const result = await deleteContactSafely(req.user.id, req.params.id);
      if (!result.ok) {
        if (result.code === "forbidden") {
          return res.status(404).json({ error: "Not found" });
        }
        return res.status(404).json({ error: "Contact not found" });
      }
      res.status(204).send();
    } catch (error) {
      console.error("Error deleting contact:", error);
      res.status(500).json({ error: "Failed to delete contact" });
    }
  });

  // Merge two contacts: POST /api/contacts/:id/merge { sourceId }
  // :id = target (kept), sourceId = duplicate (deleted after all data moved to target)
  app.post("/api/contacts/:id/merge", async (req, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const { sourceId } = req.body;
      if (!sourceId || typeof sourceId !== "string") {
        return res.status(400).json({ error: "sourceId is required" });
      }
      const targetId = req.params.id;
      if (targetId === sourceId) {
        return res.status(400).json({ error: "target and source must be different contacts" });
      }

      const [target, source] = await Promise.all([
        storage.getContact(targetId),
        storage.getContact(sourceId),
      ]);
      if (!target) return res.status(404).json({ error: "Target contact not found" });
      if (!source) return res.status(404).json({ error: "Source contact not found" });
      if (target.userId !== req.user.id || source.userId !== req.user.id) {
        return res.status(404).json({ error: "Not found" });
      }

      const merged = await storage.mergeContacts(targetId, sourceId);
      scheduleHubSpotAutoSync(req.user.id, merged.id);
      res.json(merged);
    } catch (error) {
      console.error("Error merging contacts:", error);
      res.status(500).json({ error: "Failed to merge contacts" });
    }
  });

  // Switch primary channel for a contact
  app.patch("/api/contacts/:id/channel", async (req, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const contact = await storage.getContact(req.params.id);
      if (!contact) {
        return res.status(404).json({ error: "Contact not found" });
      }
      if (contact.userId !== req.user.id) {
        return res.status(404).json({ error: "Not found" });
      }

      const { channel } = req.body;
      const validChannels = ['whatsapp', 'instagram', 'facebook', 'sms', 'webchat', 'telegram'];
      if (!channel || !validChannels.includes(channel)) {
        return res.status(400).json({ error: "Invalid channel" });
      }

      // Validate that the contact actually has an identifier for the requested channel
      // to avoid setting an override that can never be used (e.g. facebook with no facebookId).
      const channelIdField: Record<string, keyof typeof contact> = {
        whatsapp:  'whatsappId',
        instagram: 'instagramId',
        facebook:  'facebookId',
        sms:       'phone',
        telegram:  'telegramId',
      };
      const requiredField = channelIdField[channel];
      if (requiredField && !contact[requiredField]) {
        return res.status(400).json({
          error: `Contact has no ${channel} ID — cannot switch to ${channel} channel`,
        });
      }

      const updated = await storage.updateContact(req.params.id, {
        primaryChannelOverride: channel,
      });

      const { channelService } = await import("../channelService");
      await channelService.logActivity(
        req.user.id,
        req.params.id,
        undefined,
        'channel_switch',
        {
          from: contact.primaryChannel,
          to: channel,
          reason: 'manual_switch',
        },
        'user',
        req.user.id
      );

      res.json(updated);
    } catch (error) {
      console.error("Error switching channel:", error);
      res.status(500).json({ error: "Failed to switch channel" });
    }
  });

  // Send message to contact (auto channel selection, or forceChannel from body when set)
  app.post("/api/contacts/:id/send", requireInboxWorkspace, async (req, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const {
        content,
        contentType,
        mediaUrl,
        mediaType,
        mediaFilename,
        channel,
        source,
        idempotencyKey,
        emailRich,
        subject,
        htmlBody,
        textBody,
        to,
        cc,
        bcc,
        replyMode,
        providerThreadId,
        mailboxId,
      } = req.body;
      const hasEmailBody =
        !!(emailRich && (emailRich.htmlBody || emailRich.textBody)) ||
        !!(htmlBody || textBody || subject);
      if (!content?.trim() && !mediaUrl && !hasEmailBody) {
        return res.status(400).json({ error: "Message must have content or a media attachment" });
      }
      const requested =
        channel !== undefined && channel !== null && String(channel).trim() !== ""
          ? String(channel).trim()
          : undefined;
      if (requested && !(CHANNELS as readonly string[]).includes(requested)) {
        return res.status(400).json({ error: "Invalid channel" });
      }
      if (process.env.NODE_ENV !== "production") {
        const contactRow = await storage.getContact(req.params.id);
        const channelSettingsRows = await storage.getChannelSettings(inboxWorkspaceId(req));
        const payloadPreview = typeof content === "string" ? content.slice(0, 200) : "";
        console.log("[api/contacts/send] start", {
          contactId: req.params.id,
          source: typeof source === "string" ? source : null,
          requestedChannel: requested ?? null,
          contentType: contentType || null,
          payloadPreview,
          hasMediaUrl: !!mediaUrl,
          contactFound: !!contactRow,
          contactPrimaryChannel: contactRow?.primaryChannel ?? null,
          contactLastIncomingChannel: contactRow?.lastIncomingChannel ?? null,
          channelSettings: channelSettingsRows.map((s) => ({
            channel: s.channel,
            isConnected: s.isConnected,
            pageId: (s.config as { pageId?: string } | null)?.pageId ?? null,
            phoneNumberId: (s.config as { phoneNumberId?: string } | null)?.phoneNumberId ?? null,
          })),
        });
      }
      const guardedSources = new Set(["ai_auto", "workflow", "delayed_job", "template", "broadcast", "follow_up", "booking_flow", "chatbot", "campaign"]);
      const sourceString = typeof source === "string" ? source.trim() : "";
      const guardedSource = guardedSources.has(sourceString) ? (sourceString as AutomationSendGuardSource) : null;
      const resolvedEmailRich = resolveEmailRichFromSendBody({
        requestedChannel: requested,
        emailRich,
        hasEmailBody,
        subject,
        htmlBody,
        textBody,
        content,
        to,
        cc,
        bcc,
        replyMode,
        providerThreadId,
        mailboxId,
      });
      if (emailRich?.prospectOutreach === true) {
        console.info(
          JSON.stringify({
            tag: "[ProspectOutreachLifecycle]",
            event: "send_attempted",
            contactId: req.params.id,
            prospectOutreachPreserved: resolvedEmailRich?.prospectOutreach === true,
            replyMode: resolvedEmailRich?.replyMode ?? null,
          }),
        );
      }

      const send = async () =>
        channelService.sendMessage({
          userId: inboxWorkspaceId(req),
          contactId: req.params.id,
          content: content || '',
          contentType: contentType || mediaType || (mediaUrl ? 'image' : 'text'),
          mediaUrl,
          mediaType,
          mediaFilename,
          forceChannel: requested,
          suppressFallback: !!requested,
          enforceWhatsAppCustomerServiceWindow: true,
          emailRich: resolvedEmailRich,
          sentByUserId: req.user!.id,
          generatedBy: sourceString === "ai_auto" ? "ai_brain" : "human",
        });
      const context=humanSendInput(req.body);
      const contact=await storage.getContact(req.params.id);
      if(!contact||contact.userId!==inboxWorkspaceId(req))return res.status(404).json({error:"Not found"});
      const coordinatedChannel=requested||contact.primaryChannel;
      const requestedConversation=typeof req.body.conversationId==="string"?await storage.getConversation(req.body.conversationId):null;
      if(req.body.conversationId&&(!requestedConversation||requestedConversation.userId!==inboxWorkspaceId(req)||requestedConversation.contactId!==contact.id||requestedConversation.channel!==coordinatedChannel))return res.status(404).json({error:"Not found"});
      const conversation=requestedConversation || (coordinatedChannel!=="email"?await storage.getConversationByContactAndChannel(contact.id,coordinatedChannel as any):null);
      if (conversation?.channelAccountId === AGENT_PAGE_FORM_ACCOUNT) {
        return res.status(400).json({ success: false, code: "webchat_session_inactive", error: "This inquiry was submitted through a form and has no live chat session." });
      }
      if(coordinatedChannel==="email"&&conversation){
        if(resolvedEmailRich?.providerThreadId&&resolvedEmailRich.providerThreadId!==conversation.externalThreadId)return res.status(404).json({error:"Not found"});
        if(resolvedEmailRich?.mailboxId&&resolvedEmailRich.mailboxId!==conversation.channelAccountId)return res.status(404).json({error:"Not found"});
      }
      if(coordinatedChannel==="email"&&(resolvedEmailRich?.replyMode==="reply"||resolvedEmailRich?.providerThreadId)&&!conversation)return res.status(428).json({success:false,code:"reply_context_required"});
      if(sourceString==="ai_auto"&&context.aiEpoch===undefined)return res.status(428).json({success:false,code:"reply_context_required"});
      const result = await coordinatedSend({...context,workspaceId:inboxWorkspaceId(req),actorId:req.user.id,contactId:contact.id,channel:coordinatedChannel,conversationId:conversation?.id,ai:sourceString==="ai_auto",payload:{content:content||"",contentType:contentType||mediaType||(mediaUrl?"image":"text"),mediaUrl,mediaType,mediaFilename,channel:coordinatedChannel,emailRich:resolvedEmailRich}},async()=>{
        const guarded = guardedSource ?await withAutomationSendGuard({userId:inboxWorkspaceId(req),contactId:contact.id,channel:requested,source:guardedSource,idempotencyKey:typeof idempotencyKey==="string"?idempotencyKey:`${guardedSource}:${context.attemptId}`},send):null;
        if(guarded&&!guarded.ok)throw new InboxCoordinationError("automation_send_blocked",403,{reason:guarded.reason});
        return guarded?guarded.result:send();
      });
      if (result.success) {
        res.json(result);
      } else {
        res.status(400).json(result);
      }
    } catch (error) {
      if(error instanceof InboxCoordinationError)return res.status(error.status).json({success:false,code:error.code,...error.details});
      console.error("[api/contacts/send] Error sending message:", {
        contactId: req.params.id,
        userId: req.user?.id,
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
      res.status(500).json({
        error: error instanceof Error ? error.message : "Failed to send message",
      });
    }
  });

  // Get Team Notes for a contact or chat
  app.get("/api/contacts/:id/notes", requireInboxWorkspace, async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const entity = await resolveEntityForNotes(req.params.id);
      if (!entity) return res.status(404).json({ error: "Not found" });
      if (entity.userId !== inboxWorkspaceId(req)) return res.status(404).json({ error: "Not found" });
      const notes = await storage.getContactNotes(entity.userId, req.params.id);
      res.json(notes);
    } catch (error) {
      console.error("Error fetching contact notes:", error);
      res.status(500).json({ error: "Failed to fetch contact notes" });
    }
  });

  // Add a Team Note to a contact or chat
  app.post("/api/contacts/:id/notes", requireInboxWorkspace, async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const entity = await resolveEntityForNotes(req.params.id);
      if (!entity) return res.status(404).json({ error: "Not found" });
      if (entity.userId !== inboxWorkspaceId(req)) return res.status(404).json({ error: "Not found" });
      const { content } = req.body;
      if (!content?.trim()) return res.status(400).json({ error: "Content is required" });
      const note = await storage.addContactNote({
        workspaceId: entity.userId,
        contactId: req.params.id,
        content: content.trim(),
        createdByUserId: req.user.id,
        createdByName: req.user.name || req.user.email || "Team member",
      });
      notifyUser(inboxWorkspaceId(req),{type:"note_changed",contactId:req.params.id});
      res.json(note);
    } catch (error) {
      console.error("Error adding contact note:", error);
      res.status(500).json({ error: "Failed to add note" });
    }
  });

  // Update (edit) a Team Note
  app.patch("/api/contacts/:id/notes/:noteId", requireInboxWorkspace, async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const entity = await resolveEntityForNotes(req.params.id);
      if (!entity || entity.userId !== inboxWorkspaceId(req)) return res.status(404).json({ error: "Not found" });
      const { noteId } = req.params;
      const { content } = req.body;
      if (!content?.trim()) return res.status(400).json({ error: "Content is required" });

      const note = await storage.getContactNoteById(noteId);
      if (!note || note.workspaceId !== inboxWorkspaceId(req) || note.contactId !== req.params.id) return res.status(404).json({ error: "Note not found" });

      const isCreator = note.createdByUserId === req.user.id;
      const isWorkspaceOwner = isInboxAdmin(req);
      if (!isCreator && !isWorkspaceOwner) {
        return res.status(403).json({ error: "You don't have permission to edit this note" });
      }

      const updated = await storage.updateContactNote(noteId, content.trim());
      notifyUser(inboxWorkspaceId(req),{type:"note_changed",contactId:req.params.id});
      res.json(updated);
    } catch (error) {
      console.error("Error updating contact note:", error);
      res.status(500).json({ error: "Failed to update note" });
    }
  });

  // Delete a Team Note
  app.delete("/api/contacts/:id/notes/:noteId", requireInboxWorkspace, async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const entity = await resolveEntityForNotes(req.params.id);
      if (!entity || entity.userId !== inboxWorkspaceId(req)) return res.status(404).json({ error: "Not found" });
      const { noteId } = req.params;

      const note = await storage.getContactNoteById(noteId);
      if (!note || note.workspaceId !== inboxWorkspaceId(req) || note.contactId !== req.params.id) return res.status(404).json({ error: "Note not found" });

      // Workspace owner check: workspaceId === inboxWorkspaceId(req)
      const isCreator      = note.createdByUserId === req.user.id;
      const isWorkspaceOwner = isInboxAdmin(req);
      if (!isCreator && !isWorkspaceOwner) {
        return res.status(403).json({ error: "You don't have permission to delete this note" });
      }

      await storage.deleteContactNote(noteId);
      notifyUser(inboxWorkspaceId(req),{type:"note_changed",contactId:req.params.id});
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting contact note:", error);
      res.status(500).json({ error: "Failed to delete note" });
    }
  });


  // AI Snapshot — 2-sentence deal summary from conversation history + notes
  app.get("/api/contacts/:id/snapshot", async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const contact = await storage.getContact(req.params.id);
      if (!contact) return res.status(404).json({ error: "Contact not found" });
      if (contact.userId !== req.user.id) return res.status(404).json({ error: "Not found" });

      const { conversations: convs } = await storage.getContactWithConversations(req.params.id) || { conversations: [] };
      const notes = await storage.getContactNotes(req.user.id, req.params.id);

      let messageText = "";
      if (convs.length > 0) {
        const msgs = await storage.getMessages(convs[0].id, 40);
        messageText = msgs
          .map((m) => `${m.direction === "inbound" ? "Contact" : "Agent"}: ${m.content || ""}`)
          .filter((l) => l.length > 10)
          .join("\n");
      }

      const noteText = notes.map((n) => n.content).join("\n");
      const hasContent = messageText.length > 0 || noteText.length > 0;

      if (!hasContent) {
        return res.json({ snapshot: null });
      }

      const prompt = [
        `Contact name: ${contact.name}`,
        contact.tag ? `Tag: ${contact.tag}` : "",
        contact.pipelineStage ? `Pipeline stage: ${contact.pipelineStage}` : "",
        noteText ? `Team notes:\n${noteText}` : "",
        messageText ? `Recent conversation:\n${messageText}` : "",
      ].filter(Boolean).join("\n\n");

      const completion = await openai.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          {
            role: "system",
            content:
              "You are a CRM assistant. Given a contact's conversation history and notes, write a 1–2 sentence deal snapshot that helps a salesperson instantly remember who this person is, what they want, and where things stand. Be direct and specific. No fluff.",
          },
          { role: "user", content: prompt },
        ],
        max_tokens: 120,
        temperature: 0.4,
      });

      const snapshot = completion.choices[0]?.message?.content?.trim() || null;
      res.json({ snapshot });
    } catch (error) {
      console.error("Error generating snapshot:", error);
      res.status(500).json({ error: "Failed to generate snapshot" });
    }
  });

  // ── Appointments ───────────────────────────────────────────────────────────
  app.get("/api/appointments", async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const appts = await storage.getAppointmentsByUser(req.user.id);
      res.json(appts.filter(isActiveFutureAppointment));
    } catch (err) {
      console.error("Error fetching appointments:", err);
      res.status(500).json({ error: "Failed to fetch appointments" });
    }
  });

  app.get("/api/contacts/:id/appointments", requireInboxWorkspace, async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const appts = await storage.getAppointmentsByContact(inboxWorkspaceId(req), req.params.id);
      res.json(appts.filter(isActiveFutureAppointment));
    } catch (err) {
      console.error("Error fetching contact appointments:", err);
      res.status(500).json({ error: "Failed to fetch appointments" });
    }
  });

  app.post("/api/contacts/:id/clear-booked-meetings", async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const contact = await storage.getContact(req.params.id);
      if (!contact) return res.status(404).json({ error: "Contact not found" });
      if (contact.userId !== req.user.id) return res.status(404).json({ error: "Not found" });

      const result = await clearBookedMeetingsForContact(req.user.id, req.params.id);
      const updated = await storage.getContact(req.params.id);
      res.json({ ...result, contact: updated });
    } catch (err) {
      console.error("Error clearing booked meetings:", err);
      res.status(500).json({ error: "Failed to clear booked meetings" });
    }
  });

  app.post("/api/appointments", async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const { contactId, contactName, appointmentType, appointmentDate, title, conversationId, source } = req.body;
      if (!contactId || !appointmentDate) {
        return res.status(400).json({ error: "contactId and appointmentDate are required" });
      }
      const appt = await storage.createAppointment({
        userId: req.user.id,
        contactId,
        contactName: contactName || "",
        appointmentType: appointmentType || "Appointment",
        appointmentDate: new Date(appointmentDate),
        title: title || "",
        status: "scheduled",
        ...(typeof conversationId === "string" && conversationId ? { conversationId } : {}),
        ...(source === "calendly" || source === "manual" ? { source } : {}),
      });
      res.json(appt);
    } catch (err) {
      console.error("Error creating appointment:", err);
      res.status(500).json({ error: "Failed to create appointment" });
    }
  });

  app.delete("/api/appointments/:id", async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      const result = await deleteAppointmentWithContactCleanup(req.user.id, req.params.id);
      if (!result.success) return res.status(404).json({ error: "Appointment not found" });
      const updated = result.contactId ? await storage.getContact(result.contactId) : null;
      res.json({
        success: true,
        contactId: result.contactId ?? null,
        tombstoned: result.tombstoned,
        followUpCleared: result.followUpCleared,
        pipelineReverted: result.pipelineReverted,
        contact: updated,
      });
    } catch (err) {
      console.error("Error deleting appointment:", err);
      res.status(500).json({ error: "Failed to delete appointment" });
    }
  });

  // Get activity timeline for a contact
  app.get("/api/contacts/:id/timeline", requireInboxWorkspace, async (req, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const contact = await storage.getContact(req.params.id);
      if (!contact) {
        return res.status(404).json({ error: "Contact not found" });
      }
      if (contact.userId !== inboxWorkspaceId(req)) {
        return res.status(404).json({ error: "Not found" });
      }
      const limit = parseInt(req.query.limit as string) || 100;
      const events = await storage.getActivityEvents(req.params.id, limit);
      res.json(events);
    } catch (error) {
      console.error("Error fetching timeline:", error);
      res.status(500).json({ error: "Failed to fetch timeline" });
    }
  });

  app.post("/api/contacts/:id/handoff-resolve", async (req, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      const contact = await storage.getContact(req.params.id);
      if (!contact) {
        return res.status(404).json({ error: "Contact not found" });
      }
      if (contact.userId !== req.user.id) {
        return res.status(404).json({ error: "Not found" });
      }
      const conversationId = req.body?.conversationId as string | undefined;
      const reason = (req.body?.reason as string) || "user_unsnooze";
      if (!conversationId || typeof conversationId !== "string") {
        return res.status(400).json({ error: "conversationId is required" });
      }
      const conv = await storage.getConversation(conversationId);
      if (!conv || conv.contactId !== contact.id) {
        return res.status(400).json({ error: "Invalid conversation for this contact" });
      }
      await channelService.resolveHandoffIfActive(req.user.id, contact.id, conversationId, reason);
      res.json({ success: true });
    } catch (error) {
      console.error("Error resolving handoff:", error);
      res.status(500).json({ error: "Failed to resolve handoff" });
    }
  });
}
