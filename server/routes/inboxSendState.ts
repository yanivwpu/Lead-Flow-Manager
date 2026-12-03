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
// Temporary QA-only reply snapshot. Remove after diagnosis.
const qaOwner = "2f863f66-7e8f-4bff-80f9-87905ddd97ac";
const qaIncidentInbound = "2d4399f8-88a1-45cc-950b-2d4c131b38b7";
const qaIncidentOutbound = "7fad6302-dd31-4edc-8083-a1fadc7e2a6b";
const qaIncidentAttempt = `rge_whatsapp_ai_reply:${qaOwner}:${qaIncidentInbound}`;
const qaReviewPath = "/qa/rge-delivery-review";
const qaOrigin = "https://whachatcrm-qa.up.railway.app";

function canReviewQaIncident(req: import("express").Request) {
  return req.user?.id === qaOwner && inboxWorkspaceId(req) === qaOwner &&
    !req.user.deletionRequestedAt && isEmailVerified(req.user);
}

const qaIncident = sql`
  SELECT a.id, a.state, o.id AS outbound_id, o.status AS outbound_status,
         NULLIF(o.external_message_id, '') IS NOT NULL AS provider_id_saved,
         CASE WHEN o.error_code ~ '^[0-9]{1,9}(:[0-9]{1,9})?$' THEN o.error_code END AS error_code,
         COALESCE(o.status = 'failed' AND NULLIF(o.external_message_id, '') IS NULL
           AND a.result->>'providerRejected' = 'true'
           AND o.error_code ~ '^(190|10|200|131005)(:[0-9]{1,9})?$', false) AS definite_rejection
  FROM inbox_send_attempts a
  JOIN messages i ON i.id = ${qaIncidentInbound} AND i.user_id = a.workspace_id
    AND i.conversation_id = a.conversation_id AND i.contact_id = a.contact_id AND i.direction = 'inbound'
  JOIN conversations c ON c.id = i.conversation_id AND c.user_id = i.user_id
    AND c.contact_id = i.contact_id AND c.channel = 'whatsapp'
  JOIN messages o ON o.id = ${qaIncidentOutbound} AND o.user_id = i.user_id AND o.contact_id = i.contact_id
    AND o.conversation_id = i.conversation_id AND o.direction = 'outbound' AND o.generated_by = 'ai_brain'
    AND o.generation_meta->>'source' = 'rge_whatsapp_ai_reply' AND o.generation_meta->>'inboundMessageId' = i.id
  WHERE a.id = ${qaIncidentAttempt} AND a.sequence = 2 AND a.workspace_id = ${qaOwner}
    AND a.scope = 'contact:' || a.contact_id || ':whatsapp'
`;

function registerQaIncidentReview(app: Express) {
  app.get(qaReviewPath, inboxContentReadLimiter, requireInboxWorkspace, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!canReviewQaIncident(req)) return res.status(404).json({ error: "Not found" });
    try {
      const { rows: [row] } = await db.execute(qaIncident);
      if (!row || row.state !== "unknown" || row.outbound_status !== "failed") {
        return res.status(409).json({ error: "The exact QA attempt is unavailable, already closed, or no longer failed." });
      }
      const code = typeof row.error_code === "string" && /^[0-9]{1,9}(:[0-9]{1,9})?$/.test(row.error_code) ? row.error_code : "unavailable";
      const evidence = row.definite_rejection === true ? "A definite authentication rejection was recorded."
        : row.provider_id_saved === true ? "A Meta message ID was recorded. This does not establish non-acceptance."
        : "No Meta message ID or definite authentication rejection was recorded. Provider acceptance remains unverified.";
      return res.type("html").send(`<!doctype html><html lang="en"><meta charset="utf-8">
<title>Review RGE QA delivery</title><main>
<h1>Review the earlier QA send</h1>
<p>Attempt 2 is unknown and outbound 7fad6302-dd31-4edc-8083-a1fadc7e2a6b is failed.</p>
<p>${evidence} Stored error code ${code}.</p>
<form method="post" action="${qaReviewPath}">
<label><input type="checkbox" name="reviewed" value="close-without-replay" required>
I reviewed the saved evidence and approve closing this exact attempt without replay.</label>
<button type="submit">Close attempt without replay</button>
</form></main></html>`);
    } catch {
      return res.status(500).json({ error: "QA review unavailable" });
    }
  });
  app.post(qaReviewPath, inboxContentReadLimiter, requireInboxWorkspace, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!canReviewQaIncident(req)) return res.status(404).json({ error: "Not found" });
    if (req.get("Origin") !== qaOrigin || req.body?.reviewed !== "close-without-replay") {
      return res.status(403).json({ error: "Explicit same-origin review required" });
    }
    try {
      const changed = await db.execute(sql`
        WITH incident AS (${qaIncident} FOR UPDATE OF a, o)
        UPDATE inbox_send_attempts a
        SET state = 'failed', updated_at = now(),
            result = COALESCE(a.result, '{}'::jsonb) || jsonb_build_object(
              'success', false, 'qaReviewedResolution', jsonb_build_object(
                'by', ${qaOwner}::text, 'at', now(), 'priorState', a.state, 'priorUpdatedAt', a.updated_at,
                'mode', CASE WHEN incident.definite_rejection THEN 'definite_rejection' ELSE 'reviewed_no_replay' END,
                'outboundId', incident.outbound_id, 'providerIdSaved', incident.provider_id_saved,
                'providerErrorCode', incident.error_code, 'priorResult', a.result
              )
            )
        FROM incident WHERE a.id = incident.id AND a.state = 'unknown' AND incident.outbound_status = 'failed'
        RETURNING a.id
      `);
      if (!changed.rows.length) return res.status(409).json({ error: "The exact QA attempt is unavailable or no longer qualifies." });
      return res.redirect(303, "/api/qa/rge-inbound-diagnostic");
    } catch {
      return res.status(500).json({ error: "QA review could not be completed" });
    }
  });
}

const qaReasons = new Set([
  "delivery_unknown", "turn_superseded", "send_in_progress", "already_replied", "paused", "entitlement",
  "provider_unavailable", "provider_hold", "provider_auth_rejected", "workflow_owns_reply", "chatbot_owns_reply",
  "human_takeover", "human_typing", "human_review", "opt_out", "whatsapp_window_closed", "unverified_intent",
  "conversation_unavailable", "generation_unavailable", "rate_limit", "usage_limit", "confidence_or_grounding",
  "action_invalid_output", "action_not_available", "action_low_confidence", "action_review_requested",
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
    registerQaIncidentReview(app);
    app.get("/api/qa/rge-inbound-diagnostic", inboxContentReadLimiter, requireInboxWorkspace, async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      if (!canReviewQaIncident(req)) {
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
            SELECT o.id, o.status, o.error_code, o.generation_meta->>'recovery' AS recovery FROM messages o
            WHERE o.user_id = m.user_id AND o.conversation_id = m.conversation_id AND o.contact_id = m.contact_id
              AND o.direction = 'outbound' AND o.generated_by = 'ai_brain'
              AND o.generation_meta->>'source' = 'rge_whatsapp_ai_reply'
              AND o.generation_meta->>'inboundMessageId' = m.id
            ORDER BY o.created_at DESC NULLS LAST, o.id DESC LIMIT 1
          ) outbound ON true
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
