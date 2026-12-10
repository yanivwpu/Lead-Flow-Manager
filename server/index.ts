import path from "node:path";
import { getTrustedLanguageCountry } from "./languageCountry";
import { drainHttpGate, trackHttpHandlers, installDrainSignals, runtimeDrain, runScheduledWork } from "./runtimeDrain";
import { ensureInboundDedupSchema } from "./inboundDedup";
import { registerShopifyWebhookBodyParser } from "./shopifyWebhookBodyParser";
import { registerShopifyPrivacyAlertReceiver } from "./shopifyPrivacyAlertEmail";
import express, { type Request, Response, NextFunction } from "express";
import cookieParser from "cookie-parser";
import { csrfProtection } from "./csrfProtection";
import compression from "compression";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { serveVerifiedPublicBuildAssets } from "./publicBuildAssets";
import { createServer } from "http";
import { startNotificationScheduler } from "./notifications";
import { startInboxRequestTiming } from "./inboxRequestTiming";
import { setupAuth, registerAuthRoutes, authenticatePresenceRequest } from "./auth";
import { startCronJobs } from "./cron";
import { WebhookHandlers } from "./webhookHandlers";
import { setupPresenceServer } from "./presence";
import { registerChannelAdapters } from "./channelAdapters";
import { getQueue, isRedisUrlConfigured } from "./queue";
import { startInstagramDevPolling } from "./instagramPolling";
import oidcRouter from "./oidc";
import { storage } from "./storage";
import { db } from "../drizzle/db";
import { contacts, conversations } from "@shared/schema";
import { eq, and, inArray, sql, asc } from "drizzle-orm";
import { seedRealtorTemplate } from "./seedRealtorTemplate";
import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { ExpressAdapter } from "@bull-board/express";
import { getAppOrigin } from "./urlOrigins";
import { isEmailImageRequestPath } from "@shared/emailImagePolicy";
import { corsMiddleware } from "./corsMiddleware";
import { rateLimitMiddleware } from "./rateLimitMiddleware";
import { formatHttpAccessLog } from "@shared/safeLogRedaction";
import { requireAdmin as requireSalesAdmin } from "./adminAuth";
import { logGhlOAuthRecoveryAllowlistAtStartup } from "./ghlOAuthRecoveryStartup";
import { logMetaCredentialEncryptionBootDiag } from "./metaCredentialCrypto";

/** SaaS routes must run on APP_URL host (e.g. app.whachatcrm.com), not www marketing. */
function isSaaSPathname(pathname: string): boolean {
  return (
    pathname === "/app" ||
    pathname.startsWith("/app/") ||
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/agents/") ||
    /^\/public-(?:listings|agents|neighborhoods)-sitemap(?:-\d+)?\.xml$/.test(pathname)
  );
}

function primaryHost(host: string | undefined): string {
  if (!host) return "";
  return host.split(":")[0].toLowerCase();
}

/**
 * 301/302 cross-host redirects cause browsers to repeat the request as GET, dropping POST bodies
 * (e.g. login). API routes must use 307 so method and body are preserved to APP_URL.
 * @see https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/301
 */
function hostRedirectStatusForPathname(pathname: string): number {
  return pathname.startsWith("/api") ? 307 : 301;
}

console.log("ENV CHECK:", {
  DATABASE_URL: !!process.env.DATABASE_URL,
  STRIPE_KEY: !!process.env.STRIPE_SECRET_KEY,
  OPENAI: !!process.env.OPENAI_API_KEY,
  AI_INTEGRATIONS_OPENAI: !!process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
  REDIS: !!process.env.REDIS_URL,
  APP_URL: !!process.env.APP_URL
});

const metaAppSecretConfigured = !!(process.env.META_APP_SECRET || "").trim();
console.log("[Meta] Startup secret readiness", {
  metaAppSecretConfigured,
  metaClientSecretConfigured: !!(process.env.META_CLIENT_SECRET || "").trim(),
  facebookAppSecretConfigured: !!(process.env.FACEBOOK_APP_SECRET || "").trim(),
  fbAppSecretConfigured: !!(process.env.FB_APP_SECRET || "").trim(),
  instagramAppSecretConfigured: !!(process.env.INSTAGRAM_APP_SECRET || "").trim(),
});
console.log("[Meta] App env snapshot", {
  META_APP_ID: process.env.META_APP_ID ? { configured: true, last4: process.env.META_APP_ID.slice(-4) } : null,
  INSTAGRAM_APP_ID: process.env.INSTAGRAM_APP_ID
    ? { configured: true, last4: process.env.INSTAGRAM_APP_ID.slice(-4) }
    : null,
  railwayDeploymentId: process.env.RAILWAY_DEPLOYMENT_ID || null,
  railwayGitCommitSha: process.env.RAILWAY_GIT_COMMIT_SHA || process.env.RAILWAY_GIT_COMMIT || null,
});
logMetaCredentialEncryptionBootDiag(process.env, "web");

