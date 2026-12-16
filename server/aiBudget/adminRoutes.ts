import type { Express } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../drizzle/db";
import { requireAdmin } from "../adminAuth";
import { aiSettingsSchema } from "./policy";

const change = z.object({ settings: aiSettingsSchema, revision: z.string().regex(/^\d{1,18}$/), reason: z.string().trim().min(3).max(300) }).strict();

export function registerAiCostAdminRoutes(app: Express): void {
  app.get("/api/admin/ai-cost", requireAdmin, async (_req, res) => {
    try {
      const [control, totals, usage, workspaces, reasons] = await Promise.all([
        db.execute(sql`SELECT settings,revision::text FROM ai_cost_control WHERE singleton`),
        db.execute(sql`
          SELECT coalesce(sum(actual_microusd),0)::text AS settled,
            coalesce(sum(reserved_microusd) FILTER (WHERE status IN ('reserved','uncertain')),0)::text AS outstanding,
            coalesce(sum(coalesce(actual_microusd,reserved_microusd)) FILTER (WHERE created_at >= date_trunc('day',now(),'UTC')),0)::text AS today,
            coalesce(sum(coalesce(actual_microusd,reserved_microusd)),0)::text AS month,
            count(*) FILTER (WHERE status='blocked')::text AS blocked
          FROM ai_cost_attempts WHERE created_at >= date_trunc('month',now(),'UTC')`),
        db.execute(sql`
          SELECT workspace_id,feature,model,count(*)::text AS attempts,
            coalesce(sum(input_tokens),0)::text AS input_tokens,coalesce(sum(output_tokens),0)::text AS output_tokens,
            sum(coalesce(actual_microusd,reserved_microusd))::text AS estimate
          FROM ai_cost_attempts
          WHERE created_at >= date_trunc('month',now(),'UTC') AND status <> 'blocked'
          GROUP BY workspace_id,feature,model ORDER BY sum(coalesce(actual_microusd,reserved_microusd)) DESC LIMIT 100`),
        db.execute(sql`
          SELECT workspace_id,sum(coalesce(actual_microusd,reserved_microusd))::text AS estimate,
            count(*)::text AS attempts
          FROM ai_cost_attempts WHERE created_at >= date_trunc('month',now(),'UTC') AND status <> 'blocked'
          GROUP BY workspace_id ORDER BY sum(coalesce(actual_microusd,reserved_microusd)) DESC LIMIT 10`),
        db.execute(sql`
          SELECT reason,status,count(*)::text AS count
          FROM ai_cost_attempts WHERE created_at >= now()-interval '24 hours' AND reason IS NOT NULL
          GROUP BY reason,status ORDER BY count(*) DESC LIMIT 30`),
      ]);
      if (!control.rows[0]) return res.status(503).json({ error: "ai_cost_unavailable" });
      const settings = aiSettingsSchema.parse(control.rows[0].settings);
      const summary = totals.rows[0];
      const alerts = [
        { value: Number(summary.today), cap: settings.platform.daily, period: "day" },
        { value: Number(summary.month), cap: settings.platform.monthly, period: "month" },
      ].flatMap(({value,cap,period}) => cap && value >= cap * 0.7
        ? [{period, percent: Math.floor(value / cap * 100)}] : []);
      return res.json({ settings, revision: control.rows[0].revision, totals: summary, usage: usage.rows, workspaces: workspaces.rows, reasons: reasons.rows, alerts });
    } catch {
      return res.status(503).json({ error: "ai_cost_unavailable" });
    }
  });
  app.put("/api/admin/ai-cost", requireAdmin, async (req, res) => {
    const session = req.session as { isAdmin?: boolean } | undefined;
    if (session?.isAdmin !== true) return res.status(403).json({ error: "admin_session_required" });
    const input = change.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "invalid_ai_cost_settings" });
    const { settings, revision, reason } = input.data;
    try {
      const changed = await db.transaction(async tx => {
        const updated = await tx.execute(sql`UPDATE ai_cost_control SET settings=${JSON.stringify(settings)}::jsonb,revision=revision+1 WHERE singleton AND revision=${revision}::bigint RETURNING singleton`);
        if (!updated.rows.length) return false;
        await tx.execute(sql`INSERT INTO ai_cost_control_events(actor,reason,settings)
          VALUES (${req.user?.id ?? "admin-session"},${reason},${JSON.stringify(settings)}::jsonb)`);
        return true;
      });
      if (!changed) return res.status(409).json({ error: "ai_cost_settings_changed" });
      return res.json({ settings });
    } catch {
      return res.status(503).json({ error: "ai_cost_unavailable" });
    }
  });
}
