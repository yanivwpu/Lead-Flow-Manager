import { sql } from "drizzle-orm";
import { db } from "../../drizzle/db";
import type { MarketingBoundaryExecutor } from "./store";

export function productionWorkspaceMarketingConfigured(env = process.env) {
  return env.NODE_ENV === "production" && env.APP_ENV === "production" &&
    env.MARKETING_SENDS_ENABLED === "production-workspace";
}

export function workspaceMarketingConfigured(env = process.env) {
  return productionWorkspaceMarketingConfigured(env) ||
    (env.NODE_ENV !== "production" && env.APP_ENV === "staging" &&
      env.MARKETING_SENDS_ENABLED === "staging-workspace");
}

export async function readPlatformMarketingRelease(executor: MarketingBoundaryExecutor) {
  // In the dispatch transaction this shared row lock stays held through provider
  // acceptance. A completed emergency pause fences all subsequent dispatches.
  const { rows } = await executor.execute(sql`SELECT sending_enabled, revision::text AS revision
    FROM marketing_platform_release WHERE singleton FOR SHARE`);
  return { enabled: rows[0]?.sending_enabled === true, revision: String(rows[0]?.revision ?? "") };
}

export async function setPlatformMarketingRelease(enabled: boolean, actor: string, reason: string) {
  await db.transaction(async tx => {
    const updated = await tx.execute(sql`UPDATE marketing_platform_release
      SET sending_enabled=${enabled},revision=revision+1
      WHERE singleton AND sending_enabled IS DISTINCT FROM ${enabled} RETURNING revision`);
    if (!updated.rows.length) {
      const current = await readPlatformMarketingRelease(tx);
      if (!current.revision) throw new Error("Marketing platform release row is missing.");
      return;
    }
    await tx.execute(sql`INSERT INTO marketing_platform_release_events(sending_enabled,actor,reason)
      VALUES (${enabled},${actor},${reason})`);
  });
}

export async function getPlatformMarketingRelease() {
  const state = await readPlatformMarketingRelease(db);
  const { rows } = await db.execute(sql`SELECT id::text,sending_enabled,actor,reason,created_at FROM marketing_platform_release_events
    ORDER BY id DESC LIMIT 25`);
  return {
    available: Boolean(state.revision), enabled: state.enabled,
    events: rows.map(row => ({
      id: String(row.id), enabled: row.sending_enabled === true, actor: String(row.actor),
      reason: String(row.reason), at: new Date(String(row.created_at)).toISOString(),
    })),
  };
}
