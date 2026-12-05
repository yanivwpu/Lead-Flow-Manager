import { crmContactListRowMatches, projectCrmContactListRow, type CrmContactListRow } from "@shared/crmContactListProjection";
import { inboxReadHeaders, rememberInboxValidator } from "@/lib/inboxConditionalRead";
import { recordMobileActionable } from "@/lib/mobileDiagnostics";
import { useIsMobile } from "@/hooks/use-mobile";
import { crmChannelLabel, crmInquiryLabel, crmStageLabel, crmTagLabel } from "@/lib/crmPresentation";
import { formatRegionalDate, formatRegionalRelativeTime } from "@/lib/regionalFormatting";
import { useState, useMemo, useEffect, useRef } from "react";
import { useLocation, useSearch } from "wouter";
import { useInfiniteQuery, useQuery, useMutation, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Search, UserPlus, MessageCircle, Instagram, Facebook, Smartphone, Globe, Send,
  ChevronUp, ChevronDown, ChevronsUpDown, X, Users, Phone, Mail, ShoppingCart,
  ArrowUpRight, RefreshCw, Download, StickyNote, Sparkles, Loader2, CalendarCheck,
  MoreVertical, Trash2,
} from "lucide-react";
import {
  getContactDisplayChannelLabel,
} from "@shared/contactChannelDisplay";
import {
  CRM_LIST_ALL,
  CRM_LIST_IDENTIFIED,
  CRM_LIST_WEBSITE_VISITORS,
  type CrmContactListTab,
} from "@shared/webchatContactIdentity";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { withUserQueryScope } from "@/lib/accountQueryScope";
import { invalidateQueriesAfterContactDeletion } from "@/lib/contactDeletionCache";
import { useToast } from "@/hooks/use-toast";
import { TAG_COLORS } from "@/lib/data";
import { isCrmDisplayTag, nextActiveAppointmentByContact } from "@shared/activeAppointment";
import {
  CONTACTS_BULK_DELETE_MAX,
  contactHasActiveFollowUp,
} from "@shared/contactDeletion";

type Channel = "whatsapp" | "instagram" | "facebook" | "sms" | "webchat" | "telegram" | "shopify" | "woocommerce";

/** Filter/stats key when contact has no messaging or commerce display channel */
const DISPLAY_CHANNEL_NONE = "__none__";

interface Contact {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  avatar?: string;
  tag: string;
  pipelineStage: string;
  primaryChannel: Channel;
  primaryChannelOverride?: Channel;
  lastIncomingChannel?: string;
  source?: string;
  assignedTo?: string;
  followUp?: string;
  followUpDate?: string;
  hasActiveCampaignEnrollment?: boolean;
  notes?: string;
  createdAt: string;
  lastIncomingAt?: string | null;
  sourceDetails?: Record<string, unknown> | null;
  whatsappId?: string;
  instagramId?: string;
  facebookId?: string;
  telegramId?: string;
  ghlId?: string;
  customFields?: Record<string, unknown>;
}

const CHANNEL_CONFIG: Record<string, { icon: any; color: string }> = {
  whatsapp: { icon: MessageCircle, color: "#25D366" },
  instagram: { icon: Instagram, color: "#E4405F" },
  facebook: { icon: Facebook, color: "#1877F2" },
  sms: { icon: Smartphone, color: "#6B7280" },
  webchat: { icon: Globe, color: "#3B82F6" },
  telegram: { icon: Send, color: "#0088CC" },
  shopify: { icon: ShoppingCart, color: "#96BF48" },
  woocommerce: { icon: ShoppingCart, color: "#96588A" },
  email: { icon: Mail, color: "#EA4335" },
  [DISPLAY_CHANNEL_NONE]: { icon: Smartphone, color: "#9CA3AF" },
};

function contactDisplayChannelKey(contact: CrmContactListRow): string {
  return contact.presentation.channel ?? DISPLAY_CHANNEL_NONE;
}

const CONTACTS_TABLE_COLS =
  "grid-cols-[2rem_minmax(0,2fr)_1fr_1.2fr_1fr_1fr_1fr_2rem]";

function channelUiConfig(channelKey: string) {
  return CHANNEL_CONFIG[channelKey] ?? CHANNEL_CONFIG[DISPLAY_CHANNEL_NONE];
}

function getTagColor(tag: string) {
  return TAG_COLORS[tag] || "bg-gray-100 text-gray-600 border-gray-200";
}

function displayCrmTag(tag: string | undefined): string | null {
  return isCrmDisplayTag(tag) ? tag : null;
}

function ChannelIcon({ channel, size = "w-3.5 h-3.5" }: { channel: string; size?: string }) {
  const cfg = channelUiConfig(channel);
  const Icon = cfg.icon;
  return <Icon className={size} style={{ color: cfg.color }} />;
}

function Avatar({ contact, displayName }: { contact: CrmContactListRow; displayName: string }) {
  const ch = contactDisplayChannelKey(contact);
  const initials = (displayName || contact.name || "?")
    .split(" ")
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

  return (
    <div className="relative flex-shrink-0">
      {contact.avatar ? (
        <img src={contact.avatar} alt={displayName} className="w-9 h-9 rounded-full object-cover" />
      ) : (
        <div className="w-9 h-9 rounded-full bg-gradient-to-br from-indigo-400 to-purple-500 flex items-center justify-center text-white text-sm font-semibold">
          {initials}
        </div>
      )}
      <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-white flex items-center justify-center shadow-sm border border-gray-100">
        <ChannelIcon channel={ch} size="w-2.5 h-2.5" />
      </span>
    </div>
  );
}

type SortField = "activity" | "name" | "createdAt" | "pipelineStage" | "tag";
type SortDir = "asc" | "desc";

function SortHeader({
  label, field, sortField, sortDir, onSort,
}: {
  label: string; field: SortField; sortField: SortField; sortDir: SortDir;
  onSort: (f: SortField) => void;
}) {
  const { t } = useTranslation();
  const active = sortField === field;
  return (
    <button
      type="button"
      aria-label={!active ? label : sortDir === "asc" ? t("crmDetails.ascending", { label }) : t("crmDetails.descending", { label })}
      onClick={() => onSort(field)}
      className={cn(
        "flex items-center gap-1 text-xs font-medium uppercase tracking-wide transition-colors",
        active ? "text-gray-700 font-semibold" : "text-gray-500 hover:text-gray-700",
      )}
    >
      {label}
      <span className="w-3.5">
        {active ? (
          sortDir === "asc" ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />
        ) : (
          <ChevronsUpDown className="w-3.5 h-3.5 opacity-40" />
        )}
      </span>
    </button>
  );
}

