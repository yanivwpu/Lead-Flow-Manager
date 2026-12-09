import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function MarketingContactConsent({ path, email, suppressed }: { path: string; email: string; suppressed: boolean }) {
  const { t } = useTranslation();
  const [reference, setReference] = useState("");
  const [date, setDate] = useState("");
  const save = useMutation({
    mutationFn: async (optIn: boolean) => {
      const response = await fetch(`${path}/consent`, {
        method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(optIn ? { optIn, sourceReference: reference.trim(), consentAt: new Date(date).toISOString(), expectedEmail: email } : { optIn }),
      });
      if (!response.ok) throw new Error("Marketing consent update failed");
      return optIn;
    },
    onSuccess: () => { setReference(""); setDate(""); },
  });
  return <div className="space-y-2 border-t pt-3">
    <h3 className="font-medium">{t("marketingCompliance.workspace.consentTitle")}</h3>
    <p className="text-sm"><bdi>{email}</bdi></p>
    <form className="space-y-2" onSubmit={event => { event.preventDefault(); save.mutate(true); }}>
      <label className="block text-sm">{t("marketingCompliance.workspace.consentReference")}
        <Input required maxLength={500} value={reference} disabled={suppressed || save.isPending} onChange={event => setReference(event.target.value)} />
      </label>
      <label className="block text-sm">{t("marketingCompliance.workspace.consentDate")}
        <Input type="datetime-local" required value={date} disabled={suppressed || save.isPending} onChange={event => setDate(event.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={suppressed || !reference.trim() || !date || save.isPending}>{t("marketingCompliance.workspace.recordConsent")}</Button>
        <Button type="button" variant="outline" disabled={save.isPending} onClick={() => save.mutate(false)}>{t("marketingCompliance.workspace.revokeConsent")}</Button>
      </div>
    </form>
    {save.isSuccess && <p role="status">{save.data ? t("marketingCompliance.workspace.consentSaved") : t("marketingCompliance.workspace.consentRevoked")}</p>}
    {save.isError && <p role="alert">{t("marketingCompliance.saveError")}</p>}
  </div>;
}
