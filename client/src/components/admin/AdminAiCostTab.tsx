import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const endpoint = "/api/admin/ai-cost";
type Limits = {daily?: number; monthly?: number};
type Settings = {
  enforceFinancialLimits: boolean; paused: boolean; unattendedPaused: boolean; backgroundPaused: boolean;
  platform: Limits; workspace: Limits; conversation: Limits;
  workspaceOverrides: Record<string, Limits>;
  paidFiveMinuteWorkspace: number; paidFiveMinutePlatform: number;
  unattendedHourlyWorkspace: number; unattendedDailyConversation: number;
};
type Data = {
  settings: Settings;
  revision: string;
  totals: Record<"today" | "month" | "settled" | "outstanding" | "blocked", string>;
  alerts: Array<{period: string; percent: number}>;
  reasons: Array<{reason: string; status: string; count: string}>;
  workspaces: Array<{workspace_id: string | null; attempts: string; estimate: string}>;
  usage: Array<{workspace_id: string | null; feature: string; model: string; attempts: string; estimate: string; input_tokens: string; output_tokens: string}>;
};
async function request(body?: {settings: Settings; revision: string; reason: string}): Promise<Data> {
  const response = await fetch(endpoint, {
    credentials: "include",
    ...(body && { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error("ai_cost_request_failed");
  return response.json();
}

export function AdminAiCostTab() {
  const {t, i18n} = useTranslation();
  const labels: Record<string, string> = {
    today: t("adminAiCost.today"),
    month: t("adminAiCost.month"),
    settled: t("adminAiCost.settled"),
    outstanding: t("adminAiCost.outstanding"),
    blocked: t("adminAiCost.blocked"),
    paused: t("adminAiCost.paused"),
    unattendedPaused: t("adminAiCost.unattendedPaused"),
    backgroundPaused: t("adminAiCost.backgroundPaused"),
    enforceFinancialLimits: t("adminAiCost.enforceFinancialLimits"),
    paidFiveMinuteWorkspace: t("adminAiCost.paidFiveMinuteWorkspace"),
    paidFiveMinutePlatform: t("adminAiCost.paidFiveMinutePlatform"),
    unattendedHourlyWorkspace: t("adminAiCost.unattendedHourlyWorkspace"),
    unattendedDailyConversation: t("adminAiCost.unattendedDailyConversation"),
    platform: t("adminAiCost.platform"),
    workspace: t("adminAiCost.workspace"),
    conversation: t("adminAiCost.conversation"),
    daily: t("adminAiCost.daily"),
    monthly: t("adminAiCost.monthly"),
    feature: t("adminAiCost.feature"),
    model: t("adminAiCost.model"),
    attempts: t("adminAiCost.attempts"),
    input: t("adminAiCost.input"),
    output: t("adminAiCost.output"),
    estimated: t("adminAiCost.estimated"),
  };
  const client = useQueryClient();
  const [edit, setEdit] = useState<{settings: Settings; revision: string} | null>(null);
  const [reason, setReason] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [daily, setDaily] = useState("");
  const [monthly, setMonthly] = useState("");
  const query = useQuery({queryKey: [endpoint], queryFn: () => request(), refetchInterval: 30_000});
  const save = useMutation({
    mutationFn: (pending: {settings: Settings; revision: string}) => request({...pending, reason}),
    onSuccess: async () => {
      await client.invalidateQueries({queryKey: [endpoint]});
      setEdit(null);
      setReason("");
    },
  });
  const format = new Intl.NumberFormat(i18n.language, {style:"currency", currency:"USD", maximumFractionDigits: 4});
  const money = (value: string) => format.format(Number(value) / 1_000_000);
  const data = query.data;
  if (query.isPending) return <p role="status">{t("adminAiCost.loading")}</p>;
  if (!data) return <p role="alert">{t("adminAiCost.error")}</p>;
  const settings = edit?.settings ?? data.settings;
  const setDraft = (settings: Settings) => setEdit({ settings, revision: edit?.revision ?? data.revision });
  return <section className="space-y-5">
    <h2 className="text-lg font-semibold">{t("adminAiCost.title")}</h2>
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
      {(["today","month","settled","outstanding","blocked"] as const).map(key =>
        <div key={key} className="rounded border p-3">
          <dt className="text-sm">{labels[key]}</dt>
          <dd>{key === "blocked" ? data.totals[key] : money(data.totals[key])}</dd>
        </div>)}
    </dl>
    <div className="space-y-1" role="status">
      {data.alerts.map(alert => <p key={alert.period}>{alert.period === "day" ? t("adminAiCost.dailyAlert", {percent: alert.percent}) : t("adminAiCost.monthlyAlert", {percent: alert.percent})}</p>)}
      {data.reasons.map(row => <p key={row.reason + row.status}><bdi>{row.reason}</bdi> · {row.count}</p>)}
    </div>
    <form className="space-y-3 rounded border p-3" onSubmit={event => { event.preventDefault(); if (edit) save.mutate(edit); }}>
      <fieldset className="space-y-2">
        <legend className="font-medium">{t("adminAiCost.controls")}</legend>
        {(["paused","unattendedPaused","backgroundPaused","enforceFinancialLimits"] as const).map(key =>
          <label key={key} className="flex items-center gap-2">
            <input type="checkbox" checked={settings[key]} onChange={event => setDraft({...settings, [key]: event.target.checked})} />
            {labels[key]}
          </label>)}
        <p className="text-sm text-muted-foreground">{t("adminAiCost.shadowHelp")}</p>
        {(["paidFiveMinuteWorkspace","paidFiveMinutePlatform","unattendedHourlyWorkspace","unattendedDailyConversation"] as const).map(key =>
          <label key={key} className="block text-sm">
            {labels[key]}
            <Input type="number" min="1" required value={settings[key]}
              onChange={event => setDraft({...settings, [key]: Number(event.target.value)})} />
          </label>)}
      </fieldset>
      {(["platform","workspace","conversation"] as const).map(scope =>
        <fieldset key={scope} className="grid grid-cols-2 gap-2">
          <legend className="text-sm font-medium">{labels[scope]}</legend>
          {(["daily","monthly"] as const).map(period =>
            <label className="text-sm" key={period}>
              {labels[period]}
              <Input type="number" min="0.000001" step="0.000001" dir="ltr"
                value={settings[scope][period] === undefined ? "" : settings[scope][period]! / 1_000_000}
                onChange={event => setDraft({...settings, [scope]: {...settings[scope],
                  [period]: event.target.value ? Math.round(Number(event.target.value) * 1_000_000) : undefined}})} />
            </label>)}
        </fieldset>)}
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("adminAiCost.overrides")}</legend>
        <div className="grid gap-2 md:grid-cols-3">
          <Input aria-label={t("adminAiCost.workspaceId")} placeholder={t("adminAiCost.workspaceId")} value={workspaceId} onChange={event => setWorkspaceId(event.target.value)} />
          <Input type="number" min="0.000001" step="0.000001" aria-label={t("adminAiCost.daily")} placeholder={t("adminAiCost.daily")} value={daily} onChange={event => setDaily(event.target.value)} />
          <Input type="number" min="0.000001" step="0.000001" aria-label={t("adminAiCost.monthly")} placeholder={t("adminAiCost.monthly")} value={monthly} onChange={event => setMonthly(event.target.value)} />
        </div>
        <Button type="button" disabled={!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(workspaceId.trim()) || (!daily && !monthly)}
          onClick={() => setDraft({...settings, workspaceOverrides: {...settings.workspaceOverrides, [workspaceId.trim()]: {
            daily: daily ? Math.round(Number(daily) * 1_000_000) : undefined,
            monthly: monthly ? Math.round(Number(monthly) * 1_000_000) : undefined,
          }}})}>{t("adminAiCost.addOverride")}</Button>
        {Object.entries(settings.workspaceOverrides).map(([id, limit]) => <div className="flex flex-wrap items-center gap-2" key={id}>
          <bdi>{id}</bdi> {limit.daily ? money(String(limit.daily)) : "—"} / {limit.monthly ? money(String(limit.monthly)) : "—"}
          <Button type="button" variant="ghost" onClick={() => {
            const entries = Object.entries(settings.workspaceOverrides).filter(([key]) => key !== id);
            setDraft({...settings, workspaceOverrides: Object.fromEntries(entries)});
          }}>{t("adminAiCost.removeOverride")}</Button>
        </div>)}
      </fieldset>
      <label className="block text-sm">{t("adminAiCost.reason")}
        <Input maxLength={300} value={reason} onChange={event => setReason(event.target.value)} />
      </label>
      <Button type="submit" disabled={!edit || reason.trim().length < 3 || save.isPending}>{t("adminAiCost.save")}</Button>
      {save.isError && <p role="alert">{t("adminAiCost.error")}</p>}
    </form>
    <h3 className="font-medium">{t("adminAiCost.topWorkspaces")}</h3>
    <ul className="space-y-1">{data.workspaces.map(row => <li key={row.workspace_id ?? "unattributed"}>
      <bdi>{row.workspace_id ?? t("adminAiCost.unattributed")}</bdi> · {money(row.estimate)} · {row.attempts}
    </li>)}</ul>
    <h3 className="font-medium">{t("adminAiCost.breakdown")}</h3>
    <div className="overflow-x-auto">
      <table className="w-full text-start text-sm">
        <thead><tr>{["workspace","feature","model","attempts","input","output","estimated"].map(key =>
          <th key={key} scope="col" className="p-2 text-start">{labels[key]}</th>)}</tr></thead>
        <tbody>{data.usage.map(row => <tr className="border-t" key={JSON.stringify([row.workspace_id,row.feature,row.model])}>
          <td className="p-2"><bdi>{row.workspace_id ?? t("adminAiCost.unattributed")}</bdi></td>
          <td className="p-2">{row.feature}</td><td className="p-2">{row.model}</td><td className="p-2">{row.attempts}</td>
          <td className="p-2">{row.input_tokens}</td><td className="p-2">{row.output_tokens}</td><td className="p-2">{money(row.estimate)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}
