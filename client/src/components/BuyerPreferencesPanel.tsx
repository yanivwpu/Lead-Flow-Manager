import type { TFunction } from "i18next";
import { formatRegionalNumber } from "@/lib/regionalFormatting";
import { useTranslation } from "react-i18next";
import { hasVerifiedContactEligibilityResponse } from "@shared/inventoryContactEligibility";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { scheduleInventoryMatchesRefetch } from "@/lib/inventoryMatchesQuery";
import { Pencil, RefreshCw, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  buildBuyerPreferenceSearchChips,
  type BuyerPreferenceChip,
} from "@shared/buyerPreferenceDisplay";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface BuyerPreferencesPanelProps {
  contactId: string;
  /** Raw profile from contact row (optional seed until API loads). */
  initialProfile?: unknown;
  onUpdated?: () => void;
  /** Tighter layout when nested under Copilot. */
  compact?: boolean;
  /** When true, hide refresh/edit controls (chips only). */
  readOnly?: boolean;
  /** Explicit agent setup action, with no inferred preference cards shown. */
  manualSetupOnly?: boolean;
}

type BuyerPreferencesApiResponse = {
  eligible?: boolean;
  eligibilityVersion?: number;
  reason?: string;
  profile?: unknown;
  rawProfile?: unknown;
  chips?: BuyerPreferenceChip[];
};

function chipsFromRaw(raw: unknown): BuyerPreferenceChip[] {
  return buildBuyerPreferenceSearchChips(raw);
}

function buyerChipDisplay(chip: BuyerPreferenceChip, t: TFunction, language: string) {
  const labels: Record<string, string> = {
    Intent: t("rgeMatching.intent"), Area: t("rgeMatching.area"), Location: t("rgeMatching.location"),
    Budget: t("rgeMatching.budget"), Type: t("rgeMatching.type"), Beds: t("rgeMatching.bedrooms"),
    Baths: t("rgeMatching.bathrooms"), "Must-have": t("rgeMatching.mustHave"),
    Pool: t("rgeMatching.pool"), Waterfront: t("rgeMatching.waterfront"), Modern: t("rgeMatching.featureModern"),
    Gated: t("rgeMatching.featureGated"), Parking: t("rgeMatching.featureParking"),
    "Pet-friendly": t("rgeMatching.featurePets"), "Low HOA": t("rgeMatching.lowHoa"),
    Walkable: t("rgeMatching.featureWalkable"), Schools: t("rgeMatching.featureSchools"),
    STR: t("rgeMatching.featureSTR"), Investor: t("rgeMatching.featureInvestor"),
  };
  const label = labels[chip.label] ?? chip.label;
  let value = chip.value;
  if (chip.id === "transactionIntent") {
    value = value === "Rent" ? t("rgeMatching.rent") : t("rgeMatching.buy");
  } else if (chip.id === "propertyTypes") {
    const types: Record<string, string> = {
      Condo: t("inboxUi.condo"), House: t("inboxUi.house"), Townhouse: t("inboxUi.townhouse"),
      "Multi-family": t("inboxUi.multiFamily"), Land: t("inboxUi.land"),
    };
    value = value.split(", ").map(type => types[type] ?? type).join(", ");
  } else if (chip.id === "beds" || chip.id === "baths") {
    const number = value.replace(/ (?:bed|bath)$/, "").split("–").map(
      part => formatRegionalNumber(Number(part), language, { maximumFractionDigits: 1 }),
    ).join("–");
    value = chip.id === "beds" ? t("rgeMatching.beds", { number }) : t("rgeMatching.baths", { number });
  } else if (chip.id === "budget") {
    const price = value.replace(/^(Up to |From )|\/(?:day|wk|mo|yr)$/g, "").replace(/\$([\d.]+)([kM])?/g, (_, amount, scale) =>
      formatRegionalNumber(Number(amount) * (scale === "M" ? 1_000_000 : scale === "k" ? 1_000 : 1), language, {
        style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1,
      }),
    );
    const period = value.match(/\/(day|wk|mo|yr)$/)?.[1];
    const periodLabel = period && {
      day: "rgeMatching.priceDaily", wk: "rgeMatching.priceWeekly",
      mo: "rgeMatching.priceMonthly", yr: "rgeMatching.priceYearly",
    }[period as "day" | "wk" | "mo" | "yr"];
    const withPeriod = periodLabel ? t(periodLabel, { price }) : price;
    value = value.startsWith("Up to ") ? t("rgeMatching.upTo", { price: withPeriod })
      : value.startsWith("From ") ? t("rgeMatching.from", { price: withPeriod }) : withPeriod;
  } else if (chip.id === "timeline") {
    const timelines: Record<string, string> = {
      ASAP: t("inboxUi.asap"), "30 days": t("inboxUi.label30Days"),
      "60–90 days": t("inboxUi.label6090Days"), Browsing: t("inboxUi.browsing"),
    };
    value = timelines[value] ?? value;
  } else if (chip.id === "financing") {
    const financing: Record<string, string> = {
      Cash: t("inboxUi.cash"), "Pre-approved": t("inboxUi.preApproved"), Exploring: t("inboxUi.exploring"),
    };
    value = financing[value] ?? value;
  } else if (value === chip.label) {
    value = label;
  }
  return { label, value };
}

