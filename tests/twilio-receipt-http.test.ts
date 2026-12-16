import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import twilio from "twilio";
import { eq } from "drizzle-orm";
import { prepareDbTestEnvironment, deleteTestUser } from "./helpers/dbTestGuard";

test("signed Twilio callbacks advance only the unique owner's outbound message on the correct channel", {
  skip: !process.env.TEST_DATABASE_URL, timeout: 90000,
}, async t => {
  prepareDbTestEnvironment("Twilio callback");
  const original = process.env;
  const origin = "https://callback.example.test";
  process.env = { ...original, APP_URL: origin };
  t.after(() => { process.env = original; });
  const { db } = await import("../drizzle/db");
  const { users, contacts, conversations, messages } = await import("../shared/schema");
  const { registerRoutes } = await import("../server/routes");
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  const server = createServer(app);
  await registerRoutes(server, app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port;
  const token = randomUUID(), account = "AC" + randomUUID().replaceAll("-", "");
  const number = "+15550101234";
  const [owner, control] = await db.insert(users).values([true, false].map(connected => ({
    name: "Fixture", email: randomUUID() + "@example.test", password: "unused",
    twilioConnected: connected, twilioAccountSid: account, twilioAuthToken: token,
    twilioWhatsappNumber: number,
  }))).returning({ id: users.id });
  t.after(async () => { await deleteTestUser(owner.id); await deleteTestUser(control.id); });
  const sid = "SM" + randomUUID().replaceAll("-", "");
  async function seed(userId: string, channel: string, direction = "outbound") {
    const [contact] = await db.insert(contacts).values({ userId, name: "Test" }).returning();
    const [thread] = await db.insert(conversations).values({ userId, contactId: contact.id, channel }).returning();
    const [row] = await db.insert(messages).values({
      userId, contactId: contact.id, conversationId: thread.id, direction, externalMessageId: sid,
      content: "Synthetic", status: "pending",
    }).returning();
    return async () => (await db.select().from(messages).where(eq(messages.id, row.id)))[0];
  }
  const other = await seed(control.id, "whatsapp");
  const sms = await seed(owner.id, "sms");
  const path = "/api/webhook/twilio/status?source=test";
  async function callback(status: string, from = "whatsapp:" + number, key = token, url = origin + path) {
    const body = { AccountSid: account, MessageSid: sid, From: from, MessageStatus: status };
    const signature = twilio.getExpectedTwilioSignature(key, url, body);
    return (await fetch(base + path, { method: "POST", body: new URLSearchParams(body),
      headers: key ? { "x-twilio-signature": signature } : {} })).status;
  }
  assert.equal(await callback("sent", undefined, ""), 403);
  assert.equal(await callback("sent", undefined, "wrong"), 403);
  assert.equal(await callback("sent", undefined, token, origin + path.split("?")[0]), 403);
  assert.equal(await callback("sent"), 503, "retry callback before outbound persistence");
  const inbound = await seed(owner.id, "whatsapp", "inbound");
  assert.equal(await callback("sent"), 503);
  const wa = await seed(owner.id, "whatsapp");
  assert.equal(await callback("delivered"), 204);
  const delivery = await wa();
  assert.equal(delivery.status, "delivered");
  assert.ok(delivery.deliveredAt);
  for (const status of ["delivered", "sent", "failed", "read", "delivered"]) {
    assert.equal(await callback(status), 204);
  }
  const read = await wa();
  assert.equal(read.status, "read");
  assert.ok(read.readAt);
  assert.deepEqual(read.deliveredAt, delivery.deliveredAt);
  assert.equal((await inbound()).status, "pending");
  assert.equal((await other()).status, "pending");
  assert.equal((await sms()).status, "pending");
  assert.equal(await callback("undelivered", number), 204);
  assert.equal((await sms()).status, "failed");
  const duplicate = await seed(owner.id, "whatsapp");
  assert.equal(await callback("delivered"), 503);
  assert.equal((await duplicate()).status, "pending");
  await db.update(users).set({ twilioConnected: true }).where(eq(users.id, control.id));
  assert.equal(await callback("sent"), 403);
});
