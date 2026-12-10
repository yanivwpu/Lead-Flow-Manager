import type { BuyerPreferenceProfile, PreferenceField } from "./buyerPreferenceSchema";
import { resolveMatchingBudgetBounds } from "./buyerPreferenceBudget";
import { resolveConditionalHousingBudgetCurrency, resolveHousingBudgetTerms, sheetsPriceInBudgetUnits } from "./inventory/sheetsMatchPrice";
import { fairHousingConcern } from "./rgeWhatsAppReplyPolicy";

export const buyerAmenityLabels = {
  pool: { en: "pool", es: "piscina", he: "בריכה" },
  garage: { en: "garage", es: "garaje", he: "מוסך חניה" },
  waterfront: { en: "waterfront", es: "frente al agua", he: "קו המים" },
  parking: { en: "parking", es: "estacionamiento", he: "חניה" },
  outdoorSpace: { en: "outdoor space", es: "espacio exterior", he: "שטח חוץ" },
} as const;

export type BuyerAmenity = keyof typeof buyerAmenityLabels;
export type BuyerAmenityMode = "required" | "preferred" | "excluded";
export const buyerAmenityListFields = ["mustHaves", "preferredAmenities", "dealBreakers"] as const;
type AmenityListField = typeof buyerAmenityListFields[number];
type BuyerAmenityPreference = { amenity: BuyerAmenity; mode: BuyerAmenityMode; source: "explicit" | "realtor" };

const aliases: Record<BuyerAmenity, string> = {
  pool: "swimming pools?|pools?|piscinas?|albercas?|בריכות?|בריכה",
  garage: "garages?|garajes?|cocheras? cerradas?|מוסך(?: חניה)?|חניה במוסך",
  waterfront: "waterfront|water.front|frente al agua|a orillas del agua|קו המים|על קו המים",
  parking: "parking(?: spaces?)?|estacionamiento|aparcamiento|plaza de garaje|חניה|מקום חניה",
  outdoorSpace: "outdoor (?:living )?space|espacio(?: al aire libre| exterior)|שטח חוץ|מרחב חיצוני",
};
const amenities = Object.keys(buyerAmenityLabels) as BuyerAmenity[];
const term = (amenity: BuyerAmenity) => `(?:${aliases[amenity]})`;
const object = "(?:a |an |the |un |una |el |la |את ה?)?";
const normalize = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "")
  .toLowerCase().replace(/[’‘]/gu, "'").replace(/\s+/gu, " ").trim().replace(/[.!?]+$/u, "");

/** Only map standalone amenities. Preserve qualifiers such as private, attached, or two-car. */
export function buyerAmenityFromLabel(value: string): BuyerAmenity | undefined {
  const label = normalize(value);
  return amenities.find(amenity => new RegExp(
    `^(?:(?:must have|needs?|with|no|without|con|sin|עם|בלי|ללא) )?${object}${term(amenity)}(?: required)?$`, "u",
  ).test(label));
}

/** A conditional budget is scoped to a single clearly named amenity. */
export function buyerAmenityFromBudgetCondition(value: string): BuyerAmenity | undefined {
  const label = normalize(value);
  return amenities.find(amenity => new RegExp(
    `^(?:(?:if (?:(?:it|the (?:property|house|home|listing|unit|condo|apartment)) has |there is )|with |si (?:tiene|hay) |con |אם יש |עם ))?${object}${term(amenity)}$`, "u",
  ).test(label));
}

