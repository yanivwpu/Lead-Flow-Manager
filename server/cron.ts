import { reveal } from "./channelSecrets";
import { runWhatsAppHealthNotifications } from "./whatsappHealthNotifications";
import { runWhatsAppAccountHealthCheck } from "./whatsappAccountHealth";
import { runTrackedWork, runtimeDrain, runScheduledWork } from './runtimeDrain';
import { runShopifyOfflineTokenTick } from './shopifyOfflineTokenMaintenance';
import { runShopifyCustomerEffectsTick } from "./shopifyCustomerEffects";
import { runShopifyPrivacyTick } from "./shopifyExternalErasure";
import { db } from '../drizzle/db';
import { users, chats, contacts, templateEntitlements, channelSettings } from '@shared/schema';
import { eq, and, lte, gte, isNotNull, or, desc, ne, inArray, sql } from 'drizzle-orm';
import { sendDailyHotListEmail, type HotLeadEntry } from './email';
import { EMAIL_INBOX_IDENTITY_SOURCE } from '@shared/contactCrmVisibility';
import { runActivationEmails } from './activationEmailService';
import { runShopifyOnboardingEmails } from './shopifyOnboardingEmailService';
import { runTrialExpirationEmails } from './trialExpirationEmailService';
import { runVerificationReminders } from './verificationReminderService';
import { loadVerificationReminderRolloutActiveAfter } from './verificationReminderRollout';
import { runCampaignSchedulerTick } from './campaignExecution';
import { EMAIL_POLL_FALLBACK_INTERVAL_MS } from './emailChannel/gmailPushConfig';
import { isWithinScheduledSeoRecoveryWindow, SEO_SCHEDULED_HEARTBEAT_MINUTES } from './seo/scheduledPolicy';

const GRAPH = "https://graph.facebook.com/v19.0";

// ─── Meta Webhook Auto-Heal ───────────────────────────────────────────────────
// Runs every hour. For every connected Facebook / Instagram channel, verifies
// that the page is still subscribed to the "messages" field.  If not, it
// re-subscribes automatically so inbound messages keep flowing.
export async function runMetaWebhookHealthCheck(): Promise<{ checked: number; repaired: number; errors: number }> {
 return runTrackedWork("server/cron.ts:runMetaWebhookHealthCheck", async () => {
  console.log('[WebhookHealth] Starting Meta webhook health check...');
  let checked = 0;
  let repaired = 0;
  let errors = 0;

  try {
    // Find all connected Facebook / Instagram channel settings
    const metaSettings = await db
      .select()
      .from(channelSettings)
      .where(
        and(
          eq(channelSettings.isConnected, true),
          inArray(channelSettings.channel, ['facebook', 'instagram'])
        )
      );

    console.log(`[WebhookHealth] Found ${metaSettings.length} connected Meta channel(s) to check`);

    for (const setting of metaSettings) {
      const cfg = reveal(setting).config as any;
      if(cfg?.method==="instagram_login")continue;
      const pageId: string | undefined = cfg?.pageId;
      const accessToken: string | undefined = cfg?.accessToken;

      if (!pageId || !accessToken) {
        console.warn(`[WebhookHealth] Skipping userId=${setting.userId} channel=${setting.channel} — missing pageId or accessToken`);
        continue;
      }

      checked++;

      try {
        // 1. Check current subscription
        const checkResp = await fetch(
          `${GRAPH}/${pageId}/subscribed_apps?access_token=${encodeURIComponent(accessToken)}`
        );
        if (!checkResp.ok) {
          console.warn(`[WebhookHealth] GET subscribed_apps failed for pageId=${pageId} — HTTP ${checkResp.status}`);
          errors++;
          continue;
        }
        const checkData = (await checkResp.json()) as any;
        const existingSubs: any[] = checkData?.data ?? [];
        const existingFields: string[] = existingSubs.flatMap((s: any) => s.subscribed_fields ?? []);

        const hasMessages = existingFields.includes('messages');
        console.log(`[WebhookHealth] pageId=${pageId} channel=${setting.channel} subscribed_fields=[${existingFields.join(',')}] hasMessages=${hasMessages}`);

        if (hasMessages) {
          // Subscription is healthy — nothing to do
          continue;
        }

        // 2. Missing "messages" — auto-resubscribe
        console.log(`[WebhookHealth] ⚠ pageId=${pageId} missing "messages" subscription — auto-repairing...`);
        const subResp = await fetch(`${GRAPH}/${pageId}/subscribed_apps`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `subscribed_fields=messages&access_token=${encodeURIComponent(accessToken)}`,
        });
        const subData = (await subResp.json()) as any;

        if (subResp.ok && subData?.success === true) {
          repaired++;
          console.log(`[WebhookHealth] ✓ Auto-repaired webhook for pageId=${pageId} (userId=${setting.userId})`);
        } else {
          errors++;
          console.error(`[WebhookHealth] ✗ Auto-repair failed for pageId=${pageId} — ${subData?.error?.message ?? 'unknown error'}`);
        }
      } catch (pageErr) {
        errors++;
        console.error(`[WebhookHealth] Error checking pageId=${pageId}:`, pageErr);
      }
    }

    console.log(`[WebhookHealth] Done — checked=${checked} repaired=${repaired} errors=${errors}`);
    return { checked, repaired, errors };
  } catch (err) {
    console.error('[WebhookHealth] Fatal error in webhook health check:', err);
    throw err;
  }

 });
}

