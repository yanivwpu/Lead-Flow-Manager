import { useMobileDataReadiness } from "@/hooks/use-mobile-data-readiness";
import { prospectOutreachLabel } from "@/lib/prospectOutreachPresentation";
import { formatRegionalDate, formatRegionalNumber } from "@/lib/regionalFormatting";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useSearch } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  CheckSquare,
  Inbox,
  Send,
  Trophy,
  Brain,
  Check,
  ChevronDown,
  Loader2,
  MapPin,
  Radar,
  Search,
  Star,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "@/hooks/use-toast";
import { useSubscription } from "@/lib/subscription-context";
import { UpgradeModal } from "@/components/UpgradeModal";
import {
  nextProspectAiQuotaUpgradePlan,
  getProspectAiMonthlyQuota,
  prospectAiPlanDisplayName,
} from "@shared/prospectAI";
import type { SubscriptionPlan } from "@shared/schema";
import {
  PROSPECT_AI_PATH,
  normalizeProspectAiPlanLabel,
  useActivateProspectAi,
  useActiveDiscoveryBatch,
  useDiscardDiscoverySearch,
  useProspectAiActivity,
  useProspectAiDiscover,
  useProspectAiStatus,
  useProspectAiWonCustomers,
  useProspectAiWonStats,
  useSendDiscoverToReview,
  type ProspectAiDiscoverResult,
  type ProspectAiDiscoveryExcludedSample,
  type ProspectAiStatus,
  milesToRadiusKm,
  radiusKmToMilesDisplay,
} from "@/lib/prospectAi";
import { formatProspectAiRate } from "@shared/prospectAI";
import {
  PROSPECT_AI_PRIMARY_TABS,
  buildActivityAiAssistantModel,
  buildProspectActivityTimeline,
  mapProspectActivityApiToFeedItems,
  type ProspectActivityFeedKind,
} from "@shared/prospectAiDisplay";
import { isProspectInInboxJourney } from "@shared/prospectAiReviewState";
import { AiGrowthAssistantCard } from "@/components/prospectAi/AiGrowthAssistantCard";
import {
  ProspectAiEmptyState,
  ProspectAiPageLayout,
  ProspectAiTabBody,
} from "@/components/prospectAi/ProspectAiPageLayout";
import { ProspectAiCardArt } from "@/components/growthEngines/ProspectAiCardArt";
import { ProspectAiOnboarding } from "@/components/prospectAi/ProspectAiOnboarding";
import { GhlProspectImport, ProspectImportHistoryPanel } from "@/components/settings/GhlProspectImport";
import { ProspectIntelligencePanel } from "@/components/settings/ProspectIntelligencePanel";
import { ProspectOutreachQueuePanel } from "@/components/settings/ProspectOutreachQueuePanel";
import { useAuth } from "@/lib/auth-context";
import { trackGa4EventWhenReady } from "@/lib/ga4Events";
import {
  focusProspectAiDiscoverForm,
  isProspectAiOnboardingComplete,
  markProspectAiOnboardingComplete,
  trackProspectAiGuideEvent,
} from "@/lib/prospectAiOnboarding";
import type {
  ProspectIntelligenceJobSummary,
  ProspectImportHistoryItem,
  ProspectIntelligenceListItem,
} from "@shared/prospectImport";
import { TEMPLATES_GROWTH_ENGINES_TAB_PATH } from "@/lib/growthEnginesCatalog";
import { cn } from "@/lib/utils";
import { PROSPECT_AI_TAB_PANEL_CLASS } from "@shared/prospectAiLayout";

type WorkspaceTab = "discover" | "review" | "campaign" | "inbox" | "activity" | "won";

function parseTab(raw: string | null): WorkspaceTab {
  if (
    raw === "review" ||
    raw === "campaign" ||
    raw === "inbox" ||
    raw === "activity" ||
    raw === "won"
  ) {
    return raw;
  }
  return "discover";
}

function resultLabel(row: ProspectAiDiscoverResult, fallback: string): string {
  return (
    row.businessName ||
    row.name ||
    (typeof row.title === "string" ? row.title : null) ||
    fallback
  );
}

function resolveStatusPlan(plan: string | null | undefined): SubscriptionPlan {
  const normalized = String(plan || "")
    .trim()
    .toLowerCase();
  if (normalized.includes("pro")) return "pro";
  if (normalized.includes("starter")) return "starter";
  return "free";
}

function quotaLimitMessage(t: TFunction, language: string, plan: SubscriptionPlan) {
  const next = nextProspectAiQuotaUpgradePlan(plan);
  const detail = next ? t("prospectAiDiscovery.quotaUpgrade", {
    plan: prospectAiPlanDisplayName(next),
    total: formatRegionalNumber(getProspectAiMonthlyQuota(next), language),
  }) : t("prospectAiDiscovery.quotaResetNext");
  return `${t("prospectAiDiscovery.exhausted")} ${detail}`;
}

function discoveryReasonLabel(t: TFunction, reason?: string | null) {
  switch (reason) {
    case "social_profile_as_website": return t("prospectAiDiscovery.socialWebsite");
    case "uncertain_category":
    case "category_uncertain": return t("prospectAiDiscovery.categoryUncertain");
    case "uncertain_industry_relevance": return t("prospectAiDiscovery.industryUncertain");
    case "limited_business_details": return t("prospectAiDiscovery.limitedDetails");
    case "likely_duplicate": return t("prospectAiDiscovery.duplicates");
    case "possible_existing_workspace_match": return t("prospectAiDiscovery.possibleMatch");
    case "possible_branch_duplicate":
    case "possible_branch": return t("prospectAiDiscovery.possibleBranch");
    case "industry_mismatch": return t("prospectAiDiscovery.industryMismatch");
    default: return reason?.replace(/_/g, " ") || t("prospectAiDiscovery.attention");
  }
}

function discoveryStopLabel(t: TFunction, reason?: string) {
  switch (reason) {
    case "target_reached": return t("prospectAiDiscovery.targetReached");
    case "source_exhausted": return t("prospectAiDiscovery.sourceExhausted");
    case "rate_limited": return t("prospectAiDiscovery.rateLimited");
    case "timeout": return t("prospectAiDiscovery.timedOut");
    case "user_cancelled": return t("prospectAiDiscovery.discoveryCancelled");
    case "provider_error": return t("prospectAiDiscovery.providerError");
    case "no_more_unique_results": return t("prospectAiDiscovery.noMoreUnique");
    case "quota_exhausted": return t("prospectAiDiscovery.limitReached");
    case "max_provider_calls": return t("prospectAiDiscovery.maxCalls");
    default: return reason?.replace(/_/g, " ") || "—";
  }
}

