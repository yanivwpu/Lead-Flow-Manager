import { runTrackedWork } from './runtimeDrain';
import { db } from "../drizzle/db";
import { users } from "@shared/schema";
import { and, eq, isNull, isNotNull, sql } from "drizzle-orm";
import { storage } from "./storage";
import { fetchShopifyShopOwnerEmailResult } from "./shopify";
import { captureCurrentShopifyOwnerEmail, withShopifyMailPrivacyFence } from "./shopifyContactService";
import {
  sendShopifyWelcomeEmail,
  sendShopifyActivationEmailDay5,
  sendShopifyActivationEmailDay10,
  sendShopifyGrowthEngineSetupEmail,
} from "./email";
import { getUserMessagingChannelStatusForEmails } from "./activationEmailService";
import { fullCalendarDaysSince } from "@shared/activationEmailEligibility";
import {
  chooseShopifyOnboardingSequenceAction,
  isShopifyInstallActiveForOnboarding,
  shouldProcessShopifyOnboardingUser,
  shopifyOnboardingStartAt,
  usableShopifyOwnerEmail,
} from "@shared/shopifyOnboardingEmailEligibility";
import { isShopifySyntheticMerchantEmail } from "@shared/shopifyBilling";

function firstName(name: string | null | undefined): string {
  return (name || "there").split(" ")[0] || "there";
}

const shopifyOnboardingSelect = {
  id: users.id,
  name: users.name,
  email: users.email,
  shopifyShop: users.shopifyShop,
  shopifyAccessToken: users.shopifyAccessToken,
  shopifyInstalledAt: users.shopifyInstalledAt,
  shopifySubscriptionStatus: users.shopifySubscriptionStatus,
  shopifyOwnerEmail: users.shopifyOwnerEmail,
  shopifyWelcomeEmailSentAt: users.shopifyWelcomeEmailSentAt,
  shopifyActivationEmailDay5SentAt: users.shopifyActivationEmailDay5SentAt,
  shopifyActivationEmailDay10SentAt: users.shopifyActivationEmailDay10SentAt,
  deletionRequestedAt: users.deletionRequestedAt,
};

type ShopifyOnboardingRow = {
  id: string;
  name: string;
  email: string;
  shopifyShop: string | null;
  shopifyAccessToken: string | null;
  shopifyInstalledAt: Date | null;
  shopifySubscriptionStatus: string | null;
  shopifyOwnerEmail: string | null;
  shopifyWelcomeEmailSentAt: Date | null;
  shopifyActivationEmailDay5SentAt: Date | null;
  shopifyActivationEmailDay10SentAt: Date | null;
  deletionRequestedAt: Date | null;
};

/**
 * Read only the current, owner-bound active Shopify connection. Never treat an
 * unavailable database read as proof that a merchant needs a reminder.
 */
async function merchantSetupStatus(userId: string, shop: string):
  Promise<{ engineActivated: boolean; catalogSynced: boolean } | null> {
  try {
    const result = await db.execute(sql`
      SELECT EXISTS (
        SELECT 1 FROM ecommerce_shopify_workspace_activations a
        JOIN integrations i ON i.id=a.installation_id
          AND i.user_id=a.account_id AND i.type='shopify' AND i.is_active IS TRUE
        WHERE a.account_id=${userId} AND a.shop=${shop}
      ) AS engine_activated,
      EXISTS (
        SELECT 1 FROM catalog_sources c
        JOIN integrations i ON i.id=c.integration_id
          AND i.user_id=c.user_id AND i.type='shopify' AND i.is_active IS TRUE
        WHERE c.user_id=${userId} AND c.shop=${shop}
          AND c.provider='shopify' AND c.initial_sync_completed_at IS NOT NULL
      ) AS catalog_synced
    `);
    if (result.rows.length !== 1) return null;
    return {
      engineActivated: result.rows[0].engine_activated === true,
      catalogSynced: result.rows[0].catalog_synced === true,
    };
  } catch {
    console.warn("[ShopifyOnboarding] setup_progress_unavailable");
    return null;
  }
}