let trialExpirationEmailsAllowed = false;
let verificationRemindersAllowed = false;

/** Mark trial_status expired, then send Day 14 expiration email if still on Free. */
export async function runTrialExpirySync(): Promise<number> {
 return runTrackedWork("server/cron.ts:runTrialExpirySync", async () => {
  try {
    const result = await db.execute(sql`
      UPDATE users SET trial_status = 'expired'
      WHERE trial_ends_at IS NOT NULL
        AND trial_ends_at <= NOW()
        AND (trial_status IS NULL OR trial_status = 'active')
    `);
    const n = Number((result as any).rowCount ?? 0);
    if (n > 0) console.log(`[Cron] Trial expiry sync: ${n} user(s) marked expired`);
    return n;
  } catch (e) {
    console.error('[Cron] Trial expiry sync failed:', e);
    return 0;
  }

 });
}

async function runTrialExpiryThenExpirationEmails(): Promise<void> {
 return runTrackedWork("server/cron.ts:runTrialExpiryThenExpirationEmails", async () => {
  await runTrialExpirySync();
  if (!trialExpirationEmailsAllowed) {
    console.log(
      "[Cron] Trial-expiration emails deferred until schema patch 0080 (column + historical backfill) completes",
    );
    return;
  }
  await runTrialExpirationEmails();

 });
}

async function runVerificationRemindersIfAllowed(): Promise<void> {
 return runTrackedWork("server/cron.ts:runVerificationRemindersIfAllowed", async () => {
  if (!verificationRemindersAllowed) {
    console.log(
      "[Cron] Verification reminders deferred until schema patches 0085/0086 and a valid rollout boundary are ready",
    );
    return;
  }
  await runVerificationReminders();

 });
}

async function runHourlyAccountEmailJobs(): Promise<void> {
 return runTrackedWork("server/cron.ts:runHourlyAccountEmailJobs", async () => {
  await runTrialExpiryThenExpirationEmails();
  await runVerificationRemindersIfAllowed();

 });
}

/** Enable Day 14 mail only after patch 0080 has added the column and backfilled expired trials. */
export async function startTrialExpirationEmailsAfterSchemaReady(): Promise<void> {
  trialExpirationEmailsAllowed = true;
  await runTrialExpiryThenExpirationEmails();
}

/** Enable 24h verification reminders after patches 0085/0086. Hourly only — never on deploy/startup. */
export async function enableVerificationRemindersAfterSchemaReady(): Promise<void> {
  const boundary = await loadVerificationReminderRolloutActiveAfter();
  if (!boundary) {
    verificationRemindersAllowed = false;
    console.error(
      "[Cron] Not enabling verification reminders — rollout boundary missing or invalid (fail-closed)",
    );
    return;
  }
  verificationRemindersAllowed = true;
  console.log(
    `[Cron] Verification reminders enabled (hourly only; not run on deploy); rollout active_after=${boundary.toISOString()}`,
  );
}

export async function runTrialCheckinEmails(): Promise<{ sent: number; errors: number }> {
 return runTrackedWork("server/cron.ts:runTrialCheckinEmails", async () => {
  const result = await runActivationEmails();
  const shopify = await runShopifyOnboardingEmails();
  return {
    sent:
      result.welcomeSent +
      result.day5Sent +
      result.day10Sent +
      shopify.welcomeSent +
      shopify.day5Sent +
      shopify.day10Sent,
    errors: result.errors + shopify.errors,
  };

 });
}

export { runActivationEmails } from './activationEmailService';

