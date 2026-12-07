import { useTranslation } from "react-i18next";
import { useMemo, useState, type ReactNode } from "react";
import {
  CRM_CHANNEL_LABEL,
  CRM_SOURCE_LABEL,
} from "@shared/leadConnectorWhiteLabel";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronDown, Loader2 } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  ACTIVATION_SECTION_DEFAULT_OPEN,
  formatActivationSectionCount,
} from "./adminActivationSectionState";

type ActivationSummary = {
  topMetrics: {
    totalUsers: number;
    activeUsers: number;
    shopifyInstalls: number;
    websiteSignups: number;
    payingCustomers: number;
    paidSubscribers: number;
    proTrialUsers: number;
    websitePaidUsers: number;
    shopifyPaidUsers: number;
    marketplacePaidUsers: number;
    ghlInstalls: number;
    ghlConnected?: number;
    ghlUnmatched?: number;
    freeUsers: number;
    trialUsers: number;
  };
  channelMetrics: Record<string, number>;
  usageMetrics: Record<string, number>;
  unmatchedGhlInstalls?: UnmatchedGhlInstall[];
  funnel: { key: string; label: string; count: number; percent: number }[];
};

type UnmatchedGhlInstall = {
  id: string;
  installDate: string | null;
  source: string;
  agency: string | null;
  subAccountName: string | null;
  locationId: string | null;
  companyId: string | null;
  status: "Unmatched";
  installationStatus: string;
  oauthRecoverable: boolean;
};

type ActivationGhlDetails = {
  agency: string | null;
  subAccountName: string | null;
  locationId: string | null;
  companyId: string | null;
  installDate: string | null;
  status: string;
  linkState: "Linked";
};

type ActivationBillingBadge = "free" | "trial" | "paid" | "canceled" | "expired";

type ActivationAccount = {
  id: string;
  name: string;
  email: string;
  source: string;
  plan: string;
  billingPlan: string;
  billingBadge: ActivationBillingBadge;
  subscriptionStatus: string;
  trialStatus: string;
  isPaying: boolean;
  isProTrial: boolean;
  paidBillingSource: string | null;
  whatsappConnected: boolean;
  shopifyStore?: string | null;
  whatsappHealth?: {
    state: string;
    reason: string | null;
    lastSuccessfulCheckAt: string | null;
    lastAttemptAt: string | null;
    temporarilyUnavailable: boolean;
    notificationStatus: string | null;
    confirmedAccountBlock: boolean;
    graphEntities?: { type?: string; canSend?: string | null; codes: (number | undefined)[] }[];
  };
  facebookConnected: boolean;
  instagramConnected: boolean;
  emailConnected: boolean;
  webchatConfigured: boolean;
  chatbotConfigured: boolean;
  shopifyConnected: boolean;
  ghlConnected: boolean;
  ghlDetails?: ActivationGhlDetails | null;
  conversationsCount: number;
  messagesSent: number;
  messagesReceived: number;
  messageSources: string[];
  unknownMessageSources: string[];
  warningFlags: string[];
  aiUsed: boolean;
  automationsActive: boolean;
  rgeEnabled: boolean;
  agentPageEnabled: boolean;
  inventoryConnected: boolean;
  lastRealActivity: string | null;
  lastActivity: string | null;
  createdAt: string | null;
};

function getAdminToken() {
  return localStorage.getItem("whachat_admin_token") || "";
}

function adminFetch(url: string, options: RequestInit & { timeoutMs?: number } = {}) {
  const token = getAdminToken();
  const { timeoutMs = 30_000, ...fetchOptions } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const extraHeaders = (fetchOptions.headers as Record<string, string> | undefined) ?? {};
  return fetch(url, {
    ...fetchOptions,
    signal: controller.signal,
    credentials: "include",
    headers: {
      ...(token ? { "x-admin-token": token } : {}),
      ...extraHeaders,
    },
  }).finally(() => clearTimeout(timer));
}

