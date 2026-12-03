import { resolveCustomerLanguage } from "@shared/languageDetection";
import { parseLocalizedPath } from "@shared/localeRoutes";
import {
  LANGUAGE_CACHE_KEY,
  LANGUAGE_SOURCE_KEY,
  isTrustedExplicitLanguageSource,
} from "@shared/authenticatedLocale";
import { normalizeUserLanguage, type UserLanguage } from "@shared/userLanguage";

const PREFERENCE = "whachatcrm_ui_language";
const SUGGESTION_DECISION = "whachatcrm_language_suggestion";
export const LANGUAGE_SUGGESTION_DECIDED = "whachatcrm:language-suggestion-decided";
const AUTH_FLOW = "whachatcrm_auth_ui_language";
const YEAR_SECONDS = 365 * 24 * 60 * 60;
const FLOW_SECONDS = 15 * 60;
let memoryPreference: UserLanguage | null = null;
let memoryDecision = false;
let authFlowInTab: { language: UserLanguage; expires: number } | null = null;

export function languageCookieDomain(host: string, protocol: string): string | null {
  if (protocol !== "https:") return null;
  return ["whachatcrm.com", "www.whachatcrm.com", "app.whachatcrm.com"].includes(host)
    ? "whachatcrm.com"
    : null;
}

function read(key: string): string | null {
  try {
    const cookie = document.cookie.split("; ").find((entry) => entry.startsWith(`${key}=`));
    if (cookie) return cookie.slice(key.length + 1);
  } catch { /* Storage is optional. */ }
  try { return localStorage.getItem(key); } catch { return null; }
}

function write(key: string, value: string, maxAge: number, fallback = true): void {
  try {
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    const domain = languageCookieDomain(window.location.hostname, window.location.protocol);
    document.cookie = `${key}=${value}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}${domain ? `; Domain=${domain}` : ""}`;
  } catch { /* Storage is optional. */ }
  if (fallback) {
    try { localStorage.setItem(key, value); } catch { /* Storage is optional. */ }
  }
}

export function readBrowserLanguagePreference(): UserLanguage | null {
  const preferred = normalizeUserLanguage(read(PREFERENCE)) ?? memoryPreference;
  if (preferred) return preferred;
  try {
    return isTrustedExplicitLanguageSource(localStorage.getItem(LANGUAGE_SOURCE_KEY))
      ? normalizeUserLanguage(localStorage.getItem(LANGUAGE_CACHE_KEY))
      : null;
  } catch {
    return null;
  }
}

export function rememberBrowserLanguagePreference(language: UserLanguage): void {
  memoryPreference = language;
  write(PREFERENCE, language, YEAR_SECONDS);
  rememberLanguageSuggestionDecision();
  rememberAuthFlowLanguage(language);
}

export function hasLanguageSuggestionDecision(): boolean {
  return memoryDecision || read(SUGGESTION_DECISION) === "seen";
}

export function rememberLanguageSuggestionDecision(): void {
  memoryDecision = true;
  write(SUGGESTION_DECISION, "seen", YEAR_SECONDS);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(LANGUAGE_SUGGESTION_DECIDED));
}

export function isCustomerAuthFlow(pathname: string): boolean {
  return pathname === "/auth" || pathname === "/check-email" || pathname === "/verify-email";
}

export function rememberAuthFlowLanguage(language: UserLanguage): void {
  authFlowInTab = { language, expires: Date.now() + FLOW_SECONDS * 1000 };
  write(AUTH_FLOW, language, FLOW_SECONDS, false);
}

export function localizedPublicLanguage(pathname: string): UserLanguage | null {
  const parsed = parseLocalizedPath(pathname);
  return parsed.isLocalePrefixed && parsed.isSupported ? parsed.locale : null;
}

function referrerLocale(): UserLanguage | null {
  try {
    const referrer = new URL(document.referrer);
    if (referrer.origin === window.location.origin ||
      languageCookieDomain(referrer.hostname, referrer.protocol)) {
      return localizedPublicLanguage(referrer.pathname);
    }
  } catch { /* Navigation without a referrer. */ }
  return null;
}

let countryRequest: Promise<unknown> | undefined;

function getCountry(): Promise<unknown> {
  countryRequest ??= (async () => {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 650);
    try {
      const response = await fetch("/api/language-country", {
        credentials: "omit", cache: "no-store", signal: abort.signal,
      });
      return response.ok ? (await response.json()).country : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  })();
  return countryRequest;
}

export async function detectCustomerLanguage(): Promise<UserLanguage> {
  const saved = readBrowserLanguagePreference();
  const browser = [...(navigator.languages ?? []), navigator.language];
  if (saved || browser.some((tag) => normalizeUserLanguage(tag))) {
    return resolveCustomerLanguage({ saved, browser });
  }
  return resolveCustomerLanguage({ country: await getCountry() });
}

export async function resolveAuthFlowLanguage(
  pathname: string,
  fromPublic: UserLanguage | null,
  accountLanguage: unknown,
): Promise<UserLanguage> {
  const params = new URLSearchParams(window.location.search);
  const verification = pathname === "/verify-email"
    ? normalizeUserLanguage(params.get("lang"))
    : null;
  const redirect = params.get("redirect");
  const redirectLanguage = pathname === "/auth" && redirect?.startsWith("/") && !redirect.startsWith("//")
    ? localizedPublicLanguage(redirect)
    : null;
  const account = normalizeUserLanguage(accountLanguage);
  const saved = readBrowserLanguagePreference();
  const flow = normalizeUserLanguage(read(AUTH_FLOW)) ??
    (authFlowInTab && authFlowInTab.expires > Date.now() ? authFlowInTab.language : null);
  // Cross-host manual choices win over account defaults and navigation hints.
  return saved ?? account ?? verification ?? fromPublic ?? redirectLanguage
    ?? (pathname === "/auth" ? referrerLocale() : null) ?? flow ?? await detectCustomerLanguage();
}
