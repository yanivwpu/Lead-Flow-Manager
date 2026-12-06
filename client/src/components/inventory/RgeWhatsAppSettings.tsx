import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Sparkles } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useTranslation } from "react-i18next";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { apiRequest } from "@/lib/queryClient";

interface AISettings {
  rgeWhatsAppAutoEnabled?: boolean;
  rgePropertyAutoSend?: boolean;
  rgePropertyFollowUpMinutes?: number;
  rgeWhatsAppAuto?: { installed: boolean; available: boolean; enabled: boolean; state: string; reason: string | null };
}

const settingsKey = ["/api/ai/settings"] as const;

export function RgeWhatsAppSettings() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: aiSettings } = useQuery<AISettings>({ queryKey: settingsKey, retry: false });
  const saveSettingsMutation = useMutation({
    mutationFn: (settings: Pick<AISettings, "rgeWhatsAppAutoEnabled" | "rgePropertyAutoSend" | "rgePropertyFollowUpMinutes">) =>
      apiRequest("PATCH", settingsKey[0], settings),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: settingsKey }),
    onError: () => toast({ title: t("common.error"), description: t("brain3d.settingsError"), variant: "destructive" }),
  });
  const whatsappAuto = aiSettings?.rgeWhatsAppAuto;
  const whatsappHoldLabels: Record<string, string> = {
    unverified_intent: t("brain3d.whatsappHold.unverified_intent"),
    human_review: t("brain3d.whatsappHold.human_review"),
    human_takeover: t("brain3d.whatsappHold.human_takeover"),
    human_typing: t("brain3d.whatsappHold.human_typing"),
    whatsapp_window_closed: t("brain3d.whatsappHold.whatsapp_window_closed"),
    chatbot_owns_reply: t("brain3d.whatsappHold.chatbot_owns_reply"),
    workflow_owns_reply: t("brain3d.whatsappHold.workflow_owns_reply"),
    realtor_handoff_awaiting_time: t("brain3d.whatsappHold.realtor_handoff_awaiting_time"),
    realtor_handoff_sent: t("brain3d.whatsappHold.realtor_handoff_sent"),
    fair_housing_redirect_sent: t("brain3d.whatsappHold.fair_housing_redirect_sent"),
    fair_housing_request_not_applied: t("brain3d.whatsappHold.fair_housing_request_not_applied"),
    confidence_or_grounding: t("brain3d.whatsappHold.confidence_or_grounding"),
    generation_unavailable: t("brain3d.whatsappHold.generation_unavailable"),
    reply_policy_hold: t("brain3d.whatsappHold.reply_policy_hold"),
    provider_auth_rejected: t("brain3d.whatsappHold.provider_auth_rejected"),
    action_invalid_output: t("brain3d.whatsappHold.action_invalid_output"),
    action_not_available: t("brain3d.whatsappHold.action_not_available"),
    action_low_confidence: t("brain3d.whatsappHold.action_low_confidence"),
    action_review_requested: t("brain3d.whatsappHold.action_review_requested"),
    draft_fair_housing: t("brain3d.whatsappHold.draft_fair_housing"),
    draft_ungrounded: t("brain3d.whatsappHold.draft_ungrounded"),
    draft_repeats_context: t("brain3d.whatsappHold.draft_repeats_context"),
    draft_out_of_scope: t("brain3d.whatsappHold.draft_out_of_scope"),
    draft_verification_unavailable: t("brain3d.whatsappHold.draft_verification_unavailable"),
    reply_context_changed: t("brain3d.whatsappHold.reply_context_changed"),
    delivery_unknown: t("brain3d.whatsappHold.delivery_unknown"),
    opt_out: t("brain3d.whatsappHold.opt_out"),
    canned_reply_configured: t("brain3d.whatsappHold.canned_reply_configured"),
    business_hours_policy: t("brain3d.whatsappHold.business_hours_policy"),
  };
  if (!whatsappAuto?.installed) return null;
  const active = whatsappAuto.state === "enabled";
  return (
    <Card className="min-w-0" data-testid="rge-ai-property-settings-card">
      <Collapsible>
        <CardHeader className="p-0">
          <CollapsibleTrigger className="group w-full rounded-xl p-4 text-start hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-green">
            <span className="block text-base font-semibold leading-none tracking-tight">
              <span className="flex items-start gap-2">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-brand-green" aria-hidden="true" />
                <span className="min-w-0 flex-1 leading-tight">{t("rgeApp.aiPropertyRecommendations")}</span>
                <ChevronDown className="h-4 w-4 shrink-0 text-slate-600 group-data-[state=open]:rotate-180" aria-hidden="true" />
              </span>
              <span className={cn("ms-6 mt-2 inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                active ? "border-emerald-200 text-emerald-800" : "border-slate-200 text-slate-600")}>
                {active ? t("inboxUi.active") : t("rgeApp.disabled")}
              </span>
            </span>
          </CollapsibleTrigger>
        </CardHeader>
        <CollapsibleContent>
          <CardContent className="space-y-2 px-4 pb-4">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                data-testid="rge-whatsapp-unattended-opt-in"
                checked={whatsappAuto.enabled === true}
                disabled={saveSettingsMutation.isPending || (!whatsappAuto.available &&
                  !whatsappAuto.enabled)}
                onChange={(event) => saveSettingsMutation.mutate({ rgeWhatsAppAutoEnabled: event.target.checked })}
              />
              {t("brain3d.whatsappUnattendedOptIn")}
            </label>
            <p className="text-xs text-slate-600">{t("brain3d.whatsappUnattendedHelp")}</p>
            <label className="block space-y-1 text-sm font-medium">
              <span>{t("brain3d.propertySendingMode")}</span>
              <select
                className="block w-full min-w-0 rounded-md border border-slate-200 bg-white p-2 text-sm"
                value={aiSettings?.rgePropertyAutoSend ? "auto" : "review"}
                disabled={saveSettingsMutation.isPending || (!whatsappAuto.available &&
                  !aiSettings?.rgePropertyAutoSend)}
                onChange={event => saveSettingsMutation.mutate({ rgePropertyAutoSend: event.target.value === "auto" })}
              >
                <option value="review">{t("brain3d.propertySendingReview")}</option>
                <option value="auto">{t("brain3d.propertySendingAuto")}</option>
              </select>
            </label>
            <label className="block space-y-1 text-sm font-medium">
              <span>{t("brain3d.propertyFollowUpDelay")}</span>
              <select
                className="block w-full min-w-0 rounded-md border border-slate-200 bg-white p-2 text-sm"
                value={aiSettings?.rgePropertyFollowUpMinutes ?? 5}
                disabled={saveSettingsMutation.isPending}
                onChange={event => saveSettingsMutation.mutate({ rgePropertyFollowUpMinutes: Number(event.target.value) })}
              >
                <option value={0}>{t("brain3d.propertyFollowUpOff")}</option>
                {[5, 10, 15, 30].map(minutes => (
                  <option key={minutes} value={minutes}>{t("brain3d.propertyFollowUpMinutes", { minutes })}</option>
                ))}
              </select>
            </label>
            <p className="text-xs font-medium text-slate-700" role="status">
              {active
                ? t("brain3d.whatsappUnattendedEnabled")
                : whatsappAuto.state === "unavailable"
                  ? t("brain3d.whatsappUnattendedUnavailable") : t("brain3d.whatsappUnattendedPaused")}
              {whatsappAuto.reason && (
                <> · {whatsappHoldLabels[whatsappAuto.reason] ?? t("brain3d.whatsappHold.other")}</>
              )}
            </p>
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}
