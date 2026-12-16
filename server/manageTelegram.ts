import { and, eq, sql } from "drizzle-orm";
import { db } from "../drizzle/db";
import { users, channelSettings } from "@shared/schema";
import {
  generateTelegramWebhookPublicId,
  generateTelegramWebhookSecret,
} from "./opaquePublicId";
import { getAppOrigin } from "./urlOrigins";
import { botRequest, assertBotOwnership } from "./providerLifecycle";
import { reveal, sealConfig } from "./channelSecrets";
export async function manageTelegram(owner: string, supplied: string | null) {
  let restore: (() => Promise<unknown>) | undefined;
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('telegram:workspace'),hashtext(${owner}))`,
      );
      const [user] = await tx
        .select({
          publicId: users.telegramWebhookPublicId,
          secret: users.telegramWebhookSecret,
        })
        .from(users)
        .where(eq(users.id, owner));
      const filter = and(
        eq(channelSettings.channel, "telegram"),
        eq(channelSettings.userId, owner),
      );
      const [previous] = await tx.select().from(channelSettings).where(filter);
      const old = previous && (reveal(previous).config as any);
      const token = supplied ?? old?.botToken;
      if (!token) throw Error("invalid_bot");
      const publicId = user.publicId ?? generateTelegramWebhookPublicId();
      const url = getAppOrigin() + "/api/webhook/telegram/" + publicId;
      const secret = generateTelegramWebhookSecret();
      const save = async (connected: boolean, config: unknown) => {
        const patch = {
          isConnected: connected,
          isEnabled: connected,
          config,
          updatedAt: new Date(),
        };
        if (previous) await tx.update(channelSettings).set(patch).where(filter);
        else
          await tx
            .insert(channelSettings)
            .values({ ...patch, userId: owner, channel: "telegram" });
        await tx
          .update(users)
          .set({
            telegramWebhookPublicId: connected ? publicId : null,
            telegramWebhookSecret: connected ? secret : null,
          })
          .where(eq(users.id, owner));
      };
      const me = await botRequest(token, "getMe").catch((err) => {
        if (supplied === null && err.message === "invalid_bot") return null;
        throw err;
      });
      if (!me) {
        await save(false, {});
        return { disconnected: true };
      }
      if (!me.is_bot || !me.username) throw Error("invalid_bot");
      const botId = String(me.id);
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('telegram:bot'),hashtext(${botId}))`,
      );
      const active = await tx
        .select({
          userId: channelSettings.userId,
          config: channelSettings.config,
        })
        .from(channelSettings)
        .where(
          and(
            eq(channelSettings.channel, "telegram"),
            eq(channelSettings.isConnected, true),
          ),
        );
      const existing = await botRequest(token, "getWebhookInfo");
      assertBotOwnership(botId, owner, active, existing.url, url);
      const remove = () =>
        botRequest(token, "deleteWebhook", { drop_pending_updates: false });
      const install = (s: string) =>
        botRequest(token, "setWebhook", {
          url,
          drop_pending_updates: false,
          secret_token: s,
          allowed_updates: ["message"],
        });
      if (supplied === null) {
        if (existing.url === url) {
          if (user.secret) restore = () => install(user.secret!);
          await remove();
        }
        await save(false, {});
        return { disconnected: true };
      }
      const config = sealConfig(owner, "telegram", {
        botToken: token,
        botUsername: me.username,
        botId,
        webhookUrl: url,
        verifiedAt: new Date().toISOString(),
      });
      if (existing.url && !user.secret) throw Error("webhook_conflict");
      restore = existing.url ? () => install(user.secret!) : remove;
      await install(secret);
      if ((await botRequest(token, "getWebhookInfo")).url !== url)
        throw Error("unavailable");
      await save(true, config);
      return { username: me.username, botLink: "https://t.me/" + me.username };
    });
  } catch (error) {
    if (restore)
      await restore().catch(() =>
        console.warn("Telegram recovery requires reauthorization"),
      );
    throw error;
  }
}
