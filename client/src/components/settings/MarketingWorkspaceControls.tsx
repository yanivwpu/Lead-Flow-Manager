import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { MARKETING_COMPLIANCE_VERSION, type WorkspaceMarketingState, type WorkspaceMarketingUsage } from "@shared/marketingEligibility";
import { Button } from "@/components/ui/button";

export function MarketingUsage({ usage }: { usage: WorkspaceMarketingUsage }) {
  const { t, i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language);
  return <dl className="grid gap-3 text-sm sm:grid-cols-3">
    <div><dt>{t("marketingCompliance.workspace.daily")}</dt>
      <dd>{format.format(usage.daily)} / {format.format(usage.dailyLimit)}</dd>
      <dd>{t("marketingCompliance.workspace.accepted", { value: format.format(usage.dailyAccepted) })}</dd></div>
    <div><dt>{t("marketingCompliance.workspace.monthly")}</dt>
      <dd>{format.format(usage.monthly)} / {usage.monthlyLimit === null ? t("marketingCompliance.workspace.noOverride") : format.format(usage.monthlyLimit)}</dd>
      <dd>{t("marketingCompliance.workspace.accepted", { value: format.format(usage.monthlyAccepted) })}</dd></div>
    <div><dt>{t("marketingCompliance.workspace.hourly")}</dt><dd>{format.format(usage.mailboxHourlyLimit)}</dd></div>
  </dl>;
}

export function MarketingWorkspaceControls({ state, primarySender, productionWorkspace }: {
  state: WorkspaceMarketingState;
  primarySender?: { id: string; email: string };
  productionWorkspace?: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [accepted, setAccepted] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async (enabled: boolean) => {
      if (!state.available) throw new Error("releaseHold");
      const result = await fetch("/api/marketing/activation", {
        method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(enabled ? { enabled, mailboxId: primarySender?.id, acceptedVersion: accepted } : { enabled }),
      });
      if (!result.ok) {
        const body = await result.json().catch(() => null);
        throw new Error(body?.code ?? "unavailable");
      }
    },
    onSuccess: async () => {
      setAccepted(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["marketing-activation"] }),
        queryClient.invalidateQueries({ queryKey: ["marketing-sender-profiles"] }),
      ]);
    },
  });
  if (!state.available) return null;

  function errorLabel(code: string | null) {
    switch (code) {
      case "sender": return t("marketingCompliance.workspace.senderRequired");
      case "compliance": return t("marketingCompliance.workspace.reviewTerms");
      case "entitlement": return t("marketingCompliance.workspace.planRequired");
      case "suspended": return t("marketingCompliance.workspace.suspended");
      case "releaseHold": return t("marketingCompliance.workspace.held");
      case "unavailable": return t("marketingCompliance.status.unavailable");
      default: return null;
    }
  }
  const status = state.status === "active" ? t("marketingCompliance.status.active")
    : state.status === "suspended" ? t("marketingCompliance.workspace.suspended")
    : state.status === "actionRequired" ? t("marketingCompliance.status.actionRequired")
    : t("marketingCompliance.status.disabled");
  const termsAvailable = state.compliance.version === MARKETING_COMPLIANCE_VERSION;
  const canEnable = termsAvailable && primarySender && (state.status === "disabled" || state.reason === "compliance" ||
    (state.enabled && state.reason === "sender"));

  return <div className="space-y-3 border-t pt-4">
    <p role="status" className="font-medium">{status}</p>
    {state.status === "active" && productionWorkspace && <p className="text-sm">{t("marketingCompliance.status.productionWorkspace")}</p>}
    {!termsAvailable && <p role="alert">{t("marketingCompliance.workspace.reviewTerms")}</p>}
    {state.reason && <p className="text-sm">{state.reason === "releaseHold"
      ? t("marketingCompliance.workspace.platformPaused") : errorLabel(state.reason)}</p>}
    {primarySender && <p className="text-sm">{t("marketingCompliance.workspace.primary")} <bdi>{primarySender.email}</bdi></p>}
    <MarketingUsage usage={state.usage} />
    <p className="text-sm text-muted-foreground">{t("marketingCompliance.workspace.quotaNote")}</p>
    {canEnable && <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" checked={accepted === state.compliance.version}
        onChange={event => setAccepted(event.target.checked ? state.compliance.version : null)} />
      <span>{t("marketingCompliance.workspace.terms")}</span>
    </label>}
    <div className="flex flex-wrap gap-2">
      {canEnable && <Button type="button" disabled={accepted !== state.compliance.version || save.isPending} onClick={() => save.mutate(true)}>
        {t("marketingCompliance.workspace.enable")}
      </Button>}
      {state.enabled && <Button type="button" variant="outline" disabled={save.isPending} onClick={() => save.mutate(false)}>
        {t("marketingCompliance.workspace.disable")}
      </Button>}
    </div>
    {save.isError && <p role="alert" className="text-sm text-destructive">{errorLabel(save.error.message) ?? t("marketingCompliance.saveError")}</p>}
  </div>;
}
