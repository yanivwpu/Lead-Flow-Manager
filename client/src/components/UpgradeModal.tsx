import type { TFunction } from "i18next";
import { formatRegionalDate, formatRegionalNumber } from "@/lib/regionalFormatting";
import { shopifyBillingNotice } from "@/lib/shopifyBillingPresentation";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getSubscriptionApiUrl, useShopifyShopHint } from "@/lib/shopifyBillingHint";
import { mustUseShopifyBilling } from "@/lib/shopifyBillingContext";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Zap, MessageSquare, Users, Phone, Sparkles, Loader2, Check, Info } from "lucide-react";
import { PROSPECT_AI_MONTHLY_QUOTAS } from "@shared/prospectAI";
import { PLAN_LIMITS } from "@shared/schema";
import { resolveInAppUpgradeCta } from "@shared/pricingProCta";
import { performInAppProUpgrade } from "@/lib/inAppProUpgrade";
import { inAppUpgradeCtaLabel } from "@/components/InAppProUpgradeButton";

export type UpgradeReason =
  | "conversation_limit"
  | "free_reply"
  | "add_user"
  | "add_whatsapp_number"
  | "add_team_member"
  | "conversation_assignment"
  | "automations_paid_plan"
  | "automations_upgrade_pro"
  | "team_invite_upgrade_starter"
  | "team_invite_upgrade_pro"
  | "prospect_ai_discoveries";

export interface ConversationLimitInfo {
  limit: number;
  used: number;
  planName: string;
  resetDate?: string | null;
}

interface UpgradeModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reason: UpgradeReason;
  currentPlan?: string;
  limitInfo?: ConversationLimitInfo;
}

type TargetPlan = "pro";

interface UpgradeContent {
  icon: React.ReactNode;
  title: string;
  description: string;
  targetPlan: TargetPlan;
  ctaText: string;
  benefits: string[];
}

function getUpgradeContent(t: TFunction): Record<
  Exclude<UpgradeReason, "automations_paid_plan">,
  UpgradeContent
