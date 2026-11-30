import { useTranslation } from "react-i18next";
import { useEffect, useMemo, useState } from "react";
import { ChevronRight, Stethoscope } from "lucide-react";
import { cn } from "@/lib/utils";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import type { InventoryMatchDiagnostics } from "@shared/inventory/inventoryMatchTypes";
import {
  formatFunnelExcludedSampleLine,
  formatInventoryMatchRunTime,
} from "@shared/inventory/inventoryMatchDiagnostics";
import { formatListingExclusionLine } from "@shared/inventory/inventoryMatchScoring";

type InventoryHealthDiagnosticsPanelProps = {
  diagnostics?: InventoryMatchDiagnostics | null;
  clientError?: string | null;
  lastClientFetchAt?: string | null;
  reason?: string;
  compact?: boolean;
  rateLimitWarning?: boolean;
};

function DiagnosticRow({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex justify-between gap-3 text-[10px] leading-snug">
      <span className="text-gray-500 shrink-0">{label}</span>
      <span className="text-gray-800 font-mono text-end break-all">{value}</span>
    </div>
  );
}

export function InventoryHealthDiagnosticsPanel({
  diagnostics,
  clientError,
  lastClientFetchAt,
  reason,
  compact = true,
  rateLimitWarning = false,
}: InventoryHealthDiagnosticsPanelProps) {
  const { t } = useTranslation();
  const lastRun = diagnostics?.lastMatchRunAt ?? lastClientFetchAt;
  const lastError = diagnostics?.lastMatchingError ?? clientError ?? null;

  const activeCount = diagnostics?.activeInventoryCount;
  const dbCandidates = diagnostics?.dbCandidatesAfterHardFilters;
  const scored = diagnostics?.listingsScored;
  const returned = diagnostics?.matchesReturned;
  const totalQualifying = diagnostics?.totalQualifyingMatches;
  const capTruncated = diagnostics?.inventoryCapTruncated;
  const cappedAfterHardFilters = diagnostics?.cappedAfterHardFilters;

  const agentShareEligible = diagnostics?.agentShareEligibleCount ?? activeCount;

  const hasAnomaly = useMemo(
    () =>
      rateLimitWarning ||
      capTruncated === true ||
      cappedAfterHardFilters === true ||
      (typeof dbCandidates === "number" &&
        dbCandidates > 0 &&
        (scored ?? 0) === 0 &&
        (returned ?? 0) === 0) ||
      (typeof agentShareEligible === "number" && agentShareEligible > 0 && (scored ?? 0) === 0) ||
      (typeof scored === "number" &&
        scored > 0 &&
        (totalQualifying ?? returned ?? 0) === 0) ||
      (typeof totalQualifying === "number" &&
        totalQualifying >= 10 &&
        typeof returned === "number" &&
        totalQualifying > returned) ||
      (!!lastError && !rateLimitWarning),
    [rateLimitWarning, capTruncated, cappedAfterHardFilters, dbCandidates, agentShareEligible, scored, returned, totalQualifying, lastError],
  );

  const [open, setOpen] = useState(import.meta.env.DEV || rateLimitWarning || hasAnomaly);

  useEffect(() => {
    if (hasAnomaly) setOpen(true);
  }, [hasAnomaly]);

  const profile = diagnostics?.persistedProfileSnapshot;
  const richSamples = diagnostics?.funnelExcludedSamples ?? [];
  const legacySamples = diagnostics?.excludedSamples ?? [];

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mt-2">
      <CollapsibleTrigger
        type="button"
        className={cn(
          "flex w-full items-center gap-1.5 rounded-md border px-2 py-1.5 text-start transition-colors",
          hasAnomaly
            ? "border-amber-200 bg-amber-50/80 hover:bg-amber-50"
            : "border-slate-200 bg-slate-50/80 hover:bg-slate-50",
          compact ? "text-[9px]" : "text-[10px]",
        )}
        data-testid="inventory-health-diagnostics-trigger"
      >
        <ChevronRight
          className={cn("h-3 w-3 shrink-0 transition-transform", open ? "rotate-90" : "rtl:rotate-180")}
          aria-hidden
        />
        <Stethoscope className="h-3 w-3 shrink-0 text-slate-500" aria-hidden />
        <span className="font-semibold uppercase tracking-wide text-slate-600">
          {t("finalInventoryUi.title")}
        </span>
        {hasAnomaly && (
          <span className="ms-auto text-amber-700 font-medium normal-case">
            {rateLimitWarning ? t("finalInventoryUi.rateLimit") : capTruncated || cappedAfterHardFilters ? t("finalInventoryUi.capHit") : t("finalInventoryUi.reviewFunnel")}
          </span>
        )}
      </CollapsibleTrigger>
      <CollapsibleContent
        className="mt-1 rounded-md border border-slate-200 bg-slate-50/50 px-2 py-2 space-y-1"
        data-testid="inventory-health-diagnostics-panel"
      >
        {rateLimitWarning && (
          <p className="text-[10px] text-amber-800 leading-snug pb-1">
            {t("finalInventoryUi.refreshPaused")}
          </p>
        )}
        {(capTruncated || cappedAfterHardFilters) && (
          <p className="text-[10px] text-amber-800 leading-snug pb-1">
            {t("finalInventoryUi.capReached", { scored: scored ?? "—", candidates: dbCandidates ?? "—", limit: diagnostics?.matchingFetchLimit ?? "—" })}
          </p>
        )}
        <DiagnosticRow label={t("finalInventoryUi.total")} value={activeCount ?? "—"} />
        <DiagnosticRow
          label={t("finalInventoryUi.candidates")}
          value={dbCandidates ?? "—"}
        />
        <DiagnosticRow label={t("finalInventoryUi.scored")} value={scored ?? "—"} />
        <DiagnosticRow label={t("finalInventoryUi.returned")} value={returned ?? "—"} />
        <DiagnosticRow
          label={t("finalInventoryUi.shareable")}
          value={diagnostics?.agentShareEligibleCount ?? "—"}
        />
        {diagnostics?.agentShareExclusions && (
          <div className="pt-0.5 space-y-0.5">
            <p className="text-[9px] uppercase tracking-wide font-medium text-gray-400">
              {t("finalInventoryUi.excludedPool")}
            </p>
            <DiagnosticRow label={t("finalInventoryUi.inactive")} value={diagnostics.agentShareExclusions.inactive} />
            <DiagnosticRow
              label={t("finalInventoryUi.missingInternet")}
              value={diagnostics.agentShareExclusions.missingInternetDisplay}
            />
            <DiagnosticRow
              label={t("finalInventoryUi.missingAttribution")}
              value={diagnostics.agentShareExclusions.missingAttribution}
            />
          </div>
        )}
        <DiagnosticRow
          label={t("finalInventoryUi.qualifying")}
          value={totalQualifying ?? "—"}
        />
        <DiagnosticRow label={t("finalInventoryUi.fetchLimit")} value={diagnostics?.matchingFetchLimit ?? "—"} />
        <DiagnosticRow label={t("finalInventoryUi.lastRun")} value={formatInventoryMatchRunTime(lastRun)} />
        <DiagnosticRow label={t("finalInventoryUi.lastError")} value={lastError?.trim() || "—"} />
        {reason && <DiagnosticRow label={t("finalInventoryUi.apiReason")} value={reason} />}
        {diagnostics?.debugBuildMarker && (
          <DiagnosticRow label="debugBuildMarker" value={diagnostics.debugBuildMarker} />
        )}
        {diagnostics?.activeFilterSummary && (
          <DiagnosticRow label={t("finalInventoryUi.activeFilters")} value={diagnostics.activeFilterSummary} />
        )}
        {profile && (
          <div className="pt-1 space-y-0.5">
            <p className="text-[9px] uppercase tracking-wide font-medium text-gray-400">
              {t("finalInventoryUi.profile")}
            </p>
            <DiagnosticRow
              label="transactionType"
              value={profile.transactionIntent === "rent" ? "rent" : profile.transactionIntent === "buy" ? "buy" : profile.transactionIntent ?? "—"}
            />
            <DiagnosticRow label="priceMin" value={profile.priceMin ?? "—"} />
            <DiagnosticRow label="priceMax" value={profile.priceMax ?? "—"} />
            <DiagnosticRow label="bedsMin" value={profile.bedsMin ?? "—"} />
            <DiagnosticRow label="bedsMax" value={profile.bedsMax ?? "—"} />
            <DiagnosticRow
              label="pool"
              value={profile.pool == null ? "(none)" : profile.pool ? "required" : "optional"}
            />
            <DiagnosticRow
              label="hardRequirePool"
              value={profile.hardRequirePool ? "yes" : "no"}
            />
            <DiagnosticRow label="propertyTypes" value={profile.propertyTypes.join(", ") || "—"} />
            <DiagnosticRow label="areas" value={profile.areas.join(", ") || "—"} />
          </div>
        )}
        {diagnostics?.funnelSteps && diagnostics.funnelSteps.length > 0 && (
          <div className="pt-1 space-y-0.5">
            <p className="text-[9px] uppercase tracking-wide font-medium text-gray-400">
              {t("finalInventoryUi.funnel")}
            </p>
            {diagnostics.funnelSteps.map((step) => (
              <DiagnosticRow key={step.label} label={step.label} value={step.count} />
            ))}
          </div>
        )}
        {diagnostics?.dataQuality && Object.keys(diagnostics.dataQuality).length > 0 && (
          <div className="pt-1 space-y-0.5">
            <p className="text-[9px] uppercase tracking-wide font-medium text-gray-400">
              {t("finalInventoryUi.dataQuality")}
            </p>
            {Object.entries(diagnostics.dataQuality).map(([key, value]) => (
              <DiagnosticRow key={key} label={key} value={value} />
            ))}
          </div>
        )}
        {diagnostics?.exclusionByReason &&
          Object.keys(diagnostics.exclusionByReason).length > 0 && (
            <div className="pt-1 space-y-0.5">
              <p className="text-[9px] uppercase tracking-wide font-medium text-gray-400">
                {t("finalInventoryUi.exclusionCounts")}
              </p>
              {Object.entries(diagnostics.exclusionByReason)
                .sort((a, b) => b[1] - a[1])
                .slice(0, 10)
                .map(([label, count]) => (
                  <DiagnosticRow key={label} label={label} value={count} />
                ))}
            </div>
          )}
        {diagnostics?.noMatchSummary && (
          <p className="text-[10px] text-gray-600 leading-snug pt-1">{diagnostics.noMatchSummary}</p>
        )}
        {diagnostics?.exclusionSummary && (
          <DiagnosticRow label={t("finalInventoryUi.exclusionSummary")} value={diagnostics.exclusionSummary} />
        )}
        {richSamples.length > 0 && (
          <div className="pt-1 space-y-1">
            <p className="text-[9px] uppercase tracking-wide font-medium text-gray-400">
              {t("finalInventoryUi.samples")}
            </p>
            {richSamples.slice(0, 20).map((sample) => (
              <p
                key={sample.listingId}
                className="text-[10px] text-gray-600 leading-snug font-mono break-all"
              >
                {formatFunnelExcludedSampleLine(sample)}
              </p>
            ))}
          </div>
        )}
        {richSamples.length === 0 && legacySamples.length > 0 && (
          <div className="pt-1 space-y-1">
            <p className="text-[9px] uppercase tracking-wide font-medium text-gray-400">
              {t("finalInventoryUi.excludedSamples")}
            </p>
            {legacySamples.slice(0, 20).map((sample) => (
              <p
                key={sample.listingId}
                className="text-[10px] text-gray-600 leading-snug font-mono break-all"
              >
                {formatListingExclusionLine(sample)}
              </p>
            ))}
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
