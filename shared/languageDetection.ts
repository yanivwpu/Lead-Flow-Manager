import { normalizeUserLanguage, type UserLanguage } from "./userLanguage";

// Spanish-speaking countries in Latin America, plus Spain and Puerto Rico.
const SPANISH_COUNTRIES = new Set([
  "AR", "BO", "CL", "CO", "CR", "CU", "DO", "EC", "ES", "GT",
  "HN", "MX", "NI", "PA", "PE", "PR", "PY", "SV", "UY", "VE",
]);

export function languageForCountry(country: unknown): UserLanguage | null {
  if (typeof country !== "string") return null;
  const code = country.trim().toUpperCase();
  if (code === "IL") return "he";
  return SPANISH_COUNTRIES.has(code) ? "es" : null;
}

export function resolveCustomerLanguage({
  explicit, saved, browser = [], country,
}: {
  explicit?: unknown;
  saved?: unknown;
  browser?: readonly string[];
  country?: unknown;
}): UserLanguage {
  const preferred = normalizeUserLanguage(explicit) ?? normalizeUserLanguage(saved);
  if (preferred) return preferred;
  for (const tag of browser) {
    const language = normalizeUserLanguage(tag);
    if (language) return language;
  }
  return languageForCountry(country) ?? "en";
}

export function verificationLanguageQuery(value: unknown): string {
  const language = normalizeUserLanguage(value);
  return language ? `&lang=${language}` : "";
}
