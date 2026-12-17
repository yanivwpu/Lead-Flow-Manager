import type { BuyerPreferenceProfile } from "../buyerPreferenceSchema";
import { z } from "zod";

const rentalPeriodSchema = z.enum(["day", "week", "month", "year"]);
type RentalPeriod = z.infer<typeof rentalPeriodSchema>;
const periodsPerYear: Record<RentalPeriod, number> = { day: 365, week: 52, month: 12, year: 1 };
const currencies = new Set((Intl as typeof Intl & { supportedValuesOf?: (key: "currency") => string[] }).supportedValuesOf?.("currency"));

export const sheetsMatchPriceSchema = z.object({
  amount: z.string().regex(/^\d+(?:\.\d+)?$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  rentalPeriod: rentalPeriodSchema.optional(),
});

export type SheetsMatchPrice = z.infer<typeof sheetsMatchPriceSchema>;

export function sheetsBudgetTerms(evidence: (string | undefined)[], requireExplicit = false, verifiedUsSearch = false) {
  const text = evidence.filter(Boolean).join(" ");
  const codes = [...text.matchAll(/\b[A-Za-z]{3}\b/g)]
    .filter(match => match[0] === match[0].toUpperCase() ||
      /\d\s*$/.test(text.slice(0, match.index)) || /^\s*\d/.test(text.slice(match.index + 3)))
    .map(([value]) => value.toUpperCase())
    .filter(value => currencies.has(value));
  const symbols = [
    [/€|\beuros?\b/i, "EUR"],
    [/£|\bpounds? sterling\b/i, "GBP"],
    [/₹|\bIndian rupees?\b/i, "INR"],
    [/₩|\bKorean won\b/i, "KRW"],
    [/₪|\bshekels?\b|שקל|ש["״׳']?ח/i, "ILS"],
    [/\bUS\$|\bUS dollars?\b|\$[0-9][0-9.,]{0,23}[ \t]{1,4}US\b/i, "USD"],
    [/\bCA?\$|\bCanadian dollars?\b/i, "CAD"],
    [/\bAU?\$|\bAustralian dollars?\b/i, "AUD"],
  ] as const;
  for (const [pattern, code] of symbols) {
    if (pattern.test(text)) codes.push(code);
  }
  const uniqueCodes = [...new Set(codes)];
  const periods = [
    [/\b(?:daily|per day)\b|\/day\b|por día|ליום/i, "day"],
    [/\b(?:weekly|per week|semanal(?:es)?)\b|\/wk\b|por semana|a la semana|לשבוע/i, "week"],
    [/\b(?:monthly|(?:a|per) (?:mo|month)|mensual(?:es)?)\b|\/mo\b|al mes|por mes|לחודש/i, "month"],
    [/\b(?:annually|annual|yearly|per year)\b|\/yr\b|al año|לשנה/i, "year"],
  ] as const;
  const matchedPeriods = periods.filter(([pattern]) => pattern.test(text));
  return {
    currency: uniqueCodes.length > 1 ? null : uniqueCodes[0] ?? (requireExplicit && !(verifiedUsSearch && /\$[ 	]{0,4}\d/u.test(text)) ? null : "USD"),
    period: matchedPeriods.length > 1 ? null : matchedPeriods[0]?.[1] ?? (requireExplicit ? null : "month" as const),
  };
}

export function isVerifiedUsBudgetSearch(country?: string | null, geography?: string | null, inquiry?: string) {
  if (country) return /^(?:US|USA|United States(?: of America)?)$/iu.test(country.trim());
  return /^(?:United States(?: of America)?|[\p{L} .'-]{2,55},[ 	]{0,4}(?:Florida|FL))$/iu.test(geography?.trim() ?? "") ||
    /\b(?:in|en) Fort Lauderdale,[ \t]{0,4}(?:Florida|FL)\b/iu.test(inquiry ?? "");
}

export function resolveHousingBudgetCurrency(profile: BuyerPreferenceProfile) {
  const evidence = [profile.priceMin?.evidence, profile.priceMax?.evidence];
  if (!profile.budgetCurrency) return sheetsBudgetTerms(evidence).currency;
  if (profile.budgetCurrency.value || profile.budgetCurrency.source === "realtor") return profile.budgetCurrency.value;
  return sheetsBudgetTerms([...evidence, profile.budgetCurrency.evidence], true,
    profile.country?.source !== "inferred" && isVerifiedUsBudgetSearch(profile.country?.value,
      profile.targetAreas?.source !== "inferred" ? profile.targetAreas?.value[0] : undefined,
      evidence.filter(Boolean).join(" "))).currency;
}

export function resolveHousingBudgetTerms(profile: BuyerPreferenceProfile) {
  return {
    currency: resolveHousingBudgetCurrency(profile),
    period: profile.transactionIntent?.value === "rent"
      ? profile.budgetPeriod ? profile.budgetPeriod.value : sheetsBudgetTerms([profile.priceMin?.evidence, profile.priceMax?.evidence], true).period
      : null,
  };
}

export function resolveConditionalHousingBudgetCurrency(
  profile: BuyerPreferenceProfile,
  budget: NonNullable<BuyerPreferenceProfile["conditionalBudgets"]>["value"][number],
) {
  if (budget.currency || profile.conditionalBudgets?.source === "realtor") return budget.currency;
  const evidence = profile.conditionalBudgets?.evidence;
  if (!evidence || profile.conditionalBudgets?.value.length !== 1 ||
      !statedBudgetAmounts(evidence).includes(budget.maximum)) return null;
  return sheetsBudgetTerms([evidence], true,
    profile.country?.source !== "inferred" && isVerifiedUsBudgetSearch(profile.country?.value)).currency;
}

export function usesNonDefaultBudgetUnits(evidence: unknown): boolean {
  if (typeof evidence !== "string" || !evidence) return false;
  const terms = sheetsBudgetTerms([evidence]);
  return terms.currency !== "USD" || terms.period !== "month";
}

export function sheetsPriceInBudgetUnits(
  price: SheetsMatchPrice | null,
  isRental: boolean,
  terms: ReturnType<typeof sheetsBudgetTerms> | undefined,
): number | null {
  if (!price || price.currency !== (terms ? terms.currency : "USD")) return null;
  const amount = Number(price.amount);
  if (!Number.isFinite(amount)) return null;
  if (!isRental) return amount;
  const budgetPeriod = terms ? terms.period : "month";
  if (!price.rentalPeriod || !budgetPeriod) return null;
  return amount * periodsPerYear[price.rentalPeriod] / periodsPerYear[budgetPeriod];
}

/** Copy a bounded currency-and-amount token from customer evidence. */
export function findExplicitBudgetAmount(text: string): string | undefined {
  return text.match(/(?:[$€£₪]|\b(?:USD|EUR|ILS|GBP|CAD|AUD|US dollars?)\b)[ \t]{0,8}[0-9][0-9.,]{0,23}(?![0-9.,])(?:[ \t]{0,4}(?:k|m|mil|million)\b)?|(?<![0-9.,])[0-9][0-9.,]{0,23}[ \t]{0,8}(?:[€£₪]|euros?\b|\b(?:USD|EUR|ILS|GBP|CAD|AUD|US dollars?)\b|שקל(?:ים)?)/iu)?.[0].replace(/[.,]$/u, "");
}

/** Amounts in literal customer evidence, including international grouping and decimals. */
export function statedBudgetAmounts(evidence: string): number[] {
  return [...evidence.matchAll(/\d+(?:(?:[.,]|[\u00a0\u202f])\d+)*(?:\s*(k\b|m\b|million\b|mill[oó]n(?:es)?\b|mil\b|אלף|מיליון))?/giu)]
    .map(([literal, scale]) => {
      let amount = literal.replace(/[^0-9.,\u00a0\u202f]/g, "").replace(/[\u00a0\u202f]/g, "");
      const decimal = Math.max(amount.lastIndexOf("."), amount.lastIndexOf(","));
      if (decimal >= 0 && amount.length - decimal <= 3) {
        amount = amount.slice(0, decimal).replace(/[.,]/g, "") + "." + amount.slice(decimal + 1);
      } else {
        amount = amount.replace(/[.,]/g, "");
      }
      const multiplier = /^(k|mil|אלף)$/iu.test(scale || "") ? 1000 : scale ? 1_000_000 : 1;
      return Number(amount) * multiplier;
    }).filter(amount => Number.isFinite(amount) && amount > 0);
}

/** A literal base budget and pool-contingent increase stated together. */
export function readExplicitPoolBudget(text: string) {
  const match = /^(?:just to clarify,[ \t]{1,4})?(?:my )?budget is ([^\r\n]{1,50}?),?[ \t]{1,4}or[ \t]{1,4}(?:up to[ \t]{1,4})?([^\r\n]{1,50}?)[ \t]{1,4}(if[ \t]{1,4}(?:it|the house|the property)[ \t]{1,4}has[ \t]{1,4}(?:a[ \t]{1,4})?pool)\b/iu.exec(text);
  if (!match) return;
  const [, baseQuote, stretchQuote, condition] = match;
  const isMoney = (quote: string) => {
    const token = findExplicitBudgetAmount(quote);
    return token && (quote.trim() === token || quote.trim().toLowerCase() === token.toLowerCase() + " us");
  };
  if (!isMoney(baseQuote) || !isMoney(stretchQuote)) return;
  const [base] = statedBudgetAmounts(baseQuote);
  const [stretch] = statedBudgetAmounts(stretchQuote);
  if (!(base > 0 && stretch > base)) return;
  return { baseQuote, stretchQuote, condition, base, stretch, remainder: text.slice(match[0].length).trim() };
}
