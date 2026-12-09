import { createHash } from "node:crypto";
import { getPlatformMarketingRelease, productionWorkspaceMarketingConfigured, setPlatformMarketingRelease } from "./platformRelease";
import type { Express, Response } from "express";
import { requireAdmin } from "../adminAuth";
import {
  disableWorkspaceMarketing, enableWorkspaceMarketing, getWorkspaceMarketingActivation,
  getWorkspaceMarketingAudit, listWorkspaceMarketing, MarketingActivationError, recordWorkspaceRecipientConsent, setWorkspaceMarketingMonthlyLimit,
  setWorkspaceMarketingSuspension,
} from "./workspaceActivation";

function activationFailure(res: Response, error: unknown) {
  if (error instanceof MarketingActivationError) {
    return res.status(error.code === "releaseHold" ? 403 : 409).json({ code: error.code, error: error.message });
  }
  return res.status(503).json({ code: "unavailable", error: "Marketing activation is unavailable." });
}

export function registerMarketingWorkspaceRoutes(app: Express) {
  app.get("/api/marketing/activation", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!req.isAuthenticated?.() || !req.user?.id) return res.sendStatus(401);
    try {
      return res.json(await getWorkspaceMarketingActivation(req.user.id));
    } catch (error) {
      return activationFailure(res, error);
    }
  });

  app.put("/api/marketing/activation", async (req, res) => {
    if (!req.isAuthenticated?.() || !req.user?.id) return res.sendStatus(401);
    const { enabled, mailboxId, acceptedVersion } = req.body ?? {};
    try {
      if (enabled === false) {
        await disableWorkspaceMarketing(req.user.id);
      } else if (enabled === true && typeof mailboxId === "string" && typeof acceptedVersion === "string") {
        await enableWorkspaceMarketing(req.user.id, mailboxId, acceptedVersion);
      } else {
        return res.status(400).json({ error: "Select whether to enable marketing and accept the current requirements." });
      }
      return res.json({ saved: true });
    } catch (error) {
      return activationFailure(res, error);
    }
  });

  app.put("/api/marketing/contacts/:contactId/consent", async (req, res) => {
    if (!req.isAuthenticated?.() || !req.user?.id) return res.sendStatus(401);
    const { optIn, sourceReference, consentAt, expectedEmail } = req.body ?? {};
    try {
      if (optIn === false) {
        await recordWorkspaceRecipientConsent(req.user.id, req.params.contactId, null);
      } else if (optIn === true && typeof sourceReference === "string" && typeof consentAt === "string" && (expectedEmail === undefined || typeof expectedEmail === "string")) {
        await recordWorkspaceRecipientConsent(req.user.id, req.params.contactId, { sourceReference, consentAt: new Date(consentAt), expectedEmail });
      } else {
        return res.status(400).json({ error: "Provide documented email consent or revoke it." });
      }
      return res.json({ saved: true });
    } catch (error) {
      return activationFailure(res, error);
    }
  });

  app.get("/api/admin/marketing/platform-release", requireAdmin, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if ((req.session as { isAdmin?: boolean } | undefined)?.isAdmin !== true) return res.sendStatus(403);
    if (!productionWorkspaceMarketingConfigured()) return res.json({ available: false });
    try {
      return res.json(await getPlatformMarketingRelease());
    } catch (error) {
      return activationFailure(res, error);
    }
  });

  app.put("/api/admin/marketing/platform-release", requireAdmin, async (req, res) => {
    if ((req.session as { isAdmin?: boolean } | undefined)?.isAdmin !== true) return res.sendStatus(403);
    if (!productionWorkspaceMarketingConfigured()) return res.status(403).json({ code: "releaseHold" });
    const { enabled, reason } = req.body ?? {};
    if (typeof enabled !== "boolean" || typeof reason !== "string" || !reason.trim() || reason.length > 500) {
      return res.status(400).json({ error: "Provide a release decision and a reason." });
    }
    if (!req.user?.id && !req.sessionID) return res.sendStatus(403);
    const actor = req.user?.id ?? `admin_session:${createHash("sha256").update(req.sessionID).digest("hex").slice(0,24)}`;
    try {
      await setPlatformMarketingRelease(enabled, actor, reason.trim());
      return res.json({ saved: true });
    } catch (error) {
      return activationFailure(res, error);
    }
  });

  app.get("/api/admin/marketing/workspaces", requireAdmin, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if ((req.session as { isAdmin?: boolean } | undefined)?.isAdmin !== true) return res.sendStatus(403);
    const after = typeof req.query.after === "string" ? req.query.after : "";
    if (after.length > 200) return res.sendStatus(400);
    try {
      return res.json(await listWorkspaceMarketing(after));
    } catch (error) {
      return activationFailure(res, error);
    }
  });

  app.get("/api/admin/marketing/workspaces/:workspaceId/audit", requireAdmin, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if ((req.session as { isAdmin?: boolean } | undefined)?.isAdmin !== true) return res.sendStatus(403);
    try {
      return res.json(await getWorkspaceMarketingAudit(req.params.workspaceId));
    } catch (error) {
      return activationFailure(res, error);
    }
  });

  app.put("/api/admin/marketing/workspaces/:workspaceId/suspension", requireAdmin, async (req, res) => {
    // Administrative marketing writes require a platform admin session.
    if ((req.session as { isAdmin?: boolean } | undefined)?.isAdmin !== true) return res.sendStatus(403);
    const { suspended, reason } = req.body ?? {};
    if (typeof suspended !== "boolean" || typeof reason !== "string" || !reason.trim() || reason.length > 500) {
      return res.status(400).json({ error: "Provide a suspension decision and a reason." });
    }
    try {
      await setWorkspaceMarketingSuspension(req.params.workspaceId, suspended, req.user?.id ?? "admin_session", reason.trim());
      return res.json({ saved: true });
    } catch (error) {
      return activationFailure(res, error);
    }
  });

  app.put("/api/admin/marketing/workspaces/:workspaceId/monthly-limit", requireAdmin, async (req, res) => {
    if ((req.session as { isAdmin?: boolean } | undefined)?.isAdmin !== true) return res.sendStatus(403);
    const { limit } = req.body ?? {};
    if (limit !== null && typeof limit !== "number") return res.sendStatus(400);
    try {
      await setWorkspaceMarketingMonthlyLimit(req.params.workspaceId, limit, req.user?.id ?? "admin_session");
      return res.json({ saved: true });
    } catch (error) {
      return activationFailure(res, error);
    }
  });
}