async function markShopifyRemindersComplete(userId: string, shop: string): Promise<boolean> {
  return withShopifyMailPrivacyFence(userId, shop, async current => {
    const now = new Date();
    await db.update(users).set({
      shopifyActivationEmailDay5SentAt: now, shopifyActivationEmailDay10SentAt: now,
    }).where(eq(users.id, current.id));
    return true;
  });
}

export async function trySendShopifyWelcomeEmailForUser(user: {
  id: string;
  name: string;
  email?: string | null;
  shopifyShop?: string | null;
  shopifySubscriptionStatus?: string | null;
  shopifyOwnerEmail?: string | null;
  shopifyWelcomeEmailSentAt?: Date | string | null;
  deletionRequestedAt?: Date | string | null;
}): Promise<boolean> {
  if (!user.shopifyShop) return true;
  return withShopifyMailPrivacyFence(user.id, user.shopifyShop, async current => {
    if (current.shopifyWelcomeEmailSentAt) return true;
    const recipient = usableShopifyOwnerEmail(current.shopifyOwnerEmail);
    if (!recipient) return false;
    const sent = await sendShopifyWelcomeEmail(current.name, recipient, current.language);
    if (sent) await storage.updateUser(current.id, { shopifyWelcomeEmailSentAt: new Date() });
    return sent;
  });
}

async function maybeRefreshOwnerEmail(user: ShopifyOnboardingRow): Promise<string | null> {
  const existing = usableShopifyOwnerEmail(user.shopifyOwnerEmail);
  if (existing) return existing;
  if (!user.shopifyShop || !user.shopifyAccessToken) return null;
  if (!isShopifyInstallActiveForOnboarding(user)) return null;

  const result = await captureCurrentShopifyOwnerEmail({
    userId: user.id, shop: user.shopifyShop, accessToken: user.shopifyAccessToken,
  }, fetchShopifyShopOwnerEmailResult);
  return usableShopifyOwnerEmail(result.email);
}