function ContactRowMenu({
  contact,
  onDelete,
}: {
  contact: CrmContactListRow;
  onDelete: (contact: CrmContactListRow) => void;
}) {
  const { t } = useTranslation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          className="p-1 rounded-md text-gray-400 hover:text-gray-700 hover:bg-gray-100"
          data-testid={`menu-contact-${contact.id}`}
          aria-label={t("crmUi.contactActions")}
        >
          <MoreVertical className="w-4 h-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem
          className="text-red-600 focus:text-red-600"
          data-testid={`menu-delete-contact-${contact.id}`}
          onSelect={() => onDelete(contact)}
        >
          <Trash2 className="w-4 h-4 me-2" />
          {t("inboxUi.deleteContact")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function WebchatIdentityBadge({ contact }: { contact: CrmContactListRow }) {
  const { t } = useTranslation();
  if (contact.presentation.inquiry) return null;
  if (contact.presentation.identifiedFromWebsite) {
    return (
      <span
        className="inline-flex items-center rounded-full bg-emerald-50 text-emerald-700 border border-emerald-100 px-1.5 py-0 text-[10px] font-medium whitespace-nowrap"
        data-testid={`badge-identified-webchat-${contact.id}`}
      >
        {t("inboxUi.websiteChat")}
      </span>
    );
  }
  if (contact.presentation.tab === CRM_LIST_WEBSITE_VISITORS) {
    return (
      <span
        className="inline-flex items-center rounded-full bg-sky-50 text-sky-700 border border-sky-100 px-1.5 py-0 text-[10px] font-medium whitespace-nowrap"
        data-testid={`badge-website-visitor-${contact.id}`}
      >
        {t("crmUi.unidentified")}
      </span>
    );
  }
  return null;
}

function LastIncomingActivity({ at }: { at?: string | null }) {
  const { t, i18n } = useTranslation();
  if (!at) return null;
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return null;
  return (
    <p className="mt-0.5 truncate text-xs text-gray-500">
      {t("contacts.lastActivity", "Last activity")}{" "}
      <time dateTime={at} title={formatRegionalDate(date, i18n.language, { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", timeZoneName: "short" })}>
        {formatRegionalRelativeTime(date, i18n.language)}
      </time>
    </p>
  );
}

function contactRowPhone(contact: CrmContactListRow): string | null {
  return contact.presentation.publicPhone;
}

const CONTACTS_RENDER_BATCH = 100;
type ActivityCursor = { at: string; id: string };
type ContactsPage = { contacts: Array<Contact | CrmContactListRow>; nextCursor: ActivityCursor | null };

export function Contacts() {
  const isMobile = useIsMobile();
  const [renderLimit, setRenderLimit] = useState(CONTACTS_RENDER_BATCH);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const { t, i18n } = useTranslation();
  const [, navigate] = useLocation();
  const { user, sessionAligned } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const contactsQueryKey = withUserQueryScope(["/api/contacts", "activity"], user?.id);
  const notesSummaryQueryKey = withUserQueryScope(["/api/contacts/notes-summary"], user?.id);
  const appointmentsQueryKey = withUserQueryScope(["/api/appointments"], user?.id);

  const listSearch = useSearch();
  const listParams = new URLSearchParams(listSearch);
  const updateListParams = (values: Record<string, string>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(values)) { if (value) next.set(key, value); else next.delete(key); }
    navigate(`/app/contacts${next.size ? `?${next}` : ""}`, { replace: true });
  };
  const updateListParam = (key: string, value: string) => updateListParams({ [key]: value });
  const search = listParams.get("search") || "";
  const setSearch = (value: string) => updateListParam("search", value);
  const filterTag = listParams.get("tag") || "";
  const setFilterTag = (value: string) => updateListParam("tag", value);
  const filterChannel = listParams.get("channel") || "";
  const setFilterChannel = (value: string) => updateListParam("channel", value);
  const filterStage = listParams.get("stage") || "";
  const setFilterStage = (value: string) => updateListParam("stage", value);
  const listTab = ([CRM_LIST_ALL, CRM_LIST_IDENTIFIED, CRM_LIST_WEBSITE_VISITORS].includes(listParams.get("tab") as CrmContactListTab) ? listParams.get("tab") : CRM_LIST_IDENTIFIED) as CrmContactListTab;
  const setListTab = (value: CrmContactListTab) => updateListParam("tab", value);
  const requestedSort = listParams.get("sort");
  const requestedDirection = listParams.get("direction");
  // Older links could toggle the former default Added sort using direction alone.
  const legacyAddedSort = !requestedSort && (requestedDirection === "asc" || requestedDirection === "desc");
  const sortField = (["activity", "name", "tag", "pipelineStage", "createdAt"].includes(requestedSort || "")
    ? requestedSort : legacyAddedSort ? "createdAt" : "activity") as SortField;
  const sortDir: SortDir = requestedDirection === "asc" ? "asc" : "desc";
  const openContact = (id: string) => navigate(`/app/contacts/${encodeURIComponent(id)}?returnTo=${encodeURIComponent(`/app/contacts${listSearch ? `?${listSearch}` : ""}`)}`);
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [newContact, setNewContact] = useState({ name: "", phone: "", email: "" });
  const [addError, setAddError] = useState<"" | "name" | "identity" | "session" | "request">("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [deleteTarget, setDeleteTarget] = useState<
    { mode: "single"; contact: CrmContactListRow } | { mode: "bulk"; ids: string[] } | null
  >(null);

  const [snapshotContact, setSnapshotContact] = useState<CrmContactListRow | null>(null);
  const [snapshotText, setSnapshotText] = useState<string>("");
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const [snapshotError, setSnapshotError] = useState(false);

  const [notesContact, setNotesContact] = useState<CrmContactListRow | null>(null);
  const [notesList, setNotesList] = useState<any[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [notesFailed, setNotesFailed] = useState(false);

  const { data: notesSummary = {} } = useQuery<Record<string, number>>({
    queryKey: notesSummaryQueryKey,
    queryFn: async () => {
      const res = await fetch("/api/contacts/notes-summary", { credentials: "include" });
      if (!res.ok) return {};
      return res.json();
    },
  });

  async function openNotesPopup(contact: CrmContactListRow, e: React.MouseEvent) {
    e.stopPropagation();
    setNotesContact(contact);
    setNotesList([]);
    setNotesLoading(true);
    setNotesFailed(false);
    try {
      const res = await fetch(`/api/contacts/${contact.id}/notes`, { credentials: "include" });
      if (!res.ok) throw new Error("Contact notes request failed");
      const data = await res.json();
      setNotesList(Array.isArray(data) ? data : []);
    } catch {
      setNotesFailed(true);
    } finally {
      setNotesLoading(false);
    }
  }

  const {
    data: contactPages, isLoading, isError, isFetching, isFetchNextPageError,
    hasNextPage, fetchNextPage, refetch,
  } = useInfiniteQuery({
    queryKey: contactsQueryKey,
    enabled: Boolean(user?.id) && sessionAligned,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    structuralSharing: false,
    initialPageParam: null as ActivityCursor | null,
    getNextPageParam: (page: ContactsPage) => page.nextCursor,
    queryFn: async ({ pageParam, signal }): Promise<ContactsPage> => {
      const params = new URLSearchParams({ view: "list" });
      if (pageParam) {
        params.set("afterAt", pageParam.at);
        params.set("afterId", pageParam.id);
      }
      const cache = queryClient.getQueryData<InfiniteData<ContactsPage, ActivityCursor | null>>(contactsQueryKey);
      const cachedIndex = cache?.pageParams.findIndex(cursor =>
        cursor?.at === pageParam?.at && cursor?.id === pageParam?.id,
      ) ?? -1;
      const previous = cache?.pages[cachedIndex];
      const headers = inboxReadHeaders(previous, false);
      const res = await fetch(`/api/contacts/activity?${params}`, { credentials: "include", signal, headers, cache: "no-store" });
      if (res.status === 304 && previous && headers.has("If-None-Match")) return previous;
      if (!res.ok) throw new Error("Failed to fetch contacts");
      const next: ContactsPage = await res.json();
      rememberInboxValidator(next, res.headers.get("ETag"));
      return next;
    },
  });

  useEffect(() => {
    if (hasNextPage && !isFetching && !isError) void fetchNextPage();
  }, [fetchNextPage, hasNextPage, isError, isFetching]);

  const contacts = useMemo(() => {
    const byId = new Map<string, CrmContactListRow>();
    for (const page of contactPages?.pages ?? []) {
      for (const contact of page.contacts) {
        if (!byId.has(contact.id)) byId.set(contact.id, "presentation" in contact ? contact : projectCrmContactListRow(contact));
      }
    }
    return [...byId.values()];
  }, [contactPages]);
  const feedComplete = Boolean(contactPages) && !hasNextPage && !isError;
  const needsFullSort = sortField !== "activity" || sortDir !== "desc";
  const showListLoading = isLoading || (Boolean(hasNextPage) && needsFullSort && !isError);

  const { data: contactAppointments = [] } = useQuery<Array<{
    id: string;
    contactId: string;
    appointmentDate: string;
    title?: string;
    appointmentType?: string;
  }>>({
    queryKey: appointmentsQueryKey,
    staleTime: 30_000,
  });

  const nextAppointmentByContact = useMemo(
    () => nextActiveAppointmentByContact(contactAppointments),
    [contactAppointments]
  );

  const addMutation = useMutation({
    mutationFn: async (data: { name: string; phone: string; email: string }) => {
      const res = await fetch("/api/contacts", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(res.status === 401 ? "session" : err.code === "insufficient_identity" ? "identity" : "request");
      }
      return res.json();
    },
    onSuccess: (contact) => {
      queryClient.invalidateQueries({ queryKey: ["/api/contacts"] });
      setShowAddDialog(false);
      setNewContact({ name: "", phone: "", email: "" });
      setAddError("");
      openContact(contact.id);
    },
    onError: (err: Error) => setAddError(err.message === "session" || err.message === "identity" ? err.message : "request"),
  });

  const removeContactsFromCache = (deletedIds: string[]) => {
    const deleted = new Set(deletedIds);
    queryClient.setQueryData<InfiniteData<ContactsPage, ActivityCursor | null>>(contactsQueryKey, old =>
      old ? { ...old, pages: old.pages.map(page => ({
        ...page, contacts: page.contacts.filter(contact => !deleted.has(contact.id)),
      })) } : old,
    );
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<string>();
      for (const id of prev) {
        if (!deleted.has(id)) next.add(id);
      }
      return next.size === prev.size ? prev : next;
    });
  };

  const deleteSingleMutation = useMutation({
    mutationFn: async (contact: CrmContactListRow) => {
      const res = await fetch(`/api/contacts/${contact.id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to delete contact");
      }
      return contact;
    },
    onSuccess: (contact) => {
      removeContactsFromCache([contact.id]);
      invalidateQueriesAfterContactDeletion(queryClient);
      setDeleteTarget(null);
      toast({ title: t("crmDetails.deletedContact", { name: contact.name }) });
    },
    onError: () => {
      toast({ title: t("crmDetails.deleteFailed"), variant: "destructive" });
    },
  });

  const deleteBulkMutation = useMutation({
    mutationFn: async (contactIds: string[]) => {
      const res = await fetch("/api/contacts/bulk-delete", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactIds }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.error || "Failed to delete contacts");
      }
      return { deleted: Number(body.deleted) || contactIds.length, contactIds };
    },
    onSuccess: ({ deleted, contactIds }) => {
      removeContactsFromCache(contactIds);
      invalidateQueriesAfterContactDeletion(queryClient);
      setDeleteTarget(null);
      toast({
        title: t("crmDetails.deletedContacts", { count: deleted }),
      });
    },
    onError: () => {
      toast({ title: t("crmDetails.bulkDeleteFailed"), variant: "destructive" });
    },
  });

  const allTags = useMemo(() => {
    const s = new Set<string>();
    contacts.forEach((c) => {
      const tag = displayCrmTag(c.tag);
      if (tag) s.add(tag);
    });
    return Array.from(s).sort();
  }, [contacts]);

  const allStages = useMemo(() => {
    const s = new Set<string>();
    contacts.forEach((c) => { if (c.pipelineStage) s.add(c.pipelineStage); });
    return Array.from(s).sort();
  }, [contacts]);

  const filtered = useMemo(() => {
    let list = [...contacts];
    if (listTab !== CRM_LIST_ALL) {
      list = list.filter((c) => c.presentation.tab === listTab);
    }

    if (search.trim()) {
      list = list.filter((c) => crmContactListRowMatches(c, search));
    }
    if (filterTag) list = list.filter((c) => c.tag === filterTag);
    if (filterStage) list = list.filter((c) => c.pipelineStage === filterStage);
    if (filterChannel) {
      list = list.filter((c) => contactDisplayChannelKey(c) === filterChannel);
    }

    // The complete feed arrives in database activity order.
    if (sortField === "activity") return sortDir === "desc" ? list : list.reverse();

    list.sort((a, b) => {
      let av: string, bv: string;
      if (sortField === "name") {
        av = a.presentation.displayName.toLowerCase();
        bv = b.presentation.displayName.toLowerCase();
      }
      else if (sortField === "createdAt") { av = a.createdAt ?? ""; bv = b.createdAt ?? ""; }
      else if (sortField === "tag") { av = a.tag; bv = b.tag; }
      else { av = a.pipelineStage; bv = b.pipelineStage; }
      const cmp = av < bv ? -1 : av > bv ? 1 : 0;
      return sortDir === "asc" ? cmp : -cmp;
    });

    return list;
  }, [contacts, listTab, search, filterTag, filterStage, filterChannel, sortField, sortDir]);

  const renderedContacts = filtered.slice(0, renderLimit);
  const hasMoreContacts = filtered.length > renderLimit;

  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      setRenderLimit(limit => limit + CONTACTS_RENDER_BATCH);
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMoreContacts, renderLimit]);

  useEffect(() => {
    const visible = new Set(filtered.map((c) => c.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (visible.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [filtered]);

  const allFilteredSelected = filtered.length > 0 && filtered.every((c) => selectedIds.has(c.id));
  const someFilteredSelected = filtered.some((c) => selectedIds.has(c.id));
  const headerCheckboxState: boolean | "indeterminate" = allFilteredSelected
    ? true
    : someFilteredSelected
      ? "indeterminate"
      : false;

  function toggleContactSelected(contactId: string, checked: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(contactId);
      else next.delete(contactId);
      return next;
    });
  }

  function toggleSelectAllFiltered() {
    if (!feedComplete) return;
    setSelectedIds((prev) => {
      if (allFilteredSelected) {
        const next = new Set(prev);
        for (const c of filtered) next.delete(c.id);
        return next;
      }
      const next = new Set(prev);
      for (const c of filtered) next.add(c.id);
      return next;
    });
  }

  const appointmentContactIds = useMemo(() => {
    const ids = new Set<string>();
    for (const appt of contactAppointments) {
      if (appt.contactId) ids.add(appt.contactId);
    }
    return ids;
  }, [contactAppointments]);

  const contactsById = useMemo(() => {
    const map = new Map<string, Contact>();
    for (const c of contacts) map.set(c.id, c);
    return map;
  }, [contacts]);

  const deleteExtraWarning = useMemo(() => {
    if (!deleteTarget) return null;
    const ids = deleteTarget.mode === "single" ? [deleteTarget.contact.id] : deleteTarget.ids;
    const flags = {
      hasAppointments: ids.some((id) => appointmentContactIds.has(id)),
      hasActiveCampaignEnrollment: ids.some((id) => contactsById.get(id)?.hasActiveCampaignEnrollment),
      hasActiveFollowUp: ids.some((id) => {
        const c = contactsById.get(id);
        return c ? contactHasActiveFollowUp(c) : false;
      }),
    };
    const risks = [
      ...(flags.hasAppointments ? [t("crmDetails.appointments")] : []),
      ...(flags.hasActiveCampaignEnrollment ? [t("crmDetails.campaignEnrollment")] : []),
      ...(flags.hasActiveFollowUp ? [t("crmDetails.activeFollowUp")] : []),
    ];
    if (!risks.length) return null;
    const items = new Intl.ListFormat(i18n.language).format(risks);
    return deleteTarget.mode === "single" ? t("crmDetails.riskSingle", { items }) : t("crmDetails.riskBulk", { items });
  }, [deleteTarget, appointmentContactIds, contactsById, t, i18n.language]);

  const deletePending = deleteSingleMutation.isPending || deleteBulkMutation.isPending;

  const activeFiltersCount = [filterTag, filterChannel, filterStage].filter(Boolean).length;

  async function openSnapshot(contact: CrmContactListRow, e: React.MouseEvent) {
    e.stopPropagation();
    setSnapshotContact(contact);
    setSnapshotText("");
    setSnapshotError(false);
    setSnapshotLoading(true);
    try {
      const res = await fetch(`/api/contacts/${contact.id}/snapshot`, { credentials: "include" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      setSnapshotText(data.snapshot || "");
    } catch {
      setSnapshotError(true);
    } finally {
      setSnapshotLoading(false);
    }
  }

  useEffect(() => {
    const updatedAt = queryClient.getQueryState(contactsQueryKey)?.dataUpdatedAt;
    if (!isLoading && !isError && updatedAt) recordMobileActionable(updatedAt);
  }, [isLoading, isError]);

  function handleSort(field: SortField) {
    const direction = field === sortField
      ? (sortDir === "asc" ? "desc" : "asc")
      : (field === "activity" ? "desc" : "asc");
    updateListParams({ sort: field, direction });
  }

  function clearFilters() {
    updateListParams({ tag: "", channel: "", stage: "", search: "" });
  }

  function handleExport() {
    if (!feedComplete) return;
    const rows = [
      ["Name", "Phone", "Email", "Tag", "Appointment", "Pipeline Stage", "Channel", "Created"],
      ...filtered.map((c) => {
        const appt = nextAppointmentByContact.get(c.id);
        return [
          c.name,
          c.presentation.displayName,
          c.presentation.publicPhone || "",
          c.email || "",
          displayCrmTag(c.tag) || "",
          appt ? format(new Date(appt.appointmentDate), "MMM d 'at' h:mm a") : "",
          c.pipelineStage,
          getContactDisplayChannelLabel(c.presentation.channel),
          c.createdAt ? format(new Date(c.createdAt), "yyyy-MM-dd") : "",
        ];
      }),
    ];
    const csv = rows.map((r) => r.map((v) => `"${v}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "contacts.csv"; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex flex-col h-full bg-gray-50 overflow-hidden">
      {/* Header */}
      <div className="flex-shrink-0 bg-white border-b border-gray-100 px-6 py-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-gray-900" data-testid="contacts-title">
              {t("contacts.title", "Contacts")}
            </h1>
            <p className="text-sm text-gray-500 mt-0.5">
              {t("contacts.subtitle", "Identified contacts by default. Anonymous Website Chat sessions stay in Website Visitors.")}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleExport}
              disabled={!feedComplete}
              data-testid="button-export-contacts"
              className="hidden sm:flex items-center gap-1.5 text-gray-600"
            >
              <Download className="w-4 h-4" />
              {t("contacts.export", "Export")}
            </Button>
            <button
              onClick={() => setShowAddDialog(true)}
              data-testid="button-add-contact"
              className="h-8 px-3 text-xs font-medium text-gray-600 bg-white border border-gray-200 rounded-md hover:bg-gray-50 transition-colors flex items-center gap-1.5"
            >
              <UserPlus className="w-3.5 h-3.5" />
              {t("contacts.addContact", "Add Contact")}
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="px-6 py-4 space-y-4">
          {/* Search + Filters */}
          <div className="flex flex-wrap items-center gap-2" data-testid="contacts-filter-row">
            <div className="relative min-w-[180px] flex-1 basis-full sm:basis-auto">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
              <Input
                placeholder={t("contacts.searchPlaceholder", "Search by name, phone or email…")}
                value={search}
                dir="auto"
                onChange={(e) => setSearch(e.target.value)}
                aria-label={t("common.search")}
                className="ps-9 pe-8 h-9 bg-white"
                data-testid="input-contacts-search"
              />
              {search && (
                <button aria-label={t("crmDetails.clearSearch")} onClick={() => setSearch("")} className="absolute end-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              value={listTab}
              onChange={(e) => setListTab(e.target.value as CrmContactListTab)}
              aria-label={t("contacts.contactType", "Contact type")}
              className="h-9 rounded-md border border-gray-200 bg-white px-3 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-indigo-300"
              data-testid="select-filter-contact-type"
            >
              <option value={CRM_LIST_IDENTIFIED}>{t("contacts.identifiedContacts", "Identified Contacts")}</option>
              <option value={CRM_LIST_WEBSITE_VISITORS}>{t("contacts.websiteVisitors", "Website Visitors")}</option>
              <option value={CRM_LIST_ALL}>{t("contacts.allContacts", "All Contacts")}</option>
            </select>

            {/* Tag filter */}
            <select
              value={filterTag}
              onChange={(e) => setFilterTag(e.target.value)}
              className="h-9 rounded-md border border-gray-200 bg-white px-3 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-indigo-300"
              aria-label={t("crmDetails.tagFilter")}
              data-testid="select-filter-tag"
            >
              <option value="">{t("contacts.allTags", "All Tags")}</option>
              {allTags.map((tag) => (
                <option key={tag} value={tag}>{crmTagLabel(t, tag)}</option>
              ))}
            </select>

            {/* Pipeline stage filter */}
            <select
              value={filterStage}
              onChange={(e) => setFilterStage(e.target.value)}
              className="h-9 rounded-md border border-gray-200 bg-white px-3 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-indigo-300"
              aria-label={t("crmDetails.stageFilter")}
              data-testid="select-filter-stage"
            >
              <option value="">{t("contacts.allStages", "All Stages")}</option>
              {allStages.map((s) => (
                <option key={s} value={s}>{crmStageLabel(t, s)}</option>
              ))}
            </select>

            {/* Channel filter */}
            <select
              value={filterChannel}
              onChange={(e) => setFilterChannel(e.target.value)}
              className="h-9 rounded-md border border-gray-200 bg-white px-3 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-indigo-300"
              aria-label={t("crmDetails.channelFilter")}
              data-testid="select-filter-channel"
            >
              <option value="">{t("contacts.allChannels", "All Channels")}</option>
              {Object.keys(CHANNEL_CONFIG).map((key) => (
                <option key={key} value={key}>{crmChannelLabel(t, key)}</option>
              ))}
            </select>

            <SortHeader label={t("contacts.recentActivity", "Recent Activity")} field="activity"
              sortField={sortField} sortDir={sortDir} onSort={handleSort} />

            {activeFiltersCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={clearFilters}
                className="text-gray-500 h-9 flex items-center gap-1"
                data-testid="button-clear-filters"
              >
                <X className="w-3.5 h-3.5" />
                {t("contacts.clearFilters", "Clear")}
                <Badge className="ms-0.5 bg-gray-100 text-gray-600 text-xs px-1.5 py-0 h-4">
                  {activeFiltersCount}
                </Badge>
              </Button>
            )}

            <span className="text-sm text-gray-400 sm:ms-auto" data-testid="contacts-result-count">
              {feedComplete
                ? filtered.length === contacts.length
                  ? t("contacts.countAll", "{{count}} contacts", { count: contacts.length })
                  : t("contacts.countFiltered", "{{filtered}} of {{total}}", { filtered: filtered.length, total: contacts.length })
                : hasNextPage && !isError && <span role="status">{t("contacts.loadingRemaining")}</span>}
            </span>
          </div>

          {selectedIds.size >= 1 && (
            <div
              className="flex flex-col gap-2 rounded-lg border bg-gray-50/70 px-2.5 py-1.5 sm:flex-row sm:flex-wrap sm:items-center"
              data-testid="contacts-bulk-bar"
            >
              <p className="text-xs font-medium text-gray-800" data-testid="contacts-selected-count">
                {t("crmDetails.selected", { count: selectedIds.size })}
              </p>
              <div className="flex flex-wrap gap-1.5 sm:ms-auto">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 text-xs text-gray-500"
                  onClick={() => setSelectedIds(new Set())}
                  data-testid="button-clear-contact-selection"
                >
                  {t("contacts.clearFilters")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  className="h-8 text-xs"
                  disabled={selectedIds.size > CONTACTS_BULK_DELETE_MAX}
                  title={selectedIds.size > CONTACTS_BULK_DELETE_MAX ? t("crmDetails.maxDelete", { limit: CONTACTS_BULK_DELETE_MAX }) : undefined}
                  onClick={() => setDeleteTarget({ mode: "bulk", ids: [...selectedIds] })}
                  data-testid="button-delete-selected-contacts"
                >
                  <Trash2 className="w-3.5 h-3.5 me-1" />
                  {t("crmUi.deleteSelected")}
                </Button>
              </div>
              {selectedIds.size > CONTACTS_BULK_DELETE_MAX ? (
                <p className="w-full text-[11px] text-amber-800" data-testid="contacts-bulk-max-hint">
                  {t("crmDetails.maxDelete", { limit: CONTACTS_BULK_DELETE_MAX })}
                </p>
              ) : null}
            </div>
          )}

          {isError && (
            <div role="alert" className="flex items-center gap-2 text-sm text-red-700">
              {t("contacts.loadError", "Could not load contacts.")}
              <Button variant="outline" size="sm" onClick={() => void (isFetchNextPageError ? fetchNextPage() : refetch())}>
                {t("contacts.retry", "Retry")}
              </Button>
            </div>
          )}

          {/* ── MOBILE card list (< md) ── */}
          {isMobile && <div className="md:hidden bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
            {showListLoading ? (
              <div className="py-16 text-center text-gray-400">
                <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2" />
                <p className="text-sm">{t("contacts.loading", "Loading contacts…")}</p>
              </div>
            ) : !feedComplete && filtered.length === 0 ? null : filtered.length === 0 ? (
              <div className="py-16 text-center">
                <Users className="w-10 h-10 text-gray-200 mx-auto mb-3" />
                <p className="text-gray-500 font-medium">
                  {contacts.length === 0
                    ? t("contacts.emptyState", "No contacts yet")
                    : listTab === CRM_LIST_WEBSITE_VISITORS
                      ? t("contacts.emptyVisitors", "No anonymous Website Chat visitors")
                      : listTab === CRM_LIST_IDENTIFIED
                        ? t("contacts.emptyIdentified", "No identified contacts match your filters")
                        : t("contacts.noResults", "No contacts match your filters")}
                </p>
                {contacts.length === 0 && (
                  <p className="text-gray-400 text-sm mt-1">
                    {t("contacts.emptyHint", "Contacts are created automatically when someone messages you")}
                  </p>
                )}
                {contacts.length > 0 && (
                  <Button variant="ghost" size="sm" onClick={clearFilters} className="mt-3 text-gray-600">
                    {t("contacts.clearFilters", "Clear filters")}
                  </Button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-gray-100">
                <div className="flex items-center gap-3 px-4 py-2 bg-gray-50">
                  <Checkbox
                    checked={headerCheckboxState}
                    disabled={!feedComplete}
                    onCheckedChange={() => toggleSelectAllFiltered()}
                    aria-label={t("contacts.selectAllFiltered")}
                    data-testid="checkbox-select-all-contacts-mobile"
                  />
                  <span className="text-xs font-medium text-gray-500">
                    {t("contacts.selectAllFiltered", "Select all")}
                  </span>
                </div>
                {renderedContacts.map((contact) => {
                  const ch = contactDisplayChannelKey(contact);
                  const inquirySource = contact.presentation.inquiry;
                  const crmTag = displayCrmTag(contact.tag);
                  const bookedAppt = nextAppointmentByContact.get(contact.id);
                  const displayName = contact.presentation.displayName;
                  const publicPhone = contactRowPhone(contact);
                  return (
                    <div
                      key={contact.id}
                      role="link"
                      tabIndex={0}
                      aria-label={t("crmDetails.open", { name: displayName })}
                      onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); openContact(contact.id); } }}
                      onClick={() => openContact(contact.id)}
                      className="flex items-center gap-3 px-4 py-3 active:bg-gray-50 cursor-pointer transition-colors"
                      data-testid={`row-contact-${contact.id}`}
                    >
                      <div
                        className="flex-shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Checkbox
                          checked={selectedIds.has(contact.id)}
                          onCheckedChange={(checked) => toggleContactSelected(contact.id, checked === true)}
                          aria-label={t("crmDetails.select", { name: displayName })}
                          data-testid={`checkbox-contact-${contact.id}`}
                        />
                      </div>
                      {/* Avatar */}
                      <div className="flex-shrink-0">
                        <Avatar contact={contact} displayName={displayName} />
                      </div>

                      {/* Main info */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 mb-0.5">
                          <p className="font-medium text-gray-900 text-sm truncate">
                            {displayName}
                          </p>
                          <WebchatIdentityBadge contact={contact} />
                          {(notesSummary[contact.id] ?? 0) > 0 && (
                            <button
                              onClick={(e) => openNotesPopup(contact, e)}
                              aria-label={t("crmDetails.teamNotes")}
                              data-testid={`btn-notes-${contact.id}`}
                              className="flex-shrink-0 text-amber-400"
                            >
                              <StickyNote className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            onClick={(e) => openSnapshot(contact, e)}
                            aria-label={t("crmDetails.snapshot")}
                            data-testid={`btn-snapshot-${contact.id}`}
                            className="flex-shrink-0 text-violet-400"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          {/* Channel icon + label */}
                          <span className="flex items-center gap-1 text-xs text-gray-400">
                            <ChannelIcon channel={ch} size="w-3.5 h-3.5" />
                            {inquirySource ? crmInquiryLabel(t, inquirySource) : crmChannelLabel(t, ch)}
                          </span>
                          {/* Tag badge */}
                          {crmTag && (
                            <span className={cn(
                              "inline-flex items-center px-1.5 py-0 rounded-full text-[11px] font-medium border",
                              getTagColor(crmTag),
                            )} data-testid={`badge-tag-${contact.id}`}>
                              {crmTagLabel(t, crmTag)}
                            </span>
                          )}
                          {/* Stage */}
                          {contact.pipelineStage && (
                            <span className="text-[11px] text-gray-500" data-testid={`text-stage-${contact.id}`}>
                              {crmStageLabel(t, contact.pipelineStage)}
                            </span>
                          )}
                        </div>
                        {/* Phone / email */}
                        {publicPhone ? (
                          <p className="text-xs text-gray-400 flex items-center gap-1 mt-0.5">
                            <Phone className="w-3 h-3 flex-shrink-0" />
                            <bdi dir="ltr">{publicPhone}</bdi>
                          </p>
                        ) : contact.email ? (
                          <p className="text-xs text-gray-400 flex items-center gap-1 mt-0.5">
                            <Mail className="w-3 h-3 flex-shrink-0" />
                            <bdi dir="ltr">{contact.email}</bdi>
                          </p>
                        ) : contact.presentation.tab === CRM_LIST_WEBSITE_VISITORS ? (
                          <p className="text-xs text-gray-400 mt-0.5">
                            {crmInquiryLabel(t, contact.presentation.leadSource)}
                          </p>
                        ) : null}
                        <LastIncomingActivity at={contact.lastIncomingAt} />
                      </div>

                      {/* Right: appointment + timestamp + menu */}
                      <div className="flex-shrink-0 flex items-start gap-1">
                        <div className="flex flex-col items-end gap-1">
                          {bookedAppt ? (
                            <span
                              className="inline-flex items-center gap-0.5 text-[10px] font-medium text-emerald-700"
                              data-testid={`text-appointment-${contact.id}`}
                            >
                              <CalendarCheck className="w-3 h-3 shrink-0" aria-hidden />
                              {formatRegionalDate(new Date(bookedAppt.appointmentDate), i18n.language, { month: "short", day: "numeric", hour: "numeric", minute: "numeric" })}
                            </span>
                          ) : null}
                          <span className="text-[10px] text-gray-400" data-testid={`text-created-${contact.id}`}>
                            {contact.createdAt
                              ? formatRegionalRelativeTime(new Date(contact.createdAt), i18n.language)
                              : "—"}
                          </span>
                        </div>
                        <ContactRowMenu
                          contact={contact}
                          onDelete={(c) => setDeleteTarget({ mode: "single", contact: c })}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>}

          {/* ── DESKTOP table (md+) ── */}
          {!isMobile && <div className="hidden md:block bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
            {/* Table header */}
            <div className={cn("grid gap-4 px-4 py-2.5 border-b border-gray-100 bg-gray-50", CONTACTS_TABLE_COLS)}>
              <div className="flex items-center">
                <Checkbox
                  checked={headerCheckboxState}
                  disabled={!feedComplete}
                  onCheckedChange={() => toggleSelectAllFiltered()}
                  aria-label={t("contacts.selectAllFiltered")}
                  data-testid="checkbox-select-all-contacts"
                />
              </div>
              <SortHeader label={t("contacts.colName", "Contact")} field="name" sortField={sortField} sortDir={sortDir} onSort={handleSort} />
              <SortHeader label={t("contacts.colTag", "Tag")} field="tag" sortField={sortField} sortDir={sortDir} onSort={handleSort} />
              <span className="text-xs font-medium uppercase tracking-wide text-gray-500">
                {t("contacts.colAppointment", "Appointment")}
              </span>
              <SortHeader label={t("contacts.colStage", "Stage")} field="pipelineStage" sortField={sortField} sortDir={sortDir} onSort={handleSort} />
              <span className="text-xs font-medium uppercase tracking-wide text-gray-500">
                {t("contacts.colChannel", "Channel")}
              </span>
              <SortHeader label={t("contacts.colAdded", "Added")} field="createdAt" sortField={sortField} sortDir={sortDir} onSort={handleSort} />
              <span className="sr-only">{t("crmDetails.actions")}</span>
            </div>

            {showListLoading ? (
              <div className="py-16 text-center text-gray-400">
                <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2" />
                <p className="text-sm">{t("contacts.loading", "Loading contacts…")}</p>
              </div>
            ) : !feedComplete && filtered.length === 0 ? null : filtered.length === 0 ? (
              <div className="py-16 text-center">
                <Users className="w-10 h-10 text-gray-200 mx-auto mb-3" />
                <p className="text-gray-500 font-medium">
                  {contacts.length === 0
                    ? t("contacts.emptyState", "No contacts yet")
                    : listTab === CRM_LIST_WEBSITE_VISITORS
                      ? t("contacts.emptyVisitors", "No anonymous Website Chat visitors")
                      : listTab === CRM_LIST_IDENTIFIED
                        ? t("contacts.emptyIdentified", "No identified contacts match your filters")
                        : t("contacts.noResults", "No contacts match your filters")}
                </p>
                {contacts.length === 0 && (
                  <p className="text-gray-400 text-sm mt-1">
                    {t("contacts.emptyHint", "Contacts are created automatically when someone messages you")}
                  </p>
                )}
                {contacts.length > 0 && (
                  <Button variant="ghost" size="sm" onClick={clearFilters} className="mt-3 text-gray-600">
                    {t("contacts.clearFilters", "Clear filters")}
                  </Button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-gray-50">
                {renderedContacts.map((contact) => {
                  const ch = contactDisplayChannelKey(contact);
                  const inquirySource = contact.presentation.inquiry;
                  const crmTag = displayCrmTag(contact.tag);
                  const bookedAppt = nextAppointmentByContact.get(contact.id);
                  const displayName = contact.presentation.displayName;
                  const publicPhone = contactRowPhone(contact);
                  return (
                    <div
                      key={contact.id}
                      role="link"
                      tabIndex={0}
                      aria-label={t("crmDetails.open", { name: displayName })}
                      onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); openContact(contact.id); } }}
                      onClick={() => openContact(contact.id)}
                      className={cn("grid gap-4 px-4 py-3 items-center hover:bg-gray-50 cursor-pointer transition-colors group", CONTACTS_TABLE_COLS)}
                      data-testid={`row-contact-${contact.id}`}
                    >
                      <div
                        className="flex items-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Checkbox
                          checked={selectedIds.has(contact.id)}
                          onCheckedChange={(checked) => toggleContactSelected(contact.id, checked === true)}
                          aria-label={t("crmDetails.select", { name: displayName })}
                          data-testid={`checkbox-contact-${contact.id}`}
                        />
                      </div>
                      {/* Name + phone */}
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar contact={contact} displayName={displayName} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="font-medium text-gray-900 text-sm truncate group-hover:text-gray-700 transition-colors">
                              {displayName}
                            </p>
                            <WebchatIdentityBadge contact={contact} />
                            {(notesSummary[contact.id] ?? 0) > 0 && (
                              <button
                                onClick={(e) => openNotesPopup(contact, e)}
                                title={t("crmDetails.teamNotes")}
                                aria-label={t("crmDetails.teamNotes")}
                                data-testid={`btn-notes-${contact.id}`}
                                className="flex-shrink-0 text-amber-400 hover:text-amber-600 transition-colors"
                              >
                                <StickyNote className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              onClick={(e) => openSnapshot(contact, e)}
                              title={t("crmDetails.snapshot")}
                              aria-label={t("crmDetails.snapshot")}
                              data-testid={`btn-snapshot-${contact.id}`}
                              className="flex-shrink-0 text-violet-400 hover:text-violet-600 transition-colors"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          {publicPhone && (
                            <p className="text-xs text-gray-400 truncate flex items-center gap-1 mt-0.5">
                              <Phone className="w-3 h-3 flex-shrink-0" />
                              <bdi dir="ltr">{publicPhone}</bdi>
                            </p>
                          )}
                          {!publicPhone && contact.email && (
                            <p className="text-xs text-gray-400 truncate flex items-center gap-1 mt-0.5">
                              <Mail className="w-3 h-3 flex-shrink-0" />
                              <bdi dir="ltr">{contact.email}</bdi>
                            </p>
                          )}
                          {!publicPhone && !contact.email && contact.presentation.tab === CRM_LIST_WEBSITE_VISITORS && (
                            <p className="text-xs text-gray-400 truncate mt-0.5">
                              {crmInquiryLabel(t, contact.presentation.leadSource)}
                            </p>
                          )}
                          <LastIncomingActivity at={contact.lastIncomingAt} />
                        </div>
                        <ArrowUpRight className="w-3.5 h-3.5 text-gray-400 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0" />
                      </div>

                      {/* Tag */}
                      <div>
                        {crmTag ? (
                          <span className={cn(
                            "inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border",
                            getTagColor(crmTag),
                          )} data-testid={`badge-tag-${contact.id}`}>
                            {crmTagLabel(t, crmTag)}
                          </span>
                        ) : (
                          <span className="text-gray-300 text-xs">—</span>
                        )}
                      </div>

                      {/* Appointment */}
                      <div>
                        {bookedAppt ? (
                          <span
                            className="inline-flex items-center gap-1 text-xs text-emerald-700 font-medium"
                            data-testid={`text-appointment-${contact.id}`}
                          >
                            <CalendarCheck className="w-3.5 h-3.5 shrink-0" aria-hidden />
                            {formatRegionalDate(new Date(bookedAppt.appointmentDate), i18n.language, { month: "short", day: "numeric", hour: "numeric", minute: "numeric" })}
                          </span>
                        ) : (
                          <span className="text-gray-300 text-xs">—</span>
                        )}
                      </div>

                      {/* Pipeline stage */}
                      <div>
                        <span className="text-sm text-gray-600 truncate block" data-testid={`text-stage-${contact.id}`}>
                          {contact.pipelineStage ? crmStageLabel(t, contact.pipelineStage) : <span className="text-gray-300">—</span>}
                        </span>
                      </div>

                      {/* Channel */}
                      <div className="flex items-center gap-1.5">
                        <ChannelIcon channel={ch} size="w-4 h-4" />
                        <span className="text-sm text-gray-500 hidden sm:block">{inquirySource ? crmInquiryLabel(t, inquirySource) : crmChannelLabel(t, ch)}</span>
                      </div>

                      {/* Created */}
                      <div>
                        <span className="text-xs text-gray-400" data-testid={`text-created-${contact.id}`}>
                          {contact.createdAt
                            ? formatRegionalRelativeTime(new Date(contact.createdAt), i18n.language)
                            : "—"}
                        </span>
                      </div>
                      <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
                        <ContactRowMenu
                          contact={contact}
                          onDelete={(c) => setDeleteTarget({ mode: "single", contact: c })}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>}
          {hasMoreContacts && (
            <div ref={loadMoreRef} className="flex justify-center py-3">
              <Button
                variant="ghost"
                data-testid="button-load-more-contacts"
                onClick={() => setRenderLimit(limit => limit + CONTACTS_RENDER_BATCH)}
              >
                {t("common.loadMore")}
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Add Contact Dialog */}
      <Dialog open={showAddDialog} onOpenChange={(o) => { setShowAddDialog(o); if (!o) { setAddError(""); setNewContact({ name: "", phone: "", email: "" }); } }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-center text-lg font-semibold">
              {t("contacts.addNewContact", "Add New Contact")}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-2">
            <div>
              <Label htmlFor="new-contact-name">{t("contacts.fieldName", "Name")}</Label>
              <Input
                dir="auto"
                value={newContact.name}
                onChange={(e) => setNewContact((p) => ({ ...p, name: e.target.value }))}
                placeholder={t("crmUi.contactName")}
                id="new-contact-name"
                data-testid="input-new-contact-name"
              />
            </div>
            <div>
              <Label htmlFor="new-contact-phone">{t("contacts.fieldPhone", "Phone")}</Label>
              <Input
                dir="ltr"
                value={newContact.phone}
                onChange={(e) => setNewContact((p) => ({ ...p, phone: e.target.value }))}
                placeholder="+1234567890"
                id="new-contact-phone"
                data-testid="input-new-contact-phone"
              />
            </div>
            <div>
              <Label htmlFor="new-contact-email">{t("contacts.fieldEmail", "Email")}</Label>
              <Input
                type="email"
                dir="ltr"
                value={newContact.email}
                onChange={(e) => setNewContact((p) => ({ ...p, email: e.target.value }))}
                placeholder="email@example.com"
                id="new-contact-email"
                data-testid="input-new-contact-email"
              />
            </div>
            {addError && <p role="alert" className="text-sm text-red-500">{addError === "name" ? t("contacts.nameRequired") : addError === "identity" ? t("crmDetails.identityRequired") : addError === "session" ? t("crmDetails.expired") : t("crmDetails.createFailed")}</p>}
            <Button
              className="w-full bg-emerald-500 hover:bg-emerald-600 text-white"
              onClick={() => {
                if (!newContact.name.trim()) { setAddError("name"); return; }
                addMutation.mutate(newContact);
              }}
              disabled={addMutation.isPending}
              data-testid="button-save-new-contact"
            >
              {addMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : t("contacts.addContact", "Add Contact")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Notes Popup */}
      <Dialog open={!!notesContact} onOpenChange={(o) => !o && setNotesContact(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <StickyNote className="w-4 h-4 text-amber-500" />
              {t("crmDetails.teamNotesFor", { name: notesContact?.name })}
            </DialogTitle>
          </DialogHeader>
          <div className="overflow-y-auto max-h-[420px] space-y-3 pe-1 py-1">
            {notesLoading && (
              <div className="flex items-center gap-2 text-gray-400 py-8 justify-center">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span className="text-sm">{t("crmUi.loadingNotes")}</span>
              </div>
            )}
            {!notesLoading && notesFailed && <p role="alert">{t("crmUi.notesFailed")}</p>}
            {!notesLoading && !notesFailed && notesList.length === 0 && (
              <div className="py-10 text-center text-gray-400 text-sm">{t("crmUi.noContactNotes")}</div>
            )}
            {!notesLoading && notesList.map((note: any) => (
              <div key={note.id} className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
                <p dir="auto" className="text-sm text-gray-800 leading-relaxed whitespace-pre-wrap">{note.content}</p>
                <p className="text-xs text-gray-400 mt-2 flex items-center gap-1">
                  <span className="font-semibold text-amber-600">{note.createdByName || t("crmDetails.teamMember")}</span>
                  {note.createdAt && (
                    <span>· {formatRegionalRelativeTime(new Date(note.createdAt), i18n.language)}</span>
                  )}
                </p>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* Snapshot Dialog */}
      <Dialog open={!!snapshotContact} onOpenChange={(o) => !o && setSnapshotContact(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-violet-500" />
              {t("crmDetails.snapshotFor", { name: snapshotContact?.name })}
            </DialogTitle>
          </DialogHeader>
          <div className="py-3 min-h-[80px]">
            {snapshotLoading ? (
              <div className="flex items-center gap-2 text-gray-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span className="text-sm">{t("crmUi.generatingSnapshot")}</span>
              </div>
            ) : snapshotError ? (
              <p className="text-sm text-red-500">{t("crmDetails.snapshotFailed")}</p>
            ) : snapshotText ? (
              <p dir="auto" className="text-gray-700 text-sm leading-relaxed">{snapshotText}</p>
            ) : (
              <p className="text-gray-400 text-sm italic">
                {t("crmDetails.noSnapshot")}
              </p>
            )}
          </div>
          {snapshotText && (
            <p className="text-xs text-gray-400 border-t pt-3 flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-violet-400" />
              {t("crmDetails.snapshotHint")}
            </p>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleteTarget} onOpenChange={(o) => { if (!o && !deletePending) setDeleteTarget(null); }}>
        <DialogContent className="sm:max-w-md" data-testid="dialog-delete-contacts">
          <DialogHeader>
            <DialogTitle className="text-red-600">
              {deleteTarget?.mode === "single"
                ? t("crmDetails.deleteContact", { name: deleteTarget.contact.name })
                : t("crmDetails.deleteContacts", { count: deleteTarget?.ids.length ?? 0 })}
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {deleteTarget?.mode === "single"
              ? t("contactProfile.deleteWarning")
              : t("contactProfile.bulkDeleteWarning")}
          </p>
          {deleteExtraWarning ? (
            <p className="text-sm text-amber-800 bg-amber-50 border border-amber-100 rounded-md px-3 py-2" data-testid="contacts-delete-extra-warning">
              {deleteExtraWarning}
            </p>
          ) : null}
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              variant="outline"
              onClick={() => setDeleteTarget(null)}
              disabled={deletePending}
              data-testid="button-cancel-delete-contacts"
            >
              {t("inboxUi.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={deletePending}
              data-testid="button-confirm-delete-contacts"
              onClick={() => {
                if (!deleteTarget) return;
                if (deleteTarget.mode === "single") {
                  deleteSingleMutation.mutate(deleteTarget.contact);
                } else {
                  deleteBulkMutation.mutate(deleteTarget.ids);
                }
              }}
            >
              {deletePending ? <Loader2 className="w-4 h-4 animate-spin me-2" /> : null}
              {deleteTarget?.mode === "single" ? t("inboxUi.deleteContact") : t("crmUi.deleteSelected")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

