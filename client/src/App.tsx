import { MarketingLanguageSuggestion } from "@/components/MarketingLanguageSuggestion";
import { useAuthFlowLanguage } from "@/lib/useAuthFlowLanguage";
import { DirectionProvider } from "@radix-ui/react-direction";
import { rememberCommerceWelcome } from "@/lib/commerceWelcome";
import { Switch, Route, Redirect, useLocation, useRoute } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { AuthProvider, useAuth } from "@/lib/auth-context";
import { Loader2 } from "lucide-react";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useState, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import { ShopifyBootstrapScreen } from "@/components/ShopifyBootstrapScreen";
import { ShopifyBootstrapRoutes } from "@/components/ShopifyBootstrapRoutes";
import {
  applyShopifyBootstrapDocumentFlags,
  clearShopifyPlanPickerOpened,
  clearShopifyPostInstallPricingPath,
  SHOPIFY_PLAN_PICKER_OPENED_KEY,
  isShopifyBillingSuccessReturn,
  isShopifyPlanApprovalReturn,
  isShopifyBootstrapDestinationReached,
  readShopifyBootstrapFromWindow,
  resolveShopifyBootstrapDestination,
  shopifyPostApprovalInboxPath,
  shopifyMerchantNeedsPlanSelection,
  shouldSuppressAppRoutes,
} from "@/lib/shopifyBootstrap";
import { useSyncLanguageFromMarketingUrl } from "@/lib/marketingLocaleRouting";
import { parseLocalizedPath } from "@shared/localeRoutes";
import { syncDocumentLanguage } from "@/lib/documentLanguage";
import { hideStaticMarketingShell, isMarketingHomepagePath } from "@/lib/marketingShell";
import { WidgetFrameErrorBoundary } from "@/components/webchat/WidgetFrameErrorBoundary";

const TeamInvitationPage = lazy(() => import("@/pages/TeamInvitation").then(m => ({ default: m.TeamInvitationPage })));
const AuthPage = lazy(() => import("@/pages/Auth").then(m => ({ default: m.AuthPage })));
const CheckEmailPage = lazy(() =>
  import("@/pages/CheckEmail").then((m) => ({ default: m.CheckEmailPage })),
);
const VerifyEmailPage = lazy(() =>
  import("@/pages/VerifyEmail").then((m) => ({ default: m.VerifyEmailPage })),
);