export async function runShopifyOnboardingEmails(): Promise<{
  welcomeSent: number;
  day5Sent: number;
  day10Sent: number;
  markedComplete: number;
  errors: number;
}> {
 return runTrackedWork("server/shopifyOnboardingEmailService.ts:runShopifyOnboardingEmails", async () => {
  console.log("[Cron] Starting Shopify onboarding email job...");

  const now = new Date();
  let welcomeSent = 0;
  let day5Sent = 0;
  let day10Sent = 0;
  let markedComplete = 0;
  let errors = 0;

  try {
    const pendingWelcome = await db
      .select(shopifyOnboardingSelect)
      .from(users)
      .where(and(isNotNull(users.shopifyShop), isNull(users.shopifyWelcomeEmailSentAt)));

    const pendingDay5 = await db
      .select(shopifyOnboardingSelect)
      .from(users)
      .where(
        and(isNotNull(users.shopifyShop), isNull(users.shopifyActivationEmailDay5SentAt)),
      );

    const pendingDay10 = await db
      .select(shopifyOnboardingSelect)
      .from(users)
      .where(
        and(isNotNull(users.shopifyShop), isNull(users.shopifyActivationEmailDay10SentAt)),
      );

    const seen = new Set<string>();
    const uniqueCandidates = [...pendingWelcome, ...pendingDay5, ...pendingDay10].filter((u) => {
      if (seen.has(u.id)) return false;
      seen.add(u.id);
      return true;
    });

    console.log(`[Cron] Checking ${uniqueCandidates.length} Shopify users for onboarding emails`);

    for (const user of uniqueCandidates) {
      if (!shouldProcessShopifyOnboardingUser(user)) continue;
      if (isShopifySyntheticMerchantEmail(user.shopifyOwnerEmail)) continue;

      const ownerEmail =
        usableShopifyOwnerEmail(user.shopifyOwnerEmail) ||
        (await maybeRefreshOwnerEmail(user));
      const hasUsableOwnerEmail = !!ownerEmail;

      const start = shopifyOnboardingStartAt(user);
      const days = start ? fullCalendarDaysSince(start, now) : 0;
      const channels = await getUserMessagingChannelStatusForEmails(user.id);
      // Previously, any channel finished the Shopify sequence even when the
      // Growth Engine was inactive or the merchant never synced products.
      const setup = channels.hasAnyMessagingChannel && user.shopifyShop
        ? await merchantSetupStatus(user.id, user.shopifyShop)
        : null;
      // Fail closed: do not send or mark a new reminder if the progress read
      // required for a connected-channel merchant is unavailable.
      if (channels.hasAnyMessagingChannel && !setup) continue;
      const choice = chooseShopifyOnboardingSequenceAction({
        welcomeSent: !!user.shopifyWelcomeEmailSentAt,
        day5Sent: !!user.shopifyActivationEmailDay5SentAt,
        day10Sent: !!user.shopifyActivationEmailDay10SentAt,
        daysSinceInstall: days,
        hasQualifyingChannel: channels.hasAnyMessagingChannel,
        hasUsableOwnerEmail,
        ...(setup || {}),
      });

      if (choice.action === "none") continue;

      if (choice.action === "mark_complete") {
        if (await markShopifyRemindersComplete(user.id, user.shopifyShop!)) markedComplete++;
        continue;
      }

      if (!ownerEmail) continue;

      if (choice.action === "welcome") {
        try {
          const alreadySent = !!user.shopifyWelcomeEmailSentAt;
          const ok = await trySendShopifyWelcomeEmailForUser({
            ...user,
            shopifyOwnerEmail: ownerEmail,
          });
          if (ok && !alreadySent) welcomeSent++;
          else if (!ok) errors++;
        } catch (err) {
          errors++;
          console.error("[ShopifyContact] onboarding_email_delivery_failed");
        }
        continue;
      }

      if (choice.action === "day5") {
        try {
          const ok = await withShopifyMailPrivacyFence(user.id, user.shopifyShop!, async current => {
            if (current.shopifyActivationEmailDay5SentAt) return true;
            const recipient = usableShopifyOwnerEmail(current.shopifyOwnerEmail);
            if (!recipient) return false;
            const sent = choice.setupStep
              ? await sendShopifyGrowthEngineSetupEmail(firstName(current.name), recipient, 5, choice.setupStep, current.language)
              : await sendShopifyActivationEmailDay5(firstName(current.name), recipient, current.language);
            if (sent) await db.update(users).set({ shopifyActivationEmailDay5SentAt: now }).where(eq(users.id, current.id));
            return sent;
          });
          if (ok) day5Sent++; else errors++;
        } catch (err) {
          errors++;
          console.error("[ShopifyContact] onboarding_email_delivery_failed");
        }
        continue;
      }

      if (choice.action === "day10") {
        try {
          const ok = await withShopifyMailPrivacyFence(user.id, user.shopifyShop!, async current => {
            if (current.shopifyActivationEmailDay10SentAt) return true;
            const recipient = usableShopifyOwnerEmail(current.shopifyOwnerEmail);
            if (!recipient) return false;
            const sent = choice.setupStep
              ? await sendShopifyGrowthEngineSetupEmail(firstName(current.name), recipient, 10, choice.setupStep, current.language)
              : await sendShopifyActivationEmailDay10(firstName(current.name), recipient, current.language);
            if (sent) await db.update(users).set({
              shopifyActivationEmailDay10SentAt: now,
              ...(choice.alsoCompleteDay5 ? { shopifyActivationEmailDay5SentAt: now } : {}),
            }).where(eq(users.id, current.id));
            return sent;
          });
          if (ok) day10Sent++; else errors++;
        } catch (err) {
          errors++;
          console.error("[ShopifyContact] onboarding_email_delivery_failed");
        }
      }
    }

    console.log(
      `[Cron] Shopify onboarding emails complete: welcome=${welcomeSent}, day5=${day5Sent}, day10=${day10Sent}, markedComplete=${markedComplete}, errors=${errors}`,
    );
    return { welcomeSent, day5Sent, day10Sent, markedComplete, errors };
  } catch (error) {
    console.error("[ShopifyContact] onboarding_email_job_failed");
    throw error;
  }

 });
}
