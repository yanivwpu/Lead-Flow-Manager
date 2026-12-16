import { workspaceMarketingConfigured } from "./platformRelease";
import { requireProspectImportAccess } from "../routes/prospectImportAccess";
import express, { type Express, type Request } from "express";
import multer from "multer";
import { sql } from "drizzle-orm";
import { db } from "../../drizzle/db";
import { readOptOutToken, normalizeMarketingEmail, normalizeMarketingPhone, normalizeStoredMarketingPhone, issueOptOutToken, addMarketingFooter, marketingPublicOrigin } from "./policy";
import { lockMarketingWorkspace, suppressMarketingIdentity } from "./store";
import { getEmailMailboxById, listEmailMailboxes } from "../emailChannel/mailboxStore";
import { renderMarketingUnsubscribePage } from "./unsubscribePage";

async function getOwnerMarketingEligibility(req: Request) {
  const user = req.user;
  if (!user) return { status: "actionRequired", reason: "prospectAccess" } as const;
  const { getMarketingEligibility } = await import("./service");
  const eligibility = await getMarketingEligibility(user.id);
  if (eligibility.status !== "active") return eligibility;

  try {
    const { canAccessProspectWorkspaceTools, resolveProspectWorkspaceUserId } =
      await import("../prospectImport/prospectWorkspaceScope");
    if (await canAccessProspectWorkspaceTools({
      userId: user.id,
      email: user.email,
      isAdmin: (req.session as { isAdmin?: boolean } | undefined)?.isAdmin === true,
    }) && await resolveProspectWorkspaceUserId(user.id, {
      email: user.email, isAdmin: (req.session as { isAdmin?: boolean } | undefined)?.isAdmin === true,
    }) === user.id) {
      return eligibility;
    }
    return { status: "actionRequired", reason: "prospectAccess" } as const;
  } catch {
    return { status: "actionRequired", reason: "unavailable" } as const;
  }
}

const unsubscribeMultipartForm = multer({
  limits: { fields: 1, files: 0, fieldNameSize: 32, fieldSize: 64, parts: 2 },
}).none();

