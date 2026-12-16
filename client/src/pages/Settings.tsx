import { recordMobileActionable } from "@/lib/mobileDiagnostics";
import { MobileDiagnosticsSettings } from "@/components/MobileDiagnosticsSettings";
import { shopifyBillingNotice } from "@/lib/shopifyBillingPresentation";
import { formatRegionalDate, formatRegionalNumber, formattingLocale } from "@/lib/regionalFormatting";
import { MarketingSenderSetup } from "@/components/settings/MarketingSenderSetup";
import React, { useEffect, useRef, useState } from "react";
import { Bell, Mail, Smartphone, Shield, LogOut, Phone, Plus, Trash2, Loader2, CreditCard, ExternalLink, Zap, CheckCircle2, XCircle, MessageSquare, Copy, Check, AlertTriangle, Users, UserPlus, Crown, Clock, Building2, FileText } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/lib/auth-context";
import { toast } from "@/hooks/use-toast";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "wouter";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { UpgradeModal, type UpgradeReason } from "@/components/UpgradeModal";
import { InAppProUpgradeButton, inAppUpgradeCtaLabel } from "@/components/InAppProUpgradeButton";
import { ConnectTwilioWizard } from "@/components/ConnectTwilioWizard";
import { ConnectMetaWizard } from "@/components/ConnectMetaWizard";
import { ChannelSettings } from "@/components/ChannelSettings";
import { BusinessProfileSettings } from "@/components/settings/BusinessProfileSettings";
import { OffersPaymentLinksSettings } from "@/components/settings/OffersPaymentLinksSettings";
import { cn } from "@/lib/utils";
import { useShopifyShopHint } from "@/lib/shopifyBillingHint";
import { useDashboardSubscription } from "@/lib/useDashboardSubscription";
import { mustUseShopifyBilling } from "@/lib/shopifyBillingContext";
import {
  getUpgradeNavigationPath,
  isActiveProAiTrial,
  proAiTrialDaysRemaining,
} from "@/lib/proAiTrialState";
import {
  openShopifyManagedPricing,
} from "@/lib/shopifyCheckout";
import { SHOPIFY_RECONNECT_REQUIRED_CODE } from "@shared/shopifyBilling";
import { resolveInAppUpgradeCta } from "@shared/pricingProCta";
import type { TFunction } from "i18next";
import { Trans, useTranslation } from "react-i18next";

interface TeamMember {
  id: string;
  ownerId: string;
  memberId: string | null;
  email: string;
  name: string | null;
  role: string;
  status: string;
  invitedAt: string;
  joinedAt: string | null;
}

interface RegisteredPhone {
  id: string;
  phoneNumber: string;
  businessName: string | null;
  isVerified: boolean;
  createdAt: string;
}

interface SubscriptionData {
  limits: {
    conversationsUsed: number;
    conversationsLimit: number;
    isLifetimeLimit: boolean;
    usersCount: number;
    usersLimit: number;
    maxWhatsappNumbers: number;
    planName: string;
    plan: string;
    isInTrial: boolean;
    trialDaysRemaining: number;
  };
  subscription: {
    plan: string;
    status: string;
    currentPeriodEnd: string | null;
    isShopify?: boolean;
    isPaidSubscriber?: boolean;
    trialIncludesAIBrain?: boolean;
    trialPlan?: string | null;
    trialEndsAt?: string | null;
    trialDaysRemaining?: number;
    canStartInternalTrial?: boolean;
  } | null;
}

const DAYS_OF_WEEK = [
  { id: 0, label: "Sun" },
  { id: 1, label: "Mon" },
  { id: 2, label: "Tue" },
  { id: 3, label: "Wed" },
  { id: 4, label: "Thu" },
  { id: 5, label: "Fri" },
  { id: 6, label: "Sat" },
];