export async function runDailyHotListEmails(): Promise<{ sent: number; errors: number }> {
 return runTrackedWork("server/cron.ts:runDailyHotListEmails", async () => {
  console.log('[Cron] Starting daily hot list email job...');

  let sent = 0;
  let errors = 0;

  try {
    const installedEntitlements = await db
      .select({
        userId: templateEntitlements.userId,
      })
      .from(templateEntitlements)
      .where(
        and(
          eq(templateEntitlements.templateId, 'realtor-growth-engine'),
          eq(templateEntitlements.status, 'installed')
        )
      );

    console.log(`[Cron/HotList] Found ${installedEntitlements.length} users with active Growth Engine`);

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    for (const ent of installedEntitlements) {
      try {
        const user = await db.query.users.findFirst({
          where: eq(users.id, ent.userId),
        });
        if (!user) continue;

        // Phase E Step 1: query contacts (authoritative CRM source) instead of chats.
        // LEFT JOIN to chats on whatsappPhone = whatsappId to fetch lastMessage and
        // chatId for the email link without a separate N+1 lookup.
        const hotLeads = await db
          .select({
            contactId: contacts.id,
            name: contacts.name,
            pipelineStage: contacts.pipelineStage,
            phone: contacts.phone,
            whatsappId: contacts.whatsappId,
            chatId: chats.id,
            lastMessage: chats.lastMessage,
          })
          .from(contacts)
          .leftJoin(
            chats,
            and(
              eq(chats.userId, contacts.userId),
              eq(chats.whatsappPhone, contacts.whatsappId)
            )
          )
          .where(
            and(
              eq(contacts.userId, ent.userId),
              eq(contacts.tag, 'Hot'),
              ne(contacts.source, EMAIL_INBOX_IDENTITY_SOURCE),
              ne(contacts.pipelineStage, 'Closed'),
              ne(contacts.pipelineStage, 'Unqualified')
            )
          )
          .orderBy(desc(contacts.updatedAt))
          .limit(5);

        const leads: HotLeadEntry[] = hotLeads.map(row => ({
          name: row.name,
          score: 80,
          lastMessage: row.lastMessage || '',
          pipelineStage: row.pipelineStage,
          phone: row.phone || row.whatsappId || '',
          // Fall back to contactId if no matching chat exists yet
          chatId: row.chatId || row.contactId,
        }));

        const success = await sendDailyHotListEmail(user.email, user.name, leads);

        if (success) {
          sent++;
          console.log(`[Cron/HotList] ✓ Sent hot list to ${user.email} (${leads.length} leads)`);
        } else {
          errors++;
          console.log(`[Cron/HotList] ✗ Failed to send to ${user.email}`);
        }
      } catch (userErr) {
        errors++;
        console.error(`[Cron/HotList] Error processing user ${ent.userId}:`, userErr);
      }
    }

    console.log(`[Cron/HotList] Completed: ${sent} emails sent, ${errors} errors`);
    return { sent, errors };
  } catch (error) {
    console.error('[Cron/HotList] Error in daily hot list job:', error);
    throw error;
  }

 });
}

let cronInterval: NodeJS.Timeout | null = null;
let startupHealthTimer: NodeJS.Timeout | null = null;
let whatsappHealthScanRunning = false;

async function scheduleWhatsAppHealthScan() {
  if (whatsappHealthScanRunning) return;
  whatsappHealthScanRunning = true;
  try {
    await runScheduledWork("whatsapp-account-health", runWhatsAppAccountHealthCheck);
    if(process.env.INSTAGRAM_DIRECT_LOGIN_ENABLED==="true"){
      const {refreshDueInstagram}=await import("./instagramDirect");
      await runScheduledWork("instagram-token-refresh",refreshDueInstagram);
    }
  } catch {
    console.error("[WhatsApp Health] Scheduled check failed");
  } finally {
    whatsappHealthScanRunning = false;
  }
}
let hotListRanToday = false;
let lastWebhookHealthHour = -1;

let lastInventoryReconcileHour = -1;
let lastCalendlyPollMinute = -1;
let lastEmailPollAtMs = 0;
let emailPollInFlight = false;
let lastGmailWatchRenewalDay = "";

