import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { X } from "lucide-react";
import { hasLocalizedVersion, marketingDirForLocale } from "@shared/localeRoutes";
import { useAuth } from "@/lib/auth-context";
import {
  detectCustomerLanguage,
  LANGUAGE_SUGGESTION_DECIDED,
  hasLanguageSuggestionDecision,
  isCustomerAuthFlow,
  languageCookieDomain,
  localizedPublicLanguage,
  readBrowserLanguagePreference,
  rememberAuthFlowLanguage,
  rememberBrowserLanguagePreference,
  rememberLanguageSuggestionDecision,
} from "@/lib/customerLanguage";
import { marketingLanguageTargetPath } from "@/lib/marketingLocaleRouting";
import i18n, { loadLocale } from "@/lib/i18n";

export function MarketingLanguageSuggestion() {
  const [pathname, navigate] = useLocation();
  const { user, isLoading } = useAuth();
  const [suggestion, setSuggestion] = useState<{ language: "es" | "he"; pathname: string } | null>(null);
  const eligible = !user && !isLoading && hasLocalizedVersion(pathname) && !localizedPublicLanguage(pathname);

  useEffect(() => {
    const clear = () => setSuggestion(null);
    window.addEventListener(LANGUAGE_SUGGESTION_DECIDED, clear);
    return () => window.removeEventListener(LANGUAGE_SUGGESTION_DECIDED, clear);
  }, []);

  useEffect(() => {
    // Same-origin SPA transitions are also handled by the auth language boundary.
    // The cookie bridges links or full navigations to the other WhachatCRM host.
    const language = localizedPublicLanguage(pathname);
    if (!language) return;
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement)) return;
      const target = new URL(link.href, window.location.href);
      if (isCustomerAuthFlow(target.pathname) && (target.origin === window.location.origin ||
        languageCookieDomain(target.hostname, target.protocol))) {
        rememberAuthFlowLanguage(language);
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [pathname]);

  useEffect(() => {
    if (!eligible || hasLanguageSuggestionDecision() || readBrowserLanguagePreference()) return;
    let active = true;
    void (async () => {
      const language = await detectCustomerLanguage();
      if (!active || language === "en") return;
      try {
        await loadLocale(language);
      } catch {
        return;
      }
      if (active && !hasLanguageSuggestionDecision()) setSuggestion({ language, pathname });
    })();
    return () => { active = false; };
  }, [eligible, pathname]);

  if (!eligible || suggestion?.pathname !== pathname || hasLanguageSuggestionDecision()) return null;

  const { language } = suggestion;
  const t = i18n.getFixedT(language);

  return (
    <aside
      aria-label={t("language.suggestionTitle")}
      lang={language}
      dir={marketingDirForLocale(language)}
      className="fixed top-[4.5rem] end-4 start-4 z-30 rounded-xl border border-gray-200 bg-white p-4 text-gray-900 shadow-lg sm:start-auto sm:w-80"
      data-testid="marketing-language-suggestion"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-semibold">{t("language.suggestionTitle")}</p>
        <button type="button" onClick={rememberLanguageSuggestionDecision} aria-label={t("language.suggestionDismiss")} className="rounded p-1 text-gray-600 hover:bg-gray-100">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        <button
          type="button"
          className="rounded-full bg-brand-green px-3 py-2 font-medium text-white hover:bg-emerald-800"
          onClick={() => {
            rememberBrowserLanguagePreference(language);
            const target = marketingLanguageTargetPath(pathname, language);
            navigate(target + window.location.search + window.location.hash);
          }}
        >
          {t("language.suggestionAccept")}
        </button>
        <button
          type="button"
          className="rounded-full px-3 py-2 text-gray-700 hover:bg-gray-100"
          onClick={() => rememberBrowserLanguagePreference("en")}
        >
          {t("language.suggestionRetain")}
        </button>
      </div>
    </aside>
  );
}
