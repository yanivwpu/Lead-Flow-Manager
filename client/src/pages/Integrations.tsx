import { useMobileDataReadiness } from "@/hooks/use-mobile-data-readiness";
import { formatRegionalDate } from "@/lib/regionalFormatting";
import { integrationDisplay } from "@/lib/integrationDisplay";
import { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSubscription } from "@/lib/subscription-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { 
  Plug, Plus, Trash2, Copy, Check, ExternalLink,
  ShoppingCart, FileSpreadsheet, Users, CreditCard, Building2, Home,
  Webhook, Eye, EyeOff, RefreshCw,
  Calendar, Mail, Link2
} from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/lib/auth-context";
import { withUserQueryScope } from "@/lib/accountQueryScope";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  CRM_INTEGRATION_LABEL,
  CRM_RECONNECT_CTA,
  CRM_MARKETPLACE_CTA,
  CRM_NOT_CONNECTED_DESCRIPTION,
  CRM_OPENING_AUTHORIZATION,
} from "@shared/leadConnectorWhiteLabel";
import {
  deriveCrmMarketplaceConnectionState,
  type CrmMarketplaceConnectionState,
} from "@shared/ghlConnectionState";
import { crmIntegrationCardCopy } from "@/lib/crmIntegrationCardCopy";
import { resolveAuthenticatedAppLocale } from "@/lib/userLanguagePreference";
import {
  humanReadableCrmOAuthRecoveryMessage,
} from "@shared/ghlOAuthRecoveryMessages";
import { ShopifyManagePanel } from "@/components/integrations/ShopifyManagePanel";
import { getShopifyAppStoreListingUrl } from "@/lib/shopifyCheckout";

function integrationBrandLogoLetter(name: string) {
  const c = name.trim().charAt(0);
  if (c && /[A-Za-z0-9]/.test(c)) return c.toUpperCase();
  return "?";
}

/** Normalizes store URL to origin (scheme + host) for WooCommerce admin / REST URLs. */
function normalizeWooStoreUrlInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let withProto = trimmed;
  if (!/^https?:\/\//i.test(withProto)) {
    withProto = `https://${withProto}`;
  }
  try {
    const u = new URL(withProto);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname) return null;
    return `${u.protocol}//${u.host}`.replace(/\/$/, "");
  } catch {
    return null;
  }
}

/** Static brand marks under client/public/logos — same-origin only. */
const INTEGRATION_LOGO_BY_ID: Record<string, string> = {
  shopify: "/logos/shopify.svg",
  stripe: "/logos/stripe.svg",
  hubspot: "/logos/hubspot.svg",
  salesforce: "/logos/salesforce.svg",
  google_sheets: "/logos/google-sheets.svg",
  calendly: "/logos/calendly.svg",
  slack: "/logos/slack.svg",
  woocommerce: "/logos/woocommerce.svg",
  mailchimp: "/logos/mailchimp.svg",
  showcase_idx: "/logos/showcase-idx.svg",
};

function IntegrationBrandLogo({
  name,
  logoUrl,
  integrationId,
  className,
}: {
  name: string;
  logoUrl?: string;
  /** Optional id for integration-specific in-box scale (does not change layout). */
  integrationId?: string;
  className?: string;
}) {
  const letter = integrationBrandLogoLetter(name);
  if (integrationId === "leadconnector") {
    return (
      <div
        className={cn(
          "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-indigo-100 bg-indigo-50",
          className,
        )}
        aria-hidden
      >
        <Link2 className="h-5 w-5 text-indigo-600" />
      </div>
    );
  }
  const strongSizeBoost = integrationId === "salesforce";
  const imgSizeClass = strongSizeBoost
    ? "max-h-[115%] max-w-[115%] origin-center scale-[1.2]"
    : "max-h-full max-w-full";
  return (
    <div
      className={cn(
        "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-gray-100 bg-white",
        strongSizeBoost && "overflow-visible",
        className,
      )}
      aria-hidden
    >
      {logoUrl ? (
        <img
          src={logoUrl}
          alt=""
          className={cn("box-border object-contain object-center", imgSizeClass)}
          loading="lazy"
          decoding="async"
        />
      ) : (
        <span className="text-base font-semibold leading-none text-gray-700">{letter}</span>
      )}
    </div>
  );
}

function CalendlyTokenInstructions() {
  return (
    <div className="rounded-lg border border-blue-100 bg-blue-50/70 p-4 text-sm text-blue-950">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-medium">How to create your Calendly token</p>
          <p className="mt-1 text-xs leading-relaxed text-blue-900/90">
            Open Calendly, create a Personal Access Token, select the required access, then paste the token below.
          </p>
        </div>
        <Button asChild variant="outline" size="sm" className="h-8 shrink-0 border-blue-200 bg-white text-blue-700">
          <a href={CALENDLY_PAT_URL} target="_blank" rel="noreferrer">
            Open Calendly
            <ExternalLink className="ml-1 h-3 w-3" />
          </a>
        </Button>
      </div>
      <ol className="mt-3 list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-blue-900">
        <li>Go to Calendly → Integrations & Apps → API access.</li>
        <li>Create a Personal Access Token.</li>
        <li>Select required scopes before copying the token.</li>
      </ol>
      <div className="mt-3 rounded-md bg-white/80 p-3">
        <p className="text-xs font-medium text-blue-950">Required access</p>
        <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-blue-900">
          <li>Scheduling access</li>
          <li>Booking sync access</li>
          <li>
            <code className="rounded bg-blue-100 px-1 py-0.5">organizations:read</code>
          </li>
        </ul>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-blue-900/90">
        WhachatCRM will validate the token, load your event types, and sync only the event you select for this workspace.
      </p>
    </div>
  );
}

type CalendlyEventTypeOption = {
  uri: string;
  name: string;
  slug: string;
  schedulingUrl: string;
  durationMinutes: number | null;
  locationType: string;
};

function calendlyEventTypeMeta(option: CalendlyEventTypeOption): string {
  const parts: string[] = [];
  if (option.durationMinutes) parts.push(`${option.durationMinutes} min`);
  if (option.locationType) parts.push(option.locationType);
  return parts.join(" · ");
}

function CalendlyEventTypePicker({
  options,
  value,
  onChange,
  disabled,
}: {
  options: CalendlyEventTypeOption[];
  value: string;
  onChange: (uri: string) => void;
  disabled?: boolean;
}) {
  if (options.length === 0) {
    return (
      <p className="text-sm text-amber-800">
        No active Calendly event types were found for this account.
      </p>
    );
  }
  return (
    <RadioGroup value={value} onValueChange={onChange} className="grid gap-2" disabled={disabled}>
      {options.map((option) => {
        const selected = option.uri === value;
        return (
          <label
            key={option.uri}
            className={cn(
              "flex cursor-pointer items-start gap-3 rounded-lg border p-3",
              selected ? "border-blue-300 bg-blue-50/80" : "border-gray-200 bg-white",
              disabled && "cursor-not-allowed opacity-70",
            )}
            data-testid={`calendly-event-type-${option.slug || option.uri}`}
          >
            <RadioGroupItem value={option.uri} id={`calendly-event-${option.uri}`} className="mt-0.5" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-gray-900">{option.name}</p>
              <p className="text-xs text-gray-600">{calendlyEventTypeMeta(option) || "Event type"}</p>
              <p className="mt-1 break-all text-xs text-gray-500">{option.schedulingUrl}</p>
            </div>
          </label>
        );
      })}
    </RadioGroup>
  );
}

const WEBHOOK_EVENTS = [
  { id: "new_chat", label: "New Conversation", description: "When a new chat is created" },
  { id: "message_received", label: "Message Received", description: "When an inbound message arrives" },
  { id: "message_sent", label: "Message Sent", description: "When an outbound message is sent" },
  { id: "tag_changed", label: "Tag Changed", description: "When a chat's tag is updated" },
  { id: "pipeline_changed", label: "Pipeline Stage Changed", description: "When a deal moves stages" },
  { id: "followup_due", label: "Follow-up Due", description: "When a follow-up reminder is triggered" },
  { id: "chat_assigned", label: "Chat Assigned", description: "When a chat is assigned to a team member" },
];

type IntegrationCategory = "crm" | "commerce" | "scheduling" | "marketing" | "industry";

interface IntegrationConfig {
  id: string;
  name: string;
  icon: any;
  description: string;
  color: string;
  category: IntegrationCategory;
  /** Single-line summary on marketplace cards */
  tagline: string;
  fields: { key: string; label: string; placeholder: string; type?: string; helpText?: string }[];
  syncOptions?: {
    id: string;
    label: string;
    description: string;
    comingSoon?: boolean;
    required?: boolean;
  }[];
}

const CATEGORY_SECTIONS: { key: IntegrationCategory; title: string }[] = [
  { key: "crm", title: "CRM & Sales" },
  { key: "commerce", title: "Commerce & Revenue" },
  { key: "scheduling", title: "Scheduling & Ops" },
  { key: "marketing", title: "Marketing" },
  { key: "industry", title: "Industry-specific" },
];

type CrmMarketplaceInstallConfig = {
  configured: boolean;
  installUrl: string | null;
  marketplaceInstallUrl?: string | null;
  oauthAuthorizeUrl?: string;
  error: string | null;
};

type CrmOAuthRecoveryAttemptResult = {
  recovered: boolean;
  oauthRequired: boolean;
  reason: string | null;
  reasonCategory: string | null;
  httpStatus: number;
  raw: Record<string, unknown>;
};

type CrmConnectionStatus = {
  connected: boolean;
  tokenExpired?: boolean;
  installedInGhlNotConnected?: boolean;
  connectionState?: CrmMarketplaceConnectionState;
  recoverableOAuthInstalls?: number;
  canAccessCrmDiagnostics?: boolean;
  locationId?: string;
  companyId?: string;
  installedAt?: string;
};

type GhlOAuthAuthorizeDebugSnapshot = {
  authorizeUrl: string;
  includesVersionId: boolean;
  redirectUri: string;
  clientId: string | null;
  scope: string;
  statePresent: boolean;
  responseType: string | null;
  host: string;
  path: string;
  expectedCallbackExample: string;
  redirectUriMatchesAppOrigin: boolean;
  warnings: string[];
  notes: string[];
};

function CrmOAuthRecoveryResultPanel({
  result,
  showDiagnostics,
}: {
  result: CrmOAuthRecoveryAttemptResult;
  showDiagnostics: boolean;
}) {
  const humanMessage = humanReadableCrmOAuthRecoveryMessage({
    recovered: result.recovered,
    oauthRequired: result.oauthRequired,
    reason: result.reason,
    reasonCategory: result.reasonCategory,
    httpStatus: result.httpStatus,
    refreshed: result.raw.refreshed === true,
  });
  const panelClass = result.recovered
    ? "border-emerald-200 bg-emerald-50 text-emerald-950"
    : "border-amber-200 bg-amber-50 text-amber-950";

  return (
    <div
      className={`rounded-md border px-3 py-2 text-xs space-y-1.5 ${panelClass}`}
      role="status"
      data-testid="crm-oauth-recovery-result"
    >
      <p className="text-sm font-medium leading-snug">{humanMessage}</p>
      {showDiagnostics ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px]">
          <dt className="font-medium">recovered</dt>
          <dd>{String(result.recovered)}</dd>
          <dt className="font-medium">oauthRequired</dt>
          <dd>{String(result.oauthRequired)}</dd>
          <dt className="font-medium">reasonCategory</dt>
          <dd>{result.reasonCategory ?? "—"}</dd>
          <dt className="font-medium">reason</dt>
          <dd className="break-all">{result.reason ?? "—"}</dd>
        </dl>
      ) : null}
    </div>
  );
}

export function resolveCrmIntegrationCardState(
  status: CrmConnectionStatus | undefined,
): CrmMarketplaceConnectionState {
  if (status?.connectionState) return status.connectionState;
  return deriveCrmMarketplaceConnectionState({
    hasUsableTokens: Boolean(status?.connected),
    tokenExpired: Boolean(status?.tokenExpired),
    hasActiveMarketplaceInstall: Boolean(status?.installedInGhlNotConnected || status?.tokenExpired),
  });
}

const CALENDLY_PAT_URL = "https://calendly.com/integrations/api_webhooks";

