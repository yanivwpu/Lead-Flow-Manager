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

export function sheetsBudgetTerms(evidence: (string | undefined)[]) {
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
    [/₪|\bshekels?\b|שקל|ש״ח/i, "ILS"],
    [/\bUS\$|\bUS dollars?\b/i, "USD"],
    [/\bCA?\$|\bCanadian dollars?\b/i, "CAD"],
    [/\bAU?\$|\bAustralian dollars?\b/i, "AUD"],
  ] as const;
  for (const [pattern, code] of symbols) {
    if (pattern.test(text)) codes.push(code);
  }
  const uniqueCodes = [...new Set(codes)];
  const periods = [
    [/\b(?:daily|per day)\b|\/day\b|por día|ליום/i, "day"],
    [/\b(?:weekly|per week)\b|\/wk\b|por semana|לשבוע/i, "week"],
    [/\b(?:monthly|per month)\b|\/mo\b|al mes|לחודש/i, "month"],
    [/\b(?:annually|annual|yearly|per year)\b|\/yr\b|al año|לשנה/i, "year"],
  ] as const;
  const matchedPeriods = periods.filter(([pattern]) => pattern.test(text));
  return {
    currency: uniqueCodes.length > 1 ? null : uniqueCodes[0] ?? "USD",
    period: matchedPeriods.length > 1 ? null : matchedPeriods[0]?.[1] ?? "month" as const,
  };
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