export function startCronJobs() {
  if (runtimeDrain.isDraining) return;
  runtimeDrain.register('cron', stopCronJobs);
  console.log('[Cron] Starting cron scheduler...');
  void runShopifyCustomerEffectsTick();

  // Activation emails run only on the daily schedule (14:00 UTC) — not on deploy/startup,
  // to avoid blasting legacy users when new sequence flags are introduced.
  // Trial-expiration mail waits for schema patch 0080 (column + historical backfill)
  // before the first scan; startup here only syncs trial_status.
  // Verification reminders wait for schema patch 0085 and run hourly only — never on deploy.
  runTrialExpirySync().catch(err => console.error('[Cron] Trial expiry sync error:', err));

  // Run webhook health check once at startup (after 30 s to let DB settle)
  startupHealthTimer = setTimeout(() => {
    startupHealthTimer = null;
    if (runtimeDrain.isDraining) return;
    void scheduleWhatsAppHealthScan();
    runMetaWebhookHealthCheck().catch(err => console.error('[WebhookHealth] Startup check error:', err));
  }, 30_000);
  
  cronInterval = setInterval(() => {
    if (runtimeDrain.isDraining) return;
    void runShopifyOfflineTokenTick();
    void runShopifyPrivacyTick();
    void runShopifyCustomerEffectsTick();
    const now = new Date();
    void runScheduledWork("whatsapp-health-notifications", runWhatsAppHealthNotifications)
      .catch(() => console.error("[WhatsApp Health] Notification processing failed"));
    const utcHour = now.getUTCHours();
    const utcMin  = now.getUTCMinutes();

    // Read-only Search Console import, once daily. Never edits public content.
    const seoDay = now.toISOString().slice(0, 10);
    if (isWithinScheduledSeoRecoveryWindow(now)) {
      runScheduledWork("seo-scheduled", async () => {
        const [claims, service] = await Promise.all([import("./seo/scheduledSync"), import("./seo/seoService")]);
        let claim;
        try {
          claim = await claims.claimScheduledSeoSync(seoDay, now);
        } catch (error) {
          throw error;
        }
        if (!claim) return;
        const heartbeat = setInterval(() => {
          claims.renewScheduledSeoSyncLease(claim).catch((error) => console.error("[SEO Sync] lease heartbeat failed:", error));
        }, SEO_SCHEDULED_HEARTBEAT_MINUTES * 60_000);
        try {
          let result;
          try {
            result = await service.runSeoSync("scheduled", now);
          } catch (error) {
            const message = error instanceof Error ? error.message : "Scheduled SEO sync failed";
            const errorCode = (error as { code?: string }).code;
            if (errorCode !== "LEASE_LOST") {
              try { await claims.finishScheduledSeoSync(claim, "failed", message, errorCode); }
              catch (claimError) { console.error("[SEO Sync] failed to persist scheduled failure disposition:", claimError); }
            }
            console.error("[SEO Sync] scheduled import error (bounded database retry policy applies):", error);
            return;
          }
          try { await claims.finishScheduledSeoSync(claim, result.status, result.diagnostic, result.errorCode); }
          catch (claimError) { console.error("[SEO Sync] import result persisted but scheduled-claim cleanup failed; it will not be re-imported:", claimError); }
          if (result.status === "success") {
            const { runAnalysisAfterSuccessfulScheduledSync } = await import("./seo/scheduledAnalysis");
            await runAnalysisAfterSuccessfulScheduledSync(result, seoDay);
          }
        } finally {
          clearInterval(heartbeat);
        }
      }).catch((err) => console.error("[SEO Sync] scheduled claim error:", err));
    }

    if (utcHour === 14 && utcMin === 0) {
      runTrialCheckinEmails().catch(err => console.error('[Cron] Scheduled run error:', err));
    }

    if (utcMin === 0) {
      runHourlyAccountEmailJobs().catch(err => console.error('[Cron] Trial expiry sync error:', err));
    }

    if (utcHour === 13 && utcMin === 0 && !hotListRanToday) {
      hotListRanToday = true;
      runDailyHotListEmails().catch(err => console.error('[Cron/HotList] Scheduled run error:', err));
    }

    if (utcHour === 0 && utcMin === 0) {
      hotListRanToday = false;
    }

    // Webhook health check — once per hour on the hour
    if (utcMin === 0 && utcHour !== lastWebhookHealthHour) {
      lastWebhookHealthHour = utcHour;
      runMetaWebhookHealthCheck().catch(err => console.error('[WebhookHealth] Hourly check error:', err));
      void scheduleWhatsAppHealthScan();
    }

    void runScheduledWork("cron-import", () => import("./inventory/googleSheetsSync")
      .then(({ runSheetsInventoryTick }) => runSheetsInventoryTick())
      .catch(() => console.error("[sheets-sync] scheduler failed")));

    // Inventory reconciliation — every 6 hours at :30 UTC
    if (utcMin === 30 && utcHour % 6 === 0 && utcHour !== lastInventoryReconcileHour) {
      lastInventoryReconcileHour = utcHour;
      void runScheduledWork('cron-import', () => import("./inventory/inventorySyncService")
        .then(({ runInventoryReconciliationCron }) => runInventoryReconciliationCron())
        .catch((err) => console.error("[inventory-reconcile] cron error:", err)));
    }

    runCampaignSchedulerTick(40).catch((err) =>
      console.error('[CampaignScheduler] tick error:', err)
    );

    void runScheduledWork('cron-import', () => import("./demoAssignmentService")
      .then(({ processExpiredDemoAcceptances }) => processExpiredDemoAcceptances())
      .catch((err) => console.error("[DemoAssignment] cron error:", err)));

    // Calendly polling fallback — every 10 minutes for integrations without webhooks
    if (utcMin % 10 === 5 && utcMin !== lastCalendlyPollMinute) {
      lastCalendlyPollMinute = utcMin;
      void runScheduledWork('cron-import', () => import("./calendlySyncService")
        .then(({ runCalendlyPollingCron }) => runCalendlyPollingCron())
        .catch((err) => console.error("[CalendlyPoll] cron error:", err)));
      // Marketing website demo bookings use a separate Calendly account flow.
      // Read-only API polling also works on Calendly Free (no webhooks required).
      void runScheduledWork('cron-import', () => import("./marketingDemoCalendlyPoll")
        .then(({ pollMarketingDemoCalendlyBookings }) => pollMarketingDemoCalendlyBookings())
        .catch((err) => console.error("[MarketingDemoCalendlyPoll] cron error:", err)));
    }

    // Native email Gmail incremental sync — elapsed-time fallback (default 10 min).
    // Push is primary; polling is reconciliation. Shared mailbox lock coalesces with push.
    {
      const nowMs = Date.now();
      if (
        !emailPollInFlight &&
        (lastEmailPollAtMs === 0 || nowMs - lastEmailPollAtMs >= EMAIL_POLL_FALLBACK_INTERVAL_MS)
      ) {
        emailPollInFlight = true;
        lastEmailPollAtMs = nowMs;
        void runScheduledWork('cron-import', () => import("./emailChannel/syncService")
          .then(({ runEmailPollingCron }) => runEmailPollingCron())
          .catch((err) => console.error("[EmailPoll] cron error:", err))
          .finally(() => {
            emailPollInFlight = false;
          }));
      }
    }

    // Gmail users.watch renewal — at least daily (UTC day change or first tick)
    {
      const dayKey = `${now.getUTCFullYear()}-${now.getUTCMonth()}-${now.getUTCDate()}`;
      if (dayKey !== lastGmailWatchRenewalDay && utcHour === 3 && utcMin === 15) {
        lastGmailWatchRenewalDay = dayKey;
        void runScheduledWork('cron-import', () => import("./emailChannel/gmailWatch")
          .then(({ runGmailWatchRenewalCron }) => runGmailWatchRenewalCron())
          .catch((err) => console.error("[GmailWatch] renewal cron error:", err)));
      }
    }
  }, 60000);
  
  // Soft-warn once if Pub/Sub is not configured (polling still works).
  void runScheduledWork('cron-import', () => import("./emailChannel/gmailPushConfig").then(({ resolveGmailPubSubConfig, logGmailWatchEvent }) => {
    const cfg = resolveGmailPubSubConfig();
    if (!cfg.configured) {
      logGmailWatchEvent("backfill_skipped_not_configured", { reason: cfg.reason, phase: "cron_start" });
    } else {
      // One deferred backfill for existing mailboxes (metadata-gated; skips active non-expiring).
      setTimeout(() => {
        import("./emailChannel/gmailWatch")
          .then(({ runGmailWatchRenewalCron }) => runGmailWatchRenewalCron())
          .catch((err) => console.error("[GmailWatch] startup backfill error:", err));
      }, 45_000);
    }
  }));

  console.log('[Cron] Cron scheduler started (activation emails: 10 AM EST, hot list: 9 AM EST, webhook health: hourly)');
}

export function stopCronJobs() {
  if (startupHealthTimer) clearTimeout(startupHealthTimer);
  startupHealthTimer = null;
  if (cronInterval) {
    clearInterval(cronInterval);
    cronInterval = null;
    console.log('[Cron] Cron scheduler stopped');
  }
}
