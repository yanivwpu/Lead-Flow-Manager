import { normalizeUserLanguage } from "@shared/userLanguage";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Helmet } from "react-helmet";
import { useTranslation } from "react-i18next";
import { useAuth } from "./auth-context";
import { withUserQueryScope } from "./accountQueryScope";
import { useEcommerceMerchantActivationStatus } from "./ecommerceMerchantActivation";

export function useEcommercePilot() {
  const { user, sessionAligned } = useAuth();
  const query = useQuery<{ available: boolean }>({
    queryKey: withUserQueryScope(["/api/shopify/ecommerce/capabilities"], user?.id),
    enabled: !!user?.id && sessionAligned,
    retry: false,
    // Denied private-pilot access is expected for ordinary merchants. Avoid
    // repeated 404 probes while navigating, without changing the server grant.
    staleTime: 60_000,
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const response = await fetch("/api/shopify/ecommerce/capabilities", { credentials: "include" });
      if (response.status === 401 || response.status === 404) return { available: false };
      if (!response.ok) throw new Error("Pilot access unavailable");
      return response.json();
    },
  });
  return { available: !!user?.id && sessionAligned && !query.isError && query.data?.available === true,
    checking: !sessionAligned || (!!user?.id && query.isPending) };
}

export function EcommercePilotBoundary({ children }: { children: ReactNode }) {
  const { available, checking } = useEcommercePilot();
  const { t, i18n } = useTranslation();
  const locale = normalizeUserLanguage(i18n.resolvedLanguage || i18n.language) ?? "en";
  return <><Helmet><meta name="robots" content="noindex,nofollow" /></Helmet>
    {available ? children : <p className="p-6 text-sm text-slate-600" role="status" dir={locale === "he" ? "rtl" : "ltr"}>{checking ? t("commerceEngine.accessChecking") : t("commerceEngine.accessUnavailable")}</p>}</>;
}

/** Activated merchants see the same workspace as pilots, without receiving pilot-only API access. */
export function EcommerceWorkspaceBoundary({ children }: { children: ReactNode }) {
  const pilot = useEcommercePilot();
  const activation = useEcommerceMerchantActivationStatus();
  const { user, sessionAligned } = useAuth();
  const { t, i18n } = useTranslation();
  const locale = normalizeUserLanguage(i18n.resolvedLanguage || i18n.language) ?? "en";
  const allowed = !!user?.id && sessionAligned &&
    (pilot.available || (activation.data?.activated === true && activation.data?.eligible === true));
  const loading = sessionAligned && !!user?.id && (pilot.checking || activation.isPending);
  return <><Helmet><meta name="robots" content="noindex,nofollow" /></Helmet>
    {allowed ? children : <p className="p-6 text-sm text-slate-600" role="status" dir={locale === "he" ? "rtl" : "ltr"}>{loading ? t("commerceEngine.accessChecking") : t("commerceEngine.activateFromTemplates")}</p>}
  </>;
}