export function buyerAmenityModeFromEvidence(text: string | undefined, amenity: BuyerAmenity): BuyerAmenityMode | "conditional" | "not_required" | undefined {
  if (!text || fairHousingConcern(text)) return;
  const clauses = normalize(text).split(/[,.;!?]|\b(?:but|pero)\b| אבל |(?<![\p{L}\p{N}])(?:and|y) (?=(?:i |we |need|must|prefer|quiero|necesito|prefiero)\b)|\s+ו(?=(?:אני |צריך|צריכה|חייב|מעדיף|מעדיפה))/u);
  const mentions = new RegExp(`(?<![\\p{L}\\p{N}])${term(amenity)}(?![\\p{L}\\p{N}])`, "u");
  const modes = new Set<BuyerAmenityMode | "conditional" | "not_required">();
  for (const clause of clauses) {
    const feature = clause.match(mentions);
    if (!feature) continue;
    // The modifier must be in the same clause as the amenity.
    const before = clause.slice(0, feature.index);
    const after = clause.slice((feature.index ?? 0) + feature[0].length);
    const optional = /\b(?:prefer(?:ably|ir[ií]a|imos)?|prefiero|preferible|idealmente|ideally|nice to have|if possible)\b|מעדיפ|מעדיף|עדיפ|עדיף/u.test(before) ||
      /^ (?:is )?(?:preferred|ideal|if possible)\b|^ עדיפ/u.test(after);
    if (/\b(?:if (?!possible\b)|si )|(?:^| )אם /u.test(before)) modes.add("conditional");
    else if (/\b(?:don't need|do not need|with or without|no necesito|con o sin)\b|לא צריכ|עם או בלי/u.test(before) ||
             /^ (?:is )?(?:not required|optional|opcional)|^ לא חובה/u.test(after) ||
             (/\bno (?:a |an )?$/u.test(before) && /^ required\b/u.test(after))) modes.add(optional ? "preferred" : "not_required");
    else if (new RegExp(`(?:(?:^| )no|without|sin|בלי|ללא) ${object}$`, "u").test(before)) modes.add("excluded");
    else if (/\b(?:must have|need(?:s)?|require(?:s)?|necesito|imprescindible|obligatori[oa])\b|חייב|צריכ/u.test(before) ||
             /^ (?:is )?(?:required|mandatory|obligatori[oa])\b|^ חובה/u.test(after)) modes.add("required");
    else if (optional) modes.add("preferred");
  }
  return modes.size === 1 ? [...modes][0] : undefined;
}

export function isVerifiedAmenityField(field?: { source: string; confidence: number }): boolean {
  return !!field && (field.source === "explicit" || field.source === "realtor") && field.confidence >= 0.5;
}

/** Read-time projection of existing representations. Conditional budgets stay separate. */
export function resolveBuyerAmenities(profile: BuyerPreferenceProfile): BuyerAmenityPreference[] {
  type Candidate = BuyerAmenityPreference & { at: number };
  const selections = new Map<BuyerAmenity, Candidate>();
  const priority = { excluded: 3, required: 2, preferred: 1 };
  function consider(amenity: BuyerAmenity, mode: BuyerAmenityMode, field: PreferenceField<unknown>) {
    if (!isVerifiedAmenityField(field) || fairHousingConcern(JSON.stringify(field.value))) return;
    const supported = field.source === "explicit" ? buyerAmenityModeFromEvidence(field.evidence, amenity) : undefined;
    if (supported === "conditional" || supported === "not_required") return;
    const candidate = { amenity, mode: supported ?? mode, source: field.source as Candidate["source"],
      at: Date.parse(field.updatedAt) || 0 };
    const previous = selections.get(amenity);
    const beatsPrevious = !previous || (candidate.source !== previous.source
      ? candidate.source === "realtor"
      : candidate.at > previous.at || (candidate.at === previous.at && priority[candidate.mode] > priority[previous.mode]));
    if (beatsPrevious) selections.set(amenity, candidate);
  }

  const modes: Record<AmenityListField, BuyerAmenityMode> = {
    mustHaves: "required", preferredAmenities: "preferred", dealBreakers: "excluded",
  };
  for (const key of buyerAmenityListFields) {
    const field = profile[key];
    for (const value of field?.value ?? []) {
      const amenity = buyerAmenityFromLabel(value);
      if (amenity && field) consider(amenity, modes[key], field);
    }
  }
  const additional = profile.additionalRequirements;
  if (additional?.source === "explicit") {
    for (const value of additional.value) {
      const amenity = buyerAmenityFromLabel(value);
      const mode = amenity && buyerAmenityModeFromEvidence(additional.evidence, amenity);
      if (amenity && mode && mode !== "conditional" && mode !== "not_required") consider(amenity, mode, additional);
    }
  }
  if (profile.pool?.value) consider("pool", "required", profile.pool);
  if (profile.waterfront?.value) consider("waterfront", "required", profile.waterfront);
  if (profile.parking?.value) consider("parking", "preferred", profile.parking);
  return [...selections.values()].map(({ amenity, mode, source }) => ({ amenity, mode, source }));
}

/** Comparable verified budget ceilings. An amenity condition never creates a preference. */
export function resolveBuyerAmenityBudgets(profile: BuyerPreferenceProfile, amenities = resolveBuyerAmenities(profile)) {
  const field = profile.conditionalBudgets;
  const intent = profile.transactionIntent?.value;
  const { priceMax } = resolveMatchingBudgetBounds(profile);
  if (!field || !isVerifiedAmenityField(field) || priceMax == null || (intent !== "buy" && intent !== "rent")) return [];
  const base = resolveHousingBudgetTerms(profile);
  const budgets = field.value.flatMap(entry => {
    if (fairHousingConcern(entry.condition)) return [];
    const amenity = buyerAmenityFromBudgetCondition(entry.condition);
    const currency = resolveConditionalHousingBudgetCurrency(profile, entry);
    if (!amenity || !currency || amenities.some(item => item.amenity === amenity && item.mode === "excluded")) return [];
    const comparableMaximum = sheetsPriceInBudgetUnits({
      amount: String(entry.maximum), currency, rentalPeriod: entry.period ?? undefined,
    }, intent === "rent", base);
    if (comparableMaximum == null || comparableMaximum <= priceMax) return [];
    return [{ ...entry, amenity, currency, comparableMaximum, source: field.source }];
  });
  return budgets.filter((entry, index) => !budgets.some((other, otherIndex) =>
    other.amenity === entry.amenity && (other.comparableMaximum > entry.comparableMaximum ||
      (other.comparableMaximum === entry.comparableMaximum && otherIndex > index))));
}