const AppLayout = lazy(() => import("@/pages/AppLayout").then(m => ({ default: m.AppLayout })));
const ResetPassword = lazy(() => import("@/pages/ResetPassword").then(m => ({ default: m.ResetPassword })));
const PrivacyPolicy = lazy(() => import("@/pages/PrivacyPolicy").then(m => ({ default: m.PrivacyPolicy })));
const TermsOfUse = lazy(() => import("@/pages/TermsOfUse").then(m => ({ default: m.TermsOfUse })));
const DataDeletion = lazy(() => import("@/pages/DataDeletion").then(m => ({ default: m.DataDeletion })));
const Unsubscribe = lazy(() => import("@/pages/Unsubscribe").then(m => ({ default: m.Unsubscribe })));
const Pricing = lazy(() => import("@/pages/Pricing").then(m => ({ default: m.Pricing })));
const WatiAlternative = lazy(() => import("@/pages/WatiAlternative").then(m => ({ default: m.WatiAlternative })));
const ZokoAlternative = lazy(() => import("@/pages/ZokoAlternative").then(m => ({ default: m.ZokoAlternative })));
const ManychatAlternative = lazy(() => import("@/pages/ManychatAlternative").then(m => ({ default: m.ManychatAlternative })));
const PabblyAlternative = lazy(() => import("@/pages/PabblyAlternative").then(m => ({ default: m.PabblyAlternative })));
const InteraktAlternative = lazy(() => import("@/pages/InteraktAlternative").then(m => ({ default: m.InteraktAlternative })));
const RespondIoAlternative = lazy(() => import("@/pages/RespondIoAlternative").then(m => ({ default: m.RespondIoAlternative })));
const Waba360Alternative = lazy(() => import("@/pages/Waba360Alternative").then(m => ({ default: m.Waba360Alternative })));
const WhatsappCrm = lazy(() => import("@/pages/WhatsappCrm").then(m => ({ default: m.WhatsappCrm })));
const Comparison = lazy(() => import("@/pages/Comparison").then(m => ({ default: m.Comparison })));
const CrmForWhatsappBusiness = lazy(() => import("@/pages/CrmForWhatsappBusiness").then(m => ({ default: m.CrmForWhatsappBusiness })));
const Contact = lazy(() => import("@/pages/Contact").then(m => ({ default: m.Contact })));
const Blog = lazy(() => import("@/pages/Blog").then(m => ({ default: m.Blog })));
const BlogPost = lazy(() => import("@/pages/BlogPost").then(m => ({ default: m.BlogPost })));
const Admin = lazy(() => import("@/pages/Admin").then(m => ({ default: m.Admin })));
const QrLanding = lazy(() => import("@/pages/QrLanding").then(m => ({ default: m.QrLanding })));
const SalesPortal = lazy(() => import("@/pages/SalesPortal").then(m => ({ default: m.SalesPortal })));
const PartnerPortal = lazy(() => import("@/pages/PartnerPortal").then(m => ({ default: m.PartnerPortal })));
const PartnerForgotPassword = lazy(() =>
  import("@/pages/PortalForgotPassword").then((m) => ({ default: m.PartnerForgotPassword })),
);
const SalesForgotPassword = lazy(() =>
  import("@/pages/PortalForgotPassword").then((m) => ({ default: m.SalesForgotPassword })),
);
const PartnerResetPassword = lazy(() =>
  import("@/pages/PortalResetPassword").then((m) => ({ default: m.PartnerResetPassword })),
);
const SalesResetPassword = lazy(() =>
  import("@/pages/PortalResetPassword").then((m) => ({ default: m.SalesResetPassword })),
);
const PartnerProgram = lazy(() => import("@/pages/PartnerProgram").then(m => ({ default: m.PartnerProgram })));
const GoHighLevelAgencies = lazy(() =>
  import("@/pages/GoHighLevelAgencies").then((m) => ({ default: m.GoHighLevelAgencies })),
);
const RealtorGrowthEngine = lazy(() => import("@/pages/RealtorGrowthEngine").then(m => ({ default: m.RealtorGrowthEngine })));
const PostCheckout = lazy(() => import("@/pages/PostCheckout").then(m => ({ default: m.PostCheckout })));
const RealtorLanding = lazy(() => import("@/pages/RealtorLanding").then(m => ({ default: m.RealtorLanding })));
const ProspectAiLanding = lazy(() =>
  import("@/pages/ProspectAiLanding").then((m) => ({ default: m.ProspectAiLanding })),
);
const EcommerceGrowthEnginePreview = lazy(() => import("@/pages/EcommerceGrowthEnginePreview").then(m => ({default:m.EcommerceGrowthEnginePreview})));
const ShopifyGrowthEngineLanding = lazy(() => import("@/pages/ShopifyGrowthEngineLanding").then(m => ({default:m.ShopifyGrowthEngineLanding})));
const WidgetFrame = lazy(() => import("@/pages/WidgetFrame").then(m => ({ default: m.WidgetFrame })));
const WidgetChat = lazy(() => import("@/pages/WidgetChat").then(m => ({ default: m.WidgetChat })));
const HelpCenter = lazy(() => import("@/pages/HelpCenter").then(m => ({ default: m.HelpCenter })));
const UserGuide = lazy(() => import("@/pages/UserGuide").then(m => ({ default: m.UserGuide })));
const CrmWithMlsIntegrationPage = lazy(() =>
  import("@/pages/seo/LandingPages").then((m) => ({ default: m.CrmWithMlsIntegrationPage }))
);
const RealEstateCrmPage = lazy(() =>
  import("@/pages/solutions/SolutionPages").then((m) => ({ default: m.RealEstateSolutionPage }))
);
const EcommerceSolutionPage = lazy(() =>
  import("@/pages/solutions/SolutionPages").then((m) => ({ default: m.EcommerceSolutionPage }))
);
const LocalServiceSolutionPage = lazy(() =>
  import("@/pages/solutions/SolutionPages").then((m) => ({ default: m.LocalServiceSolutionPage }))
);
const MarketingAgenciesSolutionPage = lazy(() =>
  import("@/pages/solutions/SolutionPages").then((m) => ({ default: m.MarketingAgenciesSolutionPage }))
);
const MedSpasSolutionPage = lazy(() =>
  import("@/pages/solutions/SolutionPages").then((m) => ({ default: m.MedSpasSolutionPage }))
);
const UnifiedInboxPage = lazy(() =>
  import("@/pages/products/ProductPages").then((m) => ({ default: m.UnifiedInboxProductPage }))
);
const AiBrainProductPage = lazy(() =>
  import("@/pages/products/ProductPages").then((m) => ({ default: m.AiBrainProductPage }))
);
const AiCopilotProductPage = lazy(() =>
  import("@/pages/products/ProductPages").then((m) => ({ default: m.AiCopilotProductPage }))
);
const AutomationsProductPage = lazy(() =>
  import("@/pages/products/ProductPages").then((m) => ({ default: m.AutomationsProductPage }))
);
const ChatbotBuilderProductPage = lazy(() =>
  import("@/pages/products/ProductPages").then((m) => ({ default: m.ChatbotBuilderProductPage }))
);
const CampaignsProductPage = lazy(() =>
  import("@/pages/products/ProductPages").then((m) => ({ default: m.CampaignsProductPage }))
);
const IntegrationsProductPage = lazy(() =>
  import("@/pages/products/ProductPages").then((m) => ({ default: m.IntegrationsProductPage }))
);
const SharedTeamInboxPage = lazy(() =>
  import("@/pages/products/ProductPages").then((m) => ({ default: m.TeamCollaborationProductPage }))
);
const ShopifyCrmPage = lazy(() =>
  import("@/pages/seo/LandingPages").then((m) => ({ default: m.ShopifyCrmPage }))
);
const WhatsappBusinessApiPage = lazy(() =>
  import("@/pages/seo/LandingPages").then((m) => ({ default: m.WhatsappBusinessApiPage }))
);
const AiLeadScoringPage = lazy(() =>
  import("@/pages/seo/LandingPages").then((m) => ({ default: m.AiLeadScoringPage }))
);
const AutomationTemplatesPage = lazy(() =>
  import("@/pages/seo/LandingPages").then((m) => ({ default: m.AutomationTemplatesPage }))
);
const NotFound = lazy(() => import("@/pages/not-found"));
import { ReferralCapture } from "@/components/ReferralCapture";
import { CookieConsentRoot } from "@/components/CookieConsentRoot";
import { GoogleAnalyticsRouteTracker } from "@/components/GoogleAnalyticsRouteTracker";
import { MarketingWebsiteChatWidget } from "@/components/MarketingWebsiteChatWidget";
const Welcome = lazy(() => import("@/pages/Welcome").then((module) => ({ default: module.Welcome })));
import { AuthenticatedAppErrorBoundary } from "@/components/AuthenticatedAppErrorBoundary";
const ShopifyStart = lazy(() => import("@/pages/ShopifyStart").then(m => ({ default: m.ShopifyStart })));