type ActivationAccountsResponse = {
  accounts?: ActivationAccount[];
  rows?: ActivationAccount[];
  total: number;
  error?: string;
};

function SubMetric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-2">
      <p className="text-[11px] font-medium uppercase tracking-wide text-gray-500">{label}</p>
      <p className="text-lg font-semibold text-gray-900">{value.toLocaleString()}</p>
    </div>
  );
}

function ActivationSection({
  title,
  countLabel,
  open,
  onOpenChange,
  testId,
  className = "rounded-xl border border-gray-200 bg-white",
  children,
}: {
  title: string;
  countLabel?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  testId: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className={className}>
      <CollapsibleTrigger
        type="button"
        data-testid={testId}
        className="flex w-full items-center gap-2 px-4 py-3 text-left hover:bg-black/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-green/40"
      >
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-gray-500 transition-transform duration-200 ${open ? "rotate-0" : "-rotate-90"}`}
          aria-hidden
        />
        <h3 className="min-w-0 flex-1 text-sm font-semibold text-gray-900">
          {title}
          {countLabel ? <span className="font-medium text-gray-500"> {countLabel}</span> : null}
        </h3>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="px-4 pb-4">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
function MetricCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mt-1 text-2xl font-bold text-gray-900">{value.toLocaleString()}</p>
    </div>
  );
}

const COMPACT_PILL =
  "inline-flex shrink-0 items-center rounded-full px-1.5 py-px text-[10px] font-medium leading-4";

const BILLING_BADGE_STYLES: Record<ActivationBillingBadge, string> = {
  free: "bg-gray-100 text-gray-600",
  trial: "bg-amber-100 text-amber-800",
  paid: "bg-emerald-100 text-emerald-800",
  canceled: "bg-red-100 text-red-700",
  expired: "bg-orange-100 text-orange-800",
};

function BoolBadge({ value }: { value: boolean }) {
  return (
    <span
      className={`${COMPACT_PILL} ${value ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-400"}`}
    >
      {value ? "Y" : "—"}
    </span>
  );
}

function BillingBadge({ row }: { row: ActivationAccount }) {
  const label = row.billingBadge.charAt(0).toUpperCase() + row.billingBadge.slice(1);
  const detail = row.paidBillingSource || row.billingPlan;
  return (
    <span className={`${COMPACT_PILL} ${BILLING_BADGE_STYLES[row.billingBadge]}`} title={detail}>
      {label}
    </span>
  );
}

function TrialBadge({ row }: { row: ActivationAccount }) {
  if (row.isProTrial) {
    return (
      <span className={`${COMPACT_PILL} bg-amber-100 text-amber-800`} title="Pro trial active">
        Trial
      </span>
    );
  }
  if (row.trialStatus === "expired") {
    return (
      <span className={`${COMPACT_PILL} bg-orange-100 text-orange-800`} title="Trial expired">
        Exp
      </span>
    );
  }
  return <span className="text-[10px] text-gray-400">—</span>;
}

function ChannelBadges({ row }: { row: ActivationAccount }) {
  const channels = [
    { key: "WA", on: row.whatsappConnected, label: "WhatsApp" },
    { key: "FB", on: row.facebookConnected, label: "Facebook Messenger" },
    { key: "IG", on: row.instagramConnected, label: "Instagram" },
    { key: "EM", on: row.emailConnected, label: "Email / Gmail" },
    { key: "WC", on: row.webchatConfigured, label: "Website Chat widget configured (installation not verified)" },
    { key: "BOT", on: row.chatbotConfigured, label: "Chatbot flow or AI full-auto mode enabled" },
    { key: "Shop", on: row.shopifyConnected, label: "Shopify" },
    { key: CRM_CHANNEL_LABEL, on: row.ghlConnected, label: row.ghlConnected ? "CRM linked (usable GHL integration)" : "CRM not connected" },
  ];
  return (
    <div className="flex flex-wrap items-center gap-0.5">
      {channels.map((c) => (
        <span
          key={c.key}
          title={`${c.label}: ${c.on ? "connected" : "not connected"}`}
          className={`${COMPACT_PILL} ${c.on ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-400"}`}
        >
          {c.key}
        </span>
      ))}
    </div>
  );
}

const MESSAGE_SOURCE_ABBR: Record<string, string> = {
  WhatsApp: "WA",
  Facebook: "FB",
  Instagram: "IG",
  Shopify: "Shop",
  CRM: "CRM",
  Unknown: "?",
};

function MessageSourceBadge({ row }: { row: ActivationAccount }) {
  if (row.messageSources.length > 0) {
    const short = row.messageSources.map((s) => MESSAGE_SOURCE_ABBR[s] ?? s).join("·");
    return (
      <span
        className={`${COMPACT_PILL} bg-green-50 text-green-800`}
        title={row.messageSources.join(", ")}
      >
        {short}
      </span>
    );
  }
  if (row.unknownMessageSources.length > 0) {
    return (
      <span
        className={`${COMPACT_PILL} bg-amber-100 text-amber-800`}
        title={`Unknown: ${row.unknownMessageSources.join(", ")}`}
      >
        ?
      </span>
    );
  }
  return <span className="text-[10px] text-gray-400">—</span>;
}

function WarningBadge({ flags }: { flags: string[] }) {
  if (flags.length === 0) return <span className="text-[10px] text-gray-400">—</span>;
  return (
    <span className={`${COMPACT_PILL} bg-amber-100 text-amber-800`} title={flags.join("; ")}>
      !
    </span>
  );
}

export function AdminActivationTab({ enabled }: { enabled: boolean }) {
  const { t } = useTranslation();
  const [source, setSource] = useState("all");
  const [plan, setPlan] = useState("all");
  const [channelConnected, setChannelConnected] = useState("all");
  const [hasConversations, setHasConversations] = useState("all");
  const [trial, setTrial] = useState("all");
  const [paying, setPaying] = useState("all");
  const [search, setSearch] = useState("");
  const [selectedAccount, setSelectedAccount] = useState<ActivationAccount | null>(null);
  const [channelsOpen, setChannelsOpen] = useState(ACTIVATION_SECTION_DEFAULT_OPEN.channels);
  const [usageOpen, setUsageOpen] = useState(ACTIVATION_SECTION_DEFAULT_OPEN.usage);
  const [funnelOpen, setFunnelOpen] = useState(ACTIVATION_SECTION_DEFAULT_OPEN.funnel);
  const [unmatchedOpen, setUnmatchedOpen] = useState(ACTIVATION_SECTION_DEFAULT_OPEN.unmatchedGhl);
  const [accountsOpen, setAccountsOpen] = useState(ACTIVATION_SECTION_DEFAULT_OPEN.accounts);

  const { data: summary, isLoading: summaryLoading } = useQuery<ActivationSummary>({
    queryKey: ["/api/admin/activation/summary"],
    queryFn: async () => {
      const res = await adminFetch("/api/admin/activation/summary");
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
    enabled,
  });

  const accountsQuery = useMemo(() => {
    const params = new URLSearchParams();
    if (source !== "all") params.set("source", source);
    if (plan !== "all") params.set("plan", plan);
    if (channelConnected !== "all") params.set("channelConnected", channelConnected);
    if (hasConversations !== "all") params.set("hasConversations", hasConversations);
    if (trial !== "all") params.set("trial", trial);
    if (paying !== "all") params.set("paying", paying);
    if (search.trim()) params.set("search", search.trim());
    params.set("limit", "200");
    return `/api/admin/activation/accounts?${params.toString()}`;
  }, [source, plan, channelConnected, hasConversations, trial, paying, search]);

  const {
    data: accountsData,
    isLoading: accountsLoading,
    isError: accountsError,
    error: accountsErrorDetail,
    refetch: refetchAccounts,
    isFetching: accountsFetching,
  } = useQuery<ActivationAccountsResponse>({
    queryKey: [accountsQuery],
    queryFn: async () => {
      const res = await adminFetch(accountsQuery);
      const body = (await res.json().catch(() => ({}))) as ActivationAccountsResponse & { error?: string };
      if (!res.ok) {
        throw new Error(body.error || `Failed to load accounts (${res.status})`);
      }
      if (body.error) {
        throw new Error(body.error);
      }
      return body;
    },
    enabled,
    retry: 1,
    staleTime: 30_000,
  });
  const refreshWhatsApp = useMutation({
    mutationFn: async (accountId: string) => {
      const response = await adminFetch(
        `/api/admin/activation/accounts/${encodeURIComponent(accountId)}/whatsapp-health`,
        { method: "POST" },
      );
      if (!response.ok) throw new Error("WhatsApp status refresh failed");
      await refetchAccounts();
    },
  });


  const accountRows = accountsData?.accounts ?? accountsData?.rows ?? [];

  if (summaryLoading) {
    return (
      <div className="flex justify-center py-16 text-gray-500">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  if (!summary) return null;

  const { topMetrics, channelMetrics, usageMetrics, funnel } = summary;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-semibold text-gray-900">Activation overview</h2>
        <p className="text-sm text-gray-500">
          Customer-channel activation excludes webchat, SMS, test/demo accounts, and orphan messages. WC and BOT indicate separate widget/automation setup.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard label="Total users" value={topMetrics.totalUsers} />
        <MetricCard label="Active users" value={topMetrics.activeUsers} />
        <MetricCard label="Paid subscribers" value={topMetrics.paidSubscribers} />
        <MetricCard label="Pro trial users" value={topMetrics.proTrialUsers} />
        <MetricCard label="Website paid (Stripe)" value={topMetrics.websitePaidUsers} />
        <MetricCard label="Shopify paid" value={topMetrics.shopifyPaidUsers} />
        <MetricCard label="Marketplace paid (CRM)" value={topMetrics.marketplacePaidUsers} />
        <MetricCard
          label="GHL Connected"
          value={topMetrics.ghlConnected ?? topMetrics.ghlInstalls}
        />
        <MetricCard label="GHL Unmatched" value={topMetrics.ghlUnmatched ?? 0} />
        <MetricCard label="Shopify installs" value={topMetrics.shopifyInstalls} />
        <MetricCard label="Website signups" value={topMetrics.websiteSignups} />
        <MetricCard label="Free users" value={topMetrics.freeUsers} />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <ActivationSection
          title="Channel connections"
          open={channelsOpen}
          onOpenChange={setChannelsOpen}
          testId="activation-section-channels"
        >
          <div className="grid gap-2 sm:grid-cols-2">
            {Object.entries(channelMetrics).map(([key, value]) => (
              <SubMetric
                key={key}
                label={key.replace(/([A-Z])/g, " $1").replace(/^./, (s) => s.toUpperCase())}
                value={value}
              />
            ))}
          </div>
        </ActivationSection>
        <ActivationSection
          title="Usage"
          open={usageOpen}
          onOpenChange={setUsageOpen}
          testId="activation-section-usage"
        >
          <div className="grid gap-2 sm:grid-cols-2">
            {Object.entries(usageMetrics).map(([key, value]) => (
              <SubMetric
                key={key}
                label={key.replace(/([A-Z])/g, " $1").replace(/^./, (s) => s.toUpperCase())}
                value={value}
              />
            ))}
          </div>
        </ActivationSection>
      </div>

      <ActivationSection
        title="Activation funnel"
        open={funnelOpen}
        onOpenChange={setFunnelOpen}
        testId="activation-section-funnel"
      >
        <div className="space-y-3">
          {funnel.map((step, idx) => (
            <div key={step.key} className="flex items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-sm font-semibold text-brand-green">
                {idx + 1}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="font-medium text-gray-900">{step.label}</span>
                  <span className="text-gray-600">
                    {step.count.toLocaleString()} ({step.percent}%)
                  </span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-gray-100">
                  <div
                    className="h-full rounded-full bg-brand-green transition-all"
                    style={{ width: `${Math.min(step.percent, 100)}%` }}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </ActivationSection>

      {(summary.unmatchedGhlInstalls?.length ?? 0) > 0 ? (
        <ActivationSection
          title="Unmatched GHL installs"
          countLabel={formatActivationSectionCount(summary.unmatchedGhlInstalls!.length)}
          open={unmatchedOpen}
          onOpenChange={setUnmatchedOpen}
          testId="activation-section-unmatched-ghl"
          className="rounded-xl border border-amber-200 bg-amber-50/40"
        >
          <p className="mb-3 text-xs text-gray-600">
            Marketplace installations not linked to a usable WhachatCRM account. Not counted as GHL Connected.
          </p>
          <div className="-mx-1 overflow-x-auto">
            <Table className="min-w-[920px] text-xs">
              <TableHeader>
                <TableRow className="whitespace-nowrap">
                  <TableHead>Install date</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead>Agency</TableHead>
                  <TableHead>Location / sub-account</TableHead>
                  <TableHead>Location ID</TableHead>
                  <TableHead>Company ID</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>OAuth</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summary.unmatchedGhlInstalls!.map((row) => (
                  <TableRow key={row.id} data-testid={`unmatched-ghl-${row.id}`}>
                    <TableCell className="py-1.5">
                      {row.installDate ? new Date(row.installDate).toLocaleDateString() : "—"}
                    </TableCell>
                    <TableCell className="py-1.5">{row.source}</TableCell>
                    <TableCell className="py-1.5">{row.agency || "—"}</TableCell>
                    <TableCell className="py-1.5">{row.subAccountName || "—"}</TableCell>
                    <TableCell className="py-1.5">
                      <code className="rounded bg-gray-100 px-1 text-[10px]">{row.locationId || "—"}</code>
                    </TableCell>
                    <TableCell className="py-1.5">
                      <code className="rounded bg-gray-100 px-1 text-[10px]">{row.companyId || "—"}</code>
                    </TableCell>
                    <TableCell className="py-1.5">
                      <span className={`${COMPACT_PILL} bg-amber-100 text-amber-800`} title="Needs linking">
                        Unmatched
                      </span>
                    </TableCell>
                    <TableCell className="py-1.5 text-gray-600">
                      {row.oauthRecoverable ? "Recoverable" : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </ActivationSection>
      ) : null}

      <ActivationSection
        title="Account activation"
        countLabel={formatActivationSectionCount(
          accountsData?.total ?? accountRows.length,
          (accountsData?.total ?? accountRows.length) === 1 ? "account" : "accounts",
        )}
        open={accountsOpen}
        onOpenChange={setAccountsOpen}
        testId="activation-section-accounts"
      >
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <p className="text-sm text-gray-500">
            {accountsLoading || accountsFetching
              ? "Loading accounts..."
              : accountsError
                ? "Could not load accounts"
                : `${accountsData?.total ?? accountRows.length} account(s)`}
          </p>
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name or email"
            className="max-w-xs"
          />
        </div>

        {accountsError ? (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <p className="font-medium">Failed to load account activation data</p>
            <p className="mt-1 text-red-700">
              {accountsErrorDetail instanceof Error
                ? accountsErrorDetail.message
                : "Unknown error"}
            </p>
            <button
              type="button"
              className="mt-2 text-sm font-medium text-red-900 underline"
              onClick={() => void refetchAccounts()}
            >
              Retry
            </button>
          </div>
        ) : null}

        <div className="mb-4 flex flex-wrap gap-2">
          {[
            { label: "Source", value: source, set: setSource, options: ["all", CRM_SOURCE_LABEL, "Shopify", "Website", "Partner"] },
            { label: "Plan", value: plan, set: setPlan, options: ["all", "free", "starter", "pro"] },
            { label: "Channel", value: channelConnected, set: setChannelConnected, options: ["all", "yes", "no"] },
            { label: "Conversations", value: hasConversations, set: setHasConversations, options: ["all", "yes", "no"] },
            { label: "Trial", value: trial, set: setTrial, options: ["all", "yes", "no"] },
            { label: "Paying", value: paying, set: setPaying, options: ["all", "yes", "no"] },
          ].map((filter) => (
            <div key={filter.label} className="flex items-center gap-1.5">
              <span className="text-xs text-gray-500">{filter.label}</span>
              <select
                value={filter.value}
                onChange={(e) => filter.set(e.target.value)}
                className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              >
                {filter.options.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>

        <div className="-mx-1 overflow-x-auto">
          <Table className="min-w-[1100px] text-xs">
            <TableHeader>
              <TableRow className="whitespace-nowrap">
                <TableHead className="min-w-[140px]">Account</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead>Billing</TableHead>
                <TableHead>Trial</TableHead>
                <TableHead
                  className="min-w-[168px]"
                  title="WA = WhatsApp · FB = Facebook Messenger · IG = Instagram · EM = Email / Gmail"
                >
                  Channels
                </TableHead>
                <TableHead
                  title="Conversation threads on WhatsApp, Messenger, Instagram, Shopify, and CRM (not plan usage)"
                >
                  Conversations
                </TableHead>
                <TableHead>Sent</TableHead>
                <TableHead>Recv</TableHead>
                <TableHead>Msg src</TableHead>
                <TableHead>Warn</TableHead>
                <TableHead>AI</TableHead>
                <TableHead>Auto</TableHead>
                <TableHead>Last activity</TableHead>
                <TableHead>Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accountsLoading && accountRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={15} className="py-8 text-center">
                    <Loader2 className="mx-auto h-5 w-5 animate-spin text-gray-400" />
                  </TableCell>
                </TableRow>
              ) : accountsError ? (
                <TableRow>
                  <TableCell colSpan={15} className="py-8 text-center text-sm text-gray-500">
                    No accounts loaded. Use Retry above or check server logs.
                  </TableCell>
                </TableRow>
              ) : accountRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={15} className="py-8 text-center text-sm text-gray-500">
                    No accounts match the current filters.
                  </TableCell>
                </TableRow>
              ) : (
                accountRows.map((row) => (
                  <TableRow
                    key={row.id}
                    className="whitespace-nowrap cursor-pointer hover:bg-gray-50"
                    onClick={() => setSelectedAccount(row)}
                    data-testid={`activation-account-${row.id}`}
                  >
                    <TableCell className="max-w-[180px] py-1.5">
                      <div className="truncate font-medium text-gray-900">{row.name}</div>
                      <div className="truncate text-[10px] text-gray-500">{row.email}</div>
                    </TableCell>
                    <TableCell className="py-1.5">{row.source}</TableCell>
                    <TableCell className="py-1.5 capitalize">{row.plan}</TableCell>
                    <TableCell className="py-1.5">
                      <BillingBadge row={row} />
                    </TableCell>
                    <TableCell className="py-1.5">
                      <TrialBadge row={row} />
                    </TableCell>
                    <TableCell className="py-1.5">
                      <ChannelBadges row={row} />
                      {row.whatsappHealth && (
                        <div className="mt-1 text-[10px] text-gray-600">
                          <div>{row.whatsappHealth.confirmedAccountBlock
                            ? t("whatsappAccountHealth.disabled")
                            : t("whatsappAccountHealth.providerObservation", { status: row.whatsappHealth.state.replaceAll("_", " ") })}</div>
                          {row.shopifyStore && <div>{row.shopifyStore}</div>}
                          {row.whatsappHealth.reason && <div>{t("whatsappAccountHealth.adminProvider", { reason: row.whatsappHealth.reason })}</div>}
                          {row.whatsappHealth.graphEntities?.map((entity, index) => (
                            <div key={index}>{[entity.type, entity.canSend, entity.codes.join(", ")].filter(Boolean).join(" · ")}</div>
                          ))}
                          {row.whatsappHealth.lastAttemptAt && (
                            <div>{t("whatsappAccountHealth.adminLastCheck", { time: new Date(row.whatsappHealth.lastAttemptAt).toLocaleString() })}</div>
                          )}
                          {row.whatsappHealth.temporarilyUnavailable && <div>{t("whatsappAccountHealth.adminLatestUnavailable")}</div>}
                          <div>{t("whatsappAccountHealth.adminEmail", { status: row.whatsappHealth.notificationStatus ?? "—" })}</div>
                          <button type="button" className="underline" disabled={refreshWhatsApp.isPending}
                            onClick={(event) => {
                              event.stopPropagation();
                              refreshWhatsApp.mutate(row.id);
                            }}>
                            {refreshWhatsApp.isError && refreshWhatsApp.variables === row.id
                              ? t("whatsappAccountHealth.adminRetry") : t("whatsappAccountHealth.adminRefresh")}
                          </button>
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="py-1.5 tabular-nums">{row.conversationsCount}</TableCell>
                    <TableCell className="py-1.5 tabular-nums">{row.messagesSent}</TableCell>
                    <TableCell className="py-1.5 tabular-nums">{row.messagesReceived}</TableCell>
                    <TableCell className="py-1.5">
                      <MessageSourceBadge row={row} />
                    </TableCell>
                    <TableCell className="py-1.5">
                      <WarningBadge flags={row.warningFlags} />
                    </TableCell>
                    <TableCell className="py-1.5">
                      <BoolBadge value={row.aiUsed} />
                    </TableCell>
                    <TableCell className="py-1.5">
                      <BoolBadge value={row.automationsActive} />
                    </TableCell>
                    <TableCell className="py-1.5 text-gray-600">
                      {(row.lastRealActivity || row.lastActivity)
                        ? new Date(row.lastRealActivity || row.lastActivity!).toLocaleDateString()
                        : "—"}
                    </TableCell>
                    <TableCell className="py-1.5 text-gray-600">
                      {row.createdAt ? new Date(row.createdAt).toLocaleDateString() : "—"}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </ActivationSection>

      <Sheet open={!!selectedAccount} onOpenChange={(open) => { if (!open) setSelectedAccount(null); }}>
        <SheetContent className="overflow-y-auto sm:max-w-md">
          {selectedAccount ? (
            <>
              <SheetHeader>
                <SheetTitle>{selectedAccount.name}</SheetTitle>
                <SheetDescription>{selectedAccount.email}</SheetDescription>
              </SheetHeader>
              <div className="mt-4 space-y-4 text-sm">
                <div className="rounded-lg border p-3 space-y-1">
                  <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Account</div>
                  <p>Source: {selectedAccount.source}</p>
                  <p>Plan: {selectedAccount.plan}</p>
                  <p>Billing: {selectedAccount.billingBadge}</p>
                </div>
                <div className="rounded-lg border p-3 space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Channels</div>
                  <ChannelBadges row={selectedAccount} />
                </div>
                {selectedAccount.ghlConnected && selectedAccount.ghlDetails ? (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 space-y-1">
                    <div className="text-xs font-semibold uppercase tracking-wide text-emerald-800">CRM linked</div>
                    <p>Agency: {selectedAccount.ghlDetails.agency || "—"}</p>
                    <p>Location / sub-account: {selectedAccount.ghlDetails.subAccountName || "—"}</p>
                    <p>
                      Location ID:{" "}
                      <code className="rounded bg-white px-1 text-xs">{selectedAccount.ghlDetails.locationId || "—"}</code>
                    </p>
                    <p>
                      Company ID:{" "}
                      <code className="rounded bg-white px-1 text-xs">{selectedAccount.ghlDetails.companyId || "—"}</code>
                    </p>
                    <p>
                      Install date:{" "}
                      {selectedAccount.ghlDetails.installDate
                        ? new Date(selectedAccount.ghlDetails.installDate).toLocaleDateString()
                        : "—"}
                    </p>
                    <p>Status: {selectedAccount.ghlDetails.status}</p>
                  </div>
                ) : (
                  <p className="text-xs text-gray-500">No usable GHL / CRM integration linked to this account.</p>
                )}
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}
