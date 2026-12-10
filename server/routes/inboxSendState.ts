import { sql } from "drizzle-orm";
import { db } from "../../drizzle/db";
import type { Express } from "express";
import { isEmailVerified } from "../authSecurity";
import { CHANNELS } from "@shared/schema";
import { storage } from "../storage";
import {
  requireInboxWorkspace,
  inboxWorkspaceId,
} from "../inboxWorkspaceAccess";
import { inboxContentReadLimiter } from "../inboxContentRateLimit";
import { replyState } from "../inboxSendCoordination";
const qaOwner = "2f863f66-7e8f-4bff-80f9-87905ddd97ac";

function canReadQaDiagnostics(req: import("express").Request) {
  return req.user?.id === qaOwner && inboxWorkspaceId(req) === qaOwner &&
    !req.user.deletionRequestedAt && isEmailVerified(req.user);
}

const qaReasons = new Set([
  "customer_name_captured", "customer_name_acknowledged", "delivery_unknown", "turn_superseded", "send_in_progress", "already_replied", "paused", "entitlement",
  "provider_unavailable", "provider_hold", "provider_auth_rejected", "workflow_owns_reply", "chatbot_owns_reply",
  "human_takeover", "human_typing", "human_review", "opt_out", "whatsapp_window_closed", "unverified_intent",
  "conversation_unavailable", "generation_unavailable", "rate_limit", "usage_limit", "confidence_or_grounding",
  "provider_credits_exhausted", "provider_rate_limited", "provider_configuration_error",
  "model_malformed_output", "model_schema_mismatch", "action_invalid_output", "action_not_available", "action_low_confidence", "action_review_requested",
  "reply_context_changed", "draft_fair_housing", "business_hours_policy", "canned_reply_configured",
  "draft_ungrounded", "draft_repeats_context", "draft_out_of_scope", "draft_verification_unavailable",
  "reply_conflict", "automations_paused", "duplicate", "do_not_contact", "fair_housing_redirect_sent", "realtor_handoff_sent", "realtor_handoff_awaiting_time",
]);

function isDedicatedQa() {
  const url = URL.canParse(process.env.DATABASE_URL || "") ? new URL(process.env.DATABASE_URL!) : null;
  return process.env.RAILWAY_PROJECT_ID === "628f296c-d744-4868-96b4-c5f7bbd06253" &&
    process.env.RAILWAY_ENVIRONMENT_ID === "a1b6e020-ede9-4c83-9652-e5ab6f185217" &&
    process.env.RAILWAY_ENVIRONMENT_NAME === "qa" &&
    process.env.RAILWAY_SERVICE_ID === "354b8058-f60a-49e6-935d-7d834bbe5598" &&
    url?.host === "postgres.railway.internal:5432" && url.pathname === "/rge_qa" && url.username === "rge_qa";
}

