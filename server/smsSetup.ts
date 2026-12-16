import type { Express } from "express";
import twilio from "twilio";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../drizzle/db";
import { channelSettings, users, registeredPhones } from "@shared/schema";
import { smsEligible, smsInboundReady } from "@shared/smsSender";
import { getAppOrigin } from "./urlOrigins";
import { sealConfig } from "./channelSecrets";
import { storage } from "./storage";

type Credentials = { accountSid: string; authToken: string; sender: string };
const incoming = () => getAppOrigin() + "/api/webhook/twilio/incoming";
function sdk(c: Credentials) {
  if (
    !/^AC[a-fA-F0-9]{32}$/.test(c.accountSid) ||
    !c.authToken ||
    typeof c.authToken !== "string"
  )
    throw Error("invalid");
  return twilio(c.accountSid, c.authToken, { timeout: 6000 });
}
export async function smsHealth(c: Credentials) {
  if (!c?.sender || !c.accountSid || !c.authToken) return "setup_incomplete";
  try {
    const client = sdk(c);
    const [account, numbers] = await Promise.all([
      client.api.accounts(c.accountSid).fetch(),
      client.incomingPhoneNumbers.list({ phoneNumber: c.sender, limit: 2 }),
    ]);
    if (account.status !== "active") return "provider_restricted";
    return numbers.length === 1 &&
      numbers[0].phoneNumber === c.sender &&
      smsInboundReady(numbers[0], incoming())
      ? "connected"
      : "setup_incomplete";
  } catch (e: any) {
    return e.status === 401 || e.status === 403
      ? "needs_attention"
      : "temporarily_unavailable";
  }
}
export async function smsSender(owner: string) {
  const row = await storage.getChannelSetting(owner, "sms");
  const cfg = row?.config as Credentials;
  if (
    !row?.isConnected ||
    !row.isEnabled ||
    !cfg?.sender ||
    !cfg.authToken ||
    !(cfg as any).verifiedAt
  )
    return null;
  return { client: sdk(cfg), sender: cfg.sender };
}
export function registerSmsSetup(app: Express) {
  app.post("/api/integrations/sms/:action", async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    res.set("Cache-Control", "no-store");
    const owner = req.user.id;
    const { accountSid, authToken, sender } = req.body ?? {};
    const c = { accountSid, authToken, sender };
    try {
      if (req.params.action === "disconnect") {
        await storage.upsertChannelSetting(owner, "sms", {
          isConnected: false,
          isEnabled: false,
          config: {},
        });
        return res.json({ ok: true });
      }
      if (req.params.action === "numbers") {
        const numbers = await sdk(c).incomingPhoneNumbers.list({ limit: 1000 });
        return res.json({
          numbers: numbers.filter(smsEligible).map((n) => n.phoneNumber),
          url: incoming(),
        });
      }
      if (
        req.params.action !== "connect" ||
        typeof sender !== "string" ||
        !/^\+[1-9]\d{6,14}$/.test(sender)
      )
        return res.sendStatus(400);
      const state = await smsHealth(c);
      if (state !== "connected") return res.status(422).json({ error: state });
      const written = await db.transaction(async (tx) => {
        for (const key of ["owner:" + owner, "sender:" + sender])
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext('sms'),hashtext(${key}))`,
          );
        const [taken] = await tx
          .select({ id: channelSettings.id })
          .from(channelSettings)
          .where(
            and(
              eq(channelSettings.channel, "sms"),
              eq(channelSettings.isConnected, true),
              sql`${channelSettings.userId}<>${owner} AND ${channelSettings.config}->>'sender'=${sender}`,
            ),
          );
        const [primary] = await tx
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              eq(users.twilioConnected, true),
              eq(users.twilioWhatsappNumber, sender),
              sql`${users.id}<>${owner}`,
            ),
          );
        const [second] = await tx
          .select({ id: registeredPhones.id })
          .from(registeredPhones)
          .where(
            and(
              eq(registeredPhones.phoneNumber, sender),
              sql`${registeredPhones.userId}<>${owner}`,
            ),
          );
        if (taken || primary || second) return false;
        const patch = {
          isConnected: true,
          isEnabled: true,
          updatedAt: new Date(),
          config: sealConfig(owner, "sms", {
            ...c,
            verifiedAt: new Date().toISOString(),
          }),
        };
        const existing = await tx
          .update(channelSettings)
          .set(patch)
          .where(
            and(
              eq(channelSettings.userId, owner),
              eq(channelSettings.channel, "sms"),
            ),
          )
          .returning({ id: channelSettings.id });
        if (!existing.length)
          await tx
            .insert(channelSettings)
            .values({ ...patch, userId: owner, channel: "sms" });
        return true;
      });
      return written
        ? res.json({ ok: true })
        : res.status(409).json({ error: "account_conflict" });
    } catch {
      return res.status(400).json({ error: "needs_attention" });
    }
  });
}