async function runStartupGhlCleanup() {
  const targetUserId = process.env.GHL_CLEANUP_USER_ID;
  if (!targetUserId) return;
  const mode = process.env.GHL_CLEANUP_MODE || 'no_messages';
  console.log(`[GHL Startup Cleanup] Running cleanup for user ${targetUserId}, mode=${mode}`);
  try {
    const userIntegrations = await storage.getIntegrations(targetUserId);
    const ghlIntegrations = userIntegrations.filter((i: any) => i.type === 'gohighlevel');
    let disabledCount = 0;
    for (const integration of ghlIntegrations) {
      await storage.updateIntegration(integration.id, { isActive: false });
      disabledCount++;
    }
    console.log(`[GHL Startup Cleanup] Disabled ${disabledCount} GHL integrations`);

    const allGhlContacts = await db
      .select({ id: contacts.id })
      .from(contacts)
      .where(and(eq(contacts.userId, targetUserId), eq(contacts.source, 'gohighlevel')));

    if (allGhlContacts.length === 0) {
      console.log(`[GHL Startup Cleanup] No GHL contacts found for user`);
      return;
    }

    const allGhlContactIds = allGhlContacts.map((c: any) => c.id);
    let toDeleteIds: string[] = [];

    if (mode === 'no_messages') {
      const convWithMessages = await db
        .select({ contactId: conversations.contactId })
        .from(conversations)
        .where(and(inArray(conversations.contactId, allGhlContactIds), eq(conversations.channel, 'gohighlevel')));
      const contactIdsWithConvs = new Set(convWithMessages.map((c: any) => c.contactId));
      toDeleteIds = allGhlContactIds.filter((id: string) => !contactIdsWithConvs.has(id));
    } else if (mode === 'all_ghl') {
      toDeleteIds = allGhlContactIds;
    }

    let deleted = 0;
    const BATCH = 500;
    for (let i = 0; i < toDeleteIds.length; i += BATCH) {
      const batch = toDeleteIds.slice(i, i + BATCH);
      await db.delete(contacts).where(inArray(contacts.id, batch));
      deleted += batch.length;
    }
    console.log(`[GHL Startup Cleanup] Deleted ${deleted} contacts (mode=${mode}), ${allGhlContacts.length - deleted} remain`);
  } catch (err) {
    console.error('[GHL Startup Cleanup] Error:', err);
  }
}

const app = express();
const httpServer = createServer(app);
app.use(drainHttpGate);
installDrainSignals(() => httpServer.close());

// CORS first: credentialed SPA fetches (www ↔ app) + localhost dev; OPTIONS must not be redirected.
app.use(corsMiddleware);

// Public, same-origin hint on both hosts. No session or request address is needed.
app.get("/api/language-country", (req, res) => {
  res.set("Cache-Control", "private, no-store");
  res.json({ country: getTrustedLanguageCountry(req.headers) });
});

// Host routing: apex / www must not serve OAuth or API under wrong host
app.use((req, res, next) => {
  if (req.method === "OPTIONS") {
    return next();
  }
  const host = primaryHost(req.headers.host);
  const pathname = req.path || "/";
  const target = `${getAppOrigin().replace(/\/+$/, "")}${req.originalUrl || req.url}`;

  // Serve email image proxy/inline on the viewing host so host-only session
  // cookies are sent. Apex/www 307 to APP_URL would change the request origin
  // and trip iframe img-src 'self' (and drop host-only cookies).
  if (isEmailImageRequestPath(pathname)) {
    return next();
  }
  if (host === "whachatcrm.com") {
    if (isSaaSPathname(pathname)) {
      return res.redirect(hostRedirectStatusForPathname(pathname), target);
    }
    return res.redirect(hostRedirectStatusForPathname(pathname), `https://www.whachatcrm.com${req.originalUrl || req.url}`);
  }

  // Public blog articles belong exclusively on the marketing host. Redirect
  // safe reads on app host to avoid duplicate discovery/canonical signals.
  // Do not affect app/API/webhook routes or non-idempotent requests.
  if (host === "app.whachatcrm.com" && (req.method === "GET" || req.method === "HEAD")
    && (pathname === "/blog" || pathname.startsWith("/blog/"))) {
    return res.redirect(301, `https://www.whachatcrm.com${req.originalUrl || req.url}`);
  }

  if (host === "www.whachatcrm.com" && isSaaSPathname(pathname)) {
    return res.redirect(hostRedirectStatusForPathname(pathname), target);
  }

  next();
});