export function registerInboxSendStateRoutes(app: Express) {
  if (isDedicatedQa()) {
    app.get("/api/qa/rge-inventory-diagnostic", inboxContentReadLimiter, requireInboxWorkspace, async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      if (!canReadQaDiagnostics(req)) return res.sendStatus(404);
      try {
        const inventory = await db.execute(sql`
          SELECT l.provider, count(*)::int AS stored,
            count(*) FILTER (WHERE l.status = 'active')::int AS active,
            count(*) FILTER (WHERE l.status = 'coming_soon')::int AS coming_soon,
            max(l.synced_at) AS newest_stored_sync
          FROM inventory_listings l WHERE l.user_id = ${qaOwner} GROUP BY l.provider ORDER BY l.provider
        `);
        const sources = await db.execute(sql`
          SELECT provider, connection_status, last_sync_at, last_sync_status,
            last_sync_stats->>'lastSuccessfulSyncAt' AS last_successful_sync
          FROM inventory_sources WHERE user_id = ${qaOwner} ORDER BY provider
        `);
        const { getAgentShareExclusionCountsForUser } = await import("../inventory/inventoryDb");
        const { loadSheetsListingsForAgentMatching } = await import("../inventory/googleSheetsSync");
        const { projectSheetsPublicListing } = await import("../inventory/googleSheetsPublicShare");
        const [mls, sheets] = await Promise.all([
          getAgentShareExclusionCountsForUser(qaOwner), loadSheetsListingsForAgentMatching(qaOwner),
        ]);
        return res.json({ inventory: inventory.rows, sources: sources.rows, mls,
          sheets: { currentMatchesPool: sheets.length, authorizedFlyers: sheets.filter(projectSheetsPublicListing).length } });
      } catch {
        return res.status(500).json({ error: "QA inventory diagnostic unavailable" });
      }
    });

    // Temporary read-only incident diagnostic. Uses the same owner and QA fences.
    app.get("/api/qa/rge-eligibility-diagnostic/:messageId", inboxContentReadLimiter, requireInboxWorkspace, async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      if (!canReadQaDiagnostics(req)) return res.sendStatus(404);
      const messageId = req.params.messageId;
      if (!["2d17b4b8-65b3-41e5-8fce-b20aa6b97075", "39bbbd89-ba4a-4ac3-a022-894b1c6af814"].includes(messageId)) {
        return res.sendStatus(404);
      }
      try {
        const { readRgeQaEligibility } = await import("./rgeQaEligibilityDiagnostic");
        const report = await readRgeQaEligibility(qaOwner, messageId);
        return report ? res.json(report) : res.sendStatus(404);
      } catch {
        return res.status(500).json({ error: "QA eligibility diagnostic unavailable" });
      }
    });

    app.get("/api/qa/rge-inbound-diagnostic", inboxContentReadLimiter, requireInboxWorkspace, async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      if (!canReadQaDiagnostics(req)) {
        return res.status(404).json({ error: "Not found" });
      }
      try {
        const result = await db.execute<{
          last_error: string | null;
          job_status: string | null;
          outbound_status: string | null;
        }>(sql`
          WITH inbound AS (
            SELECT m.id, m.created_at, m.user_id, m.contact_id, m.conversation_id
            FROM messages m JOIN conversations c ON c.id = m.conversation_id
              AND c.user_id = m.user_id AND c.contact_id = m.contact_id AND c.channel = 'whatsapp'
            WHERE m.user_id = ${qaOwner} AND m.direction = 'inbound'
            ORDER BY m.created_at DESC NULLS LAST, m.id DESC LIMIT 10
          )
          SELECT m.id AS inbound_id, m.created_at AS inbound_at, m.conversation_id,
                 j.id AS job_id, j.status AS job_status, j.run_at, j.locked_at, j.fail_count, j.last_error,
                 j.payload->>'owner' AS reply_owner, j.payload->>'awaitingArbitration' AS awaiting_arbitration,
                 current_attempt.state AS current_attempt_state,
                 current_attempt.result->'qaReviewedResolution'->>'mode' AS qa_reviewed_resolution,
                 outbound.id AS outbound_id, outbound.status AS outbound_status,
                 COALESCE(outbound.validation_failures, held.validation_failures) AS model_validation,
                 COALESCE(outbound.validation_outcome, held.validation_outcome) AS model_validation_outcome,
                 property.id AS property_message_id, property.status AS property_status,
                 property.delivery_mode, property.listing_count, property.delivered_at,
                 follow.status AS property_follow_up_status, follow.run_at AS property_follow_up_at,
                 review.event_data->>'status' AS property_review_status,
                 CASE WHEN outbound.recovery ~ '^reply_fallback_[a-z_]{1,35}$'
                      THEN outbound.recovery END AS draft_recovery,
                 CASE WHEN outbound.error_code ~ '^[0-9]{1,9}(:[0-9]{1,9})?$'
                      THEN outbound.error_code END AS provider_error_code,
                 EXISTS (
                   SELECT 1 FROM inbox_send_attempts older
                   WHERE older.workspace_id = m.user_id AND older.scope = 'contact:' || m.contact_id || ':whatsapp'
                     AND older.created_at < m.created_at AT TIME ZONE 'UTC' AND older.state = 'unknown'
                 ) AS earlier_unknown_now,
                 COALESCE((
                   SELECT jsonb_agg(to_jsonb(a) ORDER BY a.sequence DESC) FROM (
                     SELECT id, state, created_at, updated_at, sequence
                     FROM inbox_send_attempts
                     WHERE workspace_id = m.user_id AND scope = 'contact:' || m.contact_id || ':whatsapp'
                       AND created_at < m.created_at AT TIME ZONE 'UTC'
                     ORDER BY sequence DESC LIMIT 12
                   ) a
                 ), '[]'::jsonb) AS attempts
          FROM inbound m LEFT JOIN automation_timer_jobs j ON j.user_id = m.user_id
            AND j.dedup_key = 'rge_whatsapp_ai_reply:' || m.user_id || ':' || m.id
          LEFT JOIN inbox_send_attempts current_attempt ON current_attempt.workspace_id = m.user_id
            AND current_attempt.id = 'rge_whatsapp_ai_reply:' || m.user_id || ':' || m.id
          LEFT JOIN LATERAL (
            SELECT o.id, o.status, o.error_code, o.generation_meta->>'recovery' AS recovery,
              o.generation_meta->'validationFailures' AS validation_failures,
              o.generation_meta->>'validationOutcome' AS validation_outcome
            FROM messages o
            WHERE o.user_id = m.user_id AND o.conversation_id = m.conversation_id AND o.contact_id = m.contact_id
              AND o.direction = 'outbound' AND o.generated_by = 'ai_brain'
              AND o.generation_meta->>'source' = 'rge_whatsapp_ai_reply'
              AND o.generation_meta->>'inboundMessageId' = m.id
            ORDER BY o.created_at DESC NULLS LAST, o.id DESC LIMIT 1
          ) outbound ON true
          LEFT JOIN LATERAL (
            SELECT a.event_data->'validationFailures' AS validation_failures, 'held' AS validation_outcome
            FROM activity_events a WHERE a.user_id = m.user_id AND a.contact_id = m.contact_id
              AND a.conversation_id = m.conversation_id AND a.event_data->>'kind' = 'whatsapp_ai_held'
              AND a.event_data->>'inboundMessageId' = m.id
              AND jsonb_typeof(a.event_data->'validationFailures') = 'array'
              AND a.event_data->'validationFailures' <> '[]'::jsonb
            ORDER BY a.created_at DESC LIMIT 1
          ) held ON true
          LEFT JOIN activity_events review ON review.user_id = m.user_id AND review.contact_id = m.contact_id
            AND review.conversation_id = m.conversation_id
            AND review.id = 'rge_whatsapp_ai_reply:' || m.user_id || ':' || m.id || ':property-review'
          LEFT JOIN LATERAL (
            SELECT o.id, o.status, o.delivered_at, o.generation_meta->>'propertyDeliveryMode' AS delivery_mode,
              CASE WHEN jsonb_typeof(o.generation_meta->'listingIds') = 'array'
                THEN jsonb_array_length(o.generation_meta->'listingIds') END AS listing_count
            FROM messages o WHERE o.user_id = m.user_id AND o.contact_id = m.contact_id
              AND o.conversation_id = m.conversation_id AND o.direction = 'outbound'
              AND ((o.generation_meta->>'propertyDeliveryMode' = 'auto' AND o.generation_meta->>'inboundMessageId' = m.id)
                OR (o.generation_meta->>'propertyDeliveryMode' = 'approved' AND o.generation_meta->>'propertyReviewId' = review.id))
            ORDER BY o.created_at DESC NULLS LAST, o.id DESC LIMIT 1
          ) property ON true
          LEFT JOIN automation_timer_jobs follow ON follow.user_id = m.user_id
            AND follow.dedup_key = 'rge_property_follow_up:' || m.user_id || ':' || property.id
          ORDER BY m.created_at DESC NULLS LAST, m.id DESC
        `);
        const matches = result.rows.map(({ last_error, ...row }) => ({
          ...row, reason: typeof last_error === "string" ? ((qaReasons.has(last_error) || /^reply_fallback_[a-z_]{1,35}$/.test(last_error)) ? last_error : "unrecognized_reason") : null,
        }));
        const latestFailed = matches.find(row => row.job_status === "failed" || row.outbound_status === "failed");
        const latestHeld = matches.find(row => row.job_status === "skipped");
        return res.json({ latestFailed: latestFailed ?? null, latestHeld: latestHeld ?? null, matches });
      } catch {
        return res.status(500).json({ error: "QA diagnostic unavailable" });
      }
    });
  }

  const handler: import("express").RequestHandler = async (req, res, next) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Unauthorized" });
      if (req.user.deletionRequestedAt || !isEmailVerified(req.user))
        return res.status(403).json({ error: "Account verification required" });
      const personal = req.path === "/api/templates/reply-state";

      const workspaceId = personal ? req.user.id : inboxWorkspaceId(req);
      let contactId = req.params.id || req.body?.contactId;
      if (!contactId && req.body?.chatId) {
        const chat = await storage.getChat(req.body.chatId);
        if (!chat || chat.userId !== workspaceId)
          return res.status(404).json({ error: "Not found" });
        contactId = (
          await storage.getContactByChannelId(
            workspaceId,
            "whatsapp",
            (chat.whatsappPhone || "").replace(/\D/g, ""),
          )
        )?.id;
      }
      const contact =
        typeof contactId === "string"
          ? await storage.getContact(contactId)
          : null;
      if (!contact || contact.userId !== workspaceId)
        return res.status(404).json({ error: "Not found" });
      const channel =
        typeof req.body?.channel === "string" ? req.body.channel : "whatsapp";
      if (!(CHANNELS as readonly string[]).includes(channel))
        return res.status(400).json({ error: "Invalid channel" });
      const conv = req.body?.newEmail
        ? null
        : req.body?.conversationId
          ? await storage.getConversation(req.body.conversationId)
          : await storage.getConversationByContactAndChannel(
              contact.id,
              channel as any,
            );
      if (req.body?.conversationId && !conv)
        return res.status(404).json({ error: "Not found" });
      if (
        conv &&
        (conv.userId !== workspaceId ||
          conv.contactId !== contact.id ||
          conv.channel !== channel)
      )
        return res.status(404).json({ error: "Not found" });
      const state = await replyState({
        workspaceId,
        contactId: contact.id,
        channel,
        conversationId: conv?.id,
      });
      const latest = conv
        ? (await storage.getMessages(conv.id, 20))
            .reverse()
            .find(
              (m) =>
                m.userId === workspaceId &&
                m.contactId === contact.id &&
                m.direction === "outbound" &&
                m.status !== "failed",
            )
        : null;
      res.setHeader("Cache-Control", "no-store");
      return res.json({
        ...state,
        conversationId: conv?.id || null,
        aiEpoch: (conv?.aiControl as any)?.generationEpoch || 0,
        latestReply: latest
          ? {
              id: latest.id,
              content: latest.content?.slice(0, 2000) || "",
              createdAt: latest.createdAt,
            }
          : null,
      });
    } catch (error) {
      next(error);
    }
  };
  app.post(
    "/api/contacts/:id/reply-state",
    inboxContentReadLimiter,
    requireInboxWorkspace,
    handler,
  );
  app.post("/api/templates/reply-state", inboxContentReadLimiter, handler);
}