function AutoReplySettings() {
  const { t, i18n } = useTranslation();
  const weekdayFormat = new Intl.DateTimeFormat(formattingLocale(i18n.language), { weekday: "short", timeZone: "UTC" });
  const queryClient = useQueryClient();
  const [settings, setSettings] = useState({
    businessHoursEnabled: false,
    businessHoursStart: "09:00",
    businessHoursEnd: "17:00",
    businessDays: [1, 2, 3, 4, 5],
    awayMessageEnabled: false,
    awayMessage: "Thanks for reaching out! We're currently away but will respond as soon as we're back.",
    autoReplyEnabled: false,
    autoReplyMessage: "Thanks for your message! We'll get back to you shortly.",
  });
  const [isSaving, setIsSaving] = useState(false);
  const businessDaysTimeout = useRef<number | null>(null);
  const debounceRef = useRef<number | null>(null);

  const { data: userSettings } = useQuery<any>({
    queryKey: ["/api/users/auto-reply-settings"],
  });

  useEffect(() => {
    if (userSettings) {
      setSettings({
        businessHoursEnabled: userSettings.businessHoursEnabled || false,
        businessHoursStart: userSettings.businessHoursStart || "09:00",
        businessHoursEnd: userSettings.businessHoursEnd || "17:00",
        businessDays: userSettings.businessDays || [1, 2, 3, 4, 5],
        awayMessageEnabled: userSettings.awayMessageEnabled || false,
        awayMessage: userSettings.awayMessage || "Thanks for reaching out! We're currently away but will respond as soon as we're back.",
        autoReplyEnabled: userSettings.autoReplyEnabled || false,
        autoReplyMessage: userSettings.autoReplyMessage || "Thanks for your message! We'll get back to you shortly.",
      });
    }
  }, [userSettings]);

  const patchSettings = async (patch: Partial<typeof settings>) => {
    setIsSaving(true);
    try {
      const res = await fetch("/api/users/auto-reply-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
        credentials: "include",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to save settings");
      }
      queryClient.invalidateQueries({ queryKey: ["/api/users/auto-reply-settings"] });
    } catch (e) {
      console.error("Failed to save settings:", e);
    } finally {
      setIsSaving(false);
    }
  };

  const updateImmediate = (patch: Partial<typeof settings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    patchSettings(patch);
  };

  const updateDebounced = (patch: Partial<typeof settings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      patchSettings(patch);
    }, 650);
  };

  const toggleDay = (dayId: number) => {
    const businessDays = settings.businessDays.includes(dayId)
      ? settings.businessDays.filter(day => day !== dayId)
      : [...settings.businessDays, dayId].sort((a, b) => a - b);
    setSettings(previous => ({ ...previous, businessDays }));
    if (businessDaysTimeout.current !== null) window.clearTimeout(businessDaysTimeout.current);
    businessDaysTimeout.current = window.setTimeout(() => {
      void patchSettings({ businessDays });
      businessDaysTimeout.current = null;
    }, 650);
  };

  // If Business Hours is disabled, Away Messages cannot fire in backend; keep UI consistent.
  useEffect(() => {
    if (!settings.businessHoursEnabled && settings.awayMessageEnabled) {
      updateImmediate({ awayMessageEnabled: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.businessHoursEnabled]);

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 sm:p-6 shadow-sm">
      <div className="flex items-center gap-3 mb-4 sm:mb-6">
        <div className="h-9 w-9 sm:h-10 sm:w-10 bg-purple-50 rounded-lg flex items-center justify-center flex-shrink-0">
          <Clock className="h-4 w-4 sm:h-5 sm:w-5 text-purple-600" />
        </div>
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-bold text-gray-900">{t("accountSettings.autoReplyHours")}</h2>
          <p className="text-xs sm:text-sm text-gray-500">{t("accountSettings.autoReplyHoursHelp")}</p>
        </div>
      </div>

      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0 flex-1">
            <Label className="text-sm sm:text-base font-medium">{t("accountSettings.autoReply")}</Label>
            <p className="text-xs sm:text-sm text-gray-500">{t("accountSettings.autoReplyHelp")}</p>
          </div>
          <Switch 
            aria-label={t("accountSettings.autoReply")}
            checked={settings.autoReplyEnabled}
            onCheckedChange={(checked) => updateImmediate({ autoReplyEnabled: checked })}
            className="flex-shrink-0"
            data-testid="switch-auto-reply"
          />
        </div>

        {settings.autoReplyEnabled && (
          <div className="ps-0 sm:ps-4 border-s-2 border-purple-100">
            <Label className="text-xs text-gray-500 mb-1 block">{t("accountSettings.autoReplyMessage")}</Label>
            <textarea
              value={settings.autoReplyMessage}
              onChange={(e) => updateDebounced({ autoReplyMessage: e.target.value })}
              className="w-full h-20 bg-gray-50 border border-gray-200 rounded-lg p-3 text-sm focus:outline-none focus:ring-1 focus:ring-purple-400 resize-none"
              placeholder={t("accountSettings.autoReplyPlaceholder")}
              data-testid="textarea-auto-reply"
            />
          </div>
        )}

        <div className="h-px bg-gray-100" />

        <div className="flex items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0 flex-1">
            <Label className="text-sm sm:text-base font-medium">{t("accountSettings.businessHours")}</Label>
            <p className="text-xs sm:text-sm text-gray-500">{t("accountSettings.businessHoursHelp")}</p>
          </div>
          <Switch 
            aria-label={t("accountSettings.businessHours")}
            checked={settings.businessHoursEnabled}
            onCheckedChange={(checked) => updateImmediate({ businessHoursEnabled: checked })}
            className="flex-shrink-0"
            data-testid="switch-business-hours"
          />
        </div>

        {settings.businessHoursEnabled && (
          <div className="ps-0 sm:ps-4 border-s-2 border-purple-100 space-y-4">
            <div className="flex flex-wrap gap-2">
              {DAYS_OF_WEEK.map((day) => (
                <button
                  key={day.id}
                  onClick={() => toggleDay(day.id)}
                  className={`px-3 py-1.5 text-xs rounded-full border transition-colors ${
                    settings.businessDays.includes(day.id)
                      ? "bg-purple-100 text-purple-700 border-purple-300"
                      : "bg-gray-50 text-gray-500 border-gray-200"
                  }`}
                  data-testid={`button-day-${day.label.toLowerCase()}`}
                >
                  {weekdayFormat.format(new Date(Date.UTC(2025, 0, 5 + day.id)))}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <Input
                type="time"
                aria-label={t("accountSettings.hoursStart")}
                dir="ltr"
                value={settings.businessHoursStart}
                onChange={(e) => updateImmediate({ businessHoursStart: e.target.value })}
                className="w-32"
                data-testid="input-hours-start"
              />
              <span className="text-gray-400">{t("accountSettings.hoursTo")}</span>
              <Input
                type="time"
                aria-label={t("accountSettings.hoursEnd")}
                dir="ltr"
                value={settings.businessHoursEnd}
                onChange={(e) => updateImmediate({ businessHoursEnd: e.target.value })}
                className="w-32"
                data-testid="input-hours-end"
              />
            </div>
          </div>
        )}

        <div className="h-px bg-gray-100" />

        <div className="flex items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0 flex-1">
            <Label className="text-sm sm:text-base font-medium">{t("accountSettings.awayMessage")}</Label>
            <p className="text-xs sm:text-sm text-gray-500">
              {t("accountSettings.awayMessageHelp")}
            </p>
          </div>
          <Switch 
            aria-label={t("accountSettings.awayMessage")}
            checked={settings.awayMessageEnabled}
            onCheckedChange={(checked) => updateImmediate({ awayMessageEnabled: checked })}
            disabled={!settings.businessHoursEnabled}
            className="flex-shrink-0"
            data-testid="switch-away-message"
          />
        </div>

        {settings.awayMessageEnabled && (
          <div className="ps-0 sm:ps-4 border-s-2 border-purple-100">
            <Label className="text-xs text-gray-500 mb-1 block">{t("accountSettings.awayMessage")}</Label>
            <textarea
              value={settings.awayMessage}
              onChange={(e) => updateDebounced({ awayMessage: e.target.value })}
              className="w-full h-20 bg-gray-50 border border-gray-200 rounded-lg p-3 text-sm focus:outline-none focus:ring-1 focus:ring-purple-400 resize-none"
              placeholder={t("accountSettings.awayPlaceholder")}
              data-testid="textarea-away-message"
            />
          </div>
        )}
        <div className="flex items-center gap-2 text-xs text-gray-500">
          {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          <span>{t("accountSettings.autosaveHelp")}</span>
        </div>
      </div>
    </div>
  );
}

class SettingsErrorBoundary extends React.Component<
  { children: React.ReactNode; t: TFunction },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    // Keep this local to avoid taking down the whole app shell.
    console.error("[Settings] render error:", error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="flex-1 h-full bg-gray-50 flex items-center justify-center p-6">
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-6 max-w-md w-full">
          <div className="flex items-start gap-3">
            <div className="h-10 w-10 rounded-xl bg-amber-50 flex items-center justify-center shrink-0">
              <AlertTriangle className="h-5 w-5 text-amber-600" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-gray-900">{this.props.t("accountSettings.settingsError")}</h2>
              <p className="text-sm text-gray-600 mt-1">
                {this.props.t("accountSettings.settingsErrorHelp")}
              </p>
              <div className="flex gap-2 mt-4">
                <Button
                  className="bg-brand-green hover:bg-brand-dark"
                  onClick={() => window.location.reload()}
                  data-testid="button-settings-error-reload"
                >
                  {this.props.t("accountSettings.reload")}
                </Button>
                <Link href="/app" className="inline-flex">
                  <Button variant="outline" data-testid="button-settings-error-home">
                    Go Home
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }
}

export function Settings() {
  useEffect(() => { recordMobileActionable(); }, []);
  const { user, sessionAligned } = useAuth();
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const searchString = useSearch();
  const [, setLocation] = useLocation();
  const [pushEnabled, setPushEnabled] = useState(false);
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [permission, setPermission] = useState(
    typeof Notification !== 'undefined' ? Notification.permission : 'default'
  );
  const [newPhone, setNewPhone] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);
  const [upgradeReason, setUpgradeReason] = useState<UpgradeReason>("add_whatsapp_number");
  const [syncingSubscription, setSyncingSubscription] = useState(false);
  const [connectTwilioOpen, setConnectTwilioOpen] = useState(false);
  const [connectMetaOpen, setConnectMetaOpen] = useState(false);
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [importFile, setImportFile] = useState<File | null>(null);
  const [isImporting, setIsImporting] = useState(false);

  const channelsSectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!user) return;
    const params = new URLSearchParams(searchString);
    if (params.get("section") !== "channels" && params.get("tab") !== "channels") return;
    const t = window.setTimeout(() => {
      channelsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 200);
    return () => clearTimeout(t);
  }, [searchString, user]);

  // Safety: Settings is a protected route, but in rare cases auth state can be null
  // (expired cookie, blocked third-party cookies, or transient /api/auth/me failure).
  // Avoid rendering a blank screen / throwing on user.avatarUrl.
  if (!user) {
    return (
      <div className="flex-1 h-full bg-gray-50 flex items-center justify-center p-6">
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-6 max-w-md w-full">
          <div className="flex items-start gap-3">
            <div className="h-10 w-10 rounded-xl bg-red-50 flex items-center justify-center shrink-0">
              <Shield className="h-5 w-5 text-red-600" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-gray-900">{t("accountSettings.signedOut")}</h2>
              <p className="text-sm text-gray-600 mt-1">
                {t("accountSettings.signedOutHelp")}
              </p>
              <div className="flex gap-2 mt-4">
                <Button
                  className="bg-brand-green hover:bg-brand-dark"
                  onClick={() =>
                    setLocation(
                      `/auth?redirect=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`,
                    )
                  }
                  data-testid="button-settings-relogin"
                >
                  {t("accountSettings.signIn")}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => window.location.reload()}
                  data-testid="button-settings-reload"
                >
                  {t("accountSettings.reload")}
                </Button>
              </div>
              <p className="text-xs text-gray-400 mt-3">
                {t("accountSettings.cookiesHelp")}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const deleteAccountMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/account/delete-request", {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(typeof data.error === "string" ? data.error : "Request failed");
      }
      return data as { success?: boolean; message?: string };
    },
    onSuccess: () => {
      setDeleteAccountOpen(false);
      setDeleteConfirmText("");
      queryClient.clear();
      toast({
        title: t("accountSettings.deleteReceived"),
        description: t("accountSettings.deleteReceivedHelp"),
      });
      window.location.assign("/auth");
    },
    onError: () => {
      toast({ title: t("accountSettings.deleteFailed"), variant: "destructive" });
    },
  });

  useEffect(() => {
    const params = new URLSearchParams(searchString);
    if (params.get('subscription') === 'success') {
      setSyncingSubscription(true);
      fetch('/api/subscription/sync', { 
        method: 'POST', 
        credentials: 'include' 
      })
        .then(res => res.json())
        .then(data => {
          if (data.synced && data.plan !== 'free') {
            toast({
              title: t("operationsSettings.activated"),
              description: t("operationsSettings.activatedPlan", { plan: data.plan.charAt(0).toUpperCase() + data.plan.slice(1) }),
            });
          }
          queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
          window.history.replaceState({}, '', '/app/settings');
        })
        .catch(err => {
          console.error('Sync error:', err);
        })
        .finally(() => {
          setSyncingSubscription(false);
        });
    }
  }, [searchString, queryClient]);

  const { data: twilioStatus, isLoading: twilioLoading } = useQuery<{ connected: boolean; whatsappNumber: string | null }>({
    queryKey: ["/api/twilio/status"],
  });

  const { data: metaStatus, isLoading: metaLoading } = useQuery<{ connected: boolean; phoneNumber: string | null; activeProvider: string }>({
    queryKey: ["/api/meta/status"],
  });

  const switchProviderMutation = useMutation({
    mutationFn: async (provider: "twilio" | "meta") => {
      const res = await fetch("/api/whatsapp/switch-provider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to switch provider");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/twilio/status"] });
      queryClient.invalidateQueries({ queryKey: ["/api/meta/status"] });
      toast({ title: "Provider Switched", description: "Your WhatsApp provider has been updated." });
    },
  });

  const disconnectTwilioMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/twilio/disconnect", { method: "POST", credentials: "include" });
      if (!res.ok) throw new Error("Failed to disconnect");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/twilio/status"] });
      toast({ title: "Twilio Disconnected", description: "Your Twilio account has been disconnected." });
    },
  });

  const disconnectMetaMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/meta/disconnect", { method: "POST", credentials: "include" });
      if (!res.ok) throw new Error("Failed to disconnect");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/meta/status"] });
      toast({ title: "Meta Disconnected", description: "Your Meta account has been disconnected." });
    },
  });

  const { data: phones = [], isLoading: phonesLoading } = useQuery<RegisteredPhone[]>({
    queryKey: ["/api/phones"],
  });

  const shopHint = useShopifyShopHint();

  const { data: subscriptionData, isLoading: subscriptionLoading, isError: subscriptionError } = useDashboardSubscription<SubscriptionData>();

  const effectivePlan =
    subscriptionData?.limits?.plan &&
    ["free", "starter", "pro"].includes(subscriptionData.limits.plan)
      ? subscriptionData.limits.plan
      : "free";
  const usersLimitVal = subscriptionData?.limits?.usersLimit;
  const usersCountVal = subscriptionData?.limits?.usersCount;
  const teamLimitsReady = !subscriptionLoading && subscriptionData?.limits != null;
  const isUnlimitedTeam = usersLimitVal === -1;
  const atTeamLimit =
    teamLimitsReady &&
    !isUnlimitedTeam &&
    typeof usersLimitVal === "number" &&
    usersLimitVal > 0 &&
    typeof usersCountVal === "number" &&
    usersCountVal >= usersLimitVal;

  const billingUsesShopify = mustUseShopifyBilling(subscriptionData?.subscription, shopHint);
  const freeTeamUpgradeKind = resolveInAppUpgradeCta({
    canStartInternalTrial: !!subscriptionData?.subscription?.canStartInternalTrial,
    isShopify: billingUsesShopify,
  });
  const activeProAiTrial = isActiveProAiTrial(subscriptionData);
  const trialDaysLeft = proAiTrialDaysRemaining(subscriptionData);
  const planName = subscriptionData?.limits?.planName;
  const displayedPlan = planName && planName !== "Free" ? planName : t("operationsSettings.freePlan");
  const billingPlanLabel = subscriptionData?.subscription?.isPaidSubscriber
    ? (planName ? displayedPlan : subscriptionData?.limits?.plan || displayedPlan)
    : activeProAiTrial ? t("operationsSettings.freeNoBilling") : displayedPlan;

  const isInShopify =
    billingUsesShopify ||
    (typeof window !== "undefined" &&
      (window.top != null && window.top !== window.self) ||
      document.referrer.includes("shopify"));

  const shopifyBillingMutation = useMutation({
    mutationFn: async () => {
      const urlParams = new URLSearchParams(window.location.search);
      const shop = urlParams.get("shop") || localStorage.getItem("shopify_shop");
      if (shop) localStorage.setItem("shopify_shop", shop);
      const opened = await openShopifyManagedPricing(shop);
      if (!opened) {
        throw new Error("shopify_unopened");
      }
    },
    onError: (error: Error & { code?: string }) => {
      if (error.code === SHOPIFY_RECONNECT_REQUIRED_CODE) {
        toast({
          title: t("shopifyConnection.reconnectBilling"),
          description: t("shopifyConnection.reconnectBillingHelp"),
          variant: "destructive",
        });
        return;
      }
      const shop = new URLSearchParams(window.location.search).get("shop") || localStorage.getItem("shopify_shop");
      if (shop && error.message?.includes("reconnect")) {
        window.location.href = `/api/shopify/install?shop=${encodeURIComponent(shop)}`;
        return;
      }
      toast({
        title: t("pricingPage.shopifyToastTitle"),
        description: shopifyBillingNotice(error, t("shopifyConnection.reconnectBillingHelp"), t("pricingPage.shopifyManagedPricingInstructions")),
      });
    },
  });

  const { data: teamMembers = [], isLoading: teamLoading, isError: teamError } = useQuery<TeamMember[]>({
    queryKey: ["/api/team"],
  });

  const inviteMutation = useMutation({
    mutationFn: async (data: { email: string; name?: string }) => {
      const res = await fetch("/api/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(data),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(body.error || "Failed to invite team member") as Error & {
          upgradeRequired?: boolean;
          plan?: string;
        };
        err.upgradeRequired = body.upgradeRequired;
        err.plan = body.plan;
        throw err;
      }
      return body;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/team"] });
      queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
      setInviteEmail("");
      setInviteName("");
      toast({ title: t(data.deliveryStatus === "sent" ? "teamInvite.sent" : "teamInvite.deliveryFailed"), variant: data.deliveryStatus === "sent" ? "default" : "destructive" });
    },
    onError: (error: Error & { upgradeRequired?: boolean; plan?: string }) => {
      if (error.upgradeRequired) {
        setUpgradeReason(
          error.plan === "starter" ? "team_invite_upgrade_pro" : "team_invite_upgrade_starter"
        );
        setUpgradeModalOpen(true);
      } else if (error.message.includes("Upgrade")) {
        setUpgradeReason(
          effectivePlan === "starter" ? "team_invite_upgrade_pro" : "team_invite_upgrade_starter"
        );
        setUpgradeModalOpen(true);
      } else {
        toast({ title: t("operationsSettings.inviteFailed"), variant: "destructive" });
      }
    },
  });

  const resendInvitationMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/team/${id}/resend`, { method: "POST", credentials: "include" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t("teamInvite.deliveryFailed"));
      return data;
    },
    onSuccess: data => toast({ title: t(data.deliveryStatus === "sent" ? "teamInvite.sent" : "teamInvite.deliveryFailed") }),
    onError: () => toast({ title: t("teamInvite.deliveryFailed"), variant: "destructive" }),
  });

  const removeMemberMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/team/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to remove team member");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/team"] });
      queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
      toast({ title: t("operationsSettings.removed") });
    },
    onError: () => toast({ title: t("operationsSettings.removeFailed"), variant: "destructive" }),
  });

  const portalMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/subscription/portal", {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to open billing portal");
      return res.json();
    },
    onSuccess: (data) => {
      if (data.url) {
        window.location.href = data.url;
      }
    },
    onError: () => toast({ title: t("operationsSettings.portalFailed"), variant: "destructive" }),
  });

  const cancelMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/subscription/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ immediate: false }),
      });
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || "Failed to cancel subscription");
      }
      return res.json();
    },
    onSuccess: (data) => {
      if (data.url) {
        window.location.href = data.url;
        return;
      }
      toast({
        title: t("operationsSettings.openPortal"),
        description: t("operationsSettings.cancelHelp"),
      });
    },
  });

  const registerPhoneMutation = useMutation({
    mutationFn: async (data: { phoneNumber: string; businessName: string }) => {
      const res = await fetch("/api/phones", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || "Failed to register phone");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/phones"] });
      setNewPhone("");
      setBusinessName("");
      toast({ title: "Phone Registered", description: "WhatsApp number added successfully." });
    },
  });

  const deletePhoneMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/phones/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to delete phone");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/phones"] });
      toast({ title: "Phone Removed", description: "WhatsApp number removed." });
    },
  });

  useEffect(() => {
    const notificationGranted = typeof Notification !== 'undefined' && Notification.permission === "granted";
    fetch("/api/users/preferences", { credentials: "include" })
      .then(r => r.json())
      .then(prefs => {
        setPushEnabled(!!(prefs.pushEnabled && notificationGranted));
        setEmailEnabled(!!(prefs.emailEnabled));
      })
      .catch(() => {});
  }, []);

  const handleRegisterPhone = () => {
    if (!newPhone.trim()) {
      toast({ title: "Error", description: "Please enter a phone number", variant: "destructive" });
      return;
    }
    const maxNumbers = subscriptionData?.limits?.maxWhatsappNumbers || 1;
    if (phones.length >= maxNumbers) {
      setUpgradeReason("add_whatsapp_number");
      setUpgradeModalOpen(true);
      return;
    }
    registerPhoneMutation.mutate({ phoneNumber: newPhone, businessName });
  };

  const handlePushToggle = async (checked: boolean) => {
    if (typeof Notification === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      toast({ title: t("accountSettings.pushUnsupported"), variant: "destructive" });
      return;
    }
    if (!checked) {
      setPushEnabled(false);
      await fetch("/api/users/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pushEnabled: false }),
        credentials: "include",
      });
      return;
    }
    const permission = await Notification.requestPermission();
    setPermission(permission);
    if (permission !== 'granted') {
      toast({ title: t("accountSettings.pushPermission"), variant: "destructive" });
      return;
    }
    try {
      const keyRes = await fetch("/api/vapid-public-key", { credentials: "include" });
      if (!keyRes.ok) throw new Error("Push not configured on the server");
      const { publicKey } = await keyRes.json();

      // Browser pushManager requires a Uint8Array, not a raw base64url string
      const padding = '='.repeat((4 - publicKey.length % 4) % 4);
      const base64 = (publicKey + padding).replace(/-/g, '+').replace(/_/g, '/');
      const rawData = atob(base64);
      const applicationServerKey = new Uint8Array(rawData.length);
      for (let i = 0; i < rawData.length; i++) {
        applicationServerKey[i] = rawData.charCodeAt(i);
      }

      const reg = await navigator.serviceWorker.ready;
      const subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
      await fetch("/api/users/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pushEnabled: true, pushSubscription: subscription.toJSON() }),
        credentials: "include",
      });
      setPushEnabled(true);
      toast({ title: t("accountSettings.pushEnabled"), description: t("accountSettings.pushEnabledHelp") });
    } catch (err: any) {
      // Detect Brave on failure — only relevant if the subscription actually failed
      let isBrave = false;
      try { isBrave = !!((navigator as any).brave && await (navigator as any).brave.isBrave()); } catch {}

      const msg: string = err?.message || '';
      const isServiceError = msg.toLowerCase().includes('registration') || msg.toLowerCase().includes('push service') || msg.toLowerCase().includes('subscribe');
      toast({
        title: t("accountSettings.pushFailed"),
        description: isBrave ? t("accountSettings.pushBrave") : isServiceError ? t("accountSettings.pushBlocked") : undefined,
        variant: "destructive",
        duration: 10000,
      });
      setPushEnabled(false);
    }
  };

  const handleEmailToggle = async (checked: boolean) => {
    setEmailEnabled(checked);
    await fetch("/api/users/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emailEnabled: checked }),
      credentials: "include",
    });
  };

  return (
    <SettingsErrorBoundary t={t}>
      <div className="flex-1 h-full bg-white flex flex-col overflow-hidden">
      <div className="px-4 sm:px-8 py-4 sm:py-6 border-b border-gray-100 flex-shrink-0">
        <h1 className="text-2xl sm:text-3xl font-display font-bold text-gray-900">{t("common.settings")}</h1>
        <p className="text-gray-500 mt-1 text-sm sm:text-base">{t("accountSettings.settingsHelp")}</p>
      </div>

      <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-4 sm:py-6">
        <div className="max-w-4xl mx-auto space-y-6 sm:space-y-8">
          
          {/* Communication Channels - First */}
          <div ref={channelsSectionRef} id="settings-channels" className="scroll-mt-4">
            <ChannelSettings />
          </div>

          {/* Auto-Reply & Business Hours */}
          <AutoReplySettings />

          {/* Notifications Section */}
          <div className="bg-white border border-gray-200 rounded-xl p-4 sm:p-6 shadow-sm">
            <div className="flex items-center gap-3 mb-4 sm:mb-6">
              <div className="h-9 w-9 sm:h-10 sm:w-10 bg-blue-50 rounded-lg flex items-center justify-center flex-shrink-0">
                <Bell className="h-4 w-4 sm:h-5 sm:w-5 text-blue-600" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-bold text-gray-900">{t("accountSettings.notifications")}</h2>
                <p className="text-xs sm:text-sm text-gray-500">{t("accountSettings.notificationsHelp")}</p>
              </div>
            </div>

            <div className="space-y-4 sm:space-y-6">
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0 flex-1">
                  <Label className="text-sm sm:text-base font-medium">{t("accountSettings.push")}</Label>
                  <p className="text-xs sm:text-sm text-gray-500">{t("accountSettings.pushHelp")}</p>
                </div>
                <Switch aria-label={t("accountSettings.push")} checked={pushEnabled} onCheckedChange={handlePushToggle} className="flex-shrink-0" />
              </div>
              <div className="h-px bg-gray-100" />
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0 flex-1">
                  <Label className="text-sm sm:text-base font-medium">{t("accountSettings.emailReminders")}</Label>
                  <p className="text-xs sm:text-sm text-gray-500">{t("accountSettings.emailHelp")}</p>
                </div>
                <Switch aria-label={t("accountSettings.emailReminders")} checked={emailEnabled} onCheckedChange={handleEmailToggle} className="flex-shrink-0" />
              </div>
            </div>
          </div>

          {/* Team Members Section */}
          <div className="bg-white border border-gray-200 rounded-xl p-4 sm:p-6 shadow-sm">
            <div className="flex items-center gap-3 mb-4 sm:mb-6">
              <div className="h-9 w-9 sm:h-10 sm:w-10 bg-blue-50 rounded-lg flex items-center justify-center flex-shrink-0">
                <Users className="h-4 w-4 sm:h-5 sm:w-5 text-blue-600" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-bold text-gray-900">{t("operationsSettings.team")}</h2>
                <p className="text-xs sm:text-sm text-gray-500">{t("operationsSettings.teamHelp")}</p>
              </div>
            </div>

            {teamLoading ? (
              <div className="flex justify-center py-4">
                <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
              </div>
            ) : teamError && !teamMembers.length ? (
              <p role="alert" className="text-sm text-gray-600">{t("operationsSettings.teamUnavailable")}</p>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2">
                  {teamMembers.length === 0 && <p className="text-sm text-gray-600">{t("operationsSettings.teamEmpty")}</p>}
                  {teamMembers.map((member) => (
                    <div key={member.id} className="flex flex-wrap gap-2 items-center justify-between p-3 bg-gray-50 rounded-lg border border-gray-100">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="h-8 w-8 bg-blue-100 rounded-full flex items-center justify-center flex-shrink-0">
                          {member.role === "owner" ? (
                            <Crown className="h-4 w-4 text-blue-600" />
                          ) : (
                            <span className="text-sm font-medium text-blue-600">{(member.name || member.email)[0].toUpperCase()}</span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="font-medium text-gray-900 truncate">{member.name || member.email.split("@")[0]}</p>
                          <p className="text-xs text-gray-500 truncate"><bdi dir="ltr">{member.email}</bdi></p>
                          <p className="text-xs text-gray-500">{t(`teamInvite.${member.status}`)} · {t(`teamInvite.${member.role}`)}</p>
                        </div>
                      </div>
                      {member.status === "pending" && member.ownerId === user?.id && (
                        <Button variant="outline" size="sm" disabled={resendInvitationMutation.isPending} onClick={() => resendInvitationMutation.mutate(member.id)}>{t("teamInvite.resend")}</Button>
                      )}
                      {member.role !== "owner" && member.ownerId === user?.id && (
                        <Button variant="ghost" size="sm" aria-label={t("operationsSettings.removeMember", { name: member.name || member.email })} onClick={() => removeMemberMutation.mutate(member.id)} className="text-red-500 hover:text-red-700 hover:bg-red-50">
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>

                {teamMembers.some(m => m.role === "owner" && m.memberId === user?.id) && <div className="pt-2 border-t border-gray-200">
                  <p className="text-sm font-medium text-gray-700 mb-2">{t("operationsSettings.inviteTitle")}</p>
                  {atTeamLimit && effectivePlan === "free" && (
                    <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                      <p className="mb-2">
                        {t("operationsSettings.freeLimit")}
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="border-amber-300 bg-white hover:bg-amber-100 text-amber-950"
                        onClick={() => {
                          setUpgradeReason("team_invite_upgrade_starter");
                          setUpgradeModalOpen(true);
                        }}
                        data-in-app-upgrade-cta={freeTeamUpgradeKind}
                      >
                        {inAppUpgradeCtaLabel(freeTeamUpgradeKind, t)}
                      </Button>
                    </div>
                  )}
                  {atTeamLimit && effectivePlan === "starter" && (
                    <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                      <p className="mb-2">
                        {t("operationsSettings.starterLimit")}
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="border-amber-300 bg-white hover:bg-amber-100 text-amber-950"
                        onClick={() => {
                          setUpgradeReason("team_invite_upgrade_pro");
                          setUpgradeModalOpen(true);
                        }}
                      >
                        {t("operationsSettings.upgradePro")}
                      </Button>
                    </div>
                  )}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <Input
                      type="email"
                      dir="ltr"
                      aria-label={t("common.email")}
                      placeholder={t("common.email")}
                      value={inviteEmail}
                      data-testid="input-team-invite-email"
                      onChange={(e) => setInviteEmail(e.target.value)}
                      className="flex-1"
                      disabled={subscriptionLoading || atTeamLimit}
                    />
                    <Button
                      onClick={() => inviteMutation.mutate({ email: inviteEmail, name: inviteName || undefined })}
                      disabled={
                        subscriptionLoading ||
                        atTeamLimit ||
                        !inviteEmail.trim() ||
                        inviteMutation.isPending
                      }
                      className="bg-blue-600 hover:bg-blue-700"
                    >
                      {inviteMutation.isPending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <>
                          <UserPlus className="h-4 w-4 me-1" /> {t("operationsSettings.invite")}
                        </>
                      )}
                    </Button>
                  </div>
                </div>}
              </div>
            )}
          </div>

          {/* Subscription Section */}
          <div className="bg-white border border-gray-200 rounded-xl p-4 sm:p-6 shadow-sm">
            <div className="flex items-center gap-3 mb-4 sm:mb-6">
              <div className="h-9 w-9 sm:h-10 sm:w-10 bg-slate-50 rounded-lg flex items-center justify-center flex-shrink-0">
                <CreditCard className="h-4 w-4 sm:h-5 sm:w-5 text-slate-600" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-bold text-gray-900">{t("operationsSettings.subscription")}</h2>
                <p className="text-xs sm:text-sm text-gray-500">{t("operationsSettings.subscriptionHelp")}</p>
              </div>
            </div>

            {subscriptionData?.limits && (
              <div className="mb-3 space-y-1 text-sm text-muted-foreground">
                <p>{t("operationsSettings.quotaUsed", {
                  used: formatRegionalNumber(subscriptionData.limits.conversationsUsed, i18n.language),
                  limit: formatRegionalNumber(subscriptionData.limits.conversationsLimit, i18n.language),
                })}</p>
                <p>{t("pricingPage.compare.websiteChatQuotaNote")}</p>
              </div>
            )}
            {subscriptionLoading ? (
              <div className="flex justify-center py-8">
                <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
              </div>
            ) : subscriptionError && !subscriptionData ? (
              <p role="alert" className="text-sm text-gray-600">{t("operationsSettings.subscriptionUnavailable")}</p>
            ) : (
              <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-5 bg-white rounded-xl border border-gray-200 flex flex-col h-full shadow-sm">
                  <div className="flex items-center gap-2 mb-3">
                    <Crown className="h-4 w-4 text-blue-600" />
                    <span className="text-xs text-gray-500 uppercase font-bold tracking-wider">
                      {activeProAiTrial ? t("operationsSettings.trialAccess") : t("operationsSettings.currentPlan")}
                    </span>
                  </div>
                  {activeProAiTrial ? (
                    <>
                      <p className="text-2xl font-bold text-gray-900 mb-1">{t("operationsSettings.proTrial")}</p>
                      <p className="text-sm text-emerald-800 font-medium mb-1">
                        {trialDaysLeft > 0
                          ? t("operationsSettings.trialDays", { count: trialDaysLeft, days: formatRegionalNumber(trialDaysLeft, i18n.language) })
                          : t("operationsSettings.activeTrial")}
                      </p>
                      <p className="text-xs text-gray-500 leading-relaxed">
                        {t("operationsSettings.trialHelp")}{" "}
                        {billingUsesShopify ? t("operationsSettings.shopifyAfterTrial") : t("operationsSettings.paidAfterTrial")}
                      </p>
                      <p className="text-xs text-gray-400 mt-2">
                        {t("operationsSettings.billingPlan", { plan: billingPlanLabel })}
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-2xl font-bold text-gray-900 mb-1">
                        {displayedPlan}
                      </p>
                      {subscriptionData?.subscription?.currentPeriodEnd && (
                        <p className="text-xs text-gray-400">
                          {t("operationsSettings.nextBilling", {
                            date: formatRegionalDate(new Date(subscriptionData.subscription.currentPeriodEnd), i18n.language, { dateStyle: "medium" }),
                          })}
                        </p>
                      )}
                    </>
                  )}
                  <div className="mt-auto pt-6 space-y-2">
                    {isInShopify &&
                      effectivePlan === "free" &&
                      !subscriptionData?.limits?.isInTrial && (
                      <Button 
                        className="w-full bg-green-600 hover:bg-green-700 text-white font-semibold"
                        onClick={() => shopifyBillingMutation.mutate()}
                        disabled={shopifyBillingMutation.isPending}
                        data-testid="button-shopify-choose-plan"
                      >
                        {shopifyBillingMutation.isPending ? (
                          <Loader2 className="h-4 w-4 animate-spin me-2" />
                        ) : (
                          <Zap className="h-4 w-4 me-2" />
                        )}
                        {t("operationsSettings.shopifyChoose")}
                      </Button>
                    )}
                    {!billingUsesShopify &&
                    effectivePlan === "free" &&
                    !activeProAiTrial ? (
                      <InAppProUpgradeButton
                        canStartInternalTrial={!!subscriptionData?.subscription?.canStartInternalTrial}
                        isShopify={false}
                        className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                        testId="button-settings-pro-upgrade"
                      />
                    ) : (
                    <Link
                      href={
                        billingUsesShopify
                          ? getUpgradeNavigationPath({ shopHint, isShopify: true })
                          : "/pricing"
                      }
                      className="w-full block"
                    >
                      <Button className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold">
                        <Zap className="h-4 w-4 me-2" />
                        {activeProAiTrial
                          ? t("operationsSettings.plansAfterTrial")
                          : t("operationsSettings.viewPlans")}
                      </Button>
                    </Link>
                    )}
                  </div>
                </div>

                <div className="p-5 bg-white rounded-xl border border-gray-200 flex flex-col h-full shadow-sm">
                  <div className="flex items-center gap-2 mb-3">
                    <CreditCard className="h-4 w-4 text-gray-400" />
                    <span className="text-xs text-gray-500 uppercase font-bold tracking-wider">{t("operationsSettings.portal")}</span>
                  </div>
                  <p className="text-base font-semibold text-gray-900 mb-1">{t("operationsSettings.manageSubscription")}</p>
                  <p className="text-xs text-gray-500 mb-4">{t("operationsSettings.managePayment")}</p>
                  
                  <div className="mt-auto pt-6">
                    {billingUsesShopify ? (
                      <Button
                        variant="outline"
                        className="w-full border-gray-200 hover:bg-gray-50 text-gray-700 font-semibold"
                        onClick={() => shopifyBillingMutation.mutate()}
                        disabled={shopifyBillingMutation.isPending}
                        data-testid="button-shopify-manage-plan"
                      >
                        {shopifyBillingMutation.isPending ? (
                          <Loader2 className="h-4 w-4 animate-spin me-2" />
                        ) : (
                          <ExternalLink className="h-4 w-4 me-2" />
                        )}
                        {t("operationsSettings.shopifyManage")}
                      </Button>
                    ) : !billingUsesShopify &&
                      subscriptionData?.subscription?.isPaidSubscriber ? (
                      <Button 
                        variant="outline" 
                        className="w-full border-gray-200 hover:bg-gray-50 text-gray-700 font-semibold"
                        onClick={() => portalMutation.mutate()} 
                        disabled={portalMutation.isPending}
                      >
                        {portalMutation.isPending ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <>
                            <ExternalLink className="h-4 w-4 me-2" />
                            {t("operationsSettings.manageStripe")}
                          </>
                        )}
                      </Button>
                    ) : (
                      <div className="w-full py-2.5 px-4 bg-gray-50 border border-gray-100 rounded-lg text-center text-xs text-gray-400 italic font-medium">
                        {t("operationsSettings.paidManagement")}
                      </div>
                    )}
                  </div>
                </div>
              </div>
              <div className="rounded-xl border border-emerald-100 bg-emerald-50/70 p-4 text-sm text-emerald-950">
                <p className="font-semibold">{t("operationsSettings.metaNoMarkup")}</p>
                <p className="mt-1 text-emerald-900/90">
                  {t("operationsSettings.metaFees")}
                </p>
                <p className="mt-1 text-xs text-emerald-800/80">
                  {t("operationsSettings.metaSeparate")}
                </p>
              </div>
              </div>
            )}
          </div>

          <BusinessProfileSettings />
          <MarketingSenderSetup />

          <OffersPaymentLinksSettings />

          {/* Danger Zone — last section */}
          <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-4 sm:p-5 shadow-none">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
              <div className="flex min-w-0 gap-3">
                <div
                  className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-gray-200/90 text-gray-500"
                  aria-hidden
                >
                  <AlertTriangle className="h-4 w-4" />
                </div>
                <div className="min-w-0 space-y-2">
                  <h2 className="text-sm font-semibold tracking-tight text-gray-800">{t("accountSettings.accountDeletion")}</h2>
                  <p className="text-sm leading-relaxed text-gray-600">
                    <Trans i18nKey="accountSettings.deleteHelp" components={{ privacy: (
                      <Link href="/privacy-policy" className="text-blue-600 underline underline-offset-2 hover:text-blue-700" />
                    ) }} />
                  </p>
                  <p className="text-xs leading-relaxed text-gray-500">
                    {t("accountSettings.deleteImpact")}
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="destructive"
                className="w-full shrink-0 sm:w-auto"
                onClick={() => {
                  setDeleteConfirmText("");
                  setDeleteAccountOpen(true);
                }}
                data-testid="button-delete-account"
              >
                {t("accountSettings.deleteAccount")}
              </Button>
            </div>
          </div>

          <Dialog
            open={deleteAccountOpen}
            onOpenChange={(open) => {
              setDeleteAccountOpen(open);
              if (!open) setDeleteConfirmText("");
            }}
          >
            <DialogContent dir={i18n.dir()} className="max-h-[min(92dvh,44rem)] w-[calc(100%-1.5rem)] gap-0 overflow-y-auto border-gray-200 p-5 sm:max-w-lg sm:p-6">
              <DialogHeader className="space-y-0 pb-0 text-start sm:text-start">
                <DialogTitle>{t("accountSettings.deleteAccount")}</DialogTitle>
                <DialogDescription asChild>
                  <div className="space-y-4 pt-3 text-sm text-gray-600">
                    <p className="leading-relaxed">
                      <Trans i18nKey="accountSettings.deleteDialog" components={{ privacy: (
                      <Link href="/privacy-policy" className="text-blue-600 underline underline-offset-2 hover:text-blue-700" />
                    ) }} />
                  </p>
                    <p className="leading-relaxed pb-1">
                      {t("accountSettings.deleteRetention")}
                    </p>
                    <p className="leading-relaxed text-gray-800">{t("accountSettings.deleteIrreversible")}</p>
                  </div>
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-2 pt-6">
                <Label htmlFor="delete-account-confirm" className="text-sm text-gray-800">
                  {t("accountSettings.deleteConfirm")}
                </Label>
                <Input
                  id="delete-account-confirm"
                  autoComplete="off"
                  placeholder="DELETE"
                  dir="ltr"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  className="font-mono"
                  data-testid="input-delete-account-confirm"
                />
              </div>
              <DialogFooter className="mt-6 flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full sm:w-auto"
                  onClick={() => setDeleteAccountOpen(false)}
                  disabled={deleteAccountMutation.isPending}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  className="w-full sm:w-auto"
                  disabled={deleteConfirmText !== "DELETE" || deleteAccountMutation.isPending}
                  onClick={() => deleteAccountMutation.mutate()}
                  data-testid="button-delete-account-confirm"
                >
                  {deleteAccountMutation.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      {t("accountSettings.submitting")}
                    </>
                  ) : (
                    t("accountSettings.deleteAccount")
                  )}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {sessionAligned && user?.canUseMobileDiagnostics === true && (
            <section aria-labelledby="advanced-diagnostics-heading">
              <h2 id="advanced-diagnostics-heading" className="mb-3 text-lg font-bold">
                {t("mobileDiagnostics.advanced")}
              </h2>
              <MobileDiagnosticsSettings />
            </section>
          )}

        </div>
      </div>
      
      <UpgradeModal open={upgradeModalOpen} onOpenChange={setUpgradeModalOpen} reason={upgradeReason} currentPlan={subscriptionData?.limits?.plan} />
      <ConnectTwilioWizard open={connectTwilioOpen} onOpenChange={setConnectTwilioOpen} />
      <ConnectMetaWizard open={connectMetaOpen} onOpenChange={setConnectMetaOpen} />
      </div>
    </SettingsErrorBoundary>
  );
}