> {
  return {
    conversation_limit: {
      icon: <MessageSquare className="h-8 w-8 text-amber-500" />,
      title: t("operationsSettings.quotaTitle"),
      description:
        "You've reached your monthly conversation limit for this plan.\nUpgrade your plan to continue creating new conversations, or wait until your next billing cycle for access to reset.",
      targetPlan: "pro",
      ctaText: "Upgrade Plan",
      benefits: [t("operationsSettings.capacity"), t("operationsSettings.sendCustomers"), t("operationsSettings.followUps")],
    },
    free_reply: {
      icon: <Zap className="h-8 w-8 text-brand-green" />,
      title: t("operationsSettings.freeReplyTitle"),
      description: t("operationsSettings.freeReplyHelp"),
      targetPlan: "pro",
      ctaText: "Upgrade to Pro",
      benefits: [t("operationsSettings.replyCustomers"), t("operationsSettings.capacity"), t("operationsSettings.crmNotes")],
    },
    add_user: {
      icon: <Users className="h-8 w-8 text-blue-500" />,
      title: t("operationsSettings.teamRequiresPro"),
      description: t("operationsSettings.teamCollab"),
      targetPlan: "pro",
      ctaText: "Upgrade to Pro",
      benefits: [t("operationsSettings.unlimited"), t("operationsSettings.capacity"), t("operationsSettings.teamInbox")],
    },
    add_whatsapp_number: {
      icon: <Phone className="h-8 w-8 text-emerald-600" />,
      title: t("operationsSettings.extraNumber"),
      description: t("operationsSettings.numberBrands"),
      targetPlan: "pro",
      ctaText: "Upgrade to Pro",
      benefits: [t("operationsSettings.multiChannel"), t("operationsSettings.capacity"), t("operationsSettings.unlimited")],
    },
    add_team_member: {
      icon: <Users className="h-8 w-8 text-blue-500" />,
      title: t("operationsSettings.teamLimitTitle"),
      description: t("operationsSettings.teamLimitHelp"),
      targetPlan: "pro",
      ctaText: "Upgrade Now",
      benefits: [
        t("operationsSettings.unlimited"),
        t("operationsSettings.sharedInbox"),
        t("operationsSettings.capacity"),
      ],
    },
    conversation_assignment: {
      icon: <Users className="h-8 w-8 text-blue-500" />,
      title: t("operationsSettings.assignmentTitle"),
      description: t("operationsSettings.assignmentHelp"),
      targetPlan: "pro",
      ctaText: "Upgrade to Pro",
      benefits: [t("operationsSettings.assignChats"), t("operationsSettings.pipelineCollab"), t("operationsSettings.capacity")],
    },
    automations_upgrade_pro: {
      icon: <Sparkles className="h-8 w-8 text-purple-500" />,
      title: t("operationsSettings.advancedTitle"),
      description: t("operationsSettings.advancedHelp"),
      targetPlan: "pro",
      ctaText: "Upgrade to Pro",
      benefits: [
        t("operationsSettings.appTriggers"),
        t("operationsSettings.capacity"),
        t("operationsSettings.teamChannel"),
      ],
    },
    team_invite_upgrade_starter: {
      icon: <Users className="h-8 w-8 text-blue-500" />,
      title: t("operationsSettings.inviteMore"),
      description:
        t("operationsSettings.freeLimit"),
      targetPlan: "pro",
      ctaText: "Upgrade to Pro",
      benefits: [
        t("operationsSettings.unlimited"),
        t("operationsSettings.capacity"),
        t("operationsSettings.sharedInbox"),
      ],
    },
    team_invite_upgrade_pro: {
      icon: <Users className="h-8 w-8 text-blue-500" />,
      title: t("operationsSettings.inviteMore"),
      description:
        t("operationsSettings.limitedTeam"),
      targetPlan: "pro",
      ctaText: "Upgrade to Pro",
      benefits: [
        t("operationsSettings.unlimited"),
        t("operationsSettings.capacity"),
        t("operationsSettings.advancedCrm"),
      ],
    },
    prospect_ai_discoveries: {
      icon: <Sparkles className="h-8 w-8 text-emerald-600" />,
      title: "Prospect Discovery limit reached",
      description:
        "You've reached your monthly Prospect AI discovery limit. Upgrade for more discoveries each month.",
      targetPlan: "pro",
      ctaText: "Upgrade Plan",
      benefits: [
        `Pro: ${PROSPECT_AI_MONTHLY_QUOTAS.pro} discoveries/month`,
        "AI Chatbot & Website Chat Widget",
        t("operationsSettings.unlimited"),
        `${PLAN_LIMITS.pro.conversationsPerMonth.toLocaleString("en-US")} active conversations`,
      ],
    },
  };
}

const PLAN_PRICES: Record<TargetPlan, string> = {
  pro: "$49",
};

function getAutomationsPaidPlanCopy(t: TFunction) {
  return {
    icon: <Sparkles className="h-8 w-8 text-purple-500" />,
    title: t("operationsSettings.automationTitle"),
    description: t("operationsSettings.automationHelp"),
    proBenefits: [
      t("operationsSettings.workflowBenefits"),
      t("operationsSettings.capacity"),
      t("operationsSettings.unlimited"),
    ],
  };
}

function buildConversationLimitDescription(t: TFunction, language: string, limitInfo?: ConversationLimitInfo): React.ReactNode {
  if (!limitInfo) {
    return (
      <>
        <span className="block">{t("operationsSettings.quotaReached")}</span>
        <span className="block mt-2">{t("operationsSettings.quotaNext")}</span>
      </>
    );
  }

  const resetDate = limitInfo.resetDate ? new Date(limitInfo.resetDate) : null;
  const limit = formatRegionalNumber(limitInfo.limit, language);

  return (
    <>
      <span className="block">{t("operationsSettings.quotaPlan", { plan: limitInfo.planName, limit })}</span>
      <span className="block mt-1">{t("operationsSettings.quotaUsed", { used: formatRegionalNumber(limitInfo.used, language), limit })}</span>
      <span className="block mt-2">{t("operationsSettings.quotaNext")}</span>
      {resetDate && Number.isFinite(resetDate.getTime()) && (
        <span className="block mt-2 font-medium text-gray-700">{t("operationsSettings.quotaReset", {
          date: formatRegionalDate(resetDate, language, { dateStyle: "long" }),
        })}</span>
      )}
    </>
  );
}

