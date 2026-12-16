import { useTranslation } from "react-i18next";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { MarketingBlockReason, MarketingEligibility, WorkspaceMarketingState } from "@shared/marketingEligibility";
import { MarketingWorkspaceControls } from "./MarketingWorkspaceControls";
import { Button } from "@/components/ui/button";

export function MarketingSenderSetup() {
  const { t, i18n } = useTranslation();
  function eligibilityReason(reason: MarketingBlockReason): string {
    switch (reason) {
      case "releaseHold": return t("marketingCompliance.status.releaseHold");
      case "pilotSetup": return t("marketingCompliance.status.pilotSetup");
      case "workspaceRestricted": return t("marketingCompliance.status.workspaceRestricted");
      case "testSetup": return t("marketingCompliance.status.testSetup");
      case "connectMailbox": return t("marketingCompliance.status.connectMailbox");
      case "verifyAddress": return t("marketingCompliance.status.verifyAddress");
      case "reconnectMailbox": return t("marketingCompliance.status.reconnectMailbox");
      case "reviewQueue": return t("marketingCompliance.status.reviewQueue");
      case "unsubscribeSetup": return t("marketingCompliance.status.unsubscribeSetup");
      case "prospectAccess": return t("marketingCompliance.status.prospectAccess");
      case "workspaceActivation": return t("marketingCompliance.status.workspaceActivation");
      case "unavailable": return t("marketingCompliance.status.unavailable");
    }
  }
  const queryClient = useQueryClient();
  const activation = useQuery({
    queryKey: ["marketing-activation"], refetchInterval: 30_000,
    queryFn: async (): Promise<WorkspaceMarketingState> => {
      const response = await fetch("/api/marketing/activation", { credentials: "include" });
      if (!response.ok) throw new Error("Marketing activation unavailable");
      return response.json();
    },
  });
  const [mailbox, setMailbox] = useState("");
  const [brand, setBrand] = useState("");
  const [address, setAddress] = useState("");
  const [verified, setVerified] = useState(false);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const profiles = useQuery({ queryKey: ["marketing-sender-profiles"], refetchInterval: 30_000, queryFn: async () => {
    const response = await fetch("/api/marketing/sender-profiles", { credentials: "include" });
    if (!response.ok) throw new Error(t("marketingCompliance.senderUnavailable", "Sender setup is unavailable"));
    return response.json() as Promise<{ eligibility: MarketingEligibility; mailboxes: Array<{ id: string; email: string; primary?: boolean }>; profiles: Array<{ mailbox_id: string; brand: string; postal_address: string; verified_at: string }> }>;
  }});
  const eligibility = profiles.isError
    ? { status: "actionRequired", reason: "unavailable" } as const
    : profiles.data?.eligibility;
  return <section lang={i18n.resolvedLanguage || i18n.language || "en"} dir={i18n.dir?.() || ((i18n.resolvedLanguage || i18n.language || "en").startsWith("he") ? "rtl" : "ltr")} className="rounded-xl border border-gray-200 bg-white p-4 space-y-3" aria-label={t("marketingCompliance.senderTitle", "Marketing sender setup")}>
    <h2 className="text-lg font-semibold">{t("marketingCompliance.senderTitle", "Marketing sender setup")}</h2>
    <div role="status">
      {eligibility && !activation.data?.available && <>
        <p className="font-semibold">{eligibility.status === "active" ? t("marketingCompliance.status.active") :
          eligibility.status === "disabled" ? t("marketingCompliance.status.disabled") : t("marketingCompliance.status.actionRequired")}</p>
        <p>{eligibility.status === "active"
          ? (eligibility.mode === "production-workspace" ? t("marketingCompliance.status.productionWorkspace")
            : eligibility.mode === "pilot" ? t("marketingCompliance.status.pilot") : t("marketingCompliance.status.test"))
          : eligibilityReason(eligibility.reason)}</p>
      </>}
    </div>
    <p>{t("marketingCompliance.senderInstructions")}</p>
    {profiles.data?.profiles?.map(p => <p key={p.mailbox_id}>{p.brand} · {p.postal_address} · {t("marketingCompliance.verified", "Verified")} {new Date(p.verified_at).toLocaleDateString()}</p>)}
    <form className="space-y-3" onSubmit={async event => {
      event.preventDefault(); setSaving(true); setStatus("");
      try {
        const response = await fetch(`/api/marketing/sender-profiles/${encodeURIComponent(mailbox)}`, { method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ brand, postalAddress: address, verified }) });
        if (!response.ok) throw new Error(t("marketingCompliance.saveError", "Unable to save"));
        setStatus(t("marketingCompliance.saved", "Sender address saved."));
        await queryClient.invalidateQueries({ queryKey: ["marketing-preview"] });
        await Promise.all([profiles.refetch(), activation.refetch()]);
      } catch (error) { setStatus(error instanceof Error ? error.message : t("marketingCompliance.saveError", "Unable to save")); }
      finally { setSaving(false); }
    }}>
      <label className="block">{t("marketingCompliance.connectedSender", "Connected sender")}<select required className="block rounded border p-2 w-full" value={mailbox} onChange={e => { const nextMailbox = e.target.value; const profile = profiles.data?.profiles?.find(p => p.mailbox_id === nextMailbox); setMailbox(nextMailbox); setBrand(profile?.brand || ""); setAddress(profile?.postal_address || ""); setVerified(false); setStatus(""); }}><option value="">{t("marketingCompliance.chooseSender", "Choose a sender")}</option>{profiles.data?.mailboxes?.map(m => <option key={m.id} value={m.id}>{m.email}</option>)}</select></label>
      <label className="block">{t("marketingCompliance.businessName", "Sender business name")}<input required maxLength={120} className="block rounded border p-2 w-full" value={brand} onChange={e => { setBrand(e.target.value); setVerified(false); }} /></label>
      <label className="block">{t("marketingCompliance.address", "Physical mailing address")}<textarea required minLength={10} maxLength={1000} className="block rounded border p-2 w-full" value={address} onChange={e => { setAddress(e.target.value); setVerified(false); }} /></label>
      <label className="block"><input type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} /> {t("marketingCompliance.attestation", "I verified that this is the sender’s current physical mailing address.")}</label>
      <Button disabled={!verified || saving} type="submit">{t("marketingCompliance.saveSender", "Save verified sender")}</Button>
    </form>
    {activation.data?.available && <MarketingWorkspaceControls state={activation.data}
      productionWorkspace={eligibility?.status === "active" && eligibility.mode === "production-workspace"}
      primarySender={profiles.data?.mailboxes.find(sender => sender.primary)} />}
    {activation.isError && <p role="alert">{t("marketingCompliance.status.unavailable")}</p>}
    {status && <p role="status">{status}</p>}
  </section>;
}
