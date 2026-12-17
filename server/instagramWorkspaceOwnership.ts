import { encryptIntegrationConfig } from "./integrationConfigCrypto";
import { sealConfig } from "./channelSecrets";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../drizzle/db";
import { channelSettings, integrations } from "@shared/schema";
import {
  isInstagramConnectedInAnotherWorkspace,
  type InstagramIdentity,
} from "@shared/instagramWorkspaceOwnership";

export class InstagramWorkspaceConflictError extends Error {
  constructor() {
    super(
      "This Instagram account is already connected to another WhachatCRM workspace. Disconnect it there before connecting it here. No messages or credentials were moved.",
    );
    this.name = "InstagramWorkspaceConflictError";
  }
}

/** Read-only preflight. No other workspace identities are returned to the client. */
export async function instagramHasWorkspaceConflict(
  workspaceUserId: string,
  identity: InstagramIdentity,
): Promise<boolean> {
  const rows = await db
    .select({
      userId: channelSettings.userId,
      channel: channelSettings.channel,
      isConnected: channelSettings.isConnected,
      config: channelSettings.config,
    })
    .from(channelSettings)
    .where(
      and(
        eq(channelSettings.channel, "instagram"),
        eq(channelSettings.isConnected, true),
      ),
    );
  return isInstagramConnectedInAnotherWorkspace(
    rows,
    workspaceUserId,
    identity,
  );
}

/**
 * Atomic cross-workspace ownership claim. Advisory locks cover both the IG id
 * and Page id; a concurrent OAuth attempt rechecks inside the write transaction.
 */
export async function saveExclusiveInstagramConnection(
  workspaceUserId: string,
  input: {
    instagramAccountId: string;
    pageId: string;
    config: Record<string, string>;
    directId?: string;
  },
  subscribe?: () => Promise<void>,
): Promise<void> {
  const direct = input.config.method === "instagram_login";
  if (direct) input.directId = input.config.directId;
  if (
    !input.instagramAccountId.trim() ||
    (direct ? !input.directId || !subscribe : !input.pageId.trim())
  ) {
    throw new Error("Instagram and Facebook Page identities are required.");
  }

  await db.transaction(async (tx) => {
    const locks = [
      ...new Set([
        `ig:${input.instagramAccountId.trim()}`,
        ...(direct
          ? [`ig:${input.directId}`]
          : [`page:${input.pageId.trim()}`]),
        `owner:${workspaceUserId}`,
      ]),
    ].sort();
    for (const key of locks) {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext('whachat_instagram_workspace'), hashtext(${key}))`,
      );
    }

    const rows = await tx
      .select({
        userId: channelSettings.userId,
        channel: channelSettings.channel,
        isConnected: channelSettings.isConnected,
        config: channelSettings.config,
      })
      .from(channelSettings)
      .where(
        and(
          eq(channelSettings.channel, "instagram"),
          eq(channelSettings.isConnected, true),
        ),
      );
    if (isInstagramConnectedInAnotherWorkspace(rows, workspaceUserId, input)) {
      throw new InstagramWorkspaceConflictError();
    }

    const current = rows.find((r) => r.userId === workspaceUserId)?.config as
      | Record<string, string>
      | undefined;
    if (current && (direct || current.method === "instagram_login")) {
      const ids = [
        current.instagramAccountId,
        current.instagramId,
        current.directId,
      ].filter(Boolean);
      if (
        !ids.includes(input.instagramAccountId) &&
        !(input.directId && ids.includes(input.directId))
      )
        throw new InstagramWorkspaceConflictError();
    }
    const sealed = sealConfig(workspaceUserId, "instagram", input.config);
    if (subscribe) await subscribe();
    const mirror = {
      name:
        "Instagram — " +
        (input.config.instagramUsername ||
          input.config.pageName ||
          "Instagram"),
      isActive: true,
      config: direct
        ? {
            method: "instagram_login",
            instagramId: input.instagramAccountId,
            pageName: input.config.pageName,
          }
        : encryptIntegrationConfig({
            ...input.config,
            method: "facebook_login",
            instagramId: input.instagramAccountId,
          }),
    };
    const saved = await tx
      .update(integrations)
      .set(mirror)
      .where(
        and(
          eq(integrations.userId, workspaceUserId),
          eq(integrations.type, "meta_instagram"),
        ),
      )
      .returning({ id: integrations.id });
    if (!saved.length)
      await tx
        .insert(integrations)
        .values({ ...mirror, userId: workspaceUserId, type: "meta_instagram" });
    const existing = await tx
      .select({ id: channelSettings.id })
      .from(channelSettings)
      .where(
        and(
          eq(channelSettings.userId, workspaceUserId),
          eq(channelSettings.channel, "instagram"),
        ),
      )
      .limit(1);
    if (existing.length) {
      await tx
        .update(channelSettings)
        .set({
          isConnected: true,
          isEnabled: true,
          config: sealed,
          updatedAt: new Date(),
        })
        .where(eq(channelSettings.id, existing[0].id));
    } else {
      await tx.insert(channelSettings).values({
        userId: workspaceUserId,
        channel: "instagram",
        isConnected: true,
        isEnabled: true,
        config: sealed,
      });
    }
  });
}
