import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { MarketingAdminAudit, MarketingAdminWorkspace } from "@shared/marketingEligibility";
import { MarketingUsage } from "@/components/settings/MarketingWorkspaceControls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const endpoint = "/api/admin/marketing/workspaces";
type WorkspacePage = { available: false } | { available: true; rows: MarketingAdminWorkspace[]; next: string | null };
async function request<T>(url: string, body?: object): Promise<T> {
  const response = await fetch(url, {
    credentials: "include",
    ...(body && { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

function WorkspaceDetails({ workspace }: { workspace: MarketingAdminWorkspace }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const path = `${endpoint}/${encodeURIComponent(workspace.id)}`;
  const audit = useQuery({
    queryKey: [endpoint, workspace.id, "audit"],
    queryFn: () => request<MarketingAdminAudit>(`${path}/audit`),
  });
  const [reason, setReason] = useState("");
  const [limit, setLimit] = useState<string | null>(null);
  const limitValue = limit ?? String(workspace.monthlyLimit ?? "");
  const save = useMutation({
    mutationFn: (change: { suspended: boolean; reason: string } | { limit: number | null }) =>
      request(`${path}/${"suspended" in change ? "suspension" : "monthly-limit"}`, change),
    onSuccess: async (_, change) => {
      if ("suspended" in change) setReason("");
      else setLimit(null);
      await client.invalidateQueries({ queryKey: [endpoint] });
    },
  });
  function actionLabel(action: string) {
    switch (action) {
      case "enable": return t("marketingCompliance.workspace.enable");
      case "disable": return t("marketingCompliance.workspace.disable");
      case "suspend": return t("marketingCompliance.workspace.suspend");
      case "restore": return t("marketingCompliance.workspace.restore");
      case "set_monthly_limit": return t("marketingCompliance.workspace.monthlyLimit");
      default: return action;
    }
  }
  function attemptLabel(status: string) {
    switch (status) {
      case "accepted": return t("marketingCompliance.workspace.deliveryAccepted");
      case "reserved": return t("marketingCompliance.workspace.deliveryReserved");
      case "ambiguous": return t("marketingCompliance.workspace.deliveryAmbiguous");
      case "rejected": return t("marketingCompliance.workspace.deliveryRejected");
      default: return status;
    }
  }
  return <div className="space-y-4 rounded-lg border bg-background p-4">
    <div><h3 className="font-semibold"><bdi>{workspace.name}</bdi></h3><p className="break-all text-sm text-muted-foreground"><bdi>{workspace.id}</bdi></p></div>
    {audit.isPending && <p role="status">{t("marketingCompliance.workspace.loading")}</p>}
    {audit.isError && <p role="alert">{t("marketingCompliance.status.unavailable")}</p>}
    {audit.data && <MarketingUsage usage={audit.data.usage} />}
    <div className="grid gap-4 md:grid-cols-2">
      <form className="space-y-2" onSubmit={event => { event.preventDefault(); save.mutate({ suspended: !workspace.suspended, reason: reason.trim() }); }}>
        <label className="block text-sm">{t("marketingCompliance.workspace.reason")}<Input required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
        <Button disabled={!reason.trim() || save.isPending} type="submit" variant="outline">
          {workspace.suspended ? t("marketingCompliance.workspace.restore") : t("marketingCompliance.workspace.suspend")}
        </Button>
      </form>
      <form className="space-y-2" onSubmit={event => { event.preventDefault(); save.mutate({ limit: limitValue ? Number(limitValue) : null }); }}>
        <label className="block text-sm">{t("marketingCompliance.workspace.monthlyLimit")}<Input type="number" min={1} max={2147483647} step={1} value={limitValue} onChange={event => setLimit(event.target.value)} /></label>
        <p className="text-sm text-muted-foreground">{t("marketingCompliance.workspace.limitHint")}</p>
        <Button disabled={save.isPending || limit === null} type="submit" variant="outline">{t("marketingCompliance.workspace.saveLimit")}</Button>
      </form>
    </div>
    {save.isError && <p role="alert">{t("marketingCompliance.saveError")}</p>}
    {audit.data && <div className="space-y-2">
      <h4 className="text-sm font-semibold">{t("marketingCompliance.workspace.audit")}</h4>
      {audit.data.events.length === 0 && <p className="text-sm">{t("marketingCompliance.workspace.noEvents")}</p>}
      <ul className="divide-y">{audit.data.events.map(event => <li key={event.id} className="py-2 text-sm">
        <p>{actionLabel(event.action)} · <time dateTime={event.at}>{new Date(event.at).toLocaleString(i18n.language)}</time> · <bdi>{event.actor}</bdi></p>
        {event.reason && <p dir="auto">{event.reason}</p>}
      </li>)}</ul>
      <h4 className="text-sm font-semibold">{t("marketingCompliance.workspace.deliveries")}</h4>
      {audit.data.attempts.length === 0 && <p className="text-sm">{t("marketingCompliance.workspace.noDeliveries")}</p>}
      <ul className="divide-y">{audit.data.attempts.map(attempt => <li key={attempt.id} className="py-2 text-sm">
        {attemptLabel(attempt.status)} · <time dateTime={attempt.at}>{new Date(attempt.at).toLocaleString(i18n.language)}</time>
      </li>)}</ul>
    </div>}
  </div>;
}

function PlatformMarketingRelease() {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const path = "/api/admin/marketing/platform-release";
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const status = useQuery({
    queryKey: [path],
    queryFn: () => request<{ available: false } | {
      available: true; enabled: boolean;
      events: Array<{ id: string; enabled: boolean; actor: string; reason: string; at: string }>;
    }>(path),
  });
  const save = useMutation({
    mutationFn: (enabled: boolean) => request(path, { enabled, reason: reason.trim() }),
    onSuccess: async () => {
      setReason("");
      setConfirmed(false);
      await client.invalidateQueries({ queryKey: [path] });
    },
  });
  if (status.isError) return <p role="alert">{t("marketingCompliance.status.unavailable")}</p>;
  const platform = status.data;
  if (!platform?.available) return null;

  return <div className="space-y-3 rounded-lg border p-4">
    <h3 className="font-semibold">{t("marketingCompliance.workspace.platformTitle")}</h3>
    <p>{platform.enabled ? t("marketingCompliance.workspace.platformOpen") : t("marketingCompliance.workspace.platformPaused")}</p>
    <form className="space-y-2" onSubmit={event => {
      event.preventDefault();
      if (reason.trim() && (platform.enabled || confirmed)) save.mutate(!platform.enabled);
    }}>
      <label className="block text-sm">{t("marketingCompliance.workspace.reason")}
        <Input required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
      </label>
      {!platform.enabled && <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
        {t("marketingCompliance.workspace.confirmPlatformOpen")}
      </label>}
      <Button type="submit" variant={platform.enabled ? "destructive" : "outline"}
        disabled={!reason.trim() || (!platform.enabled && !confirmed) || save.isPending}>
        {platform.enabled ? t("marketingCompliance.workspace.pausePlatform") : t("marketingCompliance.workspace.openPlatform")}
      </Button>
    </form>
    {save.isError && <p role="alert">{t("marketingCompliance.saveError")}</p>}
    <ul className="divide-y">{platform.events.map(event => <li key={event.id} className="py-2 text-sm">
      <p>{event.enabled ? t("marketingCompliance.workspace.platformOpen") : t("marketingCompliance.workspace.platformPaused")}
        {" · "}<time dateTime={event.at}>{new Date(event.at).toLocaleString(i18n.language)}</time>{" · "}<bdi>{event.actor}</bdi></p>
      <p dir="auto">{event.reason}</p>
    </li>)}</ul>
  </div>;
}

export function AdminMarketingTab() {
  const { t, i18n } = useTranslation();
  const [cursors, setCursors] = useState([""]);
  const [selected, setSelected] = useState("");
  const after = cursors.at(-1) ?? "";
  const list = useQuery({
    queryKey: [endpoint, after],
    queryFn: () => request<WorkspacePage>(`${endpoint}?after=${encodeURIComponent(after)}`),
  });
  const page = list.data?.available ? list.data : null;
  const workspace = page?.rows.find(row => row.id === selected);
  return <section dir={i18n.dir()} className="space-y-4">
    <h2 className="text-lg font-semibold">{t("marketingCompliance.workspace.adminTitle")}</h2>
    {list.isPending && <p role="status">{t("marketingCompliance.workspace.loading")}</p>}
    {list.isError && <p role="alert">{list.error.message === "403" || list.error.message === "401"
      ? t("marketingCompliance.workspace.adminSession") : t("marketingCompliance.status.unavailable")}</p>}
    {list.data?.available === false && <p>{t("marketingCompliance.workspace.held")}</p>}
    {page && <>
      <PlatformMarketingRelease />
      <ul className="grid gap-2 sm:grid-cols-2">{page.rows.map(row => <li key={row.id}>
        <button type="button" aria-pressed={selected === row.id} onClick={() => setSelected(row.id)}
          className="flex w-full items-center justify-between gap-3 rounded-md border p-3 text-start text-sm hover:bg-muted aria-pressed:border-primary aria-pressed:bg-muted">
          <bdi className="break-words">{row.name}</bdi>
          <span>{row.suspended ? t("marketingCompliance.workspace.suspended") :
            row.enabled ? t("marketingCompliance.workspace.enabled") : t("marketingCompliance.status.disabled")}</span>
        </button>
      </li>)}</ul>
      {page.rows.length === 0 && <p>{t("marketingCompliance.workspace.noWorkspaces")}</p>}
      <div className="flex gap-2">
        <Button type="button" variant="outline" disabled={cursors.length === 1} onClick={() => { setSelected(""); setCursors(cursors.slice(0, -1)); }}>{t("marketingCompliance.workspace.previous")}</Button>
        {page.next !== null && <Button type="button" variant="outline" onClick={() => { setSelected(""); setCursors([...cursors, page.next!]); }}>{t("marketingCompliance.workspace.next")}</Button>}
      </div>
      {workspace && <WorkspaceDetails key={workspace.id} workspace={workspace} />}
    </>}
  </section>;
}
