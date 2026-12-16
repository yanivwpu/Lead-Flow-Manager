import { WHATSAPP_DELETED_PREVIEW, WHATSAPP_REVOKED, revokedWhatsAppContent } from "@shared/whatsappRevocation";
import { hasVerifiedShowingQualification } from "@shared/leadQualification";
import { cancelConversationPointer, finishConversationPointer, startConversationPointer, recordConversationHandler, recordConversationStage, isMobileDiagnosticsActive, recordMobileActionable, recordMobileTiming } from "@/lib/mobileDiagnostics";
import { differenceInCalendarDays } from "date-fns";
import { crmTagLabel } from "@/lib/crmPresentation";
import { InboxReplyConflict } from "@/components/InboxReplyConflict";
import { agentInquiryLabel, isAgentInquiryThread } from "@shared/agent/agentPageInquiry";
import { useInboxDraftClaim, useInboxReplySnapshot, replySnapshotKey, type ReplySnapshot } from "@/lib/useInboxCollaboration";
import { AssigneeAvatar } from "@/components/InboxAssignmentControl";
import { InboxReplyAttribution, InboxReplyAvatar } from "@/components/InboxReplyAttribution";
import { belongsInInboxTab, inboxEmptyKind, recordedHumanSenderId, type ReplySender } from "@shared/inboxTeam";
import { SafeMessageText } from "@/components/SafeMessageText";
import { ShoppingActivity } from "@/components/inbox/ShoppingActivity";
import { lazy, Suspense, useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback, type ComponentProps } from "react";
import { apiRequest } from "@/lib/queryClient";
import { WHATSAPP_FREE_FORM_BUFFER_MS } from "@shared/conversationReplyWindow";
import {
  friendlyHeaderDocumentLabelForLibraryPreview,
  getInboxTemplateSendBlockReason,
  carouselDefaultMediaUrlsForLivePreview,
  type TemplateCarouselDefaultMediaMap,
} from "@shared/metaTemplateSend";
import { waMaxSizeLabelMb, waUploadFileSizeCheck, waUploadTooLargeMessage } from "@shared/whatsappMediaLimits";
import { shouldBlockListingRecommendationMissingText } from "@shared/inboxComposerAttachmentGuard";
import { Link, useRoute, useLocation, useSearch } from "wouter";
import { useAuth } from "@/lib/auth-context";
import { withUserQueryScope } from "@/lib/accountQueryScope";
import { invalidateQueriesAfterContactDeletion } from "@/lib/contactDeletionCache";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import {
  resolveInboxSelectionState,
  shouldFetchInboxMessages,
} from "@/lib/inboxSelectionState";
import {
  inboxRowKey,
  isEmailConversationChannel,
  nextInboxHrefAfterConversationDelete,
  remainingInboxItemsAfterConversationDelete,
} from "@shared/inboxRowModel";
import {
  mergeInboxWithSessionPins,
  recordInboxTiming,
  sanitizeInboxSearchQuery,
  upsertSessionPins,
} from "@shared/inboxListMerge";
import {
  INBOX_RECENT_QUERY_KEY,
  inboxSearchQueryKey,
  shouldCancelInboxRecentQuery,
  shouldShowInboxListError,
  shouldShowInboxListSkeleton,
} from "@shared/inboxListLoading";
import {
  inboxItemsFromContactDetail,
  selectPinCandidates,
} from "@/lib/inboxSessionPins";
import { inboxRowDisplayName } from "@shared/websiteFormIdentity";
import {
  inboxConversationMenuActions,
  isCrmListedContact,
} from "@shared/contactCrmVisibility";
import { inboxEmailParticipantTitle } from "@shared/emailParticipantLabel";
import { Skeleton } from "@/components/ui/skeleton";
import {
  PROSPECT_OUTREACH_COMPOSE_STORAGE_KEY,
  parseProspectOutreachComposePayload,
  prospectOutreachPayloadDiag,
  shouldStripProspectComposeQuery,
  type ProspectOutreachComposePayload,
} from "@shared/prospectContactEnrichment";
import { useSubscription } from "@/lib/subscription-context";
import { usePropertyOutreach } from "@/hooks/usePropertyOutreach";
import type { AIComposerHandle, ContactContext } from "@/components/AIComposer";
import { WhatsAppTemplateRichPreview } from "@/components/WhatsAppTemplateRichPreview";
import {
  CalendlyAppointmentChip,
  findExpandedCalendlyMessageIndex,
  parseCalendlyEventMessage,
} from "@/components/inbox/CalendlyAppointmentChip";
import {
  Search,
  Send,
  User,
  Phone,
  MessageCircle,
  Instagram,
  Facebook,
  Smartphone,
  Globe,
  Video,
  MoreVertical,
  Loader2,
  ChevronDown,
  AlertCircle,
  AlertTriangle,
  UserCheck,
  FileText,
  Trash2,
  History,
  Edit,
  UserPlus,
  X,
  Zap,
  PauseCircle,
  PlayCircle,
  PanelRight,
  LayoutTemplate,
  ImageOff,
  Calendar,
  CalendarCheck,
  ShoppingCart,
  Mail,
} from "lucide-react";
import { EmailMessageBody } from "@/components/inbox/EmailMessageBody";
import { EmailThreadMessage } from "@/components/inbox/conversation/EmailThreadMessage";
import { UnifiedConversationMessagesPane } from "@/components/inbox/conversation/UnifiedConversationMessagesPane";
import {
  chatBubbleMetaTextClass,
  chatBubbleShellClassName,
  resolveConversationLayoutMode,
} from "@/lib/inboxConversationPresentation";
import {
  inboxOpenScrollAction,
  inboxShouldFollowNewMessagesToBottom,
  inboxShouldFollowResizeToBottom,
  inboxShouldPinOnOpen,
  inboxShouldTrackNearBottomPin,
  inboxThreadScrollKey,
  resolveInboxScrollMode,
  type InboxScrollMode,
} from "@/lib/inboxConversationScroll";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { inboxReadHeaders, rememberInboxValidator } from "@/lib/inboxConditionalRead";
import { mergeInboxContactRefresh } from "@/lib/inboxContactRefresh";
import { InboxPageUnavailable, readInboxPage, type CachedInboxConversationPage } from "@/lib/inboxPageRead";
import type { InboxConversationRow } from "@shared/inboxConversationRows";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useIsMobile, useMediaQuery } from "@/hooks/use-mobile";
import { createInboxRefreshScheduler } from "@/lib/schedule-inbox-refresh";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { decideEmailTrashSelectionCleanup } from "@/lib/emailTrashSelectionCleanup";
import { formatRegionalDate } from "@/lib/regionalFormatting";
import { ChatAvatar } from "@/components/ChatAvatar";
import { TAG_COLORS } from "@/lib/data";
import { isCrmDisplayTag, nextActiveAppointmentByContact } from "@shared/activeAppointment";
import { conversationStatusLabel, getConversationStatusRow } from "@/lib/conversationStatusUi";
import { useToast } from "@/hooks/use-toast";
import { useAICapabilities } from "@/lib/useAICapabilities";
import { settingsChannelsHref } from "@/lib/settingsChannelsNavigation";
import { analyzeConversation } from "@/lib/conversationIntelligence";
import { WHATSAPP_SETUP_INCOMPLETE_BANNER } from "@shared/whatsappSetupMessages";
import {
  buildBuyerPreferenceAiContext,
} from "@shared/buyerPreferenceDisplay";
import { shouldInjectBuyerRealEstateContext } from "@shared/aiDomainEligibility";
import type { WorkspaceIntelligenceSnapshot } from "@shared/workspaceIntelligence";
import { extractBuyerMatchCriteria } from "@shared/inventory/inventoryMatchScoring";
import { usePersistedBuyerPreferences } from "@/lib/buyerPreferencesQuery";
import { isConversationHandoffActive } from "@shared/handoffActivity";
import {
  type CopilotComposerInsert,
  normalizeCopilotComposerInsert,
} from "@/lib/copilotComposerInsert";
import {
  buildComposerDraftScopeKey,
  clearComposerDraft,
  loadComposerDraft,
  saveComposerDraft,
  shouldApplyComposerDraft,
  type ComposerDraftMeta,
  invalidateAiComposerDraft,
  isGeneratedComposerDraft,
  type ComposerDraftSource,
} from "@/lib/composerDraftScope";
import { useAckInboxActivityWhenVisible } from "@/lib/useInboxNewActivityBadge";
import { scheduleInventoryMatchesRefetch } from "@/lib/inventoryMatchesQuery";
import {
  isGenericOutboundSendFallbackMessage,
  isMetaReplyWindowExpiredError,
  errorLooksLikeReplyWindowOrTemplateBlock,
  userFacingReplyWindowBlockedMessageInbox,
} from "@/lib/metaReplyWindowError";
import {
  isMediaChannelValidationError,
  mediaChannelValidationBubbleText,
} from "@/lib/mediaChannelValidationError";
import { outboundDocumentBlockHint, outboundWebchatMediaHint } from "@/lib/outboundAttachmentChannelGate";
import {
  applyInboxConversationMarkRead,
  inboxConversationRowChromeClassName,
  INBOX_ROW_BODY,
  INBOX_ROW_CHANNEL_ICON_WRAP,
  INBOX_ROW_CHIP,
  INBOX_ROW_EMAIL_ACTIONS,
  INBOX_ROW_EMAIL_TRASH_BUTTON,
  INBOX_ROW_INNER,
  INBOX_ROW_LINE1,
  INBOX_ROW_LINE2,
  INBOX_ROW_LINE3,
  INBOX_ROW_NAME,
  INBOX_ROW_NAME_UNREAD,
  INBOX_ROW_PREVIEW,
  INBOX_ROW_PREVIEW_UNREAD,
  INBOX_ROW_TIME,
  INBOX_ROW_UNREAD_BADGE,
  mergeInboxUnreadPreservingLocalRead,
  remainingContactUnreadAfterMarkingConversation,
} from "@/lib/inboxConversationRow";
import {
  INBOX_CHANNEL_HEALTH_LABELS,
  INBOX_CHANNEL_HEALTH_SHORT_LABELS,
  buildInboxChannelHealthRows,
  type InboxChannelHealthKey,
} from "@shared/inboxChannelHealthBar";
import { formatOutboundSendErrorDescription } from "@/lib/webchatSendError";
import { webchatSendErrorDescription } from "@shared/webchatSendErrors";
import { isAutomatedInboxSendSource } from "@shared/inboxAutoSendTrigger";

type Channel = 'whatsapp' | 'instagram' | 'facebook' | 'sms' | 'webchat' | 'telegram' | 'tiktok' | 'gohighlevel' | string;

const COPILOT_EXPANDED_PREFERENCE = "inbox-copilot-expanded";

type InboxLeadDetailsPanelContact = ComponentProps<typeof InboxLeadDetailsPanel>["contact"];
type InboxLeadDetailsPanelConversation = ComponentProps<typeof InboxLeadDetailsPanel>["primaryConversation"];

type FilterTab = 'all' | 'unread' | 'mine';

interface Contact {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  avatar?: string;
  primaryChannel: Channel;
  primaryChannelOverride?: Channel;
  tag: string;
  pipelineStage: string;
  pipelineCustomStageId?: string | null;
  notes?: string;
  followUp?: string | null;
  followUpDate?: string | null;
  assignedTo?: string | null;
  source?: string;
  lastIncomingAt?: string;
  createdAt: string;
  /** CRM / RGE persisted score (0–100); Copilot uses as primary when present. */
  leadScore?: number | null;
  /** Durable Pause Automations (not Copilot snooze / composer Manual). */
  automationsPaused?: boolean;
  automationsPausedAt?: string | null;
  automationsPausedByUserId?: string | null;
  whatsappId?: string;
  instagramId?: string;
  facebookId?: string;
  telegramId?: string;
  /** Matches server: used to resolve default channel when override is invalid */
  lastIncomingChannel?: Channel;
  ghlId?: string;
  customFields?: Record<string, unknown>;
  sourceDetails?: Record<string, unknown> | null;
  buyerPreferenceProfile?: unknown;
  sellerPreferenceProfile?: unknown;
  webchatContext?: unknown;
  userId?: string;
  avatarFetchedAt?: string | null;
  updatedAt?: string | null;
}

interface Conversation {
  id: string;
  channel: Channel;
  status: string;
  unreadCount: number;
  channelAccountId?: string | null;
  externalThreadId?: string | null;
  subject?: string | null;
  lastMessageAt?: string;
  lastMessagePreview?: string;
  lastMessageDirection?: string;
  aiControl?: { paused?: boolean; reason?: string } | null;
}

/** Stable empty list — never allocate a fresh `[]` for unmatched selection (React #185). */
const EMPTY_MATCHED_CONVERSATIONS: Conversation[] = [];

interface Message {
  id: string;
  direction: 'inbound' | 'outbound';
  content: string;
  contentType: string;
  /** WhatsApp template sends — mirrors `messages.template_variables` JSON */
  templateVariables?: Record<string, unknown> | null;
  mediaUrl?: string;
  mediaType?: string;
  mediaFilename?: string;
  platformMediaId?: string;
  status: string;
  createdAt: string;
  sentViaFallback?: boolean;
  fallbackChannel?: Channel;
  /** Set client-side when send fails with Meta reply-window policy or channel media rules */
  deliveryFailureKind?: "meta_reply_window" | "media_validation";
  /** User-facing line for `media_validation` (shown in bubble only, no toast). */
  deliveryFailureInline?: string;
  errorMessage?: string | null;
  errorCode?: string | null;
  /** Actual inbound Email From — used for Copilot system/notification detection. */
  fromAddress?: string | null;
  generatedBy?: string | null;
  sentByUserId?: string | null;
  sender?: ReplySender | null;
  sentAt?: string | null;
}

