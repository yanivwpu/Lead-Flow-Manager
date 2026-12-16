import { randomBytes } from "node:crypto";
import type { Express } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../drizzle/db";
import { channelSettings } from "@shared/schema";
import { issueNonce, takeNonce } from "./oauthNonce";
import { reveal, sealConfig } from "./channelSecrets";
import {
  instagramHasWorkspaceConflict,
  InstagramWorkspaceConflictError,
  saveExclusiveInstagramConnection,
} from "./instagramWorkspaceOwnership";
import {
  directProfile,
  directSubscription,
  exchangeInstagram,
  instagramAuthUrl,
  instagramEnabled,
  matchesInstagram,
  refreshInstagram,
} from "./instagramDirectApi";

export function registerDirectInstagram(app: Express) {
  const path = "/api/integrations/instagram/direct";
  app.get(path + "/status", (req, res) => {
    if (!req.user) return res.sendStatus(401);
    res.set("Cache-Control", "no-store").json({ enabled: instagramEnabled() });
  });
  app.post(path + "/start", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!req.user) return res.sendStatus(401);
    if (!instagramEnabled()) return res.sendStatus(404);
    const state = randomBytes(32).toString("hex"),
      expiresAt = Date.now() + 600000;
    await issueNonce("instagram-direct", state, req.user.id, expiresAt);
    (req.session as any).igDirect = { state, expiresAt, owner: req.user.id };
    res.json({ url: instagramAuthUrl(state) });
  });
  app.get(path + "/callback", async (req, res) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    const done = (value: string) =>
      res.redirect("/app/settings?section=channels&igDirect=" + value);
    const owner = req.user?.id,
      attempt = (req.session as any).igDirect;
    if (
      !instagramEnabled() ||
      !owner ||
      !attempt ||
      attempt.owner !== owner ||
      attempt.state !== req.query.state ||
      attempt.expiresAt <= Date.now()
    )
      return done("restart");
    delete (req.session as any).igDirect;
    try {
      if (!(await takeNonce("instagram-direct", attempt.state, owner)))
        return done("restart");
      if (typeof req.query.code !== "string" || !req.query.code)
        return done("permissions");
      const config = await exchangeInstagram(req.query.code);
      if (await instagramHasWorkspaceConflict(owner, config))
        return done("conflict");
      await saveExclusiveInstagramConnection(
        owner,
        { instagramAccountId: config.instagramAccountId, pageId: "", config },
        async () => directSubscription(config, true),
      );
      return done("success");
    } catch (err) {
      if (err instanceof InstagramWorkspaceConflictError)
        return done("conflict");
      const code = err instanceof Error ? err.message : "";
      return done(
        ["permissions", "professional", "subscription", "identity"].includes(
          code,
        )
          ? code
          : "restart",
      );
    }
  });
}
export async function checkDirectInstagram(config: any) {
  if (!instagramEnabled()) return "temporarily_unavailable";
  if (!(Date.parse(config.expiresAt) > Date.now())) return "needs_attention";
  try {
    const me = await directProfile(config.accessToken);
    if (
      me.instagramAccountId !== config.instagramAccountId ||
      me.directId !== config.directId
    )
      return "account_conflict";
    await directSubscription(config);
    return "connected";
  } catch (err) {
    return err instanceof Error && err.message === "unavailable"
      ? "temporarily_unavailable"
      : "needs_attention";
  }
}
export async function refreshDueInstagram() {
  if (!instagramEnabled()) return;
  const due = await db
    .select({ id: channelSettings.id })
    .from(channelSettings)
    .where(
      and(
        eq(channelSettings.channel, "instagram"),
        eq(channelSettings.isConnected, true),
        sql`${channelSettings.config}->>'method'='instagram_login' AND ${channelSettings.config}->>'expiresAt' < ${new Date(Date.now() + 7 * 86400000).toISOString()} AND ${channelSettings.config}->>'expiresAt' > ${new Date().toISOString()}`,
      ),
    )
    .orderBy(channelSettings.updatedAt)
    .limit(20);
  for (const { id } of due) {
    try {
      await db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(channelSettings)
          .where(eq(channelSettings.id, id))
          .for("update", { skipLocked: true });
        if (!row?.isConnected) return;
        const cfg = reveal(row).config as any;
        if (
          cfg?.method !== "instagram_login" ||
          Date.parse(cfg.issuedAt) > Date.now() - 86400000 ||
          Date.parse(cfg.expiresAt) > Date.now() + 7 * 86400000
        )
          return;
        const next = await refreshInstagram(cfg.accessToken);
        const profile = await directProfile(next.accessToken);
        if (!matchesInstagram(profile, cfg.instagramAccountId))
          throw Error("identity");
        await tx
          .update(channelSettings)
          .set({
            config: sealConfig(row.userId, "instagram", { ...cfg, ...next }),
            updatedAt: new Date(),
          })
          .where(eq(channelSettings.id, id));
      });
    } catch {
      console.warn(
        "[Instagram] Token refresh failed. Check account authorization.",
      );
    }
  }
}
