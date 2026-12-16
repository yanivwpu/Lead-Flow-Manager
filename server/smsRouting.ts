import { and, eq, sql } from "drizzle-orm";
import { channelSettings, users, type User } from "@shared/schema";
import { db } from "../drizzle/db";
import { storage } from "./storage";

// An explicit SMS setup supersedes the legacy shared WhatsApp number.
// Fail closed after disconnect, during reassignment or on ambiguous ownership.
export async function smsRoute(
  account: string,
  number: string,
  legacy: User[],
) {
  const rows = await db
    .select({ owner: channelSettings.userId })
    .from(channelSettings)
    .where(
      and(
        eq(channelSettings.channel, "sms"),
        eq(channelSettings.isConnected, true),
        sql`${channelSettings.config}->>'sender' = ${number}`,
      ),
    )
    .limit(2);
  if (rows.length > 1) return undefined;
  if (!rows.length) {
    if (legacy.length !== 1) return undefined;
    const existing = await storage.getChannelSetting(legacy[0].id, "sms");
    if (
      existing &&
      (!existing.isEnabled ||
        !existing.isConnected ||
        (existing.config as any)?.sender)
    )
      return undefined;
    return { user: legacy[0], matchedPhone: number };
  }
  const owner = rows[0].owner;
  if (legacy.some((u) => u.id !== owner)) return undefined;
  const setting = await storage.getChannelSetting(owner, "sms");
  const config = setting?.config as any;
  if (
    !setting?.isEnabled ||
    !setting.isConnected ||
    config?.sender !== number ||
    config?.accountSid !== account ||
    !config?.authToken
  )
    return undefined;
  const [user] = await db.select().from(users).where(eq(users.id, owner));
  if (!user) return undefined;
  return {
    matchedPhone: number,
    user: {
      ...user,
      twilioConnected: true,
      twilioAuthToken: config.authToken,
      twilioAccountSid: account,
    },
  };
}
