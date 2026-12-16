import { requireInboxWorkspace, inboxWorkspaceId } from "../inboxWorkspaceAccess";
import { inboxContentReadLimiter } from "../inboxContentRateLimit";
import type { Express, Request, Response } from "express";
import {
  completeGmailOAuth,
  disconnectEmailMailbox,
  getGmailOAuthRedirectUri,
  getWorkspaceEmailStatus,
  startGmailOAuth,
  toPublicMailbox,
  toGmailOAuthRedirectError,
} from "../emailChannel/oauth";
import { getPrimaryEmailMailbox, getEmailMailboxById, listEmailMailboxes } from "../emailChannel/mailboxStore";
import { getEmailMessageDetail } from "../emailChannel/mailboxStore";
import { assertEmailEncryptionConfigured } from "../emailChannel/credentials";
import {
  assertEmailImageProxySecretConfigured,
  logEmailImageProxySecretStartupStatus,
} from "../emailChannel/emailImageProxySecret";
import { GMAIL_OAUTH_SCOPES } from "@shared/emailChannel";
import { logGmailOAuthDiag, logGmailOAuthDiagStartupReady } from "../emailChannel/gmailOAuthDiagnostic";

function requireAuth(req: Request, res: Response): req is Request & { user: { id: string } } {
  if (!req.user?.id) {
    res.status(401).json({ error: "Unauthorized" });
    return false;
  }
  return true;
}