function QuotaMeter({
  status,
  onUpgrade,
}: {
  status: ProspectAiStatus;
  onUpgrade?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const number = (value: number) => formatRegionalNumber(value, i18n.language);
  const used = Math.max(0, status.used ?? 0);
  const monthlyQuota = Math.max(0, status.monthlyQuota ?? 0);
  const remaining = Math.max(0, status.remaining ?? monthlyQuota - used);
  const pct =
    monthlyQuota > 0 ? Math.min(100, Math.round((used / monthlyQuota) * 100)) : 0;
  const exhausted = monthlyQuota > 0 && remaining <= 0;
  const nearing =
    !exhausted && monthlyQuota > 0 && (remaining / monthlyQuota <= 0.15 || remaining <= 15);
  const plan = resolveStatusPlan(status.plan);
  const canUpgrade = Boolean(nextProspectAiQuotaUpgradePlan(plan));
  const exhaustedMessage = quotaLimitMessage(t, i18n.language, plan);

  return (
    <div
      className="rounded-xl border border-gray-200/90 bg-white p-4 shadow-sm"
      data-testid="prospect-ai-quota-meter"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 text-pretty">
            {t("prospectAiDiscovery.quota")}
          </p>
          <p className="mt-1 text-sm text-gray-800">
            {t("prospectAiDiscovery.quotaUsed", { used: number(used), quota: number(monthlyQuota) })}
            {!exhausted ? (
              <span className="text-gray-500">
                {" · "}
                {t("prospectAiDiscovery.remaining", { total: number(remaining) })}
              </span>
            ) : null}
          </p>
          <p className="mt-0.5 text-xs text-gray-500">{t("prospectAiDiscovery.reset")}</p>
        </div>
        <Badge variant="outline" className="capitalize shrink-0">
          {status.plan || "Plan"}
        </Badge>
      </div>
      <Progress
        value={pct}
        className="mt-3 h-2"
        aria-label={t("prospectAiDiscovery.quotaUsed", { used: number(used), quota: number(monthlyQuota) })}
      />
      {exhausted ? (
        <div className="mt-3 space-y-2">
          <p className="text-sm text-amber-900" data-testid="prospect-ai-quota-exhausted">
            {exhaustedMessage}
          </p>
          {canUpgrade && onUpgrade ? (
            <Button
              type="button"
              size="sm"
              className="bg-brand-green hover:bg-brand-green/90"
              onClick={onUpgrade}
              data-testid="prospect-ai-quota-upgrade"
            >
              {t("prospectAiDiscovery.upgrade")}
            </Button>
          ) : null}
        </div>
      ) : nearing ? (
        <p className="mt-3 text-sm text-amber-800">
          {t("prospectAiDiscovery.nearing")}
        </p>
      ) : null}
    </div>
  );
}

function AiBrainPanel({ status }: { status: ProspectAiStatus }) {
  const brainConfigured = Boolean(status.aiBrain?.configured);

  return (
    <div
      className="relative overflow-hidden rounded-xl border border-violet-200/55 bg-gradient-to-br from-white via-violet-50/35 to-purple-50/25 px-3.5 py-3 shadow-sm shadow-violet-500/[0.06] ring-1 ring-violet-100/70 sm:px-4 sm:py-3.5"
      data-testid="prospect-ai-brain-education"
    >
      <div
        className="pointer-events-none absolute -right-6 -top-8 h-24 w-24 rounded-full bg-violet-400/15 blur-2xl"
        aria-hidden
      />
      <div className="relative flex min-w-0 items-start gap-2.5">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-violet-200/80 bg-white text-violet-600 shadow-sm shadow-violet-500/10">
          <Brain className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 gap-y-1">
            <h3 className="text-sm font-semibold tracking-tight text-violet-950 text-pretty">
              Make Prospect AI even smarter with AI Brain
            </h3>
            {brainConfigured ? (
              <Badge
                className="border border-violet-200/80 bg-white/90 px-1.5 py-0 text-[10px] font-semibold uppercase tracking-wide text-violet-700 shadow-none"
                data-testid="prospect-ai-brain-connected-badge"
              >
                Connected
              </Badge>
            ) : null}
          </div>
          <p className="mt-0.5 text-xs leading-snug text-violet-900/75 text-pretty sm:text-[13px]">
            With AI Brain, Prospect AI can go deeper — analyzing each prospect, identifying stronger
            opportunities, creating more personalized outreach, and recommending the best next steps.
          </p>
        </div>
      </div>
    </div>
  );
}

function ActivationScreen({
  onActivated,
}: {
  onActivated: (status: ProspectAiStatus) => void;
}) {
  const { t, i18n } = useTranslation();
  const { data: subscription } = useSubscription();
  const plan =
    subscription?.limits?.effectivePlan ||
    subscription?.limits?.plan ||
    subscription?.subscription?.effectivePlan ||
    subscription?.subscription?.plan ||
    null;
  const activate = useActivateProspectAi();
  const normalizedPlan = normalizeProspectAiPlanLabel(plan);
  const planLabel = normalizedPlan === "other" ? null : normalizedPlan;
  const plans: SubscriptionPlan[] = planLabel ? [planLabel] : ["free", "starter", "pro"];
  const nextPlan = planLabel ? nextProspectAiQuotaUpgradePlan(planLabel) : null;
  if (nextPlan) plans.push(nextPlan);
  const allowance = (value: SubscriptionPlan) => formatRegionalNumber(getProspectAiMonthlyQuota(value), i18n.language);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-8 sm:py-10">
      <div className="overflow-hidden rounded-2xl border border-emerald-200/70 shadow-sm">
        <ProspectAiCardArt className="h-36 w-full sm:h-40" />
      </div>

      <div className="space-y-2.5 text-center">
        <div className="inline-flex items-center gap-1.5 text-brand-green">
          <Star className="h-4 w-4 fill-current" aria-hidden />
          <span className="text-xs font-semibold uppercase tracking-wide">{t("prospectAiDiscovery.growthEngine")}</span>
        </div>
        <h1 className="font-display text-3xl font-semibold tracking-tight text-gray-900 sm:text-4xl">
          Prospect AI
        </h1>
        <p className="mx-auto max-w-xl text-sm leading-relaxed text-gray-600 sm:text-base">
          {t("prospectAiManagement.activateIntro")}
        </p>
      </div>

      <div className="rounded-2xl border border-gray-200/90 bg-white p-5 shadow-sm sm:p-6">
        <ul className="space-y-2.5 text-sm text-gray-700">
          {[
            t("prospectAiManagement.activationFind"),
            t("prospectAiManagement.activationFit"),
            t("prospectAiManagement.activationInbox"),
          ].map((line) => (
            <li key={line} className="flex gap-2.5">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-green" />
              <span>{line}</span>
            </li>
          ))}
        </ul>

        <div className="mt-5 rounded-xl border border-gray-100 bg-gray-50/80 px-3.5 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
            {planLabel ? t("prospectAiManagement.includedPlan", { plan: prospectAiPlanDisplayName(planLabel) }) : t("prospectAiManagement.included")}
          </p>
          {plans.map((entry, index) => (
            <p key={entry} className={index === 0 ? "mt-1 text-sm font-medium tabular-nums text-gray-900" : "mt-0.5 text-xs tabular-nums text-gray-500"}>
              {entry === planLabel ? t("prospectAiManagement.perMonth", { total: allowance(entry) })
                : t("prospectAiManagement.planAllowance", { plan: prospectAiPlanDisplayName(entry), total: allowance(entry) })}
            </p>
          ))}
          <Link
            href="/pricing"
            className="mt-2 inline-block text-xs font-medium text-brand-green hover:underline"
          >{t("prospectAiManagement.viewPlanLimits")}
          </Link>
        </div>

        <Button
          className="mt-5 w-full bg-brand-green text-white hover:bg-brand-green/90 sm:w-auto"
          disabled={activate.isPending}
          onClick={() => {
            activate.mutate(undefined, {
              onSuccess: (data) => {
                toast({ title: t("prospectAiManagement.prospectAiActivated") });
                onActivated({ ...data, activated: true });
              },
              onError: (err: Error) =>
                toast({
                  title: t("prospectAiManagement.activationFailed"),
                  description: err.message,
                  variant: "destructive",
                }),
            });
          }}
          data-testid="prospect-ai-activate"
        >
          {activate.isPending ? (
            <>
              <Loader2 className="me-2 h-4 w-4 animate-spin" />{t("prospectAiManagement.activating")}
            </>
          ) : (
            <>{t("prospectAiManagement.activate")}
              <ArrowRight className="ms-2 rtl:rotate-180 h-4 w-4" />
            </>
          )}
        </Button>
      </div>

      <p className="text-center text-sm text-gray-500">
        <Link href={TEMPLATES_GROWTH_ENGINES_TAB_PATH} className="text-brand-green hover:underline">{t("prospectAiManagement.backToGrowthEngines")}
        </Link>
      </p>
    </div>
  );
}

