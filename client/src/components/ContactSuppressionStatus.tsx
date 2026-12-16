import { MarketingContactConsent } from "./MarketingContactConsent";
import { formatRegionalDate } from "@/lib/regionalFormatting";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
export function ContactSuppressionStatus({ contactId, identityRevision, email }: { contactId: string; identityRevision?: string; email?: string | null }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const path = `/api/marketing/contacts/${encodeURIComponent(contactId)}`;
  const history = useQuery({ queryKey: [path, "suppression", identityRevision], queryFn: async () => {
    const response = await fetch(`${path}/suppression`, { credentials: "include" });
    if (!response.ok) throw new Error("Suppression history request failed");
    return response.json() as Promise<{ canSuppress?: boolean; consentControlsAvailable?: boolean; history: Array<{ scope: string; reason: string; source: string; suppressed_at: string }> }>;
  }});
  const suppress = useMutation({ mutationFn: async () => {
    const response = await fetch(`${path}/dnc`, { method: "POST", credentials: "include" });
    if (!response.ok) throw new Error("Suppression update failed");
  }, onSuccess: () => queryClient.invalidateQueries() });
  return <section lang={i18n.resolvedLanguage || i18n.language || "en"} dir={i18n.dir?.() || ((i18n.resolvedLanguage || i18n.language || "en").startsWith("he") ? "rtl" : "ltr")} className="rounded-lg border p-4 space-y-2" aria-label={t("marketingCompliance.preferences", "Marketing preferences")}>
    <h2 className="font-semibold">{t("marketingCompliance.preferences", "Marketing preferences")}</h2>
    {history.data?.history?.map((entry, i) => <div key={i}><strong className="text-red-700">{entry.scope === "all" ? t("marketingCompliance.dnc", "Do not contact") : t("marketingCompliance.emailSuppressed", "Email marketing suppressed")}</strong><p>{entry.reason} · {entry.source} · {formatRegionalDate(new Date(entry.suppressed_at), i18n.language, { dateStyle: "medium", timeStyle: "short" })}</p></div>)}
    {history.data?.history?.some(entry => entry.scope === "all") ? <p>{t("marketingCompliance.stopped", "Promotional outreach is stopped. Reimporting does not re-enable contact.")}</p> : <Button variant="outline" disabled={!history.data?.canSuppress || suppress.isPending || history.isPending || history.isError} onClick={() => { if (window.confirm(t("marketingCompliance.confirmDnc", "Set permanent do not contact across channels? This cancels queued outreach, workflows and campaign enrollments and cannot be undone here."))) suppress.mutate(); }}>{t("marketingCompliance.setDnc", "Set do not contact across channels")}</Button>}
    {history.data && !history.data.canSuppress && <p>{t("marketingCompliance.missingIdentity", "Add a valid email or international phone number before setting do not contact.")}</p>}
    {history.data?.consentControlsAvailable && email && <MarketingContactConsent
      key={email} path={path} email={email} suppressed={history.data.history.length > 0} />}
    {(history.isError || suppress.isError) && <p role="alert">{suppress.isError ? t("marketingCompliance.dncError") : t("marketingCompliance.historyError")}</p>}
  </section>;
}