// ─── Webhook-safe middleware ordering ───────────────────────────────────────
// Provider webhooks (Stripe, Meta, Shopify, Calendly) verify HMAC/signatures over the
// exact raw request bytes. They must bypass:
//   • compression — mutating the body breaks signature checks
//   • global JSON/urlencoded parsers — a second parse can empty req.body / req.rawBody
//   • rate limiting — providers retry bursts; blocking retries drops legitimate events
// See route-specific raw-body capture below and rateLimitMiddleware exclusions.

// Enable gzip compression for production responses (webhooks excluded).
// Brotli may additionally be applied by the hosting CDN/reverse proxy when configured.
const NO_COMPRESS_PATH_PREFIXES = [
  "/api/stripe/webhook",
  "/api/webhook/meta",
  "/api/shopify/webhooks",
  "/api/webhooks/calendly",
  "/api/webhooks/woocommerce",
  "/api/ext/webhook",
  "/api/ghl/webhook",
];

app.use(compression({
  filter: (req, res) => {
    const path = req.path || "";
    if (path.includes("/webhook") || NO_COMPRESS_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) {
      return false;
    }
    return compression.filter(req, res);
  },
  level: 6,
  threshold: 1024,
}));

// HTTP to HTTPS redirect for production (required for Google indexing)
app.use((req, res, next) => {
  const proto = req.headers['x-forwarded-proto'];
  if (proto === 'http' && process.env.NODE_ENV === 'production') {
    const host = req.headers.host || '';
    const pathname = req.path || "/";
    return res.redirect(hostRedirectStatusForPathname(pathname), `https://${host}${req.url}`);
  }
  next();
});

if (process.env.NODE_ENV === "production") {
  serveVerifiedPublicBuildAssets(app, path.resolve(__dirname, "public"));
}

// Stripe: express.raw preserves the exact body Buffer for stripe-signature verification.
app.post(
  '/api/stripe/webhook',
  express.raw({ type: 'application/json' }),
  async (req, res) => {
    const signature = req.headers['stripe-signature'];
    if (!signature) {
      return res.status(400).json({ error: 'Missing stripe-signature' });
    }

    try {
      const sig = Array.isArray(signature) ? signature[0] : signature;
      if (!Buffer.isBuffer(req.body)) {
        console.error('STRIPE WEBHOOK ERROR: req.body is not a Buffer');
        return res.status(500).json({ error: 'Webhook processing error' });
      }

      await WebhookHandlers.processWebhook(req.body as Buffer, sig);
      res.status(200).json({ received: true });
    } catch (error: any) {
      console.error('Webhook error:', error.message);
      res.status(400).json({ error: 'Webhook processing error' });
    }
  }
);

// Shopify: capture raw bytes in verify callback; HMAC checked via x-shopify-hmac-sha256.
registerShopifyWebhookBodyParser(app);

// Meta: capture raw bytes for X-Hub-Signature-256 (see verifyMetaWebhookSignature).
// MUST be registered before the global express.json() middleware.
app.use('/api/webhook/meta', express.json({
  verify: (req: any, _res, buf) => {
    req.rawBody = buf;
  }
}));

// Calendly: raw body + Calendly-Webhook-Signature HMAC (server/calendlyWebhook.ts).
app.use('/api/webhooks/calendly', express.json({
  type: "*/*",
  verify: (req: any, _res, buf) => {
    req.rawBody = buf;
  }
}));

app.use('/api/webhooks/woocommerce', express.json({
  type: "*/*",
  verify: (req: any, _res, buf) => {
    req.rawBody = buf;
  }
}));