// Wrapper for protected routes
function ProtectedRoute({ component: Component, ...rest }: any) {
  const { user, isLoading, sessionAligned } = useAuth();
  const bootstrap = readShopifyBootstrapFromWindow();

  if (shouldSuppressAppRoutes(bootstrap)) {
    console.log("[ShopifyBootstrap] suppressing_app_routes");
    return <ShopifyBootstrapScreen />;
  }

  if (isLoading || (user && !sessionAligned)) {
    return <PageLoader />;
  }

  if (!user) {
    const returnTo = `${window.location.pathname}${window.location.search}`;
    return <Redirect to={`/auth?redirect=${encodeURIComponent(returnTo)}`} />;
  }

  // Only block when the server explicitly reports an unverified account (null).
  // Missing field = legacy payload / pre-migration → allow.
  if (user.emailVerifiedAt === null) {
    return <Redirect to={`/check-email`} />;
  }

  return <Component {...rest} />;
}

function localeRoutes(path: string, Component: ComponentType) {
  return [
    <Route key={path} path={path} component={Component} />,
    <Route key={`es${path}`} path={`/es${path}`} component={Component} />,
    <Route key={`he${path}`} path={`/he${path}`} component={Component} />,
  ];
}

function MarketingRoutes() {
  const [location] = useLocation();
  useSyncLanguageFromMarketingUrl();
  const authLanguageReady = useAuthFlowLanguage(location);
  if (!authLanguageReady) return <PageLoader />;

  if (!isMarketingHomepagePath(location)) {
    hideStaticMarketingShell();
  }

  if (location === "/es" || location === "/he") {
    return <Redirect to={`${location}/`} />;
  }

  if (location === "/" || location === "/es/" || location === "/he/") {
    return <Suspense fallback={null}><Welcome /></Suspense>;
  }

  // Unsupported locale-prefixed marketing paths → NotFound (server also 404s).
  const parsed = parseLocalizedPath(location);
  if (parsed.isLocalePrefixed && !parsed.isSupported) {
    return <NotFound />;
  }

  return (
    <Switch>
      <Route path="/auth" component={AuthPage} />
      <Route path="/check-email" component={CheckEmailPage} />
      <Route path="/verify-email" component={VerifyEmailPage} />
      <Route path="/team-invitation" component={TeamInvitationPage} />
      <Route path="/reset-password" component={ResetPassword} />
      <Route path="/privacy">
        <Redirect to="/privacy-policy" />
      </Route>
      <Route path="/terms">
        <Redirect to="/terms-of-use" />
      </Route>
      <Route path="/intent-ai-alternative">
        <Redirect to="/best-whatsapp-crm-2026" />
      </Route>
      <Route path="/privacy-policy" component={PrivacyPolicy} />
      <Route path="/terms-of-use" component={TermsOfUse} />
      <Route path="/data-deletion" component={DataDeletion} />
      <Route path="/unsubscribe" component={Unsubscribe} />
      {localeRoutes("/pricing", Pricing)}
      {localeRoutes("/wati-alternative", WatiAlternative)}
      {localeRoutes("/zoko-alternative", ZokoAlternative)}
      {localeRoutes("/manychat-alternative", ManychatAlternative)}
      {localeRoutes("/pabbly-alternative", PabblyAlternative)}
      {localeRoutes("/interakt-alternative", InteraktAlternative)}
      {localeRoutes("/respond-io-alternative", RespondIoAlternative)}
      {localeRoutes("/waba360-alternative", Waba360Alternative)}
      <Route path="/whatsapp-crm" component={WhatsappCrm} />
      <Route path="/crm-with-mls-integration" component={CrmWithMlsIntegrationPage} />
      {localeRoutes("/real-estate-crm", RealEstateCrmPage)}
      {localeRoutes("/solutions/ecommerce", EcommerceSolutionPage)}
      {localeRoutes("/solutions/local-service-businesses", LocalServiceSolutionPage)}
      {localeRoutes("/solutions/marketing-agencies", MarketingAgenciesSolutionPage)}
      {localeRoutes("/solutions/med-spas", MedSpasSolutionPage)}
      {localeRoutes("/unified-inbox", UnifiedInboxPage)}
      {localeRoutes("/ai-brain", AiBrainProductPage)}
      {localeRoutes("/ai-copilot", AiCopilotProductPage)}
      {localeRoutes("/automations", AutomationsProductPage)}
      {localeRoutes("/chatbot-builder", ChatbotBuilderProductPage)}
      {localeRoutes("/campaigns", CampaignsProductPage)}
      {localeRoutes("/integrations", IntegrationsProductPage)}
      <Route path="/shopify-crm" component={ShopifyCrmPage} />
      <Route path="/whatsapp-business-api" component={WhatsappBusinessApiPage} />
      <Route path="/ai-lead-scoring" component={AiLeadScoringPage} />
      {localeRoutes("/shared-team-inbox", SharedTeamInboxPage)}
      <Route path="/automation-templates" component={AutomationTemplatesPage} />
      {localeRoutes("/best-whatsapp-crm-2026", Comparison)}
      <Route path="/crm-for-whatsapp-business" component={CrmForWhatsappBusiness} />
      <Route path="/contact" component={Contact} />
      <Route path="/blog/:slug" component={BlogPost} />
      <Route path="/blog" component={Blog} />
      <Route path="/demo-scan" component={QrLanding} />
      <Route path="/sales-admin" component={Admin} />
      <Route path="/sales-portal/forgot-password" component={SalesForgotPassword} />
      <Route path="/sales-portal/reset-password" component={SalesResetPassword} />
      <Route path="/sales-portal" component={SalesPortal} />
      {localeRoutes("/partner-program", PartnerProgram)}
      {localeRoutes("/go-high-level-agencies", GoHighLevelAgencies)}
      <Route path="/partner-portal/forgot-password" component={PartnerForgotPassword} />
      <Route path="/partner-portal/reset-password" component={PartnerResetPassword} />
      <Route path="/partner-portal" component={PartnerPortal} />
      {localeRoutes("/realtor-growth-engine", RealtorLanding)}
      {localeRoutes("/shopify-growth-engine", ShopifyGrowthEngineLanding)}
      {localeRoutes("/prospect-ai", ProspectAiLanding)}
      <Route path="/ecommerce-growth-engine" component={EcommerceGrowthEnginePreview} />
      <Route path="/chat/:widgetId">
        <WidgetFrameErrorBoundary>
          <WidgetChat />
        </WidgetFrameErrorBoundary>
      </Route>
      <Route path="/help" component={HelpCenter} />
      <Route path="/user-guide" component={UserGuide} />
      <Route path="/WhachatCRM-User-Guide.html">
        <Redirect to="/user-guide" />
      </Route>

      <Route path="/post-checkout">
        <ProtectedRoute component={PostCheckout} />
      </Route>
      
      {/* Protected Routes */}
      <Route path="/app/*?">
        <ProtectedRoute component={AppLayout} />
      </Route>
      
      <Route component={NotFound} />
    </Switch>
  );
}