const NATIVE_INTEGRATIONS: IntegrationConfig[] = [
  { 
    id: "leadconnector", 
    name: CRM_INTEGRATION_LABEL, 
    icon: Link2, 
    description: CRM_NOT_CONNECTED_DESCRIPTION, 
    color: "bg-indigo-600",
    category: "crm",
    tagline: CRM_NOT_CONNECTED_DESCRIPTION,
    fields: [],
    syncOptions: [
      { id: "sync_contacts", label: "Sync Contacts", description: "Keep leads synced between platforms" },
      { id: "sync_opportunities", label: "Sync Opportunities", description: "Sync deal and opportunity updates" },
    ]
  },
  { 
    id: "shopify", 
    name: "Shopify", 
    icon: ShoppingCart, 
    description: "Auto-create leads from new orders and customers", 
    color: "bg-green-500",
    category: "commerce",
    tagline: "Orders, customers & abandoned carts",
    fields: [],
    syncOptions: [
      { id: "new_orders", label: "New Orders", description: "Create a chat when a new order is placed" },
      { id: "abandoned_carts", label: "Abandoned Carts", description: "Create a chat for abandoned checkouts" },
      { id: "new_customers", label: "New Customers", description: "Create a chat when a customer signs up" },
    ]
  },
  {
    id: "woocommerce",
    name: "WooCommerce",
    icon: ShoppingCart,
    description:
      "Connect your WooCommerce store to sync customers, orders, and automate WhatsApp follow-ups.",
    color: "bg-violet-700",
    category: "commerce",
    tagline: "Customers, orders & WhatsApp follow-ups",
    fields: [],
    syncOptions: [
      { id: "new_orders", label: "New Orders", description: "Create a chat when a new order is placed" },
      { id: "new_customers", label: "New Customers", description: "Create a chat when a new customer is created" },
      { id: "order_updates", label: "Order updates", description: "Notify on order status changes" },
    ],
  },
  { 
    id: "google_sheets", 
    name: "Google Sheets", 
    icon: FileSpreadsheet, 
    description: "Export leads and conversations to spreadsheets", 
    color: "bg-emerald-500",
    category: "scheduling",
    tagline: "Export leads & conversations to Sheets",
    fields: [
      { key: "spreadsheetId", label: "Spreadsheet ID", placeholder: "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms", helpText: "Found in the spreadsheet URL after /d/" },
      { key: "serviceAccountEmail", label: "Service Account Email", placeholder: "your-service@project.iam.gserviceaccount.com", helpText: "Share your spreadsheet with this email" },
      { key: "privateKey", label: "Private Key (JSON)", placeholder: '{"type": "service_account", ...}', type: "password", helpText: "Full JSON key file contents" },
    ],
    syncOptions: [
      { id: "export_leads", label: "Export Leads", description: "Sync all leads to a sheet automatically" },
      { id: "export_conversations", label: "Export Conversations", description: "Log all messages to a sheet" },
    ]
  },
  { 
    id: "hubspot", 
    name: "HubSpot", 
    icon: Users, 
    description: "Sync WhachatCRM leads to HubSpot contacts. Token is validated on connect and stored encrypted.",
    color: "bg-orange-500",
    category: "crm",
    tagline: "HubSpot contact sync",
    fields: [
      { key: "accessToken", label: "Private App Access Token", placeholder: "pat-na1-xxxxx", type: "password", helpText: "HubSpot → Settings → Integrations → Private Apps. Scopes: crm.objects.contacts.read and crm.objects.contacts.write. Optional: create contact properties whachat_pipeline_stage and whachat_tag to map pipeline and tags." },
    ],
  },
  { 
    id: "salesforce", 
    name: "Salesforce", 
    icon: Building2, 
    description: "Enterprise CRM integration for leads and opportunities", 
    color: "bg-blue-500",
    category: "crm",
    tagline: "Enterprise CRM leads & opportunities",
    fields: [
      { key: "instanceUrl", label: "Instance URL", placeholder: "https://yourcompany.salesforce.com", helpText: "Your Salesforce org URL" },
      { key: "clientId", label: "Consumer Key", placeholder: "3MVG9...", helpText: "From Connected App settings" },
      { key: "clientSecret", label: "Consumer Secret", placeholder: "xxxxx", type: "password" },
      { key: "refreshToken", label: "Refresh Token", placeholder: "5Aep861...", type: "password", helpText: "OAuth refresh token" },
    ],
    syncOptions: [
      { id: "sync_leads", label: "Sync Leads", description: "Create Salesforce leads from WhatsApp chats" },
      { id: "sync_opportunities", label: "Sync Opportunities", description: "Create opportunities when deals close" },
    ]
  },
  { 
    id: "stripe", 
    name: "Stripe", 
    icon: CreditCard, 
    description: "Create leads from payments and subscriptions", 
    color: "bg-purple-500",
    category: "commerce",
    tagline: "Payments, customers & subscriptions",
    fields: [
      { key: "secretKey", label: "Secret Key", placeholder: "sk_live_xxxxx", type: "password", helpText: "Found in Stripe Dashboard > Developers > API keys" },
      { key: "webhookSecret", label: "Event Signing Secret", placeholder: "whsec_xxxxx", type: "password", helpText: "From Stripe event settings" },
    ],
    syncOptions: [
      { id: "new_customers", label: "New Customers", description: "Create a chat when someone pays" },
      { id: "failed_payments", label: "Failed Payments", description: "Alert on failed payment attempts" },
      { id: "subscription_changes", label: "Subscription Changes", description: "Track subscription upgrades/cancellations" },
    ]
  },
  { 
    id: "showcase_idx", 
    name: "Showcase IDX", 
    icon: Home, 
    description: "Lead and activity sync only — not listing inventory", 
    color: "bg-red-500",
    category: "industry",
    tagline: "Leads & activity (no listing sync)",
    fields: [
      { key: "apiKey", label: "API Key", placeholder: "xxxxx-xxxxx-xxxxx", type: "password", helpText: "From Showcase IDX dashboard" },
      { key: "siteId", label: "Site ID", placeholder: "12345", helpText: "Your Showcase IDX site identifier" },
    ],
    syncOptions: [
      { id: "new_leads", label: "New Leads", description: "Create a chat for new property inquiries" },
      { id: "saved_searches", label: "Saved Searches", description: "Alert when leads save property searches" },
      { id: "favorites", label: "Property Favorites", description: "Notify when leads favorite properties" },
    ]
  },
  { 
    id: "calendly", 
    name: "Calendly", 
    icon: Calendar, 
    description: "Auto-create leads when meetings are booked", 
    color: "bg-blue-600",
    category: "scheduling",
    tagline: "Meetings booked, cancellations & reschedules",
    fields: [
      {
        key: "accessToken",
        label: "Personal Access Token",
        placeholder: "eyJraWQiOiIxY...",
        type: "password",
        helpText: "Create this in Calendly from Integrations & Apps > API access. Select scheduling, booking sync, and organizations:read access.",
      },
    ],
    syncOptions: [
      { id: "new_bookings", label: "New Bookings", description: "Create a chat when someone books a meeting" },
      { id: "cancellations", label: "Cancellations", description: "Notify when meetings are cancelled" },
      { id: "reschedules", label: "Reschedules", description: "Update chat when meetings are rescheduled" },
    ]
  },
  { 
    id: "mailchimp", 
    name: "Mailchimp", 
    icon: Mail, 
    description: "Sync contacts to email lists and trigger campaigns", 
    color: "bg-yellow-500",
    category: "marketing",
    tagline: "Audiences, tags & automations",
    fields: [
      { key: "apiKey", label: "API Key", placeholder: "xxxxxxxx-us21", type: "password", helpText: "Found in Mailchimp > Account > Extras > API keys" },
      { key: "serverPrefix", label: "Server Prefix", placeholder: "us21", helpText: "The 'usX' at the end of your API key (e.g., us21)" },
      { key: "audienceId", label: "Audience ID", placeholder: "a1b2c3d4e5", helpText: "Found in Audience > Settings > Audience name and defaults" },
    ],
    syncOptions: [
      { id: "sync_contacts", label: "Sync Contacts", description: "Add WhatsApp contacts to your Mailchimp audience" },
      { id: "tag_subscribers", label: "Tag Subscribers", description: "Apply tags based on chat pipeline stages" },
      { id: "trigger_automations", label: "Trigger Automations", description: "Start email sequences when chats reach certain stages" },
    ]
  },
];

interface Webhook {
  id: string;
  name: string;
  url: string;
  secret: string;
  events: string[];
  isActive: boolean;
  lastTriggeredAt: string | null;
  failureCount: number;
  createdAt: string;
}

interface Integration {
  id: string;
  type: string;
  name: string;
  config: Record<string, any>;
  isActive: boolean;
  lastSyncAt: string | null;
  createdAt: string;
}