// GHL Marketplace: capture exact raw bytes for X-GHL-Signature (Ed25519) / X-WH-Signature.
app.use('/api/ext/webhook', express.json({
  type: "*/*",
  verify: (req: any, _res, buf) => {
    req.rawBody = buf;
  }
}));
app.use('/api/ghl/webhook', express.json({
  type: "*/*",
  verify: (req: any, _res, buf) => {
    req.rawBody = buf;
  }
}));

// Do NOT run the global JSON parser on signature-verified webhook paths — a second parse can
// consume an already-read stream and replace req.body with {}, breaking HMAC + routing.
function skipGlobalBodyParser(path: string): boolean {
  return (
    path.startsWith("/api/webhook/meta") ||
    path.startsWith("/api/webhooks/calendly") ||
    path.startsWith("/api/webhooks/woocommerce") ||
    path === "/api/ext/webhook" ||
    path === "/api/ghl/webhook" ||
    path === "/api/growth-tools/prospect-import/csv/preview"
  );
}

registerShopifyPrivacyAlertReceiver(app);
// CSV preview is the only larger JSON body path; its payload is separately capped
// and validated to 512 KiB of user data by the Prospect Import parser.
app.use("/api/growth-tools/prospect-import/csv/preview", express.json({ limit: "2mb" }));
const globalJsonParser = express.json();
app.use((req: Request, _res: Response, next: NextFunction) => {
  if (skipGlobalBodyParser(req.path)) {
    return next();
  }
  return globalJsonParser(req, _res, next);
});
const globalUrlencodedParser = express.urlencoded({ extended: false });
app.use((req: Request, _res: Response, next: NextFunction) => {
  if (skipGlobalBodyParser(req.path)) {
    return next();
  }
  return globalUrlencodedParser(req, _res, next);
});
app.use(cookieParser());
// Protect cookie-backed unsafe requests before any subsequent route handler.
app.use(csrfProtection);

// OIDC provider for LeadConnector SSO (must be before auth middleware)
app.use(oidcRouter);

// Setup authentication
app.use(startInboxRequestTiming);
setupAuth(app);
const presenceServer = setupPresenceServer(httpServer, authenticatePresenceRequest);
runtimeDrain.register('presence', async () => {
  for (const client of presenceServer.clients) client.terminate();
  await new Promise<void>(resolve => presenceServer.close(() => resolve()));
});

// Conservative API rate limits for abuse-prone routes (Redis/Upstash when available).
// Webhook paths are excluded — see rateLimitMiddleware.ts and comments above.
app.use(rateLimitMiddleware);

const authDeployMarker =
  process.env.RAILWAY_GIT_COMMIT_SHA ||
  process.env.RAILWAY_GIT_COMMIT ||
  process.env.VERCEL_GIT_COMMIT_SHA ||
  process.env.GITHUB_SHA ||
  process.env.COMMIT_SHA ||
  "(no CI commit SHA — local or unset)";
console.log("[AUTH FIX DEPLOYED] raw email lookup active", { gitSha: authDeployMarker });

logGhlOAuthRecoveryAllowlistAtStartup("post-auth-deploy-marker");

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path.startsWith("/api/marketing/unsubscribe/") ? "/api/marketing/unsubscribe/:token" : req.path;

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      if (duration > 1000) {
        console.log(`[SLOW_API] ${req.method} ${path} ${duration}`);
      }

      const requestIdHeader = req.get("x-request-id") || req.get("x-correlation-id");
      log(
        formatHttpAccessLog({
          method: req.method,
          path,
          status: res.statusCode,
          durationMs: duration,
          requestId: requestIdHeader ? requestIdHeader.slice(0, 120) : null,
        }),
      );
    }
  });

  next();
});

