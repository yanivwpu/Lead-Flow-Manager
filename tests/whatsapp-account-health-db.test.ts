import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareDbTestEnvironment } from "./helpers/dbTestGuard";

test("WhatsApp health isolates WABAs, preserves restrictions on failure and deduplicates support mail", {
  skip: !process.env.TEST_DATABASE_URL,
}, async (t) => {
  prepareDbTestEnvironment("whatsapp-account-health-db");
  const originalEnvironment = process.env;
  process.env = {
    ...originalEnvironment,
    NODE_ENV: "production",
    WHATSAPP_HEALTH_EMAILS_ENABLED: "true",
    RESEND_API_KEY: "mock-resend-key",
  };
  t.after(() => { process.env = originalEnvironment; });

  const suffix = String(Date.now());
  const eventsWaba = `5${suffix}`;
  const otherWaba = `6${suffix}`;
  let graphStatus: "AVAILABLE" | "BLOCKED" | "timeout" = "AVAILABLE";
  const messageSendPhoneIds: string[] = [];
  const emails: Array<{ body: Record<string, unknown>; key: string | null }> = [];
  t.mock.method(globalThis, "fetch", async (input: URL | string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === "graph.facebook.com" && init?.method !== "POST") {
      if (graphStatus === "timeout") throw new Error("mock timeout");
      const phoneId = url.pathname.split("/").at(-1);
      return Response.json({
        health_status: {
          can_send_message: graphStatus,
          entities: [
            { id: phoneId, entity_type: "PHONE_NUMBER", can_send_message: "AVAILABLE" },
            { id: phoneId === `7${suffix}` ? eventsWaba : otherWaba, entity_type: "WABA", can_send_message: graphStatus },
          ],
        },
      });
    }
    if (url.hostname === "graph.facebook.com" && url.pathname.endsWith("/messages") && init?.method === "POST") {
      messageSendPhoneIds.push(url.pathname.split("/").at(-2) ?? "");
      return Response.json({ messages: [{ id: "mock-message" }] });
    }
    if (url.href === "https://api.resend.com/emails") {
      emails.push({ body: JSON.parse(String(init?.body)), key: new Headers(init?.headers).get("Idempotency-Key") });
      return Response.json({ id: "mock-email" });
    }
    throw new Error(`Unexpected provider call for ${url.hostname}`);
  });

  const { db } = await import("../drizzle/db");
  const { sql, inArray } = await import("drizzle-orm");
  const { users } = await import("../shared/schema");
  const { WHATSAPP_ACCOUNT_HEALTH_SCHEMA } = await import("../server/whatsappHealthSchema");
  const { refreshWhatsAppHealth, processWhatsAppHealthWebhook } = await import("../server/whatsappAccountHealth");
  const { getWhatsAppAvailability } = await import("../server/whatsappService");
  const { sendMetaWhatsAppMessage } = await import("../server/userMeta");
  const { runWhatsAppHealthNotifications } = await import("../server/whatsappHealthNotifications");
  await db.execute(sql.raw(WHATSAPP_ACCOUNT_HEALTH_SCHEMA));

  const [workspace, other] = await db.insert(users).values([
    {
      name: "Mock health workspace", email: `health-${suffix}@shopify.whachatcrm.com`, password: "unused",
      shopifyOwnerEmail: `owner-${suffix}@example.test`, shopifyAccessToken: "mock-shopify-token",
      metaConnected: true, metaBusinessAccountId: eventsWaba, metaPhoneNumberId: `7${suffix}`,
      metaWebhookSubscribed: true, whatsappProvider: "meta", metaAccessToken: "mock-token", language: "he",
      shopifyShop: `health-${suffix}.myshopify.com`,
    },
    {
      name: "Unrelated workspace", email: `unrelated-${suffix}@example.test`, password: "unused",
      metaConnected: true, metaBusinessAccountId: otherWaba, metaPhoneNumberId: `8${suffix}`,
      metaWebhookSubscribed: true, whatsappProvider: "meta", metaAccessToken: "mock-token",
    },
  ]).returning({ id: users.id });
  t.after(() => db.delete(users).where(inArray(users.id, [workspace.id, other.id])));

  const webhook = (id: string, ban: string) => ({
    object: "whatsapp_business_account",
    entry: [{
      id, time: Math.floor(Date.now() / 1000),
      changes: [{ field: "account_update", value: { event: "DISABLED_UPDATE", ban_info: { waba_ban_state: ban } } }],
    }],
  });
  assert.equal((await refreshWhatsAppHealth(other.id, 0))?.state, "operational");
  await processWhatsAppHealthWebhook(webhook("99999", "DISABLE"));
  assert.equal((await refreshWhatsAppHealth(other.id, 0))?.state, "operational");
  const healthySend = await sendMetaWhatsAppMessage(other.id, "15550123456", "fixture");
  assert.equal(healthySend.messageId, "mock-message");
  const disable = webhook(eventsWaba, "DISABLE");
  await Promise.all([processWhatsAppHealthWebhook(disable), processWhatsAppHealthWebhook(disable)]);
  graphStatus = "timeout";
  const blocked = await refreshWhatsAppHealth(workspace.id, 0);
  assert.equal(blocked?.state, "disabled");
  assert.equal(blocked?.temporarilyUnavailable, true);
  assert.equal((await getWhatsAppAvailability(workspace.id)).available, false);
  await assert.rejects(sendMetaWhatsAppMessage(workspace.id, "15550123456", "fixture"), {
    code: "whatsapp_account_health_blocked",
  });
  assert.deepEqual(messageSendPhoneIds, [`8${suffix}`]);
  const [snapshot] = await db.select({ shop: users.shopifyShop, authorized: users.metaConnected })
    .from(users).where(inArray(users.id, [workspace.id]));
  assert.deepEqual(snapshot, { shop: `health-${suffix}.myshopify.com`, authorized: true });
  await Promise.all([runWhatsAppHealthNotifications(), runWhatsAppHealthNotifications()]);
  assert.equal(emails.length, 1);
  assert.equal(emails[0].body.to, `owner-${suffix}@example.test`);
  assert.equal(emails[0].body.from, "WhachatCRM Support <support@whachatcrm.com>");
  assert.equal(emails[0].body.reply_to, "support@whachatcrm.com");
  assert.match(String(emails[0].body.html), /dir="rtl"/);
  assert.match(emails[0].key ?? "", /^whatsapp-health\//);

  graphStatus = "BLOCKED";
  await processWhatsAppHealthWebhook(webhook(eventsWaba, "REINSTATE"));
  assert.equal((await refreshWhatsAppHealth(workspace.id, 0))?.state, "disabled");
  graphStatus = "AVAILABLE";
  await processWhatsAppHealthWebhook(webhook(eventsWaba, "REINSTATE"));
  assert.equal((await refreshWhatsAppHealth(workspace.id, 0))?.state, "operational");
  await sendMetaWhatsAppMessage(workspace.id, "15550123456", "after validated restoration");
  assert.deepEqual(messageSendPhoneIds, [`8${suffix}`, `7${suffix}`]);
  await runWhatsAppHealthNotifications();
  assert.equal(emails.length, 2);
  assert.notEqual(emails[0].key, emails[1].key);
});