export function registerEmailChannelRoutes(app: Express): void {
  try {
    logEmailImageProxySecretStartupStatus();
    if (process.env.NODE_ENV === "production") {
      assertEmailImageProxySecretConfigured();
    }
  } catch (err) {
    console.error(
      "[EmailImageProxy] startup secret check failed:",
      err instanceof Error ? err.message : String(err),
    );
    if (process.env.NODE_ENV === "production") {
      // Fail closed for image proxy only — app continues; proxy route returns 503.
      console.error(
        JSON.stringify({
          tag: "[EmailImageProxy]",
          event: "production_secret_required",
          action: "Set EMAIL_IMAGE_PROXY_SECRET (≥32 chars) on Railway before relying on email images",
        }),
      );
    }
  }

  /** Proxied remote image — auth required; SSRF-hardened; signed+expiring URL. */
  app.get("/api/email/image-proxy", async (req, res) => {
    try {
      if (!requireAuth(req, res)) return;
      const { assertEmailImageProxySecretConfigured } = await import(
        "../emailChannel/emailImageProxySecret"
      );
      try {
        assertEmailImageProxySecretConfigured();
      } catch {
        return res.status(503).json({ error: "image_proxy_not_configured" });
      }
      const encoded = typeof req.query.u === "string" ? req.query.u : "";
      const signature = typeof req.query.s === "string" ? req.query.s : "";
      const expiresRaw = typeof req.query.e === "string" ? req.query.e : "";
      const expiresUnixSec = Number(expiresRaw);
      if (!encoded || !signature || !Number.isFinite(expiresUnixSec)) {
        return res.status(400).json({ error: "Missing image parameters" });
      }
      const { fetchEmailImageViaProxy } = await import("../emailChannel/emailImageProxy");
      const result = await fetchEmailImageViaProxy({
        encodedUrl: encoded,
        signature,
        expiresUnixSec,
      });
      if (!result.ok) {
        return res.status(result.status).json({ error: result.code });
      }
      res.setHeader("Content-Type", result.contentType);
      res.setHeader("Cache-Control", "private, max-age=1800");
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.status(200).send(result.body);
    } catch (err) {
      console.error(
        "[EmailImageProxy] route failed:",
        err instanceof Error ? err.message : String(err),
      );
      return res.status(500).json({ error: "Image proxy failed" });
    }
  });

  /** CID / inline MIME image for a message the user owns. */
  app.get("/api/messages/:messageId/email-inline", inboxContentReadLimiter, requireInboxWorkspace, async (req, res) => {
    try {
      if (!requireAuth(req, res)) return;
      const cid = typeof req.query.cid === "string" ? req.query.cid : "";
      const { fetchEmailInlineImageForUser } = await import("../emailChannel/emailInlineImages");
      const result = await fetchEmailInlineImageForUser({
        workspaceUserId: inboxWorkspaceId(req),
        messageId: req.params.messageId,
        contentId: cid,
      });
      if (!result.ok) {
        return res.status(result.status).json({ error: result.code });
      }
      res.setHeader("Content-Type", result.contentType);
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.status(200).send(result.body);
    } catch (err) {
      console.error(
        "[EmailInlineImage] route failed:",
        err instanceof Error ? err.message : String(err),
      );
      return res.status(500).json({ error: "Inline image failed" });
    }
  });

  /**
   * Regular (non-CID) email attachment — on-demand Gmail fetch with strict ownership checks.
   * Query: attachmentId (providerAttachmentId), optional download=1
   */
  app.get("/api/messages/:messageId/email-attachment", inboxContentReadLimiter, requireInboxWorkspace, async (req, res) => {
    try {
      if (!requireAuth(req, res)) return;
      const attachmentId =
        typeof req.query.attachmentId === "string"
          ? req.query.attachmentId
          : typeof req.query.id === "string"
            ? req.query.id
            : "";
      const forceDownload =
        req.query.download === "1" ||
        req.query.download === "true" ||
        req.query.disposition === "attachment";
      const { fetchEmailAttachmentForUser } = await import("../emailChannel/emailAttachments");
      const { sanitizeEmailAttachmentFilename } = await import("@shared/emailAttachmentPolicy");
      const result = await fetchEmailAttachmentForUser({
        workspaceUserId: inboxWorkspaceId(req),
        messageId: req.params.messageId,
        providerAttachmentId: attachmentId,
        forceDownload,
      });
      if (!result.ok) {
        return res.status(result.status).json({ error: result.code });
      }
      const filename = sanitizeEmailAttachmentFilename(result.filename);
      res.setHeader("Content-Type", result.contentType);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "private, max-age=300");
      const disposition = result.asAttachment ? "attachment" : "inline";
      res.setHeader(
        "Content-Disposition",
        `${disposition}; filename="${filename.replace(/"/g, "")}"`,
      );
      res.setHeader("Content-Length", String(result.body.length));
      return res.status(200).send(result.body);
    } catch (err) {
      console.error(
        "[EmailAttachment] route failed:",
        err instanceof Error ? err.message : String(err),
      );
      return res.status(500).json({ error: "Attachment fetch failed" });
    }
  });

  app.get("/api/integrations/email/status", async (req, res) => {
    try {
      if (!requireAuth(req, res)) return;
      const status = await getWorkspaceEmailStatus(req.user.id);
      res.json({
        ...status,
        scopes: GMAIL_OAUTH_SCOPES,
        redirectUri: getGmailOAuthRedirectUri(),
        phase: "1B",
        oneMailboxPerWorkspace: true,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to load email status" });
    }
  });

  app.get("/api/integrations/email/gmail/auth-url", async (req, res) => {
    try {
      if (!requireAuth(req, res)) return;
      assertEmailEncryptionConfigured();
      const { url } = await startGmailOAuth({
        workspaceUserId: req.user.id,
        connectedByUserId: req.user.id,
      });
      res.json({ url });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to start Gmail OAuth" });
    }
  });

  app.get("/api/integrations/email/gmail/callback", async (req, res) => {
    const appUrl = String(process.env.APP_URL || "https://app.whachatcrm.com").replace(/\/+$/, "");
    const settingsUrl = `${appUrl}/app/settings?section=channels&provider=email`;
    try {
      const code = typeof req.query.code === "string" ? req.query.code : "";
      const state = typeof req.query.state === "string" ? req.query.state : "";
      const oauthError = typeof req.query.error === "string" ? req.query.error : "";

      logGmailOAuthDiag("callback_received", {
        hasCode: !!code,
        hasState: !!state,
        oauthError: oauthError || null,
      });

      if (oauthError) {
        logGmailOAuthDiag("callback_failed", { category: "oauth_failed", oauthError });
        return res.redirect(
          `${settingsUrl}&emailError=${encodeURIComponent("oauth_failed")}&emailErrorMsg=${encodeURIComponent(oauthError)}`,
        );
      }
      if (!code || !state) {
        logGmailOAuthDiag("callback_failed", {
          category: "oauth_failed",
          reason: "missing_code_or_state",
        });
        return res.redirect(
          `${settingsUrl}&emailError=${encodeURIComponent("oauth_failed")}&emailErrorMsg=${encodeURIComponent("missing_code_or_state")}`,
        );
      }
      if (!req.user) return res.redirect(settingsUrl+"&emailError=invalid_or_expired_oauth_state");
      const result = await completeGmailOAuth({ code, state, caller:req.user.id });
      return res.redirect(
        `${settingsUrl}&emailConnected=1&mailbox=${encodeURIComponent(result.emailAddress)}`,
      );
    } catch (err) {
      const { category, uiMessage } = toGmailOAuthRedirectError(err);
      logGmailOAuthDiag("callback_failed", {
        category,
        message: err instanceof Error ? err.message.slice(0, 200) : "oauth_failed",
        httpStatus:
          err instanceof Error && "httpStatus" in err ? (err as { httpStatus?: number }).httpStatus : null,
        googleErrorCode:
          err instanceof Error && "googleErrorCode" in err
            ? (err as { googleErrorCode?: string | number | null }).googleErrorCode
            : null,
        googleErrorMessage:
          err instanceof Error && "googleErrorMessage" in err
            ? String((err as { googleErrorMessage?: string | null }).googleErrorMessage || "").slice(0, 400)
            : null,
      });
      return res.redirect(
        `${settingsUrl}&emailError=${encodeURIComponent(category)}&emailErrorMsg=${encodeURIComponent(uiMessage)}`,
      );
    }
  });

  app.post("/api/integrations/email/disconnect", async (req, res) => {
    try {
      if (!requireAuth(req, res)) return;
      const mailboxId =
        typeof req.body?.mailboxId === "string"
          ? req.body.mailboxId
          : (await getPrimaryEmailMailbox(req.user.id))?.id;
      if (!mailboxId) return res.status(404).json({ error: "No mailbox connected" });
      await disconnectEmailMailbox({ workspaceUserId: req.user.id, mailboxId });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Disconnect failed" });
    }
  });

  app.post("/api/integrations/email/sync", async (req, res) => {
    try {
      if (!requireAuth(req, res)) return;
      const mailbox = await getPrimaryEmailMailbox(req.user.id);
      if (!mailbox) return res.status(404).json({ error: "No mailbox connected" });
      void import("../emailChannel/syncService")
        .then(async ({ establishGmailLiveSyncBaseline, runRecentEmailBootstrap }) => {
          if (!mailbox.syncCursor) {
            await establishGmailLiveSyncBaseline(mailbox.id);
          }
          await runRecentEmailBootstrap(mailbox.id);
        })
        .catch((err) =>
          console.error(
            "[EmailSync] manual bootstrap failed:",
            err instanceof Error ? err.message : String(err),
          ),
        );
      res.status(202).json({ ok: true, mailboxId: mailbox.id, status: "bootstrap" });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Sync failed" });
    }
  });

  app.get("/api/integrations/email/mailboxes", async (req, res) => {
    try {
      if (!requireAuth(req, res)) return;
      const rows = await listEmailMailboxes(req.user.id);
      res.json({ mailboxes: rows.map(toPublicMailbox) });
    } catch (err) {
      res.status(500).json({ error: "Failed to list mailboxes" });
    }
  });

  app.get("/api/messages/:messageId/email-details", inboxContentReadLimiter, requireInboxWorkspace, async (req, res) => {
    try {
      if (!requireAuth(req, res)) return;
      // Ownership: message must belong to workspace
      const msg = await storageGetMessage(req.params.messageId);
      if (!msg || msg.userId !== inboxWorkspaceId(req)) return res.status(403).json({ error: "Forbidden" });
      const detail = await getEmailMessageDetail(req.params.messageId);
      if (!detail) return res.status(404).json({ error: "Not found" });

      const { formMetaFromEmailDetail } = await import(
        "../emailChannel/resolveConversationReplyTarget"
      );
      const { resolveEmailReplyTarget } = await import("@shared/emailReplyTarget");
      const { getEmailMailboxById } = await import("../emailChannel/mailboxStore");

      const conv = msg.conversationId
        ? await (await import("../storage")).storage.getConversation(msg.conversationId).catch(() => null)
        : null;
      let mailboxEmail: string | null = null;
      try {
        if (conv?.channelAccountId) {
          const mailbox = await getEmailMailboxById(conv.channelAccountId);
          mailboxEmail = mailbox?.emailAddress || null;
        }
      } catch {
        mailboxEmail = null;
      }

      const formMeta = formMetaFromEmailDetail(detail, mailboxEmail);
      const replyTarget = resolveEmailReplyTarget({
        fromEmail: detail.fromAddress,
        replyToEmail: detail.replyToAddress || formMeta?.replyTargetEmail,
        replyToName: detail.replyToName || formMeta?.replyTargetName,
        mailboxEmail,
      });

      let attachmentMetadata = detail.attachmentMetadata;
      let hasAttachments = detail.hasAttachments;
      if (conv?.userId === inboxWorkspaceId(req) &&
          conv.channel === "email" && conv.channelAccountId && msg.externalMessageId) {
        const { refreshGmailAttachmentMetadata } = await import("../emailChannel/gmailAttachmentAccess");
        const refreshed = await refreshGmailAttachmentMetadata(inboxWorkspaceId(req), {
          channelAccountId: conv.channelAccountId,
          externalMessageId: msg.externalMessageId,
        }, detail).catch(() => null);
        if (refreshed) {
          attachmentMetadata = refreshed;
          hasAttachments = refreshed.length > 0;
        }
      }

      // Defense-in-depth: rewrite leftover cid:/http(s) imgs and refresh expired
      // signed proxy URLs. Response-only — do not persist rewritten HTML.
      let htmlBody = detail.htmlBody;
      if (htmlBody) {
        const { sanitizeEmailHtml } = await import("../emailChannel/htmlSanitize");
        htmlBody = sanitizeEmailHtml(htmlBody, {
          purpose: "inbound",
          messageId: req.params.messageId,
        }).html;
      }

      // Idempotent on-read persist so Inbox list can show visitor identity next fetch.
      const { isWebsiteFormSourceMetadata } = await import("@shared/websiteFormEmail");
      const needsSourcePersist =
        Boolean(formMeta) &&
        (!detail.sourceType || !isWebsiteFormSourceMetadata(detail.sourceMetadata));
      if (formMeta && needsSourcePersist) {
        try {
          const { patchEmailMessageDetailSource } = await import(
            "../emailChannel/mailboxStore"
          );
          await patchEmailMessageDetailSource(detail.messageId, {
            sourceType: formMeta.sourceType,
            sourceMetadata: formMeta as unknown as Record<string, unknown>,
            replyToName: detail.replyToName || formMeta.replyTargetName || null,
          });
        } catch {
          /* non-fatal */
        }
      }

      const { resolveWebsiteFormDisplayIdentity, toInboxWebsiteFormIdentity } = await import(
        "@shared/websiteFormIdentity"
      );
      const displayIdentity = resolveWebsiteFormDisplayIdentity({
        formMeta,
        sourceType: detail.sourceType || formMeta?.sourceType,
        replyToEmail: detail.replyToAddress || formMeta?.replyTargetEmail,
        replyToName: detail.replyToName || formMeta?.replyTargetName,
        fromEmail: detail.fromAddress,
        fromName: formMeta?.notificationFromName,
        emailSubject: detail.subject,
      });

      // This response contains freshly signed, expiring image URLs. Never let an
      // intermediary or browser HTTP cache replay it after those signatures age.
      res.setHeader("Cache-Control", "private, no-store, max-age=0");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
      res.json({
        detail: {
          ...detail,
          attachmentMetadata,
          hasAttachments,
          htmlBody,
          sourceType: detail.sourceType || formMeta?.sourceType || null,
          formMeta: formMeta || null,
        },
        replyTarget,
        formMeta: formMeta || null,
        displayIdentity,
        formIdentity: toInboxWebsiteFormIdentity(displayIdentity),
      });
    } catch (err) {
      res.status(500).json({ error: "Failed to load email details" });
    }
  });

  /**
   * Move one Gmail message to Trash by local message id → Gmail externalMessageId.
   * Does not delete the contact or other channel conversations.
   */
  app.post("/api/messages/:messageId/trash-email", async (req, res) => {
    try {
      if (!requireAuth(req, res)) return;
      const { trashEmailMessageByLocalId } = await import("../emailChannel/trashEmailMessage");
      const result = await trashEmailMessageByLocalId({
        workspaceUserId: req.user.id,
        messageId: req.params.messageId,
      });
      res.json(result);
    } catch (err) {
      if (err && typeof err === "object" && "status" in err && "code" in err) {
        const e = err as { status: number; code: string; message: string };
        return res.status(e.status).json({ error: e.message, code: e.code });
      }
      console.error(
        "[EmailTrash] route failed:",
        err instanceof Error ? err.message : String(err),
      );
      res.status(500).json({ error: "Email could not be deleted. Please try again." });
    }
  });

  logGmailOAuthDiagStartupReady();
}

async function storageGetMessage(id: string) {
  const { storage } = await import("../storage");
  // storage may not expose getMessage by id — use db via detail join already validated lightly
  const { db } = await import("../../drizzle/db");
  const { messages } = await import("@shared/schema");
  const { eq } = await import("drizzle-orm");
  const rows = await db.select().from(messages).where(eq(messages.id, id)).limit(1);
  return rows[0];
}
