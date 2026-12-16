import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  prepareDbTestEnvironment,
  deleteTestUser,
} from "./helpers/dbTestGuard";

test(
  "widget HTTP round trip, isolation, disabled state and same-mailbox recovery",
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60000 },
  async (t) => {
    prepareDbTestEnvironment("channel round trip");
    const { db } = await import("../drizzle/db");
    const { users } = await import("@shared/schema");
    const { eq } = await import("drizzle-orm");
    const { storage } = await import("../server/storage");
    const { channelService } = await import("../server/channelService");
    const { registerChannelAdapters } =
      await import("../server/channelAdapters");
    const { registerWebhookRoutes } = await import("../server/routes/webhooks");
    const { generateWidgetPublicId } = await import("../server/opaquePublicId");
    const { insertEmailMailbox } =
      await import("../server/emailChannel/mailboxStore");
    registerChannelAdapters();
    const origin = "https://merchant.example.test";
    const [a, b] = await db
      .insert(users)
      .values(
        [1, 2].map(() => ({
          name: "QA",
          password: "unused",
          email: randomUUID() + "@example.test",
          widgetPublicId: generateWidgetPublicId(),
          widgetSettings: { enabled: true, allowedOrigins: [origin] },
        })),
      )
      .returning();
    t.after(async () => {
      await deleteTestUser(a.id);
      await deleteTestUser(b.id);
    });
    const mailbox = {
      workspaceUserId: a.id,
      connectedByUserId: a.id,
      provider: "gmail",
      emailAddress: a.email,
      providerAccountId: a.email,
      accessTokenEncrypted: "fixture",
      refreshTokenEncrypted: "fixture",
      syncCursor: "original",
    };
    const saved = await insertEmailMailbox(mailbox);
    await assert.rejects(
      insertEmailMailbox(
        { ...mailbox, workspaceUserId: b.id, connectedByUserId: b.id },
        saved.id,
      ),
      /already connected/,
    );
    const renewed = await insertEmailMailbox(
      { ...mailbox, syncCursor: "new", accessTokenEncrypted: "new" },
      saved.id,
    );
    assert.equal(renewed.id, saved.id);
    assert.equal(renewed.syncCursor, "original");
    assert.equal(renewed.accessTokenEncrypted, "new");
    await storage.upsertChannelSetting(a.id, "webchat", {
      isEnabled: true,
      isConnected: true,
    });
    const app = express();
    app.use(express.json());
    registerWebhookRoutes(app);
    const server = app.listen(0, "127.0.0.1");
    t.after(() => {
      server.close();
    });
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = "http://127.0.0.1:" + address.port + "/api/webchat/";
    const settings = (site: string) => fetch(
      base + a.widgetPublicId + "/settings?href=" + encodeURIComponent(origin + "/shop"),
      { headers: { origin: site } },
    );
    const merchant = await settings(origin);
    assert.equal(merchant.status, 200);
    assert.equal(merchant.headers.get("access-control-allow-origin"), origin);
    assert.match(merchant.headers.get("vary") ?? "", /origin/i);
    assert.equal(merchant.headers.get("access-control-allow-credentials"), null);
    const publicSettings = await merchant.json();
    assert.ok(!("allowedOrigins" in publicSettings));
    assert.ok(!("allowAnyOrigin" in publicSettings));
    for (const site of ["https://unrelated.example.test", "null"]) {
      assert.equal((await settings(site)).headers.get("access-control-allow-origin"), null);
    }
    const visitorId = randomUUID(),
      clientMessageId = randomUUID();
    const post = () =>
      fetch(base + a.widgetPublicId, {
        method: "POST",
        headers: { "Content-Type": "application/json", origin },
        body: JSON.stringify({
          visitorId,
          clientMessageId,
          message: "Visitor question",
          parentUrl: origin,
        }),
      });
    const poll = (id: string | null) =>
      fetch(base + id + "/" + visitorId + "/messages", { headers: { origin } });
    assert.equal((await post()).status, 200);
    assert.equal((await post()).status, 200);
    const contact = await storage.getContactByChannelId(
      a.id,
      "webchat",
      visitorId,
    );
    assert.ok(contact);
    const send = (content: string) =>
      channelService.sendMessage({
        userId: a.id,
        contactId: contact.id,
        forceChannel: "webchat",
        suppressFallback: true,
        content,
        sentByUserId: a.id,
      });
    const sent = await send("Inbox reply");
    assert.ok(sent.success, sent.error);
    const rows = await (await poll(a.widgetPublicId)).json();
    assert.deepEqual(rows.map((row: any) => row.content).sort(), [
      "Inbox reply",
      "Visitor question",
    ]);
    assert.deepEqual(await (await poll(b.widgetPublicId)).json(), []);
    await db
      .update(users)
      .set({ widgetSettings: { enabled: false } })
      .where(eq(users.id, a.id));
    assert.equal((await post()).status, 404);
    assert.equal((await poll(a.widgetPublicId)).status, 404);
    assert.equal((await send("Should fail")).success, false);
  },
);