export function registerMarketingComplianceRoutes(app: Express) {
  const path = "/api/marketing/unsubscribe/:token";
  // Token authentication replaces cookies. GET never mutates; scanners are safe.
  app.get(path, (req, res) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow" });
    try {
      readOptOutToken(req.params.token);
      const page = renderMarketingUnsubscribePage({ kind: "confirm", actionPath: req.path, acceptLanguage: req.headers?.["accept-language"] });
      res.set({ "Content-Security-Policy": page.csp, "Content-Language": page.language });
      res.type("html").send(page.html);
    } catch { res.status(400).type("text").send("This unsubscribe link is invalid. Reply to the sender to request an opt-out."); }
  });
  app.post(path, express.urlencoded({ extended: false, limit: "2kb" }), (req, res, next) => {
    // RFC 8058 permits both URL-encoded and multipart one-click requests.
    if (!req.is("multipart/form-data")) return next();
    unsubscribeMultipartForm(req, res, (error) => {
      if (error) return res.status(400).json({ error: "Invalid unsubscribe form" });
      next();
    });
  }, async (req, res) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow" });
    let identity;
    try { identity = readOptOutToken(req.params.token); }
    catch { return res.status(400).json({ error: "Invalid unsubscribe link" }); }
    if (req.body?.["List-Unsubscribe"] !== "One-Click") return res.status(400).json({ error: "Confirmation required" });
    try {
      // Ignore session, query tenant overrides and redirects entirely.
      await suppressMarketingIdentity({ ...identity, reason: "unsubscribe", source: "one_click", scope: "email" });
      const page = renderMarketingUnsubscribePage({ kind: "success", acceptLanguage: req.headers?.["accept-language"] });
      res.set({ "Content-Security-Policy": page.csp, "Content-Language": page.language });
      return res.type("html").send(page.html);
    } catch { return res.status(503).json({ error: "Unable to save your opt-out. Please retry or reply to the sender." }); }
  });

  app.get("/api/marketing/queue/:itemId/preview", requireProspectImportAccess, async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: "Authentication required" });
    try {
      const { resolveProspectWorkspaceUserId } = await import("../prospectImport/prospectWorkspaceScope");
      const workspace = await resolveProspectWorkspaceUserId(req.user.id, {
        email: req.user.email,
        isAdmin: (req.session as { isAdmin?: boolean } | undefined)?.isAdmin === true,
      });
      const result = await db.execute(sql`SELECT * FROM prospect_outreach_queue_items WHERE id=${req.params.itemId} AND workspace_user_id=${workspace} LIMIT 1`);
      const item = result.rows[0];
      if (!item) return res.status(404).json({ error: "Draft not found" });
      const { requireMarketingSender } = await import("./service");
      const sender = await requireMarketingSender(workspace, String(item.sender_mailbox_id));
      const { normalizeProspectOutreachEmailText, renderProspectOutreachEmailHtml } = await import("../prospectImport/prospectOutreachEmailHtml");
      const text = normalizeProspectOutreachEmailText(String(item.message_snapshot));
      const token = issueOptOutToken({ workspace, email: String(item.recipient_identity_normalized) });
      const url = `${marketingPublicOrigin()}/api/marketing/unsubscribe/${token}`;
      const rendering = item.link_rendering_snapshot as {campaignLinkUrl?: string; preserveAuthoredUrls?: boolean} | null;
      const campaignLink = rendering?.campaignLinkUrl || "";
      const preserveAuthoredUrls = rendering?.preserveAuthoredUrls !== false;
      const preview = addMarketingFooter({ text, html: renderProspectOutreachEmailHtml(text, [campaignLink], preserveAuthoredUrls), brand: sender.brand, address: sender.postal_address, url });
      return res.json({ ...preview, subject: item.subject_snapshot });
    } catch { return res.status(409).json({ error: "Recipient preview requires a verified sender address and configured unsubscribe service." }); }
  });
  app.get("/api/marketing/contacts/:contactId/suppression", async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: "Authentication required" });
    try {
      const { storage } = await import("../storage");
      const contact = await storage.getContact(req.params.contactId);
      if (!contact || contact.userId !== req.user.id) return res.status(404).json({ error: "Contact not found" });
      const keys: string[] = [];
      try { if (contact.email) keys.push(normalizeMarketingEmail(contact.email)); } catch {}
      try { if (contact.phone) keys.push(`phone:${normalizeStoredMarketingPhone(contact.phone)}`); } catch {}
      const result = keys.length ? await db.execute(sql`SELECT scope,reason,source,suppressed_at FROM marketing_suppressions WHERE workspace_user_id=${req.user.id} AND email_normalized IN (${sql.join(keys.map(k => sql`${k}`), sql`,`)})`) : { rows: [] };
      return res.json({ history: result.rows, canSuppress: keys.length > 0, consentControlsAvailable: workspaceMarketingConfigured() });
    } catch { return res.status(503).json({ error: "Unable to load opt-out history" }); }
  });
  app.post("/api/marketing/contacts/:contactId/dnc", async (req, res) => {
    if (!req.user?.id) return res.status(401).json({ error: "Authentication required" });
    try {
      const { storage } = await import("../storage");
      const contact = await storage.getContact(req.params.contactId);
      if (!contact || contact.userId !== req.user.id) return res.status(404).json({ error: "Contact not found" });
      let email: string | undefined; let phone: string | undefined;
      try { if (contact.email) email = normalizeMarketingEmail(contact.email); } catch {}
      try { if (contact.phone) phone = normalizeStoredMarketingPhone(contact.phone); } catch {}
      if (!email && !phone) return res.status(400).json({ error: "Add a valid email or international phone number before setting do not contact." });
      await suppressMarketingIdentity({ workspace: req.user.id, email, phone, reason: "dnc", source: "owner_manual", scope: "all" });
      return res.json({ suppressed: true });
    } catch { return res.status(503).json({ error: "Unable to save do-not-contact" }); }
  });
  // Read-only source-specific audience classification. This endpoint never
  // starts, resumes or sends a marketing campaign.
  app.get("/api/marketing/email-audience", requireProspectImportAccess, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!req.user?.id) return res.status(401).json({ error: "Authentication required" });
    try {
      const { previewMarketingEmailAudience } = await import("./audiencePreview");
      const allowed = ["all","shopify","csv","crm"] as const;
      const source = typeof req.query.source === "string" ? req.query.source : "all";
      if (!allowed.includes(source as typeof allowed[number]))
        return res.status(400).json({ error: "Invalid audience source" });
      const offset = req.query.offset == null ? 0 : Number(req.query.offset);
      const limit = req.query.limit == null ? 50 : Number(req.query.limit);
      const preview = await previewMarketingEmailAudience({
        workspaceUserId:req.user.id,source:source as typeof allowed[number],offset,limit,
      });
      return res.json({preview});
    } catch {
      return res.status(503).json({ error: "Audience preview unavailable; email sending remains restricted." });
    }
  });

  // Explicit merchant action: persist an EMAIL-only marketing opt-out.
  // The existing ledger also skips queued marketing mail for this identity.
  // Transactional order mail and Shopify/WhatsApp consent are not modified.
  app.post("/api/marketing/contacts/:contactId/email-opt-out", requireProspectImportAccess, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!req.user?.id) return res.status(401).json({ error: "Authentication required" });
    try {
      const { storage } = await import("../storage");
      const contact = await storage.getContact(req.params.contactId);
      if (!contact || contact.userId !== req.user.id)
        return res.status(404).json({ error: "Contact not found" });
      if (!contact.email) return res.status(400).json({ error: "Contact does not have an email address" });
      const email = normalizeMarketingEmail(contact.email);
      await suppressMarketingIdentity({
        workspace:req.user.id,email,reason:"unsubscribe",
        source:"merchant_email_opt_out",scope:"email",
      });
      return res.json({suppressed:true});
    } catch {
      return res.status(503).json({error:"Unable to save email opt-out; no marketing email should be sent."});
    }
  });

  app.get("/api/marketing/sender-profiles", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!req.user?.id) return res.status(401).json({ error: "Authentication required" });
    try {
      const result = await db.execute(sql`SELECT mailbox_id,brand,postal_address,verified_at FROM marketing_sender_profiles WHERE workspace_user_id=${req.user.id}`);
      const mailboxes = (await listEmailMailboxes(req.user.id)).map(m => ({ id: m.id, email: m.emailAddress, primary: m.isPrimary }));
      const eligibility = await getOwnerMarketingEligibility(req);
      return res.json({ profiles: result.rows, mailboxes, eligibility });
    } catch { return res.status(503).json({ error: "Marketing sender setup is unavailable" }); }
  });
  app.put("/api/marketing/sender-profiles/:mailboxId", async (req, res) => {
    const ownerId = req.user?.id;
    if (!ownerId) return res.status(401).json({ error: "Authentication required" });
    const { brand, postalAddress, verified } = req.body || {};
    if (typeof brand !== "string" || brand.trim().length < 2 || brand.length > 120 || typeof postalAddress !== "string" || postalAddress.trim().length < 10 || postalAddress.length > 1000 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(brand + postalAddress) || verified !== true) {
      return res.status(400).json({ error: "Enter the sender business name and real physical mailing address, then confirm verification." });
    }
    try {
      const mailbox = await getEmailMailboxById(req.params.mailboxId);
      // Deliberately owner-only: an agent cannot attest for an independent sender.
      if (!mailbox || mailbox.workspaceUserId !== ownerId) return res.status(404).json({ error: "Sender not found" });
      await db.transaction(async tx => {
        await lockMarketingWorkspace(tx, ownerId);
        await tx.execute(sql`INSERT INTO marketing_sender_profiles (workspace_user_id,mailbox_id,brand,postal_address,verified_at,verified_by)
        VALUES (${ownerId},${mailbox.id},${brand.trim()},${postalAddress.trim()},now(),${ownerId})
        ON CONFLICT (workspace_user_id,mailbox_id) DO UPDATE SET brand=EXCLUDED.brand,postal_address=EXCLUDED.postal_address,verified_at=now(),verified_by=EXCLUDED.verified_by`);
      });
      return res.json({ saved: true });
    } catch { return res.status(503).json({ error: "Sender setup could not be saved" }); }
  });
}
