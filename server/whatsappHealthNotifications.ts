import { sql } from "drizzle-orm";
import { db } from "../drizzle/db";
import { renderWhatsAppHealthEmail } from "@shared/whatsappHealthEmail";
import { sendEmailDetailed, WHACHATCRM_SUPPORT_EMAIL, type EmailDispatchResult } from "./email";
import { withShopifyMailPrivacyFence } from "./shopifyContactService";
import { isShopifySyntheticMerchantEmail, sanitizeShopifyOwnerEmail } from "@shared/shopifyBilling";
import { publicWhatsAppHealth, readWhatsAppHealth, whatsappHealthMonitoringEnabled } from "./whatsappAccountHealth";

type Notification = {
  id: string;
  kind: string;
  attempts: number;
  email: string;
  user_id: string;
  shopify_shop: string | null;
  changed_at: string;
  language: string | null;
  current: boolean;
};

export async function runWhatsAppHealthNotifications() {
  if (!whatsappHealthMonitoringEnabled() || process.env.NODE_ENV !== "production" || process.env.WHATSAPP_HEALTH_EMAILS_ENABLED !== "true") return;
  for (let index = 0; index < 10; index++) {
    const claimed = await db.execute<Notification>(sql`
      WITH candidate AS (
        SELECT id FROM whatsapp_health_notifications
        WHERE status = 'pending' AND verified_evidence IS TRUE AND next_attempt_at <= now()
        ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED
      ), claimed AS (
        UPDATE whatsapp_health_notifications n
        SET attempts = attempts + 1, next_attempt_at = now() + interval '5 minutes',
            first_attempt_at = COALESCE(first_attempt_at, CASE WHEN attempts > 0 THEN created_at ELSE now() END)
        FROM candidate WHERE n.id = candidate.id
        RETURNING n.*
      )
      SELECT n.id, n.kind, n.attempts, n.user_id, n.changed_at, u.email, u.language, u.shopify_shop,
        (u.meta_connected IS TRUE AND u.deletion_requested_at IS NULL AND n.first_attempt_at > now() - interval '23 hours'
          AND (u.meta_account_health->>'changedAt')::timestamptz = n.changed_at
          AND u.meta_account_health->>'state' = CASE WHEN n.kind = 'restored' THEN 'operational' ELSE n.kind END
        ) IS TRUE AS current
      FROM claimed n JOIN users u ON u.id = n.user_id
    `);
    const notification = claimed.rows[0];
    if (!notification) return;
    const send = (to: string, language: string | null) => sendEmailDetailed({
      ...renderWhatsAppHealthEmail(language, notification.kind),
      to,
      from: `WhachatCRM Support <${WHACHATCRM_SUPPORT_EMAIL}>`,
      replyTo: WHACHATCRM_SUPPORT_EMAIL,
      idempotencyKey: `whatsapp-health/${notification.id}`,
      privacyContext: "shopify",
    });
    let delivery: EmailDispatchResult | null = null;
    const expectedState = notification.kind === "restored" ? "operational" : notification.kind;
    const changedAt = new Date(notification.changed_at).toISOString();
    if (notification.current && isShopifySyntheticMerchantEmail(notification.email) && notification.shopify_shop) {
      await withShopifyMailPrivacyFence(notification.user_id, notification.shopify_shop, async (current) => {
        const health = publicWhatsAppHealth(current);
        const recipient = sanitizeShopifyOwnerEmail(current.shopifyOwnerEmail);
        if (!recipient || health.state !== expectedState ||
          health.changedAt !== changedAt || (notification.kind !== "restored" && !health.confirmedAccountBlock)) return false;
        delivery = await send(recipient, current.language);
        return delivery.ok;
      });
    } else if (notification.current && !isShopifySyntheticMerchantEmail(notification.email)) {
      const health = await readWhatsAppHealth(notification.user_id);
      if (health?.state === expectedState && health.changedAt === changedAt && (notification.kind === "restored" || health.confirmedAccountBlock)) {
        delivery = await send(notification.email, notification.language);
      }
    }
    const result = delivery as EmailDispatchResult | null;
    const status = !result ? "skipped" : result.ok ? "sent" :
      notification.attempts >= 5 ? "failed" : "pending";
    await db.execute(sql`
      UPDATE whatsapp_health_notifications SET status = ${status},
        provider_message_id = ${result?.providerMessageId ?? null}
      WHERE id = ${notification.id} AND attempts = ${notification.attempts}
    `);
  }
}
