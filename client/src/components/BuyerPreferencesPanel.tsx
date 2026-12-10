import { resolveHousingBudgetTerms } from "@shared/inventory/sheetsMatchPrice";
import { buyerPreferenceExtractionPatchSchema } from "@shared/buyerPreferenceSchema";
import { normalizeForDisplay } from "@shared/buyerPreferenceDisplay";
import type { SellerPreferenceProfile } from "@shared/sellerPreferenceSchema";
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
  contactDetails?: boolean;
}

const extraPreferenceFields = [
  "priceMin", "bathsMin", "country", "interiorSize", "lotSize", "moveTimeline",
  "preferredAmenities", "dealBreakers", "additionalRequirements",
] as const;

type BuyerPreferencesApiResponse = {
  eligible?: boolean;
  eligibilityVersion?: number;
  reason?: string;
  profile?: unknown;
  rawProfile?: unknown;
  chips?: BuyerPreferenceChip[];
  sellerProfile?: SellerPreferenceProfile;
};

function chipsFromRaw(raw: unknown): BuyerPreferenceChip[] {
  return buildBuyerPreferenceSearchChips(raw);
}

function buyerChipDisplay(chip: BuyerPreferenceChip, t: TFunction, language: string) {
  const labels: Record<string, string> = {
    Intent: t("rgeMatching.intent"), Area: t("rgeMatching.area"), Location: t("rgeMatching.location"),
    Budget: t("rgeMatching.budget"), Type: t("rgeMatching.type"), Beds: t("rgeMatching.bedrooms"),
    Baths: t("rgeMatching.bathrooms"), "Must-have": t("rgeMatching.mustHave"),
    "Preferred amenity": t("rgeMatching.preferredAmenity"), "Excluded amenity": t("rgeMatching.excludedAmenity"),
    "Conditional budget": t("rgeMatching.conditionalAmenityBudget"),
    Pool: t("rgeMatching.pool"), Waterfront: t("rgeMatching.waterfront"), Modern: t("rgeMatching.featureModern"),
    Gated: t("rgeMatching.featureGated"), Parking: t("rgeMatching.featureParking"),
    "Pet-friendly": t("rgeMatching.featurePets"), "Low HOA": t("rgeMatching.lowHoa"),
    Walkable: t("rgeMatching.featureWalkable"), Schools: t("rgeMatching.featureSchools"),
    STR: t("rgeMatching.featureSTR"), Investor: t("rgeMatching.featureInvestor"),
  };
  const label = labels[chip.label] ?? chip.label;
  let value = chip.value;
  if (chip.amenity) {
    const amenity = t({
      pool: "rgeMatching.pool", garage: "rgeMatching.featureGarage", waterfront: "rgeMatching.waterfront",
      parking: "rgeMatching.featureParking", outdoorSpace: "rgeMatching.featureOutdoorSpace",
    }[chip.amenity]);
    const terms = chip.conditionalBudget;
    if (terms) {
      const price = formatRegionalNumber(terms.maximum, language, { style: "currency", currency: terms.currency });
      const period = terms.period && {
        day: "rgeMatching.priceDaily", week: "rgeMatching.priceWeekly",
        month: "rgeMatching.priceMonthly", year: "rgeMatching.priceYearly",
      }[terms.period];
      value = t("rgeMatching.conditionalAmenityAmount", { price: period ? t(period, { price }) : price, amenity });
    } else {
      value = amenity;
    }
  } else if (chip.id === "transactionIntent") {
    value = value === "Rent" ? t("rgeMatching.rent") : t("rgeMatching.buy");
  } else if (chip.id === "propertyTypes") {
    const types: Record<string, string> = {
      Apartment: t("inboxUi.rentalApartment"), Condo: t("inboxUi.condo"), House: t("inboxUi.house"), Townhouse: t("inboxUi.townhouse"),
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
        chip.source !== "inferred"
          ? "bg-violet-50 text-violet-800 border-violet-200"
          : "bg-gray-50 text-gray-700 border-gray-200",
      )}
      title={chip.source === "realtor" ? inboxText("propertyMemory.realtorConfirmed") : chip.source === "inferred" ? inboxText("inboxUi.inferredFromConversation") : inboxText("inboxUi.savedExplicitly")}
    >
      {valueOnly && !chip.amenity ? (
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
  contactDetails = false,
}: BuyerPreferencesPanelProps) {
  const { t: inboxText, i18n } = useTranslation();
  const preferenceLabels = {
    country: inboxText("propertyMemory.country"),
    interiorSize: inboxText("propertyMemory.interiorSize"),
    lotSize: inboxText("propertyMemory.lotSize"),
    moveTimeline: inboxText("propertyMemory.moveTimeline"),
    preferredAmenities: inboxText("propertyMemory.preferredAmenities"),
    additionalRequirements: inboxText("propertyMemory.additionalRequirements"),
    dealBreakers: inboxText("propertyMemory.dealBreakers"),
    priceMin: inboxText("propertyMemory.priceMin"),
    bathsMin: inboxText("propertyMemory.bathsMin"),
  };
  const periodLabels = {
    day: inboxText("propertyMemory.day"),
    week: inboxText("propertyMemory.week"),
    month: inboxText("propertyMemory.month"),
    year: inboxText("propertyMemory.year"),
  };

  const fieldId = useId();
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [areas, setAreas] = useState("");
  const [budgetMax, setBudgetMax] = useState("");
  const [currency, setCurrency] = useState("");
  const [period, setPeriod] = useState("");
  const [clearConditional, setClearConditional] = useState(false);
  const [clearAll, setClearAll] = useState(false);
  const [extraEdits, setExtraEdits] = useState<Partial<Record<typeof extraPreferenceFields[number], string>>>({});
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
  const profile = useMemo(() => normalizeForDisplay(rawForDisplay), [rawForDisplay]);
  const budgetTerms = resolveHousingBudgetTerms(profile);
  const seller = contactDetails ? data?.sellerProfile : undefined;
  const verifiedEligibility = hasVerifiedContactEligibilityResponse(data);

  const resolvedChips = useMemo(() => {
    if (data?.chips) return data.chips;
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
    apiRaw != null || resolvedChips.length > 0 ? resolvedChips : stickyChipsRef.current;

  const eligible = verifiedEligibility;

  const profileForEdit = manualSetupOnly ? undefined : rawForDisplay;

  const openEdit = useCallback(() => {
    const p = profileForEdit as Record<string, { value?: unknown }> | undefined;
    setAreas((p?.targetAreas?.value as string[] | undefined)?.join(", ") || "");
    setBudgetMax(p?.priceMax?.value != null ? String(p.priceMax.value) : "");
    const terms = profileForEdit ? resolveHousingBudgetTerms(normalizeForDisplay(profileForEdit)) : undefined;
    setCurrency(terms?.currency ?? "");
    setPeriod(terms?.period ?? "");
    setClearConditional(false);
    setClearAll(false);
    setExtraEdits({});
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
      const clearFields: string[] = [];
      const previous = normalizeForDisplay(profileForEdit);
      const previousTerms = resolveHousingBudgetTerms(previous);
      const areaList = areas.split(",").map((s) => s.trim()).filter(Boolean);
      if (areas !== (previous.targetAreas?.value ?? []).join(", ")) {
        if (areaList.length) body.targetAreas = areaList;
        else clearFields.push("targetAreas");
      }
      const max = Number(budgetMax.replace(/[^0-9.]/g, ""));
      const budgetChanged = budgetMax !== String(previous.priceMax?.value ?? "");
      if (budgetChanged) {
        if (Number.isFinite(max) && max > 0) body.priceMax = max;
        else if (!budgetMax) clearFields.push("priceMax", "priceMin", "budgetCurrency", "budgetPeriod");
      }
      if ((budgetChanged && max > 0) || currency !== (previousTerms.currency ?? "")) {
        body.budgetCurrency = currency || null;
      }
      if ((budgetChanged && max > 0) || period !== (previousTerms.period ?? "")) {
        body.budgetPeriod = period || null;
      }
      if (clearConditional) clearFields.push("conditionalBudgets");
      const bedsN = Number(beds);
      if (beds !== String(previous.bedsMin?.value ?? "")) {
        if (Number.isFinite(bedsN) && bedsN > 0) body.bedsMin = bedsN;
        else clearFields.push("bedsMin");
      }
      if (timeline !== (previous.timeline?.value ?? "")) {
        if (timeline) body.timeline = timeline;
        else clearFields.push("timeline");
      }
      if (propertyType !== (previous.propertyTypes?.value?.[0] ?? "")) {
        if (propertyType) body.propertyTypes = [propertyType];
        else clearFields.push("propertyTypes");
      }
      if (financing !== (previous.financingStatus?.value ?? "")) {
        if (financing) body.financingStatus = financing;
        else clearFields.push("financingStatus");
      }
      const mh = mustHaves.split(",").map((s) => s.trim()).filter(Boolean);
      if (mustHaves !== (previous.mustHaves?.value ?? []).join(", ")) {
        if (mh.length) body.mustHaves = mh;
        else clearFields.push("mustHaves");
      }
      for (const key of extraPreferenceFields) {
        if (!(key in extraEdits)) continue;
        const value = extraEdits[key]?.trim();
        if (!value) clearFields.push(key);
        else if (key === "priceMin" || key === "bathsMin") body[key] = Number(value);
        else if (key === "preferredAmenities" || key === "dealBreakers" || key === "additionalRequirements") {
          body[key] = value.split(",").map(item => item.trim()).filter(Boolean);
        } else body[key] = value;
      }
      body.clearFields = clearFields;
      const payload = clearAll
        ? { clearFields: Object.keys(buyerPreferenceExtractionPatchSchema.shape) }
        : body;

      const res = await fetch(`/api/contacts/${contactId}/buyer-preferences`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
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

  if (contactDetails && !eligible) {
    if (!seller) return null;
    return <section className="rounded-lg border bg-white p-4 space-y-2" dir={i18n.dir()}>
      <h2 className="font-semibold">{inboxText("propertyMemory.title")} · {inboxText("propertyMemory.seller")}</h2>
      <div className="flex flex-wrap gap-2 text-sm" dir="auto">
        {[seller.propertyAddress?.value, seller.city?.value, seller.beds?.value != null &&
          inboxText("propertyMemory.sellerBeds", { count: seller.beds.value })].filter(Boolean).map((value, index) =>
          <span key={index} className="rounded bg-gray-50 px-2 py-1">{value}</span>)}
      </div>
      {seller.lastInboundAt && <p className="text-xs text-gray-500">{inboxText("crmUi.updated")} · {new Date(seller.lastInboundAt).toLocaleDateString(i18n.language)}</p>}
    </section>;
  }
  if (isFetched && !eligible && !manualSetupOnly) return null;
  if (!contactId) return null;

  const showListening = isFetched && showEligible && !hasKnownChips && !isLoading;

  return (
    <div
      dir={i18n.dir()}
      className={cn(contactDetails ? "rounded-lg border bg-white p-4" : compact ? "mt-0" : "mt-3")}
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
            "font-semibold",
            compact
              ? "text-[9px] text-violet-600/90"
              : "text-[10px] text-gray-400",
          )}
        >
          {inboxText("propertyMemory.title")}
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

      {(profile.lastMemoryAt || profile.agentConfirmedAt) && <p className="mt-2 text-xs text-gray-500">
        {inboxText("crmUi.updated")} · {new Date([profile.agentConfirmedAt, profile.lastMemoryAt].filter(Boolean).sort().at(-1)!).toLocaleDateString(i18n.language)}
        {profile.agentConfirmedAt && ` · ${inboxText("propertyMemory.realtorConfirmed")}`}
      </p>}
      {((profile.priceMin || profile.priceMax) && (
        !budgetTerms.currency ||
        (profile.transactionIntent?.value === "rent" && !budgetTerms.period)
      )) && <p className="mt-1 text-xs text-amber-800">{inboxText("propertyMemory.confirmBudget")}</p>}
      {profile.conditionalBudgets?.value.map(budget => (
        <p key={budget.condition} className="mt-1 text-xs" dir="auto">
          {inboxText("propertyMemory.conditional")} · <bdi>{formatRegionalNumber(budget.maximum, i18n.language)} {budget.currency} {budget.period && periodLabels[budget.period]}</bdi> · <bdi>{budget.condition}</bdi>
        </p>
      ))}
      {(["country", "interiorSize", "lotSize", "moveTimeline", "preferredAmenities", "additionalRequirements", "dealBreakers"] as const).map(key => (
        profile[key]?.value?.length ? <p key={key} className="mt-1 text-xs">
          {preferenceLabels[key]} · <bdi>{Array.isArray(profile[key]?.value) ? (profile[key]?.value as string[]).join(", ") : profile[key]?.value}</bdi>
        </p> : null
      ))}
      {extractMutation.isError && <p role="alert" className="text-xs text-red-600">{inboxText("rgeMatching.buyerRefreshError")}</p>}
      </>}

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent dir={i18n.dir()} className="w-[calc(100%_-_2rem)] max-w-sm max-h-[90dvh] overflow-y-auto">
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
              <label className="text-xs">{inboxText("propertyMemory.currency")}
                <select value={currency} onChange={e => setCurrency(e.target.value)} className="mt-1 block w-full rounded border p-1.5">
                  <option value="">{inboxText("propertyMemory.unknown")}</option>
                  {[...new Set(["USD", "EUR", "ILS", "GBP", "CAD", "AUD", currency].filter(Boolean))].map(code => <option key={code}>{code}</option>)}
                </select>
              </label>
              <label className="text-xs">{inboxText("propertyMemory.period")}
                <select value={period} onChange={e => setPeriod(e.target.value)} className="mt-1 block w-full rounded border p-1.5">
                  <option value="">{inboxText("propertyMemory.unknown")}</option>
                  {Object.entries(periodLabels).map(([unit, label]) => <option key={unit} value={unit}>{label}</option>)}
                </select>
              </label>
            </div>
            {profile.profileStatus !== "empty" && <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={clearAll} onChange={e => setClearAll(e.target.checked)} />
              {inboxText("propertyMemory.clearAll")}
            </label>}
            {!!profile.conditionalBudgets?.value.length && <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={clearConditional} onChange={e => setClearConditional(e.target.checked)} />
              {inboxText("propertyMemory.clearConditional")}
            </label>}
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
            {!manualSetupOnly && <details className="space-y-2">
              <summary className="cursor-pointer text-xs">{inboxText("propertyMemory.moreFields")}</summary>
              {extraPreferenceFields.map(key => {
                const saved = profile[key]?.value;
                return <label className="block text-xs" key={key}>
                  {preferenceLabels[key]}
                  <Input className="mt-1 h-8 text-xs" dir="auto"
                    inputMode={key === "priceMin" || key === "bathsMin" ? "decimal" : undefined}
                    value={extraEdits[key] ?? (Array.isArray(saved) ? saved.join(", ") : String(saved ?? ""))}
                    onChange={e => setExtraEdits(edits => ({ ...edits, [key]: e.target.value }))} />
                </label>;
              })}
            </details>}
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