export function UpgradeModal({ open, onOpenChange, reason, currentPlan, limitInfo }: UpgradeModalProps) {
  const [loadingPlan, setLoadingPlan] = useState<TargetPlan | null>(null);
  const shopHint = useShopifyShopHint();
  const { toast } = useToast();
  const { t, i18n } = useTranslation();
  const automationsCopy = getAutomationsPaidPlanCopy(t);
  const p = "pricingPage";

  const isConversationLimit = reason === "conversation_limit";
  const isAutomationsPaidPlan = reason === "automations_paid_plan";

  const { data: subscription } = useQuery<{
    subscription: { plan: string; isShopify?: boolean; canStartInternalTrial?: boolean } | null;
  }>({
    queryKey: ["/api/subscription", shopHint ?? ""],
    queryFn: async () => {
      const res = await fetch(getSubscriptionApiUrl(), { credentials: "include" });
      if (res.status === 401) throw new Error("401");
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });

  const isShopify = mustUseShopifyBilling(subscription?.subscription, shopHint);
  const canStartInternalTrial = !!subscription?.subscription?.canStartInternalTrial;
  const inAppCtaKind = resolveInAppUpgradeCta({ canStartInternalTrial, isShopify });

  const content = useMemo(() => {
    if (isAutomationsPaidPlan) return null;
    const base = getUpgradeContent(t)[reason];
    if (reason === "automations_upgrade_pro" && isShopify) {
      return {
        ...base,
        description: t("operationsSettings.advancedShopify"),
      };
    }
    if (reason === "prospect_ai_discoveries") {
      return {
        ...base,
        description: `You've reached your monthly Prospect AI discovery limit. Upgrade to Pro for ${PROSPECT_AI_MONTHLY_QUOTAS.pro} discoveries per month.`,
        targetPlan: "pro" as TargetPlan,
        ctaText: "Upgrade to Pro",
      };
    }
    return base;
  }, [isAutomationsPaidPlan, reason, isShopify, currentPlan, t]);

  const runCheckout = async (plan: TargetPlan) => {
    setLoadingPlan(plan);
    try {
      const result = await performInAppProUpgrade(inAppCtaKind, { shopHint });
      if (result === "started_trial") {
        onOpenChange(false);
        window.location.reload();
        return;
      }
      if (result === "checkout" || result === "shopify" || result === "auth") {
        setLoadingPlan(null);
        return;
      }
      setLoadingPlan(null);
    } catch (error: any) {
      if (error?.message !== "session_expired") {
        toast({
          title: isShopify ? t(`${p}.shopifyToastTitle`) : t("operationsSettings.upgradeFailed"),
          description: isShopify
            ? shopifyBillingNotice(
                { code: error?.code, message: error?.message },
                t("shopifyConnection.reconnectBillingHelp"),
                t(`${p}.shopifyManagedPricingInstructions`),
              )
            : undefined,
          variant: isShopify ? "default" : "destructive",
        });
      }
      setLoadingPlan(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir={i18n.dir()} className="sm:max-w-md" data-testid="modal-upgrade">
        <DialogHeader className="text-center sm:text-center">
          <div className="flex justify-center mb-4">
            <div className="h-16 w-16 bg-gray-50 rounded-full flex items-center justify-center">
              {isAutomationsPaidPlan ? automationsCopy.icon : content!.icon}
            </div>
          </div>
          <DialogTitle className="text-xl font-bold text-gray-900" data-testid="text-upgrade-title">
            {isAutomationsPaidPlan ? automationsCopy.title : content!.title}
          </DialogTitle>
          <DialogDescription className="text-gray-600 mt-2 text-start" data-testid="text-upgrade-description">
            {isConversationLimit ? (
              buildConversationLimitDescription(t, i18n.language, limitInfo)
            ) : isAutomationsPaidPlan ? (
              <span className="whitespace-pre-line">{automationsCopy.description}</span>
            ) : (
              <span className="whitespace-pre-line">{content!.description}</span>
            )}
          </DialogDescription>
        </DialogHeader>

        {isAutomationsPaidPlan ? (
          <div className="space-y-4 my-2">
            <div className="bg-gray-50 rounded-lg p-4 border border-gray-100">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">Pro</p>
              <div className="flex items-baseline gap-1 mb-3">
                <span className="text-2xl font-bold text-gray-900">{PLAN_PRICES.pro}</span>
                <span className="text-gray-500 text-sm">{t("operationsSettings.monthly")}</span>
              </div>
              <ul className="space-y-2 mb-4">
                {automationsCopy.proBenefits.map((benefit, i) => (
                  <li key={i} className="flex items-center gap-2 text-sm text-gray-700">
                    <Check className="h-4 w-4 text-brand-green flex-shrink-0" />
                    {benefit}
                  </li>
                ))}
              </ul>
              <Button
                className="w-full bg-brand-green hover:bg-emerald-700 h-10"
                onClick={() => runCheckout("pro")}
                disabled={loadingPlan !== null}
                data-testid="button-upgrade-modal-pro"
                data-in-app-upgrade-cta={inAppCtaKind}
              >
                {loadingPlan === "pro" ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  inAppUpgradeCtaLabel(inAppCtaKind, t)
                )}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="bg-gray-50 rounded-lg p-4 my-4">
              <div className="flex items-baseline justify-center gap-1 mb-3">
                <span className="text-3xl font-bold text-gray-900">{PLAN_PRICES[content!.targetPlan]}</span>
                <span className="text-gray-500">{t("operationsSettings.monthly")}</span>
              </div>
              <ul className="space-y-2">
                {content!.benefits.map((benefit, i) => (
                  <li key={i} className="flex items-center gap-2 text-sm text-gray-700">
                    <Check className="h-4 w-4 text-brand-green flex-shrink-0" />
                    {benefit}
                  </li>
                ))}
              </ul>
            </div>

            <DialogFooter className="flex-col sm:flex-col gap-2">
              <Button
                className="w-full bg-brand-green hover:bg-emerald-700 h-12 text-base"
                onClick={() => runCheckout(content!.targetPlan)}
                disabled={loadingPlan !== null}
                data-testid="button-upgrade-modal-cta"
                data-in-app-upgrade-cta={inAppCtaKind}
              >
                {loadingPlan ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <>
                    <Zap className="h-5 w-5 me-2" />
                    {inAppCtaKind === "upgrade_pro"
                      ? `${inAppUpgradeCtaLabel(inAppCtaKind, t)} — ${PLAN_PRICES[content!.targetPlan]}${t("operationsSettings.monthly")}`
                      : inAppUpgradeCtaLabel(inAppCtaKind, t)}
                  </>
                )}
              </Button>
              <Button
                variant="ghost"
                className="w-full text-gray-500"
                onClick={() => onOpenChange(false)}
                disabled={loadingPlan !== null}
                data-testid="button-upgrade-modal-dismiss"
              >
                {t("operationsSettings.later")}
              </Button>
            </DialogFooter>
          </>
        )}

        {isAutomationsPaidPlan && (
          <DialogFooter className="flex-col sm:flex-col gap-2 sm:pt-0">
            <Button
              variant="ghost"
              className="w-full text-gray-500"
              onClick={() => onOpenChange(false)}
              disabled={loadingPlan !== null}
              data-testid="button-upgrade-modal-dismiss"
            >
              {t("operationsSettings.later")}
            </Button>
          </DialogFooter>
        )}

        {isConversationLimit && (
          <div className="flex items-start gap-2 px-1 pb-1">
            <Info className="h-3.5 w-3.5 text-gray-400 mt-0.5 flex-shrink-0" />
            <p className="text-xs text-gray-400" data-testid="text-upgrade-note">
              Existing conversations will remain accessible. This limit only affects creating new conversations.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