function DiscoverTab({ status: initialStatus }: { status: ProspectAiStatus }) {
  const { t, i18n } = useTranslation();
  const number = (value: number) => formatRegionalNumber(value, i18n.language);
  const statusQuery = useProspectAiStatus();
  const status = statusQuery.data ?? initialStatus;
  const [, setNavLocation] = useLocation();
  const searchString = useSearch();
  const [businessType, setBusinessType] = useState("");
  const [location, setLocation] = useState("");
  const [radiusMiles, setRadiusMiles] = useState("");
  const [targetCount, setTargetCount] = useState<25 | 50 | 100 | 250>(50);
  const [locationExpansion, setLocationExpansion] = useState<"exact" | "nearby" | "metro">(
    "nearby",
  );
  const [searchId, setSearchId] = useState<string | null>(null);
  const [results, setResults] = useState<ProspectAiDiscoverResult[]>([]);
  const [diagnostics, setDiagnostics] = useState<import("@/lib/prospectAi").ProspectAiDiscoveryDiagnostics | null>(null);
  const [excluded, setExcluded] = useState<ProspectAiDiscoveryExcludedSample[]>([]);
  const [resultFilter, setResultFilter] = useState<
    "ready" | "possible_duplicate" | "already_exists" | "already_archived" | "rejected"
  >("ready");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [ghlOpen, setGhlOpen] = useState(() => new URLSearchParams(window.location.search).get("import") === "1");
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);
  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [restoredFromBatch, setRestoredFromBatch] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const discoverAbortRef = useRef<AbortController | null>(null);

  const discover = useProspectAiDiscover();
  const quotaExhausted = Math.max(0, status.remaining ?? 0) < 1;
  const statusPlan = resolveStatusPlan(status.plan);
  const canUpgradeQuota = Boolean(nextProspectAiQuotaUpgradePlan(statusPlan));
  const sendToReview = useSendDiscoverToReview(searchId);
  const discardBatch = useDiscardDiscoverySearch();
  const activeBatchQuery = useActiveDiscoveryBatch({ enabled: status.activated !== false });

  useEffect(() => {
    const data = activeBatchQuery.data;
    if (!data) return;
    const nextResults = data.results ?? [];
    const nextSearchId = data.search?.id ?? null;
    if (nextResults.length === 0) {
      if (restoredFromBatch || searchId) {
        setSearchId(null);
        setResults([]);
        setSelectedIds(new Set());
        setRestoredFromBatch(false);
      }
      return;
    }
    setSearchId(nextSearchId);
    setResults(nextResults);
    setSelectedIds(new Set(nextResults.map((r) => r.id)));
    setRestoredFromBatch(true);
    if (data.diagnostics) setDiagnostics(data.diagnostics);
    if (data.diagnostics?.excludedSamples) setExcluded(data.diagnostics.excludedSamples);
    if (data.search?.businessType) setBusinessType(String(data.search.businessType));
    if (data.search?.location) setLocation(String(data.search.location));
    if (data.search?.radiusKm != null) {
      setRadiusMiles(radiusKmToMilesDisplay(Number(data.search.radiusKm)));
    }
  }, [activeBatchQuery.data]);

  // Discovery stays discovery-focused: usable needs-attention folds into Ready for Review.
  // Review stage carries the reason for user judgement.
  const readyResults = useMemo(() => results, [results]);
  const needsAttentionCount = useMemo(
    () => results.filter((r) => r.disposition === "needs_attention").length,
    [results],
  );
  const alreadyExistsSamples = useMemo(
    () => excluded.filter((e) => e.disposition === "already_exists"),
    [excluded],
  );
  const alreadyArchivedSamples = useMemo(
    () => excluded.filter((e) => e.disposition === "already_archived"),
    [excluded],
  );
  const rejectedSamples = useMemo(
    () => excluded.filter((e) => e.disposition === "rejected"),
    [excluded],
  );
  const possibleDuplicateSamples = useMemo(
    () => excluded.filter((e) => e.disposition === "possible_duplicate"),
    [excluded],
  );

  const restoreArchivedMutation = useMutation({
    mutationFn: async (contactId: string) => {
      const res = await fetch(`/api/growth-tools/prospect-intelligence/${contactId}/restore`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.reason || t("prospectAiDiscovery.restoreFailed"));
      return data;
    },
    onSuccess: () => {
      toast({ title: t("prospectAiDiscovery.restored") });
    },
    onError: (err: Error) => {
      toast({ title: t("prospectAiDiscovery.restoreFailed"), description: err.message, variant: "destructive" });
    },
  });
  const visibleRows = useMemo(() => {
    if (resultFilter === "ready") return readyResults;
    return [];
  }, [resultFilter, readyResults]);

  const allSelected =
    visibleRows.length > 0 && visibleRows.every((r) => selectedIds.has(r.id));

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const r of visibleRows) next.delete(r.id);
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const r of visibleRows) next.add(r.id);
        return next;
      });
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const cancelDiscover = () => {
    discoverAbortRef.current?.abort();
  };

  const { user } = useAuth();
  const runDiscover = (replaceActiveBatch: boolean) => {
    if (user?.id) {
      trackGa4EventWhenReady(
        "prospect_ai_first_discovery_started",
        {},
        `${user.id}:prospect_ai_first_discovery_started`,
      );
      trackProspectAiGuideEvent("prospect_ai_first_discovery_started", { replaceActiveBatch });
    }
    discoverAbortRef.current?.abort();
    const controller = new AbortController();
    discoverAbortRef.current = controller;
    const body: {
      businessType: string;
      location: string;
      radiusKm?: number;
      targetCount?: number;
      locationExpansion?: "exact" | "nearby" | "metro";
      locale?: string;
      replaceActiveBatch?: boolean;
      idempotencyKey?: string;
      signal?: AbortSignal;
    } = {
      businessType: businessType.trim(),
      location: location.trim(),
      targetCount,
      locationExpansion,
      locale: i18n.resolvedLanguage || i18n.language,
      idempotencyKey: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      signal: controller.signal,
    };
    const radius = Number(radiusMiles);
    if (radiusMiles.trim() && Number.isFinite(radius) && radius > 0) {
      body.radiusKm = milesToRadiusKm(radius);
    }
    if (replaceActiveBatch) body.replaceActiveBatch = true;
    discover.mutate(body, {
      onSuccess: (data) => {
        setConfirmReplaceOpen(false);
        setSearchId(data.search.id);
        setResults(data.results ?? []);
        setSelectedIds(new Set((data.results ?? []).map((r) => r.id)));
        setDiagnostics(data.diagnostics ?? null);
        setExcluded(data.excluded ?? data.diagnostics?.excludedSamples ?? []);
        setResultFilter("ready");
        setRestoredFromBatch(false);
        const saved = data.diagnostics?.netNewUsable ?? data.results?.length ?? 0;
        const target = data.diagnostics?.targetCount ?? targetCount;
        const stop = data.diagnostics?.stopReason;
        toast({
          title: stop === "user_cancelled" ? t("prospectAiDiscovery.discoveryCancelled") : t("prospectAiDiscovery.discoveryComplete"),
          description:
            stop === "user_cancelled"
              ? t("prospectAiDiscovery.savedBeforeCancel", { total: number(saved) })
              : t("prospectAiDiscovery.completedSummary", { saved: number(saved), raw: data.diagnostics?.rawResults == null ? "—" : number(data.diagnostics.rawResults), target: number(target) }),
        });
      },
      onError: (err: Error) => {
        const msg = err.message || "";
        if (err.name === "AbortError" || /aborted|cancel/i.test(msg)) {
          toast({
            title: t("prospectAiDiscovery.discoveryCancelled"),
            description: t("prospectAiDiscovery.cancelDetail"),
          });
          return;
        }
        if (/not yet sent to Review/i.test(msg) || /active_batch/i.test(msg)) {
          setConfirmReplaceOpen(true);
          return;
        }
        if (/already running/i.test(msg) || /concurrent/i.test(msg)) {
          toast({
            title: t("prospectAiDiscovery.discoveryRunning"),
            description: msg,
            variant: "destructive",
          });
          return;
        }
        const code = (err as Error & { code?: string }).code;
        if (code === "quota_exceeded" || /monthly Prospect AI discovery limit/i.test(msg)) {
          if (canUpgradeQuota) setUpgradeOpen(true);
          toast({
            title: t("prospectAiDiscovery.limitReached"),
            description: msg,
            variant: "destructive",
          });
          return;
        }
        toast({
          title: t("prospectAiDiscovery.discoveryFailed"),
          description: msg,
          variant: "destructive",
        });
      },
    });
  };

  const confirmSendToReview = () => {
    const count = selectedIds.size;
    const sentIds = [...selectedIds];
    const batchSearchId = searchId;
    sendToReview.mutate(sentIds, {
      onSuccess: (data) => {
        setConfirmSendOpen(false);
        const sent = data.sent ?? count;
        toast({
          title: t("prospectAiDiscovery.sent"),
          description: data.analysisStarted
            ? t("prospectAiDiscovery.sentStarted", { total: number(sent) })
            : t("prospectAiDiscovery.sentQueued", { total: number(sent) }),
        });
        const remaining = results.filter((r) => !sentIds.includes(r.id));
        setResults(remaining);
        setSelectedIds(new Set(remaining.map((r) => r.id)));
        if (remaining.length === 0) {
          setSearchId(null);
          setRestoredFromBatch(false);
        }
        void activeBatchQuery.refetch();
        // Open Review filtered to this discovery batch only.
        const key =
          data.reviewBatchKey ||
          (batchSearchId ? `discovery:${batchSearchId}` : null) ||
          (data.searchId ? `discovery:${data.searchId}` : null);
        if (key) {
          const params = new URLSearchParams(searchString);
          params.set("tab", "review");
          params.set("batch", key);
          setNavLocation(`${PROSPECT_AI_PATH}?${params.toString()}`);
        }
      },
      onError: (err: Error) =>
        toast({
          title: t("prospectAiDiscovery.sendFailed"),
          description: err.message,
          variant: "destructive",
        }),
    });
  };

  const confirmClearResults = () => {
    if (!searchId) return;
    discardBatch.mutate(searchId, {
      onSuccess: () => {
        setConfirmClearOpen(false);
        setSearchId(null);
        setResults([]);
        setSelectedIds(new Set());
        setRestoredFromBatch(false);
        toast({
          title: t("prospectAiDiscovery.cleared"),
          description: t("prospectAiDiscovery.quotaUnchanged"),
        });
      },
      onError: (err: Error) =>
        toast({
          title: t("prospectAiDiscovery.clearFailed"),
          description: err.message,
          variant: "destructive",
        }),
    });
  };

  return (
    <ProspectAiTabBody className="space-y-5" data-testid="prospect-discover-tab">
      <QuotaMeter
        status={status}
        onUpgrade={canUpgradeQuota ? () => setUpgradeOpen(true) : undefined}
      />
      <UpgradeModal
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        reason="prospect_ai_discoveries"
        currentPlan={status.plan}
      />

      <div className="rounded-2xl border border-emerald-100 bg-gradient-to-br from-emerald-50/60 via-white to-white p-4 shadow-sm sm:p-5">
        <div className="mb-4 flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-green/10 text-brand-green">
            <Radar className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg font-semibold tracking-tight text-gray-900 text-pretty sm:text-xl sm:font-bold">
              {t("prospectAiDiscovery.businesses")}
            </h2>
            <p className="mt-0.5 text-xs text-gray-600 text-pretty">
              {t("prospectAiDiscovery.discoveryHelp")}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="min-w-0">
            <Label htmlFor="pai-business-type">{t("prospectAiDiscovery.businessType")}</Label>
            <Input
              id="pai-business-type"
              className="mt-1.5 h-10"
              placeholder={t("prospectAiUx.businessExample")}
              value={businessType}
              onChange={(e) => setBusinessType(e.target.value)}
            />
          </div>
          <div className="min-w-0">
            <Label htmlFor="pai-location">{t("prospectAiDiscovery.location")}</Label>
            <Input
              id="pai-location"
              className="mt-1.5 h-10"
              placeholder={t("prospectAiUx.locationExample")}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
          </div>
          <div className="min-w-0">
            <Label htmlFor="pai-radius">{t("prospectAiDiscovery.radius")}</Label>
            <Input
              id="pai-radius"
              type="number"
              min={1}
              step="any"
              className="mt-1.5 h-10"
              placeholder={t("prospectAiUx.radiusExample")}
              value={radiusMiles}
              onChange={(e) => setRadiusMiles(e.target.value)}
              data-testid="prospect-ai-search-radius-miles"
            />
          </div>
          <div className="min-w-0">
            <Label htmlFor="pai-target">{t("prospectAiDiscovery.target")}</Label>
            <select
              id="pai-target"
              className="mt-1.5 flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={targetCount}
              onChange={(e) => setTargetCount(Number(e.target.value) as 25 | 50 | 100 | 250)}
              data-testid="prospect-ai-target-count"
            >
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
              <option value={250}>250</option>
            </select>
          </div>
          <div className="min-w-0">
            <Label htmlFor="pai-geo">{t("prospectAiDiscovery.coverage")}</Label>
            <select
              id="pai-geo"
              className="mt-1.5 flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={locationExpansion}
              onChange={(e) =>
                setLocationExpansion(e.target.value as "exact" | "nearby" | "metro")
              }
              data-testid="prospect-ai-location-expansion"
            >
              <option value="exact">{t("prospectAiDiscovery.exact")}</option>
              <option value="nearby">{t("prospectAiDiscovery.nearby")}</option>
              <option value="metro">{t("prospectAiDiscovery.metro")}</option>
            </select>
          </div>
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end lg:block">
            <div className="min-w-0 flex-1">
              <Label htmlFor="pai-discover" className="invisible hidden select-none lg:inline-block">
                {t("prospectAiDiscovery.discoverTitle")}
              </Label>
              <Button
                id="pai-discover"
                className="mt-0 h-10 w-full bg-brand-green hover:bg-brand-green/90 lg:mt-1.5"
                disabled={
                  discover.isPending ||
                  !businessType.trim() ||
                  !location.trim() ||
                  quotaExhausted
                }
                onClick={() => {
                  if (quotaExhausted) return;
                  if (results.length > 0 && searchId) {
                    setConfirmReplaceOpen(true);
                    return;
                  }
                  runDiscover(false);
                }}
                aria-disabled={quotaExhausted}
                data-testid="prospect-ai-discover"
              >
                {discover.isPending ? (
                  <>
                    <Loader2 className="me-2 h-4 w-4 animate-spin" />
                    {t("prospectAiDiscovery.searching")}
                  </>
                ) : (
                  <>
                    <Search className="me-2 h-4 w-4" />
                    {t("prospectAiDiscovery.start")}
                  </>
                )}
              </Button>
            </div>
            {discover.isPending ? (
              <Button
                type="button"
                variant="outline"
                className="h-10 w-full shrink-0 sm:w-auto lg:mt-1.5 lg:w-full"
                onClick={cancelDiscover}
                data-testid="prospect-ai-discover-cancel"
              >
                {t("common.cancel")}
              </Button>
            ) : null}
          </div>
        </div>
        {quotaExhausted ? (
          <p className="mt-3 text-sm text-amber-900" data-testid="prospect-ai-discover-quota-gate">
            {quotaLimitMessage(t, i18n.language, statusPlan)}
          </p>
        ) : null}
        {discover.isPending ? (
          <p className="mt-3 text-xs text-amber-800" data-testid="prospect-discover-progress">
            {t("prospectAiDiscovery.progress")}
          </p>
        ) : null}
      </div>

      <AiBrainPanel status={status} />

      {results.length > 0 || (diagnostics && (diagnostics.rawResults ?? 0) > 0) ? (
        <div className="space-y-3" data-testid="prospect-discover-results">
          {diagnostics ? (
            <div
              className="rounded-xl border border-emerald-100 bg-emerald-50/50 px-4 py-3 text-sm text-gray-700"
              data-testid="prospect-discover-diagnostics"
            >
              <p className="font-medium text-gray-900">
                {t("prospectAiDiscovery.resultReady", { total: number(diagnostics.netNewUsable ?? diagnostics.saved ?? results.length) })}
                {diagnostics.rawResults != null && <> · {t("prospectAiDiscovery.raw", { total: number(diagnostics.rawResults) })}</>}
              </p>
              <ul className="mt-2 grid gap-1 text-xs text-gray-600 sm:grid-cols-2">
                <li>{t("prospectAiDiscovery.requested")}: {diagnostics.targetCount ?? targetCount}</li>
                <li>{t("prospectAiDiscovery.ready")}: {readyResults.length}</li>
                {needsAttentionCount > 0 ||
                (diagnostics.usableNeedsAttention ?? diagnostics.needsAttention ?? 0) > 0 ? (
                  <li>
                    {t("prospectAiDiscovery.notesAfterSend")}:{" "}
                    {diagnostics.usableNeedsAttention ??
                      diagnostics.needsAttention ??
                      needsAttentionCount}
                  </li>
                ) : null}
                <li>
                  {t("prospectAiDiscovery.duplicates")}: {diagnostics.possibleDuplicates ?? possibleDuplicateSamples.length}
                </li>
                <li>{t("prospectAiDiscovery.exists")}: {diagnostics.alreadyInWorkspace ?? 0}</li>
                <li>{t("prospectAiDiscovery.archived")}: {diagnostics.alreadyArchived ?? alreadyArchivedSamples.length}</li>
                <li>
                  {t("prospectAiDiscovery.rejected")}:{" "}
                  {(diagnostics.rejectedClosed ?? 0) +
                    (diagnostics.rejectedInvalid ?? 0) +
                    (diagnostics.rejectedQuality ?? 0) +
                    (diagnostics.rejectedRelevance ?? 0)}
                </li>
                <li>
                  {t("prospectAiDiscovery.consumed")}:{" "}
                  {diagnostics.quotaConsumed ?? diagnostics.netNewUsable ?? diagnostics.saved ?? results.length}
                </li>
                <li>
                  {t("prospectAiDiscovery.searchCompleted")}:{" "}
                  {discoveryStopLabel(t, diagnostics.stopReason)}
                </li>
              </ul>
              <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen}>
                <CollapsibleTrigger
                  className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-emerald-800 hover:underline"
                  data-testid="prospect-discover-search-details"
                >
                  {t("prospectAiDiscovery.searchDetails")}
                  <ChevronDown className={cn("h-3.5 w-3.5 transition", detailsOpen && "rotate-180")} />
                </CollapsibleTrigger>
                <CollapsibleContent className="mt-2 space-y-1 text-xs text-gray-600">
                  {diagnostics.expandedLocations?.length ? (
                    <p>{t("prospectAiDiscovery.areas")}: {diagnostics.expandedLocations.join(", ")}</p>
                  ) : null}
                  <p>
                    {t("prospectAiDiscovery.providerUsage", { queries: number(diagnostics.queryVariationsAttempted?.length ?? 0), pages: number(diagnostics.pagesFetched ?? 0), calls: number(diagnostics.providerCalls ?? 0) })}
                  </p>
                  <p>
                    {t("prospectAiDiscovery.qualificationLater")}
                  </p>
                </CollapsibleContent>
              </Collapsible>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2" data-testid="prospect-discover-groups">
            {(
              [
                ["ready", `${t("prospectAiDiscovery.ready")} (${readyResults.length})`],
                [
                  "possible_duplicate",
                  `${t("prospectAiDiscovery.duplicates")} (${
                    diagnostics?.possibleDuplicates ?? possibleDuplicateSamples.length
                  })`,
                ],
                [
                  "already_exists",
                  `${t("prospectAiDiscovery.exists")} (${diagnostics?.alreadyInWorkspace ?? alreadyExistsSamples.length})`,
                ],
                [
                  "already_archived",
                  `${t("prospectAiDiscovery.archived")} (${diagnostics?.alreadyArchived ?? alreadyArchivedSamples.length})`,
                ],
                [
                  "rejected",
                  `${t("prospectAiDiscovery.rejected")} (${
                    (diagnostics?.rejectedClosed ?? 0) +
                    (diagnostics?.rejectedInvalid ?? 0) +
                    (diagnostics?.rejectedQuality ?? 0) +
                    (diagnostics?.rejectedRelevance ?? 0)
                  })`,
                ],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                type="button"
                size="sm"
                variant={resultFilter === key ? "default" : "outline"}
                className={resultFilter === key ? "bg-brand-green hover:bg-brand-green/90" : ""}
                onClick={() => setResultFilter(key)}
              >
                {label}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-gray-600">
              {t("prospectAiDiscovery.savedReview", { total: number(results.length) })}
              {restoredFromBatch ? (
                <span className="text-amber-800"> · {t("prospectAiDiscovery.notSent")}</span>
              ) : null}
              {selectedIds.size > 0 ? (
                <>
                  {" · "}
                  {t("prospectAiDiscovery.selected", { total: number(selectedIds.size) })}
                </>
              ) : null}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={!searchId || discardBatch.isPending}
                onClick={() => setConfirmClearOpen(true)}
                data-testid="prospect-ai-clear-results"
              >
                {t("prospectAiDiscovery.clear")}
              </Button>
              <Button
                size="sm"
                className="bg-brand-green hover:bg-brand-green/90"
                disabled={!selectedIds.size || sendToReview.isPending || !searchId}
                onClick={() => setConfirmSendOpen(true)}
                data-testid="prospect-ai-send-to-review"
              >
                {sendToReview.isPending ? (
                  <Loader2 className="me-2 h-4 w-4 animate-spin" />
                ) : null}
                {t("prospectAiDiscovery.sendReview")}
              </Button>
            </div>
          </div>
          <AlertDialog open={confirmSendOpen} onOpenChange={setConfirmSendOpen}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("prospectAiDiscovery.sendConfirm")}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t("prospectAiDiscovery.sendDescription", { total: number(selectedIds.size) })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={sendToReview.isPending}>{t("common.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  disabled={sendToReview.isPending}
                  onClick={(e) => {
                    e.preventDefault();
                    confirmSendToReview();
                  }}
                  className="bg-brand-green hover:bg-brand-green/90"
                >
                  {sendToReview.isPending ? (
                    <>
                      <Loader2 className="me-2 h-4 w-4 animate-spin" />
                      {t("prospectAiDiscovery.sending")}
                    </>
                  ) : (
                    t("prospectAiDiscovery.sendReview")
                  )}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <AlertDialog open={confirmClearOpen} onOpenChange={setConfirmClearOpen}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("prospectAiDiscovery.clearConfirm")}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t("prospectAiDiscovery.clearDescription")}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={discardBatch.isPending}>{t("common.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  disabled={discardBatch.isPending}
                  onClick={(e) => {
                    e.preventDefault();
                    confirmClearResults();
                  }}
                >
                  {discardBatch.isPending ? t("prospectAiDiscovery.clearing") : t("prospectAiDiscovery.clear")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <AlertDialog open={confirmReplaceOpen} onOpenChange={setConfirmReplaceOpen}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("prospectAiDiscovery.replaceConfirm")}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t("prospectAiDiscovery.replaceDescription", { total: number(results.length) })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={discover.isPending}>{t("common.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  disabled={discover.isPending}
                  onClick={(e) => {
                    e.preventDefault();
                    runDiscover(true);
                  }}
                  className="bg-brand-green hover:bg-brand-green/90"
                >
                  {discover.isPending ? t("prospectAiDiscovery.discovering") : t("prospectAiDiscovery.replace")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          {resultFilter === "already_exists" ||
          resultFilter === "already_archived" ||
          resultFilter === "rejected" ||
          resultFilter === "possible_duplicate" ? (
            <div className="overflow-auto rounded-xl border" data-testid="prospect-discover-excluded">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("common.name")}</TableHead>
                    <TableHead>{t("prospectAiDiscovery.why")}</TableHead>
                    <TableHead>{t("prospectAiDiscovery.match")}</TableHead>
                    {resultFilter === "already_archived" ? <TableHead /> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(resultFilter === "already_exists"
                    ? alreadyExistsSamples
                    : resultFilter === "already_archived"
                      ? alreadyArchivedSamples
                      : resultFilter === "possible_duplicate"
                        ? possibleDuplicateSamples
                        : rejectedSamples
                  ).map((row, idx) => (
                      <TableRow key={`${row.providerPlaceId || row.name}-${idx}`}>
                        <TableCell className="font-medium">{row.name || "—"}</TableCell>
                        <TableCell className="text-sm text-gray-600">
                          {resultFilter === "already_archived"
                            ? t("prospectAiDiscovery.archivedQuota")
                            : discoveryReasonLabel(t, row.reason)}
                        </TableCell>
                        <TableCell className="text-sm text-gray-600">
                          {row.existingRecordLabel
                            ? `${t("prospectAiDiscovery.matches")}: ${row.existingRecordLabel}${
                                row.matchType ? ` (${row.matchType.replace(/_/g, " ")})` : ""
                              }`
                            : row.matchType
                              ? row.matchType.replace(/_/g, " ")
                              : resultFilter === "possible_duplicate"
                                ? t("prospectAiDiscovery.duplicateQuota")
                                : "—"}
                        </TableCell>
                        {resultFilter === "already_archived" ? (
                          <TableCell className="text-end">
                            {row.existingRecordId ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs"
                                disabled={restoreArchivedMutation.isPending}
                                onClick={() =>
                                  restoreArchivedMutation.mutate(String(row.existingRecordId))
                                }
                                data-testid="prospect-discover-restore-archived"
                              >
                                {t("prospectAiDiscovery.restore")}
                              </Button>
                            ) : null}
                          </TableCell>
                        ) : null}
                      </TableRow>
                    ),
                  )}
                  {(resultFilter === "already_exists"
                    ? alreadyExistsSamples
                    : resultFilter === "already_archived"
                      ? alreadyArchivedSamples
                      : resultFilter === "possible_duplicate"
                        ? possibleDuplicateSamples
                        : rejectedSamples
                  ).length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={resultFilter === "already_archived" ? 4 : 3}
                        className="text-sm text-gray-500"
                      >
                        {t("prospectAiDiscovery.none")}
                        {resultFilter === "already_exists" &&
                        (diagnostics?.alreadyInWorkspace ?? 0) >
                          alreadyExistsSamples.length
                          ? ` (${diagnostics?.alreadyInWorkspace} matched; sample list capped)`
                          : ""}
                        .
                      </TableCell>
                    </TableRow>
                  ) : null}
                </TableBody>
              </Table>
            </div>
          ) : (
            <div className="overflow-auto rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">
                      <Checkbox
                        checked={allSelected}
                        onCheckedChange={toggleAll}
                        aria-label={t("prospectAiDiscovery.selectAll")}
                      />
                    </TableHead>
                    <TableHead>{t("common.name")}</TableHead>
                    <TableHead>{t("prospectAiDiscovery.type")}</TableHead>
                    <TableHead>{t("prospectAiDiscovery.location")}</TableHead>
                    <TableHead>{t("prospectAiDiscovery.contact")}</TableHead>
                    {needsAttentionCount > 0 ? <TableHead>{t("prospectAiDiscovery.reviewNote")}</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleRows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>
                        <Checkbox
                          checked={selectedIds.has(row.id)}
                          onCheckedChange={() => toggleOne(row.id)}
                          aria-label={t("prospectAiDiscovery.selectProspect", { name: resultLabel(row, t("prospectAiDiscovery.untitled")) })}
                        />
                      </TableCell>
                      <TableCell className="font-medium"><bdi>{resultLabel(row, t("prospectAiDiscovery.untitled"))}</bdi></TableCell>
                      <TableCell>{row.businessType || "—"}</TableCell>
                      <TableCell>
                        <span className="inline-flex items-center gap-1 text-sm text-gray-600">
                          <MapPin className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                          <bdi>{row.address || row.location || "—"}</bdi>
                        </span>
                      </TableCell>
                      <TableCell className="text-sm text-gray-600">
                        <bdi dir="ltr">{row.email || row.phone || row.website || "—"}</bdi>
                      </TableCell>
                      {needsAttentionCount > 0 ? (
                        <TableCell className="text-sm text-amber-800">
                          {row.disposition === "needs_attention"
                            ? discoveryReasonLabel(t, row.attentionReason)
                            : "—"}
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      ) : null}

      <div className="rounded-xl border border-gray-200/70 bg-gray-50/40 p-4 sm:p-5">
        <Button type="button" variant="ghost" size="sm"
          aria-expanded={ghlOpen} onClick={() => setGhlOpen((open) => !open)}
          data-testid="prospect-ai-toggle-ghl">
          <ChevronDown className={cn("size-4", ghlOpen && "rotate-180")} aria-hidden />
          {t("prospectAiUx.importContacts")}
        </Button>
        {ghlOpen ? (
          <div className="mt-4 border-t border-gray-200/70 pt-4">
            <GhlProspectImport view="embedded" onReviewImport={(jobId) => {
              const params = new URLSearchParams(searchString);
              params.set("tab", "review");
              params.set("batch", `import:${jobId}`);
              params.delete("import");
              setNavLocation(`${PROSPECT_AI_PATH}?${params.toString()}`);
            }} />
          </div>
        ) : null}
      </div>
    </ProspectAiTabBody>
  );
}

function ActivityTab() {
  const { t, i18n } = useTranslation();
  const [kindFilter, setKindFilter] = useState<"all" | ProspectActivityFeedKind>("all");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const activityQuery = useProspectAiActivity();
  const importHistoryQuery = useQuery({
    queryKey: ["/api/growth-tools/prospect-import/history", "activity-timeline"],
    queryFn: async () => {
      const res = await fetch("/api/growth-tools/prospect-import/history", {
        credentials: "include",
      });
      if (!res.ok) return { history: [] as ProspectImportHistoryItem[] };
      return res.json() as Promise<{ history: ProspectImportHistoryItem[] }>;
    },
    staleTime: 30_000,
    retry: false,
  });

  const feedItems = useMemo(() => {
    const data = activityQuery.data;
    return mapProspectActivityApiToFeedItems({
      events: data?.events,
      outreachEvents: data?.outreachEvents,
      campaignEvents: data?.campaignEvents,
      imports: importHistoryQuery.data?.history,
    });
  }, [activityQuery.data, importHistoryQuery.data?.history]);

  const filteredItems = useMemo(
    () => (kindFilter === "all" ? feedItems : feedItems.filter((i) => i.kind === kindFilter)),
    [feedItems, kindFilter],
  );

  const timeline = useMemo(
    () => buildProspectActivityTimeline(filteredItems),
    [filteredItems],
  );

  const assistantModel = useMemo(() => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const isToday = (iso: string) => {
      const t = Date.parse(iso);
      return Number.isFinite(t) && t >= start;
    };
    const discoveriesToday = (activityQuery.data?.searches ?? [])
      .filter((s) => s.createdAt && isToday(s.createdAt))
      .reduce((sum, s) => sum + (s.resultCount ?? 0), 0);
    const outreachSentToday = feedItems.filter(
      (i) => i.kind === "outreach" && i.status === "sent" && isToday(i.at),
    ).length;
    const campaignEnrollmentsToday = feedItems.filter(
      (i) => i.kind === "campaign" && isToday(i.at),
    ).length;
    return buildActivityAiAssistantModel({
      discoveriesToday,
      outreachSentToday,
      campaignEnrollmentsToday,
      importBatches: importHistoryQuery.data?.history?.length ?? 0,
    });
  }, [activityQuery.data?.searches, feedItems, importHistoryQuery.data?.history?.length]);

  const loading = activityQuery.isLoading || importHistoryQuery.isLoading;

  return (
    <ProspectAiTabBody data-testid="prospect-activity-tab">
      <div className="space-y-0">
        <h2 className="text-base font-semibold tracking-tight text-gray-900">{t("prospectAiOutreach.prospectActivity")}</h2>
        <p className="text-xs text-gray-600">{t("prospectAiOutreach.activityDescription")}</p>
      </div>

      <AiGrowthAssistantCard model={assistantModel} className="w-full max-w-xl" />

      <div className="flex w-full max-w-full flex-nowrap gap-1.5 overflow-x-auto pb-0.5">
        {(
          [
            ["all", t("prospectAiOutreach.all")],
            ["discovery", t("prospectAiManagement.discovery")],
            ["import", t("prospectAiManagement.import")],
            ["campaign", t("prospectAiOutreach.campaign")],
            ["outreach", t("prospectAiOutreach.outreach")],
          ] as const
        ).map(([value, label]) => (
          <Button
            key={value}
            type="button"
            size="sm"
            variant={kindFilter === value ? "default" : "outline"}
            className="h-7 shrink-0 rounded-md px-2.5 text-[11px]"
            onClick={() => setKindFilter(value)}
            data-testid={`activity-filter-${value}`}
          >
            {label}
          </Button>
        ))}
      </div>

      {loading ? (
        <p className="text-sm text-gray-500">{t("prospectAiOutreach.loadingActivity")}</p>
      ) : timeline.length === 0 ? (
        <ProspectAiEmptyState data-testid="prospect-activity-empty">
          <p className="text-sm text-gray-600">{t("prospectAiOutreach.noActivityYet")}</p>
        </ProspectAiEmptyState>
      ) : (
        <div className="w-full space-y-6" data-testid="prospect-activity-timeline">
          {timeline.map((group) => (
            <section key={group.dateKey} className="w-full space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                {group.dateKey === "unknown" ? t("prospectAiOutreach.unknownDate")
                  : group.dateLabel === "Today" || group.dateLabel === "Yesterday" ? prospectOutreachLabel(t, group.dateLabel)
                  : formatRegionalDate(new Date(group.items[0].at), i18n.language, { dateStyle: "medium" })}
              </h3>
              <ul className="space-y-2 border-s border-gray-200 ps-4">
                {group.items.map((item) => (
                  <li key={item.id} className="relative">
                    <span
                      className="absolute -start-[1.15rem] top-1.5 h-2 w-2 rounded-full bg-brand-green"
                      aria-hidden
                    />
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <time className="text-xs tabular-nums text-gray-500">
                        {formatRegionalDate(new Date(item.at), i18n.language, { timeStyle: "short" })}
                      </time>
                      <span className="text-sm text-gray-900">{prospectOutreachLabel(t, item.title)}</span>
                      {item.status ? (
                        <Badge variant="outline" className="text-[10px] font-normal">
                          {prospectOutreachLabel(t, item.status.charAt(0).toUpperCase() + item.status.slice(1))}
                        </Badge>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen} className="w-full">
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1 px-2 text-xs text-gray-600"
            data-testid="activity-details-toggle"
          >
            <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", detailsOpen && "rotate-180")} />{t("prospectAiOutreach.importDiscoveryDetails")}
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-6 pt-2">
          <ProspectImportHistoryPanel
            history={importHistoryQuery.data?.history ?? []}
            isLoading={importHistoryQuery.isLoading}
          />
        </CollapsibleContent>
      </Collapsible>
    </ProspectAiTabBody>
  );
}

type ProspectInboxConversation = {
  conversationId: string;
  contactId: string;
  name: string;
  company: string | null;
  unreadCount: number | null;
  lastMessagePreview: string | null;
  lastMessageDirection?: string | null;
  bounced?: boolean;
  lastMessageAt: string | null;
};

function InboxTab({ unread }: { unread: ProspectInboxConversation[] }) {
  const { t, i18n } = useTranslation();
  const listQuery = useQuery({
    queryKey: ["/api/growth-tools/prospect-intelligence", "inbox-tab"],
    queryFn: async () => {
      const res = await fetch("/api/growth-tools/prospect-intelligence?limit=100&sortBy=createdAt&sortDir=desc", {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to load prospect conversations");
      return res.json() as Promise<{ items: ProspectIntelligenceListItem[] }>;
    },
    staleTime: 30_000,
  });

  const conversations = useMemo(() => {
    const seen = new Set(unread.map((row) => row.conversationId));
    const recent = (listQuery.data?.items ?? []).flatMap((row) => {
      const conversationId = row.intelligence.outreachConversationId;
      if ((conversationId && seen.has(conversationId)) || !isProspectInInboxJourney({
        analysisStatus: row.intelligence.analysisStatus,
        reviewStatus: row.intelligence.reviewStatus,
        needsReview: row.intelligence.needsReview,
        enrichmentStatus: row.intelligence.enrichmentStatus,
        outreachStatus: row.intelligence.outreachStatus,
        outreachSentAt: row.intelligence.outreachSentAt,
        repliedAt: row.intelligence.repliedAt,
        outreachMessageId: row.intelligence.outreachMessageId,
        outreachConversationId: conversationId,
        queueStatus: row.queueStatus,
        outcome: row.prospectOutcome,
      })) return [];
      return [{
        contactId: row.contactId, name: row.name,
        company: row.company || row.intelligence.companyName,
        conversationId, unreadCount: 0, lastMessagePreview: null, lastMessageDirection: null, bounced: false,
        lastMessageAt: row.intelligence.repliedAt ?? null,
      }];
    });
    return [...unread, ...recent].sort((a,b) => Number((b.unreadCount ?? 0) > 0) - Number((a.unreadCount ?? 0) > 0) || String(b.lastMessageAt ?? "").localeCompare(String(a.lastMessageAt ?? "")));
  }, [listQuery.data?.items, unread]);

  return (
    <ProspectAiTabBody className="space-y-3" data-testid="prospect-inbox-tab">
      {listQuery.isLoading && conversations.length === 0 ? (
        <div className="flex items-center gap-2 py-5 text-sm text-slate-600">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          {t("prospectAiOutreach.loadingReplies")}
        </div>
      ) : listQuery.isError && conversations.length === 0 ? (
        <Button variant="outline" onClick={() => void listQuery.refetch()}>{t("prospectAiUx.retryInbox")}</Button>
      ) : conversations.length === 0 ? (
        <ProspectAiEmptyState data-testid="prospect-inbox-empty">
          <Inbox className="mx-auto mb-2 size-5 text-slate-400" aria-hidden />
          <p className="text-sm text-slate-600">{t("prospectAiOutreach.noRepliesYet")}</p>
        </ProspectAiEmptyState>
      ) : (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          {conversations.map((row) => {
            const href = `/app/inbox/${encodeURIComponent(row.contactId)}${row.conversationId
              ? `?conversation=${encodeURIComponent(row.conversationId)}` : ""}`;
            const outgoing = row.lastMessageDirection === "outbound";
            const incoming = row.lastMessageDirection === "inbound";
            const DirectionIcon = outgoing ? Send : Inbox;
            return (
              <li key={row.conversationId || row.contactId}>
                <Link href={href} className={cn(
                  "flex items-center gap-3 px-3 py-2.5 hover:bg-slate-50 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-emerald-600",
                  (row.unreadCount ?? 0) > 0 && "bg-emerald-50/55",
                )} data-testid={`prospect-inbox-open-${row.contactId}`}>
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600">
                    <DirectionIcon className={cn("size-4", incoming && "text-emerald-700")} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                      <bdi className="truncate text-sm font-semibold text-slate-950">{row.name || t("prospectAiDiscovery.untitled")}</bdi>
                      {row.bounced ? <Badge className="bg-amber-100 text-amber-950" data-testid="prospect-inbox-bounced">{t("prospectAiUx.bounced")}</Badge> : null}
                    </span>
                    {row.lastMessagePreview ? (
                      <span className="flex min-w-0 items-baseline gap-1.5 text-xs text-slate-600">
                        {outgoing || incoming ? (
                          <span className={cn("shrink-0 font-medium", incoming && "text-emerald-800")}>
                            {outgoing ? t("prospectAiUx.outgoingPreview") : t("prospectAiUx.incomingPreview")}
                          </span>
                        ) : null}
                        <bdi className="truncate">{row.lastMessagePreview}</bdi>
                      </span>
                    ) : row.company ? <bdi className="block truncate text-xs text-slate-600">{row.company}</bdi> : null}
                  </span>
                  {row.lastMessageAt ? <time dateTime={row.lastMessageAt} className="text-end text-[11px] text-slate-500">{formatRegionalDate(new Date(row.lastMessageAt), i18n.language, { dateStyle: "medium" })}</time> : null}
                  {(row.unreadCount ?? 0) > 0 ? (
                    <Badge className="bg-emerald-100 text-emerald-900" aria-label={t("prospectAiUx.unreadCount", { count: row.unreadCount ?? 0 })}>
                      {formatRegionalNumber(row.unreadCount ?? 0, i18n.language)}
                    </Badge>
                  ) : null}
                  <ArrowRight className="size-4 shrink-0 text-slate-500 rtl:rotate-180" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </ProspectAiTabBody>
  );
}

function formatWonDate(iso: string | null | undefined, language: string) {
  return iso ? formatRegionalDate(new Date(iso), language, { dateStyle: "medium" }) : "—";
}

function WonTab() {
  const { t, i18n } = useTranslation();
  const [filter, setFilter] = useState<"this_month" | "last_30_days" | "all_time">("all_time");
  const statsQuery = useProspectAiWonStats();
  const customersQuery = useProspectAiWonCustomers(filter);
  const stats = statsQuery.data;
  const customers = customersQuery.data?.customers ?? [];

  return (
    <ProspectAiTabBody className="space-y-4" data-testid="prospect-ai-won-tab">
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
        {[
          { label: t("prospectAiOutreach.outreachSent"), value: stats?.outreachSent ?? 0, icon: Send },
          { label: t("prospectAiOutreach.replied"), value: stats?.replied ?? 0, icon: Inbox },
          { label: t("prospectAiOutreach.qualified"), value: stats?.qualified ?? 0, icon: CheckSquare },
          { label: t("prospectAiOutreach.won"), value: stats?.won ?? 0, icon: Trophy, highlighted: true },
        ].map((c) => (
          <div
            key={c.label}
            className={cn("rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-start", c.highlighted && "border-emerald-200 bg-emerald-50")}
          >
            <c.icon className="mb-1 size-4 text-emerald-700" aria-hidden />
            <p className="text-xl font-semibold tabular-nums text-slate-950">{statsQuery.isSuccess ? formatRegionalNumber(c.value, i18n.language) : "—"}</p>
            <p className="text-xs font-medium text-gray-600">{c.label}</p>
          </div>
        ))}
      </div>

      <p className="text-xs text-slate-600">{t("prospectAiUx.wonDefinitions")}</p>
      <div className="flex w-full flex-wrap gap-4 text-sm text-gray-600">
        <p>{t("prospectAiOutreach.replyRate")}{" "}
          <span className="font-medium text-gray-900">
            {formatProspectAiRate(stats?.replyRate ?? null)}
          </span>
        </p>
        <p>{t("prospectAiOutreach.winRate")}{" "}
          <span className="font-medium text-gray-900">
            {formatProspectAiRate(stats?.winRate ?? null)}
          </span>
        </p>
        <p>{t("prospectAiOutreach.qualifiedToWon")}{" "}
          <span className="font-medium text-gray-900">
            {formatProspectAiRate(stats?.qualifiedToWon ?? null)}
          </span>
        </p>
      </div>

      <div className="flex w-full flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-semibold text-gray-900">{t("prospectAiOutreach.wonCustomers")}</h3>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["this_month", t("prospectAiOutreach.thisMonth")],
              ["last_30_days", t("prospectAiOutreach.last30Days")],
              ["all_time", t("prospectAiOutreach.allTime")],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={filter === value ? "default" : "outline"}
              className={filter === value ? "bg-brand-green hover:bg-brand-green/90" : ""}
              onClick={() => setFilter(value)}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>

      {customersQuery.isLoading ? (
        <div className="flex w-full flex-col items-center justify-center gap-2 py-10">
          <Loader2 className="h-6 w-6 animate-spin text-brand-green" />
          <p className="text-sm text-gray-500">{t("prospectAiOutreach.loadingWins")}</p>
        </div>
      ) : customers.length === 0 ? (
        <ProspectAiEmptyState data-testid="prospect-won-empty">
          <p className="text-sm text-gray-600">{t("prospectAiOutreach.noCustomersWonYet")}</p>
        </ProspectAiEmptyState>
      ) : (
        <div className="w-full min-w-0 overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("prospectAiOutreach.contactBusiness")}</TableHead>
                <TableHead>{t("prospectAiOutreach.source")}</TableHead>
                <TableHead>{t("prospectAiOutreach.campaign")}</TableHead>
                <TableHead>{t("prospectAiOutreach.firstOutreach")}</TableHead>
                <TableHead>{t("prospectAiOutreach.wonDate")}</TableHead>
                <TableHead>{t("prospectAiOutreach.markedBy")}</TableHead>
                <TableHead>{t("prospectAiOutreach.status")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {customers.map((row) => (
                <TableRow key={row.contactId}>
                  <TableCell className="font-medium">{row.name}</TableCell>
                  <TableCell>{row.source || "Prospect AI"}</TableCell>
                  <TableCell className="max-w-[140px] truncate">{row.campaign || "—"}</TableCell>
                  <TableCell className="text-xs whitespace-nowrap">
                    {formatWonDate(row.firstOutreachAt, i18n.language)}
                  </TableCell>
                  <TableCell className="text-xs whitespace-nowrap">{formatWonDate(row.wonAt, i18n.language)}</TableCell>
                  <TableCell>{row.markedByName || "—"}</TableCell>
                  <TableCell>
                    <Badge className="bg-emerald-600 text-[10px]">{t("prospectAiOutreach.won")}</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </ProspectAiTabBody>
  );
}

function Workspace({
  status,
  autoFocusDiscover = false,
  onOpenGuide,
}: {
  status: ProspectAiStatus;
  autoFocusDiscover?: boolean;
  onOpenGuide: () => void;
}) {
  const { t, i18n } = useTranslation();
  const tabLabels = {
    discover: t("prospectAiDiscovery.discover"),
    review: t("prospectAiDiscovery.review"),
    campaign: t("prospectAiDiscovery.campaign"),
    inbox: t("prospectAiDiscovery.inbox"),
    activity: t("prospectAiDiscovery.activity"),
    won: t("prospectAiDiscovery.won"),
  };
  const tabIcons = { discover: Radar, review: CheckSquare, campaign: Send, inbox: Inbox, won: Trophy };
  const unreadQuery = useQuery<{ conversations: ProspectInboxConversation[] }>({
    queryKey: ["/api/growth-tools/prospect-intelligence/inbox-unread"],
    queryFn: async () => {
      const response = await fetch("/api/growth-tools/prospect-intelligence/inbox-unread", { credentials: "include" });
      if (!response.ok) throw new Error("Failed to load unread conversations");
      return response.json();
    },
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
  const unread = Array.isArray(unreadQuery.data?.conversations) ? unreadQuery.data.conversations : [];
  const unreadCount = unread.reduce((total, row) => total + (row.unreadCount ?? 0), 0);
  const searchString = useSearch();
  const activeTab = useMemo(
    () => parseTab(new URLSearchParams(searchString).get("tab")),
    [searchString],
  );
  const [, setLocation] = useLocation();
  const [analysisJob, setAnalysisJob] = useState<ProspectIntelligenceJobSummary | null>(null);
  const focusedDiscoverRef = useRef(false);

  const handleTabChange = (next: string) => {
    const params = new URLSearchParams(searchString);
    params.delete("import");
    if (next === "discover") params.delete("tab");
    else params.set("tab", next);
    const q = params.toString();
    setLocation(q ? `${PROSPECT_AI_PATH}?${q}` : PROSPECT_AI_PATH);
  };

  useEffect(() => {
    if (!autoFocusDiscover || focusedDiscoverRef.current) return;
    if (activeTab !== "discover") {
      handleTabChange("discover");
      return;
    }
    const timer = window.setTimeout(() => {
      if (focusProspectAiDiscoverForm()) {
        focusedDiscoverRef.current = true;
        trackProspectAiGuideEvent("prospect_ai_discover_dialog_auto_opened");
      }
    }, 120);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- focus once after onboarding
  }, [autoFocusDiscover, activeTab]);

  return (
    <ProspectAiPageLayout>
      <header className="w-full rounded-2xl border border-slate-200 bg-gradient-to-br from-white to-emerald-50/60 p-3.5 sm:p-4">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <div className="min-w-0">
            <h1 className="font-display text-xl font-semibold tracking-tight text-slate-950 sm:text-2xl">
              Prospect AI
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-4 pt-1">
            <button
              type="button"
              className="text-sm font-medium text-cyan-800 hover:text-cyan-950"
              onClick={onOpenGuide}
              data-testid="prospect-ai-guide-link"
            >
              {t("prospectAiDiscovery.guide")}
            </button>
            <button
              type="button"
              className={cn(
                "text-sm text-gray-600 hover:text-gray-900",
                activeTab === "activity" && "font-medium text-brand-green hover:text-brand-green",
              )}
              onClick={() => handleTabChange("activity")}
              data-testid="prospect-ai-activity-link"
            >
              {tabLabels.activity}
            </button>
          </div>
        </div>
      </header>

      <Tabs dir={i18n.dir()} value={activeTab} onValueChange={handleTabChange} className="w-full min-w-0 space-y-2">
        <TabsList className="h-auto w-full justify-start gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-slate-100/75 p-1.5 [scrollbar-width:none]">
          {PROSPECT_AI_PRIMARY_TABS.map((value) => {
            const Icon = tabIcons[value];
            return (
              <TabsTrigger key={value} value={value} className="h-9 shrink-0 gap-1.5 rounded-lg px-2.5 text-sm text-slate-600 data-[state=active]:bg-white data-[state=active]:text-emerald-900 data-[state=active]:shadow-sm sm:px-3">
                <Icon className="size-4" aria-hidden />
                {tabLabels[value]}
                {value === "inbox" && unreadCount > 0 ? (
                  <span className="rounded-full bg-emerald-100 px-1.5 text-[11px] font-semibold text-emerald-900" aria-label={t("prospectAiUx.unreadCount", { count: unreadCount })}>
                    {formatRegionalNumber(unreadCount, i18n.language)}
                  </span>
                ) : null}
              </TabsTrigger>
            );
          })}
        </TabsList>

        <TabsContent value="discover" className={PROSPECT_AI_TAB_PANEL_CLASS}>
          <DiscoverTab status={status} />
        </TabsContent>
        <TabsContent value="review" className={PROSPECT_AI_TAB_PANEL_CLASS}>
          <ProspectIntelligencePanel
            activeAnalysisJob={analysisJob}
            onAnalysisJobUpdate={setAnalysisJob}
            onCampaignQueued={() => handleTabChange("campaign")}
            onDiscover={() => handleTabChange("discover")}
            onImport={() => setLocation(`${PROSPECT_AI_PATH}?import=1`)}
            embedded
          />
        </TabsContent>
        <TabsContent value="campaign" className={PROSPECT_AI_TAB_PANEL_CLASS}>
          <ProspectOutreachQueuePanel embedded />
        </TabsContent>
        <TabsContent value="inbox" className={PROSPECT_AI_TAB_PANEL_CLASS}>
          <InboxTab unread={unread} />
        </TabsContent>
        <TabsContent value="activity" className={PROSPECT_AI_TAB_PANEL_CLASS}>
          <ActivityTab />
        </TabsContent>
        <TabsContent value="won" className={PROSPECT_AI_TAB_PANEL_CLASS}>
          <WonTab />
        </TabsContent>
      </Tabs>
    </ProspectAiPageLayout>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation();
  return (
    <div
      className="min-h-full w-full min-w-0 bg-gradient-to-b from-gray-50 via-white to-emerald-50/30"
      dir={i18n.dir()}
      data-prospect-ai-layout="shell"
    >
      {children}
    </div>
  );
}

export function ProspectAI() {
  const { t } = useTranslation();
  const statusQuery = useProspectAiStatus();
  const { user } = useAuth();
  const [localStatus, setLocalStatus] = useState<ProspectAiStatus | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [autoFocusDiscover, setAutoFocusDiscover] = useState(false);
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);

  useMobileDataReadiness(Boolean(statusQuery.data) && !statusQuery.isError, statusQuery.dataUpdatedAt);

  if (statusQuery.isLoading && !localStatus) {
    return (
      <Shell>
        <div className="flex min-h-[50vh] items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
        </div>
      </Shell>
    );
  }

  const status = localStatus ?? statusQuery.data ?? null;
  const activated = Boolean(status?.activated);
  const onboardingComplete =
    onboardingDismissed || isProspectAiOnboardingComplete(user?.id);
  const showFirstTimeGuide =
    activated && Boolean(status) && Boolean(user?.id) && !onboardingComplete;

  if (statusQuery.isError && !status) {
    return (
      <Shell>
        <div className="mx-auto max-w-lg px-4 py-16 text-center">
          <p className="text-sm text-red-600">
            {(statusQuery.error as Error)?.message || t("prospectAiDiscovery.statusError")}
          </p>
          <Button className="mt-4" variant="outline" onClick={() => void statusQuery.refetch()}>
            {t("common.tryAgain")}
          </Button>
        </div>
      </Shell>
    );
  }

  if (!activated || !status) {
    return (
      <Shell>
        <ActivationScreen
          onActivated={(next) => {
            setLocalStatus(next);
            void statusQuery.refetch();
          }}
        />
      </Shell>
    );
  }

  const completeOnboarding = (opts: { skipped?: boolean; finishDiscover?: boolean }) => {
    markProspectAiOnboardingComplete(user?.id);
    setOnboardingDismissed(true);
    if (opts.skipped) {
      trackProspectAiGuideEvent("prospect_ai_guide_skipped");
    } else {
      trackProspectAiGuideEvent("prospect_ai_guide_completed", {
        finish_discover: Boolean(opts.finishDiscover),
      });
    }
    setGuideOpen(false);
    if (opts.finishDiscover) {
      setAutoFocusDiscover(true);
    }
  };

  if (showFirstTimeGuide || guideOpen) {
    return (
      <Shell>
        <ProspectAiOnboarding
          mode={showFirstTimeGuide ? "first_time" : "reference"}
          onSkip={() => completeOnboarding({ skipped: true })}
          onFinishDiscover={() => {
            if (showFirstTimeGuide) {
              completeOnboarding({ finishDiscover: true });
            } else {
              setGuideOpen(false);
              setAutoFocusDiscover(true);
            }
          }}
          onViewFullGuide={() => {
            window.open("/user-guide#prospect-ai", "_blank", "noopener,noreferrer");
          }}
          onCloseReference={() => setGuideOpen(false)}
        />
      </Shell>
    );
  }

  return (
    <Shell>
      <Workspace
        status={status}
        autoFocusDiscover={autoFocusDiscover}
        onOpenGuide={() => setGuideOpen(true)}
      />
    </Shell>
  );
}

export default ProspectAI;