function ChipBadge({ chip, valueOnly }: { chip: BuyerPreferenceChip; valueOnly?: boolean }) {
  const { t: inboxText, i18n } = useTranslation();
  const display = buyerChipDisplay(chip, inboxText, i18n.language);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full border max-w-full",
        chip.source === "explicit"
          ? "bg-violet-50 text-violet-800 border-violet-200"
          : "bg-gray-50 text-gray-700 border-gray-200",
      )}
      title={chip.source === "inferred" ? inboxText("inboxUi.inferredFromConversation") : inboxText("inboxUi.savedExplicitly")}
    >
      {valueOnly ? (
        <span className="truncate" dir="auto">{display.value}</span>
      ) : (
        <>
          <span className="text-gray-500 shrink-0">{display.label}:</span>
          <span className="truncate" dir="auto">{display.value}</span>
        </>
      )}
    </span>
  );
}

export function BuyerPreferencesPanel({
  contactId,
  initialProfile,
  onUpdated,
  compact = false,
  readOnly = false,
  manualSetupOnly = false,
}: BuyerPreferencesPanelProps) {
  const { t: inboxText } = useTranslation();
  const fieldId = useId();
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [areas, setAreas] = useState("");
  const [budgetMax, setBudgetMax] = useState("");
  const [beds, setBeds] = useState("");
  const [timeline, setTimeline] = useState("");
  const [propertyType, setPropertyType] = useState("");
  const [financing, setFinancing] = useState("");
  const [mustHaves, setMustHaves] = useState("");

  const stickyChipsRef = useRef<BuyerPreferenceChip[]>([]);
  const prevContactIdRef = useRef(contactId);
  if (prevContactIdRef.current !== contactId) {
    prevContactIdRef.current = contactId;
    stickyChipsRef.current = [];
  }

  const { data, isLoading, isFetched } = useQuery<BuyerPreferencesApiResponse>({
    queryKey: [`/api/contacts/${contactId}/buyer-preferences`],
    enabled: !!contactId,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });

  // Reset sticky cache when switching contacts
  useEffect(() => {
    stickyChipsRef.current = [];
  }, [contactId]);

  const apiRaw = data?.rawProfile ?? data?.profile;
  const rawForDisplay = apiRaw ?? initialProfile;

  const resolvedChips = useMemo(() => {
    if (data?.chips && data.chips.length > 0) return data.chips;
    if (apiRaw != null) return chipsFromRaw(apiRaw);
    if (initialProfile != null) return chipsFromRaw(initialProfile);
    return [];
  }, [data?.chips, apiRaw, initialProfile]);

  useEffect(() => {
    if (resolvedChips.length > 0) {
      stickyChipsRef.current = resolvedChips;
    }
  }, [resolvedChips]);

  const displayChips =
    resolvedChips.length > 0 ? resolvedChips : stickyChipsRef.current;

  const eligible = hasVerifiedContactEligibilityResponse(data);

  const profileForEdit = manualSetupOnly ? undefined : rawForDisplay;

  const openEdit = useCallback(() => {
    const p = profileForEdit as Record<string, { value?: unknown }> | undefined;
    setAreas((p?.targetAreas?.value as string[] | undefined)?.join(", ") || "");
    setBudgetMax(p?.priceMax?.value != null ? String(p.priceMax.value) : "");
    setBeds(p?.bedsMin?.value != null ? String(p.bedsMin.value) : "");
    setTimeline((p?.timeline?.value as string) || "");
    setPropertyType((p?.propertyTypes?.value as string[] | undefined)?.[0] || "");
    setFinancing((p?.financingStatus?.value as string) || "");
    setMustHaves((p?.mustHaves?.value as string[] | undefined)?.join(", ") || "");
    setEditOpen(true);
  }, [profileForEdit]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = { confirmRealEstateEnrollment: true };
      const areaList = areas.split(",").map((s) => s.trim()).filter(Boolean);
      if (areaList.length) body.targetAreas = areaList;
      const max = Number(budgetMax.replace(/[^0-9.]/g, ""));
      if (Number.isFinite(max) && max > 0) body.priceMax = max;
      const bedsN = Number(beds);
      if (Number.isFinite(bedsN) && bedsN > 0) body.bedsMin = bedsN;
      if (timeline) body.timeline = timeline;
      if (propertyType) body.propertyTypes = [propertyType];
      if (financing) body.financingStatus = financing;
      const mh = mustHaves.split(",").map((s) => s.trim()).filter(Boolean);
      if (mh.length) body.mustHaves = mh;

      const res = await fetch(`/api/contacts/${contactId}/buyer-preferences`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to save");
      }
      return res.json();
    },
    onSuccess: () => {
      setEditOpen(false);
      queryClient.invalidateQueries({ queryKey: [`/api/contacts/${contactId}/buyer-preferences`] });
      scheduleInventoryMatchesRefetch(queryClient, contactId, {
        debounceMs: 400,
        clearCachedMatches: true,
      });
      queryClient.invalidateQueries({ queryKey: ["/api/contacts", contactId] });
      onUpdated?.();
    },
  });

  const extractMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/contacts/${contactId}/buyer-preferences/extract`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error("Extract failed");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/contacts/${contactId}/buyer-preferences`] });
      scheduleInventoryMatchesRefetch(queryClient, contactId, {
        debounceMs: 400,
        clearCachedMatches: true,
      });
      queryClient.invalidateQueries({ queryKey: ["/api/contacts", contactId] });
      onUpdated?.();
    },
  });

  const hasKnownChips = displayChips.length > 0;
  const showEligible = isFetched ? eligible : hasKnownChips;
  const showControls = !readOnly;

  if (isFetched && !eligible && !manualSetupOnly) return null;
  if (!contactId) return null;

  const showListening = isFetched && showEligible && !hasKnownChips && !isLoading;

  return (
    <div
      className={cn(compact ? "mt-0" : "mt-3")}
      data-testid="buyer-preferences-panel"
    >
      {manualSetupOnly ? (
        <button type="button" className="text-xs text-gray-500 hover:text-violet-700" onClick={openEdit} data-testid="button-setup-property-matching">
          {inboxText("inboxUi.setUpPropertyMatching")}
        </button>
      ) : <>
      <div className={cn("flex items-center justify-between", compact ? "mb-0.5" : "mb-1")}>
        <span
          className={cn(
            "font-semibold uppercase tracking-wide",
            compact
              ? "text-[9px] text-violet-600/90"
              : "text-[10px] text-gray-400",
          )}
        >
          {inboxText("inboxUi.buyerPreferences")}
        </span>
        <div className="flex items-center gap-0.5">
          {showControls && showEligible && (
            <>
              <button
                type="button"
                onClick={() => extractMutation.mutate()}
                disabled={extractMutation.isPending}
                className="p-0.5 text-gray-300 hover:text-gray-500 rounded"
                title={inboxText("inboxUi.refreshFromConversation")}
                data-testid="button-buyer-prefs-refresh"
              >
                {extractMutation.isPending ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <RefreshCw className="w-3 h-3" />
                )}
              </button>
              <button
                type="button"
                onClick={openEdit}
                className="p-0.5 text-gray-300 hover:text-gray-500 rounded"
                title={inboxText("inboxUi.editPreferences")}
                data-testid="button-buyer-prefs-edit"
              >
                <Pencil className="w-3 h-3" />
              </button>
            </>
          )}
        </div>
      </div>

      {isLoading && !hasKnownChips ? (
        <p className={cn("text-gray-400 italic", compact ? "text-[10px]" : "text-[11px]")}>{inboxText("inboxUi.loading")}</p>
      ) : hasKnownChips ? (
        <div
          className={cn("flex flex-wrap", compact ? "gap-0.5" : "gap-1")}
          data-testid="buyer-preferences-chips"
        >
          {displayChips.map((chip) => (
            <ChipBadge key={chip.id} chip={chip} valueOnly={compact} />
          ))}
        </div>
      ) : showListening ? (
        <p className={cn("text-gray-400 italic leading-snug", compact ? "text-[10px]" : "text-[11px]")}>
          {inboxText("inboxUi.buyerPreferencesWillAppearHereAsTheConversation")}
        </p>
      ) : !isFetched ? (
        <p className={cn("text-gray-400 italic", compact ? "text-[10px]" : "text-[11px]")}>{inboxText("inboxUi.loading")}</p>
      ) : <p className="text-xs text-gray-400">{inboxText("rgeMatching.buyerEmpty")}</p>}

      {extractMutation.isError && <p role="alert" className="text-xs text-red-600">{inboxText("rgeMatching.buyerRefreshError")}</p>}
      </>}

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="w-[calc(100%_-_2rem)] max-w-sm max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-sm">{manualSetupOnly ? inboxText("inboxUi.setUpPropertyMatching2") : inboxText("inboxUi.editBuyerPreferences")}</DialogTitle>
            <p className="text-xs text-gray-500">{inboxText("inboxUi.savingConfirmsThisContactIsSeekingRealEstate")}</p>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div>
              <Label htmlFor={`${fieldId}-areas`} className="text-xs">{inboxText("inboxUi.areasCommaSeparated")}</Label>
              <Input id={`${fieldId}-areas`} className="h-8 text-xs mt-1" value={areas} onChange={(e) => setAreas(e.target.value)} />
            </div>
            <div>
              <Label htmlFor={`${fieldId}-budget`} className="text-xs">{inboxText("inboxUi.budgetMax")}</Label>
              <Input id={`${fieldId}-budget`} className="h-8 text-xs mt-1" value={budgetMax} onChange={(e) => setBudgetMax(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label htmlFor={`${fieldId}-beds`} className="text-xs">{inboxText("inboxUi.bedsMin")}</Label>
                <Input id={`${fieldId}-beds`} className="h-8 text-xs mt-1" value={beds} onChange={(e) => setBeds(e.target.value)} />
              </div>
              <div>
                <Label htmlFor={`${fieldId}-type`} className="text-xs">{inboxText("inboxUi.propertyType")}</Label>
                <Select value={propertyType || "_"} onValueChange={(v) => setPropertyType(v === "_" ? "" : v)}>
                  <SelectTrigger id={`${fieldId}-type`} className="h-8 text-xs mt-1">
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="_">—</SelectItem>
                    <SelectItem value="condo">{inboxText("inboxUi.condo")}</SelectItem>
                    <SelectItem value="house">{inboxText("inboxUi.house")}</SelectItem>
                    <SelectItem value="townhouse">{inboxText("inboxUi.townhouse")}</SelectItem>
                    <SelectItem value="multi_family">{inboxText("inboxUi.multiFamily")}</SelectItem>
                    <SelectItem value="land">{inboxText("inboxUi.land")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label htmlFor={`${fieldId}-timeline`} className="text-xs">{inboxText("inboxUi.timeline")}</Label>
                <Select value={timeline || "_"} onValueChange={(v) => setTimeline(v === "_" ? "" : v)}>
                  <SelectTrigger id={`${fieldId}-timeline`} className="h-8 text-xs mt-1">
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="_">—</SelectItem>
                    <SelectItem value="asap">{inboxText("inboxUi.asap")}</SelectItem>
                    <SelectItem value="30d">{inboxText("inboxUi.label30Days")}</SelectItem>
                    <SelectItem value="60_90d">{inboxText("inboxUi.label6090Days")}</SelectItem>
                    <SelectItem value="browsing">{inboxText("inboxUi.browsing")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor={`${fieldId}-financing`} className="text-xs">{inboxText("inboxUi.financing")}</Label>
                <Select value={financing || "_"} onValueChange={(v) => setFinancing(v === "_" ? "" : v)}>
                  <SelectTrigger id={`${fieldId}-financing`} className="h-8 text-xs mt-1">
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="_">—</SelectItem>
                    <SelectItem value="cash">{inboxText("inboxUi.cash")}</SelectItem>
                    <SelectItem value="pre_approved">{inboxText("inboxUi.preApproved")}</SelectItem>
                    <SelectItem value="exploring">{inboxText("inboxUi.exploring")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <Label htmlFor={`${fieldId}-requirements`} className="text-xs">{inboxText("inboxUi.mustHavesCommaSeparated")}</Label>
              <Input id={`${fieldId}-requirements`} className="h-8 text-xs mt-1" value={mustHaves} onChange={(e) => setMustHaves(e.target.value)} />
            </div>
          </div>
          {saveMutation.error && <p role="alert" className="text-xs text-red-600">{inboxText("rgeMatching.buyerSaveError")}</p>}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setEditOpen(false)}>
              {inboxText("inboxUi.cancel")}
            </Button>
            <Button
              size="sm"
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending}
            >
              {saveMutation.isPending ? inboxText("inboxUi.saving") : inboxText("inboxUi.saveAndEnableMatching")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
