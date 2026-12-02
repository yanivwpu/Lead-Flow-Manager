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
// Temporary QA-only snapshot for the Dec 2 11:27 AM test. Remove after diagnosis.
const qaOwner = "2f863f66-7e8f-4bff-80f9-87905ddd97ac";
const qaInboundDigest = "8518b9be197feb9ba6f61794392156719e780714de7dbe2ac8ce91986da022fd";
const qaReasons = new Set([
  "delivery_unknown", "turn_superseded", "send_in_progress", "already_replied", "paused", "entitlement",
  "provider_unavailable", "provider_hold", "provider_auth_rejected", "workflow_owns_reply", "chatbot_owns_reply",
  "human_takeover", "human_typing", "human_review", "opt_out", "whatsapp_window_closed", "unverified_intent",
  "conversation_unavailable", "generation_unavailable", "rate_limit", "usage_limit", "confidence_or_grounding",
  "action_invalid_output", "action_not_available", "action_low_confidence", "action_review_requested",
  "reply_context_changed", "draft_fair_housing", "business_hours_policy", "canned_reply_configured",
  "reply_conflict", "automations_paused", "duplicate", "do_not_contact", "fair_housing_redirect_sent",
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
    app.get("/api/qa/rge-inbound-diagnostic", inboxContentReadLimiter, requireInboxWorkspace, async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      if (req.user?.id !== qaOwner || inboxWorkspaceId(req) !== qaOwner ||
          req.user.deletionRequestedAt || !isEmailVerified(req.user)) {
        return res.status(404).json({ error: "Not found" });
      }
      try {
        const result = await db.execute(sql`
          WITH inbound AS (
            SELECT m.id, m.created_at, m.user_id, m.contact_id, m.conversation_id
            FROM messages m JOIN conversations c ON c.id = m.conversation_id
              AND c.user_id = m.user_id AND c.contact_id = m.contact_id AND c.channel = 'whatsapp'
            WHERE m.user_id = ${qaOwner} AND m.direction = 'inbound'
              AND m.created_at BETWEEN timestamp '2026-12-02 16:22:00' AND timestamp '2026-12-02 16:35:00'
              AND encode(sha256(convert_to(m.content, 'UTF8')), 'hex') = ${qaInboundDigest}
            ORDER BY m.created_at DESC, m.id DESC LIMIT 5
          )
          SELECT m.id AS inbound_id, m.created_at AS inbound_at, m.conversation_id,
                 j.id AS job_id, j.status AS job_status, j.run_at, j.locked_at, j.fail_count, j.last_error,
                 j.payload->>'owner' AS reply_owner, j.payload->>'awaitingArbitration' AS awaiting_arbitration,
                 COALESCE((
                   SELECT jsonb_agg(to_jsonb(a) ORDER BY a.sequence DESC) FROM (
                     SELECT id, state, created_at, updated_at, sequence
                     FROM inbox_send_attempts
                     WHERE workspace_id = m.user_id AND scope = 'contact:' || m.contact_id || ':whatsapp'
                     ORDER BY sequence DESC LIMIT 12
                   ) a
                 ), '[]'::jsonb) AS attempts
          FROM inbound m LEFT JOIN automation_timer_jobs j ON j.user_id = m.user_id
            AND j.dedup_key = 'rge_whatsapp_ai_reply:' || m.user_id || ':' || m.id
          ORDER BY m.created_at DESC, m.id DESC
        `);
        return res.json({ matches: result.rows.map(({ last_error, ...row }) => ({
          ...row, reason: typeof last_error === "string" ? (qaReasons.has(last_error) ? last_error : "unrecognized_reason") : null,
        })) });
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
