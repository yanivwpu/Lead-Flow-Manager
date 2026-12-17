import { SmsSetup } from "./SmsSetup";
import { Trans, useTranslation } from "react-i18next";
import { integrationDisplay } from "@/lib/integrationDisplay";
import { useState, useEffect } from "react";
import { useLocation, useSearch } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  MessageCircle,
  Smartphone,
  Globe,
  CheckCircle2,
  XCircle,
  Loader2,
  Copy,
  Check,
  AlertCircle,
  Eye,
  EyeOff,
  Trash2,
  ChevronDown,
  ChevronRight,
  Zap,
  Webhook,
  ArrowLeft,
  ExternalLink,
  FlaskConical,
  Mail,
  RefreshCw,
} from "lucide-react";
import { ConnectMetaWizard } from "@/components/ConnectMetaWizard";
import { ConnectWhatsAppHub } from "@/components/ConnectWhatsAppHub";
import { ConnectTwilioWizard } from "@/components/ConnectTwilioWizard";
import { ConnectMetaFbIgWizard } from "@/components/ConnectMetaFbIgWizard";
import { trackGmailConnected, trackWhatsappConnected } from "@/lib/ga4Events";
import { useAuth } from "@/lib/auth-context";
import type { SettingsChannelProvider } from "@/lib/settingsChannelsNavigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  parseGmailOAuthReturn,
  shouldOpenEmailModalFromOAuthReturn,
  stripGmailOAuthCallbackParams,
} from "@/lib/gmailOAuthReturn";
import {
  gmailVerificationCancelHelpToast,
  readGmailGoogleVerificationPending,
  shouldShowGmailVerificationCancelHelp,
  shouldShowGmailVerificationGuidance,
} from "@/lib/gmailGoogleVerification";
import { GmailVerificationGuidance } from "@/components/GmailVerificationGuidance";
import { isEmailMailboxUiConnected } from "@shared/emailMailboxAvailability";
import { sanitizeWhatsappCustomerFacingError } from "@shared/whatsappEmbeddedSignupFailures";
import { withUserQueryScope } from "@/lib/accountQueryScope";
import { buildWebchatScriptSnippet } from "@shared/webchatWidgetSnippet";
import { widgetSurfaceStatus, type WebchatProductionReadiness } from "@shared/webchatWidgetSettings";

type UnifiedPillKind = "connected" | "needs_attention" | "not_connected" | "test_number" | "error" | "loading";

type Channel = 'whatsapp' | 'instagram' | 'facebook' | 'sms' | 'webchat' | 'telegram' | 'tiktok' | 'email';

type ChannelWithBrandLogo = Exclude<Channel, 'webchat' | 'email'>;

const CHANNEL_BRAND: Record<
  ChannelWithBrandLogo,
  { logoSrc: string; logoBgClass: string; label: string }
> = {
  whatsapp: { logoSrc: '/logos/whatsapp.svg', logoBgClass: 'bg-[#25D366]', label: 'WhatsApp' },
  instagram: { logoSrc: '/logos/instagram.svg', logoBgClass: 'bg-[#FF0069]', label: 'Instagram' },
  facebook: { logoSrc: '/logos/facebook.svg', logoBgClass: 'bg-[#0866FF]', label: 'Facebook Messenger' },
  sms: { logoSrc: '/logos/sms.svg', logoBgClass: 'bg-gray-100', label: 'SMS' },
  telegram: { logoSrc: '/logos/telegram.svg', logoBgClass: 'bg-[#26A5E4]', label: 'Telegram' },
  tiktok: { logoSrc: '/logos/tiktok.svg', logoBgClass: 'bg-black', label: 'TikTok' },
};

function ChannelBrandIcon({
  channel,
  className,
}: {
  channel: ChannelWithBrandLogo;
  className?: string;
}) {
  const b = CHANNEL_BRAND[channel];
  /** Simple Icons paths are dark; invert on saturated brand tiles (SMS stays dark on gray). */
  const lightGlyph =
    channel === 'whatsapp' ||
    channel === 'instagram' ||
    channel === 'facebook' ||
    channel === 'telegram' ||
    channel === 'tiktok';
  return (
    <div
      className={cn(
        'w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0',
        b.logoBgClass,
        className
      )}
    >
      <img
        src={b.logoSrc}
        alt={b.label}
        className={cn('w-6 h-6 object-contain', lightGlyph && 'brightness-0 invert')}
      />
    </div>
  );
}

interface ChannelSetting {
  id: string;
  channel: string;
  isEnabled: boolean | null;
  isConnected: boolean | null;
  config: any;
  fallbackEnabled: boolean | null;
  fallbackPriority: number | null;
}

interface Integration {
  id: string;
  type: string;
  name: string;
  isActive: boolean;
  config: any;
  userId?: string;
}

const CHANNEL_CONFIG: Record<Channel, {
  color: string;
  label: string;
  description: string;
  isMessaging: boolean;
}> = {
  whatsapp: {
    color: '#25D366',
    label: 'WhatsApp',
    description: 'Primary messaging channel',
    isMessaging: true,
  },
  instagram: {
    color: '#FF0069',
    label: 'Instagram',
    description: 'Route Instagram DMs into the unified inbox',
    isMessaging: true,
  },
  facebook: {
    color: '#0866FF',
    label: 'Facebook Messenger',
    description: 'Route Page messages into the unified inbox',
    isMessaging: true,
  },
  sms: {
    color: '#6B7280',
    label: 'SMS',
    description: 'Text messages via Twilio',
    isMessaging: true,
  },
  webchat: {
    color: '#3B82F6',
    label: 'Web Chat',
    description: "Website Chat Widget for your unified Inbox",
    isMessaging: true,
  },
  telegram: {
    color: '#26A5E4',
    label: 'Telegram',
    description: 'Connect your Telegram bot',
    isMessaging: true,
  },
  tiktok: {
    color: '#000000',
    label: 'TikTok',
    description: 'Lead intake only (not messaging)',
    isMessaging: false,
  },
  email: {
    color: '#EA4335',
    label: 'Email',
    description: 'Connect Gmail / Google Workspace for inbox sync and replies',
    isMessaging: true,
  },
};

function ChannelStatusPill({ kind, label }: { kind: UnifiedPillKind; label?: string }) {
  const { t } = useTranslation();
  const text =
    label ??
    {
      connected: "Connected",
      needs_attention: "Needs attention",
      not_connected: "Not connected",
      test_number: "Test number",
      error: "Error",
      loading: "Loading…",
    }[kind];

  const cls =
    kind === "connected"
      ? "bg-emerald-100 text-emerald-800 border-emerald-200"
      : kind === "needs_attention"
        ? "bg-amber-100 text-amber-900 border-amber-200"
        : kind === "test_number"
          ? "bg-amber-100 text-amber-900 border-amber-200"
          : kind === "error"
            ? "bg-red-100 text-red-800 border-red-200"
            : kind === "loading"
              ? "bg-slate-100 text-slate-600 border-slate-200"
              : "bg-slate-100 text-slate-600 border-slate-200";

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-[10px] font-medium border px-2 py-0.5 rounded-full shrink-0",
        cls
      )}
    >
      {kind === "connected" && <CheckCircle2 className="h-2.5 w-2.5" />}
      {kind === "loading" && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
      {(kind === "needs_attention" || kind === "test_number") && <AlertCircle className="h-2.5 w-2.5" />}
      {kind === "error" && <XCircle className="h-2.5 w-2.5" />}
      {kind === "not_connected" && <XCircle className="h-2.5 w-2.5 text-slate-400" />}
      {integrationDisplay(t, text)}
    </span>
  );
}

