import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { clearShopifyPostInstallPricingPath, clearShopifyPlanPickerOpened } from "@/lib/shopifyBootstrap";
import { ShopifySupportContact } from "@/components/ShopifySupportContact";
import { ShopifyStartView } from "@/components/ShopifyStartView";
import { trackShopifyActivation } from "@/lib/shopifyActivationTelemetry";
import type { ShopifyOnboardingSnapshot } from "@shared/shopifyOnboarding";
import { normalizeShopifyShopDomain } from "@shared/shopifyBilling";

export function ShopifyStart() {
  const { i18n, t } = useTranslation();
  const { user, isLoading, sessionAligned, refreshSession } = useAuth();
  const cache = useQueryClient();
  const installationFailed = new URLSearchParams(window.location.search).get("installation_error") === "1";
  const reconnectShop = normalizeShopifyShopDomain(new URLSearchParams(window.location.search).get("shop"));
  const reconnectHref = reconnectShop ? `/api/shopify/install?shop=${encodeURIComponent(reconnectShop)}` : undefined;
  const [busy, setBusy] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);
  const [sessionTimedOut, setSessionTimedOut] = useState(false);
  const key = ["shopify-onboarding", user?.id];
  const waitingForSession = isLoading || (!!user && !sessionAligned);
  useEffect(() => {
    clearShopifyPostInstallPricingPath();
    clearShopifyPlanPickerOpened();
    const timeout = window.setTimeout(() => setSessionTimedOut(true), 12000);
    return () => window.clearTimeout(timeout);
  }, []);
  const query = useQuery<ShopifyOnboardingSnapshot>({
    queryKey: key, enabled: !!user && sessionAligned && !installationFailed,
    retry: false, staleTime: 0,
    queryFn: async () => {
      const response = await fetch("/api/shopify/onboarding", {
        credentials: "include", cache: "no-store", signal: AbortSignal.timeout(10000),
      });
      const data = await response.json();
      if (response.status === 401) return { state: "reconnect_required" };
      if (!response.ok && !data.state) throw new Error("status_unavailable");
      return data;
    },
  });
  useEffect(() => {
    if (!user || !sessionAligned || waitingForSession || installationFailed) return;
    void trackShopifyActivation(user.id, "first_app_page_reached", "start");
    if (query.isFetched) void trackShopifyActivation(user.id, "first_successful_render", "start");
  }, [user?.id, sessionAligned, waitingForSession, query.isFetched, installationFailed]);

  const refresh = async () => {
    setBusy(true);
    setRetryFailed(false);
    try {
      if ((!user || installationFailed || query.data?.state === "reconnect_required") && reconnectHref) {
        window.location.assign(reconnectHref);
        return;
      }
      await refreshSession();
      await query.refetch();
    } catch { setRetryFailed(true); }
    finally { setBusy(false); }
  };
  const retry = async () => {
    setBusy(true);
    setRetryFailed(false);
    try {
      const response = await fetch("/api/shopify/onboarding/retry", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: "{}", signal: AbortSignal.timeout(10000),
      });
      const snapshot = await response.json() as ShopifyOnboardingSnapshot;
      if (response.status === 401) cache.setQueryData(key, { state: "reconnect_required" });
      else if (snapshot.state) cache.setQueryData(key, snapshot);
      else throw new Error("recovery_unavailable");
      await cache.invalidateQueries({ predicate: q => q.queryKey.includes("/api/subscription") });
      await refreshSession();
    } catch { setRetryFailed(true); }
    finally { setBusy(false); }
  };

  const loading = !installationFailed && ((waitingForSession && !sessionTimedOut) ||
    (!!user && sessionAligned && query.isPending));
  const snapshot: ShopifyOnboardingSnapshot | null =
    !loading && (installationFailed || !user || (waitingForSession && sessionTimedOut))
      ? { state: "reconnect_required" } : query.data ?? null;
  return <>
    <ShopifyStartView locale={i18n.language} snapshot={snapshot} loading={loading} busy={busy}
    failed={query.isError || retryFailed} installationError={installationFailed ? t("shopifyConnection.installationFailed") : undefined} reconnectHref={reconnectHref}
    onRetry={() => void retry()} onRefresh={() => void refresh()} />
    {!loading && !installationFailed && (snapshot?.state === "trial_active" || snapshot?.state === "app_ready") &&
      <div className="mx-auto max-w-2xl px-4 pb-8"><ShopifySupportContact /></div>}
  </>;
}