/** Prefer direct <img src> for permanent URLs (R2, app uploads); never use expiring provider CDNs. */
function isClientRenderableMediaUrl(url: string): boolean {
  if (!url) return false;
  if (url.startsWith("blob:") || url.startsWith("/")) return true;
  if (!/^https?:\/\//i.test(url)) return false;
  try {
    const h = new URL(url).hostname;
    if (/fbcdn\.net|facebook\.com|fbsbx\.com|lookaside\.fbsbx\.com|twilio\.com|graph\.facebook\.com/i.test(h)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function inferTemplateMediaKindFromUrl(url: string): "image" | "video" | "document" {
  const pathOnly = (url.split("?")[0] ?? "").toLowerCase();
  if (/\.(mp4|webm)$/i.test(pathOnly)) return "video";
  if (/\.pdf$/i.test(pathOnly)) return "document";
  return "image";
}

interface InboxFormIdentity {
  isWebsiteForm: true;
  displayName: string | null;
  displayEmail: string | null;
  subjectLine: string | null;
  leadSource: "Website Form";
  sourcePageUrl: string | null;
  notificationFromEmail: string | null;
}

const InboxLeadDetailsPanel = lazy(() => import("@/components/InboxLeadDetailsPanel")
  .then(module => ({ default: module.InboxLeadDetailsPanel })));

const AIComposer = lazy(() => import("@/components/AIComposer").then(module => ({ default: module.AIComposer })));

interface InboxItem {
  listOnly?: { crmListed: boolean; inquiry: boolean; inquiryLabel: string | null };
  contact: Contact;
  conversation: Conversation | null;
  channel: Channel;
  lastMessage: string;
  lastMessageAt: string | null;
  /** Unread for the conversation represented by this row (not contact aggregate). */
  unreadCount: number;
  /** Sum across all conversations for this contact (Unread filter). */
  contactUnreadTotal?: number;
  /** Email thread rows: newest local message id for quick-delete of latest Gmail message. */
  lastEmailMessageId?: string | null;
  /** Website-form visitor identity overlay (display-only). */
  formIdentity?: InboxFormIdentity | null;
}

/** Stable empty pin candidates for the session-pins effect when nothing is selected. */
const EMPTY_PIN_CANDIDATES: InboxItem[] = [];


function inboxItemFromListRow(row: InboxConversationRow): InboxItem {
  return {
    listOnly: { crmListed: row.crmListed, inquiry: row.inquiry, inquiryLabel: row.inquiryLabel },
    contact: {
      id: row.contactId, name: row.contactName, email: row.contactEmail ?? undefined,
      phone: row.contactPhone ?? undefined, avatar: row.avatar ?? undefined, primaryChannel: row.channel,
      tag: row.tag, pipelineStage: row.pipelineStage, pipelineCustomStageId: row.customStageId,
      assignedTo: row.assignedTo, followUp: row.followUp, followUpDate: row.followUpDate, createdAt: "",
    },
    conversation: row.conversationId ? {
      id: row.conversationId, channel: row.channel, status: row.status ?? "open",
      subject: row.subject, unreadCount: row.unreadCount, lastMessageAt: row.lastMessageAt ?? undefined,
      lastMessageDirection: row.lastMessageDirection ?? undefined, lastMessagePreview: row.lastMessage,
    } : null,
    channel: row.channel, lastMessage: row.lastMessage, lastMessageAt: row.lastMessageAt,
    unreadCount: row.unreadCount, contactUnreadTotal: row.contactUnreadTotal,
    lastEmailMessageId: row.lastEmailMessageId,
    formIdentity: row.formIdentity ? {
      ...row.formIdentity, isWebsiteForm: true, leadSource: "Website Form",
      sourcePageUrl: null, notificationFromEmail: null,
    } : null,
  };
}

function distinctInboxRows(items: InboxItem[]) {
  return [...new Map(items.map(item => [inboxRowKey(item), item])).values()];
}

interface TeamMember {
  avatarUrl?: string | null;
  id: string;
  memberId: string | null;
  email: string;
  name: string | null;
  role: string;
  status: string;
}

interface TimelineEvent {
  id: string;
  eventType: string;
  eventData: Record<string, unknown>;
  conversationId?: string | null;
  actorType?: string;
  actorId?: string;
  createdAt: string;
}

interface WindowStatus {
  hasRestriction: boolean;
  isActive: boolean;
  windowExpiresAt?: string;
  hoursRemaining?: number;
  isExpiringSoon?: boolean;
  channel: string;
  message?: string;
}

interface WhatsAppAvailability {
  available: boolean;
  provider: "meta" | "twilio" | "none";
  fullyReady?: boolean;
  setupIncomplete?: boolean;
  reason?: string;
  message?: string;
  bannerText?: string;
  readiness?: {
    wabaSaved: boolean;
    phoneSaved: boolean;
    phoneStatusReady: boolean;
    webhookSubscribed: boolean;
    inboxReady: boolean;
  };
}

interface MessageTemplate {
  id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  bodyText: string;
  headerType?: string | null;
  headerContent?: string | null;
  footerText?: string | null;
  variables: string[];
  templateType?: string | null;
  carouselCards?: unknown[] | null;
  buttons?: unknown[] | null;
  twilioSid?: string | null;
  carouselDefaultMedia?: TemplateCarouselDefaultMediaMap | null;
}

const CHANNEL_CONFIG: Record<string, { icon: any; color: string; label?: string }> = {
  whatsapp: { icon: MessageCircle, color: '#25D366', label: 'WhatsApp' },
  instagram: { icon: Instagram, color: '#E4405F', label: 'Instagram' },
  facebook: { icon: Facebook, color: '#1877F2', label: 'Messenger' },
  sms: { icon: Smartphone, color: '#6B7280', label: 'SMS' },
  webchat: { icon: Globe, color: '#3B82F6' },
  telegram: { icon: Send, color: '#0088CC', label: 'Telegram' },
  tiktok: { icon: Video, color: '#000000', label: 'TikTok' },
  email: { icon: Mail, color: '#EA4335' },
  gohighlevel: { icon: Zap, color: '#F97316', label: 'CRM' },
  calendly: { icon: Calendar, color: '#006BFF', label: 'Calendly' },
  shopify: { icon: ShoppingCart, color: '#96BF48', label: 'Shopify' },
  woocommerce: { icon: ShoppingCart, color: '#96588A', label: 'WooCommerce' },
};

function contactHasWebchatReachability(
  c: Contact,
  conversations?: Array<{ channel: Channel | string }>
): boolean {
  if (c.lastIncomingChannel === 'webchat' || c.primaryChannel === 'webchat' || c.source === 'webchat') {
    return true;
  }
  return conversations?.some((x) => x.channel === 'webchat') ?? false;
}

/**
 * Channels this contact can use for outbound — identifiers only (WhatsApp requires whatsappId; SMS requires phone).
 * Web Chat is included only when the contact has a webchat session/signals.
 */
function getReachableChannelsForContact(
  c: Contact | undefined,
  conversations?: Array<{ channel: Channel | string }>
): Channel[] {
  if (!c) return [];
  const keys = new Set<string>();
  if (c.whatsappId) keys.add('whatsapp');
  if (c.instagramId) keys.add('instagram');
  if (c.facebookId) keys.add('facebook');
  if (c.phone) keys.add('sms');
  if (c.telegramId) keys.add('telegram');
  // CRM synchronization provides no recipient messaging address.
  if (c.email && String(c.email).includes('@')) keys.add('email');
  if (contactHasWebchatReachability(c, conversations)) keys.add('webchat');
  const order: Channel[] = ['whatsapp', 'instagram', 'facebook', 'sms', 'webchat', 'telegram', 'email', 'gohighlevel'];
  return order.filter((k) => keys.has(k));
}

/** Same clamp as header activeChannel; empty reachable → cannot send (null). */
function clampOutboundChannel(shown: Channel | undefined, reachable: Channel[]): Channel | null {
  if (reachable.length === 0) return null;
  if (shown !== undefined && reachable.includes(shown)) return shown;
  return reachable[0];
}

function getFollowUpStatus(followUpDate: string | null | undefined): 'overdue' | 'today' | 'upcoming' | null {
  if (!followUpDate) return null;
  const due = new Date(followUpDate);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dueDay = new Date(due.getFullYear(), due.getMonth(), due.getDate());
  if (dueDay < today) return 'overdue';
  if (dueDay.getTime() === today.getTime()) return 'today';
  return 'upcoming';
}

function ConversationReadyMarker({ ready }: { ready: boolean }) {
  useEffect(() => {
    if (ready) recordConversationStage("conversation-actionable");
  }, [ready]);
  return null;
}

export function UnifiedInbox() {
  const [match, params] = useRoute("/app/inbox/:contactId?");
  const [pathname, setLocation] = useLocation();
  const searchString = useSearch();
  const { user, sessionAligned } = useAuth();
  const captureConversationTaps = isMobileDiagnosticsActive();
  const { t: inboxText, i18n } = useTranslation();
  const channelLabel = (channel: string) => {
    if (channel === "gohighlevel") return inboxText("channelGuide.sync");
    if (channel === "webchat") return inboxText("inboxUi.websiteChat");
    if (channel === "email" || channel === "email_inbox") return inboxText("inboxUi.emailChannel");
    return CHANNEL_CONFIG[channel]?.label;
  };
  const presenceSocket=useRef<WebSocket|null>(null);
  const presenceRoom=useRef<string|null>(null);
  const activityTimers=useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const [teammateActivity,setTeammateActivity]=useState<Array<{userId:string;userName:string;avatarUrl?:string;isTyping:boolean}>>([]);

  const queryClient = useQueryClient();
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const mine = filterTab === "mine";
  const inboxRecentKey = useMemo(() => withUserQueryScope(
    mine ? [...INBOX_RECENT_QUERY_KEY, "mine"] : INBOX_RECENT_QUERY_KEY, user?.id,
  ), [mine, user?.id]);
  const recentScope = JSON.stringify(inboxRecentKey);
  // Keep cursor and raw validators with the account-scoped cache across route remounts.
  const pageStateKey = useMemo(() => ["inbox-row-page-state", recentScope], [recentScope]);
  const getRecentPageState = useCallback(() => queryClient.getQueryData<{
    pages: CachedInboxConversationPage[]; cursor: string | null; legacy: boolean;
  }>(pageStateKey), [pageStateKey, queryClient]);
  const pageRequest = useRef<{
    controller: AbortController;
    scope: string;
    settled: Promise<void>;
  } | null>(null);
  const [loadingInboxPage, setLoadingInboxPage] = useState(false);
  const [inboxPageError, setInboxPageError] = useState(false);
  useEffect(() => {
    setLoadingInboxPage(false);
    setInboxPageError(false);
    return () => { pageRequest.current?.controller.abort(); pageRequest.current = null; };
  }, [recentScope, sessionAligned]);
  const { toast } = useToast();
  const { ackIfVisible } = useAckInboxActivityWhenVisible();
  /** Set after `replyWindowNow` exists; WS handler bumps clock when inbound pushes so UI doesn’t wait for the 1m tick. */
  const bumpReplyWindowClockRef = useRef<() => void>(() => {});
  /** Ignore first snapshot per conversation; then invalidate window-status when a new inbound tail appears (polling path). */
  const lastInboundTailRef = useRef<{ convId: string; msgId: string } | null>(null);
  const ackIfVisibleRef = useRef(ackIfVisible);
  ackIfVisibleRef.current = ackIfVisible;

  const refreshKnownContact = useRef<(contactId: string, conversationId: string, signal: AbortSignal) => Promise<boolean>>(async () => false);

  useEffect(() => {
    if (!user || !sessionAligned) return;

    let ws: WebSocket | null = null;
    let heartbeat: ReturnType<typeof setInterval>;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let destroyed = false;

    const listRefresh = createInboxRefreshScheduler(
      () => queryClient.isFetching({ queryKey: ["/api/inbox"] }) > 0,
      () => queryClient.invalidateQueries({ queryKey: ["/api/inbox"] }, { cancelRefetch: false }),
    );

    const rowRequests = new AbortController();
    const pendingRows = new Map<string, string>();
    let rowTimer: ReturnType<typeof setTimeout> | undefined;
    let rowRefreshRunning = false;
    const queueRowRefresh = (contactId: string, conversationId: string) => {
      if (rowRefreshRunning) {
        listRefresh.schedule();
        return;
      }
      pendingRows.set(contactId, conversationId);
      if (rowTimer) return;
      rowTimer = setTimeout(async () => {
        rowTimer = undefined;
        const [target] = pendingRows;
        const singleTarget = pendingRows.size === 1;
        pendingRows.clear();
        if (!singleTarget) {
          listRefresh.schedule();
          return;
        }
        rowRefreshRunning = true;
        try {
          if (!await refreshKnownContact.current(target[0], target[1], rowRequests.signal) && !destroyed) {
            listRefresh.schedule();
          }
        } finally {
          rowRefreshRunning = false;
        }
      }, 150);
    };

    let attempts = 0;
    let disconnectedAt: number | undefined;
    const connect = () => {
      reconnectTimer = undefined;
      if (destroyed) return;
      if (attempts++ > 0) recordMobileTiming("socket-reconnect");
      const startedAt = performance.now();
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${protocol}//${window.location.host}/ws/presence`);

      presenceSocket.current=ws;
      let openedAt: number | undefined;
      ws.onopen = () => {
        openedAt = performance.now();
        recordMobileTiming("socket-open", startedAt);
        ws!.send(JSON.stringify({ type: "auth", userId: user.id, userName: user.name || "Agent" }));
        if(presenceRoom.current)ws!.send(JSON.stringify({type:"join_chat",chatId:presenceRoom.current}));
        heartbeat = setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "heartbeat" }));
          }
        }, 25000);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "auth_success" && openedAt !== undefined) {
            recordMobileTiming("socket-auth-ready", openedAt);
            if (disconnectedAt !== undefined) {
              recordMobileTiming("socket-recovery", disconnectedAt);
              disconnectedAt = undefined;
            }
          }
          if(msg.type==="presence_update"&&msg.chatId===presenceRoom.current){
            for(const timer of activityTimers.current)clearTimeout(timer);
            setTeammateActivity(Array.isArray(msg.viewers)?msg.viewers.filter((v:any)=>v.userId!==user.id):[]);
            activityTimers.current=[setTimeout(()=>setTeammateActivity(current=>current.map(v=>({...v,isTyping:false}))),6500),setTimeout(()=>setTeammateActivity([]),46000)];
          }
          if (msg.type === "inbox_resync" || msg.type === "auth_success") {
            const refreshInbox = queryClient.invalidateQueries({queryKey:["/api/inbox"]});
            const refreshMessages = queryClient.invalidateQueries({queryKey:["/api/conversations"]});
            void queryClient.invalidateQueries({queryKey:["/api/contacts"]});
            if (isMobileDiagnosticsActive()) {
              const startedAt = performance.now();
              void Promise.allSettled([refreshInbox, refreshMessages]).then(() => {
                recordMobileTiming("catchup-settled", startedAt);
              });
            }
          }
          if (msg.type === "note_changed" && msg.propertyShowingRequested === true) {
            toast({ title: inboxText("inboxUi.propertyShowingRequested") });
          }
          if (["note_changed", "ai_control_changed"].includes(msg.type) && typeof msg.contactId === "string") {
            queryClient.invalidateQueries({ queryKey: [`/api/contacts/${msg.contactId}/timeline?limit=60`] });
            queryClient.invalidateQueries({ queryKey: ["/api/contacts", msg.contactId, "timeline"] });
          }
          if(["note_changed","ai_control_changed","reply_state_changed"].includes(msg.type)){
            if(typeof msg.contactId==="string")queryClient.invalidateQueries({queryKey:["/api/contacts",msg.contactId]});
            if(typeof msg.conversationId==="string")queryClient.invalidateQueries({queryKey:["/api/conversations",msg.conversationId]});
            listRefresh.schedule();
          }
          if (msg.type === "contact_updated") {
            // Refresh the Inbox after shared contact changes, including stage moves.
            listRefresh.schedule();
            if (typeof msg.contactId === "string" && msg.contactId) {
              queryClient.invalidateQueries({
                queryKey: ["/api/contacts", msg.contactId],
              });
            }
          } else if (msg.type === "ai_review_draft") {
            if (typeof msg.contactId === "string" && msg.contactId) {
              queryClient.invalidateQueries({
                queryKey: [`/api/contacts/${msg.contactId}/timeline?limit=60`],
              });
              queryClient.invalidateQueries({
                queryKey: ["/api/contacts", msg.contactId, "timeline"],
              });
            }
          } else if (msg.type === "message_content_changed" && typeof msg.conversationId === "string") {
            const messagesKey = ["/api/conversations", msg.conversationId, "messages"];
            if (msg.revoked === true && typeof msg.messageId === "string") {
              if (typeof msg.aiEpoch === "number") {
                const aiEpoch = msg.aiEpoch;
                queryClient.setQueryData<ReplySnapshot>(replySnapshotKey(msg.conversationId), current =>
                  current && aiEpoch > current.aiEpoch ? { ...current, aiEpoch } : current);
              }
              void queryClient.cancelQueries({ queryKey: messagesKey });
              queryClient.setQueryData<Message[]>(messagesKey, rows => rows?.map(row =>
                row.id === msg.messageId ? {
                  ...row,
                  ...revokedWhatsAppContent,
                  content: "",
                  mediaUrl: undefined,
                  mediaType: undefined,
                  mediaFilename: undefined,
                  platformMediaId: undefined,
                  templateVariables: undefined,
                } : row,
              ));
            }
            void queryClient.invalidateQueries({ queryKey: ["/api/conversations", msg.conversationId] });
            if (typeof msg.contactId === "string") {
              queueRowRefresh(msg.contactId, msg.conversationId);
              void queryClient.invalidateQueries({ queryKey: ["/api/contacts", msg.contactId] });
              void queryClient.invalidateQueries({ queryKey: [`/api/contacts/${msg.contactId}/timeline?limit=60`] });
            } else {
              listRefresh.schedule();
            }
          } else if (msg.type === "new_message") {
            if (typeof msg.contactId === "string" && typeof msg.conversationId === "string") {
              queueRowRefresh(msg.contactId, msg.conversationId);
            } else {
              listRefresh.schedule();
            }
            ackIfVisibleRef.current();
            if (typeof msg.contactId === "string" && msg.contactId) {
              queryClient.invalidateQueries({
                queryKey: ["/api/contacts", msg.contactId],
              });
            }
            if (msg.replyWindowReopened) {
              queryClient.invalidateQueries({ queryKey: ["/api/templates/retargetable-chats"] });
              toast({
                title: inboxText("inboxUi.replyWindowReopened"),
                description: inboxText("inboxUi.thisConversationIsBackInYourInboxWith"),
              });
            }
            if (msg.conversationId) {
              queryClient.refetchQueries({
                queryKey: ["/api/conversations", msg.conversationId, "messages"],
                type: "active",
              });
              queryClient.invalidateQueries({
                queryKey: ["/api/conversations", msg.conversationId, "window-status"],
              });
              bumpReplyWindowClockRef.current();
            }
          } else if (msg.type === "calendly_booking_confirmed") {
            queryClient.invalidateQueries({ queryKey: ["/api/appointments"] });
            listRefresh.schedule();
            if (msg.conversationId) {
              queryClient.invalidateQueries({
                queryKey: ["/api/conversations", msg.conversationId, "messages"],
              });
            }
            toast({
              title: inboxText("inboxUi.bookingConfirmed"),
              description:
                typeof msg.title === "string" && msg.title
                  ? msg.title
                  : inboxText("inboxUi.aLeadCompletedSchedulingViaCalendly"),
            });
          } else if (msg.type === "buyer_preferences_updated" && typeof msg.contactId === "string") {
            const contactId = msg.contactId;
            if (typeof msg.buyerMatchingTraceId === "string") {
              void import("@/lib/buyerMatchingTraceStore").then(({ setBuyerMatchingTraceId }) => {
                setBuyerMatchingTraceId(contactId, msg.buyerMatchingTraceId);
              });
            }
            queryClient.invalidateQueries({
              queryKey: [`/api/contacts/${contactId}/buyer-preferences`],
            });
            scheduleInventoryMatchesRefetch(queryClient, contactId, {
              debounceMs: 400,
              clearCachedMatches: true,
            });
            queryClient.invalidateQueries({ queryKey: ["/api/contacts", contactId] });
          }
        } catch {}
      };

      ws.onclose = (evt) => {
        if (!destroyed) disconnectedAt ??= performance.now();
        if (!destroyed) recordMobileTiming("socket-closed");
        setTeammateActivity([]);presenceSocket.current=null;for(const timer of activityTimers.current)clearTimeout(timer);
        clearInterval(heartbeat);
        if (!destroyed) {
          reconnectTimer = setTimeout(connect, 3000);
        }
      };

      ws.onerror = () => {
        console.error("[WS Inbox] WebSocket error — closing for reconnect");
        ws?.close();
      };
    };

    const recoverSocketWhenVisible = () => {
      if (document.hidden || !reconnectTimer) return;
      clearTimeout(reconnectTimer);
      connect();
    };
    document.addEventListener("visibilitychange", recoverSocketWhenVisible);
    window.addEventListener("online", recoverSocketWhenVisible);
    connect();

    return () => {
      destroyed = true;
      document.removeEventListener("visibilitychange", recoverSocketWhenVisible);
      window.removeEventListener("online", recoverSocketWhenVisible);
      clearInterval(heartbeat);
      clearTimeout(reconnectTimer);
      listRefresh.stop();
      clearTimeout(rowTimer);
      rowRequests.abort();
      ws?.close();
    };
  }, [user, sessionAligned, queryClient, toast]);

  const { data: subscription } = useSubscription();

  // AI access flags (legacy — kept for backward compat with other components)
  const plan = (subscription?.limits as { plan?: string; effectiveHasAIBrain?: boolean })?.plan || "free";
  const hasAIAssist = plan === "starter" || plan === "pro" || plan === "enterprise";
  const effectiveHasAIBrain = !!(subscription?.limits as { effectiveHasAIBrain?: boolean } | undefined)?.effectiveHasAIBrain;
  const hasFullAIBrain = effectiveHasAIBrain;
  const { data: aiSettings } = useQuery({
    queryKey: ["/api/ai/settings"],
    enabled: !!user && hasAIAssist,
  });
  const aiEnabled = hasAIAssist && (effectiveHasAIBrain ? ((aiSettings as { aiMode?: string })?.aiMode !== "off") : true);

  const businessAiMode = useMemo((): "off" | "suggest" | "auto" => {
    const raw = (aiSettings as any)?.aiMode as string | undefined;
    if (raw === "full_auto" || raw === "auto") return "auto";
    if (raw === "suggest_only" || raw === "suggest") return "suggest";
    return "off";
  }, [(aiSettings as any)?.aiMode]);

  const handoffKeywords = useMemo((): string[] => {
    const raw = (aiSettings as any)?.handoffKeywords;
    return Array.isArray(raw) ? raw.map((x: any) => String(x || "").trim()).filter(Boolean) : [];
  }, [(aiSettings as any)?.handoffKeywords]);

  // Unified AI capabilities from plan + usage data
  const capabilities = useAICapabilities();

  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearchRaw, setDebouncedSearchRaw] = useState("");
  useEffect(() => {
    const handle = window.setTimeout(() => {
      setDebouncedSearchRaw(searchQuery);
    }, 300);
    return () => window.clearTimeout(handle);
  }, [searchQuery]);
  const sanitizedSearch = useMemo(
    () => sanitizeInboxSearchQuery(debouncedSearchRaw),
    [debouncedSearchRaw],
  );
  const isServerSearching = Boolean(sanitizedSearch);

  /** Session pins for deep-linked rows missing from the recent page; cleared on user change. */
  const [sessionPins, setSessionPins] = useState<InboxItem[]>([]);
  const pinScopeUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    const scope = user?.id ?? null;
    if (pinScopeUserIdRef.current !== scope) {
      pinScopeUserIdRef.current = scope;
      setSessionPins([]);
    }
  }, [user?.id]);

  const allChannels: Channel[] = ['whatsapp', 'instagram', 'facebook', 'sms', 'webchat', 'telegram', 'email', 'tiktok', 'calendly', 'shopify', 'woocommerce'];
  const [selectedChannels, setSelectedChannels] = useState<Set<Channel>>(new Set(allChannels));
  const [messageInput, setMessageInput] = useState("");

  const [emailSubject, setEmailSubject] = useState("");
  /** PI / manual: compose a brand-new email thread (not reply to an existing Gmail thread). */
  const [forceNewEmailCompose, setForceNewEmailCompose] = useState(() => {
    if (typeof window === "undefined") return false;
    const params = new URLSearchParams(window.location.search);
    const composeNew = params.get("compose") === "new";
    const channel = params.get("channel");
    return composeNew && (!channel || channel === "email");
  });
  const forceNewEmailComposeRef = useRef(false);
  forceNewEmailComposeRef.current = forceNewEmailCompose;
  const pendingOutreachPrefillRef = useRef<ProspectOutreachComposePayload | null>(null);
  /** True after subject+body from PI handoff have been written into compose state. */
  const outreachHandoffAdoptedRef = useRef(false);
  const prevContactForComposeRef = useRef<string | null>(null);
  const messageInputRef = useRef(messageInput);
  messageInputRef.current = messageInput;
  const prevComposerScopeRef = useRef<string | null>(null);
  const isMobile = useIsMobile();
  const showDetailsColumn = useMediaQuery("(width >= 64rem)");
  const conversationListScrollTop = useRef(0);
  const restoreConversationListScroll = useCallback((node: HTMLDivElement | null) => {
    if (node) node.scrollTop = conversationListScrollTop.current;
  }, []);
  const [showEditContact, setShowEditContact] = useState(false);
  const [showSaveToContacts, setShowSaveToContacts] = useState(false);
  const [showTimeline, setShowTimeline] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showDeleteConversationConfirm, setShowDeleteConversationConfirm] = useState(false);
  const [copilotExpanded, setCopilotExpanded] = useState(() => {
    try {
      return window.localStorage.getItem(COPILOT_EXPANDED_PREFERENCE) === "true";
    } catch {
      return false;
    }
  });
  const updateCopilotExpanded = (expanded: boolean) => {
    setCopilotExpanded(expanded);
    try {
      window.localStorage.setItem(COPILOT_EXPANDED_PREFERENCE, String(expanded));
    } catch {
      // Keep the in-session preference when browser storage is unavailable.
    }
  };
  const [showDetailsSheet, setShowDetailsSheet] = useState(false);
  const [editContactForm, setEditContactForm] = useState({ name: "", phone: "", email: "" });
  const [saveToContactsForm, setSaveToContactsForm] = useState({ name: "", email: "" });
  const composerRef = useRef<AIComposerHandle>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesInnerRef = useRef<HTMLDivElement>(null);
  const prevMsgCountRef = useRef(0);
  const prevLastMessageSigRef = useRef<string>("");
  const prevThreadScrollKeyRef = useRef<string>("");
  const [showNewMsgBanner, setShowNewMsgBanner] = useState(false);
  // true when user is at/near the bottom — auto-scroll should happen (chat only)
  const shouldPinRef = useRef(true);
  // Set to true on every send so that all post-render scrolls are forced,
  // regardless of where the user was scrolled before they sent.
  const justSentRef = useRef(false);
  const inboxScrollModeRef = useRef<InboxScrollMode>("chat-pin-bottom");
  /** Conversations cleared in this session — blocks stale inbox refetch from restoring that row badge. */
  const recentlyClearedConversationIdsRef = useRef<Set<string>>(new Set());
  const recentlyClearedClearTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const scrollToBottom = useCallback(() => {
    const run = () => {
      if (inboxScrollModeRef.current === "email-document-top") return;
      const c = messagesContainerRef.current;
      if (c) {
        c.scrollTop = Math.max(0, c.scrollHeight - c.clientHeight);
      }
    };
    requestAnimationFrame(() => {
      requestAnimationFrame(run);
    });
  }, []);

  const scrollToTop = useCallback(() => {
    const run = () => {
      const c = messagesContainerRef.current;
      if (c) c.scrollTop = 0;
    };
    requestAnimationFrame(() => {
      requestAnimationFrame(run);
    });
  }, []);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingFile, setPendingFile] = useState<{
    localPreview: string;
    mediaUrl: string;
    mediaType: string;
    mediaFilename: string;
    mimeType: string;
    /** Explicit listing/inventory attach only — never inferred from Realtor workspace. */
    attachmentSource: "manual_upload" | "listing_recommendation";
  } | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const attachmentScopeRef = useRef<symbol | undefined>(undefined);
  const attachmentUploadRef = useRef<AbortController | null>(null);
  const manualSendLockRef = useRef(false);
  const previewUrl = pendingFile?.localPreview;
  useEffect(() => {
    if (previewUrl?.startsWith("blob:")) return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);
  /** Inline hint under composer (replaces toast for picker / type validation). */
  const [filePickerHint, setFilePickerHint] = useState<string | null>(null);

  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [templateSearch, setTemplateSearch] = useState("");
  const [selectedInboxTemplate, setSelectedInboxTemplate] = useState<MessageTemplate | null>(null);
  const [varValues, setVarValues] = useState<Record<string, string>>({});
  const [inboxTemplatePreviewOpen, setInboxTemplatePreviewOpen] = useState(false);
  const [inboxPreviewTemplate, setInboxPreviewTemplate] = useState<MessageTemplate | null>(null);

  const selectedContactId =
    match && params?.contactId != null && String(params.contactId).length > 0
      ? String(params.contactId)
      : null;

  useEffect(() => {
    if (showDetailsColumn || !selectedContactId) setShowDetailsSheet(false);
  }, [showDetailsColumn, selectedContactId]);

  /**
   * Email thread identity from `?conversation=`.
   * MUST depend on `searchString` (wouter useSearch) — pathname alone does not change when
   * switching sibling threads for the same contactId, which previously left selection stuck.
   */
  const selectedConversationId = useMemo(() => {
    const id = new URLSearchParams(searchString || "").get("conversation");
    return id && id.trim() ? id.trim() : null;
  }, [searchString]);

  const buildInboxHref = useCallback((contactId: string, conversationId?: string | null) => {
    if (conversationId) {
      return `/app/inbox/${contactId}?conversation=${encodeURIComponent(conversationId)}`;
    }
    return `/app/inbox/${contactId}`;
  }, []);

  const propertyOutreach = usePropertyOutreach(selectedContactId, selectedConversationId,
    () => toast({ title: inboxText("inboxUi.propertyApprovalFailed"), variant: "destructive" }));
  const { attach: attachPropertyOutreach, cancel: cancelPropertyOutreach } = propertyOutreach;

  const attachComposerPendingMedia = useCallback(
    (media: { url: string; mediaType: "image" | "video"; filename?: string } | null) => {
      if (!media) {
        setPendingFile(null);
        return;
      }
      // Copilot / ListingDetailDialog insert path — explicit listing recommendation context.
      setPendingFile({
        localPreview: media.url,
        mediaUrl: media.url,
        mediaType: media.mediaType,
        mediaFilename: media.filename || "listing-photo.jpg",
        mimeType: media.mediaType === "image" ? "image/jpeg" : "",
        attachmentSource: "listing_recommendation",
      });
    },
    [],
  );

  const {
    data: inboxData,
    dataUpdatedAt: inboxDataUpdatedAt,
    isPending: inboxPending,
    isFetching: inboxIsFetching,
    isRefetching: inboxIsRefetching,
    fetchStatus: inboxFetchStatus,
    status: inboxQueryStatus,
    error: inboxQueryError,
    isEnabled: inboxQueryEnabled,
    refetch: refetchInbox,
  } = useQuery<InboxItem[]>({
    queryKey: inboxRecentKey,
    enabled: !!user?.id && sessionAligned,
    staleTime: 10_000,
    structuralSharing: false,
    refetchInterval: () =>
      typeof document !== "undefined" && document.hidden ? false : presenceSocket.current?.readyState===WebSocket.OPEN ? 60_000 : 15_000,
    refetchIntervalInBackground: true,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const pendingPage = pageRequest.current;
      if (pendingPage?.scope === recentScope) {
        // Read the page chain after the append commits so refresh can retain its depth.
        await pendingPage.settled;
        signal.throwIfAborted();
      }
      const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
      recordInboxTiming("inbox_recent_client_start", 0, {
        aborted: signal.aborted,
      });
      const previous = queryClient.getQueryData<InboxItem[]>(inboxRecentKey);
      const pageState = getRecentPageState();
      if (!pageState?.legacy) {
        try {
          const rows: InboxItem[] = [];
          let cursor: string | null = null;
          const pages: CachedInboxConversationPage[] = [];
          do {
            const page = await readInboxPage({
              mine: filterTab === "mine", after: cursor ?? undefined, diagnostics: isMobileDiagnosticsActive(),
            }, signal, pages.length === 0 || pageState?.pages[pages.length - 1]?.nextCursor === cursor
              ? pageState?.pages[pages.length] : undefined);
            pages.push(page);
            rows.push(...page.rows.map(inboxItemFromListRow));
            cursor = page.nextCursor;
          } while (cursor && pages.length < (previous ? pageState?.pages.length || 1 : 1));
          signal.throwIfAborted();
          queryClient.setQueryData(pageStateKey, { pages, cursor, legacy: false });
          return mergeInboxUnreadPreservingLocalRead(
            queryClient.getQueryData<InboxItem[]>(inboxRecentKey),
            distinctInboxRows(rows),
            recentlyClearedConversationIdsRef.current,
          );
        } catch (error) {
          if (signal.aborted || !(error instanceof InboxPageUnavailable)) throw error;
          queryClient.setQueryData(pageStateKey, { pages: [], cursor: null, legacy: true });
        }
      }
      const headers = inboxReadHeaders(recentlyClearedConversationIdsRef.current.size ? undefined : previous, isMobileDiagnosticsActive());
      const res = await fetch(filterTab === "mine" ? "/api/inbox?mine=true" : "/api/inbox", {
        credentials: "include",
        cache: "no-store",
        signal,
        headers,
      });
      const latest = queryClient.getQueryData<InboxItem[]>(inboxRecentKey);
      if (res.status === 304 && previous && headers.has("If-None-Match")) return latest ?? previous;
      if (!res.ok) {
        throw new Error(`${res.status}: ${await res.text()}`);
      }
      const incoming = (await res.json()) as InboxItem[];
      const ms =
        (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
      recordInboxTiming("inbox_recent_client", ms, {
        rowCount: incoming.length,
        status: res.status,
        hadCache: previous !== undefined,
      });
      const merged = mergeInboxUnreadPreservingLocalRead(
        latest,
        incoming,
        recentlyClearedConversationIdsRef.current,
      );
      // Local read overlays can differ from the returned representation.
      // Keep their next refresh unconditional to reconcile authoritative state.
      if (merged === incoming || recentlyClearedConversationIdsRef.current.size === 0) {
        rememberInboxValidator(merged, res.headers.get("ETag"));
      }
      return merged;
    },
  });

  const loadNextInboxPage = useCallback(async () => {
    const state = getRecentPageState();
    if (!state?.cursor || !queryClient.getQueryData(inboxRecentKey) || pageRequest.current || !sessionAligned ||
        queryClient.isFetching({ queryKey: inboxRecentKey, exact: true })) return;
    const cursor = state.cursor;
    const controller = new AbortController();
    let useLegacy = false;
    setLoadingInboxPage(true);
    setInboxPageError(false);
    const settled = (async () => {
      try {
        const page = await readInboxPage({
          mine, after: cursor, diagnostics: isMobileDiagnosticsActive(),
        }, controller.signal);
        if (controller.signal.aborted || getRecentPageState() !== state) return;
        if (page.nextCursor && state.pages.some(previous => previous.nextCursor === page.nextCursor)) {
          throw new InboxPageUnavailable();
        }
        queryClient.setQueryData(pageStateKey, { pages: [...state.pages, page], cursor: page.nextCursor, legacy: false });
        // Keep targeted WebSocket refreshes and local unread changes made during the request.
        queryClient.setQueryData<InboxItem[]>(inboxRecentKey, current => current && distinctInboxRows([
          ...current, ...page.rows.map(inboxItemFromListRow),
        ]));
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof InboxPageUnavailable) {
          queryClient.setQueryData(pageStateKey, { pages: [], cursor: null, legacy: true });
          useLegacy = true;
        } else setInboxPageError(true);
      }
    })();
    pageRequest.current = { controller, scope: recentScope, settled };
    try {
      await settled;
    } finally {
      if (pageRequest.current?.controller === controller) {
        pageRequest.current = null;
        setLoadingInboxPage(false);
        if (useLegacy) void refetchInbox({ cancelRefetch: false });
      }
    }
  }, [getRecentPageState, inboxRecentKey, mine, pageStateKey, queryClient, recentScope, refetchInbox, sessionAligned]);

  refreshKnownContact.current = async (contactId, conversationId, signal) => {
    const state = getRecentPageState();
    const previous = queryClient.getQueryData<InboxItem[]>(inboxRecentKey);
    if (!state || state.legacy || isServerSearching || !sessionAligned || !previous ||
        !previous.some(row => row.listOnly && row.contact.id === contactId && row.conversation?.id === conversationId) ||
        queryClient.isFetching({ queryKey: inboxRecentKey, exact: true })) return false;
    try {
      const page = await readInboxPage({ mine, contactId, diagnostics: isMobileDiagnosticsActive() }, signal);
      if (signal.aborted || page.nextCursor || getRecentPageState() !== state ||
          queryClient.getQueryData(inboxRecentKey) !== previous ||
          queryClient.isFetching({ queryKey: inboxRecentKey, exact: true })) return false;
      const merged = mergeInboxContactRefresh(previous, page.rows.map(inboxItemFromListRow), contactId, Boolean(state.cursor));
      if (!merged) return false;
      queryClient.setQueryData(inboxRecentKey, mergeInboxUnreadPreservingLocalRead(
        previous, merged, recentlyClearedConversationIdsRef.current,
      ));
      void queryClient.invalidateQueries({ queryKey: ["/api/inbox"], type: "inactive", refetchType: "none" });
      return true;
    } catch {
      return false;
    }
  };

  const hasNextInboxPage = !isServerSearching && Boolean(getRecentPageState()?.cursor);
  const discoveringFilteredInbox = !isServerSearching &&
    (filterTab === "unread" || selectedChannels.size < allChannels.length || searchQuery.trim().length > 0);
  useEffect(() => {
    if (discoveringFilteredInbox && hasNextInboxPage && !inboxPageError && !inboxIsFetching && !loadingInboxPage) {
      void loadNextInboxPage();
    }
  }, [discoveringFilteredInbox, hasNextInboxPage, inboxPageError, inboxIsFetching, loadingInboxPage, loadNextInboxPage]);

  const inboxSettledOnce = inboxData !== undefined;

  const {
    data: searchInboxData,
    isPending: searchInboxPending,
  } = useQuery<InboxItem[]>({
    queryKey: withUserQueryScope([...inboxSearchQueryKey(sanitizedSearch || ""), ...(filterTab === "mine" ? ["mine"] : [])], user?.id),
    enabled: isServerSearching && !!user?.id && sessionAligned,
    staleTime: 10_000,
    queryFn: async ({ signal }) => {
      const q = sanitizedSearch!;
      const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
      const res = await fetch(`/api/inbox?q=${encodeURIComponent(q)}${filterTab === "mine" ? "&mine=true" : ""}`, {
        credentials: "include",
        cache: "no-store",
        signal,
      });
      if (!res.ok) {
        throw new Error(`${res.status}: ${await res.text()}`);
      }
      const incoming = (await res.json()) as InboxItem[];
      const ms =
        (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
      recordInboxTiming("inbox_search_client", ms, { rowCount: incoming.length });
      return incoming;
    },
  });

  const recentInbox: InboxItem[] = useMemo(() => inboxData || [], [inboxData]);

  const { data: inboxAppointments = [] } = useQuery<Array<{
    id: string;
    contactId: string;
    appointmentDate: string;
    title?: string;
    appointmentType?: string;
    status?: string;
  }>>({
    queryKey: ["/api/appointments"],
    staleTime: 30_000,
  });

  const nextAppointmentByContact = useMemo(
    () => nextActiveAppointmentByContact(inboxAppointments),
    [inboxAppointments]
  );

  const { data: contactData } = useQuery<{ contact: Contact; conversations: Conversation[] }>({
    queryKey: ["/api/contacts", selectedContactId],
    enabled: !!selectedContactId,
    // keepPreviousData is OK for network caching, but UI must gate on contact.id === selectedContactId
    // via resolveInboxSelectionState — never render previous contact's conversations/messages.
    placeholderData: keepPreviousData,
  });

  const contactMatchesSelection = contactData?.contact?.id === selectedContactId;
  const matchedContact = contactMatchesSelection ? contactData!.contact : undefined;
  const matchedConversations = contactMatchesSelection
    ? (contactData?.conversations ?? EMPTY_MATCHED_CONVERSATIONS)
    : EMPTY_MATCHED_CONVERSATIONS;

  // Pin deep-linked / selected rows missing from the recent page; recent server rows win on key match.
  useEffect(() => {
    setSessionPins((prev) => {
      const candidates =
        matchedContact && selectedContactId
          ? selectPinCandidates(
              inboxItemsFromContactDetail(matchedContact, matchedConversations),
              selectedConversationId,
            )
          : EMPTY_PIN_CANDIDATES;
      return upsertSessionPins(prev, candidates, recentInbox);
    });
  }, [
    matchedContact,
    matchedConversations,
    selectedContactId,
    selectedConversationId,
    recentInbox,
  ]);

  const inbox: InboxItem[] = useMemo(() => {
    if (isServerSearching) {
      return searchInboxData ?? [];
    }
    return mergeInboxWithSessionPins(recentInbox, sessionPins);
  }, [isServerSearching, searchInboxData, recentInbox, sessionPins]);

  const inboxSelectedItem = useMemo(() => {
    if (!selectedContactId) return undefined;
    if (selectedConversationId) {
      return inbox.find(
        (item) =>
          item.contact.id === selectedContactId &&
          item.conversation?.id === selectedConversationId,
      );
    }
    // Prefer non-email (messaging) row when no conversation query is present.
    return (
      inbox.find(
        (item) =>
          item.contact.id === selectedContactId &&
          !isEmailConversationChannel(item.channel),
      ) || inbox.find((item) => item.contact.id === selectedContactId)
    );
  }, [inbox, selectedContactId, selectedConversationId]);

  /**
   * Sticky sibling thread while actively reading. Cleared on contact change or
   * when the user re-clicks the row (open newest primary).
   */
  const stickyConversationIdRef = useRef<string | null>(null);
  const stickyContactIdRef = useRef<string | null>(null);
  if (selectedContactId !== stickyContactIdRef.current) {
    stickyContactIdRef.current = selectedContactId ?? null;
    stickyConversationIdRef.current = null;
  }
  const [stickyEpoch, setStickyEpoch] = useState(0);
  const clearStickyAndOpenNewest = useCallback(() => {
    stickyConversationIdRef.current = null;
    setStickyEpoch((n) => n + 1);
  }, []);

  /** Header/CRM: matched detail or inbox list row — never a mismatched previous contact. */
  const displayContact: Contact | undefined =
    matchedContact ?? (inboxSelectedItem?.listOnly ? undefined : inboxSelectedItem?.contact);

  const { profile: persistedBuyerProfile } = usePersistedBuyerPreferences(selectedContactId);

  const contactReachableChannels = useMemo(
    () => getReachableChannelsForContact(displayContact, matchedConversations),
    [displayContact, matchedConversations]
  );

  useEffect(() => {
    const prev = prevContactForComposeRef.current;
    if (prev && prev !== selectedContactId) {
      setForceNewEmailCompose(false);
      pendingOutreachPrefillRef.current = null;
      outreachHandoffAdoptedRef.current = false;
      console.info(
        JSON.stringify({
          tag: "[ProspectOutreachHandoff]",
          event: "draft_reset",
          reason: "contact_changed",
          contactId: selectedContactId,
          composeMode: "new",
        }),
      );
    }
    prevContactForComposeRef.current = selectedContactId;
  }, [selectedContactId]);

  /** Deep link from Templates / Prospect Intelligence outreach. */
  useEffect(() => {
    if (!selectedContactId) return;
    const params = new URLSearchParams(window.location.search);
    const rawChannel = params.get("channel");
    const focusComposer =
      params.get("focusComposer") === "1" || params.get("focusComposer") === "true";
    const composeNew = params.get("compose") === "new";

    if (!rawChannel && !focusComposer && !composeNew) return;

    const validSocial =
      rawChannel === "whatsapp" || rawChannel === "facebook" || rawChannel === "instagram"
        ? rawChannel
        : null;
    const wantEmail = rawChannel === "email" || (composeNew && (!rawChannel || rawChannel === "email"));

    const stripQuery = () => {
      const conv = composeNew ? null : params.get("conversation");
      setLocation(buildInboxHref(selectedContactId, conv), { replace: true });
    };

    const focusComposerInput = () => {
      requestAnimationFrame(() => {
        document.querySelector<HTMLTextAreaElement>('[data-testid="input-message"]')?.focus();
      });
    };

    const logHandoff = (event: string, data: Record<string, unknown>) => {
      console.info(
        JSON.stringify({
          tag: "[ProspectOutreachHandoff]",
          event,
          contactId: selectedContactId,
          composeMode: composeNew ? "new" : "reply",
          ...data,
        }),
      );
    };

    const loadOutreachPayload = (): ProspectOutreachComposePayload | null => {
      if (pendingOutreachPrefillRef.current?.contactId === selectedContactId) {
        return pendingOutreachPrefillRef.current;
      }
      try {
        const raw = sessionStorage.getItem(PROSPECT_OUTREACH_COMPOSE_STORAGE_KEY);
        const parsed = parseProspectOutreachComposePayload(raw, selectedContactId);
        if (!parsed) {
          logHandoff("payload_loaded", {
            found: false,
            emailReachable: contactReachableChannels.includes("email"),
            ...prospectOutreachPayloadDiag(null),
          });
          return null;
        }
        pendingOutreachPrefillRef.current = parsed;
        logHandoff("payload_loaded", {
          found: true,
          emailReachable: contactReachableChannels.includes("email"),
          ...prospectOutreachPayloadDiag(parsed),
        });
        return parsed;
      } catch {
        return null;
      }
    };

    const adoptOutreachPayload = (payload: ProspectOutreachComposePayload) => {
      if (outreachHandoffAdoptedRef.current) return true;
      setForceNewEmailCompose(true);
      setSendChannelUi("email");
      if (payload.subject) setEmailSubject(payload.subject);
      if (payload.body?.trim()) {
        setMessageInput(payload.body);
      }
      // Keep payload briefly so the composer-scope effect can persist the draft scope key.
      pendingOutreachPrefillRef.current = payload;
      outreachHandoffAdoptedRef.current = true;
      try {
        sessionStorage.removeItem(PROSPECT_OUTREACH_COMPOSE_STORAGE_KEY);
      } catch {
        /* ignore */
      }
      logHandoff("draft_hydrated", {
        ...prospectOutreachPayloadDiag(payload),
        manualMode: true,
      });
      logHandoff("payload_consumed", {
        ...prospectOutreachPayloadDiag(payload),
      });
      logHandoff("manual_mode_initialized", { forceNewEmailCompose: true });
      return true;
    };

    // Wait for contact channel data before deciding — empty list means still loading.
    if (contactReachableChannels.length === 0) return;

    if (composeNew && wantEmail) {
      const emailReachable = contactReachableChannels.includes("email");
      const payload = loadOutreachPayload();

      if (!emailReachable) {
        // Keep compose=new in the URL until email is on the contact (manual enrich race).
        logHandoff("waiting_for_email", {
          emailReachable: false,
          ...prospectOutreachPayloadDiag(payload),
        });
        return;
      }

      if (payload && !outreachHandoffAdoptedRef.current) {
        adoptOutreachPayload(payload);
      } else {
        setForceNewEmailCompose(true);
        setSendChannelUi("email");
      }

      if (
        shouldStripProspectComposeQuery({
          composeNew: true,
          emailReachable: true,
          handoffAdopted: outreachHandoffAdoptedRef.current || !payload,
        })
      ) {
        stripQuery();
      }
      if (focusComposer) focusComposerInput();
      return;
    }

    if (!validSocial && !focusComposer) {
      stripQuery();
      return;
    }

    if (validSocial) {
      if (contactReachableChannels.includes(validSocial as Channel)) {
        setSendChannelUi(validSocial as Channel);
        stripQuery();
        if (focusComposer) focusComposerInput();
      } else {
        stripQuery();
      }
      return;
    }

    if (focusComposer) {
      stripQuery();
      focusComposerInput();
    }
  }, [
    selectedContactId,
    contactReachableChannels,
    setLocation,
    buildInboxHref,
  ]);

  // Mirror backend getPrimaryChannel, then clamp to channels this contact can actually use.
  // Use displayContact (matched detail or inbox list) — never previous-contact placeholder data.
  const effectiveChannel = useMemo(() => {
    const c = displayContact;
    if (!c) return undefined;
    const reachable = contactReachableChannels;
    if (reachable.length === 0) return undefined;

    const channelIdMap: Record<string, string | undefined> = {
      whatsapp: c.whatsappId,
      instagram: c.instagramId,
      facebook: c.facebookId,
      telegram: c.telegramId,
    };

    const override = c.primaryChannelOverride as Channel | undefined;
    if (override) {
      const hasId = !(override in channelIdMap) || !!channelIdMap[override];
      if (hasId && reachable.includes(override)) return override;
    }

    const last = c.lastIncomingChannel as Channel | undefined;
    if (last && reachable.includes(last)) return last;

    if (reachable.includes(c.primaryChannel as Channel)) return c.primaryChannel as Channel;

    return reachable[0];
  }, [displayContact, contactReachableChannels]);

  const selectionBase = useMemo(
    () =>
      resolveInboxSelectionState({
        selectedContactId,
        contactQueryData: contactData,
        preferredChannel: effectiveChannel ?? null,
        messagesQueryData: null,
        inboxListContact: inboxSelectedItem?.listOnly ? null : inboxSelectedItem?.contact ?? null,
        inboxRowConversation: inboxSelectedItem?.listOnly
          ? matchedConversations.find(row => row.id === inboxSelectedItem.conversation?.id) ?? null
          : inboxSelectedItem?.conversation ?? null,
        selectedConversationId,
        stickyConversationId: selectedConversationId
          ? null
          : stickyConversationIdRef.current,
      }),
    // stickyEpoch forces re-resolve after clearStickyAndOpenNewest / lock
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sticky via ref + epoch
    [
      selectedContactId,
      selectedConversationId,
      contactData,
      effectiveChannel,
      inboxSelectedItem?.contact,
      inboxSelectedItem?.conversation,
      inboxSelectedItem?.listOnly,
      matchedConversations,
      stickyEpoch,
    ],
  );

  const primaryConversation = (selectionBase.primaryConversation as Conversation | null) ?? undefined;
  const inquiryThread = isAgentInquiryThread(primaryConversation);
  const activeConversationId = selectionBase.activeConversationId;

  // Lock sticky to the conversation currently being viewed (once resolved).
  // Explicit URL conversation always wins and refreshes sticky for passive inbox refreshes.
  useEffect(() => {
    if (!selectedContactId || !activeConversationId) return;
    if (selectedConversationId) {
      stickyConversationIdRef.current = selectedConversationId;
      return;
    }
    if (!stickyConversationIdRef.current) {
      stickyConversationIdRef.current = activeConversationId;
    }
  }, [selectedContactId, activeConversationId, selectedConversationId]);

  const composerScopeKey = useMemo(() => {
    if (!selectedContactId) return null;
    return buildComposerDraftScopeKey(
      selectedContactId,
      primaryConversation?.channelAccountId ?? null,
      primaryConversation?.channel ?? effectiveChannel ?? null,
    );
  }, [
    selectedContactId,
    primaryConversation?.channelAccountId,
    primaryConversation?.channel,
    effectiveChannel,
  ]);

  const replySnapshot = useInboxReplySnapshot(activeConversationId);
  const whatsappDraft = (primaryConversation?.channel ?? effectiveChannel) === "whatsapp";
  const draftContext = useMemo(() => ({
    scope: composerScopeKey,
    conversationId: activeConversationId,
    aiEpoch: whatsappDraft ? replySnapshot?.aiEpoch : undefined,
    whatsapp: whatsappDraft,
  }), [composerScopeKey, activeConversationId, whatsappDraft, replySnapshot?.aiEpoch]);
  const currentDraftContext = useRef(draftContext);
  const draftSource = useRef<ComposerDraftSource>("manual");
  useLayoutEffect(() => {
    const previous = currentDraftContext.current;
    currentDraftContext.current = draftContext;
    if (previous.scope === draftContext.scope && previous.whatsapp &&
        previous.conversationId === draftContext.conversationId &&
        previous.aiEpoch !== draftContext.aiEpoch && isGeneratedComposerDraft(draftSource.current)) {
      if (draftContext.scope) invalidateAiComposerDraft(draftContext.scope);
      draftSource.current = "manual";
      setMessageInput("");
      setPendingFile(file => file?.attachmentSource === "listing_recommendation" ? null : file);
    }
  }, [draftContext]);

  const handleComposerChange = useCallback(
    (val: string, meta?: ComposerDraftMeta) => {
      if (
        meta?.contactId &&
        !shouldApplyComposerDraft({
          activeContactId: selectedContactId,
          activeConversationId: primaryConversation?.id ?? null,
          draftContactId: meta.contactId,
          draftConversationId: meta.conversationId,
        })
      ) {
        return;
      }
      const source = draftContext.whatsapp && val.trim() && (!meta?.source || meta.source === "manual") &&
        isGeneratedComposerDraft(draftSource.current) ? draftSource.current : meta?.source ?? "manual";
      if (draftContext.whatsapp && isGeneratedComposerDraft(source)) {
        if (currentDraftContext.current !== draftContext || !draftContext.conversationId ||
            draftContext.aiEpoch === undefined ||
            queryClient.getQueryData<ReplySnapshot>(replySnapshotKey(draftContext.conversationId))?.aiEpoch !== draftContext.aiEpoch) return;
      }
      draftSource.current = val.trim() ? source : "manual";
      setMessageInput(val);
      if (composerScopeKey) {
        if (val.trim()) {
          saveComposerDraft(composerScopeKey, val, meta?.source ?? "manual");
        } else {
          clearComposerDraft(composerScopeKey, meta?.source ?? "manual");
        }
      }
    },
    [selectedContactId, primaryConversation?.id, composerScopeKey, draftContext],
  );

  const insertComposerDraftFromCopilot = useCallback(
    (draft: CopilotComposerInsert): boolean => {
      if (!selectedContactId || !composerRef.current) return false;
      if (typeof draft !== "string" && draft.approvedProperty) {
        const inserted = attachPropertyOutreach(draft);
        if (inserted) setShowDetailsSheet(false);
        return inserted;
      }
      if (draftContext.whatsapp && (currentDraftContext.current !== draftContext ||
          !draftContext.conversationId || draftContext.aiEpoch === undefined ||
          queryClient.getQueryData<ReplySnapshot>(replySnapshotKey(draftContext.conversationId))?.aiEpoch !== draftContext.aiEpoch)) return false;
      const normalized = normalizeCopilotComposerInsert(draft);
      const inserted = composerRef.current.insertExternalDraft(normalized.text, {
        preserveAiMode: normalized.preserveAiMode,
        primaryPhotoUrl: normalized.primaryPhotoUrl,
      });
      if (inserted) cancelPropertyOutreach();
      return inserted;
    },
    [selectedContactId, attachPropertyOutreach, cancelPropertyOutreach, draftContext],
  );

  useEffect(() => {
    const onSuggestion = (event: Event) => {
      const text = (event as CustomEvent<{ text?: string }>).detail?.text;
      if (text?.trim() && !whatsappDraft) handleComposerChange(text, { source: "copilot" });
    };
    window.addEventListener("inbox-use-ai-suggestion", onSuggestion);
    return () => window.removeEventListener("inbox-use-ai-suggestion", onSuggestion);
  }, [handleComposerChange, whatsappDraft]);

  useLayoutEffect(() => {
    const prevScope = prevComposerScopeRef.current;
    if (prevScope && prevScope !== composerScopeKey) {
      saveComposerDraft(prevScope, messageInputRef.current, draftSource.current);
    }
    prevComposerScopeRef.current = composerScopeKey;
    draftSource.current = "manual";

    if (!composerScopeKey || !selectedContactId) {
      setMessageInput("");
      return;
    }

    const pending = pendingOutreachPrefillRef.current;
    if (pending && pending.contactId === selectedContactId && pending.body?.trim()) {
      saveComposerDraft(composerScopeKey, pending.body, "manual");
      setMessageInput(pending.body);
      if (pending.subject) setEmailSubject(pending.subject);
      pendingOutreachPrefillRef.current = null;
      outreachHandoffAdoptedRef.current = true;
      console.info(
        JSON.stringify({
          tag: "[ProspectOutreachHandoff]",
          event: "draft_hydrated",
          writer: "composerScopeEffect",
          contactId: selectedContactId,
          ...prospectOutreachPayloadDiag(pending),
          composeMode: "new",
        }),
      );
      return;
    }

    // After PI handoff already hydrated React state, never overwrite with empty local draft.
    if (outreachHandoffAdoptedRef.current && messageInputRef.current.trim()) {
      saveComposerDraft(composerScopeKey, messageInputRef.current, "manual");
      return;
    }

    const loaded = loadComposerDraft(composerScopeKey, !whatsappDraft);
    setMessageInput(loaded);
  }, [composerScopeKey, selectedContactId, primaryConversation?.id, whatsappDraft]);

  /** Immediate UI selection for outbound sends while PATCH /channel refetches; cleared when server state matches. */
  const [sendChannelUi, setSendChannelUi] = useState<Channel | null>(null);
  useEffect(() => { setSendChannelUi(null); }, [selectedContactId]);
  useEffect(() => {
    if (sendChannelUi && effectiveChannel === sendChannelUi) {
      setSendChannelUi(null);
    }
  }, [effectiveChannel, sendChannelUi]);

  // Drop stale picker state when contact data changes (e.g. only FB + webchat allowed).
  useEffect(() => {
    if (!sendChannelUi) return;
    if (!contactReachableChannels.includes(sendChannelUi)) {
      setSendChannelUi(null);
    }
  }, [contactReachableChannels, sendChannelUi]);

  const activeChannel: Channel | undefined = useMemo(() => {
    const c = displayContact;
    const reachable = contactReachableChannels;
    if (reachable.length === 0) return undefined;

    const preferred = forceNewEmailCompose
      ? "email"
      : (sendChannelUi ?? effectiveChannel ?? c?.primaryChannel ?? reachable[0]);
    if (reachable.includes(preferred as Channel)) return preferred as Channel;
    if (effectiveChannel && reachable.includes(effectiveChannel)) return effectiveChannel;
    return reachable[0];
  }, [
    displayContact,
    contactReachableChannels,
    sendChannelUi,
    effectiveChannel,
    forceNewEmailCompose,
  ]);

  /** Conversation actually being viewed — same as selection primary (sticky-aware). */
  const viewedConversation = primaryConversation;

  /** Mirrors the displayed channel. Media sends capture it before the mutation starts. */
  const displayedOutboundChannelRef = useRef<Channel | undefined>(undefined);
  const contactReachableChannelsRef = useRef<Channel[]>([]);
  displayedOutboundChannelRef.current = activeChannel;
  contactReachableChannelsRef.current = contactReachableChannels;

  const isWhatsAppContact = activeChannel === 'whatsapp';
  const isEmailChannel = activeChannel === 'email';
  useLayoutEffect(() => {
    attachmentScopeRef.current = Symbol();
    setPendingFile(null);
    setFilePickerHint(null);
    setIsUploading(false);
    return () => {
      attachmentScopeRef.current = undefined;
      attachmentUploadRef.current?.abort();
      attachmentUploadRef.current = null;
    };
  }, [user?.id, selectedContactId, selectedConversationId, activeConversationId, activeChannel, composerScopeKey]);
  const conversationLayoutMode = resolveConversationLayoutMode(activeChannel);
  const inboxScrollMode = resolveInboxScrollMode(activeChannel);
  inboxScrollModeRef.current = inboxScrollMode;

  // Prefill subject when opening an email thread
  useEffect(() => {
    if (!isEmailChannel) return;
    if (forceNewEmailCompose) return;
    const subj = primaryConversation?.subject?.trim();
    if (!subj) return;
    const next = subj.startsWith("Re:") ? subj : `Re: ${subj}`;
    setEmailSubject((prev) => (prev === next ? prev : next));
  }, [isEmailChannel, primaryConversation?.id, primaryConversation?.subject, forceNewEmailCompose]);

  const windowConversationId = useMemo(() => {
    if (!activeChannel || !contactMatchesSelection) return undefined;
    const ch = activeChannel as string;
    if (!['whatsapp', 'facebook', 'instagram'].includes(ch)) return undefined;
    const conv = matchedConversations.find((c) => c.channel === activeChannel);
    return conv?.id ?? primaryConversation?.id;
  }, [activeChannel, matchedConversations, primaryConversation?.id, contactMatchesSelection]);

  /** Drives reply-window UI every minute without waiting on React Query refetch. */
  const [replyWindowNow, setReplyWindowNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setReplyWindowNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    bumpReplyWindowClockRef.current = () => setReplyWindowNow(Date.now());
  }, []);

  const messagesEnabled = shouldFetchInboxMessages({
    selectedContactId,
    contactMatchesSelection,
    conversationId: activeConversationId,
    allowInboxRowFallback: Boolean(inboxSelectedItem?.conversation?.id),
  });

  const {
    data: messagesQueryData,
    isLoading: messagesLoading,
    isFetching: messagesFetching,
  } = useQuery<Message[]>({
    queryKey: ["/api/conversations", activeConversationId, "messages"],
    queryFn: async({signal})=>{
      const id=activeConversationId!;
      const res=await fetch(`/api/conversations/${id}/messages?senderProfiles=1`,{credentials:"include",cache:"no-store",signal});
      if(!res.ok)throw new Error("Could not load conversation");
      const revision=res.headers.get("X-Inbox-Reply-Revision");
      const payload: Message[] | { messages: Message[]; senderProfiles: ReplySender[] } = await res.json();
      if (revision && !signal.aborted) {
        const aiEpoch = Number(res.headers.get("X-Inbox-Ai-Epoch") || 0);
        queryClient.setQueryData<ReplySnapshot>(replySnapshotKey(id), current =>
          current && current.aiEpoch > aiEpoch ? current : { revision, aiEpoch });
      }
      if (Array.isArray(payload)) return payload;
      const profiles = new Map(payload.senderProfiles.map(profile => [profile.id, profile]));
      return payload.messages.map(message => {
        const senderId = message.direction === "outbound" ? recordedHumanSenderId(message) : null;
        return senderId ? { ...message, sender: profiles.get(senderId) ?? null } : message;
      });
    },
    enabled: messagesEnabled,
    staleTime: 8_000,
    refetchOnMount: "always",
    refetchInterval: () =>
      typeof document !== "undefined" && document.hidden ? false : presenceSocket.current?.readyState===WebSocket.OPEN ? 30_000 : 10_000,
    refetchIntervalInBackground: true,
    // CRITICAL: do not keepPreviousData — contact-only records must never show
    // the previous contact's messages while conversationId is null/disabled.
  });

  const messages = useMemo(() => {
    if (forceNewEmailCompose) return [];
    if (!messagesEnabled || !activeConversationId) return [];
    return messagesQueryData ?? [];
  }, [forceNewEmailCompose, messagesEnabled, activeConversationId, messagesQueryData]);

  const collaborationScope=activeChannel==="email"?`${composerScopeKey}:email:${forceNewEmailCompose?"new":selectedConversationId||"primary"}`:composerScopeKey;
  const replyStateReady = forceNewEmailCompose || !activeConversationId || Boolean(replySnapshot);
  const collaboration=useInboxDraftClaim({actorId:user?.id,scope:collaborationScope,text:messageInput,conversationId:forceNewEmailCompose?null:activeConversationId,snapshot:forceNewEmailCompose?undefined:replySnapshot});
  useEffect(()=>{
    const id=activeConversationId||null;presenceRoom.current=id;setTeammateActivity([]);
    const ws=presenceSocket.current;if(ws?.readyState===WebSocket.OPEN&&id)ws.send(JSON.stringify({type:"join_chat",chatId:id}));
    return()=>{if(ws?.readyState===WebSocket.OPEN&&id)ws.send(JSON.stringify({type:"leave_chat",chatId:id}));};
  },[activeConversationId]);
  useEffect(()=>{if(showTemplatePicker&&replyStateReady)collaboration.prepare("");},[showTemplatePicker,replyStateReady]);
  const typingLastSent=useRef(0);
  useEffect(()=>{
    const ws=presenceSocket.current,id=activeConversationId;
    if(!id||ws?.readyState!==WebSocket.OPEN)return;
    if(messageInput.trim()&&Date.now()-typingLastSent.current>1500){ws.send(JSON.stringify({type:"typing",chatId:id}));typingLastSent.current=Date.now();}
    const stop=setTimeout(()=>{if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type:"stop_typing",chatId:id}));},3000);
    if(!messageInput.trim())ws.send(JSON.stringify({type:"stop_typing",chatId:id}));
    return()=>clearTimeout(stop);
  },[messageInput,activeConversationId]);
  async function reviewLatestReply(){
    if(!selectedContactId||!activeChannel)return;
    const res=await fetch(`/api/contacts/${selectedContactId}/reply-state`,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({conversationId:forceNewEmailCompose?undefined:activeConversationId,newEmail:forceNewEmailCompose,channel:activeChannel})});
    if(!res.ok)return;
    const state=await res.json();await queryClient.refetchQueries({queryKey:["/api/conversations",activeConversationId,"messages"]});
    collaboration.reviewed({revision:state.revision,aiEpoch:state.aiEpoch});scrollToBottom();
  }

  const latestInboundEmailMessageId = useMemo(() => {
    if (primaryConversation?.channel !== "email") return null;
    const inbound = [...messages].reverse().find((m) => m.direction === "inbound");
    return inbound?.id ?? null;
  }, [messages, primaryConversation?.channel]);

  const { data: emailReplyDetails } = useQuery<{
    replyTarget?: {
      email: string | null;
      name: string | null;
      source: string;
      unsafe: boolean;
      warning: string | null;
    };
    formMeta?: {
      sourceType: "website_form";
      visitorName?: string | null;
      visitorEmail?: string | null;
      visitorMessage?: string | null;
      formName?: string | null;
      sourcePageUrl?: string | null;
      notificationFromEmail?: string | null;
    } | null;
    formIdentity?: InboxFormIdentity | null;
    displayIdentity?: {
      isWebsiteForm: boolean;
      displayName: string | null;
      displayEmail: string | null;
      subjectLine: string | null;
      leadSource: "Website Form" | null;
    };
  }>({
    queryKey: ["/api/messages", latestInboundEmailMessageId, "email-details"],
    queryFn: async () => {
      const res = await fetch(`/api/messages/${latestInboundEmailMessageId}/email-details`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to load email details");
      return res.json();
    },
    enabled: Boolean(latestInboundEmailMessageId),
    staleTime: 60_000,
  });

  const emailComposeTo =
    emailReplyDetails?.replyTarget?.email ||
    emailReplyDetails?.formMeta?.visitorEmail ||
    emailReplyDetails?.displayIdentity?.displayEmail ||
    null;
  const emailComposeUnsafe = Boolean(emailReplyDetails?.replyTarget?.unsafe);
  const isWebsiteFormThread =
    emailReplyDetails?.formMeta?.sourceType === "website_form" ||
    emailReplyDetails?.displayIdentity?.isWebsiteForm === true ||
    emailReplyDetails?.formIdentity?.isWebsiteForm === true;

  const selectedFormIdentity: InboxFormIdentity | null =
    emailReplyDetails?.formIdentity ||
    (emailReplyDetails?.displayIdentity?.isWebsiteForm
      ? {
          isWebsiteForm: true as const,
          displayName: emailReplyDetails.displayIdentity.displayName,
          displayEmail: emailReplyDetails.displayIdentity.displayEmail,
          subjectLine: emailReplyDetails.displayIdentity.subjectLine,
          leadSource: "Website Form" as const,
          sourcePageUrl: emailReplyDetails.formMeta?.sourcePageUrl || null,
          notificationFromEmail: emailReplyDetails.formMeta?.notificationFromEmail || null,
        }
      : null);

  // When on-read classification lands, overlay visitor identity onto the matching inbox row.
  useEffect(() => {
    if (!selectedFormIdentity?.isWebsiteForm || !primaryConversation?.id) return;
    queryClient.setQueryData<InboxItem[]>(inboxRecentKey, (old) => {
      if (!old) return old;
      const row = old.find(item => item.conversation?.id === primaryConversation.id);
      if (!row || JSON.stringify(row.formIdentity) === JSON.stringify(selectedFormIdentity)) return old;
      return old.map((item) =>
        item.conversation?.id === primaryConversation.id
          ? { ...item, formIdentity: selectedFormIdentity }
          : item,
      );
    });
  }, [selectedFormIdentity, primaryConversation?.id, queryClient, inboxRecentKey]);

  const expandedCalendlyMessageIndex = useMemo(
    () => findExpandedCalendlyMessageIndex(messages),
    [messages],
  );

  const { data: windowStatus } = useQuery<WindowStatus>({
    queryKey: ["/api/conversations", windowConversationId, "window-status"],
    enabled: !!windowConversationId,
    refetchInterval: 60000,
  });

  // Refetch window status when polling delivers a new inbound message (WS may be unavailable).
  useEffect(() => {
    if (!messages.length) return;
    const convId = primaryConversation?.id;
    if (!convId) return;
    const last = messages[messages.length - 1];
    if (last.direction !== "inbound") return;

    const prev = lastInboundTailRef.current;
    if (prev?.convId !== convId) {
      lastInboundTailRef.current = { convId, msgId: last.id };
      return;
    }
    if (prev.msgId === last.id) return;

    lastInboundTailRef.current = { convId, msgId: last.id };

    const ids = new Set<string>([convId]);
    if (windowConversationId && windowConversationId !== convId) ids.add(windowConversationId);
    ids.forEach((id) => {
      queryClient.invalidateQueries({
        queryKey: ["/api/conversations", id, "window-status"],
      });
    });
    bumpReplyWindowClockRef.current();
  }, [
    messages,
    primaryConversation?.id,
    windowConversationId,
    queryClient,
  ]);

  /** WhatsApp: effectiveDeadline = windowExpiresAt − 1h buffer; remainingMs = effectiveDeadline − now. */
  const replyWindowDerived = useMemo(() => {
    if (!activeChannel) return null;
    const ch = activeChannel as string;
    if (!['whatsapp', 'facebook', 'instagram'].includes(ch)) return null;
    if (!windowStatus?.hasRestriction || !windowStatus.windowExpiresAt) return null;

    const windowExpiresAt = windowStatus.windowExpiresAt;
    const windowExpiresAtMs = new Date(windowExpiresAt).getTime();
    const bufferMs = activeChannel === 'whatsapp' ? WHATSAPP_FREE_FORM_BUFFER_MS : 0;
    const effectiveDeadlineMs = windowExpiresAtMs - bufferMs;
    const remainingMs = effectiveDeadlineMs - replyWindowNow;

    return { windowExpiresAt, windowExpiresAtMs, effectiveDeadlineMs, remainingMs };
  }, [activeChannel, windowStatus?.hasRestriction, windowStatus?.windowExpiresAt, replyWindowNow]);

  const metaWindowHeaderHint = useMemo(() => {
    if (!replyWindowDerived) return null;
    const { remainingMs } = replyWindowDerived;
    if (remainingMs <= 0) {
      return { expired: true as const, amber: false };
    }
    const amber = remainingMs < 2 * 60 * 60 * 1000;
    let displaySuffix: string;
    if (remainingMs < 60 * 60 * 1000) {
      const mins = Math.max(1, Math.floor(remainingMs / (60 * 1000)));
      displaySuffix = `${mins}m left`;
    } else {
      const hours = Math.floor(remainingMs / (60 * 60 * 1000));
      displaySuffix = `${hours}h left`;
    }
    return { expired: false as const, displaySuffix, amber };
  }, [replyWindowDerived, inboxText]);

  // Inline composer notice (subtle): only when < 1h left or expired.
  // Uses the same expiry buffer rule as the header hint; UI-only change.
  const metaComposerWindowNotice = useMemo(() => {
    if (!replyWindowDerived) return null;
    const { remainingMs } = replyWindowDerived;

    if (remainingMs <= 0) {
      return {
        variant: 'expired' as const,
        text: inboxText("inboxUi.replyWindowUseTemplate"),
      };
    }

    if (remainingMs < 60 * 60 * 1000) {
      const mins = Math.max(1, Math.floor(remainingMs / (60 * 1000)));
      return { variant: 'soon' as const, text: inboxText("inboxUi.replyMinutes", { minutes: mins }) };
    }

    return null;
  }, [replyWindowDerived]);

  const { data: whatsappAvailability } = useQuery<WhatsAppAvailability>({
    queryKey: withUserQueryScope(["/api/inbox/whatsapp-availability"], user?.id),
    enabled: isWhatsAppContact && !!selectedContactId && !!user?.id && sessionAligned,
    refetchInterval: 30000,
  });

  const whatsappNotReady =
    isWhatsAppContact &&
    whatsappAvailability &&
    !whatsappAvailability.available;

  const { data: inboxTemplates = [] } = useQuery<MessageTemplate[]>({
    queryKey: withUserQueryScope(["/api/inbox/templates"], user?.id),
    enabled: isWhatsAppContact,
    retry: false,
  });

  const { data: teamMembers = [] } = useQuery<TeamMember[]>({
    queryKey: withUserQueryScope(["/api/team"], user?.id),
    enabled: !!user?.id && sessionAligned,
    refetchInterval: 30_000,
  });

  const { data: timeline = [] } = useQuery<TimelineEvent[]>({
    queryKey: ["/api/contacts", selectedContactId, "timeline"],
    enabled: !!selectedContactId && showTimeline,
  });

  // Lightweight always-on timeline slice used to reflect AI handoff instantly
  // in the Copilot/Snooze UI (no new schema/state; derived from activity events).
  const { data: handoffTimeline = [] } = useQuery<TimelineEvent[]>({
    queryKey: [`/api/contacts/${selectedContactId}/timeline?limit=60`],
    enabled: !!selectedContactId,
    refetchInterval: 5000,
  });

  const activeHandoff = useMemo(() => {
    const convId = primaryConversation?.id;
    if (!convId || !isConversationHandoffActive(handoffTimeline as import("@shared/handoffActivity").HandoffTimelineEvent[], convId)) return null;
    const match = handoffTimeline.find((e) => {
      if (e.eventType !== "ai_handoff") return false;
      if (convId && e.conversationId) return e.conversationId === convId;
      return e.conversationId == null;
    });
    return match || null;
  }, [handoffTimeline, primaryConversation?.id]);

  const callbackActivity = activeHandoff ?? handoffTimeline.find(event =>
    event.conversationId === primaryConversation?.id &&
    (["ai_resumed", "ai_handoff_resolved"].includes(event.eventType) ||
      (event.eventType === "note" && event.eventData?.kind === "rge_realtor_contact_requested" &&
        event.eventData?.awaitingPreferredTime === true)));
  const callbackRequested = callbackActivity?.eventData?.kind === "rge_realtor_contact_requested";
  const callbackTime = callbackRequested && typeof callbackActivity?.eventData?.preferredContactTime === "string"
    ? callbackActivity.eventData.preferredContactTime : undefined;

  /** Stable while polls return new array refs — avoids invalidating timeline every messages refetch. */
  const tailInboundMessageId = useMemo(() => {
    if (!messages.length) return "";
    const last = messages[messages.length - 1];
    if (last.direction !== "inbound") return "";
    return last.id;
  }, [messages]);

  const serverHeldDraft = useMemo(() => {
    const convId = primaryConversation?.id;
    // Held suggestion activities are generated by the webchat worker.
    if (!convId || !tailInboundMessageId || whatsappDraft) return null;
    const match = [...handoffTimeline].reverse().find((event) => {
      if (event.eventType !== "ai_suggestion") return false;
      const data = event.eventData || {};
      const eventConv =
        typeof data.conversationId === "string"
          ? data.conversationId
          : event.conversationId;
      if (eventConv && eventConv !== convId) return false;
      const inboundId = typeof data.inboundMessageId === "string" ? data.inboundMessageId : "";
      if (inboundId !== tailInboundMessageId) return false;
      const holdReason = typeof data.holdReason === "string" ? data.holdReason : "";
      if (!holdReason) return false;
      return typeof data.suggestion === "string" && data.suggestion.trim().length > 0;
    });
    if (!match) return null;
    const data = match.eventData || {};
    return {
      text: String(data.suggestion),
      reason: typeof data.holdReason === "string" ? data.holdReason : undefined,
    };
  }, [handoffTimeline, primaryConversation?.id, tailInboundMessageId, whatsappDraft]);

  // When a new inbound arrives, refetch timeline immediately so Copilot flips to Snoozed right away.
  useEffect(() => {
    if (!selectedContactId) return;
    if (!tailInboundMessageId) return;
    queryClient.invalidateQueries({
      queryKey: [`/api/contacts/${selectedContactId}/timeline?limit=60`],
    });
  }, [tailInboundMessageId, selectedContactId, queryClient]);

  type ChannelHealthEntry = {
    channel: string;
    isConnected: boolean;
    isEnabled: boolean;
    pageName: string | null;
    healthy: boolean | null;   // null = could not determine; true = all checks passed; false = at least one failed
    issues: string[];          // human-readable list of specific problems found
    warnings?: string[];
    healthState?: "healthy" | "degraded" | "unhealthy" | "unknown";
    checks: {
      tokenValid: boolean | null;
      tokenScopes: string[] | null;
      missingScopes: string[] | null;
      pageAccessible: boolean | null;
      subscriptionOk: boolean | null;
      subscriptionFields: string[] | null;
    };
  };
  const { data: channelHealth = [] } = useQuery<ChannelHealthEntry[]>({
    queryKey: withUserQueryScope(["/api/inbox/channel-health"], user?.id),
    enabled: inboxSettledOnce && !!user?.id && sessionAligned,
    refetchInterval: 5 * 60 * 1000, // re-check every 5 minutes
    staleTime: 4 * 60 * 1000,
  });

  const { data: activationStatus } = useQuery<{ workspaceId: string; hasAnyMessagingChannel: boolean }>({
    queryKey: withUserQueryScope(["/api/inbox/channel-status"], user?.id),
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    enabled: !!user?.id && sessionAligned,
  });

  // Channels that are connected but failed definitive health checks (not transient Meta timeouts)
  const unhealthyChannels = channelHealth.filter((c) => c.isConnected && c.healthy === false);
  const degradedChannels = channelHealth.filter(
    (c) =>
      c.isConnected &&
      c.healthy !== false &&
      (c.healthState === "degraded" || (Array.isArray(c.warnings) && c.warnings.length > 0))
  );
  const [dismissedHealthAlert, setDismissedHealthAlert] = useState<string | null>(null);
  const [dismissedDegradedAlert, setDismissedDegradedAlert] = useState<string | null>(null);
  // Only dismiss per session; if different channel breaks, show again
  const alertKey = unhealthyChannels.map((c) => c.channel).sort().join(",");
  const degradedKey = degradedChannels.map((c) => c.channel).sort().join(",");
  const showHealthAlert = unhealthyChannels.length > 0 && dismissedHealthAlert !== alertKey;
  const showDegradedAlert =
    degradedChannels.length > 0 && unhealthyChannels.length === 0 && dismissedDegradedAlert !== degradedKey;

  const connectedChannelsMap = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const entry of channelHealth) {
      map[entry.channel] = entry.isConnected;
    }
    return map;
  }, [channelHealth]);


  // Smart scroll: chat pins to newest; Email document opens at top once per thread.
  useLayoutEffect(() => {
    const container = messagesContainerRef.current;
    if (!container || messages.length === 0) return;

    const last = messages[messages.length - 1];
    const lastSig = last
      ? `${last.id}:${last.status}:${last.errorMessage ?? ""}:${last.errorCode ?? ""}:${last.deliveryFailureKind ?? ""}`
      : "";
    const mode = resolveInboxScrollMode(activeChannel);
    inboxScrollModeRef.current = mode;
    const threadKey = inboxThreadScrollKey({
      contactId: selectedContactId,
      conversationId: selectedConversationId || activeConversationId,
    });

    if (threadKey !== prevThreadScrollKeyRef.current) {
      prevThreadScrollKeyRef.current = threadKey;
      prevMsgCountRef.current = messages.length;
      prevLastMessageSigRef.current = lastSig;
      shouldPinRef.current = inboxShouldPinOnOpen(mode);
      setShowNewMsgBanner(false);
      if (inboxOpenScrollAction(mode) === "top") {
        container.scrollTop = 0;
        scrollToTop();
      } else {
        scrollToBottom();
      }
      return;
    }

    const isNew = messages.length > prevMsgCountRef.current;
    const tailChanged = lastSig !== prevLastMessageSigRef.current;
    prevMsgCountRef.current = messages.length;
    prevLastMessageSigRef.current = lastSig;

    if (!isNew && !tailChanged) return;

    if (inboxShouldFollowNewMessagesToBottom(mode, {
      shouldPin: shouldPinRef.current,
      justSent: justSentRef.current,
    })) {
      setShowNewMsgBanner(false);
      scrollToBottom();
    } else if (mode === "chat-pin-bottom") {
      setShowNewMsgBanner(true);
    }
  }, [
    messages,
    selectedContactId,
    selectedConversationId,
    activeConversationId,
    activeChannel,
    scrollToBottom,
    scrollToTop,
  ]);

  // Track pin state and hide banner when user scrolls near bottom (chat only).
  useEffect(() => {
    const container = messagesContainerRef.current;
    const inner = messagesInnerRef.current;
    if (!container || !inner) return;

    let width = container.clientWidth;
    let height = container.clientHeight;
    let contentHeight = container.scrollHeight;
    const onScroll = () => {
      if (!inboxShouldTrackNearBottomPin(inboxScrollModeRef.current)) {
        shouldPinRef.current = false;
        return;
      }
      // Browser zoom can emit a scroll event from reflow before ResizeObserver runs.
      // Keep the user's prior scroll intent until the new geometry is reconciled.
      if (width !== container.clientWidth || height !== container.clientHeight ||
          contentHeight !== container.scrollHeight) return;
      const nearBottom = contentHeight - container.scrollTop - height < 150;
      shouldPinRef.current = nearBottom;
      if (nearBottom) setShowNewMsgBanner(false);
    };
    const ro = new ResizeObserver(() => {
      width = container.clientWidth;
      height = container.clientHeight;
      contentHeight = container.scrollHeight;
      if (inboxShouldFollowResizeToBottom(inboxScrollModeRef.current, {
        shouldPin: shouldPinRef.current,
        justSent: justSentRef.current,
      })) {
        container.scrollTop = Math.max(0, contentHeight - height);
      }
    });
    container.addEventListener("scroll", onScroll, { passive: true });
    ro.observe(inner);
    ro.observe(container);
    return () => {
      container.removeEventListener("scroll", onScroll);
      ro.disconnect();
    };
  }, [selectedContactId, selectedConversationId, activeChannel]);

  // Mark only the viewed conversation/thread as read. Sibling channels stay unread.
  // Row badge uses that conversation's unreadCount (not contact aggregate).
  useEffect(() => {
    if (!viewedConversation?.id || !selectedContactId || !contactMatchesSelection) return;
    const contactId = selectedContactId;
    const conversationId = viewedConversation.id;
    const remainingUnread = remainingContactUnreadAfterMarkingConversation({
      conversations: matchedConversations,
      markedConversationId: conversationId,
    });
    let cancelled = false;

    const rememberClearedConversation = () => {
      recentlyClearedConversationIdsRef.current.add(conversationId);
      const existing = recentlyClearedClearTimersRef.current.get(conversationId);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        recentlyClearedConversationIdsRef.current.delete(conversationId);
        recentlyClearedClearTimersRef.current.delete(conversationId);
      }, 60_000);
      recentlyClearedClearTimersRef.current.set(conversationId, timer);
    };

    void (async () => {
      rememberClearedConversation();
      // Never cancel an in-flight initial /api/inbox fetch — that left data undefined
      // and stuck the conversation list on skeletons while the center pane loaded.
      const cachedRecent = queryClient.getQueryData<InboxItem[]>(inboxRecentKey);
      if (shouldCancelInboxRecentQuery(cachedRecent)) {
        await queryClient.cancelQueries({ queryKey: inboxRecentKey, exact: true });
        queryClient.setQueryData<InboxItem[]>(inboxRecentKey, (old) =>
          applyInboxConversationMarkRead(old, contactId, {
            conversationId,
            remainingUnread,
          }) as InboxItem[] | undefined,
        );
      }
      queryClient.setQueryData<{ contact: Contact; conversations: Conversation[] }>(
        ["/api/contacts", contactId],
        (old) => {
          if (!old || old.contact.id !== contactId) return old;
          return {
            ...old,
            conversations: old.conversations.map((c) =>
              c.id === conversationId ? { ...c, unreadCount: 0 } : c,
            ),
          };
        },
      );
      try {
        const res = await fetch(`/api/conversations/${conversationId}/read`, {
          method: "POST",
          credentials: "include",
        });
        if (cancelled) return;
        if (res.ok) {
          queryClient.setQueryData<InboxItem[]>(inboxRecentKey, (old) =>
            applyInboxConversationMarkRead(old, contactId, {
              conversationId,
              remainingUnread,
            }) as InboxItem[] | undefined,
          );
        }
      } catch {
        /* non-fatal */
      }
    })();

    return () => {
      cancelled = true;
    };
    // Intentionally keyed by viewed conversation id — not matchedConversations identity —
    // so cache updates after mark-read do not re-POST. Channel switch changes viewed id.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- matchedConversations read at effect start
  }, [viewedConversation?.id, selectedContactId, contactMatchesSelection, queryClient]);

  // --- Mutations ---

  const sendMessageMutation = useMutation({
    mutationFn: async (data: {
      contactId: string;
      content: string;
      mediaUrl?: string;
      mediaType?: string;
      mediaFilename?: string;
      contentType?: string;
      source?: string;
      coordination?: ReturnType<typeof collaboration.prepare>;
      idempotencyKey?: string;
      emailSubject?: string;
      attachmentScope?: symbol;
      attachmentChannel?: Channel;
      draftAiEpoch?: number;
    }) => {
      const channel = data.attachmentChannel ?? clampOutboundChannel(
        displayedOutboundChannelRef.current,
        contactReachableChannelsRef.current
      );
      if (channel === null) {
        throw new Error('No available messaging channel for this contact.');
      }
      const emailThreadId =
        channel === "email" && !forceNewEmailComposeRef.current
          ? primaryConversation?.channel === "email"
            ? primaryConversation.externalThreadId || undefined
            : undefined
          : undefined;
      const body: Record<string, unknown> = {
        ...data.coordination,
        content: data.content,
        contentType: data.contentType || (data.mediaType || 'text'),
        mediaUrl: data.mediaUrl,
        mediaType: data.mediaType ? `${data.mediaType}` : undefined,
        mediaFilename: data.mediaFilename,
        channel,
        source: data.source,
        draftAiEpoch: data.draftAiEpoch,
      };
      if (data.idempotencyKey) body.idempotencyKey = data.idempotencyKey;
      if (channel === "email") {
        const subject =
          (
            data.emailSubject ||
            emailSubject ||
            (!forceNewEmailComposeRef.current ? primaryConversation?.subject : "") ||
            ""
          ).trim() || (emailThreadId ? "Re:" : "");
        body.emailRich = {
          subject: subject || undefined,
          textBody: data.content,
          replyMode: emailThreadId ? "reply" : "new",
          providerThreadId: emailThreadId,
          mailboxId:
            !forceNewEmailComposeRef.current && primaryConversation?.channel === "email"
              ? primaryConversation.channelAccountId || undefined
              : undefined,
          prospectOutreach: forceNewEmailComposeRef.current === true,
        };
        if (forceNewEmailComposeRef.current) {
          console.info(
            JSON.stringify({
              tag: "[ProspectOutreachLifecycle]",
              event: "send_attempted",
              contactId: data.contactId,
              composeMode: "new",
              prospectOutreach: true,
            }),
          );
        }
        if (!emailThreadId && !subject) {
          throw new Error("Subject is required for a new email.");
        }
      }
      const res = await fetch(`/api/contacts/${data.contactId}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok || json?.success !== true) {
        const msg = (typeof json?.error === "string" && json.error.trim()) || "Failed to send message";
        const err = new Error(msg) as Error & { sendPayload?: unknown };
        err.sendPayload = json;
        throw err;
      }
      return json;
    },
    onMutate: async (data) => {
      if(!data.coordination)data.coordination=collaboration.prepare(JSON.stringify({content:data.content,mediaUrl:data.mediaUrl,mediaType:data.mediaType,mediaFilename:data.mediaFilename,contentType:data.contentType,emailSubject:data.emailSubject}));
      const now = new Date().toISOString();
      const conversationId = primaryConversation?.id;
      const messagesKey = ["/api/conversations", conversationId, "messages"];
      const inboxKey = inboxRecentKey;

      await queryClient.cancelQueries({ queryKey: messagesKey });
      await queryClient.cancelQueries({ queryKey: inboxKey });

      const previousMessages = queryClient.getQueryData<Message[]>(messagesKey);
      const previousInbox = queryClient.getQueryData<InboxItem[]>(inboxKey);

      if (conversationId) {
        const optimisticMessage: Message = {
          id: `optimistic-${Date.now()}`,
          direction: 'outbound',
          content: data.content,
          contentType: data.contentType || (data.mediaType || 'text'),
          mediaUrl: data.mediaUrl,
          mediaType: data.mediaType,
          mediaFilename: data.mediaFilename,
          status: 'sending',
          sentByUserId: user?.id,
          generatedBy: data.source === "ai_auto" ? "ai_brain" : "human",
          sender: user ? { id: user.id, name: user.name, avatarUrl: user.avatarUrl || null } : null,
          createdAt: now,
        };
        queryClient.setQueryData<Message[]>(messagesKey, (old) => [
          ...(old ?? []),
          optimisticMessage,
        ]);
      }

      const mediaLabel = ({ image: 'Photo', video: 'Video', audio: 'Audio', document: 'Document' } as Record<string, string>)[data.mediaType || ''] ?? 'Media';
      const previewText = data.content || (data.mediaUrl ? mediaLabel : '');
      queryClient.setQueryData<InboxItem[]>(inboxKey, (old) => {
        if (!old) return old;
        const targetConversationId = conversationId || null;
        const list = old.map((item) => {
          const match = targetConversationId
            ? item.conversation?.id === targetConversationId
            : item.contact.id === data.contactId &&
              !isEmailConversationChannel(item.channel);
          return match
            ? { ...item, lastMessage: previewText, lastMessageAt: now, unreadCount: 0 }
            : item;
        });
        const idx = list.findIndex((item) =>
          targetConversationId
            ? item.conversation?.id === targetConversationId
            : item.contact.id === data.contactId &&
              !isEmailConversationChannel(item.channel),
        );
        if (idx > 0) {
          const [moved] = list.splice(idx, 1);
          list.unshift(moved);
        }
        return list;
      });


      // Flag that a send just happened — forces scroll even if user somehow
      // wasn't pinned. Also ensures the ResizeObserver keeps scrolling while
      // media is still loading.
      justSentRef.current = true;
      shouldPinRef.current = true;

      // Two-tick scroll: setTimeout(0) lets React flush the optimistic render,
      // then requestAnimationFrame waits for the browser layout pass so that
      // scrollHeight already includes the new bubble's full (text) height.
      setTimeout(() => {
        requestAnimationFrame(() => {
          scrollToBottom();
        });
      }, 0);

      // Safety valve: clear the flag after 4 s so it never gets stuck.
      // Image onLoad will clear it earlier when the image finishes loading.
      setTimeout(() => { justSentRef.current = false; }, 4000);

      return { previousMessages, previousInbox, inboxKey, conversationId, content: data.content };
    },
    onSuccess: (_result,data)=>{
      if(data.source!=="ai_auto")collaboration.sent(data.coordination);
      if (data.source === "ai_auto" || data.coordination?.storageKey !== collaboration.storageKey ||
          (data.attachmentScope && data.attachmentScope !== attachmentScopeRef.current)) return;
      if (data.mediaUrl) setPendingFile(file => file?.mediaUrl === data.mediaUrl ? null : file);
      if (messageInputRef.current === data.content) {
        draftSource.current = "manual";
        setMessageInput("");
        if (composerScopeKey) clearComposerDraft(composerScopeKey, "manual");
      }
    },
    onError: (error: Error, data, context) => {
      const code=(error as any).sendPayload?.code;
      const sendConversationId = data.coordination?.conversationId ?? context?.conversationId;
      const mayRestoreDraft = data.draftAiEpoch === undefined &&
        (!sendConversationId || sendConversationId === currentDraftContext.current.conversationId) &&
        !(data.source === "ai_auto" && draftContext.whatsapp);
      if (code === "ai_superseded" && data.draftAiEpoch !== undefined && context?.conversationId) {
        if (currentDraftContext.current.conversationId === context.conversationId &&
            messageInputRef.current === data.content && isGeneratedComposerDraft(draftSource.current)) {
          handleComposerChange("", { source: "manual" });
          setPendingFile(file => file?.attachmentSource === "listing_recommendation" ? null : file);
        }
        const key = ["/api/conversations", context.conversationId, "messages"];
        queryClient.setQueryData<Message[]>(key, rows => rows?.filter(row => !row.id.startsWith("optimistic-")));
        void queryClient.invalidateQueries({ queryKey: key });
        return;
      }
      if(code){
        if(data.coordination?.storageKey===collaboration.storageKey||!data.coordination&&code==="reply_state_unavailable"||data.source==="ai_auto"&&data.coordination?.conversationId===activeConversationId)collaboration.setConflict(code,(error as any).sendPayload?.latestReply);
        if(context?.conversationId&&context.previousMessages!==undefined)queryClient.setQueryData(["/api/conversations",context.conversationId,"messages"],context.previousMessages);
        return;
      }
      const errMsg = error.message || "";
      const isReplyWindow = isMetaReplyWindowExpiredError(errMsg);
      const isMediaValidation = isMediaChannelValidationError(errMsg);
      const isAutomatedAutoSend = isAutomatedInboxSendSource(data.source);
      const isCurrentAttachment = data.attachmentScope !== undefined &&
        data.attachmentScope === attachmentScopeRef.current;

      if (isAutomatedAutoSend) {
        if (context?.conversationId) {
          const messagesKey = ["/api/conversations", context.conversationId, "messages"] as const;
          if (context.previousMessages !== undefined) {
            queryClient.setQueryData(messagesKey, context.previousMessages);
          }
          if (context.previousInbox !== undefined) {
            queryClient.setQueryData(context.inboxKey, context.previousInbox);
          }
        }
        if (mayRestoreDraft && data.contactId === selectedContactId) {
          handleComposerChange(data.content, { contactId: data.contactId, source: "auto_ai" });
        }
        console.info("[AI-AUTO-CLIENT]", {
          mode: "auto",
          reason: "automated_send_blocked",
          autoSendAllowed: false,
        });
        return;
      }

      if (isReplyWindow && context?.conversationId) {
        if (isCurrentAttachment) setFilePickerHint(inboxText("inboxUi.replyWindowUseTemplate"));
        const messagesKey = ["/api/conversations", context.conversationId, "messages"] as const;
        queryClient.setQueryData<Message[]>(messagesKey, (old) =>
          (old ?? []).filter((m) => !(m.id.startsWith("optimistic-") && m.status === "sending"))
        );
        if (context.previousInbox !== undefined) {
          queryClient.setQueryData(context.inboxKey, context.previousInbox);
        }
        if (mayRestoreDraft && data.contactId === selectedContactId && (!data.attachmentScope || isCurrentAttachment)) {
          handleComposerChange(data.content, { contactId: data.contactId, source: "manual" });
        }
        void queryClient.invalidateQueries({ queryKey: messagesKey });
        setTimeout(() => {
          justSentRef.current = true;
          shouldPinRef.current = true;
          scrollToBottom();
        }, 0);
        return;
      }

      if (isMediaValidation && context?.conversationId) {
        const messagesKey = ["/api/conversations", context.conversationId, "messages"] as const;
        const before = queryClient.getQueryData<Message[]>(messagesKey);
        let patchIdx = -1;
        if (before?.length) {
          for (let i = before.length - 1; i >= 0; i--) {
            if (before[i].id.startsWith("optimistic-") && before[i].status === "sending") {
              patchIdx = i;
              break;
            }
          }
        }
        if (patchIdx >= 0 && before) {
          const next = [...before];
          next[patchIdx] = {
            ...next[patchIdx],
            status: "failed",
            deliveryFailureKind: "media_validation",
            deliveryFailureInline: mediaChannelValidationBubbleText(errMsg),
          };
          queryClient.setQueryData(messagesKey, next);
        } else if (context.previousMessages !== undefined) {
          queryClient.setQueryData(messagesKey, context.previousMessages);
        }
        if (context.previousInbox !== undefined) {
          queryClient.setQueryData(context.inboxKey, context.previousInbox);
        }
        if (mayRestoreDraft && data.contactId === selectedContactId && (!data.attachmentScope || isCurrentAttachment)) {
          handleComposerChange(data.content, { contactId: data.contactId, source: "manual" });
        }
        if (isCurrentAttachment && data.mediaType === "image") {
          setFilePickerHint(inboxText("inboxUi.imageSendRejected"));
        }
        setTimeout(() => {
          justSentRef.current = true;
          shouldPinRef.current = true;
          scrollToBottom();
        }, 0);
        return;
      }

      if (context?.conversationId) {
        const messagesKey = ["/api/conversations", context.conversationId, "messages"] as const;
        const before = queryClient.getQueryData<Message[]>(messagesKey);
        let patchIdx = -1;
        if (before?.length) {
          for (let i = before.length - 1; i >= 0; i--) {
            if (before[i].id.startsWith("optimistic-") && before[i].status === "sending") {
              patchIdx = i;
              break;
            }
          }
        }
        if (patchIdx >= 0 && before) {
          const next = [...before];
          next[patchIdx] = {
            ...next[patchIdx],
            status: "failed",
            errorMessage: errMsg,
          };
          queryClient.setQueryData(messagesKey, next);
        } else if (context.previousMessages !== undefined) {
          queryClient.setQueryData(messagesKey, context.previousMessages);
        }
        if (context.previousInbox !== undefined) {
          queryClient.setQueryData(context.inboxKey, context.previousInbox);
        }
        if (mayRestoreDraft && data.contactId === selectedContactId && (!data.attachmentScope || isCurrentAttachment)) {
          handleComposerChange(data.content, { contactId: data.contactId, source: "manual" });
        }
        setTimeout(() => {
          justSentRef.current = true;
          shouldPinRef.current = true;
          scrollToBottom();
        }, 0);
      }
      toast({
        title: inboxText("inboxUi.messageNotSent"),
        description: data.mediaType === "image" ? inboxText("inboxUi.imageSendFailed") : formatOutboundSendErrorDescription(
          errMsg,
          (error as Error & { sendPayload?: { errorCode?: string } }).sendPayload?.errorCode,
        ),
        variant: "destructive",
      });
    },
    onSettled: (_data, error, vars, context) => {
      if (vars.source !== "ai_auto") manualSendLockRef.current = false;
      if (!error) {
        setForceNewEmailCompose(false);
        void queryClient.invalidateQueries({ queryKey: ["/api/growth-tools/prospect-intelligence"] });
      }
      queryClient.invalidateQueries({ queryKey: ["/api/inbox"] });
      queryClient.invalidateQueries({ queryKey: ["/api/activation-status"] });
      const errMsg = error instanceof Error ? error.message : "";
      const skipMessagesRefresh =
        isMetaReplyWindowExpiredError(errMsg) || isMediaChannelValidationError(errMsg);
      if (context?.conversationId && !skipMessagesRefresh) {
        queryClient.invalidateQueries({
          queryKey: ["/api/conversations", context.conversationId, "messages"],
        });
      }
      if (vars?.contactId && !skipMessagesRefresh) {
        queryClient.invalidateQueries({
          queryKey: [`/api/contacts/${vars.contactId}/timeline?limit=60`],
        });
      }
    },
  });


  const updateContactMutation = useMutation({
    mutationFn: async (data: Record<string, unknown> & { contactId: string }) => {
      const { contactId, ...body } = data;
      const res = await fetch(`/api/contacts/${contactId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error("Failed to update contact");
      return res.json() as Promise<Contact>;
    },
    onMutate: async (data) => {
      const { contactId, ...body } = data;
      if (body.pipelineLayoutMove) return;
      const contactKey = ["/api/contacts", contactId] as const;
      await queryClient.cancelQueries({ queryKey: contactKey });
      const cachedRecent = queryClient.getQueryData<InboxItem[]>(inboxRecentKey);
      if (shouldCancelInboxRecentQuery(cachedRecent)) {
        await queryClient.cancelQueries({ queryKey: inboxRecentKey, exact: true });
      }

      const previousContact = queryClient.getQueryData<{ contact: Contact; conversations: Conversation[] }>(contactKey);
      const previousInbox = queryClient.getQueryData<InboxItem[]>(inboxRecentKey);

      const patchContact = (contact: Contact): Contact => ({ ...contact, ...body });

      if (previousContact?.contact) {
        queryClient.setQueryData(contactKey, {
          ...previousContact,
          contact: patchContact(previousContact.contact),
        });
      }

      if (previousInbox) {
        queryClient.setQueryData<InboxItem[]>(
          inboxRecentKey,
          previousInbox.map((item) =>
            item.contact.id === contactId
              ? { ...item, contact: patchContact(item.contact) }
              : item,
          ),
        );
      }

      return { previousContact, previousInbox, contactId };
    },
    onError: (_err, data, context) => {
      if (data.pipelineLayoutMove) {
        void queryClient.invalidateQueries({ queryKey: withUserQueryScope(["/api/inbox/pipeline-layout"], user?.id) });
        void queryClient.invalidateQueries({ queryKey: ["/api/inbox"] });
        void queryClient.invalidateQueries({ queryKey: ["/api/contacts", data.contactId] });
        toast({ title: inboxText("followups.stageSaveFailed"), variant: "destructive" });
        return;
      }
      toast({ title: inboxText("inboxTeam.assignmentFailed"), variant: "destructive" });
      if (context?.previousContact) {
        queryClient.setQueryData(["/api/contacts", context.contactId], context.previousContact);
      }
      if (context?.previousInbox) {
        queryClient.setQueryData(inboxRecentKey, context.previousInbox);
      }
    },
    onSuccess: (updatedContact, variables) => {
      const contactId = variables.contactId;
      queryClient.setQueryData<{ contact: Contact; conversations: Conversation[] }>(
        ["/api/contacts", contactId],
        (old) => (old ? { ...old, contact: { ...old.contact, ...updatedContact } } : old),
      );
      queryClient.setQueryData<InboxItem[]>(inboxRecentKey, (old) =>
        old?.map((item) =>
          item.contact.id === contactId
            ? { ...item, contact: { ...item.contact, ...updatedContact } }
            : item,
        ),
      );
      queryClient.invalidateQueries({ queryKey: ["/api/contacts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/inbox"] });
      if (
        variables.followUpDate === null ||
        variables.followUp === null ||
        variables.followUp === ""
      ) {
        queryClient.invalidateQueries({ queryKey: ["/api/appointments"] });
        queryClient.invalidateQueries({ queryKey: [`/api/contacts/${contactId}/appointments`] });
      }
      setShowEditContact(false);
    },
  });

  const saveToContactsMutation = useMutation({
    mutationFn: async (data: { contactId: string; name: string; email: string }) => {
      const res = await fetch(`/api/contacts/${data.contactId}/save-to-contacts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ name: data.name, email: data.email }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Failed to save contact");
      return body as Contact;
    },
    onSuccess: (saved, variables) => {
      const contactId = variables.contactId;
      queryClient.setQueryData<{ contact: Contact; conversations: Conversation[] }>(
        ["/api/contacts", contactId],
        (old) => (old ? { ...old, contact: saved } : old),
      );
      queryClient.setQueryData<InboxItem[]>(inboxRecentKey, (old) =>
        old?.map((item) => item.contact.id === contactId ? {
          ...item,
          contact: { ...item.contact, ...saved },
          listOnly: item.listOnly ? { ...item.listOnly, crmListed: isCrmListedContact(saved) } : undefined,
        } : item),
      );
      queryClient.invalidateQueries({ queryKey: ["/api/contacts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/inbox"] });
      setShowSaveToContacts(false);
      toast({ title: inboxText("inboxUi.savedToContacts") });
    },
    onError: (err: Error) => {
      toast({ title: inboxText("inboxUi.couldNotSaveContact"), description: err.message, variant: "destructive" });
    },
  });

  const updateConversationMutation = useMutation({
    mutationFn: async (data: { conversationId: string; status: string }) => {
      const res = await fetch(`/api/conversations/${data.conversationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status: data.status }),
      });
      if (!res.ok) throw new Error("Failed to update conversation");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/contacts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/inbox"] });
    },
  });

  const switchChannelMutation = useMutation({
    mutationFn: async (data: { contactId: string; channel: Channel }) => {
      const res = await fetch(`/api/contacts/${data.contactId}/channel`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ channel: data.channel }),
      });
      if (!res.ok) throw new Error("Failed to switch channel");
      return res.json();
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/contacts", variables.contactId] });
      queryClient.invalidateQueries({ queryKey: ["/api/contacts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/inbox"] });
    },
  });

  const deleteContactMutation = useMutation({
    mutationFn: async (contactId: string) => {
      const res = await fetch(`/api/contacts/${contactId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to delete contact");
    },
    onSuccess: () => {
      invalidateQueriesAfterContactDeletion(queryClient);
      setShowDeleteConfirm(false);
      setLocation("/app/inbox");
    },
  });

  const deleteConversationMutation = useMutation({
    mutationFn: async (conversationId: string) => {
      const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
        method: "DELETE",
        credentials: "include",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message =
          body.code === "identified_contact"
            ? inboxText("inboxUi.savedContactConversation")
            : body.error === "insufficient_identity"
              ? inboxText("inboxUi.notEnoughIdentity")
              : typeof body.error === "string"
                ? body.error
                : inboxText("inboxUi.couldNotDelete");
        throw new Error(message);
      }
      return body as {
        ok: true;
        alreadyDeleted?: boolean;
        conversationId?: string;
        contactId?: string;
        contactDeleted?: boolean;
      };
    },
    onSuccess: (data, conversationId) => {
      const contactId = data.contactId || selectedContactId || "";
      const current = queryClient.getQueryData<InboxItem[]>(inboxRecentKey) || recentInbox;
      const remaining = remainingInboxItemsAfterConversationDelete(current, {
        conversationId,
        contactId,
        contactDeleted: !!data.contactDeleted,
      });
      queryClient.setQueryData<InboxItem[]>(inboxRecentKey, remaining);
      queryClient.removeQueries({ queryKey: [`/api/conversations/${conversationId}/messages`] });
      if (contactId) {
        queryClient.removeQueries({ queryKey: ["/api/contacts", contactId] });
      }
      invalidateQueriesAfterContactDeletion(queryClient);
      setShowDeleteConversationConfirm(false);
      setLocation(nextInboxHrefAfterConversationDelete(remaining));
    },
    onError: (err: Error) => {
      toast({
        title: inboxText("inboxUi.couldNotDeleteConversation"),
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const trashEmailMutation = useMutation({
    mutationFn: async (vars: { messageId: string; source: "list" | "bubble" }) => {
      const res = await apiRequest(
        "POST",
        `/api/messages/${encodeURIComponent(vars.messageId)}/trash-email`,
      );
      return (await res.json()) as {
        ok: boolean;
        messageId: string;
        conversationId: string;
        conversationDeleted: boolean;
        conversation?: {
          id: string;
          lastMessagePreview: string | null;
          lastMessageAt: string | null;
          lastMessageDirection: string | null;
          unreadCount: number;
          subject: string | null;
        };
      };
    },
    onMutate: async () => {
      const cachedRecent = queryClient.getQueryData<InboxItem[]>(inboxRecentKey);
      if (shouldCancelInboxRecentQuery(cachedRecent)) {
        await queryClient.cancelQueries({ queryKey: inboxRecentKey, exact: true });
      }
      const previousInbox = queryClient.getQueryData<InboxItem[]>(inboxRecentKey);
      return { previousInbox, inboxKey: inboxRecentKey };
    },
    onError: (_err, _vars, context) => {
      if (context?.previousInbox) {
        queryClient.setQueryData(context.inboxKey, context.previousInbox);
      }
      toast({
        title: inboxText("inboxUi.emailCouldNotBeMovedToTrashPlease"),
        variant: "destructive",
      });
    },
    onSuccess: (data) => {
      const cleanup = decideEmailTrashSelectionCleanup({
        conversationDeleted: !!data.conversationDeleted,
        deletedConversationId: data.conversationId,
        selectedConversationId,
        stickyConversationId: stickyConversationIdRef.current,
        selectedContactId,
      });
      if (data.conversationId) {
        queryClient.setQueryData<Message[] | undefined>(
          [`/api/conversations/${data.conversationId}/messages`],
          (old) => (old ? old.filter((m) => m.id !== data.messageId) : old),
        );
        queryClient.invalidateQueries({
          queryKey: [`/api/conversations/${data.conversationId}/messages`],
        });
      }
      if (data.conversationDeleted) {
        queryClient.setQueryData<InboxItem[]>(inboxRecentKey, (old) =>
          old ? old.filter((item) => item.conversation?.id !== data.conversationId) : old,
        );
        if (cleanup.shouldClearSticky) {
          stickyConversationIdRef.current = null;
          setStickyEpoch((n) => n + 1);
        }
        if (cleanup.shouldNavigateToInboxRoot) {
          setLocation("/app/inbox");
        }
      } else if (data.conversation) {
        queryClient.setQueryData<InboxItem[]>(inboxRecentKey, (old) => {
          if (!old) return old;
          return old.map((item) => {
            if (item.conversation?.id !== data.conversationId) return item;
            const subject = String(data.conversation?.subject || "").trim();
            const preview = (
              subject ||
              data.conversation?.lastMessagePreview ||
              item.lastMessage
            ).slice(0, 100);
            return {
              ...item,
              lastMessage: preview,
              lastMessageAt: data.conversation?.lastMessageAt ?? item.lastMessageAt,
              unreadCount: data.conversation?.unreadCount ?? item.unreadCount,
              lastEmailMessageId: null,
            };
          });
        });
      }
      void queryClient.invalidateQueries({ queryKey: ["/api/inbox"] });
      toast({ title: inboxText("inboxUi.emailMovedToTrash") });
    },
  });

  const pendingTrashMessageId =
    trashEmailMutation.isPending ? trashEmailMutation.variables?.messageId ?? null : null;

  const requestEmailTrash = useCallback(
    (messageId: string, source: "list" | "bubble") => {
      if (!messageId || trashEmailMutation.isPending) return;
      trashEmailMutation.mutate({ messageId, source });
    },
    [trashEmailMutation.isPending, trashEmailMutation.mutate],
  );

  // --- CRM helpers ---

  const updateContact = useCallback((fields: Record<string, unknown>) => {
    if (!selectedContactId) return;
    updateContactMutation.mutate({ contactId: selectedContactId, ...fields });
  }, [selectedContactId, updateContactMutation]);

  const handleSendMessage = () => {
    if (manualSendLockRef.current || sendMessageMutation.isPending ||
        attachmentUploadRef.current || propertyOutreach.isSending) return;
    if (propertyOutreach.composer) {
      if (displayedOutboundChannelRef.current !== "whatsapp" || !activeConversationId || pendingFile) {
        toast({ title: inboxText("inboxUi.propertyOutreachWhatsApp"), variant: "destructive" });
        return;
      }
      propertyOutreach.send(activeConversationId);
      return;
    }
    if (!messageInput.trim() && !pendingFile) return;
    if (!selectedContactId) return;
    if (
      isEmailChannel &&
      (forceNewEmailCompose || !primaryConversation?.externalThreadId) &&
      !emailSubject.trim()
    ) {
      toast({
        title: inboxText("inboxUi.subjectRequired"),
        description: inboxText("inboxUi.enterASubjectToStartANewEmail"),
        variant: "destructive",
      });
      return;
    }
    if (
      shouldBlockListingRecommendationMissingText({
        hasPendingAttachment: !!pendingFile,
        attachmentSource: pendingFile?.attachmentSource,
        messageText: messageInput,
      })
    ) {
      toast({
        title: inboxText("inboxUi.addListingDetailsText"),
        description:
          inboxText("inboxUi.whenSendingAPhotoWithAListingRecommendation"),
        variant: "destructive",
        duration: 5000,
      });
      return;
    }
    setFilePickerHint(null);
    const outboundChannel = clampOutboundChannel(
      displayedOutboundChannelRef.current,
      contactReachableChannelsRef.current
    );
    if (pendingFile) {
      if (metaComposerWindowNotice?.variant === "expired") {
        setFilePickerHint(metaComposerWindowNotice.text);
        return;
      }
      const docHint = outboundDocumentBlockHint(outboundChannel, pendingFile.mediaType);
      if (docHint) {
        setFilePickerHint(docHint);
        return;
      }
      const webchatHint = outboundWebchatMediaHint(outboundChannel, pendingFile.mediaType);
      if (webchatHint) {
        setFilePickerHint(webchatHint);
        return;
      }
    }
    if (contactReachableChannels.length === 0) {
      toast({
        title: inboxText("inboxUi.cannotSend"),
        description: inboxText("inboxUi.noAvailableMessagingChannelForThisContact"),
        variant: 'destructive',
      });
      return;
    }
    const draftAiEpoch = whatsappDraft && isGeneratedComposerDraft(draftSource.current)
      ? draftContext.aiEpoch : undefined;
    if (whatsappDraft && isGeneratedComposerDraft(draftSource.current) &&
        (draftAiEpoch === undefined || !activeConversationId ||
          queryClient.getQueryData<ReplySnapshot>(replySnapshotKey(activeConversationId))?.aiEpoch !== draftAiEpoch)) return;
    manualSendLockRef.current = true;
    sendMessageMutation.mutate({
      contactId: selectedContactId,
      content: messageInput,
      draftAiEpoch,
      emailSubject: isEmailChannel ? emailSubject : undefined,
      ...(pendingFile ? {
        attachmentScope: attachmentScopeRef.current,
        attachmentChannel: outboundChannel ?? undefined,
        mediaUrl: pendingFile.mediaUrl,
        mediaType: pendingFile.mediaType,
        mediaFilename: pendingFile.mediaFilename,
        contentType: pendingFile.mediaType,
      } : {}),
    });
  };

  const handleAutoSend = useCallback((message: string, meta?: { idempotencyKey?: string; sendAttemptId?:string; replyRevision?:string; aiEpoch?:number }) => {
    if (!message.trim() || !selectedContactId) return;
    if(!meta?.sendAttemptId||typeof meta.replyRevision!=="string"||typeof meta.aiEpoch!=="number")return;
    if (draftContext.whatsapp && (currentDraftContext.current !== draftContext ||
        !draftContext.conversationId ||
        queryClient.getQueryData<ReplySnapshot>(replySnapshotKey(draftContext.conversationId))?.aiEpoch !== meta.aiEpoch)) return;
    if (contactReachableChannels.length === 0) {
      toast({
        title: inboxText("inboxUi.cannotSend"),
        description: inboxText("inboxUi.noAvailableMessagingChannelForThisContact"),
        variant: 'destructive',
      });
      return;
    }
    if (import.meta.env.DEV) {
      console.info("[AI-AUTO-SEND]", "attempting send", {
        length: message.trim().length,
      });
    }
    sendMessageMutation.mutate(
      {
        contactId: selectedContactId,
        content: message,
        source: "ai_auto" as any,
        coordination:{sendAttemptId:meta.sendAttemptId,replyRevision:meta.replyRevision,aiEpoch:meta.aiEpoch,storageKey:"",conversationId:activeConversationId||undefined},
        idempotencyKey: meta?.idempotencyKey,
      },
      {
        onSuccess: () => {
          if (import.meta.env.DEV) console.info("[AI-AUTO-SEND]", "sent");
        },
        onError: (err: unknown) =>
          console.warn("[AI-AUTO-SEND]", "failed", err instanceof Error ? err.message : err),
      },
    );
  }, [selectedContactId, activeConversationId, sendMessageMutation, contactReachableChannels.length, toast, draftContext]);

  const ACCEPTED_TYPES: Record<string, string> = {
    "image/jpeg": "image", "image/jpg": "image", "image/png": "image", "image/webp": "image",
    "application/pdf": "document",
    "audio/mpeg": "audio", "audio/mp3": "audio", "audio/m4a": "audio",
    "audio/x-m4a": "audio", "audio/ogg": "audio",
    "video/mp4": "video",
  };

  const uploadComposerAttachment = async (file: File, fromClipboard = false) => {
    if (!selectedContactId || !attachmentScopeRef.current ||
        attachmentUploadRef.current || manualSendLockRef.current) return;
    if (fromClipboard && (pendingFile || propertyOutreach.composer)) {
      setFilePickerHint(inboxText("inboxUi.removeAttachmentBeforePasting"));
      return;
    }
    setFilePickerHint(null);

    const mediaType = ACCEPTED_TYPES[file.type];
    if (!mediaType) {
      setFilePickerHint(
        fromClipboard ? inboxText("inboxUi.unsupportedPastedImage") :
          "That file type is not supported here. Use JPEG, PNG, WebP, PDF, MP3, M4A, OGG, or MP4.",
      );
      return;
    }
    const cap = waUploadFileSizeCheck(file.type, file.size);
    if (!cap.ok) {
      setFilePickerHint(mediaType === "image"
        ? inboxText("inboxUi.imageTooLarge", { size: waMaxSizeLabelMb(cap.maxBytes) })
        : waUploadTooLargeMessage(cap.kind));
      return;
    }

    const outboundChannel = clampOutboundChannel(
      displayedOutboundChannelRef.current,
      contactReachableChannelsRef.current
    );
    if (fromClipboard && (!outboundChannel || outboundChannel === "email" || whatsappNotReady)) {
      setFilePickerHint(inboxText("inboxUi.imageChannelUnavailable"));
      return;
    }
    if (fromClipboard && metaComposerWindowNotice?.variant === "expired") {
      setFilePickerHint(metaComposerWindowNotice.text);
      return;
    }
    const docHint = outboundDocumentBlockHint(outboundChannel, mediaType);
    if (docHint) {
      setFilePickerHint(docHint);
      return;
    }
    const webchatHint = outboundWebchatMediaHint(outboundChannel, mediaType);
    if (webchatHint) {
      setFilePickerHint(webchatHint);
      return;
    }

    const upload = new AbortController();
    attachmentUploadRef.current = upload;
    setIsUploading(true);

    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/media/upload", {
        method: "POST",
        credentials: "include",
        body: formData,
        signal: upload.signal,
      });
      const json = await res.json();
      if (!res.ok || !json.mediaUrl) throw new Error(json.error || "Upload failed");
      if (upload.signal.aborted) return;
      setFilePickerHint(null);
      setPendingFile({
        localPreview: URL.createObjectURL(file),
        mediaUrl: json.mediaUrl,
        mediaType: json.mediaType,
        mediaFilename: json.mediaFilename,
        mimeType: json.mimeType,
        attachmentSource: "manual_upload",
      });
    } catch (err: unknown) {
      if (!upload.signal.aborted) {
        if (fromClipboard) setFilePickerHint(inboxText("inboxUi.pastedImageUploadFailed"));
        else toast({
          title: inboxText("inboxUi.uploadFailed"),
          description: err instanceof Error ? err.message : undefined,
          variant: "destructive",
        });
      }
    } finally {
      if (attachmentUploadRef.current === upload) {
        attachmentUploadRef.current = null;
        setIsUploading(false);
      }
    }
  };

  const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) void uploadComposerAttachment(file);
  };

  const handleComposerPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const { files, items } = event.clipboardData;
    const image = Array.from(files).find(file => file.type.startsWith("image/")) ??
      Array.from(items).find(item => item.kind === "file" && item.type.startsWith("image/"))?.getAsFile();
    if (!image) return;
    event.preventDefault();
    void uploadComposerAttachment(image, true);
  };

  const handleSaveToContacts = () => {
    const source = matchedContact || displayContact;
    if (!source) return;
    const inboxOnly = !isCrmListedContact(source);
    setSaveToContactsForm({
      name: inboxOnly
        ? inboxEmailParticipantTitle({
            isInboxOnly: true,
            contactEmail: source.email,
            inboundFromName: emailReplyDetails?.replyTarget?.name,
            mailboxOwnerNames: [user?.name],
          })
        : source.name || "",
      email: source.email || "",
    });
    setShowSaveToContacts(true);
  };

  const handleConfirmSaveToContacts = () => {
    if (!selectedContactId) return;
    saveToContactsMutation.mutate({
      contactId: selectedContactId,
      name: saveToContactsForm.name,
      email: saveToContactsForm.email,
    });
  };

  const handleEditContact = () => {
    if (matchedContact) {
      setEditContactForm({
        name: matchedContact.name || "",
        phone: matchedContact.phone || "",
        email: matchedContact.email || "",
      });
      setShowEditContact(true);
    } else if (displayContact) {
      setEditContactForm({
        name: displayContact.name || "",
        phone: displayContact.phone || "",
        email: displayContact.email || "",
      });
      setShowEditContact(true);
    }
  };

  const handleSaveEditContact = () => {
    if (!selectedContactId) return;
    updateContactMutation.mutate({ contactId: selectedContactId, ...editContactForm });
  };

  // --- Template from inbox ---

  const sendTemplateFromInboxMutation = useMutation({
    mutationFn: async (
      data: { templateId: string; contactId: string; variables: Record<string, string>; templateName?: string }
    ) => {
      const { templateName, ...sendPayload } = data;
      const payload = { ...sendPayload, ...collaboration.prepare(JSON.stringify(sendPayload)), sendSource: "inbox_picker" as const };
      console.log(
        `[WA_TEMPLATE_SEND_CLIENT] ${JSON.stringify({
          source: "inbox_picker",
          templateId: payload.templateId,
          templateName: templateName ?? null,
          variables: payload.variables,
          components: "(built server-side from template row + variables)",
        })}`
      );
      const res=await fetch("/api/inbox/templates/send",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      const result=await res.json();if(!res.ok||!result.success){if(result.code)collaboration.setConflict(result.code,result.latestReply);throw new Error(result.code||result.error||"Send failed");}return result;
    },
    onSuccess: async (data) => {
      collaboration.sent();
      setShowTemplatePicker(false);
      setSelectedInboxTemplate(null);
      setVarValues({});
      const convId =
        (data as { conversationId?: string })?.conversationId || primaryConversation?.id;
      if (convId) {
        await queryClient.invalidateQueries({ queryKey: ["/api/conversations", convId, "messages"] });
      }
      await queryClient.invalidateQueries({ queryKey: ["/api/inbox"] });
      justSentRef.current = true;
      shouldPinRef.current = true;
      setTimeout(() => scrollToBottom(), 0);
    },
    onError: (error: Error) => {
      toast({ title: inboxText("inboxUi.failedToSendTemplate"), description: error.message, variant: "destructive" });
    },
  });

  const handleOpenTemplatePicker = () => {
    setTemplateSearch("");
    setSelectedInboxTemplate(null);
    setVarValues({});
    setShowTemplatePicker(true);
  };

  const handleSelectTemplate = (template: MessageTemplate) => {
    setSelectedInboxTemplate(template);
    const initVars: Record<string, string> = {};
    (template.variables || []).forEach((v: string) => {
      initVars[v] = "";
    });
    setVarValues(initVars);
  };

  const handleSendTemplateFromInbox = () => {
    if (!selectedInboxTemplate || !selectedContactId) return;
    const { blocked } = getInboxTemplateSendBlockReason(
      {
        name: selectedInboxTemplate.name,
        bodyText: selectedInboxTemplate.bodyText,
        headerType: selectedInboxTemplate.headerType,
        headerContent: selectedInboxTemplate.headerContent,
        buttons: selectedInboxTemplate.buttons,
        templateType: selectedInboxTemplate.templateType,
        carouselCards: selectedInboxTemplate.carouselCards,
        category: selectedInboxTemplate.category,
      },
      { logWhenBlocked: true, guardLogContext: "inbox_quick_send" }
    );
    if (blocked) return;
    sendTemplateFromInboxMutation.mutate({
      templateId: selectedInboxTemplate.id,
      contactId: selectedContactId,
      variables: varValues,
      templateName: selectedInboxTemplate.name,
    });
  };

  const inboxQuickSendBlocked = useMemo(() => {
    if (!selectedInboxTemplate) return false;
    return getInboxTemplateSendBlockReason({
      name: selectedInboxTemplate.name,
      bodyText: selectedInboxTemplate.bodyText,
      headerType: selectedInboxTemplate.headerType,
      headerContent: selectedInboxTemplate.headerContent,
      buttons: selectedInboxTemplate.buttons,
      templateType: selectedInboxTemplate.templateType,
      carouselCards: selectedInboxTemplate.carouselCards,
      category: selectedInboxTemplate.category,
    }).blocked;
  }, [selectedInboxTemplate]);

  // --- Filtering ---

  const filteredInbox = useMemo(() => {
    const q = isServerSearching ? "" : searchQuery.toLowerCase();
    let result = inbox.filter((item) => {
      if (!q) return true;
      const formId =
        item.conversation?.id &&
        selectedFormIdentity &&
        primaryConversation?.id === item.conversation.id
          ? selectedFormIdentity
          : item.formIdentity;
      return (
        item.contact.name.toLowerCase().includes(q) ||
        item.contact.phone?.includes(searchQuery) ||
        item.contact.email?.toLowerCase().includes(q) ||
        item.lastMessage?.toLowerCase().includes(q) ||
        (item.conversation as Conversation | null)?.subject?.toLowerCase().includes(q) ||
        formId?.displayName?.toLowerCase().includes(q) ||
        formId?.displayEmail?.toLowerCase().includes(q) ||
        formId?.subjectLine?.toLowerCase().includes(q)
      );
    });
    // Assignment is workspace-owned, while Mine always compares the actual login.
    result = result.filter(item => belongsInInboxTab(filterTab, item, user?.id));
    if (selectedChannels.size < allChannels.length) {
      result = result.filter((item) => selectedChannels.has(item.channel as Channel));
    }
    return result;
  }, [
    inbox,
    searchQuery,
    isServerSearching,
    filterTab,
    user?.id,
    selectedChannels,
    selectedFormIdentity,
    primaryConversation?.id,
  ]);

  const emptyKind = inboxEmptyKind({ tab: filterTab, searching: !!searchQuery.trim(), channelFiltered: selectedChannels.size < allChannels.length, rawCount: inbox.length, hasAnyChannel: activationStatus?.hasAnyMessagingChannel });
  const showInboxEmptyNoChannels = filteredInbox.length === 0 && emptyKind === "noChannels";

  const prevRawInboxRowCountRef = useRef(0);
  useEffect(() => {
    const prev = prevRawInboxRowCountRef.current;
    if (import.meta.env.DEV && prev > 0 && inbox.length === 0) {
      const selectedChannelsList = Array.from(selectedChannels).sort();
      console.warn("INBOX_ROWS_CLEARED", {
        previousLength: prev,
        newLength: inbox.length,
        filteredLength: filteredInbox.length,
        pathname,
        windowPath: typeof window !== "undefined" ? window.location.pathname : "",
        selectedContactId,
        inboxDataRaw: inboxData,
        filterTab,
        searchQuery,
        selectedChannels: selectedChannelsList,
        channelFilterActive: selectedChannels.size < allChannels.length,
        queryStatus: inboxQueryStatus,
        fetchStatus: inboxFetchStatus,
        isPending: inboxPending,
        isFetching: inboxIsFetching,
        isRefetching: inboxIsRefetching,
        queryError: inboxQueryError ?? null,
        stack: new Error("INBOX_ROWS_CLEARED").stack,
      });
    }
    prevRawInboxRowCountRef.current = inbox.length;
  }, [
    inbox.length,
    filteredInbox.length,
    inboxData,
    pathname,
    selectedContactId,
    filterTab,
    searchQuery,
    selectedChannels,
    inboxQueryStatus,
    inboxFetchStatus,
    inboxPending,
    inboxIsFetching,
    inboxIsRefetching,
    inboxQueryError,
  ]);

  // --- Helpers ---

  const getChannelIcon = (channel: Channel | undefined, size = "w-3 h-3") => {
    if (!channel) {
      return (
        <span title={inboxText("inboxUi.noMessagingChannel")}>
          <AlertCircle className={cn(size, 'text-amber-500')} aria-hidden />
        </span>
      );
    }
    const config = CHANNEL_CONFIG[channel] || { icon: User, color: '#6B7280' };
    const Icon = config.icon;
    return <Icon className={size} style={{ color: config.color }} />;
  };

  const formatTime = (dateStr: string | null) => {
    if (!dateStr) return "";
    const date = new Date(dateStr);
    const now = new Date();
    if (!Number.isFinite(date.getTime())) return "";
    const diffDays = differenceInCalendarDays(now, date);
    if (diffDays <= 0) return formatRegionalDate(date, i18n.language, { hour: "numeric", minute: "2-digit" });
    if (diffDays === 1) return inboxText("inboxUi.yesterday");
    if (diffDays < 7) return formatRegionalDate(date, i18n.language, { weekday: "long" });
    return formatRegionalDate(date, i18n.language, { month: "short", day: "numeric" });
  };

  /** Matched detail contact or inbox-list fallback — never previous contact via keepPreviousData. */
  const contact = displayContact;
  const isInboxOnlyParticipant = Boolean(contact && !isCrmListedContact(contact));
  const conversationMenuActions = contact ? inboxConversationMenuActions(contact) : [];

  /** Display overlay for website-form visitor identity (shared with list/header/panel/compose). */
  const formDisplayContact = useMemo(() => {
    if (!contact) return null;
    const identity = selectedFormIdentity;
    if (identity?.isWebsiteForm) {
      return {
        ...contact,
        name: identity.displayName || contact.name,
        email: identity.displayEmail || contact.email,
        source: "website_form",
        customFields: {
          ...(contact.customFields || {}),
          leadSource: "Website Form",
          notificationSenderEmail: identity.notificationFromEmail,
        },
      };
    }
    if (!isCrmListedContact(contact)) {
      return {
        ...contact,
        name: inboxEmailParticipantTitle({
          isInboxOnly: true,
          contactEmail: contact.email,
          inboundFromName: emailReplyDetails?.replyTarget?.name,
          mailboxOwnerNames: [user?.name],
        }),
      };
    }
    return contact;
  }, [contact, selectedFormIdentity, emailReplyDetails?.replyTarget?.name, user?.name]);

  // Business knowledge (industry gate for Copilot intel; no backend logic change)
  const { data: aiBusinessKnowledge } = useQuery<{ industry?: string }>({
    queryKey: ["/api/ai/business-knowledge"],
    enabled: Boolean(selectedContactId) && sessionAligned,
    staleTime: 5 * 60 * 1000,
  });

  // Workspace Intelligence Snapshot — workspace-scoped; long staleTime; not per-conversation.
  const { data: workspaceIntelligence = null } = useQuery<WorkspaceIntelligenceSnapshot>({
    queryKey: withUserQueryScope(["/api/ai/workspace-intelligence"], user?.id),
    enabled: Boolean(selectedContactId) && sessionAligned && (showDetailsColumn || showDetailsSheet),
    queryFn: async () => {
      const res = await fetch("/api/ai/workspace-intelligence", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load workspace intelligence");
      return res.json();
    },
    staleTime: 15 * 60 * 1000,
  });

  // Build contact context for AI reply quality improvement (must be after contact + messages are declared).
  // messages is already selection-isolated (empty when no conversation / contact mismatch).
  const contactContext: ContactContext | undefined = useMemo(() => {
    if (!contact || contact.id !== selectedContactId) return undefined;
    const msgList = messages.filter(m => m.errorCode !== WHATSAPP_REVOKED).map(m => ({
      direction: m.direction,
      content: m.content || '',
      fromAddress: m.fromAddress,
    }));
    const intel =
      msgList.length > 0
        ? analyzeConversation(msgList, {
            industry: aiBusinessKnowledge?.industry,
            crmLeadScore: contact.leadScore ?? null,
            verifiedShowingQualification: hasVerifiedShowingQualification(contact.sourceDetails, primaryConversation?.id ?? null),
            fromEmail: [...msgList].reverse().find((m) => m.direction === "inbound")?.fromAddress || null,
            channel: primaryConversation?.channel || null,
          })
        : null;
    const lastInbound =
      [...msgList].reverse().find((m) => m.direction === "inbound")?.content || "";
    const joinedInbound = msgList
      .filter((m) => m.direction === "inbound")
      .map((m) => m.content)
      .join("\n");
    const injectBuyerCtx = shouldInjectBuyerRealEstateContext({
      inboundText: lastInbound,
      conversationText: joinedInbound,
      leadType: String(
        (contact.customFields as Record<string, unknown> | undefined)?.leadType || "",
      ),
      industry: aiBusinessKnowledge?.industry,
      buyerProfileHasCriteria: extractBuyerMatchCriteria(persistedBuyerProfile).hasAnyCriteria,
      contactEmail: (contact as { email?: string | null }).email ?? null,
      fromEmail: [...msgList].reverse().find((m) => m.direction === "inbound")?.fromAddress || null,
      channel: primaryConversation?.channel,
    });

    const aiPrefFields = injectBuyerCtx
      ? buildBuyerPreferenceAiContext(persistedBuyerProfile)
      : { buyerPreferences: undefined, budget: undefined, timeline: undefined, financing: undefined };

    const formMeta = emailReplyDetails?.formMeta;
    const identity = selectedFormIdentity;
    const display = formDisplayContact || contact;
    const websiteFormInquiry =
      formMeta?.sourceType === "website_form" || identity?.isWebsiteForm
        ? [
            (identity?.displayName || formMeta?.visitorName)
              ? `Visitor: ${identity?.displayName || formMeta?.visitorName}`
              : null,
            (identity?.displayEmail || formMeta?.visitorEmail)
              ? `Reply to: ${identity?.displayEmail || formMeta?.visitorEmail}`
              : null,
            formMeta?.formName ? `Form: ${formMeta.formName}` : null,
            formMeta?.sourcePageUrl ? `Source page: ${formMeta.sourcePageUrl}` : null,
            formMeta?.visitorMessage ? `Message: ${formMeta.visitorMessage}` : null,
            "Lead source: Website Form",
          ]
            .filter(Boolean)
            .join("\n")
        : undefined;

    return {
      name:          display.name,
      tag:           contact.tag || undefined,
      pipelineStage: contact.pipelineStage || undefined,
      notes:         contact.notes || undefined,
      budget:        aiPrefFields.budget ?? undefined,
      timeline:      aiPrefFields.timeline ?? undefined,
      financing:     aiPrefFields.financing ?? undefined,
      intent:        intel?.intent,
      leadScore:     intel?.leadScore?.label,
      buyerPreferences: injectBuyerCtx ? aiPrefFields.buyerPreferences : undefined,
      websiteFormInquiry,
      leadSource: identity?.leadSource || (formMeta?.sourceType === "website_form" ? "Website Form" : undefined),
    };
  }, [
    contact,
    formDisplayContact,
    selectedFormIdentity,
    emailReplyDetails?.formMeta,
    selectedContactId,
    messages,
    aiBusinessKnowledge?.industry,
    persistedBuyerProfile,
    primaryConversation?.channel,
    primaryConversation?.id,
  ]);

  const hasConversation = !!activeConversationId && contactMatchesSelection;
  const convStatus = primaryConversation?.status || 'open';
  const conversationStatusRow = getConversationStatusRow(convStatus);

  const showListSkeleton = shouldShowInboxListSkeleton({
    isServerSearching,
    inboxPending,
    inboxData,
    searchPending: searchInboxPending,
    searchData: searchInboxData,
    pinnedRowCount: isServerSearching ? 0 : sessionPins.length,
  });
  const showListError = shouldShowInboxListError({
    isServerSearching,
    inboxError: inboxQueryError,
    inboxData,
    pinnedRowCount: sessionPins.length,
  });

  useLayoutEffect(() => {
    if (!selectedContactId) return;
    recordConversationStage("conversation-route");
    recordConversationStage("conversation-selection");
  }, [selectedContactId, selectedConversationId]);
  useEffect(() => {
    if (!selectedContactId) return;
    if (!contact || messagesLoading) recordConversationStage("conversation-loading");
  }, [selectedContactId, selectedConversationId, contact, messagesLoading]);

  const diagnosticsActionable = !selectedContactId ? !inboxPending && !showListError : Boolean(contact) && !messagesLoading;
  useEffect(() => {
    if (diagnosticsActionable) recordMobileActionable(selectedContactId ? undefined : inboxDataUpdatedAt);
  }, [diagnosticsActionable, selectedContactId]);

  return (
    <div className="flex flex-1 min-h-0 w-full max-w-full overflow-clip bg-white [container-type:inline-size]" data-testid="unified-inbox">

      {/* ── LEFT COLUMN: Conversation List ── */}
      {!(isMobile && selectedContactId) && <div className="w-full md:w-[clamp(15rem,calc(20cqw+8rem),20rem)] min-h-0 border-e flex flex-col shrink-0 bg-white dark:bg-gray-900">
        {/* Header */}
        <div className="px-3 py-3 md:py-2 border-b border-gray-200">
          <div className="flex items-center gap-2 mb-2">
            <h2 className="text-base font-semibold flex-1">{inboxText("inboxUi.inbox")}</h2>
            {/* Channel Filter */}
            <Popover>
              <PopoverTrigger asChild>
                <button
                  className="h-7 px-2.5 text-xs font-medium text-gray-600 bg-white border border-gray-200 rounded-md hover:bg-gray-50 transition-colors flex items-center gap-1"
                  aria-label={inboxText("inboxUi.filterByChannel")}
                  data-testid="button-channel-filter"
                >
                  {selectedChannels.size === allChannels.length ? (
                    <><Globe className="w-3 h-3" />{" " + inboxText("inboxUi.all")}</>
                  ) : (
                    <><Globe className="w-3 h-3" />{inboxText("inboxUi.channelCount", { count: selectedChannels.size })}</>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-52 p-2" align="end">
                <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide px-2 mb-1">{inboxText("inboxUi.filterByChannel")}</p>
                {allChannels.map(ch => {
                  const cfg = CHANNEL_CONFIG[ch];
                  const Icon = cfg.icon;
                  return (
                    <label key={ch} className="flex items-center gap-2.5 px-2 py-1.5 rounded hover:bg-gray-50 cursor-pointer transition-colors">
                      <input
                        type="checkbox"
                        checked={selectedChannels.has(ch)}
                        onChange={(e) => {
                          const next = new Set(selectedChannels);
                          if (e.target.checked) next.add(ch); else next.delete(ch);
                          setSelectedChannels(next);
                        }}
                        className="w-3.5 h-3.5 rounded border-gray-300 accent-gray-900"
                        data-testid={`checkbox-channel-${ch}`}
                      />
                      <Icon className="w-3.5 h-3.5 flex-shrink-0" style={{ color: cfg.color }} />
                      <span className="text-sm text-gray-700">{channelLabel(ch)}</span>
                    </label>
                  );
                })}
                <div className="border-t mt-1 pt-1 flex gap-1 px-2">
                  <button onClick={() => setSelectedChannels(new Set(allChannels))} className="flex-1 text-[11px] text-gray-500 hover:text-gray-700 py-1">{inboxText("inboxUi.all")}</button>
                  <button onClick={() => setSelectedChannels(new Set())} className="flex-1 text-[11px] text-gray-500 hover:text-gray-700 py-1">{inboxText("inboxUi.none")}</button>
                </div>
              </PopoverContent>
            </Popover>
          </div>
          {/* Search */}
          <div className="relative mb-2">
            <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
            <Input placeholder={inboxText("inboxUi.searchContacts")} className="ps-8 h-8 text-sm" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} data-testid="input-search-inbox" />
          </div>
          {/* Filter tabs */}
          <div className="flex gap-1" data-testid="filter-tabs">
            {(['all', 'unread', 'mine'] as FilterTab[]).map(tab => (
              <button
                key={tab}
                onClick={() => setFilterTab(tab)}
                className={cn(
                  "flex-1 text-xs py-1 rounded-md font-medium transition-colors",
                  filterTab === tab
                    ? "bg-gray-100 text-gray-900"
                    : "text-gray-500 hover:bg-gray-50"
                )}
                data-testid={`filter-tab-${tab}`}
              >
                {inboxText(`inboxTeam.${tab}`)}
              </button>
            ))}
          </div>

          {/* Channel health bar — compact abbreviations; full names in tooltip + aria */}
          {(() => {
            const rows = buildInboxChannelHealthRows(channelHealth);

            const channelFullName = (key: string) =>
              inboxText(`chats.channelHealth.${key}.full`, {
                defaultValue:
                  INBOX_CHANNEL_HEALTH_LABELS[key as InboxChannelHealthKey] ?? key,
              });
            const channelShortName = (key: string) =>
              inboxText(`chats.channelHealth.${key}.short`, {
                defaultValue:
                  INBOX_CHANNEL_HEALTH_SHORT_LABELS[key as InboxChannelHealthKey] ?? key,
              });

            const getTooltip = (ch: (typeof rows)[0]) => {
              const channel = channelFullName(ch.channel);
              if (!ch.isConnected) return inboxText("inboxUi.channelSetup", { channel });
              const warning = ch.warnings?.[0] ?? inboxText("inboxUi.metaVerificationTemporarilyUnavailable");
              if (ch.healthy === true) {
                if (ch.channel === "whatsapp") return inboxText("inboxUi.channelVerified", { channel });
                if (ch.channel === "telegram") return inboxText("inboxUi.channelTelegramReady", { channel });
                if (ch.channel === "tiktok") return inboxText("inboxUi.channelTikTokReady", { channel });
                if (ch.channel === "email") {
                  return ch.pageName ? inboxText("inboxUi.channelConnectedPage", { channel, page: ch.pageName }) :
                    inboxText("inboxUi.channelMailboxReady", { channel });
                }
                if (ch.healthState === "degraded" || ch.warnings?.length)
                  return inboxText("inboxUi.channelWarning", { channel, warning });
                return inboxText("inboxUi.channelReady", { channel });
              }
              if (ch.healthy === false)
                return inboxText("inboxUi.channelTrouble", { channel, issue: ch.issues[0] ?? inboxText("inboxUi.checkSettings") });
              if (ch.healthState === "degraded" || ch.warnings?.length) return `${channel}: ${warning}`;
              return inboxText("inboxUi.channelStatusUnknown", { channel });
            };

            const statusPhrase = (ch: (typeof rows)[0]) => {
              if (!ch.isConnected) return inboxText("chats.channelHealth.status.notConfigured", { defaultValue: "not configured" });
              if (ch.healthy === true) {
                const isDegraded =
                  ch.healthState === "degraded" || (!!ch.warnings && ch.warnings.length > 0);
                return isDegraded
                  ? inboxText("chats.channelHealth.status.degraded", { defaultValue: "connected with warnings" })
                  : inboxText("chats.channelHealth.status.connected", { defaultValue: "connected" });
              }
              if (ch.healthy === false) return inboxText("chats.channelHealth.status.issue", { defaultValue: "needs attention" });
              return inboxText("chats.channelHealth.status.unknown", { defaultValue: "status unknown" });
            };

            return (
              <div
                className="flex flex-nowrap items-center gap-x-1.5 mt-2 pt-2 border-t overflow-x-auto overscroll-x-contain [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                data-testid="channel-health-bar"
                role="list"
                aria-label={inboxText("chats.channelHealth.barLabel", { defaultValue: "Channel connection status" })}
              >
                {rows.map(ch => {
                  const isDegraded =
                    ch.isConnected &&
                    ch.healthy !== false &&
                    (ch.healthState === "degraded" || (!!ch.warnings && ch.warnings.length > 0));
                  const dotColor = !ch.isConnected
                    ? "bg-gray-300"
                    : ch.healthy === true ? (isDegraded ? "bg-amber-400" : "bg-emerald-500")
                    : ch.healthy === false ? "bg-red-500"
                    : isDegraded ? "bg-amber-400"
                    : "bg-gray-400";
                  const textColor = !ch.isConnected ? "text-gray-400" : "text-gray-500";
                  const fullName = channelFullName(ch.channel);
                  const shortName = channelShortName(ch.channel);
                  const tooltip = getTooltip(ch);
                  return (
                    <div
                      key={ch.channel}
                      role="listitem"
                      title={tooltip}
                      aria-label={`${fullName}: ${statusPhrase(ch)}`}
                      className={cn(
                        "flex items-center gap-0.5 text-[9px] leading-none whitespace-nowrap flex-shrink-0",
                        textColor,
                      )}
                      data-testid={`channel-health-${ch.channel}`}
                    >
                      <span
                        className={cn("w-1.5 h-1.5 rounded-full flex-shrink-0", dotColor)}
                        aria-hidden="true"
                      />
                      <span aria-hidden="true">{shortName}</span>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>

        {/* ── Channel health alert banner ── */}
        {showDegradedAlert && (
          <div className="mx-3 mb-2 rounded-lg border border-amber-200 bg-amber-50/90 p-2.5" data-testid="channel-health-degraded-alert">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-amber-900 leading-tight">{inboxText("inboxUi.metaVerificationTemporarilyUnavailable")}</p>
                {degradedChannels.map((ch) => (
                  <p key={ch.channel} className="text-[11px] text-amber-900/85 mt-0.5 leading-tight">
                    {(ch.channel.charAt(0).toUpperCase() + ch.channel.slice(1))}:{" "}
                    {ch.warnings?.[0] ?? inboxText("inboxUi.liveChecksTimedOut")}
                  </p>
                ))}
                <p className="text-[10px] text-amber-800/80 mt-1 leading-tight">{inboxText("inboxUi.messagingAndTemplateSendsAreNotBlockedBy")}</p>
                <a
                  href="/app/settings"
                  className="text-[11px] text-amber-900 font-medium underline underline-offset-2 mt-1 inline-block"
                  data-testid="channel-health-degraded-settings-link"
                >
                  {inboxText("inboxUi.openSettings")}
                </a>
              </div>
              <button
                onClick={() => setDismissedDegradedAlert(degradedKey)}
                className="text-amber-500 hover:text-amber-700 flex-shrink-0"
                title={inboxText("inboxUi.dismiss")}
                data-testid="channel-health-degraded-dismiss"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {showHealthAlert && (
          <div className="mx-3 mb-2 rounded-lg border border-red-200 bg-red-50 p-2.5" data-testid="channel-health-alert">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-500 flex-shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-red-700 leading-tight">
                  {unhealthyChannels.length === 1
                    ? inboxText("inboxUi.channelIssueName", { channel: unhealthyChannels[0].channel })
                    : inboxText("inboxUi.channelIssue", { count: unhealthyChannels.length })}
                </p>
                {unhealthyChannels.map(ch => (
                  <p key={ch.channel} className="text-[11px] text-red-600 mt-0.5 leading-tight">
                    {ch.channel.charAt(0).toUpperCase() + ch.channel.slice(1)}: {ch.issues[0] ?? inboxText("inboxUi.unknownIssue")}
                  </p>
                ))}
                <a
                  href="/app/settings"
                  className="text-[11px] text-red-700 font-medium underline underline-offset-2 mt-1 inline-block"
                  data-testid="channel-health-alert-settings-link"
                >
                  {inboxText("inboxUi.fixInSettings")}
                </a>
              </div>
              <button
                onClick={() => setDismissedHealthAlert(alertKey)}
                className="text-red-400 hover:text-red-600 flex-shrink-0"
                title={inboxText("inboxUi.dismiss")}
                data-testid="channel-health-alert-dismiss"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* List */}
        <div
          ref={restoreConversationListScroll}
          onScroll={(event) => { conversationListScrollTop.current = event.currentTarget.scrollTop; }}
          className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain"
          data-testid="inbox-conversation-list"
        >
          {showListError ? (
            <div className="p-6 text-center" data-testid="inbox-list-error">
              <AlertCircle className="w-10 h-10 mx-auto mb-3 text-red-400" aria-hidden />
              <p className="text-sm font-medium text-gray-900 mb-1">{inboxText("inboxUi.couldnTLoadConversations")}</p>
              <p className="text-xs text-muted-foreground mb-4">{inboxText("inboxUi.checkYourConnectionAndTryAgain")}</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="inbox-list-retry"
                onClick={() => {
                  void refetchInbox();
                }}
              >{inboxText("inboxUi.retry")}</Button>
            </div>
          ) : showListSkeleton ? (
            <div className="p-3 space-y-3" data-testid="inbox-list-skeleton">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="flex items-center gap-2.5">
                  <Skeleton className="h-10 w-10 rounded-full shrink-0" />
                  <div className="flex-1 space-y-2 min-w-0">
                    <Skeleton className="h-3 w-2/3 max-w-[10rem]" />
                    <Skeleton className="h-3 w-full" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredInbox.length === 0 && hasNextInboxPage && discoveringFilteredInbox ? null : filteredInbox.length === 0 ? (
            showInboxEmptyNoChannels ? (
              <div className="p-6 text-center" data-testid="inbox-empty-no-channels">
                <Smartphone className="w-10 h-10 mx-auto mb-3 text-gray-300" aria-hidden />
                <p className="text-sm font-medium text-gray-900 mb-1">{inboxText("unifiedInbox.emptyNoChannelsTitle")}</p>
                <p className="text-xs text-muted-foreground mb-4">
                  {subscription?.subscription?.isShopify
                    ? inboxText("unifiedInbox.emptyNoChannelsHintShopify")
                    : inboxText("unifiedInbox.emptyNoChannelsHint")}
                </p>
                <Link href={settingsChannelsHref({ provider: "whatsapp" })}>
                  <a>
                    <Button
                      type="button"
                      size="sm"
                      className="gap-2 bg-brand-green hover:bg-brand-dark text-white"
                      data-testid="inbox-cta-connect-whatsapp"
                    >
                      <MessageCircle className="w-4 h-4 shrink-0" />
                      {inboxText("unifiedInbox.connectWhatsAppCta")}
                    </Button>
                  </a>
                </Link>
              </div>
            ) : (
              <div className="p-6 text-center text-muted-foreground">
                <User className="w-10 h-10 mx-auto mb-2 opacity-40" />
                <p className="text-sm">
                  {inboxText(`inboxTeam.empty_${emptyKind}`)}
                </p>
              </div>
            )
          ) : (
            filteredInbox.map(item => {
              const fuStatus = getFollowUpStatus(item.contact.followUpDate);
              const rowUnread =
                item.conversation?.unreadCount != null
                  ? item.conversation.unreadCount
                  : item.unreadCount;
              const rowIsInquiry = item.listOnly?.inquiry ?? isAgentInquiryThread(item.conversation);
              const needsReply =
                !rowIsInquiry && item.conversation?.lastMessageDirection === "inbound" && rowUnread > 0;
              const isOverdue = fuStatus === 'overdue';
              const bookedAppt = nextAppointmentByContact.get(item.contact.id);
              const crmTag = isCrmDisplayTag(item.contact.tag) ? item.contact.tag : null;
              const showFollowUpBadge = fuStatus && !bookedAppt;
              const rowId = inboxRowKey(item);
              const isEmailRow = isEmailConversationChannel(item.channel);
              const isSelected =
                selectedContactId === item.contact.id &&
                (isEmailRow
                  ? selectedConversationId === item.conversation?.id
                  : !selectedConversationId ||
                    selectedConversationId === item.conversation?.id);
              const rowFormIdentity =
                isSelected && selectedFormIdentity
                  ? selectedFormIdentity
                  : item.formIdentity || null;
              const rowDisplayName = !(item.listOnly?.crmListed ?? isCrmListedContact(item.contact))
                ? inboxEmailParticipantTitle({
                    isInboxOnly: true,
                    contactEmail: item.contact.email,
                    mailboxOwnerNames: [user?.name],
                  })
                : inboxRowDisplayName(
                    rowFormIdentity,
                    item.contact.name,
                  );
              const rowPreview =
                (isEmailRow &&
                  (rowFormIdentity?.subjectLine ||
                    (item.conversation as Conversation | null)?.subject)) ||
                (item.channel === "whatsapp" && item.lastMessage === WHATSAPP_DELETED_PREVIEW
                  ? inboxText("inboxUi.deletedOutboundMessage")
                  : item.lastMessage) ||
                inboxText("inboxUi.noMessagesYet");
              const rowIsForm = Boolean(rowFormIdentity?.isWebsiteForm);
              return (
              <div
                key={rowId}
                className={cn(
                  inboxConversationRowChromeClassName({
                    selected: isSelected,
                    overdue: isOverdue && !bookedAppt,
                  }),
                  // Plain `group` (not named) so group-hover: styles always compile in production CSS.
                  isEmailRow && "group",
                )}
                data-testid={`inbox-item-${rowId}`}
                data-inbox-email-row={isEmailRow ? "true" : undefined}
              >
                <Link
                  href={buildInboxHref(item.contact.id, isEmailRow ? item.conversation?.id ?? null : null)}
                  className="absolute inset-0 z-10 px-3 py-1.5 touch-pan-y active:bg-gray-100/70 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2"
                  aria-current={isSelected ? "page" : undefined}
                  onPointerDown={captureConversationTaps ? startConversationPointer : undefined}
                  onPointerUp={captureConversationTaps ? finishConversationPointer : undefined}
                  onPointerCancel={captureConversationTaps ? cancelConversationPointer : undefined}
                  onClick={(event) => {
                    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    recordConversationHandler();
                    stickyContactIdRef.current = item.contact.id;
                    stickyConversationIdRef.current = item.conversation?.id?.trim() || null;
                    setStickyEpoch(epoch => epoch + 1);
                  }}
                >
                <div className={INBOX_ROW_INNER}>
                  <ChatAvatar
                    src={item.contact.avatar}
                    name={rowDisplayName}
                    size="sm"
                    className="shrink-0"
                  />
                  <div className={INBOX_ROW_BODY}>
                    <div className={INBOX_ROW_LINE1}>
                      <span
                        className={cn(
                          INBOX_ROW_NAME,
                          needsReply && INBOX_ROW_NAME_UNREAD,
                        )}
                        data-testid={rowIsForm ? `inbox-form-row-name-${item.contact.id}` : undefined}
                      >
                        {/^[^\s@]+@[^\s@]+$/.test(rowDisplayName) ? (
                          <bdi dir="ltr" className="inline-block max-w-full truncate text-left align-top">{rowDisplayName}</bdi>
                        ) : <bdi>{rowDisplayName}</bdi>}
                      </span>
                      {rowUnread > 0 ? (
                        <span className={INBOX_ROW_UNREAD_BADGE}>{rowUnread}</span>
                      ) : null}
                      {item.contact.assignedTo && <span className="ms-auto shrink-0" data-testid={`inbox-row-assignee-${rowId}`}><AssigneeAvatar assignedTo={item.contact.assignedTo} members={teamMembers} /></span>}
                    </div>
                    <div className={INBOX_ROW_LINE2}>
                      <span className={INBOX_ROW_CHANNEL_ICON_WRAP} aria-hidden>
                        {getChannelIcon(item.channel, "w-3 h-3")}
                      </span>
                      {rowIsInquiry && <span className="max-w-[60%] truncate text-xs text-sky-700">
                        {item.listOnly?.inquiryLabel ?? agentInquiryLabel(item.contact) ?? inboxText("inboxUi.agentInquiry")}
                      </span>}
                      {rowIsForm ? (
                        <span
                          className="me-1 shrink-0 rounded bg-sky-100 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-sky-900"
                          data-testid={`badge-form-row-${item.contact.id}`}
                        >{inboxText("inboxUi.form")}</span>
                      ) : null}
                      <p
                        className={cn(
                          INBOX_ROW_PREVIEW,
                          needsReply && INBOX_ROW_PREVIEW_UNREAD,
                        )}
                      >
                        <bdi>{rowPreview}</bdi>
                      </p>
                    </div>
                    {(showFollowUpBadge && ["overdue", "today", "upcoming"].includes(fuStatus)) || crmTag || bookedAppt ? <div className={INBOX_ROW_LINE3}>
                      {showFollowUpBadge && fuStatus === 'overdue' ? (
                        <span
                          className={cn(INBOX_ROW_CHIP, "border-red-200 bg-red-50 font-semibold text-red-600")}
                          data-testid={`badge-overdue-${item.contact.id}`}
                        >{inboxText("inboxUi.overdue")}</span>
                      ) : showFollowUpBadge && fuStatus === 'today' ? (
                        <span
                          className={cn(INBOX_ROW_CHIP, "border-amber-200 bg-amber-50 text-amber-600")}
                          data-testid={`badge-today-${item.contact.id}`}
                        >{inboxText("inboxUi.today")}</span>
                      ) : showFollowUpBadge && fuStatus === 'upcoming' ? (
                        <span
                          className={cn(INBOX_ROW_CHIP, "border-slate-200 bg-slate-50 text-slate-500")}
                          data-testid={`badge-upcoming-${item.contact.id}`}
                        >
                          {item.contact.followUp}
                        </span>
                      ) : null}
                      {crmTag ? (
                        <span
                          className={cn(
                            INBOX_ROW_CHIP,
                            TAG_COLORS[crmTag] || "border-blue-200 bg-blue-100 text-blue-700",
                          )}
                          data-testid={`badge-tag-${item.contact.id}`}
                        >
                          {crmTagLabel(inboxText, crmTag)}
                        </span>
                      ) : null}
                      {bookedAppt ? (
                        <span
                          className={cn(INBOX_ROW_CHIP, "border-emerald-200 bg-emerald-50 text-emerald-700")}
                          title={`${inboxText("inboxUi.bookedDot")} ${formatRegionalDate(new Date(bookedAppt.appointmentDate), i18n.language, { dateStyle: "medium", timeStyle: "short" })}`}
                          data-testid={`badge-booked-${item.contact.id}`}
                        >
                          <CalendarCheck className="h-2.5 w-2.5 shrink-0" aria-hidden />{inboxText("inboxUi.booked")}</span>
                      ) : null}
                    </div> : null}
                  </div>
                </div>
                <span
                  className={INBOX_ROW_TIME}
                  data-testid={`inbox-row-time-${rowId}`}
                >
                  {formatTime(item.lastMessageAt)}
                </span>
                </Link>
                {isEmailRow && item.lastEmailMessageId ? (
                  <button
                    type="button"
                    title={inboxText("inboxUi.moveLatestEmailToTrash")}
                    aria-label={inboxText("inboxUi.moveLatestEmailToTrash")}
                    data-testid={`button-trash-email-row-${rowId}`}
                    data-inbox-email-trash="true"
                    disabled={pendingTrashMessageId === item.lastEmailMessageId}
                    className={cn(
                      INBOX_ROW_EMAIL_TRASH_BUTTON,
                      pendingTrashMessageId === item.lastEmailMessageId &&
                        "opacity-100 pointer-events-auto",
                    )}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      requestEmailTrash(item.lastEmailMessageId!, "list");
                    }}
                  >
                    {pendingTrashMessageId === item.lastEmailMessageId ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                ) : isEmailRow ? (
                  <span
                    className={INBOX_ROW_EMAIL_ACTIONS}
                    data-testid={`inbox-row-email-actions-${rowId}`}
                    aria-hidden
                  />
                ) : null}
              </div>
              );
            })
          )}
          {discoveringFilteredInbox && hasNextInboxPage && !inboxPageError && filteredInbox.length === 0 && (
            <span role="status" className="sr-only">{inboxText("common.loading")}</span>
          )}
          {hasNextInboxPage && (!discoveringFilteredInbox || inboxPageError) && (
            <div className="p-3 text-center">
              <Button variant="outline" size="sm" disabled={loadingInboxPage || inboxIsFetching}
                data-testid="inbox-load-more" onClick={() => void loadNextInboxPage()}>
                {loadingInboxPage ? inboxText("common.loading") : inboxPageError ? inboxText("inboxUi.retry") : inboxText("common.loadMore")}
              </Button>
            </div>
          )}
        </div>
      </div>}

      {/* ── CENTER COLUMN: Conversation View ── */}
      <div className={cn(
        "flex-1 flex flex-col min-h-0 min-w-0 overflow-clip border-e",
        selectedContactId ? "flex" : "hidden md:flex"
      )}>
        {selectedContactId && contact ? (
          <>
            {/* Conversation Header */}
            <div className="px-3 py-3 md:py-2 border-b border-gray-200 flex flex-wrap items-center gap-2 flex-shrink-0 bg-white">
              <button onClick={() => setLocation('/app/inbox')} className="md:hidden size-11 shrink-0 inline-flex items-center justify-center text-gray-500" aria-label={inboxText("inboxUi.inbox")} data-testid="button-back-inbox">
                <ChevronDown className="w-5 h-5 rotate-90 rtl:-rotate-90" />
              </button>
              <ChatAvatar
                src={contact.avatar}
                name={formDisplayContact?.name || contact.name}
                size="md"
              />
              <div className="flex-1 min-w-[8rem]">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h3 className="font-semibold text-sm truncate" data-testid="inbox-selected-contact-name">
                    {formDisplayContact?.name || contact.name}
                  </h3>
                  {getChannelIcon(inquiryThread ? "webchat" : activeChannel)}
                  {inquiryThread && <Badge variant="secondary" data-testid="badge-rge-inquiry-source">
                    {agentInquiryLabel(contact) ?? inboxText("inboxUi.agentInquiry")}
                  </Badge>}
                  {isWebsiteFormThread ? (
                    <Badge
                      variant="secondary"
                      className="h-5 rounded-md bg-sky-100 px-1.5 text-[10px] font-semibold text-sky-900 hover:bg-sky-100"
                      data-testid="badge-website-form"
                    >{inboxText("inboxUi.form")}</Badge>
                  ) : null}
                  {hasConversation ? (
                    <span className={cn("text-[10px] font-medium tracking-tight", conversationStatusRow.textClass)}>
                      {conversationStatusLabel(inboxText, conversationStatusRow.value)}
                    </span>
                  ) : (
                    <span className="text-[10px] font-medium tracking-tight text-muted-foreground">{inboxText("inboxUi.noConversation")}</span>
                  )}
                  {contact.automationsPaused && !isInboxOnlyParticipant ? (
                    <span
                      className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
                      data-testid="chip-automation-paused"
                      title={inboxText("inboxUi.workflowsTimersCampaignsAndAiAutoWillNot")}
                    >{inboxText("inboxUi.automationPaused")}</span>
                  ) : null}
                  {isInboxOnlyParticipant ? (
                    <span
                      className="inline-flex items-center rounded-full border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-[10px] font-medium text-gray-600"
                      data-testid="chip-inbox-only-participant"
                    >{inboxText("inboxUi.inboxOnly")}</span>
                  ) : null}
                </div>
                {isEmailChannel && (primaryConversation?.subject || emailSubject) ? (
                  <p className="text-xs text-gray-600 truncate" data-testid="inbox-email-subject">
                    {primaryConversation?.subject || emailSubject}
                  </p>
                ) : null}
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  {(isEmailChannel || inquiryThread) &&
                    (emailComposeTo || formDisplayContact?.email || contact.email) ? (
                    <span className="flex items-center gap-1 truncate">
                      <Mail className="w-3 h-3" />
                      {emailComposeTo || formDisplayContact?.email || contact.email}
                    </span>
                  ) : null}
                  {contact.phone && <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{contact.phone}</span>}

                </div>
              </div>
              <div className="flex w-full sm:w-auto items-center justify-end gap-1.5 flex-shrink-0">
                {/* Mobile: open CRM details sheet */}
                <Button
                  variant="ghost"
                  size="sm"
                  className="lg:hidden h-11 w-11 p-0"
                  onClick={() => setShowDetailsSheet(true)}
                  data-testid="button-mobile-crm-details"
                  title={inboxText("inboxUi.crmDetails")}
                >
                  <PanelRight className="w-4 h-4" />
                </Button>

                {/* Window timer/status (info) + channel switcher (action) */}
                {metaWindowHeaderHint ? (
                  <span
                    className={cn(
                      "hidden sm:inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] leading-none",
                      "bg-gray-100 border-gray-200 text-gray-600",
                      metaWindowHeaderHint.expired && "bg-rose-50 border-rose-200 text-rose-700",
                      metaWindowHeaderHint.amber && !metaWindowHeaderHint.expired && "bg-amber-50 border-amber-200 text-amber-800"
                    )}
                    title={inboxText("inboxUi.timeLeftForFreeFormMessagingOnThis")}
                    data-testid="meta-window-timer"
                  >
                    {metaWindowHeaderHint.expired
                      ? inboxText("inboxUi.replyWindowExpired")
                      : `${inboxText("inboxUi.replyWindow")} ${metaWindowHeaderHint.displaySuffix}`}
                  </span>
                ) : null}

                {/* Channel switcher (neutral control) */}
                {!inquiryThread && <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 max-w-[min(100%,12rem)] gap-1 rounded-md border border-gray-200/90 bg-white px-2 text-xs font-normal text-gray-600 shadow-none hover:bg-gray-50/90 hover:text-gray-700 focus-visible:ring-1 focus-visible:ring-gray-300/50 focus-visible:ring-offset-0"
                      data-testid="button-switch-channel"
                      disabled={contactReachableChannels.length === 0}
                      title={contactReachableChannels.length === 0 ? inboxText("inboxUi.noMessagingChannelAvailableForThisContact") : undefined}
                    >
                      {getChannelIcon(activeChannel)}
                      <span className="hidden min-w-0 truncate sm:inline">
                        {activeChannel ? channelLabel(activeChannel) : inboxText("inboxUi.noChannel")}
                      </span>
                      <ChevronDown className="h-3 w-3 shrink-0 text-gray-500" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="bg-white border-gray-200">
                    {Object.entries(CHANNEL_CONFIG)
                      .filter(([k]) => k !== 'tiktok')
                      .filter(([k]) => contactReachableChannels.includes(k as Channel))
                      .map(([key, cfg]) => {
                      const Icon = cfg.icon;
                      const isActive = activeChannel === key;
                      return (
                        <DropdownMenuItem
                          key={key}
                          onClick={() => {
                            setSendChannelUi(key as Channel);
                            if (selectedContactId) {
                              switchChannelMutation.mutate({ contactId: selectedContactId, channel: key as Channel });
                            }
                          }}
                          className={cn(
                            "min-h-0 gap-1.5 px-2 py-1 text-[13px] leading-tight",
                            "focus:bg-gray-100 focus:text-gray-900 data-[highlighted]:bg-gray-100 data-[highlighted]:text-gray-900",
                            isActive && "font-medium"
                          )}
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: cfg.color }} />
                          {channelLabel(key)}
                          {isActive && <span className="ml-auto text-[11px] text-slate-400">✓</span>}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>}

                {/* Actions menu */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 w-7 p-0"
                      data-testid="button-contact-actions"
                      aria-label={inboxText("inboxUi.conversationActions")}
                      title={inboxText("inboxUi.conversationActions")}
                    >
                      <MoreVertical className="w-4 h-4" aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" aria-label={inboxText("inboxUi.conversationActions")}>
                    {conversationMenuActions.includes("save_to_contacts") ? (
                      <DropdownMenuItem onClick={handleSaveToContacts} data-testid="menu-save-to-contacts">
                        <UserPlus className="w-4 h-4 mr-2" />{" " + inboxText("inboxUi.saveToContacts")}</DropdownMenuItem>
                    ) : null}
                    {conversationMenuActions.includes("edit_contact") ? (
                      <DropdownMenuItem onClick={handleEditContact} data-testid="menu-edit-contact">
                        <Edit className="w-4 h-4 mr-2" />{" " + inboxText("inboxUi.editContact")}</DropdownMenuItem>
                    ) : null}
                    {conversationMenuActions.includes("pause_automations") ? (
                      <DropdownMenuItem
                        onClick={() => updateContact({ automationsPaused: !contact.automationsPaused })}
                        data-testid="menu-toggle-automations-pause"
                      >
                        {contact.automationsPaused ? (
                          <PlayCircle className="w-4 h-4 mr-2" />
                        ) : (
                          <PauseCircle className="w-4 h-4 mr-2" />
                        )}
                        {contact.automationsPaused ? inboxText("inboxUi.resumeAutomations") : inboxText("inboxUi.pauseAutomations")}
                      </DropdownMenuItem>
                    ) : null}
                    {conversationMenuActions.includes("activity_timeline") ? (
                      <DropdownMenuItem onClick={() => setShowTimeline(true)} data-testid="menu-view-timeline">
                        <History className="w-4 h-4 mr-2" />{" " + inboxText("inboxUi.activityTimeline")}</DropdownMenuItem>
                    ) : null}
                    {conversationMenuActions.includes("delete_contact") ? (
                      <DropdownMenuItem onClick={() => setShowDeleteConfirm(true)} className="text-red-600" data-testid="menu-delete-contact">
                        <Trash2 className="w-4 h-4 mr-2" />{" " + inboxText("inboxUi.deleteContact")}</DropdownMenuItem>
                    ) : null}
                    {conversationMenuActions.includes("delete_conversation") ? (
                      <DropdownMenuItem
                        onClick={() => setShowDeleteConversationConfirm(true)}
                        className="text-red-600"
                        data-testid="menu-delete-conversation"
                      >
                        <Trash2 className="w-4 h-4 mr-2" />{" " + inboxText("inboxUi.deleteConversation")}</DropdownMenuItem>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>

            <ShoppingActivity
              conversationId={selectedConversationId || activeConversationId}
              latestInboundText={messages.slice().reverse().find(m => m.direction === "inbound")?.content}
            />
            {/* Messages area — channel-adaptive chrome (email document vs chat bubbles) */}
            <UnifiedConversationMessagesPane
              channel={activeChannel}
              containerRef={messagesContainerRef}
              innerRef={messagesInnerRef}
              banner={
                showNewMsgBanner && inboxScrollMode === "chat-pin-bottom" ? (
                  <button
                    data-testid="banner-new-messages"
                    onClick={() => {
                      const container = messagesContainerRef.current;
                      container?.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
                      setShowNewMsgBanner(false);
                    }}
                    className="absolute bottom-3 end-3 z-20 flex items-center gap-1.5 bg-white text-gray-700 text-xs font-medium px-3 py-1.5 rounded-full shadow-md border border-gray-200 hover:bg-gray-50 transition-all"
                  >{inboxText("inboxUi.newMessages") + " "}<ChevronDown className="w-3.5 h-3.5" />
                  </button>
                ) : null
              }
            >

                {messagesLoading && messagesEnabled && messages.length === 0 ? (
                  <div className="flex flex-col gap-3 pb-4">
                    {conversationLayoutMode === "email-document"
                      ? [100, 100, 100].map((w, i) => (
                          <div key={i} className="flex min-w-0 w-full">
                            <div
                              className="h-24 w-full max-w-full rounded-lg bg-white animate-pulse border border-gray-100"
                              style={{ width: `${w}%` }}
                              data-testid="email-thread-skeleton"
                            />
                          </div>
                        ))
                      : [80, 55, 120, 45, 90].map((w, i) => (
                          <div key={i} className={`flex min-w-0 ${i % 2 === 0 ? "justify-start" : "justify-end"}`}>
                            <div
                              className="h-8 max-w-[min(82vw,100%)] rounded-lg bg-white/70 animate-pulse sm:max-w-[70%]"
                              style={{ width: `${w}%` }}
                            />
                          </div>
                        ))}
                  </div>
                ) : !hasConversation ? (
                  <div
                    className="text-center text-gray-600 py-10 self-center max-w-sm px-4"
                    data-testid="inbox-no-conversation-yet"
                  >
                    <MessageCircle className="w-10 h-10 mx-auto mb-2 opacity-30" />
                    <p className="text-sm font-medium text-gray-800">{inboxText("inboxUi.noConversationYet")}</p>
                    <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">{inboxText("inboxUi.thisContactHasNoMessageHistory")}{contactReachableChannels.length > 0
                        ? inboxText("inboxUi.chooseAnAvailableChannelBelowToStartA")
                        : inboxText("inboxUi.addAPhoneNumberOrConnectAMessaging")}
                    </p>
                  </div>
                ) : !messagesLoading && messages.length === 0 ? (
                  <div className="text-center text-gray-500 py-8 self-center" data-testid="inbox-no-messages-yet">
                    <MessageCircle className="w-10 h-10 mx-auto mb-2 opacity-30" />
                    <p className="text-sm">{inboxText("inboxUi.noMessagesYet")}</p>
                  </div>
                ) : (
                  messages.map((msg, i) => {
                    if (msg.contentType === "commerce_event" && msg.content) {
                      return (
                        <div key={msg.id || i} className="flex min-w-0 justify-center px-1 py-1.5 animate-msg-in">
                          <div className="w-full min-w-0 max-w-[min(82vw,100%)] rounded-2xl border border-lime-200 bg-white/95 px-3 py-2.5 text-sm shadow-sm sm:max-w-sm sm:px-3.5 sm:py-3">
                            <div className="flex min-w-0 items-start gap-2.5 sm:gap-3">
                              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-lime-50 text-lime-800">
                                <ShoppingCart className="h-4 w-4" aria-hidden />
                              </div>
                              <pre className="min-w-0 flex-1 whitespace-pre-wrap font-sans text-sm text-gray-800 [overflow-wrap:anywhere] break-words">
                                {msg.content}
                              </pre>
                            </div>
                          </div>
                        </div>
                      );
                    }
                    const calendlyEvent = parseCalendlyEventMessage(msg);
                    if (calendlyEvent) {
                      return (
                        <CalendlyAppointmentChip
                          key={msg.id || i}
                          event={calendlyEvent}
                          expanded={i === expandedCalendlyMessageIndex}
                        />
                      );
                    }
                    const isOut = msg.direction === 'outbound';
                    // Email: document/mail reader — full center-pane width (not chat bubbles)
                    if (isEmailChannel) {
                      return (
                        <EmailThreadMessage
                          key={msg.id || i}
                          message={msg}
                          contactEmail={
                            emailComposeTo || formDisplayContact?.email || contact.email || null
                          }
                          trashPending={
                            trashEmailMutation.isPending &&
                            pendingTrashMessageId === msg.id
                          }
                          onRequestTrash={
                            msg.id.startsWith("optimistic-")
                              ? undefined
                              : () => requestEmailTrash(msg.id, "bubble")
                          }
                        />
                      );
                    }
                    const isSending = msg.status === 'sending';
                    const errBubbleText = (msg.errorMessage || "").trim();
                    const showReplyWindowFailureUi =
                      msg.deliveryFailureKind === "meta_reply_window" ||
                      msg.errorCode === "meta_reply_window" ||
                      isMetaReplyWindowExpiredError(errBubbleText) ||
                      errorLooksLikeReplyWindowOrTemplateBlock(errBubbleText);
                    const showSpecificNonReplyFailure =
                      !!errBubbleText &&
                      !showReplyWindowFailureUi &&
                      !isGenericOutboundSendFallbackMessage(errBubbleText);
                    const tvCarousel = msg.templateVariables?.carouselCardsDisplay;
                    const isWaCarouselChatBubble =
                      msg.contentType === "template" &&
                      Array.isArray(tvCarousel) &&
                      tvCarousel.length > 0;
                    const isWaTightTemplateBubble =
                      msg.contentType === "template" && !isWaCarouselChatBubble;
                    return (
                      <div
                        key={msg.id || i}
                        className={cn("flex min-w-0 items-start gap-2 animate-msg-in", isOut ? "justify-end" : "justify-start")}
                        data-conversation-layout="chat-bubbles"
                        data-message-direction={isOut ? "outbound" : "inbound"}
                        data-testid={`chat-bubble-${msg.id}`}
                      >
                        <div className={cn("flex w-full min-w-0 flex-1 flex-col", isOut ? "items-end" : "items-start")}>
                        <div
                          className={chatBubbleShellClassName(activeChannel, {
                            isOutbound: isOut,
                            tightPadding: isWaCarouselChatBubble || isWaTightTemplateBubble,
                            sending: isSending,
                          })}
                        >
                          <div className="min-w-0 max-w-full [overflow-wrap:anywhere] break-words">
                            {(() => {
                            if (
                              msg.errorCode !== WHATSAPP_REVOKED &&
                              isOut &&
                              msg.status === "failed" &&
                              msg.deliveryFailureKind === "media_validation" &&
                              msg.deliveryFailureInline
                            ) {
                              return (
                                <p className="whitespace-pre-wrap text-sm leading-snug text-gray-800 [overflow-wrap:anywhere] break-words">
                                  {msg.deliveryFailureInline}
                                </p>
                              );
                            }
                            if (msg.errorCode === WHATSAPP_REVOKED) {
                              return <p dir="auto" className="text-sm italic">{isOut
                                ? inboxText("inboxUi.deletedOutboundMessage")
                                : inboxText("inboxUi.deletedMessage")}</p>;
                            }
                            const hasMedia = !!(msg.mediaUrl || msg.mediaFilename || msg.platformMediaId);
                            const isOptimistic = msg.id.startsWith('optimistic-');
                            const proxyUrl = `/api/media/proxy?messageId=${encodeURIComponent(msg.id)}`;
                            const useDirectMedia = !!(
                              msg.mediaUrl &&
                              (activeChannel !== "whatsapp" || isOptimistic) &&
                              (isOptimistic ||
                                msg.mediaUrl.startsWith("blob:") ||
                                msg.mediaUrl.startsWith("/") ||
                                isClientRenderableMediaUrl(msg.mediaUrl))
                            );
                            const imageSrc = useDirectMedia ? msg.mediaUrl! : proxyUrl;
                            const mediaDisplayUrl = useDirectMedia ? msg.mediaUrl! : proxyUrl;
                            const ct = msg.contentType;
                            if (ct === "template") {
                              const raw = msg.content || "";
                              const sep = raw.indexOf("\n\n");
                              const headerLine =
                                sep >= 0 ? raw.slice(0, sep).trim() : raw.trim();
                              let bodyPart = sep >= 0 ? raw.slice(sep + 2).trim() : "";
                              const tv = msg.templateVariables;
                              const lang =
                                tv && typeof tv.templateLanguage === "string"
                                  ? tv.templateLanguage
                                  : null;
                              const tmplName =
                                tv && typeof tv.templateName === "string"
                                  ? tv.templateName
                                  : headerLine.startsWith("Template:")
                                    ? headerLine.slice("Template:".length).trim()
                                    : headerLine;
                              const provider =
                                tv && typeof tv.provider === "string" ? tv.provider : null;
                              const langBadge = lang
                                ? lang.replace(/-/g, "_").toUpperCase()
                                : null;

                              if (
                                isOut &&
                                msg.status === "failed" &&
                                typeof msg.errorMessage === "string" &&
                                msg.errorMessage.trim()
                              ) {
                                return (
                                  <div className="space-y-1.5 rounded-xl border border-rose-200/90 bg-rose-50/50 px-3 py-2 leading-snug">
                                    <p className="text-[10px] font-semibold uppercase tracking-wide text-rose-900/85">{inboxText("inboxUi.templateNotSent")}</p>
                                    <p className="whitespace-pre-wrap text-sm text-rose-950 [overflow-wrap:anywhere] break-words">
                                      {msg.errorMessage.trim()}
                                    </p>
                                    <p className="text-xs font-semibold text-gray-900 [overflow-wrap:anywhere] break-words">{tmplName || "Template"}</p>
                                    {langBadge ? (
                                      <p className="text-[10px] text-gray-500">{langBadge}</p>
                                    ) : null}
                                  </div>
                                );
                              }

                              const crmCarouselDisplay = tv?.carouselCardsDisplay;
                              if (Array.isArray(crmCarouselDisplay) && crmCarouselDisplay.length > 0) {
                                const carouselForPreview = crmCarouselDisplay.map((row: unknown) => {
                                  const r = row as Record<string, unknown>;
                                  const url =
                                    typeof r.headerMediaUrl === "string" ? r.headerMediaUrl.trim() : "";
                                  const hfRaw =
                                    typeof r.headerMediaType === "string"
                                      ? String(r.headerMediaType).toLowerCase()
                                      : "image";
                                  const hf =
                                    hfRaw === "video" || hfRaw === "document" ? hfRaw : "image";
                                  const bodyTx =
                                    typeof r.bodyText === "string" ? r.bodyText : "—";
                                  const labels = Array.isArray(r.buttonLabels)
                                    ? (r.buttonLabels as unknown[]).filter((x) => typeof x === "string")
                                    : [];
                                  const docDisp =
                                    typeof r.documentDisplayName === "string"
                                      ? r.documentDisplayName.trim()
                                      : "";
                                  const origFn =
                                    typeof r.originalFilename === "string"
                                      ? r.originalFilename.trim()
                                      : "";
                                  return {
                                    headerUrl:
                                      url && /^https?:\/\//i.test(url) ? url : undefined,
                                    headerFormat: hf,
                                    bodyText: bodyTx || "—",
                                    buttons: labels.map((t) => ({ text: String(t) })),
                                    documentDisplayName: docDisp || undefined,
                                    originalFilename: origFn || undefined,
                                  };
                                });
                                return (
                                  <div className="min-w-0 max-w-full overflow-hidden rounded-lg border border-emerald-100/90 bg-emerald-50/40 leading-snug">
                                    <WhatsAppTemplateRichPreview
                                      template={{
                                        name: tmplName || "Template",
                                        templateType: "carousel",
                                        bodyText: bodyPart || null,
                                        headerType: null,
                                        headerContent: null,
                                        carouselCards: carouselForPreview,
                                      }}
                                      livePreview={{ bodyText: bodyPart || undefined }}
                                      carouselStripScale="compact"
                                      density="compact"
                                      carouselInBubbleTight
                                      className="min-w-0"
                                    />
                                    <div className="flex min-w-0 items-center gap-1.5 overflow-hidden border-t border-emerald-200/35 px-1.5 py-0.5">
                                      <span className="shrink-0 text-[8px] font-semibold uppercase tracking-wide text-emerald-900/65">{inboxText("inboxUi.whatsappTemplate")}</span>
                                      {provider === "meta" ? (
                                        <span className="shrink-0 rounded-full border border-emerald-200/60 bg-white/60 px-1 py-px text-[8px] font-medium leading-none text-emerald-900/75">
                                          Meta
                                        </span>
                                      ) : null}
                                      <span className="min-w-0 flex-1 truncate text-[11px] font-semibold leading-tight text-gray-900">
                                        {tmplName || "Template"}
                                      </span>
                                      {langBadge ? (
                                        <span className="shrink-0 text-[8px] tabular-nums leading-none text-gray-500">
                                          {langBadge}
                                        </span>
                                      ) : null}
                                    </div>
                                  </div>
                                );
                              }

                              const tvHeaderUrl =
                                tv && typeof tv.headerMediaUrl === "string"
                                  ? tv.headerMediaUrl.trim()
                                  : "";
                              const rowMedia = msg.mediaUrl?.trim() || "";
                              let effectiveMediaUrl = tvHeaderUrl || rowMedia;

                              if (effectiveMediaUrl && bodyPart.startsWith(effectiveMediaUrl)) {
                                bodyPart = bodyPart
                                  .slice(effectiveMediaUrl.length)
                                  .replace(/^\n+/, "")
                                  .trim();
                              } else if (!effectiveMediaUrl && bodyPart) {
                                const firstLine = bodyPart.split("\n")[0]?.trim() ?? "";
                                if (
                                  /^https?:\/\//i.test(firstLine) &&
                                  !/\s/.test(firstLine)
                                ) {
                                  effectiveMediaUrl = firstLine;
                                  bodyPart = bodyPart
                                    .slice(firstLine.length)
                                    .replace(/^\n+/, "")
                                    .trim();
                                }
                              }

                              const headerTypeTv =
                                tv && typeof tv.headerType === "string"
                                  ? tv.headerType.toLowerCase()
                                  : "";
                              const mediaKind =
                                headerTypeTv === "image" ||
                                headerTypeTv === "video" ||
                                headerTypeTv === "document"
                                  ? headerTypeTv
                                  : effectiveMediaUrl
                                    ? inferTemplateMediaKindFromUrl(effectiveMediaUrl)
                                    : "";

                              const isOptimisticTemplate = msg.id.startsWith("optimistic-");
                              const tplUseDirect = !!(
                                effectiveMediaUrl &&
                                (isOptimisticTemplate ||
                                  effectiveMediaUrl.startsWith("blob:") ||
                                  effectiveMediaUrl.startsWith("/") ||
                                  isClientRenderableMediaUrl(effectiveMediaUrl))
                              );
                              const templateProxyUrl = `/api/media/proxy?messageId=${encodeURIComponent(msg.id)}`;
                              const templateMediaDisplayUrl = tplUseDirect
                                ? effectiveMediaUrl
                                : templateProxyUrl;

                              const tvHeaderMedia = tv?.headerMedia as
                                | {
                                    originalFilename?: unknown;
                                    url?: unknown;
                                  }
                                | null
                                | undefined;
                              const fromHeaderMedia =
                                tvHeaderMedia &&
                                typeof tvHeaderMedia.originalFilename === "string" &&
                                tvHeaderMedia.originalFilename.trim()
                                  ? tvHeaderMedia.originalFilename.trim()
                                  : "";
                              const documentBubbleTitle =
                                effectiveMediaUrl && mediaKind === "document"
                                  ? friendlyHeaderDocumentLabelForLibraryPreview({
                                      templateName: tmplName,
                                      optionalRuntimeFilename:
                                        (tv && typeof tv.headerDocumentFilename === "string"
                                          ? tv.headerDocumentFilename.trim()
                                          : "") ||
                                        fromHeaderMedia ||
                                        (typeof msg.mediaFilename === "string" ? msg.mediaFilename.trim() : "") ||
                                        null,
                                      mediaUrl: effectiveMediaUrl,
                                    })
                                  : inboxText("inboxUi.document");

                              const hasTemplateBubbleMedia =
                                !!effectiveMediaUrl &&
                                (mediaKind === "image" ||
                                  mediaKind === "video" ||
                                  mediaKind === "document");

                              return (
                                <div className="min-w-0 max-w-full overflow-hidden rounded-lg border border-emerald-100/90 bg-emerald-50/40 leading-snug">
                                  {effectiveMediaUrl && mediaKind === "image" ? (
                                    <div className="min-w-0">
                                      <img
                                        src={templateMediaDisplayUrl}
                                        alt=""
                                        className="block max-h-40 w-full cursor-pointer rounded-lg object-cover"
                                        onClick={() =>
                                          window.open(
                                            tplUseDirect ? effectiveMediaUrl : templateProxyUrl,
                                            "_blank"
                                          )
                                        }
                                        onLoad={() => {
                                          if (shouldPinRef.current || justSentRef.current) {
                                            scrollToBottom();
                                          }
                                          justSentRef.current = false;
                                        }}
                                        onError={(e) => {
                                          justSentRef.current = false;
                                          if (!isOptimisticTemplate) {
                                            (e.currentTarget.parentElement!).innerHTML =
                                              '<span class="text-xs text-gray-400 italic">Media no longer available</span>';
                                          }
                                        }}
                                      />
                                    </div>
                                  ) : null}
                                  {effectiveMediaUrl && mediaKind === "video" ? (
                                    <video
                                      src={templateMediaDisplayUrl}
                                      controls
                                      className="block max-h-40 w-full rounded-lg bg-black"
                                      onLoadedMetadata={() => {
                                        if (shouldPinRef.current || justSentRef.current) {
                                          scrollToBottom();
                                        }
                                        justSentRef.current = false;
                                      }}
                                    />
                                  ) : null}
                                  {effectiveMediaUrl && mediaKind === "document" ? (
                                    <div className="mx-1.5 rounded-md border border-emerald-200/70 bg-white/80 px-2 py-1.5">
                                      <div className="flex min-w-0 items-center gap-1.5">
                                        <FileText
                                          className="h-3.5 w-3.5 shrink-0 text-gray-600"
                                          aria-hidden
                                        />
                                        <span className="min-w-0 truncate text-xs font-medium text-gray-900">
                                          {documentBubbleTitle}
                                        </span>
                                      </div>
                                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[11px] leading-tight">
                                        <a
                                          href={templateMediaDisplayUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="font-medium text-emerald-800 underline-offset-2 hover:underline"
                                        >{inboxText("inboxUi.open")}</a>
                                        <span className="text-gray-300" aria-hidden>
                                          ·
                                        </span>
                                        <a
                                          href={templateMediaDisplayUrl}
                                          download={documentBubbleTitle}
                                          className="font-medium text-emerald-800 underline-offset-2 hover:underline"
                                        >{inboxText("inboxUi.download")}</a>
                                      </div>
                                    </div>
                                  ) : null}
                                  <div
                                    className={cn(
                                      "flex min-w-0 items-center gap-1.5 overflow-hidden px-1.5 py-0.5",
                                      hasTemplateBubbleMedia && "border-t border-emerald-200/35"
                                    )}
                                  >
                                    <span className="shrink-0 text-[8px] font-semibold uppercase tracking-wide text-emerald-900/65">{inboxText("inboxUi.whatsappTemplate")}</span>
                                    {provider === "meta" ? (
                                      <span className="shrink-0 rounded-full border border-emerald-200/60 bg-white/60 px-1 py-px text-[8px] font-medium leading-none text-emerald-900/75">
                                        Meta
                                      </span>
                                    ) : null}
                                    <span className="min-w-0 flex-1 truncate text-[11px] font-semibold leading-tight text-gray-900">
                                      {tmplName || "Template"}
                                    </span>
                                    {langBadge ? (
                                      <span className="shrink-0 text-[8px] tabular-nums leading-none text-gray-500">
                                        {langBadge}
                                      </span>
                                    ) : null}
                                  </div>
                                  {bodyPart ? (
                                    <p className="whitespace-pre-wrap px-1.5 pb-1 pt-0.5 text-sm leading-snug text-gray-800 [overflow-wrap:anywhere] break-words">
                                      {bodyPart}
                                    </p>
                                  ) : null}
                                </div>
                              );
                            }
                            const isImage = ct === 'image' || ct === 'sticker' || msg.mediaType?.startsWith('image');
                            const isVideo = ct === 'video' || msg.mediaType?.startsWith('video');
                            const isAudio = ct === 'audio' || msg.mediaType?.startsWith('audio');
                            const isDoc = ct === 'document' || msg.mediaType === 'document';
                            if (ct === "form_result") {
                              const submission = msg.templateVariables?.webchatFormSubmission as
                                | {
                                    title?: string;
                                    fields?: Array<{ label?: string; value?: string | string[] | boolean }>;
                                    consent?: { accepted?: boolean; text?: string };
                                  }
                                | undefined;
                              return (
                                <div className="min-w-0 space-y-1" data-testid="inbox-webchat-form-result">
                                  <p className="text-xs font-semibold text-gray-700">
                                    {submission?.title || inboxText("inboxUi.formSubmitted")}
                                  </p>
                                  {(submission?.fields || []).map((field, idx) => (
                                    <p key={`${field.label || "field"}-${idx}`} className="text-sm leading-snug [overflow-wrap:anywhere] break-words">
                                      <span className="font-medium">{field.label}: </span>
                                      {Array.isArray(field.value) ? field.value.join(", ") : String(field.value ?? "")}
                                    </p>
                                  ))}
                                  {submission?.consent ? (
                                    <p className="text-xs text-gray-500 [overflow-wrap:anywhere] break-words">{inboxText("inboxUi.consent")}{submission.consent.accepted ? inboxText("inboxUi.accepted") : ""}: {submission.consent.text}
                                    </p>
                                  ) : null}
                                </div>
                              );
                            }
                            if (hasMedia && isImage) return (
                              <div className="min-w-0 max-w-full">
                                <img
                                  src={imageSrc}
                                  alt={inboxText("inboxUi.image")}
                                  className="max-h-64 max-w-full rounded object-cover cursor-pointer"
                                  onClick={() => window.open(imageSrc, '_blank')}
                                  onLoad={() => {
                                    // ResizeObserver handles the re-scroll for most cases.
                                    // This is a direct backup for the first frame after decode.
                                    if (shouldPinRef.current || justSentRef.current) {
                                      scrollToBottom();
                                    }
                                    justSentRef.current = false;
                                  }}
                                  onError={(e) => {
                                    justSentRef.current = false;
                                    if (!isOptimistic) {
                                      (e.currentTarget.parentElement!).innerHTML =
                                        '<span class="text-xs text-gray-400 italic">Media no longer available</span>';
                                    }
                                  }}
                                />
                                {msg.content && <p dir="auto" className="mt-1 whitespace-pre-wrap text-sm leading-snug [overflow-wrap:anywhere] break-words">{<SafeMessageText text={msg.content} />}</p>}
                              </div>
                            );
                            if (hasMedia && isVideo) return (
                              <video
                                src={mediaDisplayUrl}
                                controls
                                className="max-h-64 max-w-full rounded"
                                onLoadedMetadata={() => {
                                  if (shouldPinRef.current || justSentRef.current) {
                                    scrollToBottom();
                                  }
                                  justSentRef.current = false;
                                }}
                              />
                            );
                            if (hasMedia && isAudio) return (
                              <audio src={mediaDisplayUrl} controls className="max-w-full" />
                            );
                            if (hasMedia && isDoc) return (
                              <a href={mediaDisplayUrl} target="_blank" rel="noopener noreferrer" className="flex min-w-0 items-center gap-2 text-blue-600 underline">
                                <FileText className="w-4 h-4 flex-shrink-0" />
                                <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] break-words">{msg.mediaFilename || msg.content || inboxText("inboxUi.document")}</span>
                              </a>
                            );
                            if (
                              ct === "email" ||
                              ct === "email_html" ||
                              (!inquiryThread && activeChannel === "email" && !hasMedia && !msg.mediaUrl)
                            ) {
                              return (
                                <EmailMessageBody
                                  messageId={msg.id}
                                  fallbackText={msg.content || ""}
                                />
                              );
                            }
                            const submittedName = msg.templateVariables?.agentInquirySubmittedName;
                            return <>
                              {inquiryThread && !isOut && typeof submittedName === "string" && <p className="mb-1 break-words text-xs font-medium text-gray-600">{inboxText("inboxUi.submittedName") + " "}{submittedName}
                              </p>}
                              <p dir="auto" className="whitespace-pre-wrap leading-snug [overflow-wrap:anywhere] break-words"><SafeMessageText text={msg.content || (ct === "sticker" ? inboxText("inboxUi.stickerReceived") : "")} /></p>
                            </>;
                            })()}
                          </div>
                          <div className="mt-1 flex min-w-0 shrink-0 flex-wrap items-center justify-end gap-x-1 gap-y-0.5 self-end">
                            {msg.sentViaFallback && (
                              <span className="text-[10px] text-amber-600 [overflow-wrap:anywhere] break-words">{inboxText("inboxUi.via") + " "}{msg.fallbackChannel}</span>
                            )}
                            {!isOut && <span className={chatBubbleMetaTextClass(activeChannel, isOut)}>{formatRegionalDate(new Date(msg.createdAt), i18n.language, { hour: "numeric", minute: "2-digit" })}</span>}
                            {isOut && (
                              isSending
                                ? <Loader2 className="w-2.5 h-2.5 text-gray-400 animate-spin" />
                                : msg.status === 'failed'
                                  ? msg.deliveryFailureKind === 'meta_reply_window' ||
                                      msg.deliveryFailureKind === 'media_validation' ||
                                      msg.errorCode === 'meta_reply_window' ||
                                      isMetaReplyWindowExpiredError(errBubbleText)
                                    ? null
                                    : <span className="text-[10px] text-red-500 font-medium">{inboxText("inboxUi.notSent")}</span>
                                  : <span className={chatBubbleMetaTextClass(activeChannel, isOut)}>
                                      {msg.status === 'read' ? '✓✓' : msg.status === 'delivered' ? '✓✓' : '✓'}
                                    </span>
                            )}
                          </div>
                          {isOut &&
                            msg.status === "failed" &&
                            msg.deliveryFailureKind !== "media_validation" && (
                            <div
                              className={cn(
                                "mt-1 w-full text-start",
                                showReplyWindowFailureUi &&
                                  "rounded-md border border-rose-200/70 bg-rose-50/50 px-2 py-1.5",
                              )}
                            >
                              {showReplyWindowFailureUi ? (
                                <p className="whitespace-pre-wrap text-[11px] leading-snug text-rose-900/90 [overflow-wrap:anywhere] break-words">
                                  {userFacingReplyWindowBlockedMessageInbox(
                                    (primaryConversation?.channel || activeChannel || "whatsapp") as string
                                  )}
                                </p>
                              ) : showSpecificNonReplyFailure ? (
                                <p className="whitespace-pre-wrap text-[11px] font-medium leading-snug text-red-600 [overflow-wrap:anywhere] break-words">
                                  {webchatSendErrorDescription(errBubbleText, msg.errorCode, { expanded: true }) || errBubbleText}
                                </p>
                              ) : (
                                <p className="whitespace-pre-wrap text-[11px] leading-snug text-gray-600 [overflow-wrap:anywhere] break-words">{inboxText("inboxUi.couldnTSendThisMessageCheckYourConnection")}</p>
                              )}
                            </div>
                          )}
                        </div>
                        {isOut && <InboxReplyAttribution message={msg} />}
                        </div>
                        {isOut && <InboxReplyAvatar message={msg} />}
                      </div>
                    );
                  })
                )}
                                <div className="h-2 w-full shrink-0" aria-hidden />
            </UnifiedConversationMessagesPane>

            {filePickerHint && (
              <div role="status" data-testid="inbox-attachment-hint" className="border-t border-amber-100 bg-amber-50/70 px-4 py-2.5 text-xs text-gray-800 flex gap-2 items-start shrink-0">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden />
                <span>{filePickerHint}</span>
              </div>
            )}

            {/* File preview strip */}
            {(pendingFile || isUploading) && (
              <div data-testid="inbox-attachment-preview" className="shrink-0 border-t border-gray-100 bg-gray-50 px-4 py-2 flex items-center gap-3">
                {isUploading ? (
                  <div className="flex items-center gap-2 text-sm text-gray-500">
                    <Loader2 className="w-4 h-4 animate-spin text-gray-500" />{inboxText("inboxUi.uploading")}</div>
                ) : pendingFile ? (
                  <>
                    {pendingFile.mediaType === 'image' && (
                      <img src={pendingFile.localPreview} alt={inboxText("inboxUi.preview")} className="h-16 w-16 object-cover rounded border border-gray-200" />
                    )}
                    {pendingFile.mediaType === 'video' && (
                      <video src={pendingFile.localPreview} className="h-16 w-16 object-cover rounded border border-gray-200" />
                    )}
                    {pendingFile.mediaType === 'audio' && (
                      <audio src={pendingFile.localPreview} controls className="max-w-[200px] h-8" />
                    )}
                    {pendingFile.mediaType === 'document' && (
                      <div className="flex items-center gap-1.5 bg-white border border-gray-200 rounded px-2 py-1.5">
                        <FileText className="w-5 h-5 text-gray-500 flex-shrink-0" />
                        <span className="text-xs text-gray-700 max-w-[140px] truncate">{pendingFile.mediaFilename}</span>
                      </div>
                    )}
                    <button
                      data-testid="button-remove-attachment"
                      onClick={() => {
                        setPendingFile(null);
                        setFilePickerHint(null);
                      }}
                      className="ms-auto p-1 rounded-full hover:bg-gray-200 text-gray-500"
                      aria-label={inboxText("inboxUi.removeAttachment")}
                      title={inboxText("inboxUi.removeAttachment")}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </>
                ) : null}
              </div>
            )}

            {whatsappNotReady && (
              <div className="border-t border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 flex gap-2 items-start shrink-0">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden />
                <p className="font-medium leading-snug min-w-0 flex-1">
                  {whatsappAvailability?.bannerText && whatsappAvailability.bannerText !== WHATSAPP_SETUP_INCOMPLETE_BANNER
                    ? whatsappAvailability.bannerText
                    : inboxText("inboxUi.whatsappSetupIncomplete")}
                </p>
              </div>
            )}

            {!inquiryThread && isEmailChannel && forceNewEmailCompose ? (
              <div
                className="border-t border-emerald-100 bg-emerald-50/70 px-4 py-2 text-xs text-emerald-900 shrink-0"
                data-testid="inbox-new-outreach-compose-banner"
              >{inboxText("inboxUi.newOutreachEmailReviewSubjectAndMessageThen")}</div>
            ) : null}

            {!inquiryThread && isEmailChannel && (
              <div
                className="border-t border-gray-200 bg-white px-4 sm:px-5 pt-3 pb-2 space-y-2 shrink-0 w-full max-w-full"
                data-testid="inbox-email-compose-headers"
                data-composer-layout="email"
              >
                <div className="flex items-center gap-2 text-xs text-gray-500">
                  <span className="w-10 shrink-0">{inboxText("inboxUi.to")}</span>
                  <span className="truncate text-gray-800" data-testid="inbox-email-to">
                    {emailComposeTo || contact.email || "No email on contact"}
                  </span>
                </div>
                {emailComposeUnsafe ? (
                  <p
                    className="text-[11px] text-amber-700"
                    data-testid="inbox-email-to-warning"
                  >{inboxText("inboxUi.noSafeExternalReplyAddressConfirmTheVisitor")}</p>
                ) : null}
                {isWebsiteFormThread && emailComposeTo ? (
                  <p className="text-[11px] text-sky-800/90" data-testid="inbox-email-to-form-hint">{inboxText("inboxUi.replyingToFormVisitor")}{emailReplyDetails?.replyTarget?.source === "reply_to" ? inboxText("inboxUi.replyTo") : ""}
                  </p>
                ) : null}
                <div className="flex items-center gap-2">
                  <label htmlFor="inbox-email-subject" className="w-10 shrink-0 text-xs text-gray-500">{inboxText("inboxUi.subj")}</label>
                  <Input
                    id="inbox-email-subject"
                    value={emailSubject}
                    onChange={(e) => setEmailSubject(e.target.value)}
                    placeholder={
                      forceNewEmailCompose || !primaryConversation?.externalThreadId
                        ? inboxText("inboxUi.subject")
                        : inboxText("inboxUi.re")
                    }
                    className="h-9 text-sm w-full max-w-full"
                    data-testid="input-inbox-email-subject"
                    disabled={
                      !forceNewEmailCompose &&
                      !!primaryConversation?.externalThreadId &&
                      !!primaryConversation?.subject
                    }
                  />
                </div>
              </div>
            )}

            {/* Composer — Meta reply-window + AI notices merge into one chip bar inside AIComposer */}
            <div className="px-3" aria-live="polite">
              {teammateActivity.length>0&&<div className="flex flex-wrap items-center gap-2 py-1 text-xs text-slate-500" data-testid="inbox-teammate-activity">{teammateActivity.map(v=><span key={v.userId} className="inline-flex items-center gap-1"><ChatAvatar src={v.avatarUrl} name={v.userName} size="sm" className="h-5 w-5 text-[9px]" />{inboxText(v.isTyping?"inboxCollaboration.replying":"inboxCollaboration.viewing",{name:v.userName})}</span>)}</div>}
              <InboxReplyConflict code={collaboration.conflict} latestReply={collaboration.latestReply} onReview={()=>void reviewLatestReply()} />
            </div>
            {inquiryThread && <ConversationReadyMarker ready={!messagesLoading} />}
            {inquiryThread ? <p className="border-t bg-white px-4 py-3 text-sm text-muted-foreground" data-testid="rge-inquiry-reply-notice">{inboxText("inboxUi.thisInquiryCameThroughAContactFormFollow")}</p> : <Suspense fallback={<div className="min-h-16 shrink-0 border-t" aria-busy="true" />}>
            <AIComposer
              key={
                hasConversation && primaryConversation?.id
                  ? `conv-${primaryConversation.id}-${draftContext.aiEpoch ?? ""}`
                  : composerScopeKey ?? `contact-${selectedContactId}`
              }
              ref={composerRef}
              value={messageInput}
              onChange={handleComposerChange}
              onSend={handleSendMessage}
              onAutoSend={isEmailChannel ? undefined : handleAutoSend}
              aiEnabled={aiEnabled && (!whatsappDraft || draftContext.aiEpoch !== undefined)}
              aiContextEpoch={draftContext.aiEpoch}
              hasFullAIBrain={hasFullAIBrain}
              capabilities={capabilities}
              businessAiMode={businessAiMode}
              handoffKeywords={handoffKeywords}
              contactId={selectedContactId}
              contactContext={contactContext}
              conversationId={hasConversation ? (primaryConversation?.id ?? null) : null}
              messagesReady={Boolean(hasConversation && !messagesLoading)}
              replyStateReady={replyStateReady}
              channel={isEmailChannel ? "email" : activeChannel}
              className={isEmailChannel ? "border-t border-gray-200 data-[composer-layout=email]:bg-white" : undefined}
              messages={
                hasConversation
                  ? messages.filter(m => m.errorCode !== WHATSAPP_REVOKED).map((m) => ({
                      role: m.direction === "inbound" ? "user" : "assistant",
                      direction: m.direction,
                      content: m.content || "",
                      id: m.id,
                      createdAt: m.createdAt,
                    }))
                  : []
              }
              onTemplate={isWhatsAppContact && hasConversation ? handleOpenTemplatePicker : undefined}
              fileInputRef={isEmailChannel ? undefined : fileInputRef}
              handleFileSelect={isEmailChannel ? undefined : handleFileSelect}
              onPaste={isEmailChannel ? undefined : handleComposerPaste}
              attachmentUploading={isUploading}
              metaReplyWindowNotice={hasConversation && !isEmailChannel ? metaComposerWindowNotice : null}
              hasPendingAttachment={!!pendingFile && !isEmailChannel}
              onAttachPendingMedia={isEmailChannel ? undefined : attachComposerPendingMedia}
              forceManualMode={forceNewEmailCompose}
              serverHeldDraft={serverHeldDraft}
              propertyOutreach={propertyOutreach.composer}
            />
            <ConversationReadyMarker ready={!messagesLoading} />
            </Suspense>}
          </>
        ) : selectedContactId ? (
          /* Contact selected but detail still loading (and not yet in inbox list cache) */
          <div
            className="flex-1 flex flex-col p-6 bg-[#efeae2]/30 space-y-4"
            data-testid="inbox-center-skeleton"
          >
            <div className="flex items-center gap-2">
              <Link href="/app/inbox" className="md:hidden size-11 shrink-0 inline-flex items-center justify-center text-gray-500"
                aria-label={inboxText("inboxUi.inbox")} data-testid="button-back-inbox">
                <ChevronDown className="w-5 h-5 rotate-90 rtl:-rotate-90" />
              </Link>
              <span role="status" className="sr-only">{inboxText("common.loading")}</span>
            </div>
            <div className="flex items-center gap-3">
              <Skeleton className="h-10 w-10 rounded-full" />
              <div className="space-y-2 flex-1">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-24" />
              </div>
            </div>
            <Skeleton className="h-16 w-3/4 rounded-2xl" />
            <Skeleton className="h-16 w-2/3 rounded-2xl ml-auto" />
            <Skeleton className="h-16 w-3/5 rounded-2xl" />
          </div>
        ) : (
          /* Empty state — no contact selected */
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-[#efeae2]/30">
            <div className="bg-white rounded-2xl p-8 shadow-sm max-w-sm">
              <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <MessageCircle className="w-8 h-8 text-gray-600" />
              </div>
              <h2 className="text-xl font-semibold text-gray-900 mb-2">{inboxText("inboxUi.selectAContact")}</h2>
              <p className="text-gray-500 text-sm">{inboxText("inboxUi.chooseAContactFromTheListToView")}</p>
            </div>
          </div>
        )}
      </div>

      {/* Keep column geometry independent of contact loading. The contact key resets CRM drafts and dialogs. */}
      {showDetailsColumn && (
        <aside
          className={cn(
            "hidden min-h-0 w-[clamp(248px,calc(18.75vw+56px),272px)] shrink-0 flex-col border-s border-gray-100 bg-white min-[1200px]:w-[clamp(272px,calc(53.333vw-368px),400px)]",
            selectedContactId && "lg:flex",
          )}
          data-testid="inbox-copilot-column"
          data-copilot-visible={Boolean(selectedContactId)}
          aria-label={inboxText("inboxUi.contactDetailsAndCopilot")}
        >
          <Suspense fallback={null}>
          {selectedContactId && contact?.id === selectedContactId && (
            <InboxLeadDetailsPanel
              key={contact.id}
              copilotExpanded={copilotExpanded}
              onCopilotExpandedChange={updateCopilotExpanded}
              contact={(formDisplayContact || contact) as InboxLeadDetailsPanelContact}
              primaryConversation={hasConversation ? (primaryConversation as InboxLeadDetailsPanelConversation) : undefined}
              teamMembers={teamMembers}
              messages={hasConversation ? messages.filter(m => m.errorCode !== WHATSAPP_REVOKED).map(m => ({ direction: m.direction, content: m.content || '', fromAddress: m.fromAddress })) : []}
              capabilities={capabilities}
              currentUserId={user?.id}
              handoffActive={!!activeHandoff && hasConversation}
              callbackRequested={hasConversation && callbackRequested}
              callbackTime={hasConversation ? callbackTime : undefined}
              composerDraftPreview={
                !inquiryThread && hasFullAIBrain && messageInput.trim()
                  ? `${messageInput.slice(0, 100)}${messageInput.length > 100 ? "…" : ""}`
                  : undefined
              }
              onInsertComposerDraft={inquiryThread ? undefined : insertComposerDraftFromCopilot}
              connectedChannels={connectedChannelsMap}
              workspaceIntelligence={workspaceIntelligence}
              onUpdateContact={updateContact}
              contactUpdatePending={updateContactMutation.isPending}
              onUpdateConversationStatus={status => {
                if (primaryConversation && hasConversation) {
                  updateConversationMutation.mutate({ conversationId: primaryConversation.id, status });
                }
              }}
              onEditContact={handleEditContact}
              onDeleteContact={() => setShowDeleteConfirm(true)}
            />
          )}
          </Suspense>
        </aside>
      )}

      {/* ── MOBILE CRM Sheet ── */}
      {!showDetailsColumn && (
        <Sheet open={showDetailsSheet} onOpenChange={setShowDetailsSheet}>
          <SheetContent aria-describedby={undefined} className="w-full sm:w-96 p-0 flex flex-col" data-testid="mobile-crm-sheet">
            <SheetHeader className="px-4 pt-4 pb-2 border-b flex-shrink-0">
              <SheetTitle className="text-sm font-semibold">
                {formDisplayContact || contact
                  ? `${(formDisplayContact || contact)!.name} ${inboxText("inboxUi.detailsSuffix")}`
                  : inboxText("inboxUi.details")}
              </SheetTitle>
            </SheetHeader>
            <div className="flex-1 min-h-0 overflow-y-auto">
              <Suspense fallback={null}>
              {showDetailsSheet && selectedContactId && contact?.id === selectedContactId ? (
                <InboxLeadDetailsPanel
                  key={contact.id}
                  copilotExpanded={copilotExpanded}
                  onCopilotExpandedChange={updateCopilotExpanded}
                  contact={(formDisplayContact || contact) as InboxLeadDetailsPanelContact}
                  primaryConversation={hasConversation ? (primaryConversation as InboxLeadDetailsPanelConversation) : undefined}
                  teamMembers={teamMembers}
                  messages={hasConversation ? messages.filter(m => m.errorCode !== WHATSAPP_REVOKED).map(m => ({ direction: m.direction, content: m.content || '', fromAddress: m.fromAddress })) : []}
                  capabilities={capabilities}
                  currentUserId={user?.id}
                  panelClassName="flex flex-col w-full bg-white"
                  handoffActive={!!activeHandoff && hasConversation}
                  callbackRequested={hasConversation && callbackRequested}
              callbackTime={hasConversation ? callbackTime : undefined}
                  composerDraftPreview={
                    !inquiryThread && hasFullAIBrain && messageInput.trim()
                      ? `${messageInput.slice(0, 100)}${messageInput.length > 100 ? "…" : ""}`
                      : undefined
                  }
                  onInsertComposerDraft={inquiryThread ? undefined : insertComposerDraftFromCopilot}
                  connectedChannels={connectedChannelsMap}
                  workspaceIntelligence={workspaceIntelligence}
                  onUpdateContact={updateContact}
                  contactUpdatePending={updateContactMutation.isPending}
                  onUpdateConversationStatus={status => {
                    if (primaryConversation && hasConversation) {
                      updateConversationMutation.mutate({ conversationId: primaryConversation.id, status });
                    }
                  }}
                  onEditContact={() => { setShowDetailsSheet(false); handleEditContact(); }}
                  onDeleteContact={() => { setShowDetailsSheet(false); setShowDeleteConfirm(true); }}
                />
              ) : !selectedContactId || !contact ? (
                <div className="flex flex-col items-center justify-center h-40 text-gray-400 text-sm gap-2">
                  <PanelRight className="w-6 h-6 opacity-40" />
                  <p>{inboxText("inboxUi.noContactSelected")}</p>
                </div>
              ) : null}
              </Suspense>
            </div>
          </SheetContent>
        </Sheet>
      )}

      {/* ── DIALOGS ── */}

      {/* Edit Contact */}
      <Dialog open={showEditContact} onOpenChange={setShowEditContact}>
        <DialogContent>
          <DialogHeader><DialogTitle>{inboxText("inboxUi.editContact")}</DialogTitle></DialogHeader>
          <div className="space-y-4 mt-2">
            <div>
              <Label>{inboxText("inboxUi.name")}</Label>
              <Input value={editContactForm.name} onChange={e => setEditContactForm({ ...editContactForm, name: e.target.value })} data-testid="input-edit-name" />
            </div>
            <div>
              <Label>{inboxText("inboxUi.phone")}</Label>
              <Input value={editContactForm.phone} onChange={e => setEditContactForm({ ...editContactForm, phone: e.target.value })} placeholder="+1234567890" data-testid="input-edit-phone" />
            </div>
            <div>
              <Label>Email</Label>
              <Input value={editContactForm.email} onChange={e => setEditContactForm({ ...editContactForm, email: e.target.value })} dir="ltr" placeholder="email@example.com" data-testid="input-edit-email" />
            </div>
            <div className="flex gap-2 justify-end">
              <Button variant="outline" onClick={() => setShowEditContact(false)}>{inboxText("inboxUi.cancel")}</Button>
              <Button onClick={handleSaveEditContact} disabled={updateContactMutation.isPending} data-testid="button-save-edit-contact">
                {updateContactMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : inboxText("inboxUi.save")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showSaveToContacts} onOpenChange={setShowSaveToContacts}>
        <DialogContent>
          <DialogHeader><DialogTitle>{inboxText("inboxUi.saveToContacts")}</DialogTitle></DialogHeader>
          <p className="text-sm text-gray-500">{inboxText("inboxUi.reviewTheNameAndEmailThenSaveThis")}</p>
          <div className="space-y-4 mt-2">
            <div>
              <Label>{inboxText("inboxUi.name")}</Label>
              <Input
                value={saveToContactsForm.name}
                onChange={(e) => setSaveToContactsForm({ ...saveToContactsForm, name: e.target.value })}
                data-testid="input-save-to-contacts-name"
              />
            </div>
            <div>
              <Label>Email</Label>
              <Input
                value={saveToContactsForm.email}
                onChange={(e) => setSaveToContactsForm({ ...saveToContactsForm, email: e.target.value })}
                dir="ltr" placeholder="email@example.com"
                data-testid="input-save-to-contacts-email"
              />
            </div>
            <div className="flex gap-2 justify-end">
              <Button variant="outline" onClick={() => setShowSaveToContacts(false)}>{inboxText("inboxUi.cancel")}</Button>
              <Button
                onClick={handleConfirmSaveToContacts}
                disabled={saveToContactsMutation.isPending}
                data-testid="button-confirm-save-to-contacts"
              >
                {saveToContactsMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : inboxText("inboxUi.saveToContacts")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Activity Timeline */}
      <Dialog open={showTimeline} onOpenChange={setShowTimeline}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>{inboxText("inboxUi.activityTimeline")}</DialogTitle></DialogHeader>
          <div className="space-y-2 mt-2 max-h-80 overflow-y-auto pr-1">
            {timeline.length === 0 ? (
              <p className="text-center text-muted-foreground py-6 text-sm">{inboxText("inboxUi.noActivityYet")}</p>
            ) : (
              timeline.map(event => {
                const data = event.eventData as any;
                const propertyReview = data?.kind === "rge_property_recommendation_review";
                let description = "";
                if (event.eventType === "message") description = `${event.actorType === 'contact' ? 'Received' : 'Sent'}: "${data?.preview || data?.content || ''}"`;
                else if (event.eventType === "tag_change") description = inboxText("inboxUi.eventTag", { tag: data?.to || data?.tag });
                else if (event.eventType === "stage_change") description = inboxText("inboxUi.eventPipeline", { from: data?.from, to: data?.to });
                else if (event.eventType === "channel_switch") description = inboxText("inboxUi.eventChannel", { from: data?.from, to: data?.to });
                else if (event.eventType === "note") {
                  if (data?.kind === "workflow_task") {
                    description = data?.content || inboxText("inboxUi.eventTask", { title: data?.title || inboxText("inboxUi.workflowTask") });
                  } else if (propertyReview) {
                    description = data.status === "pending_approval"
                      ? inboxText("inboxUi.propertyReviewReady")
                      : data.status === "automatic_dispatch"
                        ? inboxText("inboxUi.propertyAutomaticPrepared")
                        : data.status === "delivered" ? inboxText("inboxUi.propertyReviewDelivered")
                        : inboxText("inboxUi.propertyReviewUnavailable");
                  } else if (data?.kind === "rge_property_delivery") {
                    description = data.deliveryMode === "approved"
                      ? inboxText("inboxUi.propertyApprovedDelivered") : inboxText("inboxUi.propertyAutomaticDelivered");
                  } else if (data?.kind === "rge_property_response") {
                    description = data.needsPropertyClarification
                      ? inboxText("inboxUi.propertyInterestClarification")
                      : data.selectedPropertyId
                        ? inboxText("inboxUi.propertyCustomerSelected") : inboxText("inboxUi.propertyCustomerResponse");
                  } else if (data?.kind === "language_detected") {
                    description = data?.content || inboxText("inboxUi.eventLanguage", { language: data?.language || "" });
                  } else {
                    description = inboxText("inboxUi.eventNote", { content: data?.content || "" });
                  }
                }
                else if (event.eventType === "assignment") description = inboxText("inboxUi.eventAssigned", { name: data?.assignee || data?.to || inboxText("inboxUi.teamMember") });
                else if (event.eventType === "contact_created") description = inboxText("inboxUi.contactCreated");
                else description = Object.entries(data || {}).map(([k, v]) => `${k}: ${v}`).join(', ') || inboxText("inboxUi.activityRecorded");

                return (
                  <div key={event.id} className="flex gap-3 p-2.5 bg-gray-50 rounded-lg" data-testid={`timeline-event-${event.id}`}>
                    <div className="w-2 h-2 mt-1.5 rounded-full bg-gray-400 flex-shrink-0" />
                    <div className="flex-1">
                      <p className="text-xs font-medium">{event.eventType.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}</p>
                      <p className="text-xs text-muted-foreground">{description}</p>
                      {propertyReview && Array.isArray(data.recommendations) && data.recommendations.length > 0 && (
                        <ul className="mt-1 list-disc ps-4 text-xs text-muted-foreground">
                          {data.recommendations.map((item: { listingId: string; city?: string; reasons: string[] }) => (
                            <li key={item.listingId}>{[item.city, ...item.reasons].filter(Boolean).join(" · ")}</li>
                          ))}
                        </ul>
                      )}
                      <p className="text-[10px] text-muted-foreground mt-0.5">{formatRegionalDate(new Date(event.createdAt), i18n.language, { dateStyle: "medium", timeStyle: "short" })}</p>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={showDeleteConversationConfirm}
        onOpenChange={(open) => {
          if (deleteConversationMutation.isPending) return;
          setShowDeleteConversationConfirm(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-red-600">{inboxText("inboxUi.deleteConversation2")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{inboxText("inboxUi.thisWillPermanentlyRemoveThisConversationAndIts")}</p>
          <div className="flex justify-end gap-2 mt-4">
            <Button
              variant="outline"
              onClick={() => setShowDeleteConversationConfirm(false)}
              disabled={deleteConversationMutation.isPending}
              data-testid="button-cancel-delete-conversation"
            >{inboxText("inboxUi.cancel")}</Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (!primaryConversation?.id || deleteConversationMutation.isPending) return;
                deleteConversationMutation.mutate(primaryConversation.id);
              }}
              disabled={deleteConversationMutation.isPending || !primaryConversation?.id}
              data-testid="button-confirm-delete-conversation"
            >
              {deleteConversationMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}{inboxText("inboxUi.deleteConversation")}</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <Dialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <DialogContent>
          <DialogHeader><DialogTitle className="text-red-600">{inboxText("inboxUi.deleteContact")}</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            {inboxText("inboxUi.deleteContactConfirm", { name: contact?.name ?? "" })}
          </p>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="outline" onClick={() => setShowDeleteConfirm(false)} data-testid="button-cancel-delete">{inboxText("inboxUi.cancel")}</Button>
            <Button variant="destructive" onClick={() => { if (selectedContactId) deleteContactMutation.mutate(selectedContactId); }} disabled={deleteContactMutation.isPending} data-testid="button-confirm-delete">
              {deleteContactMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}{inboxText("inboxUi.deleteContact")}</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Template send: pick template + variables in one dialog */}
      <Dialog
        open={showTemplatePicker}
        onOpenChange={(open) => {
          setShowTemplatePicker(open);
          if (!open) {
            setSelectedInboxTemplate(null);
            setVarValues({});
            setTemplateSearch("");
          }
        }}
      >
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <LayoutTemplate className="w-4 h-4 text-gray-600" />
              {selectedInboxTemplate ? selectedInboxTemplate.name : inboxText("inboxUi.sendWhatsappTemplate")}
            </DialogTitle>
            {selectedInboxTemplate ? (
              <p className="text-start text-sm text-muted-foreground">{inboxText("inboxUi.sendingToThisConversationFillAnyVariablesThen")}</p>
            ) : null}
          </DialogHeader>
          <InboxReplyConflict code={collaboration.conflict} latestReply={collaboration.latestReply} onReview={()=>void reviewLatestReply()} />
          {!selectedInboxTemplate ? (
            <div className="flex flex-col gap-3">
              <Input
                placeholder={inboxText("inboxUi.searchTemplates")}
                value={templateSearch}
                onChange={(e) => setTemplateSearch(e.target.value)}
                data-testid="input-template-search"
              />
              {inboxTemplates.length === 0 ? (
                <p className="text-sm text-gray-500 text-center py-6">{inboxText("inboxUi.noTemplatesFoundGoToTheTemplatesPage")}</p>
              ) : (
                <div className="flex max-h-80 flex-col gap-2 overflow-y-auto">
                  {inboxTemplates
                    .filter(
                      (t) =>
                        t.status === "approved" &&
                        (t.name.toLowerCase().includes(templateSearch.toLowerCase()) ||
                          t.bodyText?.toLowerCase().includes(templateSearch.toLowerCase()))
                    )
                    .map((t) => {
                      const { blocked } = getInboxTemplateSendBlockReason({
                        name: t.name,
                        bodyText: t.bodyText,
                        headerType: t.headerType,
                        headerContent: t.headerContent,
                        buttons: t.buttons,
                        templateType: t.templateType,
                        carouselCards: t.carouselCards,
                        category: t.category,
                      });
                      return (
                        <div
                          key={t.id}
                          className={cn(
                            "flex min-w-0 gap-2 rounded-lg border p-2.5 transition-colors",
                            blocked
                              ? "border-gray-200 bg-gray-50/90"
                              : "border-gray-200 hover:border-gray-300 hover:bg-gray-50"
                          )}
                          data-testid={`template-item-${t.id}`}
                        >
                          <button
                            type="button"
                            disabled={blocked}
                            onClick={() => {
                              if (!blocked) handleSelectTemplate(t);
                            }}
                            className={cn(
                              "min-w-0 flex-1 rounded-md px-1 py-0.5 text-start transition-colors",
                              blocked ? "cursor-not-allowed opacity-90" : "hover:bg-white/60"
                            )}
                          >
                            <div className="mb-1 flex min-w-0 items-center justify-between gap-2">
                              <span className="truncate text-sm font-medium text-gray-900">{t.name}</span>
                              <span className="shrink-0 text-[10px] text-gray-400 uppercase">{t.language}</span>
                            </div>
                            <p className="line-clamp-2 break-words text-xs text-gray-500">{t.bodyText}</p>
                            {blocked ? (
                              <p className="mt-2 rounded-md border border-gray-200 bg-white/90 px-2.5 py-2 text-[11px] leading-snug text-gray-600">
                                {inboxText("inboxUi.quickTemplateLimit")}
                              </p>
                            ) : null}
                          </button>
                          {blocked ? (
                            <button
                              type="button"
                              onClick={() => {
                                setInboxPreviewTemplate(t);
                                setInboxTemplatePreviewOpen(true);
                              }}
                              className="shrink-0 self-start rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                              data-testid={`button-template-preview-${t.id}`}
                            >{inboxText("inboxUi.preview")}</button>
                          ) : null}
                        </div>
                      );
                    })}
                  {inboxTemplates.filter(
                    (t) =>
                      t.status === "approved" &&
                      (t.name.toLowerCase().includes(templateSearch.toLowerCase()) ||
                        t.bodyText?.toLowerCase().includes(templateSearch.toLowerCase()))
                  ).length === 0 && (
                    <p className="py-4 text-center text-sm text-gray-500">{inboxText("inboxUi.noApprovedTemplatesMatchYourSearch")}</p>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700 whitespace-pre-wrap">
                {selectedInboxTemplate.bodyText}
              </div>
              {inboxQuickSendBlocked ? (
                <p className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-xs leading-snug text-gray-600">
                  {inboxText("inboxUi.quickTemplateLimit")}
                </p>
              ) : (selectedInboxTemplate.variables || []).length > 0 ? (
                <div className="flex flex-col gap-3">
                  <p className="text-xs font-medium text-gray-500">{inboxText("inboxUi.fillInTheVariables")}</p>
                  {(selectedInboxTemplate.variables || [])
                    .slice()
                    .sort((a, b) => {
                      const na = parseInt(a.replace(/\D/g, ""), 10) || 0;
                      const nb = parseInt(b.replace(/\D/g, ""), 10) || 0;
                      return na - nb;
                    })
                    .map((v) => (
                      <div key={v} className="flex flex-col gap-1">
                        <label className="text-xs font-medium text-gray-600">{v}</label>
                        <Input
                          placeholder={inboxText("inboxUi.valueFor", { name: v })}
                          value={varValues[v] || ""}
                          onChange={(e) => setVarValues((prev) => ({ ...prev, [v]: e.target.value }))}
                          data-testid={`input-template-var-${v.replace(/[{}]/g, "")}`}
                        />
                      </div>
                    ))}
                </div>
              ) : (
                <p className="text-xs text-gray-500">{inboxText("inboxUi.thisTemplateHasNoVariablesReadyToSend")}</p>
              )}
              <div className="mt-1 flex justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    setSelectedInboxTemplate(null);
                    setVarValues({});
                  }}
                  data-testid="button-template-back"
                >{inboxText("inboxUi.back")}</Button>
                <Button
                  onClick={handleSendTemplateFromInbox}
                  disabled={sendTemplateFromInboxMutation.isPending || inboxQuickSendBlocked}
                  className={cn(
                    !inboxQuickSendBlocked && "bg-brand-green text-white hover:bg-brand-green/90"
                  )}
                  variant={inboxQuickSendBlocked ? "secondary" : "default"}
                  data-testid="button-template-send"
                >
                  {sendTemplateFromInboxMutation.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />{inboxText("inboxUi.sending")}</>
                  ) : inboxQuickSendBlocked ? (
                    "Not available in quick-send"
                  ) : (
                    <>
                      <Send className="mr-2 h-4 w-4" />{inboxText("inboxUi.sendTemplate")}</>
                  )}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Advanced template: read-only preview from inbox picker */}
      <Dialog
        open={inboxTemplatePreviewOpen}
        onOpenChange={(open) => {
          setInboxTemplatePreviewOpen(open);
          if (!open) setInboxPreviewTemplate(null);
        }}
      >
        <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto" data-testid="dialog-inbox-template-preview">
          <DialogHeader>
            <DialogTitle className="pe-8 text-start leading-snug">{inboxPreviewTemplate?.name}</DialogTitle>
          </DialogHeader>
          {inboxPreviewTemplate ? (
            <>
              <WhatsAppTemplateRichPreview
                key={inboxPreviewTemplate.id}
                template={inboxPreviewTemplate}
                density="comfortable"
                livePreview={{
                  carouselCardMediaUrls: carouselDefaultMediaUrlsForLivePreview(
                    inboxPreviewTemplate.carouselDefaultMedia ?? undefined
                  ),
                }}
                savedCarouselDefaultsHint={
                  !!carouselDefaultMediaUrlsForLivePreview(
                    inboxPreviewTemplate.carouselDefaultMedia ?? undefined
                  )
                }
              />
              <p className="mt-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-xs leading-relaxed text-gray-600">
                {inboxText("inboxUi.quickTemplatePreview")}
              </p>
              <div className="flex justify-end pt-2">
                <Button type="button" variant="outline" onClick={() => setInboxTemplatePreviewOpen(false)}>{inboxText("inboxUi.close")}</Button>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

    </div>
  );
}