export function ChannelSettings() {
  const { t, i18n } = useTranslation();
  const { user, sessionAligned } = useAuth();
  const [, setLocation] = useLocation();
  const searchString = useSearch();
  const queryClient = useQueryClient();
  const [configChannel, setConfigChannel] = useState<Channel | null>(null);
  const [whatsappEmbeddedInlineError, setWhatsappEmbeddedInlineError] = useState<string | null>(null);
  const [whatsappShowPostConnectHealth, setWhatsappShowPostConnectHealth] = useState(false);
  const [relinkBot,setRelinkBot]=useState(false);
  const [telegramToken, setTelegramToken] = useState("");
  const [telegramStep, setTelegramStep] = useState<1 | 2 | 3>(1);
  const [telegramError, setTelegramError] = useState<string | null>(null);
  const [telegramConnectResult, setTelegramConnectResult] = useState<{ username: string; botLink: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [tiktokMode, setTiktokMode] = useState<'select' | 'zapier' | 'webhook'>('select');
  const [tiktokWebhookExpanded, setTiktokWebhookExpanded] = useState(false);
  const [tiktokCopied, setTiktokCopied] = useState(false);
  const [tiktokTestLeadSent, setTiktokTestLeadSent] = useState(false);
  const [connectMetaOpen, setConnectMetaOpen] = useState(false);
  const [smsOpen,setSmsOpen]=useState(false);
  const [connectTwilioOpen, setConnectTwilioOpen] = useState(false);
  const [connectFbIgConfig, setConnectFbIgConfig] = useState<{
    channel: 'facebook' | 'instagram';
    initialStage?: 'idle' | 'page_select';
    attemptId?: string;
  } | null>(null);
  useEffect(()=>{
    const url=new URL(window.location.href);
    const status=url.searchParams.get("igDirect");
    if(!status)return;
    url.searchParams.delete("igDirect");
    window.history.replaceState(window.history.state,"",url);
    toast({title:status === "success" ? t("igLogin.success") :
                status === "permissions" ? t("igLogin.permissions") :
                status === "identity" ? t("igLogin.identity") :
                status === "conflict" ? t("igLogin.conflict") :
                status === "professional" ? t("igLogin.professional") :
                status === "subscription" ? t("igLogin.subscription") : t("igLogin.restart"),variant:status==="success"?"default":"destructive"});
    void queryClient.invalidateQueries({queryKey:["/api/channels"]});
  },[]);
  const [manageFbIgChannel, setManageFbIgChannel] = useState<'facebook' | 'instagram' | null>(null);
  const [showManageToken, setShowManageToken] = useState(false);
  const [resubscribeResult, setResubscribeResult] = useState<{ success: boolean; message: string } | null>(null);
  const [manageCopiedUrl, setManageCopiedUrl] = useState(false);
  const [manageCopiedToken, setManageCopiedToken] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);

  const { data: emailStatus, isLoading: emailStatusLoading } = useQuery<{
    connected: boolean;
    mailbox: {
      id: string;
      emailAddress: string;
      displayName: string | null;
      syncStatus: string;
      syncError: string | null;
      lastSyncAt: string | null;
      syncProgressCurrent: number;
      syncProgressTotal: number;
      bootstrapInProgress?: boolean;
      syncMode?: string | null;
      syncModeLabel?: string | null;
      watchStatus?: string | null;
    } | null;
    redirectUri?: string;
  }>({
    queryKey: withUserQueryScope(["/api/integrations/email/status"], user?.id),
    enabled: !!user?.id && sessionAligned,
    staleTime: 15_000,
    refetchInterval: (q) => {
      const mb = q.state.data?.mailbox;
      const st = mb?.syncStatus;
      if (st === "syncing" || st === "connecting") return 4_000;
      if (mb?.bootstrapInProgress || Number(mb?.syncProgressTotal) === -1) return 4_000;
      return false;
    },
  });

  // Detect OAuth callback: ?meta_oauth=ready&channel=facebook|instagram
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthStatus = params.get("meta_oauth");
    const oauthChannel = params.get("channel") as 'facebook' | 'instagram' | null;

    if (!oauthStatus) return;

    // Strip OAuth params from URL without triggering a navigation
    const cleanUrl = window.location.pathname;
    window.history.replaceState({}, "", cleanUrl);

    if (oauthStatus === "ready" && (oauthChannel === "facebook" || oauthChannel === "instagram")) {
      // Open the wizard in page_select stage — pages are stored in server session
      setConnectFbIgConfig({ channel: oauthChannel, initialStage: "page_select", attemptId: params.get("attempt") ?? undefined });
    } else if (oauthStatus === "denied") {
      toast({
        title: t("integrationSettings.permissionDenied"),
        description: t("integrationSettings.facebookDenied"),
        variant: "destructive",
      });
    } else if (oauthStatus === "error") {
      toast({
        title: t("integrationSettings.connectionFailed"),
        description: t("integrationSettings.tryAgain"),
        variant: "destructive",
      });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Gmail OAuth return: consume callback params once, toast, strip URL (keep section=channels). */
  useEffect(() => {
    const oauthReturn = parseGmailOAuthReturn(searchString);
    if (oauthReturn.kind === "none") return;

    if (oauthReturn.kind === "success") {
      toast({
        title: t("integrationSettings.gmailConnected"),
        description: t("integrationSettings.mailboxSyncing"),
      });
      void queryClient.invalidateQueries({ queryKey: ["/api/integrations/email/status"] });
      // GA4: gmail_connected — OAuth callback success (mailbox id survives before user hydrates)
      trackGmailConnected({ userId: user?.id || oauthReturn.mailbox || "gmail" });
    } else if (
      shouldShowGmailVerificationCancelHelp({
        verificationPending: readGmailGoogleVerificationPending(),
        errorCategory: oauthReturn.errorCategory,
        errorDetail: oauthReturn.errorDetail,
      })
    ) {
      const help = gmailVerificationCancelHelpToast();
      toast({
        title: help.title,
        description: help.description,
      });
    } else {
      toast({
        title: t("integrationSettings.gmailFailed"),
        description: oauthReturn.errorCategory === "insufficient_permissions"
          ? t("integrationSettings.gmailPermissionRequired")
          : t("integrationSettings.tryAgain"),
        variant: "destructive",
      });
    }

    if (shouldOpenEmailModalFromOAuthReturn(oauthReturn)) {
      setConfigChannel("email");
    }

    const cleaned = stripGmailOAuthCallbackParams(searchString);
    window.history.replaceState({}, "", `${window.location.pathname}${cleaned}`);
  }, [searchString, queryClient, user?.id]);

  /** Deep link: ?section=channels&provider=whatsapp|instagram|facebook|email (legacy: tab=channels) */
  useEffect(() => {
    const params = new URLSearchParams(searchString);
    const sectionOk =
      params.get("section") === "channels" || params.get("tab") === "channels";
    if (!sectionOk) return;
    const raw = params.get("provider");
    if (raw !== "whatsapp" && raw !== "instagram" && raw !== "facebook" && raw !== "email") return;
    const provider = raw as SettingsChannelProvider;
    const scrollTimer = window.setTimeout(() => {
      const el = document.getElementById(`channel-card-${provider}`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.classList.add("ring-2", "ring-brand-green/90", "ring-offset-2", "rounded-lg");
      window.setTimeout(() => {
        el?.classList.remove("ring-2", "ring-brand-green/90", "ring-offset-2", "rounded-lg");
      }, 2600);
    }, 450);
    return () => clearTimeout(scrollTimer);
  }, [searchString]);

  useEffect(() => {
    const params = new URLSearchParams(searchString);
    const embedded = params.get("whatsapp_embedded");
    if (embedded === "success") {
      void (async () => {
        await queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
        await queryClient.invalidateQueries({ queryKey: ["/api/integrations/whatsapp/status"] });
        await queryClient.invalidateQueries({ queryKey: ["/api/channels"] });
        await queryClient.invalidateQueries({ queryKey: ["/api/integrations"] });
        let metaReady = false;
        for (let attempt = 0; attempt < 14; attempt++) {
          const res = await fetch("/api/integrations/whatsapp/status", { credentials: "include" });
          if (res.ok) {
            const s = await res.json();
            if (s.fullyReady && s.activeProvider === "meta") {
              metaReady = true;
              break;
            }
            if (
              s.activeProvider === "meta" &&
              s.meta?.connected &&
              (s.meta?.businessAccountId || s.meta?.phoneNumberId)
            ) {
              setWhatsappShowPostConnectHealth(true);
            }
          }
          await new Promise((r) => setTimeout(r, 450));
        }
        await queryClient.refetchQueries({ queryKey: ["/api/integrations/whatsapp/status"] });
        await queryClient.refetchQueries({ queryKey: ["/api/channels"] });
        if (metaReady) {
          toast({
            title: t("integrationSettings.whatsappConnected"),
            description: t("finalChannelUi.metaActive"),
          });
          // GA4: whatsapp_connected — embedded signup redirect success
          if (user?.id) trackWhatsappConnected({ userId: user.id, embeddedSignup: true });
        } else {
          setWhatsappShowPostConnectHealth(true);
          setConfigChannel("whatsapp");
          toast({
            title: t("finalChannelUi.waIncomplete"),
            description:
              t("finalChannelUi.waIncompleteHelp"),
            variant: "destructive",
          });
        }
      })();
      params.delete("whatsapp_embedded");
      params.delete("reason");
      const q = params.toString();
      window.history.replaceState({}, "", `${window.location.pathname}${q ? `?${q}` : ""}`);
    } else if (embedded === "error") {
      const reason = params.get("reason") || "Meta signup did not complete.";
      setWhatsappEmbeddedInlineError(reason);
      setConfigChannel("whatsapp");
      params.delete("whatsapp_embedded");
      params.delete("reason");
      const q = params.toString();
      window.history.replaceState({}, "", `${window.location.pathname}${q ? `?${q}` : ""}`);
    } else if (embedded === "pick") {
      setConfigChannel("whatsapp");
      setWhatsappShowPostConnectHealth(false);
      toast({
        title: t("finalChannelUi.waChoose"),
        description:
          t("finalChannelUi.waChooseHelp"),
      });
      params.delete("whatsapp_embedded");
      const q = params.toString();
      window.history.replaceState({}, "", `${window.location.pathname}${q ? `?${q}` : ""}`);
    }
  }, [searchString, queryClient]);

  const { data: channels = [], isLoading, isPending: channelsPending } = useQuery<ChannelSetting[]>({
    queryKey: withUserQueryScope(["/api/channels"], user?.id),
    enabled: !!user?.id && sessionAligned,
  });

  const checks = useQuery<Array<{channel:string;state:string}>>({
    queryKey: withUserQueryScope(["/api/channel-health"], user?.id),
    enabled: !!user?.id && sessionAligned,
    staleTime: 60000,
    retry: false,
  });
  const { data: tiktokLeadIngress, isLoading: tiktokLeadUrlLoading, isError: tiktokLeadUrlError } = useQuery<{ webhookUrl: string }>({
    queryKey: withUserQueryScope(["/api/integrations/tiktok/lead-url"], user?.id),
    enabled: configChannel === "tiktok" && !!user?.id,
  });
  const { data: widgetInstall } = useQuery<{
    widgetPublicId?: string;
    enabled?: boolean;
    allowedOrigins?: string[];
    allowAnyOrigin?: boolean;
    originDiagnostics?: { canPubliclyEmbed?: boolean; reason?: string };
    webchatReadiness?: WebchatProductionReadiness;
  }>({
    queryKey: withUserQueryScope(["/api/widget-settings"], user?.id),
    enabled: !!user?.id && sessionAligned,
  });
  const { data: telegramIngress } = useQuery<{ webhookUrl: string | null; secretConfigured?: boolean }>({
    queryKey: withUserQueryScope(["/api/integrations/telegram/webhook-url"], user?.id),
    enabled: configChannel === "telegram" && !!user?.id,
  });

  // TikTok: derived active state — must live AFTER channels is declared
  const isTiktokChannelActive = !!(channels.find(c => c.channel === 'tiktok')?.isConnected && channels.find(c => c.channel === 'tiktok')?.isEnabled);
  const isTiktokSetupMode = configChannel === 'tiktok' && (tiktokMode === 'zapier' || tiktokMode === 'webhook');

  // Poll channels every 4s while the user is on the Zapier or webhook setup screen
  useEffect(() => {
    if (!isTiktokSetupMode) return;
    const id = setInterval(() => {
      queryClient.invalidateQueries({ queryKey: ["/api/channels"] });
    }, 4000);
    return () => clearInterval(id);
  }, [isTiktokSetupMode, queryClient]);

  // Auto-transition to active view once the channel becomes active
  useEffect(() => {
    if (isTiktokSetupMode && isTiktokChannelActive) {
      setTiktokMode('select');
    }
  }, [isTiktokSetupMode, isTiktokChannelActive]);

  const { data: meStatus } = useQuery<{
    id: string;
    twilioConnected?: boolean;
    metaConnected?: boolean;
    whatsappProvider?: string;
  }>({
    queryKey: withUserQueryScope(["/api/auth/me"], user?.id),
    enabled: !!user?.id && sessionAligned,
  });

  const { data: waIntegrationStatus } = useQuery<{
    activeProvider: string;
    fullyReady?: boolean;
    setupIncomplete?: boolean;
    phoneRegistrationRequired?: boolean;
    whatsappConnectedReason: "twilio" | "meta" | "none";
    metaPersistedButTwilioSelected?: boolean;
    twilio: { connected: boolean };
    meta: {
      connected: boolean;
      fullyReady?: boolean;
      phoneNumberId: string | null;
      businessAccountId: string | null;
      integrationStatus?: string;
      phoneRegistrationRequired?: boolean;
      connectedToMetaTestNumber?: boolean;
      metaTestNumberWarning?: string | null;
      webhookSignatureHealth?: string;
      webhookHealth?: string;
      webhookSubscribed?: boolean;
      lastErrorMessage?: string | null;
    };
  }>({
    queryKey: withUserQueryScope(["/api/integrations/whatsapp/status"], user?.id),
    enabled: !!user?.id && sessionAligned,
    staleTime: 15_000,
  });

  const { data: integrations = [], isPending: integrationsPending } = useQuery<Integration[]>({
    queryKey: withUserQueryScope(["/api/integrations"], user?.id),
    enabled: !!user?.id && sessionAligned,
  });

  const { data: metaWebhookConfig } = useQuery<{
    webhookUrl: string;
    facebook: { isConnected: boolean; verifyTokenConfigured?: boolean; pageName?: string | null; pageId?: string | null };
    instagram: { isConnected: boolean; verifyTokenConfigured?: boolean; pageName?: string | null; pageId?: string | null; duplicateWorkspaceConnection?: boolean };
  }>({
    queryKey: withUserQueryScope(["/api/integrations/meta-webhook-config"], user?.id),
    enabled: !!user?.id && sessionAligned,
  });

  const updateChannelMutation = useMutation({
    mutationFn: async ({ channel, data }: { channel: Channel; data: any }) => {
      const res = await fetch(`/api/channels/${channel}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error("Failed to update channel");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/channels"] });
      toast({ title: t("integrationSettings.channelUpdated") });
    },
  });

  const switchProviderMutation = useMutation({
    mutationFn: async (provider: 'twilio' | 'meta') => {
      const res = await fetch("/api/user/whatsapp-provider", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ provider }),
      });
      if (!res.ok) throw new Error("Failed to switch provider");
      return res.json();
    },
    onSuccess: (_, provider) => {
      queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
      toast({ title: `Switched to ${provider === 'meta' ? 'Meta' : 'Twilio'} WhatsApp` });
      setConfigChannel(null);
    },
  });

  const disconnectFbIgMutation = useMutation({
    mutationFn: async (
      payload: { channel: "facebook" } | { channel: "instagram"; integrationId: string },
    ) => {
      if (payload.channel === "facebook") {
        const res = await fetch("/api/integrations/facebook/disconnect", {
          method: "POST",
          credentials: "include",
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(typeof data.error === "string" ? data.error : "Failed to disconnect");
        }
        return data;
      }
      const res = await fetch(`/api/integrations/${payload.integrationId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to disconnect");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/integrations"] });
      queryClient.invalidateQueries({ queryKey: ["/api/channels"] });
      queryClient.invalidateQueries({ queryKey: ["/api/integrations/meta-webhook-config"] });
      setManageFbIgChannel(null);
      toast({ title: t("integrationSettings.disconnected") });
    },
    onError: () => {
      toast({ title: t("integrationSettings.error"), description: t("integrationSettings.disconnectFailed"), variant: "destructive" });
    },
  });

  const resubscribeMutation = useMutation({
    mutationFn: async (channel: "facebook" | "instagram") => {
      console.info("[Integrations] Refresh Webhook Subscription — request", { channel });
      let res: Response;
      try {
        res = await fetch("/api/integrations/meta/resubscribe", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channel }),
        });
      } catch (networkErr: unknown) {
        const msg = networkErr instanceof Error ? networkErr.message : String(networkErr);
        console.error("[Integrations] meta/resubscribe network error", { channel, message: msg });
        throw new Error(`Network error: ${msg}`);
      }

      const raw = await res.text();
      let data: { error?: string; resubscribed?: boolean; message?: string } = {};
      try {
        data = raw ? JSON.parse(raw) : {};
      } catch {
        console.error("[Integrations] meta/resubscribe non-JSON response", {
          channel,
          status: res.status,
          snippet: raw.slice(0, 200),
        });
        throw new Error(`Invalid response (${res.status}). Is the API reachable?`);
      }

      if (!res.ok) {
        console.error("[Integrations] meta/resubscribe HTTP error", {
          channel,
          status: res.status,
          error: data.error,
        });
        throw new Error(data.error || `Request failed (${res.status})`);
      }

      console.info("[Integrations] meta/resubscribe OK", {
        channel,
        resubscribed: data.resubscribed,
      });
      return data;
    },
    onSuccess: (data) => {
      setResubscribeResult({ success: !!data.resubscribed, message: data.message || "" });
    },
    onError: (err: unknown) => {
      const message =
        err instanceof Error ? err.message : "Failed to refresh webhook subscription.";
      console.error("[Integrations] meta/resubscribe mutation error", message);
      setResubscribeResult({ success: false, message });
    },
  });

  const getChannelStatus = (channel: Channel): 'connected' | 'pending' | 'disconnected' => {
    const setting = channels.find(c => c.channel === channel);
    const ownedIntegrations = integrations.filter((i) => {
      if (!user?.id) return false;
      if (typeof i.userId === "string" && i.userId.length > 0) return i.userId === user.id;
      return true;
    });

    if (channel === 'whatsapp') {
      if (waIntegrationStatus?.fullyReady && waIntegrationStatus.activeProvider === 'meta') return 'connected';
      if (waIntegrationStatus?.setupIncomplete || (meStatus?.whatsappProvider === 'meta' && meStatus?.metaConnected)) {
        return 'pending';
      }
      if (meStatus?.twilioConnected && waIntegrationStatus?.activeProvider === 'twilio') return 'connected';
      return 'disconnected';
    }

    if (channel === 'sms') {
      return setting?.isConnected && (setting.config as any)?.sender ? 'connected' : 'disconnected';
    }

    // For Facebook/Instagram: credentials may be saved (integration exists) but
    // webhook not yet confirmed — show a "pending" state.
    if (channel === 'facebook' || channel === 'instagram') {
      if (setting?.isConnected) return 'connected';
      const integrationType = channel === 'facebook' ? 'meta_facebook' : 'meta_instagram';
      const hasIntegration = ownedIntegrations.some(i => i.type === integrationType);
      if (hasIntegration) return 'pending';
      return 'disconnected';
    }

    return setting?.isConnected ? 'connected' : 'disconnected';
  };

  const connectTelegramMutation = useMutation({
    mutationFn: async (token: string) => {
      const res = await fetch("/api/integrations/telegram/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ botToken: token }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Connection could not be completed");
      return data as { username: string; firstName: string; botLink: string };
    },
    onSuccess: (data) => {
      setRelinkBot(false);setTelegramToken("");
      setTelegramConnectResult({ username: data.username, botLink: data.botLink });
      setTelegramError(null);
      queryClient.invalidateQueries({ queryKey: ["/api/channels"] });
      toast({ title: t("integrationSettings.telegramConnectedAs", { name: data.username }) });
    },
    onError: (err:Error) => {
      setTelegramError(err.message === "invalid_bot" ? t("providerSetup.invalid_bot") :
                err.message === "bot_conflict" ? t("providerSetup.bot_conflict") :
                err.message === "webhook_conflict" ? t("providerSetup.webhook_conflict") : t("providerSetup.unavailable"));
    },
  });

  const resetTelegramDialog = () => {
    setRelinkBot(false);
    setTelegramStep(1);
    setTelegramToken("");
    setTelegramError(null);
    setTelegramConnectResult(null);
  };

  const sendTestLeadMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/integrations/tiktok/test-lead", {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to send test lead");
      return res.json();
    },
    onSuccess: () => {
      setTiktokTestLeadSent(true);
      queryClient.invalidateQueries({ queryKey: ["/api/channels"] });
      toast({title:t("providerSetup.sample")});
    },
    onError: (err: Error) => {
      toast({ title: t("channelGuide.failed"), variant: "destructive" });
    },
  });

  const resetTiktokDialog = () => {
    setTiktokMode('select');
    setTiktokWebhookExpanded(false);
    setTiktokCopied(false);
    setTiktokTestLeadSent(false);
  };

  const copyText = (text: string, setFn: (v: boolean) => void) => {
    navigator.clipboard.writeText(text);
    setFn(true);
    setTimeout(() => setFn(false), 2000);
  };

  const copyWebhookUrl = (url: string) => copyText(url, setCopied);
  const webhookBaseUrl = window.location.origin;

  const handleFbIgConnectClick = (channel: 'facebook' | 'instagram') => {
    setConnectFbIgConfig({ channel, initialStage: 'idle' });
  };

  const handleFbIgSettingsClick = (channel: 'facebook' | 'instagram') => {
    setShowManageToken(false);
    setManageCopiedUrl(false);
    setManageCopiedToken(false);
    setManageFbIgChannel(channel);
  };

  const manageChannelData = manageFbIgChannel === 'facebook'
    ? metaWebhookConfig?.facebook
    : metaWebhookConfig?.instagram;

  const manageIntegration = integrations.find(
    i =>
      i.type === (manageFbIgChannel === 'facebook' ? 'meta_facebook' : 'meta_instagram') &&
      (!i.userId || i.userId === user?.id),
  );

  type CardAction = "connect" | "manage" | "reconnect" | "setup";

  const resolveUnifiedChannelRow = (
    channel: Channel
  ): {
    pill: UnifiedPillKind;
    pillLabel?: string;
    subline: string;
    warning?: string;
    footerHint?: string;
    action: CardAction | null;
    actionLabel: string;
    onAction: () => void;
    cardClass: string;
    showReceiveToggle: boolean;
  } => {
    const config = CHANNEL_CONFIG[channel];
    const baseNeutral = "bg-gray-50/50 border-gray-100";
    const baseOk = "bg-gray-50 border-gray-200";
    const baseAmber = "bg-amber-50/60 border-amber-200";
    const baseErr = "bg-red-50/50 border-red-200";

    if (channel === "webchat") {
      const surface = widgetSurfaceStatus(widgetInstall?.webchatReadiness ?? {
        requestedEnabled: false,
        hasOriginPrerequisite: false,
        effectivePublic: false,
        reason: "disabled",
      });
      const openWidget = () => setLocation("/app/widget");
      return {
        pill: surface.channelPill,
        pillLabel: surface.widgetStatusLabel,
        subline: surface.channelSubline,
        action: "manage",
        actionLabel: "Manage",
        onAction: openWidget,
        cardClass: surface.channelPill === "connected" ? baseOk : surface.channelPill === "needs_attention" ? baseAmber : baseNeutral,
        showReceiveToggle: false,
      };
    }

    if (channel === "whatsapp") {
      if (waIntegrationStatus === undefined) {
        return {
          pill: "loading",
          subline: config.description,
          action: "manage",
          actionLabel: "Manage",
          onAction: () => setConfigChannel("whatsapp"),
          cardClass: baseNeutral,
          showReceiveToggle: false,
        };
      }
      const wa = waIntegrationStatus;
      const meta = wa.meta;
      const sigHealth = meta?.webhookSignatureHealth ?? meta?.webhookHealth;
      const metaRoute =
        wa.activeProvider === "meta" && !!meta?.connected;
      const metaFullyReady =
        !(
          wa.phoneRegistrationRequired === true ||
          meta?.phoneRegistrationRequired === true ||
          meta?.integrationStatus === "needs_phone_registration"
        ) && (wa.fullyReady === true || meta?.fullyReady === true);
      const phoneRegistrationRequired =
        wa.phoneRegistrationRequired === true ||
        meta?.phoneRegistrationRequired === true ||
        meta?.integrationStatus === "needs_phone_registration";
      const twilioRoute =
        wa.activeProvider === "twilio" && !!wa.twilio?.connected;

      if (wa.metaPersistedButTwilioSelected) {
        return {
          pill: "needs_attention",
          subline: "Meta connection saved. Review WhatsApp routing before going live.",
          warning:
            "Open Manage to finish selecting the WhatsApp connection you want to use.",
          action: "manage",
          actionLabel: "Manage",
          onAction: () => setConfigChannel("whatsapp"),
          cardClass: baseAmber,
          showReceiveToggle: false,
        };
      }

      if (metaRoute && phoneRegistrationRequired) {
        return {
          pill: "needs_attention",
          pillLabel: "Phone registration required",
          subline: "Enter a WhatsApp PIN to finish Cloud API setup",
          warning:
            sanitizeWhatsappCustomerFacingError(
              meta?.lastErrorMessage || "",
              "Open Manage and register the phone with a six-digit PIN. Messaging stays disabled until Meta marks the number CONNECTED.",
            ),
          footerHint: "Do not reconnect Embedded Signup unless registration fails with an expired token.",
          action: "manage",
          actionLabel: "Register phone",
          onAction: () => setConfigChannel("whatsapp"),
          cardClass: baseAmber,
          showReceiveToggle: false,
        };
      }

      if (metaRoute && meta?.connectedToMetaTestNumber && metaFullyReady) {
        return {
          pill: "test_number",
          pillLabel: "Test number",
          subline: "Connected to Meta test number — ready for testing only.",
          warning:
            "Add a production WhatsApp number in Meta Business Manager and reconnect before messaging real customers.",
          action: "manage",
          actionLabel: "Manage",
          onAction: () => setConfigChannel("whatsapp"),
          cardClass: baseAmber,
          showReceiveToggle: false,
        };
      }

      if (metaRoute) {
        if (!metaFullyReady) {
          return {
            pill: "needs_attention",
            pillLabel: "Finishing setup",
            subline: "WhatsApp saved — finishing messaging setup",
            warning:
              sanitizeWhatsappCustomerFacingError(
                meta?.lastErrorMessage || "",
                "Open Manage to check progress or tap Check again. You usually do not need to reconnect.",
              ),
            footerHint: "Messaging stays disabled until setup finishes.",
            action: "manage",
            actionLabel: "Manage",
            onAction: () => setConfigChannel("whatsapp"),
            cardClass: baseAmber,
            showReceiveToggle: false,
          };
        }
        if (meta?.integrationStatus === "failed") {
          return {
            pill: "needs_attention",
            subline: "WhatsApp connected",
            warning: "WhatsApp needs attention. Open Manage to review or reconnect.",
            action: "manage",
            actionLabel: "Manage",
            onAction: () => setConfigChannel("whatsapp"),
            cardClass: baseErr,
            showReceiveToggle: false,
          };
        }
        const needsAttention =
          meta?.integrationStatus === "needs_attention" ||
          sigHealth === "needs_app_secret" ||
          meta?.webhookSubscribed === false;
        if (needsAttention) {
          return {
            pill: "needs_attention",
            subline: "WhatsApp connected",
            footerHint:
              "Open Manage to review the connection and finish any remaining setup.",
            action: "manage",
            actionLabel: "Manage",
            onAction: () => setConfigChannel("whatsapp"),
            cardClass: baseAmber,
            showReceiveToggle: false,
          };
        }
        return {
          pill: "connected",
          subline: "WhatsApp connected",
          action: "manage",
          actionLabel: "Manage",
          onAction: () => setConfigChannel("whatsapp"),
          cardClass: baseOk,
          showReceiveToggle: false,
        };
      }

      if (twilioRoute) {
        return {
          pill: "connected",
          subline: "Connected via Twilio",
          action: "manage",
          actionLabel: "Manage",
          onAction: () => setConfigChannel("whatsapp"),
          cardClass: baseOk,
          showReceiveToggle: false,
        };
      }

      return {
        pill: "not_connected",
        subline: config.description,
        action: "connect",
        actionLabel: "Connect",
        onAction: () => setConfigChannel("whatsapp"),
        cardClass: baseNeutral,
        showReceiveToggle: false,
      };
    }

    if (channel === "facebook" || channel === "instagram") {
      const setting = channels.find((c) => c.channel === channel);
      const st = getChannelStatus(channel);
      const savedPage = setting?.config?.pageName as string | undefined;
      if (st === "connected") {
        if (channel === "instagram" && metaWebhookConfig?.instagram?.duplicateWorkspaceConnection) {
          return {
            pill: "needs_attention",
            pillLabel: t("connectionState.account_conflict"),
            subline: savedPage ? t("integrationSettings.accountDisplay", { name: savedPage }) : config.description,
            warning: t("channelGuide.conflict"),
            action: "manage",
            actionLabel: t("channelGuide.manage"),
            onAction: () => handleFbIgSettingsClick(channel),
            cardClass: baseAmber,
            showReceiveToggle: false,
          };
        }
        return {
          pill: "connected",
          subline: savedPage
            ? channel === "facebook" ? t("integrationSettings.pageDisplay", { name: savedPage }) : t("integrationSettings.accountDisplay", { name: savedPage })
            : config.description,
          footerHint: "New inbound messages only — chat history isn’t imported.",
          action: "manage",
          actionLabel: "Manage",
          onAction: () => handleFbIgSettingsClick(channel),
          cardClass: baseOk,
          showReceiveToggle: false,
        };
      }
      if (st === "pending") {
        return {
          pill: "needs_attention",
          subline:
            channel === "instagram"
              ? "Instagram needs a quick Meta permission or account linkage check."
              : "Facebook needs a quick Page access or permission check.",
          action: "reconnect",
          actionLabel: "Reconnect",
          onAction: () => handleFbIgConnectClick(channel),
          cardClass: baseAmber,
          showReceiveToggle: false,
        };
      }
      return {
        pill: "not_connected",
        subline: config.description,
        action: "connect",
        actionLabel: "Connect",
        onAction: () => handleFbIgConnectClick(channel),
        cardClass: baseNeutral,
        showReceiveToggle: false,
      };
    }

    if (channel === "sms") {
      if (getChannelStatus("sms")==="connected") {
        return {
          pill: "connected",
          subline: t("smsSetup.help"),
          action: "manage",
          actionLabel: "Manage",
          onAction: () => setSmsOpen(true),
          cardClass: baseOk,
          showReceiveToggle: false,
        };
      }
      return {
        pill: "not_connected",
        subline: config.description,
        action: "setup",
        actionLabel: t("integrationSettings.connect"),
        onAction: () => setSmsOpen(true),
        cardClass: baseNeutral,
        showReceiveToggle: false,
      };
    }

    /* telegram, tiktok — simplified unified row */
    const st = getChannelStatus(channel);
    if (channel === "telegram") {
      if (st === "connected") {
        return {
          pill: "connected",
          subline: config.description,
          action: "manage",
          actionLabel: "Manage",
          onAction: () => setConfigChannel("telegram"),
          cardClass: baseOk,
          showReceiveToggle: false,
        };
      }
      return {
        pill: "not_connected",
        subline: config.description,
        action: "connect",
        actionLabel: "Connect",
        onAction: () => setConfigChannel("telegram"),
        cardClass: baseNeutral,
        showReceiveToggle: false,
      };
    }
    if (channel === "tiktok") {
      if (st === "connected") {
        return {
          pill: "connected",
          subline: config.description,
          action: "manage",
          actionLabel: "Manage",
          onAction: () => setConfigChannel("tiktok"),
          cardClass: baseOk,
          showReceiveToggle: false,
        };
      }
      return {
        pill: "not_connected",
        subline: config.description,
        action: "connect",
        actionLabel: "Connect",
        onAction: () => setConfigChannel("tiktok"),
        cardClass: baseNeutral,
        showReceiveToggle: false,
      };
    }

    if (channel === "email") {
      const mb = emailStatus?.mailbox;
      const syncStatus = mb?.syncStatus || "disconnected";
      if (emailStatusLoading) {
        return {
          pill: "loading",
          subline: "Checking Gmail connection…",
          action: "manage",
          actionLabel: "Open",
          onAction: () => setConfigChannel("email"),
          cardClass: baseNeutral,
          showReceiveToggle: false,
        };
      }
      if (isEmailMailboxUiConnected(syncStatus)) {
        const bootstraping =
          !!mb?.bootstrapInProgress || Number(mb?.syncProgressTotal) === -1;
        const syncHint = bootstraping
          ? ` · ${t("integrationSettings.importingRecent")}`
          : mb?.syncModeLabel
            ? ` · ${mb.syncModeLabel}`
            : "";
        return {
          pill: "connected",
          pillLabel: "Connected",
          subline: mb?.emailAddress
            ? `${mb.emailAddress}${syncHint}`
            : config.description,
          action: "manage",
          actionLabel: "Manage",
          onAction: () => setConfigChannel("email"),
          cardClass: baseOk,
          showReceiveToggle: false,
        };
      }
      if (syncStatus === "needs_reconnect" || syncStatus === "error") {
        return {
          pill: "needs_attention",
          subline: t("integrationSettings.gmailReconnect"),
          action: "reconnect",
          actionLabel: "Reconnect",
          onAction: () => setConfigChannel("email"),
          cardClass: baseNeutral,
          showReceiveToggle: false,
        };
      }
      return {
        pill: "not_connected",
        subline: config.description,
        action: "connect",
        actionLabel: "Connect Gmail",
        onAction: () => setConfigChannel("email"),
        cardClass: baseNeutral,
        showReceiveToggle: false,
      };
    }

    return {
      pill: "not_connected",
      subline: config.description,
      action: "connect",
      actionLabel: "Connect",
      onAction: () => setConfigChannel(channel),
      cardClass: baseNeutral,
      showReceiveToggle: false,
    };
  };

  if (!sessionAligned || isLoading || channelsPending || integrationsPending) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
      </div>
    );
  }

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 sm:p-6 shadow-sm">
      <div className="flex items-center gap-3 mb-4 sm:mb-6">
        <div className="h-9 w-9 sm:h-10 sm:w-10 bg-emerald-50 rounded-lg flex items-center justify-center flex-shrink-0">
          <MessageCircle className="h-4 w-4 sm:h-5 sm:w-5 text-emerald-600" />
        </div>
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-bold text-gray-900">{t("integrationSettings.channels")}</h2>
          <p className="text-xs sm:text-sm text-gray-500">{t("integrationSettings.channelsHelp")}</p>
          <Button type="button" variant="outline" size="sm" disabled={checks.isFetching} onClick={()=>void checks.refetch()}>{t("connectionState.check")}</Button>
        </div>
      </div>

      <div className="space-y-3">
        {(Object.keys(CHANNEL_CONFIG) as Channel[])
          .map((channel) => {
            const config = CHANNEL_CONFIG[channel];
            const row = resolveUnifiedChannelRow(channel);
            // A malformed health response cannot establish a working connection.
            const state = Array.isArray(checks.data)
              ? checks.data.find(c => c?.channel === channel)?.state
              : undefined;
            if (channel !== "webchat" && row.pill === "connected" && state !== "connected") {
              row.pill = checks.isFetching ? "loading" : "needs_attention";
              row.pillLabel = state === "disconnected" ? t("connectionState.disconnected") :
                state === "authorization_pending" ? t("connectionState.authorization_pending") :
                state === "setup_incomplete" ? t("connectionState.setup_incomplete") :
                state === "needs_attention" ? t("connectionState.needs_attention") :
                state === "account_conflict" ? t("connectionState.account_conflict") :
                state === "provider_restricted" ? t("connectionState.provider_restricted") : t("connectionState.temporarily_unavailable");
            }

            return (
              <div
                key={channel}
                id={`channel-card-${channel}`}
                className={cn(
                  "flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-3 sm:p-4 rounded-lg border transition-colors",
                  row.cardClass
                )}
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  {channel === "email" ? (
                    <div className="w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0 bg-[#EA4335]">
                      <Mail className="w-5 h-5 text-white" />
                    </div>
                  ) : channel === "webchat" ? (
                    <div
                      className="w-10 h-10 flex items-center justify-center rounded-lg flex-shrink-0"
                      style={{ backgroundColor: CHANNEL_CONFIG.webchat.color }}
                    >
                      <MessageCircle className="w-5 h-5 text-white" data-testid="icon-webchat-neutral" />
                    </div>
                  ) : (
                    <ChannelBrandIcon channel={channel as ChannelWithBrandLogo} className="shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 gap-y-1.5">
                      <span className="font-medium text-gray-900">{integrationDisplay(t, config.label)}</span>
                      <ChannelStatusPill kind={row.pill} label={row.pillLabel} />
                      {channel === "webchat" ? (
                        <span className="sr-only" data-testid="text-webchat-effective-status">
                          {integrationDisplay(t, row.pillLabel || row.subline)}
                        </span>
                      ) : null}
                      {!config.isMessaging && (
                        <span className="text-[10px] bg-amber-100 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full font-medium">
                          {t("integrationSettings.leadIntake")}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-600 mt-1.5 leading-snug">{integrationDisplay(t, row.subline)}</p>
                    {row.warning ? (
                      <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-2 py-1.5 mt-2 leading-snug">
                        {integrationDisplay(t, row.warning)}
                      </p>
                    ) : null}
                    {row.footerHint ? (
                      <p className="text-[10px] text-gray-400 mt-1.5 leading-snug">{integrationDisplay(t, row.footerHint)}</p>
                    ) : null}
                  </div>
                </div>

                <div className="flex items-center justify-end sm:justify-start gap-2 flex-shrink-0 sm:ps-2">
                  {row.action ? (
                    <Button
                      type="button"
                      variant={row.action === "reconnect" ? "default" : "outline"}
                      size="sm"
                      className={cn(
                        "text-xs shrink-0 min-w-[7.5rem]",
                        row.action === "reconnect" && "bg-amber-600 hover:bg-amber-700 text-white border-amber-600"
                      )}
                      data-testid={
                        channel === "whatsapp"
                          ? "button-setup-whatsapp"
                          : channel === "sms"
                            ? "button-setup-sms"
                            : channel === "facebook" || channel === "instagram"
                              ? `button-${row.action === "manage" ? "manage" : row.action}-${channel}`
                              : `button-connect-${channel}`
                      }
                      onClick={row.onAction}
                    >
                      {integrationDisplay(t, row.actionLabel)}
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })}
      </div>

      {/* Facebook / Instagram — OAuth connect wizard */}
      {connectFbIgConfig && (
        <ConnectMetaFbIgWizard
          open={!!connectFbIgConfig}
          onOpenChange={(v) => { if (!v) setConnectFbIgConfig(null); }}
          channel={connectFbIgConfig.channel}
          initialStage={connectFbIgConfig.initialStage}
          attemptId={connectFbIgConfig.attemptId}
          existingInstagramAccountId={
            connectFbIgConfig.channel === "instagram"
              ? ((channels.find(c=>c.channel==="instagram")?.config as any)?.instagramAccountId ?? undefined)
              : undefined
          }
        />
      )}

      {/* Facebook / Instagram — manage dialog (already connected) */}
      <Dialog
        open={!!manageFbIgChannel}
        onOpenChange={(v) => { if (!v) { setManageFbIgChannel(null); setResubscribeResult(null); } }}
      >
        <DialogContent dir={i18n.dir()} className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <ChannelBrandIcon
                channel={manageFbIgChannel === 'facebook' ? 'facebook' : 'instagram'}
              />
              <div>
                <DialogTitle>
                  {t("integrationSettings.channelSettings", { channel: manageFbIgChannel === "facebook" ? "Facebook Messenger" : "Instagram" })}
                </DialogTitle>
                <p className="text-xs text-gray-500 mt-0.5">{t("integrationSettings.connectionSettings")}</p>
              </div>
            </div>
          </DialogHeader>

          <div className="space-y-5 py-2">
            <div className="flex items-center gap-2 p-3 bg-emerald-50 border border-emerald-200 rounded-lg">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 flex-shrink-0" />
              <div>
                <p className="text-sm text-emerald-800 font-medium">
                  {manageFbIgChannel === 'facebook' ? 'Facebook Messenger' : 'Instagram'} is connected
                </p>
                {manageChannelData?.pageName && (
                  <p className="text-xs text-emerald-700 mt-0.5">{manageChannelData.pageName}</p>
                )}
              </div>
            </div>

            <div className="p-3 bg-gray-50 rounded-lg text-xs text-gray-600 space-y-1">
              <p className="font-medium text-gray-700">{t("integrationSettings.newInbound")}</p>
              <p>{t("integrationSettings.historyHelp")}</p>
            </div>

            {!(manageFbIgChannel==="instagram"&&(channels.find(c=>c.channel==="instagram")?.config as any)?.method==="instagram_login")&&<div className="pt-1 border-t space-y-2">
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => {
                  setResubscribeResult(null);
                  resubscribeMutation.mutate(manageFbIgChannel!);
                }}
                disabled={resubscribeMutation.isPending}
                data-testid="button-refresh-webhook"
              >
                {resubscribeMutation.isPending
                  ? <><Loader2 className="h-4 w-4 animate-spin me-2" />{t("integrationSettings.checking")}</>
                  : t("finalChannelUi.metaRefresh")
                }
              </Button>
              {resubscribeResult && (
                <div className={`p-2 rounded text-xs ${resubscribeResult.success ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-red-50 text-red-800 border border-red-200'}`}>
                  {resubscribeResult.message}
                </div>
              )}
              <p className="text-[11px] text-gray-400 text-center">
                {t("finalChannelUi.metaRefreshHelp")}
              </p>
            </div>}

            <div className="pt-1 border-t space-y-2">
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => {
                  setManageFbIgChannel(null);
                  handleFbIgConnectClick(manageFbIgChannel!);
                }}
                data-testid="button-reconnect-meta"
              >
                {t("finalChannelUi.reconnectWith", { provider: manageFbIgChannel === "facebook" ? "Facebook" : "Instagram" })}
              </Button>
              <p className="text-[11px] text-gray-400 text-center">
                {manageFbIgChannel === "facebook" ? t("finalChannelUi.reconnectPage") : t("finalChannelUi.reconnectInstagram")}
              </p>
            </div>

            <div className="pt-2 border-t space-y-2">
              <p className="text-xs font-semibold text-red-600">{t("finalChannelUi.danger")}</p>
              <Button
                variant="outline"
                size="sm"
                className="w-full text-red-600 border-red-200 hover:bg-red-50"
                onClick={() => {
                  if (!manageFbIgChannel) return;
                  if (manageFbIgChannel === "facebook") {
                    disconnectFbIgMutation.mutate({ channel: "facebook" });
                  } else if (manageIntegration) {
                    disconnectFbIgMutation.mutate({
                      channel: "instagram",
                      integrationId: manageIntegration.id,
                    });
                  }
                }}
                disabled={
                  disconnectFbIgMutation.isPending ||
                  (manageFbIgChannel === "instagram" &&
                    (!manageIntegration || (manageIntegration.userId != null && manageIntegration.userId !== user?.id)))
                }
                data-testid={`button-disconnect-${manageFbIgChannel}`}
              >
                {disconnectFbIgMutation.isPending
                  ? <Loader2 className="h-4 w-4 animate-spin mr-1" />
                  : <Trash2 className="h-4 w-4 mr-1" />
                }
                {t("finalChannelUi.disconnectProvider", { provider: manageFbIgChannel === "facebook" ? "Facebook Messenger" : "Instagram" })}
              </Button>
              {!manageIntegration && manageFbIgChannel === "instagram" && (
                <p className="text-[11px] text-gray-500 text-center">
                  Disconnect is temporarily unavailable because the integration record is missing in <code className="text-[10px] bg-gray-100 px-1 rounded">/api/integrations</code>.
                  {t("finalChannelUi.metaMissingRow")}
                </p>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* WhatsApp — Meta Embedded Signup + Twilio */}
      <Dialog open={configChannel === 'whatsapp'} onOpenChange={() => setConfigChannel(null)}>
        <DialogContent dir={i18n.dir()} className="max-w-lg md:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ChannelBrandIcon channel="whatsapp" />
              {t("whatsappSettings.connect")}
            </DialogTitle>
          </DialogHeader>
          {whatsappEmbeddedInlineError && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800">
              {whatsappEmbeddedInlineError}
            </div>
          )}
          <ConnectWhatsAppHub
            showPostConnectHealth={whatsappShowPostConnectHealth}
            onClose={() => {
              setConfigChannel(null);
              setWhatsappShowPostConnectHealth(false);
            }}
            onOpenTwilio={() => {
              setConfigChannel(null);
              setConnectTwilioOpen(true);
            }}
            onOpenManualMeta={() => {
              setConfigChannel(null);
              setConnectMetaOpen(true);
            }}
          />
        </DialogContent>
      </Dialog>

      <ConnectMetaWizard open={connectMetaOpen} onOpenChange={setConnectMetaOpen} />
      <ConnectTwilioWizard open={connectTwilioOpen} onOpenChange={setConnectTwilioOpen} />

      {smsOpen&&<SmsSetup current={(channels.find(c=>c.channel==="sms")?.config as any)?.sender} close={()=>{
        setSmsOpen(false);queryClient.invalidateQueries({queryKey:["/api/channels"]});void checks.refetch();
      }}/>}
      {/* Telegram */}
      {(() => {
        const telegramChannel = channels.find(c => c.channel === 'telegram');
        const existingUsername = (telegramChannel?.config as any)?.botUsername as string | undefined;
        const isAlreadyConnected = telegramChannel?.isConnected && existingUsername;
        const activeResult = relinkBot ? null : telegramConnectResult ?? (isAlreadyConnected ? { username: existingUsername!, botLink: `https://t.me/${existingUsername}` } : null);

        return (
          <Dialog
            open={configChannel === 'telegram'}
            onOpenChange={(open) => {
              if (!open) {
                setConfigChannel(null);
                resetTelegramDialog();
              }
            }}
          >
            <DialogContent dir={i18n.dir()} className="max-w-sm">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <ChannelBrandIcon channel="telegram" />
                  {activeResult ? t("finalChannelUi.telegramConnected") : t("finalChannelUi.telegramConnect")}
                </DialogTitle>
              </DialogHeader>

              {/* ── Already / just connected ── */}
              {activeResult ? (
                <div className="space-y-4 mt-2">
                  <div className="flex items-center gap-3 p-3 rounded-lg bg-green-50 border border-green-200">
                    <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0" />
                    <div>
                      <p className="text-sm font-medium text-green-800">{t("integrationSettings.connectedSuccess")}</p>
                      <p className="text-sm text-green-700">@{activeResult.username}</p>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={() => window.open(activeResult.botLink, '_blank')}
                    data-testid="button-open-telegram-bot"
                  >
                    Open @{activeResult.username}
                  </Button>
                  {telegramIngress?.webhookUrl ? (
                    <div className="space-y-1" data-testid="section-telegram-webhook-url">
                      <p className="text-xs font-medium text-gray-700">{t("integrationSettings.webhookUrl")}</p>
                      <Input
                        readOnly
                        value={telegramIngress.webhookUrl}
                        className="text-xs font-mono bg-gray-50"
                        data-testid="input-telegram-webhook-url"
                      />
                      <p className="text-[11px] text-gray-500">
                        {t("finalChannelUi.telegramSecret")}
                        {t("providerSetup.rotate")}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-amber-800">
                      {t("finalChannelUi.telegramReconnect")}
                    </p>
                  )}
                  <Button
                    variant="ghost"
                    className="w-full text-sm text-gray-500"
                    onClick={() => {
                      resetTelegramDialog();setRelinkBot(true);
                    }}
                    data-testid="button-reconnect-telegram"
                  >
                    {t("providerSetup.relink")}
                  </Button>
                  <Button variant="outline" onClick={async()=>{
                    const r=await fetch("/api/integrations/telegram/disconnect",{method:"POST"});
                    if(!r.ok){toast({title:t("integrationSettings.disconnectFailed"),variant:"destructive"});return}
                    queryClient.invalidateQueries({queryKey:["/api/channels"]});
                    resetTelegramDialog();setConfigChannel(null);
                  }}>{t("integrationSettings.disconnect")}</Button>
                </div>
              ) : (
                <div className="mt-2">
                  {/* Step indicators */}
                  <div className="flex items-center gap-2 mb-5">
                    {[1, 2, 3].map((s) => (
                      <div key={s} className="flex items-center gap-2">
                        <div className={cn(
                          "w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold",
                          telegramStep === s
                            ? "bg-blue-600 text-white"
                            : telegramStep > s
                            ? "bg-green-500 text-white"
                            : "bg-gray-200 text-gray-500"
                        )}>
                          {telegramStep > s ? <Check className="h-3 w-3" /> : s}
                        </div>
                        {s < 3 && <div className={cn("flex-1 h-px w-8", telegramStep > s ? "bg-green-400" : "bg-gray-200")} />}
                      </div>
                    ))}
                  </div>

                  {/* Step 1: BotFather instructions */}
                  {telegramStep === 1 && (
                    <div className="space-y-4">
                      <div>
                        <p className="text-sm font-medium text-gray-900 mb-1">{t("integrationSettings.telegramCreate")}</p>
                        <p className="text-sm text-gray-500">
                          {t("finalChannelUi.telegramIntro")}
                        </p>
                      </div>
                      <ol className="space-y-2 text-sm text-gray-600">
                        <li className="flex gap-2"><span className="font-semibold text-gray-800 shrink-0">1.</span> {t("finalChannelUi.openBotFatherIn")}</li>
                        <li className="flex gap-2"><span className="font-semibold text-gray-800 shrink-0">2.</span> <span><Trans i18nKey="finalChannelUi.telegramCommand" values={{ commandText: "/newbot" }} components={{ command: <code dir="ltr" className="bg-gray-100 px-1 rounded text-xs" /> }} /></span></li>
                        <li className="flex gap-2"><span className="font-semibold text-gray-800 shrink-0">3.</span> {t("finalChannelUi.copyBotToken")}</li>
                      </ol>
                      <Button
                        className="w-full"
                        onClick={() => window.open('https://t.me/BotFather', '_blank')}
                        data-testid="button-open-botfather"
                        style={{ backgroundColor: CHANNEL_CONFIG.telegram.color }}
                      >
                        {t("finalChannelUi.openBotFather")}
                      </Button>
                      <Button
                        variant="outline"
                        className="w-full"
                        onClick={() => setTelegramStep(2)}
                        data-testid="button-telegram-step1-next"
                      >
                        {t("finalChannelUi.hasBotToken")}
                      </Button>
                    </div>
                  )}

                  {/* Step 2: Token input */}
                  {telegramStep === 2 && (
                    <div className="space-y-4">
                      <div>
                        <p className="text-sm font-medium text-gray-900 mb-1">{t("integrationSettings.telegramToken")}</p>
                        <p className="text-sm text-gray-500 mb-3">
                          {t("finalChannelUi.telegramExample")}{" "}<span dir="ltr" className="font-mono text-xs bg-gray-100 px-1 rounded">123456:ABC-DEF...</span>
                        </p>
                        <Input
                          placeholder="123456789:ABCdefGHIjklMNOpqrsTUVwxyz"
                          value={telegramToken}
                          onChange={(e) => { setTelegramToken(e.target.value); setTelegramError(null); }}
                          autoFocus
                          dir="ltr"
                          data-testid="input-telegram-token"
                        />
                        {telegramError && (
                          <p className="text-xs text-red-600 mt-2 flex items-center gap-1">
                            <AlertCircle className="h-3 w-3 shrink-0" />
                            {telegramError}
                          </p>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          className="flex-1"
                          onClick={() => { setTelegramStep(1); setTelegramError(null); }}
                          data-testid="button-telegram-step2-back"
                        >
                          {t("finalChannelUi.telegramBack")}
                        </Button>
                        <Button
                          className="flex-1"
                          disabled={!telegramToken.trim()}
                          onClick={() => setTelegramStep(3)}
                          data-testid="button-telegram-step2-next"
                        >
                          {t("finalChannelUi.telegramNext")}
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Step 3: Confirm & connect */}
                  {telegramStep === 3 && (
                    <div className="space-y-4">
                      <div>
                        <p className="text-sm font-medium text-gray-900 mb-1">{t("integrationSettings.telegramReady")}</p>
                        <p className="text-sm text-gray-500">
                          {t("finalChannelUi.telegramVerify")}
                        </p>
                      </div>
                      <div className="bg-gray-50 rounded-lg p-3 text-xs text-gray-600 space-y-1">
                        <p>✓ {t("finalChannelUi.telegramValidate")}</p>
                        <p>✓ {t("finalChannelUi.telegramConfigure")}</p>
                        <p>✓ {t("finalChannelUi.telegramReceive")}</p>
                      </div>
                      {telegramError && (
                        <p className="text-xs text-red-600 flex items-center gap-1">
                          <AlertCircle className="h-3 w-3 shrink-0" />
                          {telegramError}
                        </p>
                      )}
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          className="flex-1"
                          onClick={() => { setTelegramStep(2); setTelegramError(null); }}
                          disabled={connectTelegramMutation.isPending}
                          data-testid="button-telegram-step3-back"
                        >
                          {t("finalChannelUi.telegramBack")}
                        </Button>
                        <Button
                          className="flex-1"
                          onClick={() => connectTelegramMutation.mutate(telegramToken)}
                          disabled={connectTelegramMutation.isPending}
                          data-testid="button-connect-telegram"
                          style={{ backgroundColor: CHANNEL_CONFIG.telegram.color }}
                        >
                          {connectTelegramMutation.isPending ? (
                            <><Loader2 className="h-4 w-4 animate-spin me-2" />{t("integrationSettings.connecting")}</>
                          ) : (
                            "Connect Bot"
                          )}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </DialogContent>
          </Dialog>
        );
      })()}

      {/* Web Chat */}
      <Dialog open={configChannel === 'webchat'} onOpenChange={() => setConfigChannel(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Globe className="h-5 w-5" style={{ color: CHANNEL_CONFIG.webchat.color }} />
              {t("finalChannelUi.widgetTitle")}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-4">
            <div>
              <Label>{t("integrationSettings.embed")}</Label>
              <p className="text-xs text-gray-500 mb-2">{t("integrationSettings.embedHelp")}</p>
              <div className="bg-gray-900 text-gray-100 p-3 rounded-lg text-xs font-mono overflow-x-auto" data-testid="text-webchat-embed">
                {widgetInstall?.widgetPublicId
                  ? buildWebchatScriptSnippet({
                      baseUrl: webhookBaseUrl,
                      widgetPublicId: widgetInstall.widgetPublicId,
                    })
                  : "Loading widget ID…"}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                disabled={!widgetInstall?.widgetPublicId}
                onClick={() => {
                  if (!widgetInstall?.widgetPublicId) return;
                  copyWebhookUrl(
                    buildWebchatScriptSnippet({
                      baseUrl: webhookBaseUrl,
                      widgetPublicId: widgetInstall.widgetPublicId,
                    }),
                  );
                }}
                data-testid="button-copy-webchat-code"
              >
                {copied ? <Check className="h-4 w-4 mr-1" /> : <Copy className="h-4 w-4 mr-1" />}
                Copy Code
              </Button>
            </div>
            <p className="text-xs text-gray-500">
              {t("channelGuide.install")}
            </p>
            <p className="text-xs text-gray-600">{t("pricingPage.compare.websiteChatQuotaNote")}</p>
            <Button
              className="w-full"
              onClick={() => {
                setConfigChannel(null);
                setLocation("/app/widget");
              }}
              data-testid="button-enable-webchat"
            >
              {t("finalChannelUi.openWidget")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* TikTok */}
      {(() => {
        const tiktokChannel = channels.find(c => c.channel === 'tiktok');
        const isAlreadyEnabled = tiktokChannel?.isConnected && tiktokChannel?.isEnabled;
        const webhookUrl = tiktokLeadIngress?.webhookUrl || "";

        const TiktokWebhookRow = () => (
          <div className="space-y-1">
            <p className="text-xs font-medium text-gray-700">{t("finalChannelUi.tiktokWhere")}</p>
            {tiktokLeadUrlLoading ? (
              <p className="text-xs text-gray-500" data-testid="text-tiktok-webhook-loading">{t("finalChannelUi.tiktokLoading")}</p>
            ) : tiktokLeadUrlError || !webhookUrl ? (
              <p className="text-xs text-red-600" data-testid="text-tiktok-webhook-error">
                {t("finalChannelUi.tiktokUrlError")}
              </p>
            ) : (
            <div className="flex gap-2">
              <Input
                readOnly
                dir="ltr" value={webhookUrl}
                className="text-xs font-mono bg-gray-50"
                data-testid="input-tiktok-webhook-url"
              />
              <Button
                variant="outline"
                size="icon"
                onClick={() => copyText(webhookUrl, setTiktokCopied)}
                data-testid="button-copy-tiktok-webhook"
              >
                {tiktokCopied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
              </Button>
            </div>
            )}
          </div>
        );

        const TestLeadButton = () => (
          <Button
            variant="outline"
            size="sm"
            className="gap-2"
            onClick={() => sendTestLeadMutation.mutate()}
            disabled={sendTestLeadMutation.isPending}
            data-testid="button-tiktok-test-lead"
          >
            {sendTestLeadMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : tiktokTestLeadSent ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />
            ) : (
              <FlaskConical className="h-3.5 w-3.5" />
            )}
            {tiktokTestLeadSent ? t("channelGuide.sent") : t("channelGuide.sample")}
          </Button>
        );

        return (
          <Dialog
            open={configChannel === 'tiktok'}
            onOpenChange={(open) => {
              if (!open) { setConfigChannel(null); resetTiktokDialog(); }
            }}
          >
            <DialogContent dir={i18n.dir()} className="max-w-sm">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <ChannelBrandIcon channel="tiktok" />
                  {t("finalChannelUi.tiktokCapture")}
                </DialogTitle>
              </DialogHeader>

              {/* ── Already active: success view ── */}
              {isAlreadyEnabled && tiktokMode === 'select' ? (
                <div className="space-y-4 mt-2">
                  <div className="flex items-center gap-3 p-3 rounded-lg bg-green-50 border border-green-200">
                    <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0" />
                    <div>
                      <p className="text-sm font-medium text-green-800">{t("channelGuide.intake")}</p>
                      <p className="text-xs text-green-700">{t("finalChannelUi.tiktokLeadHelp")}</p>
                    </div>
                  </div>
                  <TiktokWebhookRow />
                  <div className="flex items-center justify-between">
                    <TestLeadButton />
                    <button
                      className="text-xs text-gray-400 hover:text-gray-600 underline"
                      onClick={() => {
                        if(!window.confirm(t("providerSetup.rotateLead")))return;
                        updateChannelMutation.mutate({ channel: 'tiktok', data: { isConnected: false, isEnabled: false } },{onSuccess:()=>queryClient.invalidateQueries({queryKey:["/api/integrations/tiktok/lead-url"]})});
                        setTiktokMode('select');
                      }}
                      data-testid="button-tiktok-reconfigure"
                    >
                      {t("finalChannelUi.tiktokReconfigure")}
                    </button>
                  </div>
                </div>

              /* ── Mode select ── */
              ) : tiktokMode === 'select' ? (
                <div className="space-y-3 mt-2">
                  <p className="text-sm text-gray-500">
                    {t("finalChannelUi.tiktokChoose")}
                  </p>
                  <button
                    className="w-full text-left p-4 rounded-xl border-2 border-blue-200 bg-blue-50 hover:border-blue-400 hover:bg-blue-100 transition-colors group"
                    onClick={() => setTiktokMode('zapier')}
                    data-testid="button-tiktok-select-zapier"
                  >
                    <div className="flex items-start gap-3">
                      <Zap className="h-5 w-5 text-blue-600 mt-0.5 shrink-0" />
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-gray-900">{t("finalChannelUi.zapier")}</span>
                          <span className="text-xs bg-blue-600 text-white px-1.5 py-0.5 rounded-full">{t("finalChannelUi.recommended")}</span>
                        </div>
                        <p className="text-xs text-gray-500 mt-0.5">{t("finalChannelUi.zapierHelp")}</p>
                      </div>
                    </div>
                  </button>
                  <button
                    className="w-full text-left p-4 rounded-xl border border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50 transition-colors"
                    onClick={() => setTiktokMode('webhook')}
                    data-testid="button-tiktok-select-webhook"
                  >
                    <div className="flex items-start gap-3">
                      <Globe className="h-5 w-5 text-gray-500 mt-0.5 shrink-0" />
                      <div>
                        <span className="text-sm font-medium text-gray-900">{t("finalChannelUi.directWebhook")}</span>
                        <p className="text-xs text-gray-500 mt-0.5">{t("finalChannelUi.directWebhookHelp")}</p>
                      </div>
                    </div>
                  </button>
                </div>

              /* ── Zapier flow ── */
              ) : tiktokMode === 'zapier' ? (
                <div className="space-y-4 mt-2">
                  <button
                    className="flex items-center gap-1 text-xs text-gray-500 hover:text-gray-700"
                    onClick={() => setTiktokMode('select')}
                  >
                    <ArrowLeft className="h-3 w-3" /> Back
                  </button>

                  <div>
                    <p className="text-sm font-medium text-gray-900 mb-3">{t("finalChannelUi.zapSetup")}</p>
                    <ol className="space-y-3">
                      {[
                        { n: 1, text: 'Open the Zap template below and click "Use this Zap"' },
                        { n: 2, text: "Connect your TikTok account when prompted" },
                        { n: 3, text: "Use this URL in Zapier to send leads into WhachatCRM:" },
                      ].map(({ n, text }) => (
                        <li key={n} className="flex gap-3 text-sm text-gray-600">
                          <span className="flex-shrink-0 w-5 h-5 rounded-full bg-gray-100 text-gray-700 text-xs flex items-center justify-center font-semibold">{n}</span>
                          <span>{text}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                  <TiktokWebhookRow />
                  <Button
                    className="w-full gap-2"
                    onClick={() => window.open('https://zapier.com/apps/tiktok-lead-generation/integrations/webhooks', '_blank')}
                    data-testid="button-open-zap-template"
                  >
                    <ExternalLink className="h-4 w-4" />
                    {t("finalChannelUi.tiktokZap")}
                  </Button>

                  {/* Waiting indicator — activates automatically on first lead */}
                  <div className="flex items-center justify-between pt-2 border-t border-gray-100">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse shrink-0" />
                      <span className="text-xs text-gray-500">{t("finalChannelUi.firstLead")}</span>
                    </div>
                    <TestLeadButton />
                  </div>
                </div>

              /* ── Webhook flow ── */
              ) : tiktokMode === 'webhook' ? (
                <div className="space-y-4 mt-2">
                  <button
                    className="flex items-center gap-1 text-xs text-gray-500 hover:text-gray-700"
                    onClick={() => setTiktokMode('select')}
                  >
                    <ArrowLeft className="h-3 w-3" /> Back
                  </button>
                  <TiktokWebhookRow />

                  {/* Collapsible JSON format */}
                  <button
                    className="flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-700 w-full"
                    onClick={() => setTiktokWebhookExpanded(v => !v)}
                    data-testid="button-tiktok-toggle-json"
                  >
                    {tiktokWebhookExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    {t("finalChannelUi.tiktokJson")}
                  </button>
                  {tiktokWebhookExpanded && (
                    <div className="bg-gray-900 text-gray-100 p-3 rounded-lg text-xs font-mono overflow-x-auto">
{`{
  "name": "Lead Name",
  "phone": "+1234567890",
  "email": "lead@example.com",
  "source": "tiktok_ad"
}`}
                    </div>
                  )}

                  {/* Waiting indicator — activates automatically on first lead */}
                  <div className="flex items-center justify-between pt-2 border-t border-gray-100">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse shrink-0" />
                      <span className="text-xs text-gray-500">{t("finalChannelUi.firstLead")}</span>
                    </div>
                    <TestLeadButton />
                  </div>
                </div>
              ) : null}
            </DialogContent>
          </Dialog>
        );
      })()}

      <Dialog open={configChannel === "email"} onOpenChange={(open) => !open && setConfigChannel(null)}>
        <DialogContent
          className={cn(
            "max-h-[90vh] overflow-y-auto",
            shouldShowGmailVerificationGuidance({
              verificationPending: readGmailGoogleVerificationPending(),
              gmailUiConnected: isEmailMailboxUiConnected(emailStatus?.mailbox?.syncStatus),
            })
              ? "sm:max-w-lg"
              : "sm:max-w-md",
          )}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <div className="w-9 h-9 flex items-center justify-center rounded-lg bg-[#EA4335]">
                <Mail className="w-4 h-4 text-white" />
              </div>
              {t("finalChannelUi.gmailTitle")}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-1">
            <p className="text-sm text-gray-600 leading-relaxed">
              {t("finalChannelUi.gmailHelp")}
            </p>
            {emailStatus?.mailbox ? (
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 space-y-1.5">
                <p className="text-sm font-medium text-gray-900">{emailStatus.mailbox.emailAddress}</p>
                <p className="text-xs text-gray-500 capitalize">
                  Status:{" "}
                  {emailStatus.mailbox.bootstrapInProgress ||
                  Number(emailStatus.mailbox.syncProgressTotal) === -1
                    ? "connected"
                    : emailStatus.mailbox.syncStatus.replace(/_/g, " ")}
                  {emailStatus.mailbox.lastSyncAt
                    ? ` · ${t("gmailRecovery.last")} ${new Date(emailStatus.mailbox.lastSyncAt).toLocaleString()}`
                    : ""}
                </p>
                {emailStatus.mailbox.syncModeLabel ? (
                  <p className="text-xs text-gray-500">{emailStatus.mailbox.syncModeLabel}</p>
                ) : null}
                {emailStatus.mailbox.bootstrapInProgress ||
                Number(emailStatus.mailbox.syncProgressTotal) === -1 ? (
                  <p className="text-xs text-amber-800">
                    {t("gmailRecovery.importing")}
                  </p>
                ) : emailStatus.mailbox.syncStatus === "connected" ? (
                  <div className="space-y-0.5">
                    <p className="text-xs text-gray-600">
                      {emailStatus.mailbox.syncProgressCurrent > 0
                        ? t("integrationSettings.recentImported")
                        : t("integrationSettings.gmailConnected")}
                    </p>
                    <p className="text-xs text-gray-500">{t("integrationSettings.gmailAutoSync")} {t("providerSetup.oneMailbox")}</p>
                  </div>
                ) : null}
                {emailStatus.mailbox.syncError ? (
                  <p className="text-xs text-red-700">{t("integrationSettings.syncFailed")}</p>
                ) : null}
              </div>
            ) : (
              <p className="text-xs text-gray-500">
                {t("finalChannelUi.gmailScopes")}
              </p>
            )}
            {shouldShowGmailVerificationGuidance({
              verificationPending: readGmailGoogleVerificationPending(),
              gmailUiConnected: isEmailMailboxUiConnected(emailStatus?.mailbox?.syncStatus),
            }) ? (
              <GmailVerificationGuidance />
            ) : null}
            <div className="flex flex-col gap-2">
              {!emailStatus?.mailbox ||
              emailStatus.mailbox.syncStatus === "disconnected" ||
              emailStatus.mailbox.syncStatus === "needs_reconnect" ||
              emailStatus.mailbox.syncStatus === "error" ? (
                <Button
                  disabled={emailBusy}
                  data-testid="button-connect-gmail"
                  onClick={async () => {
                    setEmailBusy(true);
                    try {
                      const res = await fetch("/api/integrations/email/gmail/auth-url", {
                        credentials: "include",
                      });
                      const json = await res.json();
                      if (!res.ok || !json.url) throw new Error(json.error || "Failed to start OAuth");
                      window.location.href = json.url;
                    } catch (err) {
                      toast({
                        title: t("gmailRecovery.failed"),
                        description: t("integrationSettings.tryAgain"),
                        variant: "destructive",
                      });
                      setEmailBusy(false);
                    }
                  }}
                >
                  {emailBusy ? <Loader2 className="h-4 w-4 animate-spin me-2" /> : null}
                  {emailStatus?.mailbox ? t("gmailRecovery.same") : t("integrationSettings.gmailConnect")}
                </Button>
              ) : (
                <>
                  <Button
                    variant="outline"
                    disabled={emailBusy || emailStatus.mailbox.syncStatus === "syncing"}
                    data-testid="button-sync-gmail"
                    onClick={async () => {
                      setEmailBusy(true);
                      try {
                        const res = await fetch("/api/integrations/email/sync", {
                          method: "POST",
                          credentials: "include",
                        });
                        const json = await res.json();
                        if (!res.ok) throw new Error(json.error || "Sync failed");
                        toast({ title: t("integrationSettings.syncStarted"), description: t("integrationSettings.mailSync") });
                        void queryClient.invalidateQueries({ queryKey: ["/api/integrations/email/status"] });
                      } catch (err) {
                        toast({
                          title: t("integrationSettings.syncFailed"),
                          description: t("integrationSettings.tryAgain"),
                          variant: "destructive",
                        });
                      } finally {
                        setEmailBusy(false);
                      }
                    }}
                  >
                    <RefreshCw className="h-4 w-4 me-2" />
                    {t("integrationSettings.syncNow")}
                  </Button>
                  <Button
                    variant="outline"
                    className="text-red-700 border-red-200 hover:bg-red-50"
                    disabled={emailBusy}
                    data-testid="button-disconnect-gmail"
                    onClick={async () => {
                      setEmailBusy(true);
                      try {
                        const res = await fetch("/api/integrations/email/disconnect", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          credentials: "include",
                          body: JSON.stringify({ mailboxId: emailStatus.mailbox?.id }),
                        });
                        const json = await res.json();
                        if (!res.ok) throw new Error(json.error || "Disconnect failed");
                        void queryClient.invalidateQueries({ queryKey: ["marketing-preview"] });
                        void queryClient.invalidateQueries({ queryKey: ["marketing-sender-profiles"] });
                        toast({ title: t("integrationSettings.gmailDisconnected") });
                        void queryClient.invalidateQueries({ queryKey: ["/api/integrations/email/status"] });
                      } catch (err) {
                        toast({
                          title: "Disconnect failed",
                          description: t("integrationSettings.tryAgain"),
                          variant: "destructive",
                        });
                      } finally {
                        setEmailBusy(false);
                      }
                    }}
                  >
                    {t("integrationSettings.disconnect")}
                  </Button>
                </>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
