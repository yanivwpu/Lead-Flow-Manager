import { appRedirectUrl } from "@/lib/inboxPresence";
import { recordMobileRouteCommit, recordMobileRouteLocation, recordMobileTiming } from "@/lib/mobileDiagnostics";
import { CommerceWelcome } from "@/components/ecommerce/CommerceWelcome";
import { InboxWorkspaceSelector } from "@/components/InboxWorkspaceSelector";
import { ShopifySupportContact } from "@/components/ShopifySupportContact";
import { useState, useEffect, lazy, Suspense, useMemo, useRef } from "react";
import { Switch, Route, Redirect, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Sidebar } from "@/components/Sidebar";
import { useIsMobile } from "@/hooks/use-mobile";
import { MobileNav } from "@/components/MobileNav";
import { useAppNavCategories } from "@/lib/useAppNav";
import { UsageWarningBanner } from "@/components/UsageWarningBanner";
import { TrialSetupCluster } from "@/components/TrialSetupCluster";
import { TrialModalOpenProvider } from "@/lib/trial-modal-context";
import { TrialEndingSoonBanner } from "@/components/TrialEndingSoonBanner";
import { ShopifyGrowthEngineRedirect } from "@/components/ShopifyGrowthEngineRedirect";
import {
  type ActivationStatusPayload,
  activationSetupModalStorageKey,
  readActivationSetupModalLastShownDay,
  writeActivationSetupModalLastShownDay,
  todayLocalYYYYMMDD,
  shouldAutoOpenActivationSetupModal,
} from "@/lib/activationStatus";
import { useAuth } from "@/lib/auth-context";
import { withUserQueryScope } from "@/lib/accountQueryScope";
import { hasEcommerceShopifyInstallReturn, clearEcommerceShopifyInstallReturn } from "@/lib/ecommerceShopifyInstallReturn";
import { SubscriptionProvider, useSubscription } from "@/lib/subscription-context";
import { getUpgradeProvider } from "@/lib/upgradeRouting";
import { consumeUpgradedQueryParam } from "@/lib/upgradeSuccess";
import { useToast } from "@/hooks/use-toast";
import { Loader2 } from "lucide-react";
import { AuthenticatedAppErrorBoundary } from "@/components/AuthenticatedAppErrorBoundary";
import { supportedLanguages, type SupportedLanguage } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ShopifySuccessfulRender, useShopifyActivationObservation } from "@/components/ShopifyActivationObserver";
import { useInboxNewActivityRealtime } from "@/lib/useInboxNewActivityBadge";

const ActivationSetupModal = lazy(() => import("@/components/ActivationSetupModal").then(m => ({ default: m.ActivationSetupModal })));
const TrialModal = lazy(() => import("@/components/TrialModal").then(m => ({ default: m.TrialModal })));

const ContactDetails = lazy(() => import("./ContactDetails").then(m => ({ default: m.ContactDetails })));

const EcommerceGrowthEngineDashboard = lazy(() => import("./EcommerceGrowthEngineDashboard").then(m => ({default:m.EcommerceGrowthEngineDashboard})));

const FollowUps = lazy(() => import("./FollowUps").then(m => ({ default: m.FollowUps })));

const Search = lazy(() => import("./Search").then(m => ({ default: m.Search })));
const Settings = lazy(() => import("./Settings").then(m => ({ default: m.Settings })));
const Workflows = lazy(() => import("./Workflows").then(m => ({ default: m.Workflows })));
const Integrations = lazy(() => import("./Integrations").then(m => ({ default: m.Integrations })));
const Templates = lazy(() => import("./Templates").then(m => ({ default: m.Templates })));
const HelpCenter = lazy(() => import("./HelpCenter").then(m => ({ default: m.HelpCenter })));
const ChatbotBuilder = lazy(() => import("./ChatbotBuilder").then(m => ({ default: m.ChatbotBuilder })));
const UnifiedInbox = lazy(() => import("./UnifiedInbox").then(m => ({ default: m.UnifiedInbox })));
const WebsiteWidget = lazy(() => import("./WebsiteWidget").then(m => ({ default: m.WebsiteWidget })));
const AIBrain = lazy(() => import("./AIBrain").then(m => ({ default: m.AIBrain })));
const RealtorGrowthEngine = lazy(() => import("./RealtorGrowthEngine").then(m => ({ default: m.RealtorGrowthEngine })));
const ProspectAI = lazy(() => import("./ProspectAI").then(m => ({ default: m.ProspectAI })));
const Contacts = lazy(() => import("./Contacts").then(m => ({ default: m.Contacts })));
const SalesCatalog = lazy(() => import("./SalesCatalog").then(m => ({ default: m.SalesCatalog })));
const Campaigns = lazy(() => import("./Campaigns").then(m => ({ default: m.Campaigns })));