(async () => {
  // Register authentication routes
  registerAuthRoutes(app);
  
  // Register channel adapters for unified inbox
  registerChannelAdapters();

  // Initialize BullMQ queue and Bull Board monitoring
  try {
    if (!isRedisUrlConfigured()) {
      throw new Error("REDIS_URL not configured");
    }
    const queue = getQueue();
    const serverAdapter = new ExpressAdapter();
    serverAdapter.setBasePath("/admin/queues");
    createBullBoard({
      queues: [new BullMQAdapter(queue)],
      serverAdapter,
    });
    app.use("/admin/queues", requireSalesAdmin, serverAdapter.getRouter());
    console.log("[Queue] Bull Board mounted at /admin/queues");

    // Admin endpoint: reprocess failed jobs
    app.post("/api/admin/queue/reprocess-failed", requireSalesAdmin, async (req, res) => {
      try {
        const failed = await queue.getFailed(0, 1000);
        let reprocessed = 0;
        for (const job of failed) {
          await job.retry();
          reprocessed++;
        }
        res.json({ success: true, reprocessed, total: failed.length });
      } catch (error: any) {
        console.error("[Queue] Failed to reprocess jobs:", error);
        res.status(500).json({ error: error.message });
      }
    });

    // Admin endpoint: get queue stats
    app.get("/api/admin/queue/stats", requireSalesAdmin, async (_req, res) => {
      try {
        const [waiting, active, completed, failed, delayed] = await Promise.all([
          queue.getWaitingCount(),
          queue.getActiveCount(),
          queue.getCompletedCount(),
          queue.getFailedCount(),
          queue.getDelayedCount(),
        ]);
        res.json({ waiting, active, completed, failed, delayed });
      } catch (error: any) {
        console.error("[Queue] Failed to get stats:", error);
        res.status(500).json({ error: error.message });
      }
    });

    // Admin endpoint: get failed jobs detail
    app.get("/api/admin/queue/failed", requireSalesAdmin, async (_req, res) => {
      try {
        const failed = await queue.getFailed(0, 100);
        const jobs = failed.map(job => ({
          id: job.id,
          data: job.data,
          failedReason: job.failedReason,
          attemptsMade: job.attemptsMade,
          timestamp: job.timestamp,
          finishedOn: job.finishedOn,
        }));
        res.json({ jobs, count: jobs.length });
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

    console.log("[Queue] Admin endpoints registered");
  } catch (queueErr) {
    console.error("[Queue] Failed to initialize queue (Redis may be unavailable):", queueErr);
  }
  
  await registerRoutes(httpServer, app);

  // Railway does not auto-apply migrations/*.sql. Additive IF NOT EXISTS patches must
  // land before workers or HTTP traffic SELECT contacts columns from shared/schema.
  const { applyStartupSchemaPatches } = await import("./startupSchemaPatches");
  const schemaPatches = await applyStartupSchemaPatches();
  if (!schemaPatches.whatsappAccountHealthPatchOk) {
    throw new Error("[StartupSchema] WhatsApp account health schema is unavailable");
  }
  await (await import("./customerRapportSchema")).ensureCustomerRapportSchema();
  if (schemaPatches.rgeProviderHealthPatchOk) {
    (await import("./rgeProviderHealth")).startRgeProviderHealthMonitoring();
  }
  if (process.env.RAILWAY_ENVIRONMENT_NAME === "qa") {
    await (await import("./rgeQaCustomerRapportAcceptance")).runRgeQaCustomerRapportAcceptance();
  }
  await (await import("./inboxCollaborationSchema")).ensureInboxCollaborationSchema();
  await (await import("./agentNetworkRoutes")).ensureAgentNetworkSchema();
  (await import("./inboxRealtimeBus")).startInboxRealtimeBus();
  try {
    const { backfillLegacyDefaultWidgetSettings } = await import("./widgetSettingsBackfill");
    await backfillLegacyDefaultWidgetSettings();
  } catch (backfillErr) {
    console.error("[WidgetSettingsBackfill] non-fatal failure", backfillErr);
  }
  if (!schemaPatches.contactsAutomationsPausedPatchOk) {
    throw new Error(
      "[StartupSchema] FATAL: contacts automations_paused columns are not ready (patch 0083)",
    );
  }
  if (!schemaPatches.shopifyShopTrialLedgerPatchOk) {
    throw new Error(
      "[StartupSchema] FATAL: Shopify shop trial ledger is not ready (patch 0084) — refusing to listen so OAuth cannot grant trials",
    );
  }
  if (!schemaPatches.seoIntelligencePatchOk) {
    throw new Error(
      "[StartupSchema] FATAL: SEO Intelligence tables are not ready (patches 0093–0102) — refusing to serve or schedule SEO automation",
    );
  }

  await ensureInboundDedupSchema(); // Fail closed before any worker can consume messages.
  // Background BullMQ worker — only when REDIS_URL is configured (local may omit Redis).
  if (isRedisUrlConfigured()) {
    void runScheduledWork('startup-import', () => import("./worker")
      .then((m) => m.startInboxWorker())
      .catch((err) => {
        console.error(
          "[Worker] Failed to start background worker:",
          err instanceof Error ? err.message : String(err),
        );
      }));
  } else if (process.env.NODE_ENV === "production") {
    console.error(
      "[Worker] REDIS_URL not configured — background worker disabled (unexpected in production)",
    );
  } else {
    console.warn("[Worker] REDIS_URL not configured — background worker disabled");
  }


  // Prospect bulk AI + KnowledgeScan are DB-polled (not Redis/BullMQ).
  // Production always starts them. Local Inbox debugging skips unless opted in —
  // REDIS_URL= does not gate these workers.
  const enableOptionalDbWorkers =
    process.env.NODE_ENV === "production" ||
    String(process.env.ENABLE_OPTIONAL_DB_WORKERS || "").trim() === "1";
  if (enableOptionalDbWorkers) {
    const { startProspectBulkAnalysisWorker } = await import(
      "./prospectImport/prospectBulkAnalysisWorker"
    );
    startProspectBulkAnalysisWorker();

    // AI Brain structured-knowledge extraction — one fetch plus one model call per source,
    // so it runs as a leased job rather than inside the scan request.
    const { startKnowledgeScanWorker } = await import("./websiteKnowledge/scanJobWorker");
    startKnowledgeScanWorker();
  } else {
    console.log(
      "[Workers] Skipping ProspectBulkAnalysis + KnowledgeScan in development (set ENABLE_OPTIONAL_DB_WORKERS=1 to enable).",
    );
  }

  // Seed Realtor Growth Engine template
  try {
    await seedRealtorTemplate();
  } catch (err) {
    console.error('[Seed] Failed to seed Realtor Growth Engine template:', err);
  }

  // One-time deduplication: merge contacts that share the same normalised WhatsApp/phone number.
  // Safe to run on every startup — no-ops immediately when no duplicates exist.
  try {
    const allContacts = await db.select().from(contacts);
    const groups = new Map<string, typeof allContacts>();
    for (const c of allContacts) {
      const raw = c.whatsappId || c.phone || '';
      if (!raw) continue;
      const digits = raw.replace(/\D/g, '');
      if (digits.length < 7) continue; // skip obviously non-phone values
      const key = `${c.userId}::${digits}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(c);
    }

    for (const [key, group] of groups.entries()) {
      if (group.length < 2) continue;

      // Count messages per contact
      const counts = await Promise.all(group.map(async (c) => {
        const rows = await db.execute(sql`
          SELECT COUNT(*) as cnt FROM messages m
          JOIN conversations cv ON m.conversation_id = cv.id
          WHERE cv.contact_id = ${c.id}
        `);
        return { contact: c, msgCount: Number((rows.rows[0] as any).cnt) };
      }));

      // Winner = most messages; tie-break: has whatsappId, then oldest
      counts.sort((a, b) => {
        if (b.msgCount !== a.msgCount) return b.msgCount - a.msgCount;
        if (a.contact.whatsappId && !b.contact.whatsappId) return -1;
        if (!a.contact.whatsappId && b.contact.whatsappId) return 1;
        return new Date(a.contact.createdAt!).getTime() - new Date(b.contact.createdAt!).getTime();
      });

      const winner = counts[0].contact;
      const losers = counts.slice(1).map(c => c.contact);
      const normalizedPhone = (winner.whatsappId || winner.phone || '').replace(/\D/g, '');

      const winnerConvs = await db.select().from(conversations)
        .where(and(eq(conversations.contactId, winner.id), eq(conversations.channel, 'whatsapp')))
        .orderBy(asc(conversations.createdAt)).limit(1);
      const winnerConv = winnerConvs[0] ?? null;

      for (const loser of losers) {
        const loserConvs = await db.select().from(conversations).where(eq(conversations.contactId, loser.id));
        for (const lc of loserConvs) {
          if (winnerConv) {
            await db.execute(sql`UPDATE messages SET conversation_id = ${winnerConv.id}, contact_id = ${winner.id} WHERE conversation_id = ${lc.id}`);
            await db.execute(sql`DELETE FROM conversations WHERE id = ${lc.id}`);
          } else {
            await db.execute(sql`UPDATE conversations SET contact_id = ${winner.id} WHERE id = ${lc.id}`);
            await db.execute(sql`UPDATE messages SET contact_id = ${winner.id} WHERE conversation_id = ${lc.id}`);
          }
        }
        await db.execute(sql`UPDATE activity_events SET contact_id = ${winner.id} WHERE contact_id = ${loser.id}`);
        await db.execute(sql`DELETE FROM contacts WHERE id = ${loser.id}`);
        console.log(`[Dedup] Merged duplicate contact ${loser.id} (${loser.name}) into ${winner.id} (${winner.name}) [${key}]`);
      }

      // Normalise winner phone/whatsapp_id to digits-only
      await db.execute(sql`UPDATE contacts SET phone = ${normalizedPhone}, whatsapp_id = ${normalizedPhone} WHERE id = ${winner.id}`);
    }
  } catch (dedupErr: any) {
    console.error('[Dedup] Contact deduplication error (non-fatal):', dedupErr.message);
  }

  // Start notification scheduler
  startNotificationScheduler();
  
  // Start cron jobs (trial check-in emails, Search Console sync, and post-sync SEO analysis).
  startCronJobs();

  // Legacy pilot switches remain independent. Public work requires explicit
  // merchant enrollment and fresh per-delivery authorization.
  { // Template worker also reconciles explicit public merchant enrollments.
    const { startShopifyTemplateReconciliation } = await import("./ecommerce/shopifyTemplateProvisioningRuntime");
    { const stop = startShopifyTemplateReconciliation(); if (stop) runtimeDrain.register("startShopifyTemplateReconciliation", stop); }
  }
  if (process.env.ECOMMERCE_POST_PURCHASE_PREP_ENABLED === 'true') {
    const { startPostPurchasePreparation } = await import("./ecommerce/postPurchaseRuntime");
    { const stop = startPostPurchasePreparation(); if (stop) runtimeDrain.register("startPostPurchasePreparation", stop); }
    const { startPostPurchaseDelivery } = await import("./ecommerce/postPurchaseDeliveryRuntime");
    { const stop = startPostPurchaseDelivery(); if (stop) runtimeDrain.register("startPostPurchaseDelivery", stop); }
  }
  if (process.env.ECOMMERCE_RECOVERY_AUTOPREP_ENABLED === 'true') {
    const { startCheckoutRecoveryAutoPreparation } = await import("./ecommerce/checkoutRecoveryAutoPreparationRuntime");
    { const stop = startCheckoutRecoveryAutoPreparation(); if (stop) runtimeDrain.register("startCheckoutRecoveryAutoPreparation", stop); }
  }
  if (process.env.ECOMMERCE_RECOVERY_WORKER_ENABLED === 'true') {
    const { startCheckoutRecoveryRuntime } = await import("./ecommerce/checkoutRecoveryWorkerRuntime");
    { const stop = startCheckoutRecoveryRuntime(); if (stop) runtimeDrain.register("startCheckoutRecoveryRuntime", stop); }
  }

  const { startMerchantAutomations } = await import("./ecommerce/merchantRuntime");
  { const stop = startMerchantAutomations(); if (stop) runtimeDrain.register("startMerchantAutomations", stop); }

  // Approved SEO proposals are claimed durably and can only create review-only GitHub PRs.
  const { startSeoGithubExecutionWorker } = await import("./seo/githubExecutionService");
  startSeoGithubExecutionWorker();

  // Dev-only fallback polling for Instagram DMs (when webhooks aren't delivering)
  startInstagramDevPolling();

  if (process.env.RAILWAY_ENVIRONMENT_NAME === "qa") {
    try {
      const { backfillQaShowingQualification } = await import("./rgeQaShowingQualificationBackfill");
      console.info("[RgeQaShowingQualification]", JSON.stringify(await backfillQaShowingQualification()));
    } catch {
      console.warn("[RgeQaShowingQualification] unavailable");
    }
  }

  // Start durable flow job worker (handles Wait/delay steps that survive restarts)
  const { startFlowJobWorker } = await import("./flowJobWorker");
  startFlowJobWorker();

  // Controlled Prospect Intelligence bulk outreach queue worker
  try {
    const { logEmailCryptoBootDiag } = await import("./emailChannel/credentials");
    logEmailCryptoBootDiag();
  } catch (err) {
    console.error("[EmailCryptoBoot] diagnostic failed (non-fatal):", err);
  }

  const { startProspectOutreachQueueWorker } = await import(
    "./prospectImport/prospectOutreachQueueWorker"
  );
  startProspectOutreachQueueWorker();

  // Prospect website enrichment (Phase 2 — post-approval only)
  const { startProspectEnrichmentWorker } = await import(
    "./prospectImport/prospectEnrichmentWorker"
  );
  startProspectEnrichmentWorker();

  // IndexNow: detect new/changed content and submit to search engines on startup.
  // Uses a persisted state snapshot to submit only newly added blog posts and
  // landing pages. Falls back to submitting all pages when no prior state exists
  // (first deploy or ephemeral production filesystem after re-deploy).
  // Runs only in production; in dev the state file persists so only genuine
  // new additions trigger submissions.
  if (process.env.NODE_ENV === "production") {
    setTimeout(() => {
      void runScheduledWork("startup-indexnow", async () => {
      try {
        const { detectAndSubmitNewContent } = await import("./indexNow");
        await detectAndSubmitNewContent();
      } catch (err: any) {
        console.error("[IndexNow] Startup content detection failed:", err.message);
      }
      });
    }, 10_000); // 10-second delay — lets server fully start before outbound requests
  }

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    res.status(status).json({ message });
    throw err;
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || "5000", 10);
  trackHttpHandlers((app as any)._router?.stack || []);
  httpServer.listen(
    {
      port,
      host: "0.0.0.0",
      reusePort: true,
    },
    () => {
      log(`serving on port ${port}`);
      const productionBuildGitSha =
        process.env.RAILWAY_GIT_COMMIT_SHA ||
        process.env.RAILWAY_GIT_COMMIT ||
        process.env.VERCEL_GIT_COMMIT_SHA ||
        process.env.GITHUB_SHA ||
        process.env.COMMIT_SHA ||
        "(unset)";
      console.log(
        `[ProductionBuildProbe] runtime_alive gitSha=${productionBuildGitSha} NODE_ENV=${process.env.NODE_ENV || "(unset)"}`,
      );
      logGhlOAuthRecoveryAllowlistAtStartup("http-listen");
      const appUrl = String(process.env.APP_URL || "").replace(/\/+$/, "");
      console.log(
        "[Meta Webhook] Meta App Dashboard callback URL must match:",
        `${appUrl || "(set APP_URL env)"}/api/webhook/meta`,
      );
      console.log(
        "[MarketingDemoCalendly] Register Calendly webhook (invitee.created) on the SAME account/org that owns each sales demo event:",
        `${appUrl || "(set APP_URL env)"}/api/webhooks/calendly/marketing-demo`,
      );
      runStartupGhlCleanup().catch(err => console.error('[GHL Startup Cleanup] Unhandled error:', err));
      void runScheduledWork('startup-import', () => import("./inventory/inventoryDevSeedAudit")
        .then(({ runInventoryDevSeedProductionAudit }) => runInventoryDevSeedProductionAudit())
        .catch((err) => console.error("[inventory-dev-seed] Startup audit failed:", err)));
      void runScheduledWork('startup-import', () => import("./shopifyWebhookHealth")
        .then(({ runShopifyWebhookStartupAudit }) => runShopifyWebhookStartupAudit())
        .catch((err) => console.error("[shopify-webhooks] Startup audit failed:", err)));

      setTimeout(() => {
        runScheduledWork("startup-backfills", async () => {
          try {
            console.log("[Backfill] Starting startup backfills...");
            const backfillResult = await (app as any).locals.runBackfills?.();
            console.log("[Backfill] Startup backfills completed");
            if (backfillResult?.trialExpirationEmailPatchOk) {
              const { startTrialExpirationEmailsAfterSchemaReady } = await import("./cron");
              await startTrialExpirationEmailsAfterSchemaReady();
            } else {
              console.error(
                "[Cron] Not enabling trial-expiration emails — schema patch 0080 did not succeed",
              );
            }
            if (backfillResult?.verificationReminderPatchOk) {
              const { enableVerificationRemindersAfterSchemaReady } = await import("./cron");
              await enableVerificationRemindersAfterSchemaReady();
            } else {
              console.error(
                "[Cron] Not enabling verification reminders — schema patches 0085/0086 did not succeed",
              );
            }
          } catch (err) {
            console.error("[Backfill] Startup backfills failed:", err);
          }
        }).catch((err) => console.error("[Backfill] Startup backfills failed:", err));
      }, 0);
    },
  );
})();