function WebhookUrlDisplay({ integrationType }: { integrationType: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [showInstructions, setShowInstructions] = useState(false);
  
  const baseUrl = window.location.origin;
  const { user } = useAuth();
  const webhookUrl = user ? `${baseUrl}/api/webhooks/${integrationType}/${user.id}` : '';
  
  const copyWebhookUrl = () => {
    navigator.clipboard.writeText(webhookUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  
  const getInstructions = () => {
    switch (integrationType) {
      case 'shopify':
        return [
          t("shopifyConnection.installStep"),
          t("shopifyConnection.approveStep"),
          t("shopifyConnection.syncStep"),
        ];
      case 'calendly':
        return [
          t("integrationSettings.calendlyTokenStep"),
          t("integrationSettings.calendlySetupStep"),
          t("integrationSettings.calendlySyncStep"),
        ];
      case 'stripe':
        return [
          "Go to Stripe Dashboard → Developers → Events",
          t("integrationSettings.stripeEndpointStep"),
          t("integrationSettings.pasteUrlStep"),
          t("integrationSettings.stripeSelectStep"),
          t("integrationSettings.stripeEndpointStep")
        ];
      case 'hubspot':
        return [
          t("integrationSettings.hubspotInbound"),
          t("integrationSettings.hubspotConnectStep"),
          "Open Manage → Sync now to push contacts to HubSpot.",
        ];
      default:
        return [t("integrationSettings.configureUrlStep")];
    }
  };
  
  if (!user) return null;
  
  return (
    <div className="mt-3 p-3 bg-gray-50 rounded-lg border border-gray-200">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-medium text-gray-600">{t("integrationSettings.connectionUrl")}</span>
        <Button
          variant="ghost"
          size="sm"
          className="h-6 text-xs"
          onClick={() => setShowInstructions(!showInstructions)}
        >
          {showInstructions ? t("integrationSettings.hideInstructions") : t("integrationSettings.setupInstructions")}
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <code dir="ltr" className="flex-1 bg-white px-2 py-1.5 rounded text-xs truncate border">
          {webhookUrl}
        </code>
        <Button 
          variant="outline" 
          size="icon" 
          className="h-7 w-7 shrink-0"
          aria-label={t("integrationSettings.copyUrl")}
          onClick={copyWebhookUrl}
        >
          {copied ? <Check className="h-3 w-3 text-green-500" /> : <Copy className="h-3 w-3" />}
        </Button>
      </div>
      {showInstructions && (
        <ol className="mt-3 text-xs text-gray-600 space-y-1 list-decimal list-inside">
          {getInstructions().map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function Integrations() {
  const { t, i18n } = useTranslation();
  const { data: subscription, isLoading: subLoading } = useSubscription();
  const { user, sessionAligned } = useAuth();
  const crmLocale = resolveAuthenticatedAppLocale(user?.language);
  const queryClient = useQueryClient();
  const [isWebhookDialogOpen, setIsWebhookDialogOpen] = useState(false);
  const [connectingIntegration, setConnectingIntegration] = useState<IntegrationConfig | null>(null);
  const [showSecret, setShowSecret] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [newWebhook, setNewWebhook] = useState({
    name: "",
    url: "",
    events: [] as string[],
  });
  const [integrationForm, setIntegrationForm] = useState<Record<string, string>>({});
  const [selectedSyncOptions, setSelectedSyncOptions] = useState<string[]>([]);
  const [showShopifyInfo, setShowShopifyInfo] = useState(false);
  const [showWooCommerceInfo, setShowWooCommerceInfo] = useState(false);
  const [wooForm, setWooForm] = useState({ storeUrl: "", consumerKey: "", consumerSecret: "" });
  const [wooError, setWooError] = useState<string | null>(null);
  const [wooSuccess, setWooSuccess] = useState(false);
  const [wooOrderHint, setWooOrderHint] = useState<string | null>(null);
  const wooStoreUrlInputRef = useRef<HTMLInputElement>(null);
  const [checkingLcConnection, setCheckingLcConnection] = useState(false);
  const [recoveringCrmOAuth, setRecoveringCrmOAuth] = useState(false);
  const [crmOAuthRecoveryResult, setCrmOAuthRecoveryResult] = useState<CrmOAuthRecoveryAttemptResult | null>(null);
  const [manageIntegrationId, setManageIntegrationId] = useState<string | null>(null);
  const shopifySetupLinkHandled = useRef(false);
  const [pendingDisconnectType, setPendingDisconnectType] = useState<string | null>(null);
  const [leadManageOpen, setLeadManageOpen] = useState(false);
  const [ghlOAuthDebugOpen, setGhlOAuthDebugOpen] = useState(false);
  const [ghlOAuthDebug, setGhlOAuthDebug] = useState<GhlOAuthAuthorizeDebugSnapshot | null>(null);
  const [ghlOAuthDebugLoading, setGhlOAuthDebugLoading] = useState(false);
  const [calendlyEventTypes, setCalendlyEventTypes] = useState<CalendlyEventTypeOption[]>([]);
  const [calendlySelectedEventTypeUri, setCalendlySelectedEventTypeUri] = useState("");
  const [calendlyEventTypesLoading, setCalendlyEventTypesLoading] = useState(false);
  const [calendlyEventTypesError, setCalendlyEventTypesError] = useState<string | null>(null);
  const [calendlyEventTypesLoaded, setCalendlyEventTypesLoaded] = useState(false);
  const [manageCalendlyEventTypeUri, setManageCalendlyEventTypeUri] = useState("");

  const integrationsEnabled = subscription?.limits?.integrationsEnabled;
  const maxWebhooks = (subscription?.limits as any)?.maxWebhooks || 0;

  const { data: webhooks = [], isLoading: webhooksLoading } = useQuery<Webhook[]>({
    queryKey: withUserQueryScope(["/api/webhooks"], user?.id),
    enabled: !!integrationsEnabled && !!user?.id && sessionAligned,
  });

  const { data: integrations = [], isLoading: integrationsLoading, isError: integrationsError, dataUpdatedAt: primaryDataUpdatedAt } = useQuery<Integration[]>({
    queryKey: withUserQueryScope(["/api/integrations"], user?.id),
    enabled: !!integrationsEnabled && !!user?.id && sessionAligned,
  });
  useMobileDataReadiness(!integrationsLoading && !integrationsError, primaryDataUpdatedAt);
  const calendlyRowForManage = integrations.find((i) => i.type === "calendly");
  const calendlyManageTypesQuery = useQuery({
    queryKey: withUserQueryScope(["/api/integrations", calendlyRowForManage?.id, "calendly-event-types"], user?.id),
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/integrations/${calendlyRowForManage!.id}/calendly-event-types`);
      return res.json() as Promise<{
        eventTypes: CalendlyEventTypeOption[];
        selectedEventTypeUri: string;
        selectionRequired: boolean;
      }>;
    },
    enabled: manageIntegrationId === "calendly" && !!calendlyRowForManage?.id && !!user?.id && sessionAligned,
  });

  useEffect(() => {
    const uri = calendlyManageTypesQuery.data?.selectedEventTypeUri;
    if (typeof uri === "string") setManageCalendlyEventTypeUri(uri);
  }, [calendlyManageTypesQuery.data?.selectedEventTypeUri]);

  const lcLocationId = integrations.find((i) => i.type === "gohighlevel")?.config?.locationId as
    | string
    | undefined;

  const {
    data: lcStatus,
    isFetching: lcStatusFetching,
    isError: lcStatusError,
    refetch: refetchLcStatus,
  } = useQuery<CrmConnectionStatus>({
    queryKey: ["/api/ext/connection-status", lcLocationId ?? ""],
    queryFn: async () => {
      const params = lcLocationId ? `?locationId=${encodeURIComponent(lcLocationId)}` : "";
      const res = await fetch(`/api/ext/connection-status${params}`, { credentials: "include" });
      if (!res.ok) {
        const snippet = (await res.text().catch(() => "")).slice(0, 200);
        console.warn("[CRM Integration] /api/ext/connection-status failed:", res.status, snippet);
        return { connected: false, tokenExpired: false, installedInGhlNotConnected: false, connectionState: "not_connected" as const };
      }
      return res.json() as Promise<CrmConnectionStatus>;
    },
    enabled: !!integrationsEnabled,
    placeholderData: { connected: false, tokenExpired: false, installedInGhlNotConnected: false, connectionState: "not_connected" },
  });

  const {
    data: crmInstallConfig,
    isFetching: crmInstallConfigFetching,
    refetch: refetchCrmInstallConfig,
  } = useQuery<CrmMarketplaceInstallConfig>({
    queryKey: ["/api/ext/marketplace-install"],
    queryFn: async () => {
      const res = await fetch("/api/ext/marketplace-install", { credentials: "include" });
      const data = (await res.json().catch(() => ({}))) as CrmMarketplaceInstallConfig;
      if (!res.ok) {
        return {
          configured: false,
          installUrl: null,
          error: data.error || "CRM install is not available right now.",
        };
      }
      return data;
    },
    enabled: !!integrationsEnabled,
    staleTime: 60_000,
  });

  const crmCard = crmIntegrationCardCopy(
    resolveCrmIntegrationCardState(lcStatus),
    t,
    crmLocale,
  );

  const attemptCrmOAuthRecovery = async (): Promise<CrmOAuthRecoveryAttemptResult> => {
    const res = await fetch("/api/ext/recover-oauth", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const raw = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const result: CrmOAuthRecoveryAttemptResult = {
      recovered: raw.recovered === true,
      oauthRequired: raw.oauthRequired === true,
      reason: typeof raw.reason === "string" ? raw.reason : null,
      reasonCategory: typeof raw.reasonCategory === "string" ? raw.reasonCategory : null,
      httpStatus: res.status,
      raw,
    };

    if (result.recovered) {
      await Promise.all([
        refetchLcStatus(),
        queryClient.invalidateQueries({ queryKey: ["/api/integrations"] }),
      ]);
    }

    return result;
  };

  const showCrmOAuthRecoveryToast = (result: CrmOAuthRecoveryAttemptResult) => {
    const description = humanReadableCrmOAuthRecoveryMessage({
      recovered: result.recovered,
      oauthRequired: result.oauthRequired,
      reason: result.reason,
      reasonCategory: result.reasonCategory,
      httpStatus: result.httpStatus,
      refreshed: result.raw.refreshed === true,
    });
    if (result.recovered) {
      toast({ title: crmCard.connectedToast, description });
      return;
    }
    toast({ title: crmCard.statusLabel, description, variant: "destructive" });
  };

  const runCrmOAuthRecovery = async () => {
    setRecoveringCrmOAuth(true);
    let redirectingToAuthorization = false;
    try {
      const recovery = await attemptCrmOAuthRecovery();
      if (recovery.recovered) {
        if (lcStatus?.canAccessCrmDiagnostics) setCrmOAuthRecoveryResult(recovery);
        else setCrmOAuthRecoveryResult(null);
        showCrmOAuthRecoveryToast(recovery);
        return;
      }
      if (recovery.oauthRequired !== false) {
        redirectingToAuthorization = true;
        if (lcStatus?.canAccessCrmDiagnostics) setCrmOAuthRecoveryResult(recovery);
        else setCrmOAuthRecoveryResult(null);
        startCrmFullOAuthAuthorization();
        return;
      }
      if (lcStatus?.canAccessCrmDiagnostics) {
        setCrmOAuthRecoveryResult(recovery);
      }
      showCrmOAuthRecoveryToast(recovery);
    } catch {
      const fallback: CrmOAuthRecoveryAttemptResult = {
        recovered: false,
        oauthRequired: true,
        reason: "network_error",
        reasonCategory: "other",
        httpStatus: 0,
        raw: {},
      };
      redirectingToAuthorization = true;
      if (lcStatus?.canAccessCrmDiagnostics) setCrmOAuthRecoveryResult(fallback);
      else setCrmOAuthRecoveryResult(null);
      startCrmFullOAuthAuthorization();
    } finally {
      if (!redirectingToAuthorization) setRecoveringCrmOAuth(false);
    }
  };

  const startCrmFullOAuthAuthorization = () => {
    const authorizeUrl = crmInstallConfig?.oauthAuthorizeUrl || "/api/ext/oauth-authorize";
    window.location.href = authorizeUrl;
  };

  const startCrmOAuthAuthorizeDebugPage = () => {
    const base = crmInstallConfig?.oauthAuthorizeUrl || "/api/ext/oauth-authorize";
    const separator = base.includes("?") ? "&" : "?";
    window.location.href = `${base}${separator}debug=1`;
  };

  const loadGhlOAuthDebug = async () => {
    if (!lcStatus?.canAccessCrmDiagnostics) return;
    setGhlOAuthDebugLoading(true);
    try {
      const res = await fetch("/api/ext/oauth-authorize-debug", { credentials: "include" });
      const data = (await res.json().catch(() => ({}))) as GhlOAuthAuthorizeDebugSnapshot & { error?: string };
      if (!res.ok) {
        toast({
          title: t("integrationSettings.oauthPreviewUnavailable"),
          description: t("integrationSettings.oauthPreviewHelp"),
          variant: "destructive",
        });
        return;
      }
      setGhlOAuthDebug(data);
      setGhlOAuthDebugOpen(true);
      console.info("[CRM OAuth debug]", data);
    } catch {
      toast({
        title: t("integrationSettings.oauthPreviewFailed"),
        description: t("integrationSettings.oauthPreviewHelp"),
        variant: "destructive",
      });
    } finally {
      setGhlOAuthDebugLoading(false);
    }
  };

  const openCrmMarketplace = async () => {
    let config = crmInstallConfig;
    if (!config || !config.configured) {
      const refreshed = await refetchCrmInstallConfig();
      config = refreshed.data;
    }
    const marketplaceUrl = config?.marketplaceInstallUrl || config?.installUrl;
    if (config?.configured && marketplaceUrl) {
      window.open(marketplaceUrl, "_blank", "noopener,noreferrer");
      return;
    }
    toast({
      title: t("integrationSettings.marketplaceUnavailable"),
      description:
        config?.error ||
        "The CRM marketplace install link is not configured. Use Connect CRM or Finish connection to authorize an already-installed app.",
      variant: "destructive",
    });
  };

  const {
    data: shopifyStatus,
    isFetching: shopifyStatusFetching,
  } = useQuery<{ connected: boolean; shop: string | null; syncEnabled: boolean; integrationId: string | null }>({
    queryKey: withUserQueryScope(["/api/shopify/connection-status"], user?.id),
    queryFn: async () => {
      const res = await fetch("/api/shopify/connection-status", { credentials: "include" });
      if (!res.ok) {
        return { connected: false, shop: null, syncEnabled: false, integrationId: null };
      }
      return res.json();
    },
    enabled: !!user?.id && sessionAligned,
    staleTime: 30_000,
  });

  // The post-install welcome action opens the existing Shopify manager directly.
  // A single fixed query value is recognized; no shop/user IDs or external URLs
  // are read from the query string. It never activates a workflow by itself.
  useEffect(() => {
    if (shopifySetupLinkHandled.current || !user?.id || !sessionAligned ||
        shopifyStatusFetching || !shopifyStatus) return;
    if (new URLSearchParams(window.location.search).get("setup") !== "shopify") return;
    shopifySetupLinkHandled.current = true;
    if (shopifyStatus.connected) {
      setManageIntegrationId("shopify");
    } else {
      setShowShopifyInfo(true);
    }
  }, [user?.id, sessionAligned, shopifyStatusFetching, shopifyStatus]);

  const shopifyConnected = !!shopifyStatus?.connected;

  const createWebhookMutation = useMutation({
    mutationFn: async (data: { name: string; url: string; events: string[] }) => {
      return apiRequest("POST", "/api/webhooks", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/webhooks"] });
      setIsWebhookDialogOpen(false);
      setNewWebhook({ name: "", url: "", events: [] });
    },
  });

  const toggleWebhookMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      return apiRequest("PATCH", `/api/webhooks/${id}`, { isActive });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/webhooks"] }),
  });

  const deleteWebhookMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest("DELETE", `/api/webhooks/${id}`);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/webhooks"] }),
  });

  const createIntegrationMutation = useMutation({
    mutationFn: async (data: { type: string; name: string; config: Record<string, any> }) => {
      const res = await apiRequest("POST", "/api/integrations", data);
      return res.json() as Promise<Record<string, unknown>>;
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/integrations"] });
      setConnectingIntegration(null);
      setIntegrationForm({});
      setSelectedSyncOptions([]);
      setCalendlyEventTypes([]);
      setCalendlySelectedEventTypeUri("");
      setCalendlyEventTypesLoaded(false);
      setCalendlyEventTypesError(null);
      const types = data?.calendlyEventTypes as string[] | undefined;
      if (data?.type === "calendly" && data?.calendlyEventSelectionRequired) {
        toast({
          title: "Select a Calendly event type",
          description: "Your account is connected. Choose which event belongs to this workspace before bookings can sync.",
        });
      } else if (data?.type === "calendly" && data?.message === "Existing Calendly webhook found and linked.") {
        toast({
          title: "Existing Calendly webhook linked",
          description: "Existing Calendly webhook found and linked.",
        });
      } else if (data?.type === "calendly" && data?.calendlyWebhookStatus === "failed") {
        toast({
          title: "Calendly connected",
          description:
            typeof data?.calendlySyncMessage === "string"
              ? data.calendlySyncMessage
              : "Booking link is connected. Booking confirmations will sync by polling.",
        });
      } else if (data?.type === "calendly" && data?.calendlySyncMode === "polling") {
        toast({
          title: "Calendly connected",
          description: "Booking link is connected. Booking confirmations will sync by polling.",
        });
      } else if (Array.isArray(types) && types.length > 0) {
        toast({
          title: "Calendly connected",
          description: `Event types: ${types.slice(0, 5).join(", ")}${types.length > 5 ? "…" : ""}`,
        });
      }
      if (data?.type === "hubspot") {
        toast({
          title: t("integrationSettings.hubspotConnected"),
          description: "Token validated. Use Manage → Sync now to push contacts.",
        });
      }
    },
    onError: (err: Error) => {
      const description = err.message || "Could not save integration";
      const brace = description.indexOf("{");
      let help = t("integrationSettings.tryAgain");
      if (brace >= 0) {
        try {
          const { errorCode } = JSON.parse(description.slice(brace)) as { errorCode?: string };
          if (errorCode === "missing_scopes") help = t("integrationSettings.missingScopes");
          if (errorCode === "invalid_token") help = t("integrationSettings.invalidCalendlyToken");
          if (errorCode === "organization_not_found") help = t("integrationSettings.noOrganization");
        } catch {
          // Use generic UI feedback when the provider returns a different error shape.
        }
      }
      toast({
        title: t("integrationSettings.connectionFailed"),
        description: help,
        variant: "destructive",
      });
    },
  });

  const toggleIntegrationMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      return apiRequest("PATCH", `/api/integrations/${id}`, { isActive });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/integrations"] });
      queryClient.invalidateQueries({ queryKey: ["/api/shopify/connection-status"] });
    },
  });

  const saveCalendlyEventTypeMutation = useMutation({
    mutationFn: async ({ id, eventTypeUri }: { id: string; eventTypeUri: string }) => {
      const res = await apiRequest("POST", `/api/integrations/${id}/calendly-event-type`, { eventTypeUri });
      return res.json() as Promise<{ selectedEventTypeName?: string }>;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/integrations"] });
      toast({
        title: t("integrationSettings.eventSelected"),
        description: data.selectedEventTypeName
          ? `${data.selectedEventTypeName} is now the booking event for this workspace.`
          : "This workspace will sync only the selected Calendly event.",
      });
    },
    onError: (err: Error) => {
      toast({
        title: t("integrationSettings.eventSaveFailed"),
        description: t("integrationSettings.tryAgain"),
        variant: "destructive",
      });
    },
  });

  const deleteIntegrationMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest("DELETE", `/api/integrations/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/integrations"] });
      queryClient.invalidateQueries({ queryKey: ["/api/shopify/connection-status"] });
      toast({
        title: pendingDisconnectType === "shopify"
          ? t("shopifyConnection.disconnectSuccess")
          : pendingDisconnectType === "calendly" ? "Calendly disconnected" : t("integrationSettings.integrationDisconnected"),
        description: pendingDisconnectType === "shopify"
          ? t("shopifyConnection.disconnectSuccessHelp")
          : pendingDisconnectType === "calendly"
            ? "Calendly token, booking link state, and booking sync connection were removed."
            : t("integrationSettings.integrationDisconnectedHelp"),
      });
      setManageIntegrationId(null);
      setPendingDisconnectType(null);
    },
    onError: (err: Error) => {
      toast({
        title: pendingDisconnectType === "shopify" ? t("shopifyConnection.disconnectError") : "Disconnect couldn't finish",
        description: pendingDisconnectType === "shopify"
          ? t("shopifyConnection.disconnectErrorHelp")
          : t("integrationSettings.disconnectFailed"),
        variant: "destructive",
      });
      setPendingDisconnectType(null);
    },
  });

  const syncIntegrationMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/integrations/${id}/sync`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
        message?: string;
        details?: string;
        lastHubSpotSync?: Record<string, unknown>;
        calendlySyncMode?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || data.message || `Sync could not finish (${res.status})`);
      }
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/integrations"] });
      const partial = data.success === false;
      const linkedExistingCalendlyWebhook = data.message === "Existing Calendly webhook found and linked.";
      const calendlyPollingSync = data.calendlySyncMode === "polling";
      const title = linkedExistingCalendlyWebhook
        ? "Existing Calendly webhook linked"
        : calendlyPollingSync
          ? "Bookings synced"
          : partial
            ? "Sync finished with issues"
            : t("integrationSettings.syncComplete");
      const description =
        (linkedExistingCalendlyWebhook && typeof data.message === "string" ? data.message : "") ||
        (typeof data.details === "string" && data.details) ||
        (typeof data.message === "string" && data.message) ||
        t("integrationSettings.syncFinished");
      toast({
        title,
        description,
        variant: partial ? "destructive" : "default",
      });
    },
    onError: (err: Error) => {
      queryClient.invalidateQueries({ queryKey: ["/api/integrations"] });
      toast({
        title: t("integrationSettings.syncIncomplete"),
        description: t("integrationSettings.tryAgain"),
        variant: "destructive",
      });
    },
  });

  const wooConnectMutation = useMutation({
    mutationFn: async (body: { storeUrl: string; consumerKey: string; consumerSecret: string }) => {
      const res = await fetch("/api/integrations/woocommerce/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        sampleOrders?: { id: number }[];
      };
      if (!res.ok) {
        throw new Error(data.error || "Connection could not be completed");
      }
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/integrations"] });
      setWooSuccess(true);
      setWooError(null);
      const n = data?.sampleOrders?.length ?? 0;
      setWooOrderHint(
        n > 0 ? `Fetched ${n} recent order${n === 1 ? "" : "s"} from your store (read test).` : null,
      );
    },
    onError: (err: Error) => {
      setWooSuccess(false);
      setWooError(err.message);
    },
  });

  useEffect(() => {
    if (!wooSuccess || !showWooCommerceInfo) return;
    const t = window.setTimeout(() => {
      setShowWooCommerceInfo(false);
      setWooSuccess(false);
      setWooOrderHint(null);
      setWooForm({ storeUrl: "", consumerKey: "", consumerSecret: "" });
      setWooError(null);
      wooConnectMutation.reset();
    }, 2000);
    return () => window.clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only close timer on success + modal open
  }, [wooSuccess, showWooCommerceInfo]);

  const openShopifyAppStore = () => {
    try {
      const u = new URL(getShopifyAppStoreListingUrl());
      if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("bad proto");
      window.open(u.href, "_blank", "noopener,noreferrer");
    } catch {
      toast({
        title: t("shopifyConnection.storeError"),
        description: t("shopifyConnection.storeErrorHelp"),
        variant: "destructive",
      });
    }
  };

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleEventToggle = (eventId: string) => {
    setNewWebhook(prev => ({
      ...prev,
      events: prev.events.includes(eventId)
        ? prev.events.filter(e => e !== eventId)
        : [...prev.events, eventId],
    }));
  };

  const handleSyncOptionToggle = (optionId: string) => {
    setSelectedSyncOptions((prev) =>
      prev.includes(optionId) ? prev.filter((o) => o !== optionId) : [...prev, optionId]
    );
  };

  const handleConnectIntegration = async () => {
    if (!connectingIntegration) return;
    const syncOptions =
      connectingIntegration.id === "hubspot"
        ? ["sync_contacts"]
        : selectedSyncOptions;
    if (connectingIntegration.id === "calendly") {
      const token = String(integrationForm.accessToken || "").trim();
      let selectedUri = calendlySelectedEventTypeUri;
      if (!calendlyEventTypesLoaded) {
        setCalendlyEventTypesLoading(true);
        setCalendlyEventTypesError(null);
        try {
          const res = await apiRequest("POST", "/api/integrations/calendly/preview-event-types", {
            accessToken: token,
          });
          const data = (await res.json()) as {
            eventTypes?: CalendlyEventTypeOption[];
            selectedEventTypeUri?: string;
            selectionRequired?: boolean;
          };
          const options = Array.isArray(data.eventTypes) ? data.eventTypes : [];
          setCalendlyEventTypes(options);
          setCalendlyEventTypesLoaded(true);
          selectedUri = data.selectedEventTypeUri || (options.length === 1 ? options[0].uri : "");
          setCalendlySelectedEventTypeUri(selectedUri);
          if (options.length > 1 && !selectedUri) {
            toast({
              title: t("integrationSettings.eventPick"),
              description: t("integrationSettings.eventPickHelp"),
            });
            return;
          }
        } catch (err) {
          const message = err instanceof Error ? err.message.replace(/^\d+:\s*/, "") : "Could not load Calendly event types.";
          setCalendlyEventTypesError(message);
          toast({ title: t("integrationSettings.eventLoadFailed"), description: message, variant: "destructive" });
          return;
        } finally {
          setCalendlyEventTypesLoading(false);
        }
      } else if (calendlyEventTypes.length > 1 && !selectedUri) {
        toast({
          title: t("integrationSettings.eventPick"),
          description: t("integrationSettings.eventPickHelp"),
        });
        return;
      }
      createIntegrationMutation.mutate({
        type: connectingIntegration.id,
        name: connectingIntegration.name,
        config: { ...integrationForm, syncOptions, selectedEventTypeUri: selectedUri },
      });
      return;
    }
    createIntegrationMutation.mutate({
      type: connectingIntegration.id,
      name: connectingIntegration.name,
      config: { ...integrationForm, syncOptions },
    });
  };

  const handleCheckLcConnection = async () => {
    setCheckingLcConnection(true);
    try {
      const params = new URLSearchParams();
      if (lcLocationId) params.set("locationId", lcLocationId);
      params.set("tryRecover", "1");
      const result = await fetch(`/api/ext/connection-status?${params.toString()}`, {
        credentials: "include",
      });
      const data = (result.ok ? await result.json() : null) as CrmConnectionStatus | null;
      await Promise.all([
        refetchLcStatus(),
        queryClient.invalidateQueries({ queryKey: ["/api/integrations"] }),
      ]);
      const checked = crmIntegrationCardCopy(
        resolveCrmIntegrationCardState(data ?? { connectionState: "not_connected", connected: false }),
        t,
        crmLocale,
      );
      toast({
        title: checked.statusLabel,
        description: checked.description,
        variant: checked.state === "connected" ? "default" : "destructive",
      });
    } catch {
      toast({ title: crmCard.statusLabel, description: crmCard.checkFailed, variant: "destructive" });
    } finally {
      setCheckingLcConnection(false);
    }
  };

  const handleDisconnectIntegration = (integrationId: string, integrationName: string, integrationType: string) => {
    const confirmed = window.confirm(
      integrationType === "shopify"
        ? t("shopifyConnection.disconnectConfirm")
        : integrationType === "calendly"
        ? "Disconnect Calendly? This removes the saved token, clears the booking link connection, and attempts to remove booking sync."
        : `Disconnect ${integrationName}? This removes the saved integration credentials.`
    );
    if (!confirmed) return;
    setPendingDisconnectType(integrationType);
    deleteIntegrationMutation.mutate(integrationId);
  };

  const getConnectedIntegration = (type: string) => {
    if (type === "leadconnector") {
      return integrations.find((i) => i.type === "gohighlevel");
    }
    return integrations.find((i) => i.type === type);
  };

  const managingIntegration = manageIntegrationId
    ? NATIVE_INTEGRATIONS.find((i) => i.id === manageIntegrationId)
    : undefined;
  const managingConnected = manageIntegrationId
    ? getConnectedIntegration(manageIntegrationId)
    : undefined;

  if (subLoading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <RefreshCw className="h-6 w-6 animate-spin text-gray-400" />
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="p-4 md:p-6 max-w-7xl mx-auto pb-20">
        <div className="mb-8 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-gray-900">{t("integrationSettings.integrations")}</h1>
            <p className="text-sm text-gray-500 mt-1">{t("integrationSettings.integrationsHelp")}</p>
          </div>
        </div>

        <Tabs dir={i18n.dir()} defaultValue="native" className="space-y-6">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="native" data-testid="tab-native">
              <Plug className="h-4 w-4 me-2" />
              {t("integrationSettings.native")}
            </TabsTrigger>
            <TabsTrigger value="webhooks" data-testid="tab-webhooks">
              <Webhook className="h-4 w-4 me-2" />
              {t("integrationSettings.connections")}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="native" className="space-y-12">
            {CATEGORY_SECTIONS.map(({ key, title }) => {
              const items = NATIVE_INTEGRATIONS.filter((i) => i.category === key);
              if (items.length === 0) return null;
              return (
                <section key={key} className="space-y-4">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">{integrationDisplay(t, title)}</h2>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {items.map((integration) => {
                      const connected = getConnectedIntegration(integration.id);
                      const isLeadConnector = integration.id === "leadconnector";
                      const lcConnected = !!lcStatus?.connected;
                      const lcInstalledNotConnected = isLeadConnector && crmCard.state === "installed_incomplete";
                      const lcTokenExpired = isLeadConnector && crmCard.state === "installed_expired";
                      const canAccessCrmDiagnostics = !!lcStatus?.canAccessCrmDiagnostics;
                      const wooConnected = integration.id === "woocommerce" && !!connected;
                      const calendlyConnected = integration.id === "calendly" && !!connected;
                      const calendlyCfg = calendlyConnected
                        ? (connected?.config as Record<string, unknown>)
                        : undefined;
                      const calendlyNeedsEvent =
                        calendlyCfg?.calendlyEventSelectionRequired === true ||
                        (calendlyConnected &&
                          !String(calendlyCfg?.calendlySelectedEventTypeUri || "").trim());
                      const calendlyEventName =
                        typeof calendlyCfg?.calendlySelectedEventTypeName === "string"
                          ? calendlyCfg.calendlySelectedEventTypeName.trim()
                          : "";
                      const shopifyManageConnected = integration.id === "shopify" && shopifyConnected;
                      const hubspotValidated =
                        integration.id === "hubspot" &&
                        !!connected &&
                        (connected.config as Record<string, unknown>)?.connectionStatus === "connected";

                      let primaryLabel = t("integrationSettings.connect");
                      let primaryDisabled = false;
                      let primaryAction: () => void = () => {
                        setConnectingIntegration(integration);
                        setIntegrationForm({});
                        setSelectedSyncOptions(integration.id === "hubspot" ? ["sync_contacts"] : []);
                        setCalendlyEventTypes([]);
                        setCalendlySelectedEventTypeUri("");
                        setCalendlyEventTypesLoaded(false);
                        setCalendlyEventTypesError(null);
                      };
                      let primaryTestId = `button-connect-${integration.id}`;

                      if (isLeadConnector) {
                        if (lcConnected) {
                          primaryTestId = "button-leadconnector-connected";
                          primaryLabel = crmCard.cta;
                          primaryDisabled = true;
                          primaryAction = () => {};
                        } else if (lcStatusFetching) {
                          primaryTestId = "button-install-leadconnector";
                          primaryDisabled = true;
                          primaryLabel = crmCard.cta;
                        } else if (lcInstalledNotConnected || lcTokenExpired) {
                          primaryTestId = "button-complete-oauth-leadconnector";
                          primaryLabel = recoveringCrmOAuth
                            ? crmCard.openingAuthorization
                            : crmCard.cta;
                          primaryDisabled = recoveringCrmOAuth;
                          primaryAction = runCrmOAuthRecovery;
                        } else {
                          primaryTestId = "button-install-leadconnector";
                          primaryLabel = crmCard.cta;
                          primaryAction = runCrmOAuthRecovery;
                        }
                      } else if (wooConnected) {
                        primaryLabel = t("integrationSettings.connected");
                        primaryDisabled = true;
                        primaryTestId = "button-woocommerce-connected";
                        primaryAction = () => {};
                      } else if (calendlyConnected) {
                        primaryLabel = t("integrationSettings.manage");
                        primaryTestId = "button-calendly-connected";
                        primaryAction = () => setManageIntegrationId(integration.id);
                      } else if (shopifyManageConnected) {
                        primaryLabel = t("commerceEngine.manage");
                        primaryTestId = "button-manage-shopify";
                        primaryAction = () => setManageIntegrationId(integration.id);
                      } else if (connected && integration.id !== "shopify") {
                        primaryLabel = t("integrationSettings.manage");
                        primaryTestId = `button-manage-${integration.id}`;
                        primaryAction = () => setManageIntegrationId(integration.id);
                      } else if (integration.id === "shopify") {
                        primaryLabel = t("commerceEngine.start");
                        primaryAction = () => setShowShopifyInfo(true);
                      } else if (integration.id === "woocommerce") {
                        primaryAction = () => setShowWooCommerceInfo(true);
                      }

                      return (
                        <div
                          key={integration.id}
                          className="flex h-full min-h-[200px] flex-col rounded-xl border border-gray-200 bg-white p-5 shadow-sm transition-shadow hover:shadow-md"
                          data-testid={`integration-card-${integration.id}`}
                        >
                          <div className="flex items-center gap-3">
                            <IntegrationBrandLogo
                              name={integration.name}
                              logoUrl={INTEGRATION_LOGO_BY_ID[integration.id]}
                              integrationId={integration.id}
                            />
                            <div className="min-w-0 flex-1 flex items-center gap-2">
                              <h3 className="text-sm font-semibold leading-snug text-gray-900">
                                {isLeadConnector ? crmCard.label : integration.name}
                              </h3>
                              {(wooConnected ||
                                (calendlyConnected && !calendlyNeedsEvent) ||
                                shopifyManageConnected ||
                                hubspotValidated ||
                                (isLeadConnector && lcConnected)) && (
                                <Badge
                                  variant="outline"
                                  className="shrink-0 border-emerald-200 bg-emerald-50 text-[10px] font-semibold uppercase tracking-wide text-emerald-800"
                                >
                                  {isLeadConnector ? crmCard.statusLabel : shopifyManageConnected ? t("shopifyConnection.active") : t("integrationSettings.connected")}
                                </Badge>
                              )}
                              {calendlyNeedsEvent && (
                                <Badge
                                  variant="outline"
                                  className="shrink-0 border-amber-200 bg-amber-50 text-[10px] font-semibold uppercase tracking-wide text-amber-900"
                                >
                                  Select event type
                                </Badge>
                              )}
                              {isLeadConnector && crmCard.state === "installed_incomplete" && (
                                <Badge
                                  variant="outline"
                                  className="shrink-0 border-amber-200 bg-amber-50 text-[10px] font-semibold tracking-wide text-amber-900"
                                >
                                  {crmCard.statusLabel}
                                </Badge>
                              )}
                              {isLeadConnector && crmCard.state === "installed_expired" && (
                                <Badge
                                  variant="outline"
                                  className="shrink-0 border-amber-200 bg-amber-50 text-[10px] font-semibold tracking-wide text-amber-900"
                                >
                                  {crmCard.statusLabel}
                                </Badge>
                              )}
                              {isLeadConnector && crmCard.state === "not_connected" && !lcStatusFetching && (
                                <Badge
                                  variant="outline"
                                  className="shrink-0 border-gray-200 bg-gray-50 text-[10px] font-semibold tracking-wide text-gray-600"
                                >
                                  {crmCard.statusLabel}
                                </Badge>
                              )}
                            </div>
                          </div>
                          <p className="mt-3 flex-1 text-sm leading-snug text-gray-500 line-clamp-2">
                            {isLeadConnector
                              ? crmCard.description
                              : calendlyNeedsEvent
                                ? t("integrationSettings.eventSelect")
                                : calendlyEventName || (integration.id === "shopify" ? t("shopifyConnection.tagline") : integrationDisplay(t, integration.tagline))}
                          </p>
                          <div className="mt-5 space-y-2">
                            <Button
                              variant="outline"
                              size="sm"
                              className="w-full border-gray-200 bg-white font-medium text-gray-900 shadow-none hover:bg-gray-50"
                              disabled={primaryDisabled || (isLeadConnector && recoveringCrmOAuth)}
                              onClick={() => {
                                void primaryAction();
                              }}
                              data-testid={primaryTestId}
                            >
                              {lcStatusFetching && isLeadConnector ? (
                                <span className="inline-flex items-center gap-2">
                                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-gray-400" />
                                  {crmCard.loading}
                                </span>
                              ) : lcConnected && isLeadConnector ? (
                                <span className="inline-flex items-center justify-center gap-1.5 text-emerald-800">
                                  <Check className="h-3.5 w-3.5" aria-hidden />
                                  {crmCard.cta}
                                </span>
                              ) : shopifyStatusFetching && integration.id === "shopify" ? (
                                <span className="inline-flex items-center gap-2">
                                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-gray-400" />
                                  {t("shopifyConnection.loading")}
                                </span>
                              ) : wooConnected ? (
                                <span className="inline-flex items-center justify-center gap-1.5 text-emerald-800">
                                  <Check className="h-3.5 w-3.5" aria-hidden />
                                  {t("integrationSettings.connected")}
                                </span>
                              ) : recoveringCrmOAuth && isLeadConnector ? (
                                <span className="inline-flex items-center gap-2">
                                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-gray-400" />
                                  {crmCard.openingAuthorization}
                                </span>
                              ) : (
                                primaryLabel
                              )}
                            </Button>
                            {wooConnected && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-auto w-full py-1 text-xs text-gray-600 hover:text-gray-900"
                                onClick={() => setManageIntegrationId(integration.id)}
                                data-testid={`button-${integration.id}-manage`}
                              >
                                {t("integrationSettings.manageIntegration")}
                              </Button>
                            )}
                            {isLeadConnector && recoveringCrmOAuth && (
                              <p className="text-xs text-gray-600" role="status">
                                {crmCard.openingAuthorization}
                              </p>
                            )}
                            {isLeadConnector && canAccessCrmDiagnostics && crmOAuthRecoveryResult && (
                              <CrmOAuthRecoveryResultPanel
                                result={crmOAuthRecoveryResult}
                                showDiagnostics
                              />
                            )}
                            {isLeadConnector &&
                              canAccessCrmDiagnostics &&
                              !lcConnected &&
                              crmOAuthRecoveryResult &&
                              !crmOAuthRecoveryResult.recovered && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="w-full border-gray-200 font-medium"
                                onClick={startCrmFullOAuthAuthorization}
                                data-testid="button-try-full-oauth-leadconnector"
                              >
                                {crmCard.reconnectCta}
                              </Button>
                            )}
                            {isLeadConnector && canAccessCrmDiagnostics && !lcConnected && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-auto w-full py-1 text-xs text-gray-600 hover:text-gray-900"
                                onClick={() => void loadGhlOAuthDebug()}
                                disabled={ghlOAuthDebugLoading}
                                data-testid="button-ghl-oauth-debug"
                              >
                                {ghlOAuthDebugLoading
                                  ? crmCard.loadingPreview
                                  : crmCard.previewConnectionUrl}
                              </Button>
                            )}
                            {isLeadConnector && lcConnected && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-auto w-full py-1 text-xs text-gray-600 hover:text-gray-900"
                                onClick={() => setLeadManageOpen(true)}
                                data-testid="button-leadconnector-manage"
                              >
                                {crmCard.manageCta}
                              </Button>
                            )}
                            {isLeadConnector && lcStatusError && (
                              <p className="text-xs text-amber-800" role="alert">
                                {crmCard.verifyError}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}

            <div className="rounded-xl border border-gray-200 bg-gray-50/50 px-6 py-8 text-center">
              <p className="text-sm text-gray-500">
                Need a specific integration? Connect with Zapier, Make.com, or{" "}
                <a href="/contact" className="text-gray-900 underline underline-offset-2 hover:text-gray-700">
                  contact us
                </a>{" "}
                to request a native integration.
              </p>
            </div>
          </TabsContent>

          <TabsContent value="webhooks" className="space-y-4">
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-lg">{t("integrationSettings.workflowConnections")}</CardTitle>
                    <CardDescription>
                      Share selected WhachatCRM events with tools like Zapier, Make.com, or your own apps
                    </CardDescription>
                  </div>
                  <Button 
                    size="sm" 
                    className="bg-brand-green hover:bg-brand-green/90"
                    disabled={webhooks.length >= maxWebhooks}
                    onClick={() => setIsWebhookDialogOpen(true)}
                    data-testid="button-add-webhook"
                  >
                    <Plus className="h-4 w-4 me-1" />
                    {t("integrationSettings.addConnection")}
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {webhooksLoading ? (
                  <div className="flex items-center justify-center py-8">
                    <RefreshCw className="h-5 w-5 animate-spin text-gray-400" />
                  </div>
                ) : webhooks.length === 0 ? (
                  <div className="text-center py-8 text-gray-500">
                    <Webhook className="h-10 w-10 mx-auto mb-3 text-gray-300" />
                    <p className="font-medium">{t("integrationSettings.noConnections")}</p>
                    <p className="text-sm">{t("integrationSettings.noConnectionsHelp")}</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {webhooks.map((webhook) => (
                      <div 
                        key={webhook.id} 
                        className="border rounded-lg p-4 space-y-3"
                        data-testid={`webhook-item-${webhook.id}`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <div className={`w-2 h-2 rounded-full ${webhook.isActive ? 'bg-green-500' : 'bg-gray-300'}`} />
                            <span className="font-medium">{webhook.name}</span>
                            {webhook.failureCount > 0 && (
                              <Badge variant="destructive" className="text-xs">
                                Needs retry
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <Switch
                              checked={webhook.isActive}
                              onCheckedChange={(checked) => toggleWebhookMutation.mutate({ id: webhook.id, isActive: checked })}
                              data-testid={`switch-webhook-${webhook.id}`}
                            />
                            <Button 
                              variant="ghost" 
                              size="icon" 
                              className="h-8 w-8 text-red-500 hover:text-red-600 hover:bg-red-50"
                              onClick={() => deleteWebhookMutation.mutate(webhook.id)}
                              data-testid={`button-delete-webhook-${webhook.id}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                        <div className="text-sm space-y-2">
                          <div className="flex items-center gap-2 text-gray-500">
                            <span className="shrink-0">URL:</span>
                            <code className="flex-1 bg-gray-50 px-2 py-1 rounded text-xs truncate">{webhook.url}</code>
                            <Button 
                              variant="ghost" 
                              size="icon" 
                              className="h-6 w-6 shrink-0"
                              onClick={() => copyToClipboard(webhook.url, `url-${webhook.id}`)}
                            >
                              {copiedId === `url-${webhook.id}` ? <Check className="h-3 w-3 text-green-500" /> : <Copy className="h-3 w-3" />}
                            </Button>
                          </div>
                          <div className="flex items-center gap-2 text-gray-500">
                            <span className="shrink-0">Secret:</span>
                            <code className="flex-1 bg-gray-50 px-2 py-1 rounded text-xs truncate">
                              {showSecret === webhook.id ? webhook.secret : "••••••••••••••••"}
                            </code>
                            <Button 
                              variant="ghost" 
                              size="icon" 
                              className="h-6 w-6 shrink-0"
                              onClick={() => setShowSecret(showSecret === webhook.id ? null : webhook.id)}
                            >
                              {showSecret === webhook.id ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                            </Button>
                            <Button 
                              variant="ghost" 
                              size="icon" 
                              className="h-6 w-6 shrink-0"
                              onClick={() => copyToClipboard(webhook.secret, `secret-${webhook.id}`)}
                            >
                              {copiedId === `secret-${webhook.id}` ? <Check className="h-3 w-3 text-green-500" /> : <Copy className="h-3 w-3" />}
                            </Button>
                          </div>
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            {webhook.events.map((event) => (
                              <Badge key={event} variant="secondary" className="text-xs">
                                {integrationDisplay(t, WEBHOOK_EVENTS.find(e => e.id === event)?.label || event)}
                              </Badge>
                            ))}
                          </div>
                        </div>
                      </div>
                    ))}
                    <p className="text-xs text-gray-400 text-center pt-2">
                      {webhooks.length} of {maxWebhooks} workflow connections used
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-lg">{t("integrationSettings.webhookHelp")}</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-gray-600 space-y-3">
                <p>
                  Workflow connections let WhachatCRM share selected events with your other applications when something important happens.
                </p>
                <div className="bg-gray-50 rounded-lg p-4 space-y-2">
                  <p className="font-medium text-gray-900">{t("integrationSettings.zapHelp")}</p>
                  <ol className="list-decimal list-inside space-y-1 text-gray-600">
                    <li>{t("integrationSettings.zapCreate")}</li>
                    <li>{t("integrationSettings.zapTrigger")}</li>
                    <li>{t("integrationSettings.zapCopy")}</li>
                    <li>{t("integrationSettings.zapPaste")}</li>
                  </ol>
                </div>
                <p className="text-xs text-gray-500">
                  Advanced users can verify each event with the included signature header.
                </p>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {/* Workflow connection dialog */}
        <Dialog open={isWebhookDialogOpen} onOpenChange={setIsWebhookDialogOpen}>
          <DialogContent dir={i18n.dir()} className="max-w-md h-[90vh] sm:h-auto sm:max-h-[85vh] flex flex-col p-0 overflow-hidden">
            <DialogHeader className="flex-shrink-0 p-6 pb-2">
              <DialogTitle>{t("integrationSettings.createConnection")}</DialogTitle>
              <DialogDescription>
                {t("integrationSettings.webhookFormHelp")}
              </DialogDescription>
            </DialogHeader>
            <div className="flex-1 overflow-y-auto space-y-4 p-6 pt-2">
              <div className="space-y-2">
                <Label htmlFor="webhook-name">{t("common.name")}</Label>
                <Input
                  id="webhook-name"
                  value={newWebhook.name}
                  onChange={(e) => setNewWebhook(prev => ({ ...prev, name: e.target.value }))}
                  data-testid="input-webhook-name"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="webhook-url">{t("integrationSettings.connectionUrl")}</Label>
                <Input
                  id="webhook-url" dir="ltr"
                  placeholder="https://hooks.zapier.com/..."
                  value={newWebhook.url}
                  onChange={(e) => setNewWebhook(prev => ({ ...prev, url: e.target.value }))}
                  data-testid="input-webhook-url"
                />
              </div>
              <div className="space-y-2">
                <Label>{t("integrationSettings.eventsToSend")}</Label>
                <div className="space-y-2 max-h-48 overflow-y-auto border rounded-md p-3">
                  {WEBHOOK_EVENTS.map((event) => (
                    <div key={event.id} className="flex items-start gap-2">
                      <Checkbox
                        id={`event-${event.id}`}
                        checked={newWebhook.events.includes(event.id)}
                        onCheckedChange={() => handleEventToggle(event.id)}
                        data-testid={`checkbox-event-${event.id}`}
                      />
                      <div className="grid gap-0.5 leading-none">
                        <label htmlFor={`event-${event.id}`} className="text-sm font-medium cursor-pointer">
                          {integrationDisplay(t, event.label)}
                        </label>
                        <p className="text-xs text-gray-500">{integrationDisplay(t, event.description)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <DialogFooter className="flex-shrink-0 border-t p-6 mt-0">
              <Button variant="outline" onClick={() => setIsWebhookDialogOpen(false)}>{t("common.cancel")}</Button>
              <Button 
                onClick={() => createWebhookMutation.mutate(newWebhook)}
                disabled={!newWebhook.name || !newWebhook.url || newWebhook.events.length === 0 || createWebhookMutation.isPending}
                className="bg-brand-green hover:bg-brand-green/90"
                data-testid="button-save-webhook"
              >
                {createWebhookMutation.isPending ? t("integrationSettings.creating") : t("integrationSettings.saveConnection")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Shopify App Store Install Dialog */}
        <Dialog open={showShopifyInfo} onOpenChange={setShowShopifyInfo}>
          <DialogContent dir={i18n.dir()} className="max-w-md">
            <DialogHeader>
              <div className="flex items-center gap-3">
                <IntegrationBrandLogo
                  name="Shopify"
                  logoUrl={INTEGRATION_LOGO_BY_ID.shopify}
                  integrationId="shopify"
                />
                <div>
                  <DialogTitle>{t("shopifyConnection.installTitle")}</DialogTitle>
                  <DialogDescription>
                    {t("shopifyConnection.installDescription")}
                  </DialogDescription>
                </div>
              </div>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-sm text-blue-800 space-y-1">
                <p className="font-medium">{t("shopifyConnection.pricingTitle")}</p>
                <p className="text-xs">
                  {t("shopifyConnection.pricingDescription")}
                </p>
              </div>
            </div>
            <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" onClick={() => setShowShopifyInfo(false)}>
                {t("common.close")}
              </Button>
              <Button
                type="button"
                onClick={openShopifyAppStore}
                className="bg-green-600 hover:bg-green-700 text-white"
                data-testid="button-shopify-app-store"
              >
                <ShoppingCart className="h-4 w-4 me-2" />
                {t("shopifyConnection.installAction")}
                <ExternalLink className="h-3 w-3 ms-2" />
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* WooCommerce — REST API key connection */}
        <Dialog
          open={showWooCommerceInfo}
          onOpenChange={(open) => {
            setShowWooCommerceInfo(open);
            if (open) {
              setWooError(null);
              setWooSuccess(false);
              setWooOrderHint(null);
            } else {
              setWooError(null);
              setWooSuccess(false);
              setWooOrderHint(null);
              setWooForm({ storeUrl: "", consumerKey: "", consumerSecret: "" });
              wooConnectMutation.reset();
            }
          }}
        >
          <DialogContent dir={i18n.dir()} className="max-w-lg max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <div className="flex items-center gap-3">
                <IntegrationBrandLogo
                  name="WooCommerce"
                  logoUrl={INTEGRATION_LOGO_BY_ID.woocommerce}
                  integrationId="woocommerce"
                />
                <div>
                  <DialogTitle>{t("integrationSettings.wooConnect")}</DialogTitle>
                  <DialogDescription>
                    Connect your WooCommerce store to sync customers, orders, and automate WhatsApp follow-ups.
                  </DialogDescription>
                </div>
              </div>
            </DialogHeader>

            {wooSuccess ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-center text-sm text-emerald-900">
                <p className="font-semibold">{t("integrationSettings.connectedSuccess")}</p>
                {wooOrderHint && <p className="mt-2 text-xs text-emerald-800">{wooOrderHint}</p>}
              </div>
            ) : (
              <form
                id="woo-connect-form"
                className="space-y-4 py-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  setWooError(null);
                  wooConnectMutation.mutate({
                    storeUrl: wooForm.storeUrl.trim(),
                    consumerKey: wooForm.consumerKey.trim(),
                    consumerSecret: wooForm.consumerSecret.trim(),
                  });
                }}
              >
                <div className="rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm text-violet-950">
                  <p className="font-medium">{t("integrationSettings.wooKeys")}</p>
                  <ol className="mt-2 list-decimal list-inside space-y-1 text-xs text-violet-900">
                    <li>{t("integrationSettings.wooAdmin")}</li>
                    <li>{t("integrationSettings.wooRest")}</li>
                    <li>{t("integrationSettings.wooAdd")}</li>
                    <li>{t("integrationSettings.wooCopy")}</li>
                  </ol>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="woo-store-url">{t("integrationSettings.wooStore")}</Label>
                  <Input
                    ref={wooStoreUrlInputRef}
                    id="woo-store-url" dir="ltr"
                    required
                    autoComplete="url"
                    placeholder="https://yourstore.com"
                    value={wooForm.storeUrl}
                    onChange={(e) => setWooForm((f) => ({ ...f, storeUrl: e.target.value }))}
                    disabled={wooConnectMutation.isPending}
                    data-testid="input-woocommerce-store-url"
                  />
                  <p className="text-xs text-gray-500">
                    Enter your store URL to enable quick access to API settings
                  </p>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={cn(
                    "w-full border-violet-200 bg-white font-medium text-violet-900 hover:bg-violet-100/80",
                    !wooForm.storeUrl.trim() && "cursor-not-allowed opacity-50",
                  )}
                  disabled={wooConnectMutation.isPending}
                  aria-disabled={!wooForm.storeUrl.trim()}
                  onClick={() => {
                    if (!wooForm.storeUrl.trim()) {
                      wooStoreUrlInputRef.current?.focus();
                      return;
                    }
                    const base = normalizeWooStoreUrlInput(wooForm.storeUrl);
                    if (!base) {
                      wooStoreUrlInputRef.current?.focus();
                      return;
                    }
                    window.open(
                      `${base}/wp-admin/admin.php?page=wc-settings&tab=advanced&section=keys`,
                      "_blank",
                      "noopener,noreferrer",
                    );
                  }}
                  data-testid="button-woocommerce-open-api-settings"
                >
                  Open WooCommerce API Settings
                  <ExternalLink className="ml-2 h-3.5 w-3.5" />
                </Button>
                <div className="space-y-2">
                  <Label htmlFor="woo-consumer-key">{t("integrationSettings.consumerKey")}</Label>
                  <Input
                    id="woo-consumer-key" dir="ltr"
                    required
                    autoComplete="off"
                    placeholder="ck_xxxxx"
                    value={wooForm.consumerKey}
                    onChange={(e) => setWooForm((f) => ({ ...f, consumerKey: e.target.value }))}
                    disabled={wooConnectMutation.isPending}
                    data-testid="input-woocommerce-consumer-key"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="woo-consumer-secret">{t("integrationSettings.consumerSecret")}</Label>
                  <Input
                    id="woo-consumer-secret" dir="ltr"
                    required
                    type="password"
                    autoComplete="new-password"
                    placeholder="cs_xxxxx"
                    value={wooForm.consumerSecret}
                    onChange={(e) => setWooForm((f) => ({ ...f, consumerSecret: e.target.value }))}
                    disabled={wooConnectMutation.isPending}
                    data-testid="input-woocommerce-consumer-secret"
                  />
                </div>

                {wooError && (
                  <div
                    className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
                    role="alert"
                  >
                    {wooError}
                  </div>
                )}
              </form>
            )}

            <DialogFooter className="gap-2 sm:justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowWooCommerceInfo(false)}
                disabled={wooConnectMutation.isPending}
              >
                {wooSuccess ? "Close" : "Cancel"}
              </Button>
              {!wooSuccess && (
                <Button
                  type="submit"
                  form="woo-connect-form"
                  className="bg-violet-700 hover:bg-violet-800 text-white"
                  disabled={wooConnectMutation.isPending}
                  data-testid="button-woocommerce-connect-store"
                >
                  {wooConnectMutation.isPending ? (
                    <span className="inline-flex items-center gap-2">
                      <RefreshCw className="h-4 w-4 animate-spin" aria-hidden />
                      {t("integrationSettings.connecting")}
                    </span>
                  ) : (
                    "Connect Store"
                  )}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {lcStatus?.canAccessCrmDiagnostics ? (
        <Dialog open={ghlOAuthDebugOpen} onOpenChange={setGhlOAuthDebugOpen}>
          <DialogContent dir={i18n.dir()} className="max-w-2xl max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>
                {crmCard.debugTitle}
              </DialogTitle>
              <DialogDescription>
                {crmCard.debugDescription}
              </DialogDescription>
            </DialogHeader>
            {ghlOAuthDebug ? (
              <div className="space-y-3 text-xs">
                {ghlOAuthDebug.warnings.length > 0 && (
                  <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-950">
                    <p className="font-semibold mb-1">{crmCard.debugWarnings}</p>
                    <ul className="list-disc pl-4 space-y-1">
                      {ghlOAuthDebug.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <dl className="grid gap-2">
                  {[
                    ["includesVersionId", String(ghlOAuthDebug.includesVersionId)],
                    ["statePresent", String(ghlOAuthDebug.statePresent)],
                    ["host", ghlOAuthDebug.host],
                    ["path", ghlOAuthDebug.path],
                    ["redirect_uri", ghlOAuthDebug.redirectUri],
                    ["client_id", ghlOAuthDebug.clientId || ""],
                    ["scope", ghlOAuthDebug.scope],
                    ["expected callback", ghlOAuthDebug.expectedCallbackExample],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className="font-medium text-gray-700">{label}</dt>
                      <dd className="mt-0.5 break-all rounded bg-gray-50 p-2 font-mono text-[11px] text-gray-900">
                        {value}
                      </dd>
                    </div>
                  ))}
                  <div>
                    <dt className="font-medium text-gray-700">authorizeUrl</dt>
                    <dd className="mt-0.5 break-all rounded bg-gray-50 p-2 font-mono text-[11px] text-gray-900">
                      {ghlOAuthDebug.authorizeUrl}
                    </dd>
                  </div>
                </dl>
                {ghlOAuthDebug.notes.length > 0 && (
                  <ul className="list-disc pl-4 text-gray-600 space-y-1">
                    {ghlOAuthDebug.notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
            <DialogFooter className="gap-2 sm:justify-between">
              <Button variant="outline" onClick={() => setGhlOAuthDebugOpen(false)}>
                {crmCard.debugClose}
              </Button>
              <div className="flex gap-2">
                <Button variant="outline" onClick={startCrmOAuthAuthorizeDebugPage}>
                  {crmCard.debugOpenRedirect}
                </Button>
                <Button onClick={startCrmFullOAuthAuthorization}>{crmCard.reconnectCta}</Button>
              </div>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        ) : null}

        {/* CRM Integration — manage (install, check, verify) */}
        <Dialog open={leadManageOpen} onOpenChange={setLeadManageOpen}>
          <DialogContent dir={i18n.dir()} className="max-w-md">
            <DialogHeader>
              <div className="flex items-center gap-3">
                <IntegrationBrandLogo
                  name={crmCard.label}
                  integrationId="leadconnector"
                />
                <div>
                  <DialogTitle>
                    {crmCard.label}
                  </DialogTitle>
                  <DialogDescription>{crmCard.manageDescription}</DialogDescription>
                </div>
              </div>
            </DialogHeader>
            <div className="space-y-3 pt-1">
              {!crmInstallConfig?.configured && !crmInstallConfigFetching ? (
                <div
                  className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
                  role="alert"
                >
                  {crmInstallConfig?.error ||
                    "CRM marketplace install is not configured. Contact support before installing."}
                </div>
              ) : null}
              {crmCard.state !== "connected" ? (
                  <p className="text-sm text-gray-600" data-testid="crm-manage-state-description">
                    {crmCard.description}
                  </p>
                ) : null}
              {!lcStatus?.connected ? (
                <Button
                  variant="default"
                  size="sm"
                  className="w-full font-medium"
                  onClick={() => void runCrmOAuthRecovery()}
                  disabled={crmInstallConfigFetching || recoveringCrmOAuth}
                  data-testid="button-complete-oauth-leadconnector-dialog"
                >
                  {recoveringCrmOAuth
                    ? crmCard.openingAuthorization ?? CRM_OPENING_AUTHORIZATION
                    : crmCard.cta}
                </Button>
              ) : null}
              {lcStatus?.canAccessCrmDiagnostics && crmOAuthRecoveryResult ? (
                <CrmOAuthRecoveryResultPanel result={crmOAuthRecoveryResult} showDiagnostics />
              ) : recoveringCrmOAuth && !lcStatus?.connected ? (
                <p className="text-xs text-gray-600" role="status">
                  {crmCard.openingAuthorization}
                </p>
              ) : null}
              {lcStatus?.canAccessCrmDiagnostics &&
              !lcStatus?.connected &&
              crmOAuthRecoveryResult &&
              !crmOAuthRecoveryResult.recovered ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full border-gray-200 font-medium"
                  onClick={startCrmFullOAuthAuthorization}
                  data-testid="button-try-full-oauth-leadconnector-dialog"
                >
                  {crmCard.reconnectCta ?? CRM_RECONNECT_CTA}
                </Button>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                className="w-full border-gray-200 font-medium"
                onClick={() => void openCrmMarketplace()}
                disabled={crmInstallConfigFetching}
                data-testid="button-install-leadconnector-dialog"
              >
                {crmInstallConfigFetching ? (
                  <>
                    <RefreshCw className="h-3 w-3 me-2 animate-spin" />
                    {crmCard.loadingInstallLink}
                  </>
                ) : (
                  <>
                    {crmCard.marketplaceCta ?? CRM_MARKETPLACE_CTA}
                    <ExternalLink className="h-3 w-3 ml-2" />
                  </>
                )}
              </Button>
              {!lcStatus?.connected && (
                <div className="flex items-center gap-2 rounded-lg border border-gray-100 bg-gray-50/80 p-3">
                  <p className="text-xs text-gray-600 flex-1">
                    {crmCard.checkConnection}
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0 text-xs h-8"
                    onClick={handleCheckLcConnection}
                    disabled={checkingLcConnection}
                    data-testid="button-check-leadconnector-connection"
                  >
                    <RefreshCw className={`h-3 w-3 me-1 ${checkingLcConnection ? "animate-spin" : ""}`} />
                    {checkingLcConnection ? crmCard.checking : crmCard.check}
                  </Button>
                </div>
              )}
              {lcStatus?.connected && (
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full border-gray-200"
                  onClick={handleCheckLcConnection}
                  disabled={checkingLcConnection}
                  data-testid="button-verify-leadconnector"
                >
                  <RefreshCw className={`h-3 w-3 me-1 ${checkingLcConnection ? "animate-spin" : ""}`} />
                  {checkingLcConnection ? crmCard.verifying : crmCard.verifyConnection}
                </Button>
              )}
            </div>
          </DialogContent>
        </Dialog>

        {/* Native integration — manage connected account */}
        <Dialog open={manageIntegrationId !== null} onOpenChange={(open) => !open && setManageIntegrationId(null)}>
          <DialogContent dir={i18n.dir()} className="w-[calc(100vw-1.5rem)] max-w-2xl max-h-[88vh] overflow-y-auto p-4 sm:p-6">
            {managingIntegration && (managingIntegration.id === "shopify" || managingConnected) && (
              <>
                <DialogHeader>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    <IntegrationBrandLogo
                      name={managingIntegration.name}
                      logoUrl={INTEGRATION_LOGO_BY_ID[managingIntegration.id]}
                    />
                    <div className="min-w-0">
                      <DialogTitle>{managingIntegration.name}</DialogTitle>
                      <DialogDescription>{managingIntegration.id === "shopify" ? t("shopifyConnection.description") : integrationDisplay(t, managingIntegration.description)}</DialogDescription>
                      {managingIntegration.id === "woocommerce" &&
                        managingConnected &&
                        typeof (managingConnected.config as Record<string, unknown>)?.storeUrl === "string" && (
                          <p className="mt-1 text-xs text-gray-600">
                            Store:{" "}
                            <span className="font-medium text-gray-800">
                              {(managingConnected.config as Record<string, string>).storeUrl}
                            </span>
                          </p>
                        )}
                    </div>
                  </div>
                </DialogHeader>
                {managingIntegration.id === "shopify" ? (
                  <div className="pt-2">
                    <ShopifyManagePanel
                      onConnect={() => {
                        setManageIntegrationId(null);
                        setShowShopifyInfo(true);
                      }}
                      onDisconnect={(integrationId) =>
                        handleDisconnectIntegration(integrationId, managingIntegration.name, managingIntegration.id)
                      }
                      disconnectPending={deleteIntegrationMutation.isPending}
                      onToggleSync={(integrationId, isActive) =>
                        toggleIntegrationMutation.mutate({ id: integrationId, isActive })
                      }
                      toggleSyncPending={toggleIntegrationMutation.isPending}
                    />
                  </div>
                ) : (
                managingConnected && (
                <div className="space-y-3 pt-2">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-gray-500">{t("integrationSettings.sync")}</span>
                    <div className="flex items-center gap-2">
                      <Switch
                        checked={managingConnected.isActive}
                        onCheckedChange={(checked) =>
                          toggleIntegrationMutation.mutate({ id: managingConnected.id, isActive: checked })
                        }
                        data-testid={`switch-integration-${managingIntegration.id}`}
                      />
                      <span className={managingConnected.isActive ? "text-gray-900" : "text-gray-400"}>
                        {managingConnected.isActive ? t("integrationSettings.active") : t("integrationSettings.paused")}
                      </span>
                    </div>
                  </div>
                  {managingConnected.lastSyncAt && (
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-gray-500">{t("integrationSettings.lastManualSync")}</span>
                      <span className="text-gray-700">
                        {formatRegionalDate(new Date(managingConnected.lastSyncAt), i18n.language, { dateStyle: "medium", timeStyle: "short" })}
                      </span>
                    </div>
                  )}
                  {managingIntegration.id === "hubspot" &&
                    (managingConnected.config as Record<string, unknown>)?.connectionStatus === "connected" && (
                      <div className="rounded-md border border-emerald-100 bg-emerald-50/80 p-3 text-sm space-y-1.5">
                        <p className="font-medium text-emerald-900">{t("integrationSettings.autoSync")}</p>
                        <p className="text-xs text-emerald-900/90 leading-snug">
                          {t("integrationSettings.hubspotAutoHelp")}
                        </p>
                        {typeof (managingConnected.config as Record<string, unknown>)?.lastHubSpotAutoSyncAt ===
                          "string" && (
                          <p className="text-xs text-emerald-800/90">
                            {t("integrationSettings.autoSyncAt")}{" "}
                            <span className="font-medium">
                              {formatRegionalDate(
                                new Date((managingConnected.config as Record<string, string>).lastHubSpotAutoSyncAt),
                                i18n.language,
                                { dateStyle: "medium", timeStyle: "short" },
                              )}
                            </span>
                          </p>
                        )}
                        {(() => {
                          const err = (managingConnected.config as Record<string, unknown>)?.lastHubSpotAutoSyncError as
                            | { at?: string; message?: string }
                            | undefined;
                          if (!err?.message) return null;
                          return (
                            <p className="text-xs text-red-700 leading-snug" role="alert">
                              {t("integrationSettings.autoSyncError")}
                              {err.at ? ` (${formatRegionalDate(new Date(err.at), i18n.language, { dateStyle: "medium", timeStyle: "short" })})` : ""}
                            </p>
                          );
                        })()}
                      </div>
                    )}
                  {managingIntegration.id === "hubspot" &&
                    (() => {
                      const last = (managingConnected.config as Record<string, unknown>)?.lastHubSpotSync as
                        | {
                            summary?: string;
                            at?: string;
                            pushed?: number;
                            failed?: number;
                            skipped?: number;
                            errors?: string[];
                          }
                        | undefined;
                      if (!last?.at && !last?.summary) return null;
                      return (
                        <div className="rounded-md border border-gray-200 bg-gray-50 p-3 text-sm space-y-1.5">
                          <p className="font-medium text-gray-900">{t("integrationSettings.hubspotManual")}</p>
                          {last.at && (
                            <p className="text-xs text-gray-500">{formatRegionalDate(new Date(last.at), i18n.language, { dateStyle: "medium", timeStyle: "short" })}</p>
                          )}
                          {last.summary && <p className="text-gray-800">{last.summary}</p>}
                          {Array.isArray(last.errors) && last.errors.length > 0 && (
                            <ul className="list-disc pl-4 text-xs text-red-700 space-y-0.5 max-h-32 overflow-y-auto">
                              {last.errors.slice(0, 12).map((e, i) => (
                                <li key={i}>{e}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })()}
                  {managingIntegration.id === "hubspot" &&
                    (managingConnected.config as Record<string, unknown>)?.connectionStatus !== "connected" && (
                      <p className="text-xs text-amber-800">
                        Reconnect with a valid token to enable contact sync.
                      </p>
                    )}
                  {managingIntegration.id === "calendly" &&
                    (() => {
                      const cfg = managingConnected.config as Record<string, unknown>;
                      const selectedName =
                        typeof cfg.calendlySelectedEventTypeName === "string"
                          ? cfg.calendlySelectedEventTypeName.trim()
                          : "";
                      const bookingLink =
                        typeof cfg.calendlySelectedEventSchedulingUrl === "string" &&
                        cfg.calendlySelectedEventSchedulingUrl.trim()
                          ? cfg.calendlySelectedEventSchedulingUrl.trim()
                          : typeof cfg.calendlyPrimarySchedulingUrl === "string"
                            ? cfg.calendlyPrimarySchedulingUrl
                            : "";
                      const webhookStatus = String(cfg.calendlyWebhookStatus || "unknown");
                      const syncMode = String(cfg.calendlySyncMode || (webhookStatus === "failed" ? "polling" : "webhook"));
                      const pollingActive = syncMode === "polling";
                      const webhookActive = syncMode === "webhook" && webhookStatus === "connected";
                      const lastPollAt =
                        typeof cfg.calendlyLastPollAt === "string" ? cfg.calendlyLastPollAt : "";
                      const accountEmail =
                        typeof cfg.calendlyUserEmail === "string" && cfg.calendlyUserEmail.trim()
                          ? cfg.calendlyUserEmail.trim()
                          : "";
                      const accountName =
                        typeof cfg.calendlyUserName === "string" && cfg.calendlyUserName.trim()
                          ? cfg.calendlyUserName.trim()
                          : "";
                      const userUri =
                        typeof cfg.calendlyUserUri === "string" && cfg.calendlyUserUri.trim()
                          ? cfg.calendlyUserUri.trim()
                          : "";
                      const selectionRequired =
                        cfg.calendlyEventSelectionRequired === true ||
                        !String(cfg.calendlySelectedEventTypeUri || "").trim();
                      const manageTypes = calendlyManageTypesQuery.data?.eventTypes || [];
                      return (
                        <div className="space-y-3">
                        <div
                          className={cn(
                            "rounded-lg border p-4 text-sm",
                            selectionRequired
                              ? "border-amber-200 bg-amber-50 text-amber-950"
                              : pollingActive
                              ? "border-sky-200 bg-sky-50 text-sky-950"
                              : "border-emerald-100 bg-emerald-50/80 text-emerald-900",
                          )}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-semibold">
                              {selectionRequired ? t("integrationSettings.eventSelect") : "Calendly connected"}
                            </p>
                            <Badge
                              variant="default"
                              className={cn(
                                "text-[10px]",
                                selectionRequired
                                  ? "bg-amber-600 text-white"
                                  : pollingActive
                                  ? "bg-sky-600 text-white"
                                  : "bg-emerald-600 text-white",
                              )}
                            >
                              {selectionRequired
                                ? "Sync paused"
                                : pollingActive
                                  ? "Polling sync active"
                                  : "Real-time sync active"}
                            </Badge>
                          </div>
                          <div className="mt-3 space-y-2 text-xs sm:text-sm">
                            <div className="grid gap-1 sm:grid-cols-[150px_minmax(0,1fr)] sm:items-start">
                              <span className={pollingActive || selectionRequired ? "text-sky-800" : "text-emerald-800"}>
                                {t("integrationSettings.calendlyAccount")}
                              </span>
                              <span className="min-w-0 break-words font-medium sm:text-end">
                                {accountEmail || accountName || userUri || t("integrationSettings.connectedAccount")}
                              </span>
                            </div>
                            <div className="grid gap-1 sm:grid-cols-[150px_minmax(0,1fr)] sm:items-start">
                              <span className={pollingActive || selectionRequired ? "text-sky-800" : "text-emerald-800"}>
                                {t("integrationSettings.workspaceEvent")}
                              </span>
                              <span className="min-w-0 break-words font-medium sm:text-end">
                                {selectedName || t("integrationSettings.notSelected")}
                              </span>
                            </div>
                            <div className="grid gap-1 sm:grid-cols-[150px_minmax(0,1fr)] sm:items-start">
                              <span className={pollingActive || selectionRequired ? "text-sky-800" : "text-emerald-800"}>
                                {t("integrationSettings.bookingSync")}
                              </span>
                              <span className="font-medium sm:text-end">
                                {selectionRequired
                                  ? t("integrationSettings.waitingEvent")
                                  : pollingActive
                                  ? t("integrationSettings.polling")
                                  : webhookActive
                                    ? t("integrationSettings.webhooks")
                                    : webhookStatus.replace(/_/g, " ")}
                              </span>
                            </div>
                            {lastPollAt && pollingActive && !selectionRequired && (
                              <div className="grid gap-1 sm:grid-cols-[150px_minmax(0,1fr)] sm:items-start">
                                <span className="text-sky-800">{t("integrationSettings.lastSync")}</span>
                                <span className="font-medium sm:text-end">
                                  {formatRegionalDate(new Date(lastPollAt), i18n.language, { dateStyle: "medium", timeStyle: "short" })}
                                </span>
                              </div>
                            )}
                          </div>
                          {bookingLink && !selectionRequired ? (
                            <a
                              href={bookingLink}
                              target="_blank"
                              rel="noreferrer"
                              className={cn(
                                "mt-3 block break-all text-xs underline sm:text-sm",
                                pollingActive ? "text-sky-800" : "text-emerald-800",
                              )}
                            >
                              {bookingLink}
                            </a>
                          ) : selectionRequired ? (
                            <p className="mt-2 text-xs sm:text-sm">
                              {t("integrationSettings.multipleEvents")}
                            </p>
                          ) : (
                            <p className="mt-1">{t("integrationSettings.eventMissingLink")}</p>
                          )}
                          {pollingActive && !selectionRequired && (
                            <p className="mt-2 text-xs sm:text-sm text-sky-900">
                              {t("integrationSettings.pollingHelp")}
                            </p>
                          )}
                        </div>
                        <div className="rounded-lg border border-gray-200 p-4 space-y-3">
                          <div>
                            <p className="text-sm font-medium text-gray-900">{t("integrationSettings.eventType")}</p>
                            <p className="text-xs text-gray-500">
                              Only bookings for the selected event are imported. Other events on this Calendly account stay out of this workspace.
                            </p>
                          </div>
                          {calendlyManageTypesQuery.isFetching ? (
                            <p className="text-sm text-gray-500">{t("integrationSettings.eventLoading")}</p>
                          ) : (
                            <CalendlyEventTypePicker
                              options={manageTypes}
                              value={manageCalendlyEventTypeUri}
                              onChange={setManageCalendlyEventTypeUri}
                              disabled={saveCalendlyEventTypeMutation.isPending}
                            />
                          )}
                          <Button
                            type="button"
                            size="sm"
                            className="bg-brand-green hover:bg-brand-green/90"
                            disabled={
                              !manageCalendlyEventTypeUri ||
                              saveCalendlyEventTypeMutation.isPending ||
                              manageCalendlyEventTypeUri === String(cfg.calendlySelectedEventTypeUri || "")
                            }
                            onClick={() =>
                              saveCalendlyEventTypeMutation.mutate({
                                id: managingConnected.id,
                                eventTypeUri: manageCalendlyEventTypeUri,
                              })
                            }
                            data-testid="button-save-calendly-event-type"
                          >
                            {saveCalendlyEventTypeMutation.isPending ? "Saving…" : "Save event type"}
                          </Button>
                        </div>
                        </div>
                      );
                    })()}
                  {managingIntegration.id === "hubspot" && (
                    <p className="text-xs text-gray-400 leading-snug">
                      More advanced HubSpot features will be added in future updates.
                    </p>
                  )}
                  {["calendly", "stripe"].includes(managingIntegration.id) && (
                    <WebhookUrlDisplay integrationType={managingIntegration.id} />
                  )}
                  <div className="flex gap-2 pt-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1 border-gray-200"
                      onClick={() => syncIntegrationMutation.mutate(managingConnected.id)}
                      disabled={
                        syncIntegrationMutation.isPending ||
                        (managingIntegration.id === "calendly" &&
                          ((managingConnected.config as Record<string, unknown>)?.calendlyEventSelectionRequired ===
                            true ||
                            !String(
                              (managingConnected.config as Record<string, unknown>)?.calendlySelectedEventTypeUri ||
                                "",
                            ).trim()))
                      }
                      data-testid={`button-sync-${managingIntegration.id}`}
                    >
                      <RefreshCw
                        className={`h-3 w-3 me-1 ${syncIntegrationMutation.isPending ? "animate-spin" : ""}`}
                      />
                      {managingIntegration.id === "calendly" &&
                      (managingConnected.config as Record<string, unknown>)?.calendlySyncMode === "polling"
                        ? "Sync bookings now"
                        : managingIntegration.id === "calendly" &&
                            (managingConnected.config as Record<string, unknown>)?.calendlyWebhookStatus === "failed"
                          ? "Sync bookings now"
                          : managingIntegration.id === "calendly"
                            ? t("integrationSettings.calendlySync")
                            : t("integrationSettings.syncNow")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="border-gray-200 text-gray-700 hover:bg-red-50 hover:text-red-600"
                      onClick={() =>
                        handleDisconnectIntegration(managingConnected.id, managingIntegration.name, managingIntegration.id)
                      }
                      disabled={deleteIntegrationMutation.isPending}
                      data-testid={`button-disconnect-${managingIntegration.id}`}
                    >
                      {managingIntegration.id === "calendly" ? t("integrationSettings.calendlyDisconnect") : t("integrationSettings.disconnect")}
                    </Button>
                  </div>
                </div>
                ))}
              </>
            )}
          </DialogContent>
        </Dialog>

        {/* Integration Connection Dialog */}
        <Dialog
          open={!!connectingIntegration}
          onOpenChange={(open) => {
            if (!open) {
              setConnectingIntegration(null);
              setCalendlyEventTypes([]);
              setCalendlySelectedEventTypeUri("");
              setCalendlyEventTypesLoaded(false);
              setCalendlyEventTypesError(null);
            }
          }}
        >
          <DialogContent dir={i18n.dir()} className="max-w-lg h-[90vh] sm:h-auto sm:max-h-[85vh] flex flex-col p-0 overflow-hidden">
            {connectingIntegration && (
              <>
                <DialogHeader className="flex-shrink-0 p-6 pb-2">
                  <div className="flex items-center gap-3">
                    <IntegrationBrandLogo
                      name={connectingIntegration.name}
                      logoUrl={INTEGRATION_LOGO_BY_ID[connectingIntegration.id]}
                      integrationId={connectingIntegration.id}
                    />
                    <div>
                      <DialogTitle>
                        {t("integrationSettings.connectProvider", { provider: connectingIntegration.name })}
                      </DialogTitle>
                      <DialogDescription>
                        {connectingIntegration.id === "hubspot"
                          ? t("integrationSettings.hubspotDialogHelp")
                          : integrationDisplay(t, connectingIntegration.description)}
                      </DialogDescription>
                    </div>
                  </div>
                </DialogHeader>
                <div className="flex-1 overflow-y-auto space-y-4 p-6 pt-2">
                  {connectingIntegration.id === "calendly" && <CalendlyTokenInstructions />}

                  {connectingIntegration.fields.map((field) => (
                    <div key={field.key} className="space-y-2">
                      <Label htmlFor={`field-${field.key}`}>{integrationDisplay(t, field.label)}</Label>
                      <Input
                        id={`field-${field.key}`} dir="ltr"
                        type={field.type || "text"}
                        placeholder={field.placeholder}
                        value={integrationForm[field.key] || ""}
                        onChange={(e) => {
                          setIntegrationForm((prev) => ({ ...prev, [field.key]: e.target.value }));
                          if (connectingIntegration.id === "calendly" && field.key === "accessToken") {
                            setCalendlyEventTypes([]);
                            setCalendlySelectedEventTypeUri("");
                            setCalendlyEventTypesLoaded(false);
                            setCalendlyEventTypesError(null);
                          }
                        }}
                        data-testid={`input-${connectingIntegration.id}-${field.key}`}
                      />
                      {field.helpText && (
                        <p className="text-xs text-gray-500">{integrationDisplay(t, field.helpText)}</p>
                      )}
                    </div>
                  ))}

                  {connectingIntegration.id === "calendly" && (
                    <div className="space-y-3 rounded-lg border border-gray-200 p-4">
                      <div>
                        <p className="text-sm font-medium text-gray-900">{t("integrationSettings.eventType")}</p>
                        <p className="text-xs text-gray-500">
                          If this Calendly account has more than one event, choose the one customers should book for this workspace.
                        </p>
                      </div>
                      {calendlyEventTypesError && (
                        <p className="text-xs text-red-700" role="alert">{calendlyEventTypesError}</p>
                      )}
                      {calendlyEventTypesLoaded ? (
                        <CalendlyEventTypePicker
                          options={calendlyEventTypes}
                          value={calendlySelectedEventTypeUri}
                          onChange={setCalendlySelectedEventTypeUri}
                          disabled={createIntegrationMutation.isPending}
                        />
                      ) : (
                        <p className="text-xs text-gray-500">
                          Click Connect to load your event types. If more than one is active, you will choose before sync starts.
                        </p>
                      )}
                    </div>
                  )}

                  {connectingIntegration.id === "hubspot" ? (
                    <>
                      <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50/90 p-4">
                        <p className="text-sm font-medium text-gray-900">{t("integrationSettings.syncContacts")}</p>
                        <p className="text-sm text-gray-600 leading-relaxed">
                          Automatically sync new and updated WhachatCRM leads to HubSpot contacts.
                        </p>
                        <p className="text-xs text-gray-500">{t("integrationSettings.autoSyncHelp")}</p>
                      </div>
                      <p className="text-xs text-gray-400 leading-snug">
                        More advanced HubSpot features will be added in future updates.
                      </p>
                    </>
                  ) : (
                    connectingIntegration.syncOptions &&
                    connectingIntegration.syncOptions.length > 0 && (
                      <div className="space-y-2 pt-2">
                        <Label>{t("integrationSettings.syncOptions")}</Label>
                        <div className="space-y-2 border rounded-md p-3">
                          {connectingIntegration.syncOptions.map((option) => {
                            const locked = !!option.comingSoon || !!option.required;
                            const checked = option.comingSoon
                              ? false
                              : option.required
                                ? true
                                : selectedSyncOptions.includes(option.id);
                            return (
                              <div key={option.id} className="flex items-start gap-2">
                                <Checkbox
                                  id={`sync-${option.id}`}
                                  checked={checked}
                                  disabled={locked}
                                  onCheckedChange={() => {
                                    if (locked) return;
                                    handleSyncOptionToggle(option.id);
                                  }}
                                  data-testid={`checkbox-sync-${option.id}`}
                                />
                                <div className="grid min-w-0 flex-1 gap-0.5 leading-none">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <label
                                      htmlFor={`sync-${option.id}`}
                                      className={cn(
                                        "text-sm font-medium",
                                        locked && !option.required ? "cursor-default text-gray-500" : "cursor-pointer",
                                      )}
                                    >
                                      {integrationDisplay(t, option.label)}
                                    </label>
                                    {option.comingSoon && (
                                      <Badge
                                        variant="secondary"
                                        className="h-5 text-[10px] font-semibold uppercase tracking-wide"
                                      >
                                        {t("integrationSettings.coming")}
                                      </Badge>
                                    )}
                                  </div>
                                  <p className="text-xs text-gray-500">{integrationDisplay(t, option.description)}</p>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )
                  )}
                </div>
                <DialogFooter className="flex-shrink-0 border-t p-6 mt-0">
                  <Button variant="outline" onClick={() => setConnectingIntegration(null)}>{t("common.cancel")}</Button>
                  <Button 
                    onClick={handleConnectIntegration}
                    disabled={
                      connectingIntegration.fields.some(f => !integrationForm[f.key]) ||
                      createIntegrationMutation.isPending ||
                      calendlyEventTypesLoading ||
                      (connectingIntegration.id === "calendly" &&
                        calendlyEventTypesLoaded &&
                        calendlyEventTypes.length > 1 &&
                        !calendlySelectedEventTypeUri)
                    }
                    className="bg-brand-green hover:bg-brand-green/90"
                    data-testid="button-save-integration"
                  >
                    {createIntegrationMutation.isPending || calendlyEventTypesLoading
                      ? connectingIntegration.id === "calendly" && calendlyEventTypesLoading
                        ? "Loading events..."
                        : t("integrationSettings.connecting")
                      : t("integrationSettings.connect")}
                  </Button>
                </DialogFooter>
              </>
            )}
          </DialogContent>
        </Dialog>

      </div>
    </div>
  );
}