function Router() {
  const [location, setLocation] = useLocation();
  const { user, isLoading: authLoading } = useAuth();
  const [urlTick, setUrlTick] = useState(0);
  const [shopifyPlanGate, setShopifyPlanGate] = useState<boolean | null>(null);

  const bootstrap = useMemo(() => readShopifyBootstrapFromWindow(), [location, urlTick]);

  const shopifyInstallPricingFlow =
    bootstrap.postInstallFlow || bootstrap.shopifyInstalled || bootstrap.persistedPostInstall;

  useLayoutEffect(() => {
    setUrlTick((n) => n + 1);
  }, [location]);

  useLayoutEffect(() => {
    if (typeof document === "undefined") return;
    if (bootstrap.active) {
      applyShopifyBootstrapDocumentFlags(true);
      return;
    }
    applyShopifyBootstrapDocumentFlags(false);
    if (!isMarketingHomepagePath(location)) {
      hideStaticMarketingShell();
    }
  }, [bootstrap.active, location]);

  useLayoutEffect(() => {
    if (!bootstrap.active || !bootstrap.needsInstallRedirect || !bootstrap.shop) return;
    window.location.replace(
      `/api/shopify/install?shop=${encodeURIComponent(bootstrap.shop)}`,
    );
  }, [bootstrap.active, bootstrap.needsInstallRedirect, bootstrap.shop]);

  useEffect(() => {
    if (!bootstrap.active || !user) {
      setShopifyPlanGate(null);
      return;
    }

    // GA4: shopify_connected (+ sign_up once for new Shopify-created accounts)
    if (bootstrap.shopifyInstalled) {
      try { rememberCommerceWelcome(user.id, window.sessionStorage); } catch { /* Browser state is optional. */ }
      void import("@/lib/ga4Events").then(({ trackShopifyConnected, trackSignUp }) => {
        // Deduped by userId — existing email users who already fired sign_up won't double-count.
        trackSignUp({
          method: "shopify",
          plan: "trial",
          source: "shopify_app",
          userId: user.id,
        });
        trackShopifyConnected({ userId: user.id });
      });
    }

    let cancelled = false;
    fetch("/api/auth/me", { credentials: "include", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((me) => {
        if (cancelled) return;
        setShopifyPlanGate(
          shopifyMerchantNeedsPlanSelection(me, {
            isFreshInstallRedirect: bootstrap.shopifyInstalled,
          }),
        );
      })
      .catch(() => {
        if (!cancelled) setShopifyPlanGate(true);
      });

    return () => {
      cancelled = true;
    };
  }, [bootstrap.active, bootstrap.shopifyInstalled, user, urlTick]);

  const destination = useMemo(
    () => resolveShopifyBootstrapDestination(bootstrap, !!user, true, shopifyPlanGate),
    [bootstrap, user, shopifyPlanGate],
  );

  const destinationReached = useMemo(
    () => isShopifyBootstrapDestinationReached(bootstrap, !!user, shopifyPlanGate),
    [bootstrap, urlTick, location, user, shopifyPlanGate],
  );

  const shopifyBootstrapLoading =
    bootstrap.active &&
    !bootstrap.needsInstallRedirect &&
    !!user &&
    shopifyPlanGate === null;

  useLayoutEffect(() => {
    if (authLoading || !user) return;

    const path = window.location.pathname.replace(/\/$/, "") || "/";
    const search = window.location.search;
    const params = new URLSearchParams(search);

    const enterInbox = (dest: string) => {
      clearShopifyPostInstallPricingPath();
      clearShopifyPlanPickerOpened();
      if (!path.startsWith("/app/inbox")) {
        setLocation(dest);
      }
    };

    if (isShopifyPlanApprovalReturn(search)) {
      const planHandle = params.get("plan_handle") || "";
      const syncQs = planHandle
        ? `?plan_handle=${encodeURIComponent(planHandle)}`
        : "";
      void fetch(`/api/shopify/billing/sync-return${syncQs}`, { credentials: "include" })
        .then(async (res) => {
          if (res.ok) {
            const data = (await res.json()) as { redirectTo?: string };
            enterInbox(
              typeof data.redirectTo === "string"
                ? data.redirectTo
                : "/app/inbox?shopify_billing=verification_pending",
            );
            return;
          }
          enterInbox(
            "/app/inbox?shopify_billing=verification_pending",
          );
        })
        .catch(() => {
          enterInbox(
            "/app/inbox?shopify_billing=verification_pending",
          );
        });
      return;
    }

    if (isShopifyBillingSuccessReturn(search)) {
      enterInbox(shopifyPostApprovalInboxPath(search));
      return;
    }

    if (bootstrap.active && bootstrap.postInstallFlow) return;

    try {
      if (sessionStorage.getItem(SHOPIFY_PLAN_PICKER_OPENED_KEY) !== "1") return;
    } catch {
      return;
    }

    if (params.get("shopify_installed") === "1") return;

    if (path === "/" || path === "/pricing" || path.startsWith("/pricing/")) {
      enterInbox("/app/inbox");
    }
  }, [
    authLoading,
    user,
    location,
    urlTick,
    bootstrap.active,
    bootstrap.postInstallFlow,
    setLocation,
  ]);

  useLayoutEffect(() => {
    if (!bootstrap.active || authLoading || bootstrap.needsInstallRedirect) return;

    if (shouldSuppressAppRoutes(bootstrap, shopifyPlanGate)) {
      console.log("[ShopifyBootstrap] suppressing_app_routes");
    }

    if (!destinationReached) {
      console.log("[ShopifyBootstrap] redirecting", {
        from: `${window.location.pathname}${window.location.search}`,
        to: destination,
      });
      setLocation(destination);
    }
  }, [
    authLoading,
    bootstrap,
    bootstrap.needsInstallRedirect,
    destination,
    destinationReached,
    shopifyPlanGate,
    setLocation,
  ]);

  useLayoutEffect(() => {
    if (!bootstrap.active) return;
    if (!authLoading && destinationReached && !bootstrap.needsInstallRedirect) {
      document.documentElement.classList.remove("wcs-shopify-bootstrap", "wcs-shopify-preboot");
    } else {
      document.documentElement.classList.add("wcs-shopify-bootstrap");
    }
  }, [authLoading, bootstrap.active, bootstrap.needsInstallRedirect, destinationReached]);

  if (location.split("?")[0] === "/shopify/start") {
    return <AuthenticatedAppErrorBoundary><ShopifyStart /></AuthenticatedAppErrorBoundary>;
  }

  if (bootstrap.active) {
    if (
      authLoading ||
      bootstrap.needsInstallRedirect ||
      shopifyBootstrapLoading ||
      !destinationReached
    ) {
      return <ShopifyBootstrapScreen />;
    }

    if (
      user &&
      (destination.startsWith("/app/inbox") || isShopifyPlanApprovalReturn(window.location.search))
    ) {
      return <ProtectedRoute component={AppLayout} />;
    }

    return (
      <ShopifyBootstrapRoutes
        destination={destination}
        postInstallFlow={bootstrap.postInstallFlow}
      />
    );
  }

  return <MarketingRoutes />;
}

function PageLoader() {
  const { t } = useTranslation();
  return (
    <div role="status" aria-label={t("common.loading")} className="flex h-screen items-center justify-center bg-gray-50">
      <Loader2 aria-hidden="true" className="h-8 w-8 text-brand-green animate-spin" />
    </div>
  );
}

function App() {
  const { i18n } = useTranslation();
  const [location] = useLocation();
  const locale = parseLocalizedPath(location);
  const direction = (locale.isSupported && locale.isLocalePrefixed ? locale.locale : i18n.language) === "he" ? "rtl" : "ltr";

  useEffect(() => {
    document.documentElement.classList.remove("wcs-marketing-navigating");
    document.body.style.minHeight = "";
    document.body.style.paddingRight = "";
    document.documentElement.style.overflow = "";
  }, []);

  useLayoutEffect(() => {
    syncDocumentLanguage(document, location, i18n.language);
  }, [i18n.language, location]);

  // Embedded visitors may have no browser storage. Keep dashboard auth,
  // Shopify startup and marketing tracking out of the merchant iframe.
  const [widgetFrame] = useRoute("/widget-frame/:widgetId");
  const [hostedChat] = useRoute("/chat/:widgetId");
  if (widgetFrame || (hostedChat && window.location.hash === "#recover")) {
    return (
      <DirectionProvider dir={direction}>
        <WidgetFrameErrorBoundary>
          <Suspense fallback={<PageLoader />}>
            {widgetFrame ? <WidgetFrame /> : <WidgetChat />}
          </Suspense>
        </WidgetFrameErrorBoundary>
      </DirectionProvider>
    );
  }

  return (
    <DirectionProvider dir={direction}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <CookieConsentRoot>
            <GoogleAnalyticsRouteTracker />
            <MarketingWebsiteChatWidget />
            <MarketingLanguageSuggestion />
            <ReferralCapture />
            <Toaster />
            <Suspense fallback={<PageLoader />}>
              <Router />
            </Suspense>
          </CookieConsentRoot>
        </AuthProvider>
      </QueryClientProvider>
    </DirectionProvider>
  );
}

export default App;