function PageLoader() {
  const { t } = useTranslation();
  return (
    <div role="status" aria-label={t("common.loading")} className="flex h-full items-center justify-center">
      <Loader2 aria-hidden="true" className="h-6 w-6 text-gray-500 animate-spin" />
    </div>
  );
}

function AppNavigation({ isMobile }: { isMobile: boolean }) {
  const { categories, mobilePrimaryItems, mobileMoreCategories } = useAppNavCategories();
  return isMobile
    ? <MobileNav primaryItems={mobilePrimaryItems} moreCategories={mobileMoreCategories} />
    : <Sidebar categories={categories} />;
}

function AppContent() {
  const [location, setLocation] = useLocation();
  useEffect(() => { recordMobileTiming("shell-ready"); }, []);
  useEffect(() => { recordMobileRouteLocation(); }, [location]);
  const isMobile = useIsMobile();
  const { user, sessionAligned } = useAuth();
  const { data: subscription, isLoading } = useSubscription();
  const [trialModalOpen, setTrialModalOpen] = useState(false);
  /** Same-tab: after dismiss or CTA, avoid re-open until localStorage day key updates on next render. */
  const [activationIntroDismissedSession, setActivationIntroDismissedSession] = useState(false);
  const { i18n, t } = useTranslation();
  const { toast } = useToast();
  const upgradedToastHandledRef = useRef(false);
  useInboxNewActivityRealtime();

  useEffect(() => {
    // Shopify may return through the app URL (Inbox/Settings), not the OAuth callback.
    // Resume only a recent setup started by this exact user, after server verification.
    const userId = user?.id;
    if (!userId || !sessionAligned ||
        (location !== "/app/settings" && location !== "/app/inbox") ||
        !hasEcommerceShopifyInstallReturn(userId)) return;
    let cancelled = false;
    void fetch("/api/shopify/merchant-engine/status", { credentials: "include", cache: "no-store" })
      .then(async response => response.ok ? response.json() as Promise<{ connected?: boolean; activated?: boolean }> : null)
      .then(status => {
        if (cancelled || !status?.connected || !hasEcommerceShopifyInstallReturn(userId)) return;
        clearEcommerceShopifyInstallReturn(userId);
        if (!status.activated) setLocation("/app/ecommerce-growth-engine?view=setup");
      })
      .catch(() => { /* Keep the bounded hint for a later verified return. */ });
    return () => { cancelled = true; };
  }, [location, sessionAligned, user?.id, setLocation]);

  const activationDayKey = activationSetupModalStorageKey(user?.id);
  const shownActivationModalToday =
    typeof window !== "undefined" &&
    readActivationSetupModalLastShownDay(activationDayKey) === todayLocalYYYYMMDD();

  const markActivationSetupModalShownToday = () => {
    writeActivationSetupModalLastShownDay(activationDayKey, todayLocalYYYYMMDD());
  };

  const { data: activation, isPending: activationPending, isError: activationError, error: activationErr } =
    useQuery<ActivationStatusPayload>({
    queryKey: withUserQueryScope(["/api/activation-status"], user?.id),
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    enabled: !!user?.id && sessionAligned,
  });

  useEffect(() => {
    if (activation?.hasAnyMessagingChannel) {
      setActivationIntroDismissedSession(false);
    }
  }, [activation?.hasAnyMessagingChannel]);

  useEffect(() => {
    if (typeof window === "undefined" || upgradedToastHandledRef.current) return;
    const result = consumeUpgradedQueryParam(
      window.location.pathname,
      window.location.search,
      window.location.hash,
    );
    if (!result.consumed) return;
    upgradedToastHandledRef.current = true;
    window.history.replaceState(null, "", result.nextUrl);
    toast({
      title: t("common.upgradedToast"),
    });
  }, [toast, t]);

  const isInboxRoute = location.startsWith("/app/inbox");
  const { data: inboxConnectionStatus } = useQuery<{ workspaceId: string; hasAnyMessagingChannel: boolean }>({
    queryKey: withUserQueryScope(["/api/inbox/channel-status"], user?.id),
    enabled: isInboxRoute && !!user?.id && sessionAligned,
    staleTime: 15_000,
  });
  const allowAccountSetupInInbox = !isInboxRoute || inboxConnectionStatus?.workspaceId === user?.id;
  const showActivationIntroModal = shouldAutoOpenActivationSetupModal({
    activationPending,
    activation,
    dismissedThisSession: activationIntroDismissedSession,
    shownToday: shownActivationModalToday,
    pathname: location,
  });

  useShopifyActivationObservation(user?.id, !!subscription?.subscription?.isShopify, activation?.hasAnyMessagingChannel);

  const showUsageBanner =
    !isLoading &&
    subscription?.limits &&
    subscription.limits.conversationsLimit > 0 &&
    subscription.limits.conversationsUsed / subscription.limits.conversationsLimit >= 0.8;

  const subMeta = subscription?.subscription;
  const daysRem = subscription?.limits?.trialDaysRemaining ?? 0;

  const trialEndsMs = subMeta?.trialEndsAt ? new Date(subMeta.trialEndsAt).getTime() : 0;
  const hoursLeft = trialEndsMs ? (trialEndsMs - Date.now()) / (1000 * 60 * 60) : 999;
  const showTrialEndingSoon =
    !isLoading &&
    !!subscription?.limits?.isInTrial &&
    !subMeta?.isPaidSubscriber &&
    hoursLeft > 0 &&
    hoursLeft <= 24;

  const upgradeProvider = useMemo(() => getUpgradeProvider(subMeta ?? null), [subMeta]);

  const currentLang = (i18n.language || "en") as SupportedLanguage;
  const isRTL = supportedLanguages[currentLang]?.dir === "rtl";

  return (
    <div
      className="fixed inset-x-0 top-0 flex h-dvh overflow-hidden bg-gray-50 [@media(pointer:coarse)]:h-[var(--app-height,100dvh)]"
      dir={isRTL ? "rtl" : "ltr"}
    >
      <TrialModalOpenProvider openTrialModal={() => setTrialModalOpen(true)}>
        <AppNavigation isMobile={isMobile} />
        <main className="flex-1 flex flex-col min-h-0 min-w-0 bg-white md:mx-3 md:rounded-2xl md:shadow-sm border-gray-200 md:border overflow-hidden relative pb-[calc(3.5rem+env(safe-area-inset-bottom,0px))] md:pb-0">
          {location.startsWith("/app/inbox") && <InboxWorkspaceSelector />}
          {subscription?.subscription?.isShopify && <div className="shrink-0 px-3 pt-3 empty:hidden"><ShopifySupportContact /></div>}
          {showTrialEndingSoon && (
            <TrialEndingSoonBanner
              upgradeProviderLabel={upgradeProvider === "shopify" ? "Shopify" : "Stripe"}
            />
          )}
          {/* Mobile: trial pill — absolute so main scroll area has no extra top row */}
          <div
            className={cn(
              "pointer-events-none absolute z-40 flex max-w-[calc(100%-1rem)] justify-end end-3 md:hidden",
              showTrialEndingSoon ? "top-14 sm:top-[3.25rem]" : "top-2.5 sm:top-3",
            )}
          >
            <TrialSetupCluster />
          </div>
        <Suspense fallback={null}>
        {showActivationIntroModal && allowAccountSetupInInbox && <ActivationSetupModal
          open
          shopifyConnected={!!subscription?.subscription?.isShopify}
          onOpenChange={(open) => {
            if (!open) {
              setActivationIntroDismissedSession(true);
              markActivationSetupModalShownToday();
            }
          }}
          onChannelCta={() => {
            setActivationIntroDismissedSession(true);
            markActivationSetupModalShownToday();
          }}
        />}
        {trialModalOpen && <TrialModal open onOpenChange={setTrialModalOpen} daysRemaining={daysRem} />}
        </Suspense>
        {showUsageBanner && subscription?.limits && (
          <UsageWarningBanner
            conversationsUsed={subscription.limits.conversationsUsed}
            conversationsLimit={subscription.limits.conversationsLimit}
            planName={subscription.limits.planName}
          />
        )}
        <div className={cn(
          "flex-1 min-h-0",
          isInboxRoute ? "flex flex-col overflow-clip" : "overflow-auto [scrollbar-gutter:stable]",
        )}>
          <Suspense fallback={<PageLoader />}>
            <AuthenticatedAppErrorBoundary>
            <ReportRouteCommit location={location} />
            <Switch>
              {/* One route w/ optional param so UnifiedInbox is not remounted when opening a thread (was causing list flash / state reset). */}
              <Route path="/app/inbox/:contactId?" component={UnifiedInbox} />
              <Route path="/app/chats/:id">
                <Redirect to="/app/inbox" />
              </Route>
              <Route path="/app/chats">
                <Redirect to="/app/inbox" />
              </Route>
              <Route path="/app/ecommerce-growth-engine" component={EcommerceGrowthEngineDashboard} />
              <Route path="/app/followups" component={FollowUps} />
              <Route path="/app/contacts/:id" component={ContactDetails} />
              <Route path="/app/contacts" component={Contacts} />
              <Route path="/app/workflows" component={Workflows} />
              <Route path="/app/chatbot" component={ChatbotBuilder} />
              <Route path="/app/prospect-ai" component={ProspectAI} />
              <Route path="/app/templates/realtor-growth-engine/onboarding">
                <ShopifyGrowthEngineRedirect>
                  <RealtorGrowthEngine />
                </ShopifyGrowthEngineRedirect>
              </Route>
              <Route path="/app/templates/realtor-growth-engine/status">
                <ShopifyGrowthEngineRedirect>
                  <RealtorGrowthEngine />
                </ShopifyGrowthEngineRedirect>
              </Route>
              <Route path="/app/templates/realtor-growth-engine">
                <ShopifyGrowthEngineRedirect>
                  <RealtorGrowthEngine />
                </ShopifyGrowthEngineRedirect>
              </Route>
              <Route path="/app/templates/ecommerce-growth-engine"><Redirect to="/app/ecommerce-growth-engine?view=about" /></Route>
              <Route path="/app/templates" component={Templates} />
              <Route path="/app/campaigns/:id?" component={Campaigns} />
              <Route path="/app/website-widget">
                <Redirect to="/app/widget" />
              </Route>
              <Route path="/app/widget" component={WebsiteWidget} />
              <Route path="/app/integrations" component={Integrations} />
              <Route path="/app/ai-brain" component={AIBrain} />
              <Route path="/app/sales-catalog" component={SalesCatalog} />
              <Route path="/app/search" component={Search} />
              <Route path="/app/settings" component={Settings} />
              <Route path="/app/help" component={HelpCenter} />
            </Switch>
            <CommerceWelcome/>
            <ShopifySuccessfulRender isShopify={!!subscription?.subscription?.isShopify} />
            </AuthenticatedAppErrorBoundary>
          </Suspense>
        </div>
      </main>
      </TrialModalOpenProvider>
    </div>
  );
}

function ReportRouteCommit({ location }: { location: string }) {
  useEffect(() => { recordMobileRouteCommit(); }, [location]);
  return null;
}

export function AppLayout() {
  const redirect = typeof window === "undefined" ? null : appRedirectUrl(window.location);
  useEffect(() => {
    if (redirect) window.location.replace(redirect);
  }, [redirect]);
  if (redirect) return null;

  return (
    <SubscriptionProvider>
      <AppContent />
    </SubscriptionProvider>
  );
}
