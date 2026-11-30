import hebrewSalesPolicy from "@/content/legal/sales-payout.he.txt?raw";
import spanishSalesPolicy from "@/content/legal/sales-payout.es.txt?raw";
import { useTranslation } from "react-i18next";
import { LanguageSelector } from "@/components/LanguageSelector";
import { useState, useEffect, type ReactNode } from "react";
import { Link } from "wouter";
import { useQuery, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { 
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow 
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { 
  Calendar, DollarSign, CheckCircle, Clock, LogOut, Loader2, 
  User, Phone, Mail, ExternalLink, FileText, AlertCircle,
  Eye, EyeOff, ClipboardList, CircleHelp, XCircle, TrendingUp
} from "lucide-react";
import { NoIndexHelmet } from "@/components/NoIndexHelmet";
import { Textarea } from "@/components/ui/textarea";
import {
  SALESPERSON_AGREEMENT_TEXT,
  SALESPERSON_AGREEMENT_VERSION,
} from "@shared/salespersonAgreement";
import {
  SALES_CONVERSION_PAYOUT_DOLLARS,
  DEMO_BOOKING_STATUS,
  isDemoAwaitingAcceptance,
  isDemoAwaitingSchedule,
  isDemoUpcoming,
  isDemoCompleted,
  normalizeDemoBookingStatus,
} from "@shared/salesCompensation";
import { formatDemoScheduledDate, formatDemoScheduleDisplay } from "@shared/demoBookingDisplay";
import {
  computeAggregatePayoutTotals,
} from "@/lib/salesPayoutTotals";
import { useToast } from "@/hooks/use-toast";

const SETUP_PAYOUT_DEFAULT_DOLLARS = 50;

interface Demo {
  id: string;
  visitorName: string;
  visitorEmail: string;
  visitorPhone: string;
  scheduledDate: string | null;
  status: string;
  notes?: string;
  createdAt: string;
  source?: string;
  meetingLink?: string | null;
}

interface Stats {
  totalEarnings: string;
  totalConversions?: number;
  defaultTaskPayoutDollars?: number;
  effectiveTaskPayoutDollars?: number;
  hasCustomTaskPayout?: boolean;
  conversionPayoutsTotal?: string;
  demoConversionBonusesTotal?: string;
  setupTaskPayoutsTotal?: string;
}

interface Conversion {
  id: string;
  bookingId: string;
  amount: string;
  paid: boolean;
  paidAt?: string;
  payoutEligible?: boolean;
  eligibilityNotes?: string;
  conversionDate?: string;
  demoDate?: string;
  createdAt: string;
}

interface SetupTaskRow {
  id: string;
  userId: string;
  templateId: string;
  salespersonId: string | null;
  submissionId: string | null;
  status: string;
  onboardingSubmittedAt: string | null;
  sessionBookedAt: string | null;
  completedAt: string | null;
  internalNotes: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  userEmail: string | null;
  userName: string | null;
  onboardingSummary?: Record<string, unknown> | null;
  sessionBooking?: { startTime?: string; eventTypeName?: string; inviteeName?: string } | null;
}

interface SalespersonInfo {
  id: string;
  name: string;
  email: string;
  role?: string;
}

/** React Query keys scoped to Sales Portal — cleared on login/logout to avoid cross-account stale cache. */
const SALES_PORTAL_QUERY_KEYS = [
  ["/api/sales-portal/stats"],
  ["/api/sales-portal/demos"],
  ["/api/sales-portal/conversions"],
  ["/api/sales-portal/setup-tasks"],
] as const;

function isSalesPortalQueryKey(key: readonly unknown[]): boolean {
  const path = key[0];
  return typeof path === "string" && path.startsWith("/api/sales-portal/");
}

function removeSalesPortalQueries(queryClient: QueryClient) {
  queryClient.removeQueries({
    predicate: (q) => isSalesPortalQueryKey(q.queryKey as readonly unknown[]),
  });
}

async function refetchSalesPortalQueries(queryClient: QueryClient) {
  // fetchQuery runs even before enabled queries mount (e.g. immediately after login).
  await Promise.all(
    SALES_PORTAL_QUERY_KEYS.map((queryKey) => queryClient.fetchQuery({ queryKey })),
  );
}

async function fetchSalesPortalCheck(): Promise<{
  authenticated: boolean;
  agreementRequired?: boolean;
  salesperson?: SalespersonInfo;
}> {
  const res = await fetch("/api/sales-portal/check", {
    credentials: "include",
    cache: "no-store",
  });
  return res.json();
}

function DemoContactBlock({ demo }: { demo: Demo }) {
  const { t, i18n } = useTranslation();
  const meetingLink = demo.meetingLink?.trim() || "";
  return (
    <div className="space-y-1">
      <h3 className="font-medium text-gray-900">{demo.visitorName}</h3>
      <div className="flex flex-wrap gap-4 text-sm text-gray-500">
        <span className="flex items-center gap-1">
          <Mail className="h-3.5 w-3.5" />
          {demo.visitorEmail}
        </span>
        <span className="flex items-center gap-1">
          <Phone className="h-3.5 w-3.5" />
          {demo.visitorPhone}
        </span>
      </div>
      <p className="text-sm text-brand-green font-medium">
        <Calendar className="h-3.5 w-3.5 inline mr-1" />
        {formatDemoScheduleDisplay(demo.scheduledDate, demo.status, {
          locale: i18n.resolvedLanguage,
          unscheduledLabel: t("portalUi.unscheduledDemo"),
        })}
      </p>
      {meetingLink ? (
        <Button
          asChild
          variant="outline"
          size="sm"
          className="mt-1 h-8 text-xs"
          data-testid={`button-open-meeting-${demo.id}`}
        >
          <a href={meetingLink} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="h-3.5 w-3.5 mr-1" />
            {t("portalUi.openMeeting")}
          </a>
        </Button>
      ) : null}
    </div>
  );
}

function EarningsInfoSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="border-b border-slate-100 py-4 last:border-0 last:pb-0 first:pt-0">
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-2">{title}</h3>
      {children}
    </section>
  );
}

