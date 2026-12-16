import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "../../drizzle/db";
import type { AiCallContext } from "./context";
import { AiBudgetError, aiSettingsSchema, estimateAiCost } from "./policy";

type Database = Pick<typeof db, "transaction" | "execute">;
type Attempt = AiCallContext & { model: string; estimatedInput: number; maxOutput: number };

export function createAiCostLedger(database: Database) {
  return {
    async reserve(attempt: Attempt): Promise<string> {
      const id = randomUUID();
      const projected = estimateAiCost(attempt.model, attempt.estimatedInput, attempt.maxOutput);
      const reason = await database.transaction(async tx => {
        await tx.execute(sql`SET LOCAL lock_timeout = '1s'`);
        await tx.execute(sql`SET LOCAL statement_timeout = '3s'`);
        const config = await tx.execute(sql`SELECT settings FROM ai_cost_control WHERE singleton FOR UPDATE`);
        if (!config.rows[0]) throw new AiBudgetError("budget_unavailable");
        const controls = aiSettingsSchema.parse(config.rows[0].settings);
        const workspace = attempt.workspaceId ?? null;
        const conversation = attempt.conversationId ?? null;
        const requestKey = attempt.requestKey ?? null;
        let blocked = controls.paused ? "platform_pause"
          : attempt.mode === "unattended" && controls.unattendedPaused ? "unattended_pause"
          : attempt.mode === "background" && controls.backgroundPaused ? "background_pause" : null;
        if (!blocked && requestKey) {
          const duplicate = await tx.execute(sql`
            SELECT 1 FROM ai_cost_attempts WHERE request_key=${requestKey}
              AND workspace_id IS NOT DISTINCT FROM ${workspace}
              AND status <> 'blocked' LIMIT 1`);
          if (duplicate.rows.length) blocked = "duplicate_turn";
        }
        if (!blocked) {
          const burst = await tx.execute(sql`
            SELECT count(*) AS platform,
              count(*) FILTER (WHERE workspace_id IS NOT DISTINCT FROM ${workspace}) AS workspace
            FROM ai_cost_attempts WHERE status <> 'blocked' AND created_at >= now() - interval '5 minutes'`);
          if (Number(burst.rows[0].platform) >= controls.paidFiveMinutePlatform) blocked = "paid_platform_rate";
          else if (Number(burst.rows[0].workspace) >= controls.paidFiveMinuteWorkspace) blocked = "paid_workspace_rate";
        }
        if (!blocked && attempt.mode === "unattended") {
          const burst = await tx.execute(sql`
            SELECT count(*) FILTER (WHERE created_at >= now() - interval '1 hour') AS hourly,
              count(*) FILTER (WHERE conversation_id=${conversation}) AS conversation
            FROM ai_cost_attempts
            WHERE workspace_id IS NOT DISTINCT FROM ${workspace} AND mode='unattended' AND status <> 'blocked'
              AND created_at >= now() - interval '24 hours'`);
          const used = burst.rows[0];
          if (Number(used.hourly) >= controls.unattendedHourlyWorkspace) blocked = "unattended_workspace_rate";
          if (conversation && Number(used.conversation) >= controls.unattendedDailyConversation) blocked = "unattended_conversation_rate";
        }
        if (!blocked && conversation && attempt.feature === "inbox_reply" && attempt.mode === "interactive") {
          const regen = await tx.execute(sql`
            SELECT count(*) AS count FROM ai_cost_attempts
            WHERE workspace_id IS NOT DISTINCT FROM ${workspace} AND conversation_id=${conversation}
              AND feature='inbox_reply' AND mode='interactive' AND status <> 'blocked'
              AND created_at >= now() - interval '15 minutes'`);
          if (Number(regen.rows[0].count) >= 30) blocked = "interactive_regeneration_rate";
        }
        const workspaceLimits = { ...controls.workspace, ...(workspace ? controls.workspaceOverrides[workspace] : {}) };
        let shadowReason: string | null = null;
        if (!blocked && [controls.platform, workspaceLimits, controls.conversation].some(x => x.daily || x.monthly)) {
          const results = await tx.execute(sql`
            WITH usage AS (
              SELECT workspace_id, conversation_id,
                created_at >= date_trunc('day', now(), 'UTC') AS today,
                coalesce(actual_microusd, reserved_microusd) AS cost
              FROM ai_cost_attempts
              WHERE created_at >= date_trunc('month', now(), 'UTC') AND status <> 'blocked'
            )
            SELECT coalesce(sum(cost),0) AS "platformMonth",
              coalesce(sum(cost) FILTER (WHERE today),0) AS "platformDay",
              coalesce(sum(cost) FILTER (WHERE workspace_id IS NOT DISTINCT FROM ${workspace}),0) AS "workspaceMonth",
              coalesce(sum(cost) FILTER (WHERE today AND workspace_id IS NOT DISTINCT FROM ${workspace}),0) AS "workspaceDay",
              coalesce(sum(cost) FILTER (WHERE workspace_id IS NOT DISTINCT FROM ${workspace} AND conversation_id=${conversation}),0) AS "conversationMonth",
              coalesce(sum(cost) FILTER (WHERE today AND workspace_id IS NOT DISTINCT FROM ${workspace} AND conversation_id=${conversation}),0) AS "conversationDay"
            FROM usage`);
          const current = results.rows[0];
          const scopes = [
            ["platform", controls.platform], ["workspace", workspaceLimits],
            ...(conversation ? [["conversation", controls.conversation] as const] : []),
          ] as const;
          for (const [scope, limits] of scopes) {
            if (limits.daily && Number(current[`${scope}Day`]) + projected > limits.daily) shadowReason = `${scope}_daily`;
            if (limits.monthly && Number(current[`${scope}Month`]) + projected > limits.monthly) shadowReason = `${scope}_monthly`;
          }
          if (controls.enforceFinancialLimits && shadowReason) blocked = shadowReason;
        }
        await tx.execute(sql`
          INSERT INTO ai_cost_attempts(id,workspace_id,conversation_id,feature,model,mode,status,reason,request_key,reserved_microusd)
          VALUES (${id},${workspace},${conversation},${attempt.feature},${attempt.model},${attempt.mode},
            ${blocked ? "blocked" : "reserved"},${blocked ?? (shadowReason && `shadow_${shadowReason}`)},
            ${requestKey},${blocked ? 0 : projected})`);
        return blocked;
      }).catch(error => {
        if (error instanceof AiBudgetError) throw error;
        throw new AiBudgetError("budget_unavailable");
      });
      if (reason) throw new AiBudgetError(reason);
      return id;
    },
    async settle(id: string, model: string, usage?: {prompt_tokens: number; completion_tokens: number}) {
      const input = usage?.prompt_tokens;
      const output = usage?.completion_tokens;
      const known = typeof input === "number" && typeof output === "number" &&
        Number.isSafeInteger(input) && Number.isSafeInteger(output) && input >= 0 && output >= 0;
      const actual = known ? estimateAiCost(model, input, output) : null;
      await database.execute(sql`
        UPDATE ai_cost_attempts SET status=${known ? "settled" : "uncertain"},
          input_tokens=${known ? input : null}, output_tokens=${known ? output : null},
          actual_microusd=${actual},finished_at=now()
        WHERE id=${id} AND status='reserved'`);
    },
  };
}
export const aiCostLedger = createAiCostLedger(db);