function SalesPortalEarningsDialog({
  earningsOpen,
  onEarningsOpenChange,
  stats,
}: {
  earningsOpen: boolean;
  onEarningsOpenChange: (open: boolean) => void;
  stats?: Stats;
}) {
  const { t, i18n } = useTranslation();
  const setupPayout =
    stats?.effectiveTaskPayoutDollars ?? stats?.defaultTaskPayoutDollars ?? SETUP_PAYOUT_DEFAULT_DOLLARS;

  return (
    <Dialog open={earningsOpen} onOpenChange={onEarningsOpenChange}>
      <DialogContent dir={i18n.dir()} className="max-w-md gap-0 p-0 overflow-hidden sm:max-w-md">
        <DialogHeader className="px-5 pt-5 pb-0 text-start space-y-1">
          <DialogTitle className="text-base font-semibold text-slate-900">{t("portalUi.earningsHow")}</DialogTitle>
          <DialogDescription className="text-sm text-slate-500">
            {t("portalUi.earningsIntro")}
          </DialogDescription>
        </DialogHeader>
        <div className="px-5 pb-5 pt-3 max-h-[min(70vh,520px)] overflow-y-auto">
          <EarningsInfoSection title={t("portalUi.demoPayouts")}>
            <ul className="list-disc ps-4 space-y-1.5 text-sm text-slate-600 leading-relaxed">
              <li>
                <span className="font-medium text-slate-800">${SALES_CONVERSION_PAYOUT_DOLLARS.toFixed(0)}</span>{" "}
                {t("portalUi.payingDemo")}
              </li>
              <li>{t("portalUi.freeExcluded")}</li>
              <li>{t("portalUi.demoOnly")}</li>
            </ul>
          </EarningsInfoSection>
          <EarningsInfoSection title={t("portalUi.setupPayouts")}>
            <ul className="list-disc ps-4 space-y-1.5 text-sm text-slate-600 leading-relaxed">
              <li>
                <span className="font-medium text-slate-800">${setupPayout.toFixed(0)}</span>{" "}
                {t("portalUi.perSetup")}
                {stats?.hasCustomTaskPayout ? ` (${t("portalUi.customRate")})` : ""}.
              </li>
            </ul>
          </EarningsInfoSection>
          <p className="text-sm text-slate-600 leading-relaxed pt-2">{t("portalUi.payoutReview")}</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function SalesPortal() {
  const { t, i18n } = useTranslation();
  // Localize known first-party errors at render time; keep unfamiliar provider text intact.
  const portalError = (message: string) => {
    switch (message) {
      case "Login failed": return t("portalUi.loginFailed");
      case "Email and password required": return t("portalUi.emailPasswordRequired");
      case "Email and login code (or password) required": return t("portalUi.emailCodeRequired");
      case "Invalid email or password": return t("portalUi.invalidPassword");
      case "Invalid email or login code": return t("portalUi.invalidCode");
      case "Account is inactive": return t("portalUi.accountInactive");
      case "Account is paused": return t("portalUi.accountPaused");
      case "Not authenticated": return t("portalUi.notAuthenticated");
      case "Partner not found": return t("portalUi.partnerMissing");
      case "Salesperson not found": return t("portalUi.salespersonMissing");
      case "Failed to accept agreement": return t("portalUi.agreementFailed");
      case "Failed to accept agreement. Please try again.": return t("portalUi.agreementFailed");
      case "Demo not found": return t("portalUi.demoMissing");
      case "Demo is not awaiting acceptance": return t("portalUi.demoNotAwaiting");
      case "Decline reason is required": return t("portalUi.declineReasonRequired");
      case "Failed to decline demo": return t("portalUi.declineFailed");
      case "Only accepted demos can be marked no-show": return t("portalUi.noShowAcceptedOnly");
      case "The scheduled demo time has not arrived": return t("portalUi.demoTooEarly");
      case "Failed to mark no-show": return t("portalUi.noShowFailed");
      case "Unable to mark no-show": return t("portalUi.noShowFailed");
      default: return message;
    }
  };
  const demoStatusLabels: Record<string, string> = {
    [DEMO_BOOKING_STATUS.awaitingSchedule]: t("portalUi.awaitingSchedule"),
    [DEMO_BOOKING_STATUS.pendingAcceptance]: t("portalUi.pendingAcceptance"),
    [DEMO_BOOKING_STATUS.accepted]: t("portalUi.demoAccepted"),
    [DEMO_BOOKING_STATUS.completed]: t("portalUi.completed"),
    [DEMO_BOOKING_STATUS.converted]: t("portalUi.demoConverted"),
    [DEMO_BOOKING_STATUS.cancelled]: t("portalUi.demoCancelled"),
    [DEMO_BOOKING_STATUS.noShow]: t("portalUi.demoNoShow"),
    [DEMO_BOOKING_STATUS.needsReassignment]: t("portalUi.demoReassign"),
  };
  const noindex = <NoIndexHelmet />;
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [salesperson, setSalesperson] = useState<SalespersonInfo | null>(null);
  const [email, setEmail] = useState("");
  const [loginCode, setLoginCode] = useState("");
  const [loginError, setLoginError] = useState("");
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [agreementRequired, setAgreementRequired] = useState(false);
  const [agreementChecked, setAgreementChecked] = useState(false);
  const [isAccepting, setIsAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState("");
  const [showCode, setShowCode] = useState(false);
  const [earningsInfoOpen, setEarningsInfoOpen] = useState(false);
  const [calendlyOpen, setCalendlyOpen] = useState(false);
  const [calendlyToken, setCalendlyToken] = useState("");
  const [calendlyBusy, setCalendlyBusy] = useState(false);
  const [calendlyError, setCalendlyError] = useState<"" | "calendlyCheckFailed" | "calendlyConnectFailed" | "calendlyDisconnectFailed">("");
  const [calendlyConnected, setCalendlyConnected] = useState(false);
  const calendlyErrorCopy = {
    calendlyCheckFailed: t("portalUi.calendlyCheckFailed"),
    calendlyConnectFailed: t("portalUi.calendlyConnectFailed"),
    calendlyDisconnectFailed: t("portalUi.calendlyDisconnectFailed"),
  };
  const [declineDemoId, setDeclineDemoId] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState("");

  const queryClient = useQueryClient();
  const { toast } = useToast();

  useEffect(() => {
    fetchSalesPortalCheck()
      .then(async (data) => {
        if (data.authenticated) {
          removeSalesPortalQueries(queryClient);
          setIsLoggedIn(true);
          setSalesperson(data.salesperson ?? null);
          setAgreementRequired(data.agreementRequired === true);
          await refetchSalesPortalQueries(queryClient);
        }
      })
      .catch(() => setIsLoggedIn(false));
  }, [queryClient]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError("");
    setIsLoggingIn(true);

    try {
      const res = await fetch("/api/sales-portal/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, loginCode }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Login failed");
      }

      // Drop cached data from any prior salesperson session before refetching.
      removeSalesPortalQueries(queryClient);

      setIsLoggedIn(true);
      setSalesperson(data.salesperson);
      setEmail("");
      setLoginCode("");
      setAgreementChecked(false);
      setAcceptError("");

      const checkData = await fetchSalesPortalCheck();
      if (checkData.salesperson) {
        setSalesperson(checkData.salesperson);
      }
      setAgreementRequired(checkData.agreementRequired === true);

      await refetchSalesPortalQueries(queryClient);
    } catch (err: any) {
      setLoginError(err.message);
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleAcceptAgreement = async () => {
    setIsAccepting(true);
    setAcceptError("");
    try {
      const res = await fetch("/api/sales-portal/accept-agreement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to accept agreement");
      }

      const checkData = await fetchSalesPortalCheck();
      if (checkData.salesperson) {
        setSalesperson(checkData.salesperson);
      }
      setAgreementRequired(checkData.agreementRequired === true);
      setAgreementChecked(false);

      if (!checkData.agreementRequired) {
        await refetchSalesPortalQueries(queryClient);
      }
    } catch (err: any) {
      console.error('Error accepting agreement:', err);
      setAcceptError(err.message || "Failed to accept agreement");
    } finally {
      setIsAccepting(false);
    }
  };

  useEffect(() => {
    if (!isLoggedIn) return;
    fetch("/api/sales-portal/calendly", { credentials: "include" })
      .then((res) => res.ok ? res.json() : Promise.reject(new Error("Could not load Calendly status")))
      .then((data) => setCalendlyConnected(Boolean(data.connected)))
      .catch(() => setCalendlyError("calendlyCheckFailed"));
  }, [isLoggedIn]);

  const saveCalendlyConnection = async () => {
    setCalendlyBusy(true);
    setCalendlyError("");
    try {
      const res = await fetch("/api/sales-portal/calendly", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: calendlyToken }),
      });
      if (!res.ok) throw new Error("Connection failed. Check your token.");
      setCalendlyConnected(true);
      setCalendlyToken("");
      toast({ title: t("portalUi.calendlyConnectedNotice"), description: t("portalUi.calendlySyncNotice") });
    } catch {
      setCalendlyError("calendlyConnectFailed");
    } finally {
      setCalendlyBusy(false);
    }
  };

  const removeCalendlyConnection = async () => {
    setCalendlyBusy(true);
    try {
      const res = await fetch("/api/sales-portal/calendly", { method: "DELETE", credentials: "include" });
      if (!res.ok) throw new Error("Unable to disconnect");
      setCalendlyConnected(false);
      setCalendlyToken("");
    } catch {
      setCalendlyError("calendlyDisconnectFailed");
    } finally {
      setCalendlyBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch("/api/sales-portal/logout", {
        method: "POST",
        credentials: "include",
      });
    } finally {
      removeSalesPortalQueries(queryClient);
      setIsLoggedIn(false);
      setSalesperson(null);
      setAgreementRequired(false);
      setAgreementChecked(false);
      setAcceptError("");
      setLoginError("");
      setEmail("");
      setLoginCode("");
      setEarningsInfoOpen(false);
    }
  };

  const { data: stats } = useQuery<Stats>({
    queryKey: ['/api/sales-portal/stats'],
    enabled: isLoggedIn,
  });

  const { data: demos = [] } = useQuery<Demo[]>({
    queryKey: ['/api/sales-portal/demos'],
    enabled: isLoggedIn,
  });

  const { data: conversions = [] } = useQuery<Conversion[]>({
    queryKey: ['/api/sales-portal/conversions'],
    enabled: isLoggedIn,
  });

  const { data: setupTasks = [] } = useQuery<SetupTaskRow[]>({
    queryKey: ['/api/sales-portal/setup-tasks'],
    enabled: isLoggedIn,
  });

  const invalidateDemoQueries = () => {
    queryClient.invalidateQueries({ queryKey: ['/api/sales-portal/demos'] });
    queryClient.invalidateQueries({ queryKey: ['/api/sales-portal/stats'] });
    queryClient.invalidateQueries({ queryKey: ['/api/sales-portal/conversions'] });
  };

  const acceptDemo = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/sales-portal/demos/${id}/accept`, { method: 'PATCH', credentials: 'include' });
      if (!res.ok) throw new Error('Failed to accept demo');
      return res.json();
    },
    onSuccess: invalidateDemoQueries,
  });

  const declineDemo = useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const res = await fetch(`/api/sales-portal/demos/${id}/decline`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to decline demo');
      }
      return res.json();
    },
    onSuccess: (data: { reassigned?: boolean }) => {
      setDeclineDemoId(null);
      setDeclineReason("");
      invalidateDemoQueries();
      toast({
        title: t("portalUi.demoDeclined"),
        description: data.reassigned
          ? t("portalUi.demoReassigned")
          : t("portalUi.demoUnassigned"),
      });
    },
    onError: (err: Error) => {
      toast({
        title: t("portalUi.declineFailed"),
        description: portalError(err.message),
        variant: "destructive",
      });
    },
  });

  const markComplete = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/sales-portal/demos/${id}/complete`, { method: 'PATCH', credentials: 'include' });
      if (!res.ok) throw new Error('Failed to mark complete');
      return res.json();
    },
    onSuccess: invalidateDemoQueries,
  });

  const markNoShow = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/sales-portal/demos/${id}/no-show`, { method: "PATCH", credentials: "include" });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Unable to mark no-show");
      return res.json();
    },
    onSuccess: () => {
      invalidateDemoQueries();
      toast({ title: t("portalUi.noShowRecorded"), description: t("portalUi.noShowReschedule") });
    },
    onError: (err: Error) => toast({ title: t("portalUi.noShowFailed"), description: portalError(err.message), variant: "destructive" }),
  });

  const markSetupComplete = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/sales-portal/setup-tasks/${id}/complete`, { method: 'PATCH', credentials: 'include' });
      if (!res.ok) throw new Error('Failed to mark setup complete');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/sales-portal/setup-tasks'] });
      queryClient.invalidateQueries({ queryKey: ['/api/sales-portal/stats'] });
    }
  });

  const setupPayoutsTotal = parseFloat(stats?.setupTaskPayoutsTotal ?? "0");
  const payoutTotals = computeAggregatePayoutTotals(conversions, setupPayoutsTotal);
  const totalEarningsLedger = parseFloat(stats?.totalEarnings ?? "0");
  const earningsBreakdownMismatch =
    stats != null && Math.abs(payoutTotals.earned - totalEarningsLedger) > 0.05;
  const setupPayoutRate =
    stats?.effectiveTaskPayoutDollars ?? stats?.defaultTaskPayoutDollars ?? SETUP_PAYOUT_DEFAULT_DOLLARS;

  const awaitingScheduleDemos = demos.filter((d) => isDemoAwaitingSchedule(d.status));
  const pendingAcceptanceDemos = demos.filter((d) => isDemoAwaitingAcceptance(d.status));
  const upcomingDemos = demos.filter((d) => isDemoUpcoming(d.status));
  const completedDemos = demos.filter((d) => isDemoCompleted(d.status));
  const noShowDemos = demos.filter((d) => d.status === "no_show");
  const canceledDemos = demos.filter((d) => d.status === "cancelled");
  const pendingSetup = setupTasks.filter(t => t.status !== 'setup_completed');
  const completedSetup = setupTasks.filter(t => t.status === 'setup_completed');

  function setupStatusLabel(s: string) {
    const m: Record<string, string> = {
      purchased: t("portalUi.setupPurchased"),
      onboarding_submitted: t("portalUi.setupOnboardingSubmitted"),
      session_pending: t("portalUi.setupSessionPending"),
      session_booked: t("portalUi.setupSessionBooked"),
      setup_completed: t("portalUi.setupCompleted"),
    };
    return m[s] || s;
  }

  if (!isLoggedIn) {
    return (
      <>
        {noindex}
      <div dir={i18n.dir()} className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-lg p-8 w-full max-w-md">
          <div className="flex justify-end"><LanguageSelector /></div>
          <div className="text-center mb-6">
            <div className="h-14 w-14 bg-brand-green rounded-xl flex items-center justify-center mx-auto mb-4">
              <User className="h-7 w-7 text-white" />
            </div>
            <h1 className="text-2xl font-display font-bold text-gray-900">{t("portalRecovery.sales")}</h1>
            <p className="text-gray-600 mt-2">{t("portalUi.salesLogin")}</p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            {loginError && (
              <div className="bg-red-50 text-red-600 p-3 rounded-lg text-sm">
                {portalError(loginError)}
              </div>
            )}

            <div>
              <Label htmlFor="email">{t("auth.email")}</Label>
              <Input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                dir="ltr" placeholder="your@email.com"
                required
                data-testid="input-portal-email"
              />
              <p className="text-[10px] text-gray-400 mt-1">Demo: demo@sales.com / 123456</p>
            </div>

            <div>
              <Label htmlFor="loginCode">{t("portalUi.passwordOrCode")}</Label>
              <div className="relative">
                <Input
                  id="loginCode"
                  type={showCode ? "text" : "password"}
                  value={loginCode}
                  onChange={(e) => setLoginCode(e.target.value)}
                  placeholder={t("portalUi.codePlaceholder")}
                  required
                  className="pr-10"
                  data-testid="input-portal-code"
                />
                <button
                  type="button"
                  onClick={() => setShowCode(!showCode)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 focus:outline-none"
                >
                  {showCode ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
              <p className="mt-1.5 text-right text-sm">
                <Link
                  href="/sales-portal/forgot-password"
                  className="text-brand-green hover:underline"
                  data-testid="link-sales-forgot-password"
                >
                  {t("auth.forgotPassword")}
                </Link>
              </p>
            </div>

            <Button 
              type="submit" 
              disabled={isLoggingIn}
              className="w-full bg-brand-green hover:bg-brand-dark"
              data-testid="button-portal-login"
            >
              {isLoggingIn ? <Loader2 className="h-4 w-4 animate-spin" /> : "Login"}
            </Button>
          </form>
        </div>
      </div>
      </>
    );
  }

  // Agreement gate - must accept before accessing portal
  if (agreementRequired) {
    return (
      <>
        {noindex}
      <div dir={i18n.dir()} className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-lg p-8 w-full max-w-2xl">
          <div className="flex justify-end"><LanguageSelector /></div>
          <div className="text-center mb-6">
            <div className="h-14 w-14 bg-amber-100 rounded-xl flex items-center justify-center mx-auto mb-4">
              <FileText className="h-7 w-7 text-amber-600" />
            </div>
            <h1 className="text-2xl font-display font-bold text-gray-900">{t("portalUi.salesPolicyTitle")}</h1>
            <p className="text-gray-600 mt-2">{t("portalUi.salesPolicyReview")}</p>
            <p className="text-xs text-gray-500 mt-1">{t("portalUi.salesPolicyVersion", { version: SALESPERSON_AGREEMENT_VERSION })}</p>
          </div>

          <div className="mb-6">
            <div className="flex items-center gap-2 mb-3 p-3 bg-amber-50 border border-amber-200 rounded-lg">
              <AlertCircle className="h-5 w-5 text-amber-600 flex-shrink-0" />
              <p className="text-sm text-amber-800">
                {t("portalUi.salesPolicyRequired")}
              </p>
            </div>

            <ScrollArea className="h-80 border rounded-lg p-4 bg-gray-50">
              <pre className="whitespace-pre-wrap text-sm text-gray-700 font-sans">
                {i18n.resolvedLanguage === "he" ? hebrewSalesPolicy
                  : i18n.resolvedLanguage === "es" ? spanishSalesPolicy
                    : SALESPERSON_AGREEMENT_TEXT}
              </pre>
            </ScrollArea>
          </div>

          <div className="space-y-4">
            {acceptError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
                {portalError(acceptError)}
              </div>
            )}

            <div className="flex items-start gap-3">
              <Checkbox 
                id="agreement-check"
                checked={agreementChecked}
                onCheckedChange={(checked) => setAgreementChecked(checked === true)}
                data-testid="checkbox-agreement"
              />
              <label 
                htmlFor="agreement-check" 
                className="text-sm text-gray-700 cursor-pointer leading-relaxed"
              >
                {t("portalUi.salesPolicyAck", { version: SALESPERSON_AGREEMENT_VERSION })}
              </label>
            </div>

            <div className="flex gap-3">
              <Button 
                onClick={handleAcceptAgreement}
                className="flex-1 bg-brand-green hover:bg-green-700"
                disabled={!agreementChecked || isAccepting}
                data-testid="button-accept-agreement"
              >
                {isAccepting ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    {t("portalUi.agreementAccepting")}
                  </>
                ) : (
                  <>
                    <CheckCircle className="h-4 w-4 mr-2" />
                    {t("portalUi.agree")}
                  </>
                )}
              </Button>
              <Button 
                variant="outline"
                onClick={handleLogout}
                data-testid="button-logout-agreement"
              >
                <LogOut className="h-4 w-4 mr-2" />
                {t("portalUi.logout")}
              </Button>
            </div>
          </div>
        </div>
      </div>
      </>
    );
  }

  return (
    <>
      {noindex}
    <div dir={i18n.dir()} className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 bg-brand-green rounded-xl flex items-center justify-center">
              <span className="text-white font-bold text-lg">W</span>
            </div>
            <div>
              <h1 className="text-lg font-display font-bold text-gray-900">{t("portalRecovery.sales")}</h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-0.5">
                <p className="text-sm text-gray-500">{t("portalUi.portalWelcome", { name: salesperson?.name ?? "" })}</p>
                {salesperson?.email && (
                  <p className="text-xs text-gray-400">{salesperson.email}</p>
                )}
                <button
                  type="button"
                  onClick={() => setEarningsInfoOpen(true)}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-600 shadow-sm transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
                  data-testid="button-how-earnings-work"
                >
                  <CircleHelp className="h-3 w-3 text-slate-400" />
                  {t("portalUi.earningsHow")}
                </button>
              </div>
            </div>
          </div>
          <Button variant="ghost" onClick={handleLogout} className="text-gray-600">
            <LogOut className="h-4 w-4 mr-2" />
            {t("portalUi.logout")}
          </Button>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-4">
        <div className="flex items-center justify-between rounded-lg border bg-white px-4 py-3">
          <div>
            <p className="text-sm font-medium">{t("portalUi.calendlySync")}</p>
            <p className="text-xs text-gray-500">{calendlyConnected ? t("portalUi.calendlyActive") : t("portalUi.calendlyInactive")}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => { setCalendlyOpen(true); setCalendlyError(""); }}>
            {calendlyConnected ? t("portalUi.calendlyManage") : t("portalUi.calendlyConnect")}
          </Button>
        </div>
      </div>
      <Dialog open={calendlyOpen} onOpenChange={(open) => { setCalendlyOpen(open); if (!open) setCalendlyToken(""); }}>
        <DialogContent dir={i18n.dir()}>
          <DialogHeader className="text-start">
            <DialogTitle>{t("portalUi.calendlyTitle")}</DialogTitle>
            <DialogDescription>{t("portalUi.calendlyDescription")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm">{calendlyConnected ? t("portalUi.calendlyReplaceHelp") : t("portalUi.calendlyPermissions")}</p>
            <Label htmlFor="sales-calendly-token">{t("portalUi.calendlyToken")}</Label>
            <Input id="sales-calendly-token" type="password" autoComplete="off" value={calendlyToken} onChange={(e) => setCalendlyToken(e.target.value)} dir="ltr" placeholder={t("portalUi.calendlyPlaceholder")} />
            {calendlyError && <p role="alert" className="text-sm text-red-600">{calendlyErrorCopy[calendlyError]}</p>}
            <Button onClick={saveCalendlyConnection} disabled={calendlyBusy || !calendlyToken.trim()}>
              {calendlyBusy ? t("portalUi.calendlySaving") : calendlyConnected ? t("portalUi.calendlyReplace") : t("portalUi.calendlyConnect")}
            </Button>
            {calendlyConnected && <Button variant="outline" onClick={removeCalendlyConnection} disabled={calendlyBusy}>{t("portalUi.calendlyDisconnect")}</Button>}
          </div>
        </DialogContent>
      </Dialog>
      <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <Tabs defaultValue="awaiting-schedule" className="space-y-4">
          <TabsList className="flex flex-wrap h-auto gap-1">
            <TabsTrigger value="awaiting-schedule" className="gap-2">
              <Clock className="h-4 w-4" />
              {t("portalUi.awaitingSchedule")} ({awaitingScheduleDemos.length})
            </TabsTrigger>
            <TabsTrigger value="pending-acceptance" className="gap-2">
              <Clock className="h-4 w-4" />
              {t("portalUi.pendingAcceptance")} ({pendingAcceptanceDemos.length})
            </TabsTrigger>
            <TabsTrigger value="upcoming" className="gap-2">
              <Calendar className="h-4 w-4" />
              {t("portalUi.upcoming")} ({upcomingDemos.length})
            </TabsTrigger>
            <TabsTrigger value="canceled" className="gap-2">
              <XCircle className="h-4 w-4" />
              {t("portalUi.cancelled")} ({canceledDemos.length})
            </TabsTrigger>
            <TabsTrigger value="no-shows" className="gap-2">
              <XCircle className="h-4 w-4" />
              {t("portalUi.noShow")} ({noShowDemos.length})
            </TabsTrigger>
            <TabsTrigger value="completed" className="gap-2">
              <CheckCircle className="h-4 w-4" />
              {t("portalUi.pastDemos")} ({completedDemos.length})
            </TabsTrigger>
            <TabsTrigger value="conversions" className="gap-2">
              <TrendingUp className="h-4 w-4" />
              {t("portalUi.conversions")} ({conversions.length})
            </TabsTrigger>
            <TabsTrigger value="setup-pending" className="gap-2">
              <ClipboardList className="h-4 w-4" />
              {t("portalUi.engineSetup")} ({pendingSetup.length})
            </TabsTrigger>
            <TabsTrigger value="setup-done" className="gap-2">
              <CheckCircle className="h-4 w-4" />
              {t("portalUi.setupDone")} ({completedSetup.length})
            </TabsTrigger>
            <TabsTrigger value="earnings" className="gap-2">
              <DollarSign className="h-4 w-4" />
              {t("portalUi.salesEarnings")}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="awaiting-schedule">
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="p-4 border-b border-gray-200">
                <h2 className="font-semibold text-gray-900">{t("portalUi.awaitingSchedule")}</h2>
                <p className="text-sm text-gray-500">
                  {t("portalUi.awaitingHelp")}
                </p>
              </div>
              {awaitingScheduleDemos.length === 0 ? (
                <div className="p-8 text-center text-gray-500">{t("portalUi.noSchedule")}</div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {awaitingScheduleDemos.map((demo) => (
                    <div key={demo.id} className="p-4 hover:bg-gray-50">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <DemoContactBlock demo={demo} />
                        <div className="text-sm text-gray-500 max-w-xs">
                          {t("portalUi.awaitingHint")}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="pending-acceptance">
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="p-4 border-b border-gray-200">
                <h2 className="font-semibold text-gray-900">{t("portalUi.pendingAcceptance")}</h2>
                <p className="text-sm text-gray-500">
                  {t("portalUi.acceptanceWindow")}
                </p>
              </div>
              {pendingAcceptanceDemos.length === 0 ? (
                <div className="p-8 text-center text-gray-500">{t("portalUi.noAcceptance")}</div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {pendingAcceptanceDemos.map((demo) => (
                    <div key={demo.id} className="p-4 hover:bg-gray-50">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <DemoContactBlock demo={demo} />
                        <div className="flex flex-wrap gap-2 shrink-0">
                          <Button
                            onClick={() => acceptDemo.mutate(demo.id)}
                            disabled={acceptDemo.isPending}
                            className="bg-brand-green hover:bg-brand-dark"
                          >
                            {t("portalUi.acceptDemo")}
                          </Button>
                          <Button
                            variant="outline"
                            onClick={() => {
                              setDeclineDemoId(demo.id);
                              setDeclineReason("");
                            }}
                          >
                            {t("portalUi.declineAssignment")}
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="upcoming">
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="p-4 border-b border-gray-200">
                <h2 className="font-semibold text-gray-900">{t("portalUi.upcoming")}</h2>
                <p className="text-sm text-gray-500">
                  {t("portalUi.afterDemo")}
                </p>
              </div>
              {upcomingDemos.length === 0 ? (
                <div className="p-8 text-center text-gray-500">{t("portalUi.noUpcoming")}</div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {upcomingDemos.map((demo) => (
                    <div key={demo.id} className="p-4 hover:bg-gray-50">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <DemoContactBlock demo={demo} />
                        <div className="flex flex-wrap gap-2 items-center">
                        {demo.scheduledDate && new Date(demo.scheduledDate).getTime() <= Date.now() && (
                          <Button variant="outline" disabled={markNoShow.isPending} onClick={() => {
                            if (window.confirm(t("portalUi.confirmNoShow"))) markNoShow.mutate(demo.id);
                          }}>{t("portalUi.markNoShow")}</Button>
                        )}
                        <Button
                          onClick={() => markComplete.mutate(demo.id)}
                          disabled={markComplete.isPending}
                          className="bg-brand-green hover:bg-brand-dark shrink-0"
                        >
                          {markComplete.isPending ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <>
                              <CheckCircle className="h-4 w-4 mr-1" />
                              {t("portalUi.markComplete")}
                            </>
                          )}
                        </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="canceled">
            <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-4">
              <h2 className="font-semibold">{t("portalUi.cancelled")}</h2>
              <p className="text-sm text-gray-500">{t("portalUi.canceledHint")}</p>
              {canceledDemos.length === 0 ? <p className="text-sm text-gray-500">{t("portalUi.noCancelled")}</p> : canceledDemos.map(demo => (
                <div key={demo.id} className="border-t pt-3 space-y-2">
                  <DemoContactBlock demo={demo} />
                  <Button variant="outline" size="sm" asChild>
                    <a href={`mailto:${encodeURIComponent(demo.visitorEmail)}?subject=${encodeURIComponent("Your WhachatCRM demo — rescheduling")}&body=${encodeURIComponent(`Hi ${demo.visitorName},\n\nWould you like to arrange another time for your WhachatCRM demo? Please reply with a convenient time, and I will coordinate with you.\n\nThanks!`)}`}>
                      <Mail className="h-4 w-4 mr-2" /> Email to coordinate
                    </a>
                  </Button>
                </div>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="no-shows">
            <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-4">
              <h2 className="font-semibold">{t("portalUi.noShow")}</h2>
              <p className="text-sm text-gray-500">{t("portalUi.noShowHint")}</p>
              {noShowDemos.length === 0 ? <p className="text-sm text-gray-500">{t("portalUi.noNoShow")}</p> : noShowDemos.map(demo => (
                <div key={demo.id} className="border-t pt-3 space-y-2">
                  <DemoContactBlock demo={demo} />
                  <Button variant="outline" size="sm" asChild>
                    <a href={`mailto:${encodeURIComponent(demo.visitorEmail)}?subject=${encodeURIComponent("Your WhachatCRM demo — rescheduling")}&body=${encodeURIComponent(`Hi ${demo.visitorName},\n\nWould you like to arrange another time for your WhachatCRM demo? Please reply with a convenient time, and I will coordinate with you.\n\nThanks!`)}`}>
                      <Mail className="h-4 w-4 mr-2" /> Email to coordinate
                    </a>
                  </Button>
                </div>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="completed">
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="p-4 border-b border-gray-200">
                <h2 className="font-semibold text-gray-900">{t("portalUi.pastDemos")}</h2>
                <p className="text-sm text-gray-500">{t("portalUi.followUp")}</p>
              </div>
              {completedDemos.length === 0 ? (
                <div className="p-8 text-center text-gray-500">
                  {t("portalUi.noCompletedDemos")}
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("common.name")}</TableHead>
                      <TableHead>{t("portalUi.contact")}</TableHead>
                      <TableHead>{t("portalUi.demoDate")}</TableHead>
                      <TableHead>{t("portalUi.status")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {completedDemos.map((demo) => (
                      <TableRow key={demo.id}>
                        <TableCell className="font-medium">{demo.visitorName}</TableCell>
                        <TableCell>
                          <div className="text-sm">
                            <div>{demo.visitorEmail}</div>
                            <div className="text-gray-500">{demo.visitorPhone}</div>
                          </div>
                        </TableCell>
                        <TableCell>
                          {formatDemoScheduledDate(demo.scheduledDate, i18n.resolvedLanguage)}
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary">{demoStatusLabels[normalizeDemoBookingStatus(demo.status)] ?? demo.status}</Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </TabsContent>

          <TabsContent value="conversions">
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="p-4 border-b border-gray-200">
                <h2 className="font-semibold text-gray-900">{t("portalUi.conversions")}</h2>
                <p className="text-sm text-gray-500">
                  <bdi dir="ltr">${SALES_CONVERSION_PAYOUT_DOLLARS}</bdi>{" "}
                  {t("portalUi.payingDemo")} {t("portalUi.freeExcluded")}
                </p>
              </div>
              {conversions.length === 0 ? (
                <div className="p-8 text-center text-gray-500">{t("portalUi.noConversions")}</div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("portalUi.date")}</TableHead>
                      <TableHead>{t("portalUi.amount")}</TableHead>
                      <TableHead>{t("portalUi.eligible")}</TableHead>
                      <TableHead>{t("portalUi.paymentStatus")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {conversions.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell>
                          {new Date(c.conversionDate || c.createdAt).toLocaleDateString(i18n.resolvedLanguage)}
                        </TableCell>
                        <TableCell>${parseFloat(c.amount || "0").toFixed(2)}</TableCell>
                        <TableCell>
                          {c.payoutEligible === false ? (
                            <Badge variant="outline" className="text-amber-700">
                              {t("portalUi.ineligiblePayout")}
                            </Badge>
                          ) : (
                            <Badge className="bg-green-100 text-green-800">{t("portalUi.eligible")}</Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          {c.payoutEligible === false ? (
                            <span className="text-sm text-gray-400">—</span>
                          ) : c.paid ? (
                            <Badge>{t("portalUi.paid")}</Badge>
                          ) : (
                            <Badge variant="outline">{t("portalUi.unpaid")}</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </TabsContent>

          <TabsContent value="setup-pending">
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="p-4 border-b border-gray-200">
                <h2 className="font-semibold text-gray-900">{t("portalUi.conciergeTitle")}</h2>
                <p className="text-sm text-gray-500">
                  {t("portalUi.conciergeHelp")}
                </p>
              </div>
              {pendingSetup.length === 0 ? (
                <div className="p-8 text-center text-gray-500">
                  {t("portalUi.noSetupTasks")}
                </div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {pendingSetup.map((task) => (
                    <div key={task.id} className="p-4 hover:bg-gray-50">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="font-medium text-gray-900 truncate">
                              {task.userName || task.userEmail || t("portalUi.customer")}
                            </h3>
                            <Badge variant="outline" className="text-xs shrink-0">
                              {setupStatusLabel(task.status)}
                            </Badge>
                          </div>
                          <div className="text-sm text-gray-500 flex flex-wrap gap-3">
                            <span className="flex items-center gap-1 min-w-0">
                              <Mail className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">{task.userEmail || "—"}</span>
                            </span>
                          </div>
                          {task.onboardingSummary && typeof task.onboardingSummary === "object" ? (
                            <p className="text-xs text-gray-600 line-clamp-2">
                              {String(
                                (task.onboardingSummary as { legalName?: string }).legalName ||
                                  (task.onboardingSummary as { legalBusinessName?: string }).legalBusinessName ||
                                  "",
                              )}
                              {(task.onboardingSummary as { country?: string }).country
                                ? ` · ${(task.onboardingSummary as { country?: string }).country}`
                                : ""}
                            </p>
                          ) : null}
                          {task.sessionBooking?.startTime ? (
                            <p className="text-xs text-emerald-700">
                              {t("portalUi.sessionTime", { time: new Date(task.sessionBooking.startTime).toLocaleString(i18n.resolvedLanguage) })}
                            </p>
                          ) : null}
                        </div>
                        <Button
                          onClick={() => markSetupComplete.mutate(task.id)}
                          disabled={markSetupComplete.isPending || task.status === "setup_completed"}
                          className="bg-brand-green hover:bg-brand-dark shrink-0"
                        >
                          {markSetupComplete.isPending ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <>
                              <CheckCircle className="h-4 w-4 mr-1" />
                              {t("portalUi.markSetupComplete")}
                            </>
                          )}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="setup-done">
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="p-4 border-b border-gray-200">
                <h2 className="font-semibold text-gray-900">{t("portalUi.setupDone")}</h2>
              </div>
              {completedSetup.length === 0 ? (
                <div className="p-8 text-center text-gray-500">{t("portalUi.noSetupDone")}</div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("portalUi.customer")}</TableHead>
                      <TableHead>{t("auth.email")}</TableHead>
                      <TableHead>{t("portalUi.completed")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {completedSetup.map((task) => (
                      <TableRow key={task.id}>
                        <TableCell className="font-medium">{task.userName || "—"}</TableCell>
                        <TableCell>{task.userEmail || "—"}</TableCell>
                        <TableCell>
                          {task.completedAt ? new Date(task.completedAt).toLocaleString(i18n.resolvedLanguage) : "—"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </TabsContent>

          <TabsContent value="earnings">
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="p-4 border-b border-gray-200">
                <p className="text-sm text-gray-600">{t("portalUi.payoutReview")}</p>
              </div>
              <div className="grid gap-3 p-4 sm:grid-cols-3 border-b border-gray-200">
                <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
                  <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{t("portalUi.earnedPayouts")}</p>
                  <p className="mt-1 text-2xl font-bold text-gray-900">${payoutTotals.earned.toFixed(2)}</p>
                  <p className="mt-2 text-[11px] leading-snug text-gray-500">
                    {t("portalUi.earnedHelp")}
                  </p>
                </div>
                <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
                  <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{t("portalUi.paidPayouts")}</p>
                  <p className="mt-1 text-2xl font-bold text-emerald-800">${payoutTotals.paid.toFixed(2)}</p>
                  <p className="mt-2 text-[11px] leading-snug text-gray-500">
                    {t("portalUi.paidHelp")}
                  </p>
                </div>
                <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
                  <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{t("portalUi.unpaidPayouts")}</p>
                  <p className="mt-1 text-2xl font-bold text-amber-800">${payoutTotals.unpaid.toFixed(2)}</p>
                  <p className="mt-2 text-[11px] leading-snug text-gray-500">
                    {t("portalUi.unpaidHelp")}
                  </p>
                </div>
              </div>
              <div className="grid gap-3 p-4 sm:grid-cols-2">
                <div className="rounded-lg border border-gray-100 bg-gray-50/50 p-4">
                  <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{t("portalUi.demoConversions")}</p>
                  <dl className="mt-2 space-y-1 text-sm">
                    <div className="flex justify-between gap-2">
                      <dt className="text-gray-600">{t("portalUi.earned")}</dt>
                      <dd className="font-medium text-gray-900">${payoutTotals.conversionEarned.toFixed(2)}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-gray-600">{t("portalUi.paid")}</dt>
                      <dd className="font-medium text-emerald-800">${payoutTotals.conversionPaid.toFixed(2)}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-gray-600">{t("portalUi.unpaid")}</dt>
                      <dd className="font-medium text-amber-800">${payoutTotals.conversionUnpaid.toFixed(2)}</dd>
                    </div>
                  </dl>
                  <p className="mt-2 text-[11px] leading-snug text-gray-500">
                    {t("portalUi.conversionRate", { amount: `$${SALES_CONVERSION_PAYOUT_DOLLARS}` })}
                  </p>
                </div>
                <div className="rounded-lg border border-gray-100 bg-gray-50/50 p-4">
                  <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{t("portalUi.engineSetup")}</p>
                  <dl className="mt-2 space-y-1 text-sm">
                    <div className="flex justify-between gap-2">
                      <dt className="text-gray-600">{t("portalUi.earned")}</dt>
                      <dd className="font-medium text-gray-900">${payoutTotals.setupEarned.toFixed(2)}</dd>
                    </div>
                  </dl>
                  <p className="mt-2 text-[11px] leading-snug text-gray-500">
                    ${setupPayoutRate.toFixed(0)} per completed setup/onboarding session.
                  </p>
                </div>
              </div>

              {earningsBreakdownMismatch && (
                <div className="px-4 py-3 text-xs text-amber-900 bg-amber-50 border-t border-amber-200">
                  {t("portalUi.ledgerDifference")}
                </div>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </main>

      <SalesPortalEarningsDialog
        earningsOpen={earningsInfoOpen}
        onEarningsOpenChange={setEarningsInfoOpen}
        stats={stats}
      />

      <Dialog open={!!declineDemoId} onOpenChange={(open) => !open && setDeclineDemoId(null)}>
        <DialogContent dir={i18n.dir()} className="sm:max-w-md">
          <DialogHeader className="text-start">
            <DialogTitle>{t("portalUi.declineTitle")}</DialogTitle>
            <DialogDescription>
              {t("portalUi.declineHelp")}
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={declineReason}
            onChange={(e) => setDeclineReason(e.target.value)}
            placeholder={t("portalUi.declinePlaceholder")}
            rows={4}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDeclineDemoId(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={!declineReason.trim() || declineDemo.isPending}
              onClick={() =>
                declineDemoId && declineDemo.mutate({ id: declineDemoId, reason: declineReason.trim() })
              }
            >
              {declineDemo.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : t("portalUi.declineDemo")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
    </>
  );
}
