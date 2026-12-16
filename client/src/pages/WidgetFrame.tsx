import { openRecovery } from "@/lib/webchatRecovery";
import { recoveryCopy } from "@shared/webchatWidgetLocale";
import { saveWebchatPending, removeWebchatPending, listWebchatPending, webchatRetryDelay, type WebchatOutboxEntry } from "@/lib/webchatOutbox";
import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo } from "react";
import { useRoute, useSearch } from "wouter";
import { Loader2, Paperclip, Send, X } from "lucide-react";
import { NoIndexHelmet } from "@/components/NoIndexHelmet";
import { loadOrRotateWebchatVisitorId } from "@shared/webchatVisitorId";
import { WebchatMediaBubble } from "@/components/webchat/WebchatMediaBubble";
import { WebchatDocumentBubble } from "@/components/webchat/WebchatDocumentBubble";
import { WebchatFormCard } from "@/components/webchat/WebchatFormCard";
import {
  WebchatMessageErrorBoundary,
  WidgetFrameErrorBoundary,
} from "@/components/webchat/WidgetFrameErrorBoundary";
import { WEBCHAT_IMAGE_MAX_BYTES } from "@shared/webchatImagePolicy";
import { sanitizeWebchatFormDefinition, type WebchatFormDefinition } from "@shared/webchatStructuredForm";
import { WebchatLinkedText } from "@/components/webchat/WebchatLinkedText";
import { WebchatPanelHeader } from "@/components/webchat/WebchatPanelHeader";
import { WebchatQuickReplyButtons } from "@/components/webchat/WebchatQuickReplyButtons";
import {
  resolveWebchatPanelHeaderPaint,
  webchatBrandingReadyMessage,
  widgetLogoAllowedHttpsHosts,
  type PublicWebchatPresentation,
} from "@shared/webchatWidgetBranding";
import {
  WEBCHAT_POLL_BACKOFF_MS,
  WEBCHAT_POLL_HIDDEN_MS,
  WEBCHAT_POLL_VISIBLE_MS,
} from "@shared/webchatPollPolicy";
import {
  decideWebchatScrollAction,
  mergeWebchatPolledMessages,
  webchatIsNearBottom,
  webchatMessageIds,
} from "@shared/webchatWidgetScroll";
import {
  nextWidgetHrefLocale,
  resolveWidgetDisplayLocale,
  resolveWidgetStaticLocale,
  sanitizeWidgetLocaleParam,
  widgetChromeCopyForLocale,
  widgetChromeDir,
  type WidgetChromeCopy,
} from "@shared/webchatWidgetLocale";
import { parseTrustedParentPageContextMessage } from "@shared/webchatPageContextMessage";
import { webchatTeaserGateMessage } from "@shared/webchatPageRuleTeaser";
import {
  decidePageRuleEngagement,
  readShownPageRuleKeys,
  shouldApplyPageRulePrefill,
  shownPageRulesStorageKey,
  transcriptHasPendingVisitorInput,
  WEBCHAT_HUMAN_TAKEOVER_HEADER,
  writeShownPageRuleKeys,
} from "@shared/webchatPageRuleEngagement";
import { resolveComposerEnterAction } from "@shared/composerKeyboard";
import {
  nextComposerTextareaLayout,
  WIDGET_COMPOSER_TEXTAREA_MAX_PX,
  WIDGET_COMPOSER_TEXTAREA_MIN_PX,
} from "@shared/composerTextareaHeight";

interface ButtonOption {
  label: string;
  value: string;
  nextNodeId?: string;
}

interface ChatMessage {
  id: string;
  direction: "inbound" | "outbound";
  content: string | null;
  contentType: string;
  mediaUrl: string | null;
  mediaFilename?: string | null;
  createdAt: string;
  status?: string | null;
  templateVariables?: {
    chatbotButtons?: ButtonOption[];
    webchatForm?: WebchatFormDefinition;
  } | null;
}

const POLL_INTERVAL = WEBCHAT_POLL_VISIBLE_MS;

export type WebchatWidgetProps = {
  widgetId: string;
  recoveryVisitor?: string;
  /**
   * When set, `/api/webchat/.../settings` matches `pageRules` against this URL (hosted `/chat` page).
   * If omitted, optional query `parentUrl` on the iframe URL is used the same way (script-based iframe install).
   */
  resolvePageHref?: string | null;
};

/**
 * Embeddable web chat (used by `/widget-frame/:id` iframe and full-page `/chat/:id` hosted link).
 */
export function WebchatWidget({ widgetId, resolvePageHref, recoveryVisitor }: WebchatWidgetProps) {
  const searchString = useSearch();
  const urlGreeting = useMemo(() => {
    try {
      return new URLSearchParams(searchString).get("greeting");
    } catch {
      return null;
    }
  }, [searchString]);
  const urlPrefill = useMemo(() => {
    try {
      return new URLSearchParams(searchString).get("prefill");
    } catch {
      return null;
    }
  }, [searchString]);
  const urlLeadSource = useMemo(() => {
    try {
      return new URLSearchParams(searchString).get("source");
    } catch {
      return null;
    }
  }, [searchString]);
  const urlLocale = useMemo(() => {
    try {
      return sanitizeWidgetLocaleParam(new URLSearchParams(searchString).get("locale"));
    } catch {
      return "";
    }
  }, [searchString]);

  /** Parent page URL passed by script embed so page rules can match the host site, not the iframe path. */
  const parentUrlForRules = useMemo(() => {
    try {
      const raw = new URLSearchParams(searchString).get("parentUrl");
      if (!raw?.trim()) return null;
      return raw.trim().slice(0, 4000);
    } catch {
      return null;
    }
  }, [searchString]);

  const ruleMatchHref = useMemo(() => {
    if (resolvePageHref != null && resolvePageHref !== "") return resolvePageHref;
    return parentUrlForRules;
  }, [resolvePageHref, parentUrlForRules]);

  const initialParentHref = useMemo(() => {
    const preferred = ruleMatchHref != null && ruleMatchHref !== "" ? ruleMatchHref : "";
    if (preferred) return preferred.slice(0, 4000);
    if (typeof document === "undefined") return null;
    const referrer = String(document.referrer || "").trim();
    if (!referrer) return null;
    try {
      const parsed = new URL(referrer);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
      return referrer.slice(0, 4000);
    } catch {
      return null;
    }
  }, [ruleMatchHref]);

  const [parentPageHref, setParentPageHref] = useState<string | null>(initialParentHref);
  const [parentPageLocale, setParentPageLocale] = useState(() =>
    resolveWidgetDisplayLocale({ href: initialParentHref, explicit: urlLocale, widgetId }),
  );
  const [parentPageTitle, setParentPageTitle] = useState("");
  const expectedParentOrigin = useMemo(() => {
    const href = parentPageHref || initialParentHref;
    if (!href) return "";
    try {
      const parsed = new URL(href);
      return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : "";
    } catch {
      return "";
    }
  }, [parentPageHref, initialParentHref]);
  const [isLoading, setIsLoading] = useState(true);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [historyReady, setHistoryReady] = useState(false);
  const pageSettingsKey = JSON.stringify([widgetId, parentPageHref, parentPageLocale, urlLocale]);
  const [loadedPageSettingsKey, setLoadedPageSettingsKey] = useState<string | null>(null);
  const pageSettingsReady = loadedPageSettingsKey === pageSettingsKey;
  const [inputText, setInputText] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [visitorId, setVisitorId] = useState<string | null>(null);
  const [presentation, setPresentation] = useState<PublicWebchatPresentation | null>(null);
  const [settingsWelcome, setSettingsWelcome] = useState(
    "Hi! How can we help you today?"
  );
  const [apiPrefill, setApiPrefill] = useState("");
  const [suggestedQuestions, setSuggestedQuestions] = useState<string[]>([]);
  const [pageRuleKey, setPageRuleKey] = useState<string | null>(null);
  const [pageRuleDismissed, setPageRuleDismissed] = useState(false);
  const [shownRuleKeys, setShownRuleKeys] = useState<string[]>([]);
  const [humanTakeover, setHumanTakeover] = useState(false);
  const [composerDirty, setComposerDirty] = useState(false);
  const [prefillApplied, setPrefillApplied] = useState(false);
  const [ctaLabel, setCtaLabel] = useState("");
  const [ctaUrl, setCtaUrl] = useState("");
  const [chromeCopy, setChromeCopy] = useState<WidgetChromeCopy>(() =>
    widgetChromeCopyForLocale(resolveWidgetStaticLocale({ explicit: urlLocale })),
  );
  const [widgetLocale, setWidgetLocale] = useState(() => resolveWidgetStaticLocale({ explicit: urlLocale }));
  const [leadForm, setLeadForm] = useState<WebchatFormDefinition | null>(null);
  const [submittedFormIds, setSubmittedFormIds] = useState<Set<string>>(new Set());
  const [clickedButtons, setClickedButtons] = useState<Set<string>>(new Set());
  const [widgetUnavailable, setWidgetUnavailable] = useState(false);
  const [pollError, setPollError] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [composerHeightPx, setComposerHeightPx] = useState(WIDGET_COMPOSER_TEXTAREA_MIN_PX);
  const [composerOverflowY, setComposerOverflowY] = useState<"hidden" | "auto">("hidden");
  const [composerIsMobile, setComposerIsMobile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingUploadsRef = useRef<Map<string, File>>(new Map());
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollBackoffIndexRef = useRef(0);
  const stickToBottomRef = useRef(true);
  const prevMessageIdsRef = useRef<string[]>([]);
  const revealedFormIdsRef = useRef<Set<string>>(new Set());
  const userInitiatedScrollRef = useRef(false);
  const expectFormConfirmationRef = useRef(false);
  const preserveScrollTopRef = useRef<number | null>(null);
  const pageRuleKeyRef = useRef<string | null>(null);
  const settingsReadyRef = useRef(false);
  const activePageRuleRef = useRef<string | null>(null);
  const lastPrefixedLocaleRef = useRef(
    nextWidgetHrefLocale(initialParentHref, {}).lastPrefixedLocale,
  );
  const userId = widgetId;
  const [recovery, setRecovery] = useState<"blocked" | "waiting" | "moved" | "retry" | null>(null);
  const unsent = useRef<WebchatOutboxEntry | null>(null);
  const transferLock = useRef(false);
  const copy = recoveryCopy[widgetLocale];
  const recover = async () => {
    const entry = unsent.current;
    if (!entry || transferLock.current || widgetUnavailable || entry.widgetId !== widgetId) return;
    transferLock.current = true;
    setRecovery("waiting");
    try {
      await openRecovery(entry, widgetLocale);
      setRecovery("moved");
      setInputText("");
      setPendingFile(null);
      pendingUploadsRef.current.delete(entry.id);
      unsent.current = null;
      setVisitorId(null);
    } catch {
      transferLock.current = false;
      setRecovery("retry");
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const coarse = window.matchMedia("(pointer: coarse)");
    const update = () => setComposerIsMobile(coarse.matches);
    update();
    coarse.addEventListener("change", update);
    return () => coarse.removeEventListener("change", update);
  }, []);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const next = nextComposerTextareaLayout(
      el.scrollHeight,
      WIDGET_COMPOSER_TEXTAREA_MIN_PX,
      WIDGET_COMPOSER_TEXTAREA_MAX_PX,
    );
    setComposerHeightPx(next.heightPx);
    setComposerOverflowY(next.overflowY);
    el.style.height = `${next.heightPx}px`;
  }, [inputText]);

  useEffect(() => {
    if (!userId) return;
    if (recoveryVisitor) {
      setVisitorId(recoveryVisitor);
      return;
    }
    const storageKey = `wchat_visitor_${userId}`;
    let stored: string | null = null;
    try { stored = localStorage.getItem(storageKey); } catch { /* blocked third-party storage */ }
    const { visitorId: vid } = loadOrRotateWebchatVisitorId(stored);
    try { localStorage.setItem(storageKey, vid); } catch { /* retain identity for this mount */ }
    setVisitorId(vid);
    try {
      setShownRuleKeys(readShownPageRuleKeys(localStorage.getItem(shownPageRulesStorageKey(userId, vid))));
    } catch { setShownRuleKeys([]); }
  }, [userId, recoveryVisitor]);

  const markRuleShown = useCallback((ruleKey: string) => {
    if (!userId || !visitorId || !ruleKey) return;
    setShownRuleKeys((prev) => {
      const next = writeShownPageRuleKeys(prev, ruleKey);
      try {
        localStorage.setItem(shownPageRulesStorageKey(userId, visitorId), JSON.stringify(next));
      } catch {
        /* private mode */
      }
      return next;
    });
  }, [userId, visitorId]);

  useEffect(() => {
    if (!userId || typeof window === "undefined") return;
    const onMessage = (event: MessageEvent) => {
      const parsed = parseTrustedParentPageContextMessage(event, {
        widgetId: userId,
        expectedParentOrigin,
        expectedSource: window.parent,
      });
      if (!parsed) return;
      setParentPageHref((prev) => (prev === parsed.href ? prev : parsed.href));
      setParentPageLocale((prev) => {
        const live = sanitizeWidgetLocaleParam(parsed.locale);
        const next = nextWidgetHrefLocale(
          parsed.href,
          { lastPrefixedLocale: lastPrefixedLocaleRef.current },
          { explicit: live || prev || urlLocale, widgetId: userId },
        );
        lastPrefixedLocaleRef.current = next.lastPrefixedLocale;
        return next.locale;
      });
      setParentPageTitle(parsed.pageTitle || "");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [userId, expectedParentOrigin, urlLocale]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    if (!settingsReadyRef.current) setIsLoading(true);

    const settingsQs = new URLSearchParams();
    if (parentPageHref) settingsQs.set("href", parentPageHref);
    const displayLocale = resolveWidgetDisplayLocale({
      href: parentPageHref,
      widgetId: userId,
      explicit: parentPageLocale || urlLocale,
    });
    if (displayLocale) settingsQs.set("locale", displayLocale);
    const settingsUrl = settingsQs.toString()
      ? `/api/webchat/${userId}/settings?${settingsQs.toString()}`
      : `/api/webchat/${userId}/settings`;

    fetch(settingsUrl, { cache: "no-store" })
      .then(async (r) => {
        if (cancelled) return;
        if (!r.ok) {
          const fallback = resolveWebchatPanelHeaderPaint({ settingsStatus: "failed" });
          setPresentation(fallback.presentation);
          setWidgetUnavailable(true);
          setIsLoading(false);
          return;
        }
        const data = await r.json();
        if (cancelled) return;
        const settings = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
        const painted = resolveWebchatPanelHeaderPaint({
          settingsStatus: "ready",
          settings,
          businessName: typeof data?.businessName === "string" ? data.businessName : "",
          agentName: typeof data?.agentName === "string" ? data.agentName : "",
          chatGreeting: typeof data?.chatGreeting === "string" ? data.chatGreeting : undefined,
          chatPrefill: typeof data?.chatPrefill === "string" ? data.chatPrefill : undefined,
          suggestedQuestions: Array.isArray(data?.suggestedQuestions)
            ? data.suggestedQuestions
            : undefined,
          ctaLabel: typeof data?.ctaLabel === "string" ? data.ctaLabel : undefined,
          ctaUrl: typeof data?.ctaUrl === "string" ? data.ctaUrl : undefined,
          appOrigin: typeof window !== "undefined" ? window.location.origin : undefined,
          allowedLogoHttpsHosts: widgetLogoAllowedHttpsHosts([
            typeof window !== "undefined" ? window.location.origin : "",
            typeof settings.logoUrl === "string" ? settings.logoUrl : "",
          ]),
        });
        const nextPresentation = painted.presentation;
        setPresentation(nextPresentation);
        setSettingsWelcome(nextPresentation.chatGreeting || nextPresentation.welcomeMessage);
        if (typeof data?.chatPrefill === "string") setApiPrefill(data.chatPrefill);
        else setApiPrefill("");
        if (Array.isArray(data?.suggestedQuestions)) {
          setSuggestedQuestions(
            data.suggestedQuestions.filter((q: unknown): q is string => typeof q === "string" && q.trim().length > 0),
          );
        } else {
          setSuggestedQuestions([]);
        }
        const nextRuleKey =
          typeof data?.pageRuleKey === "string" && data.pageRuleKey.trim() ? data.pageRuleKey.trim() : null;
        if (pageRuleKeyRef.current !== nextRuleKey) {
          pageRuleKeyRef.current = nextRuleKey;
          setPageRuleDismissed(false);
        }
        setPageRuleKey(nextRuleKey);
        settingsReadyRef.current = true;
        setLoadedPageSettingsKey(pageSettingsKey);
        if (typeof data?.ctaLabel === "string") setCtaLabel(data.ctaLabel);
        else setCtaLabel("");
        if (typeof data?.ctaUrl === "string") setCtaUrl(data.ctaUrl);
        else setCtaUrl("");
        setLeadForm(sanitizeWebchatFormDefinition(data?.leadForm));
        const resolvedLocale = resolveWidgetDisplayLocale({
          href: parentPageHref,
          widgetId: userId,
          explicit: typeof data?.locale === "string" ? data.locale : parentPageLocale || urlLocale,
        });
        setWidgetLocale(resolvedLocale);
        const fromApi = data?.chromeCopy && typeof data.chromeCopy === "object" ? data.chromeCopy as Partial<WidgetChromeCopy> : null;
        setChromeCopy({ ...widgetChromeCopyForLocale(resolvedLocale), ...fromApi });
        if (typeof document !== "undefined") {
          document.documentElement.lang = resolvedLocale;
          document.documentElement.dir = widgetChromeDir(resolvedLocale);
        }
        setWidgetUnavailable(false);
        setIsLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        const fallback = resolveWebchatPanelHeaderPaint({ settingsStatus: "failed" });
        setPresentation(fallback.presentation);
        setWidgetUnavailable(true);
        setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, parentPageHref, parentPageLocale, urlLocale, pageSettingsKey]);

  useLayoutEffect(() => {
    if (!presentation || !userId || !expectedParentOrigin || window.parent === window) return;
    const payload = webchatBrandingReadyMessage(userId);
    try {
      window.parent.postMessage(payload, expectedParentOrigin);
    } catch {
      /* parent may be inaccessible; never retry with an unrestricted origin */
    }
  }, [presentation, userId, expectedParentOrigin]);

  useEffect(() => {
    // The iframe URL is an installation-time snapshot; live settings own page copy.
    // Wait for history so a returning visitor never receives a starter draft.
    if (!historyReady || !pageSettingsReady) return;
    const prefill = parentPageHref ? apiPrefill : urlPrefill || apiPrefill || "";
    if (
      !shouldApplyPageRulePrefill({
        transcriptCount: messages.length,
        composerDirty,
        alreadyApplied: prefillApplied,
        prefill,
      })
    ) {
      return;
    }
    setInputText(prefill);
    setPrefillApplied(true);
  }, [urlPrefill, apiPrefill, messages.length, composerDirty, prefillApplied, historyReady, parentPageHref, pageSettingsReady]);

  const fetchMessages = useCallback(async (): Promise<boolean> => {
    if (!userId || !visitorId) return false;
    try {
      const qs =
        parentPageHref != null && parentPageHref !== ""
          ? `?href=${encodeURIComponent(parentPageHref)}`
          : "";
      const res = await fetch(`/api/webchat/${userId}/${visitorId}/messages${qs}`);
      if (!res.ok) {
        setPollError(true);
        return false;
      }
      setHumanTakeover(res.headers.get(WEBCHAT_HUMAN_TAKEOVER_HEADER) === "1");
      const data: unknown = await res.json();
      if (!Array.isArray(data)) {
        setPollError(true);
        return false;
      }
      setPollError(false);
      const incoming = data.filter((m: unknown): m is ChatMessage => {
        if (!m || typeof m !== "object") return false;
        const row = m as ChatMessage;
        if (typeof row.id !== "string" || !row.id) return false;
        if (row.direction !== "inbound" && row.direction !== "outbound") return false;
        return row.direction !== "outbound" || row.status !== "failed";
      });
      const pendingIds = new Set((await listWebchatPending(userId, visitorId).catch(() => [])).map(entry => entry.id));
      setMessages((prev) => {
        const retained = prev.filter(row => pendingIds.has(row.id));
        const merged = mergeWebchatPolledMessages(prev, [...incoming, ...retained]);
        if (merged !== prev) {
          const scroller = scrollerRef.current;
          if (scroller && webchatMessageIds(prev).join("\n") === webchatMessageIds(merged).join("\n")) {
            preserveScrollTopRef.current = scroller.scrollTop;
          }
        }
        return merged;
      });
      setHistoryReady(true);
      return true;
    } catch {
      setPollError(true);
      return false;
    }
  }, [userId, visitorId, parentPageHref]);

  const fetchMessagesRef = useRef(fetchMessages);
  fetchMessagesRef.current = fetchMessages;

  // Visibility-aware poll: pause when hidden (WEBCHAT_POLL_HIDDEN_MS === 0), bounded backoff on errors.
  useEffect(() => {
    if (!visitorId || widgetUnavailable) return;
    let cancelled = false;

    const arm = (delayMs: number) => {
      if (pollRef.current) clearTimeout(pollRef.current);
      pollRef.current = setTimeout(() => {
        void tick();
      }, delayMs);
    };

    const tick = async () => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      const ok = await fetchMessagesRef.current();
      if (cancelled) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (ok) {
        pollBackoffIndexRef.current = 0;
        arm(POLL_INTERVAL);
        return;
      }
      const idx = Math.min(pollBackoffIndexRef.current, WEBCHAT_POLL_BACKOFF_MS.length - 1);
      pollBackoffIndexRef.current = Math.min(idx + 1, WEBCHAT_POLL_BACKOFF_MS.length - 1);
      arm(WEBCHAT_POLL_BACKOFF_MS[idx]);
    };

    const onVisibility = () => {
      if (typeof document === "undefined") return;
      if (document.visibilityState === "visible") {
        pollBackoffIndexRef.current = 0;
        void tick();
        return;
      }
      if (WEBCHAT_POLL_HIDDEN_MS === 0 && pollRef.current) {
        clearTimeout(pollRef.current);
        pollRef.current = null;
      }
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    if (typeof document === "undefined" || document.visibilityState === "visible") {
      void tick();
    }

    return () => {
      cancelled = true;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
      if (pollRef.current) {
        clearTimeout(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [visitorId, widgetUnavailable]);

  const syncStickToBottom = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    stickToBottomRef.current = webchatIsNearBottom(
      scroller.scrollTop,
      scroller.scrollHeight,
      scroller.clientHeight,
    );
  }, []);

  const applyScrollDecision = useCallback((action: ReturnType<typeof decideWebchatScrollAction>) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    if (action.action === "preserve") {
      if (preserveScrollTopRef.current != null) {
        scroller.scrollTop = preserveScrollTopRef.current;
        preserveScrollTopRef.current = null;
      }
      return;
    }
    preserveScrollTopRef.current = null;
    if (action.action === "bottom") {
      scroller.scrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      stickToBottomRef.current = true;
      return;
    }
    if (action.action === "form-start" && action.messageId) {
      const target = scroller.querySelector(`[data-testid="webchat-form-msg-${action.messageId}"]`);
      if (target) target.scrollIntoView({ block: "start", inline: "nearest", behavior: "auto" });
      else scroller.scrollTop = 0;
      stickToBottomRef.current = false;
      revealedFormIdsRef.current.add(action.messageId);
      return;
    }
    if (action.action === "confirmation" && action.messageId) {
      const target = scroller.querySelector(`[data-testid="msg-${action.messageId}"]`);
      target?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "auto" });
      expectFormConfirmationRef.current = false;
      syncStickToBottom();
    }
  }, [syncStickToBottom]);

  const deduped = useMemo(
    () =>
      Array.from(
        new Map(
          messages
            .filter((m) => typeof m?.id === "string" && m.id.length > 0)
            .map((m) => [m.id, m]),
        ).values(),
      ),
    [messages],
  );

  const pendingVisitorInput = transcriptHasPendingVisitorInput(deduped);
  const alreadyShownRule = Boolean(pageRuleKey && shownRuleKeys.includes(pageRuleKey));
  const pageRulePresentation = decidePageRuleEngagement({
    hasMatch: historyReady && pageSettingsReady && Boolean(pageRuleKey),
    ruleKey: pageRuleKey,
    alreadyShown: alreadyShownRule,
    activeThisMount: Boolean(pageRuleKey && activePageRuleRef.current === pageRuleKey),
    dismissed: pageRuleDismissed,
    transcriptCount: deduped.length,
    humanTakeover,
    pendingVisitorInput,
  });

  useEffect(() => {
    if ((pageRulePresentation === "empty" || pageRulePresentation === "card") && pageRuleKey) {
      activePageRuleRef.current = pageRuleKey;
      markRuleShown(pageRuleKey);
    }
  }, [pageRulePresentation, pageRuleKey, markRuleShown, visitorId]);

  useEffect(() => {
    if (!userId || !expectedParentOrigin || window.parent === window) return;
    const gateReason = humanTakeover ? "takeover" : pendingVisitorInput ? "pending_chatbot" : null;
    const payload = webchatTeaserGateMessage(userId, Boolean(gateReason), gateReason);
    try {
      window.parent.postMessage(payload, expectedParentOrigin);
    } catch {
      /* parent may be inaccessible; never retry with an unrestricted origin */
    }
  }, [userId, humanTakeover, pendingVisitorInput, expectedParentOrigin]);

  useLayoutEffect(() => {
    const decision = decideWebchatScrollAction({
      prevIds: prevMessageIdsRef.current,
      nextMessages: deduped,
      nearBottom: stickToBottomRef.current,
      userInitiated: userInitiatedScrollRef.current,
      alreadyRevealedFormIds: revealedFormIdsRef.current,
      expectConfirmation: expectFormConfirmationRef.current,
    });
    prevMessageIdsRef.current = webchatMessageIds(deduped);
    userInitiatedScrollRef.current = false;
    applyScrollDecision(decision);
  }, [deduped, applyScrollDecision]);

  useLayoutEffect(() => {
    if (!leadForm || submittedFormIds.has(leadForm.id)) return;
    if (deduped.some((m) => m.contentType === "form" || m.contentType === "form_result")) return;
    if (revealedFormIdsRef.current.has("__settings_lead_form__")) return;
    const target = scrollerRef.current?.querySelector('[data-testid="webchat-settings-lead-form"]');
    if (!target) return;
    target.scrollIntoView({ block: "start", inline: "nearest", behavior: "auto" });
    stickToBottomRef.current = false;
    revealedFormIdsRef.current.add("__settings_lead_form__");
  }, [leadForm, submittedFormIds, deduped]);

  const markFailed = useCallback((optId: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === optId ? { ...m, status: "failed" } : m)),
    );
  }, []);

  const sendingRef = useRef(false);
  const sendMessage = useCallback(async (
    text: string,
    retryId?: string,
    fileOverride?: File | null,
    meta?: { pageRuleActionIndex?: number },
  ) => {
    if (unsent.current || transferLock.current) return;
    const file = fileOverride || (!retryId ? pendingFile : pendingUploadsRef.current.get(retryId) || null);
    if ((!text.trim() && !file) || !userId || !visitorId || isSending || sendingRef.current || widgetUnavailable) return;
    const pageRuleActionKey =
      typeof meta?.pageRuleActionIndex === "number" ? `pr:${meta.pageRuleActionIndex}:${text}` : "";
    if (pageRuleActionKey && clickedButtons.has(pageRuleActionKey)) return;
    sendingRef.current = true;
    setIsSending(true);
    const optId = retryId || `opt_${crypto.randomUUID()}`;
    if (file) pendingUploadsRef.current.set(optId, file);
    userInitiatedScrollRef.current = true;
    if (retryId) {
      setMessages((prev) =>
        prev.map((m) => (m.id === retryId ? { ...m, status: undefined } : m)),
      );
    } else {
      const optimisticMsg: ChatMessage = {
        id: optId,
        direction: "inbound",
        content: text || null,
        contentType: file ? "image" : "text",
        mediaUrl: file ? URL.createObjectURL(file) : null,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticMsg]);
      setAttachError(null);
    }

    try {
      const visitorLabel =
        urlLeadSource === "agent_page" ? "Agent Page Visitor" : "Website Visitor";
      const parentUrl = parentPageHref || (typeof window !== "undefined" ? window.location.href : undefined);
      const pageTitle = parentPageTitle || (!parentPageHref && typeof document !== "undefined" ? document.title : undefined);
      const saved = retryId ? (await listWebchatPending(userId, visitorId)).find(row => row.id === optId) : undefined;
      const entry: WebchatOutboxEntry = saved || {
        id: optId, widgetId: userId, visitorId, text, file: file || undefined,
        body: { visitorId, message: text, clientMessageId: optId, name: visitorLabel,
          source: urlLeadSource || undefined, parentUrl, pageTitle,
          referrer: typeof document !== "undefined" ? document.referrer || undefined : undefined,
          locale: widgetLocale,
          ...(typeof meta?.pageRuleActionIndex === "number" ? { pageRuleAction: { actionIndex: meta.pageRuleActionIndex } } : {}) },
        createdAt: new Date().toISOString(), attempts: 0, nextAttemptAt: 0,
      };
      // Commit locally BEFORE sending. Quota/private-mode failure leaves a failed draft and performs no request.
      try {
        await saveWebchatPending(entry);
      } catch (error) {
        // Only transfer fresh drafts that never reached fetch. Existing
        // receipts and retries stay under the normal outbox policy.
        if (retryId || window.parent === window || !entry.body.parentUrl) throw error;
        unsent.current = entry;
        setInputText(text);
        setMessages(previous => previous.filter(message => message.id !== optId));
        setRecovery("blocked");
        return;
      }
      if (!retryId) { setInputText(""); setPendingFile(null); }
      let res: Response;
      if (file) {
        const form = new FormData();
        form.append("file", file);
        form.append("visitorId", visitorId);
        if (text.trim()) form.append("caption", text.trim());
        form.append("uploadId", optId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80));
        form.append("name", visitorLabel);
        if (entry.body.source) form.append("source", String(entry.body.source));
        if (entry.body.parentUrl) form.append("parentUrl", String(entry.body.parentUrl));
        if (typeof document !== "undefined") {
          if (entry.body.pageTitle) form.append("pageTitle", String(entry.body.pageTitle));
          if (entry.body.referrer) form.append("referrer", String(entry.body.referrer));
        }
        if (entry.body.locale) form.append("locale", String(entry.body.locale));
        res = await fetch(`/api/webchat/${userId}/${visitorId}/media`, {
          method: "POST",
          body: form,
        });
      } else {
        res = await fetch(`/api/webchat/${userId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(entry.body),
        });
      }
      if (!res.ok) {
        entry.attempts += 1;
        const retryable = res.status === 429 || res.status >= 500;
        entry.nextAttemptAt = retryable ? Date.now() + webchatRetryDelay(entry.attempts - 1, Number(res.headers.get("Retry-After")) || 0) : Number.MAX_SAFE_INTEGER;
        await saveWebchatPending(entry);
        markFailed(optId);
        return;
      }
      await removeWebchatPending(userId, visitorId, optId);
      setMessages(previous => previous.filter(message => message.id !== optId));
      if (pageRuleActionKey) {
        setClickedButtons((prev) => new Set([...prev, pageRuleActionKey]));
        if (pageRuleKey) markRuleShown(pageRuleKey);
      }
      pendingUploadsRef.current.delete(optId);
      await new Promise((r) => setTimeout(r, 800));
      await fetchMessages();
    } catch (e) {
      console.error("Send error", e);
      try {
        const pending = (await listWebchatPending(userId, visitorId)).find(row => row.id === optId);
        if (pending) { pending.nextAttemptAt = Date.now() + webchatRetryDelay(pending.attempts++); await saveWebchatPending(pending); }
      } catch { /* Keep the visible composer/draft; never send without durable storage. */ }
      markFailed(optId);
    } finally {
      sendingRef.current = false;
      setIsSending(false);
      inputRef.current?.focus();
    }
  }, [userId, visitorId, isSending, widgetUnavailable, fetchMessages, urlLeadSource, parentPageHref, parentPageTitle, markFailed, pendingFile, widgetLocale, clickedButtons, pageRuleKey, markRuleShown]);

  useEffect(() => {
    if (!userId || !visitorId) return;
    let disposed = false;
    const restoreAndRetry = async () => {
      try {
        const entries = await listWebchatPending(userId, visitorId);
        if (disposed) return;
        for (const entry of entries) if (entry.file) pendingUploadsRef.current.set(entry.id, entry.file);
        setMessages(previous => {
          const ids = new Set(previous.map(message => message.id));
          return [...previous, ...entries.filter(entry => !ids.has(entry.id)).map(entry => ({
            id: entry.id, direction: "inbound" as const, content: entry.text,
            contentType: entry.file ? "image" : "text", mediaUrl: entry.file ? URL.createObjectURL(entry.file) : null,
            createdAt: entry.createdAt, status: "failed",
          }))];
        });
        const next = entries.find(entry => entry.nextAttemptAt <= Date.now());
        if (next && !isSending && !widgetUnavailable && navigator.onLine) await sendMessage(next.text, next.id, next.file || null);
      } catch { /* Browser storage denied: composer remains usable and retains its unsent text. */ }
    };
    void restoreAndRetry();
    const timer = window.setInterval(() => { void restoreAndRetry(); }, 15_000);
    window.addEventListener("online", restoreAndRetry);
    return () => { disposed = true; window.clearInterval(timer); window.removeEventListener("online", restoreAndRetry); };
  }, [userId, visitorId, isSending, widgetUnavailable, sendMessage, recovery, recoveryVisitor, pageSettingsReady]);

  const handleButtonClick = useCallback(async (msgId: string, btn: ButtonOption) => {
    // Prevent duplicate clicks
    const key = `${msgId}_${btn.value}`;
    if (clickedButtons.has(key)) return;
    setClickedButtons(prev => new Set([...prev, key]));

    // Also disable all buttons in this message
    setClickedButtons(prev => {
      const next = new Set(prev);
      next.add(msgId); // mark whole message as responded
      return next;
    });

    await sendMessage(btn.value);
  }, [clickedButtons, sendMessage]);

  const submitForm = useCallback(async (form: WebchatFormDefinition, values: Record<string, unknown>, messageId?: string) => {
    if (!userId || !visitorId || widgetUnavailable) throw new Error("Chat is unavailable.");
    const parentUrl = parentPageHref || (typeof window !== "undefined" ? window.location.href : undefined);
    const res = await fetch(`/api/webchat/${userId}/${visitorId}/forms`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        formId: form.id,
        values,
        messageId,
        parentUrl,
        source: urlLeadSource || undefined,
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(typeof data.error === "string" ? data.error : "Could not submit the form.");
    }
    setSubmittedFormIds((prev) => new Set([...prev, form.id]));
    expectFormConfirmationRef.current = true;
    await fetchMessages();
  }, [userId, visitorId, widgetUnavailable, parentPageHref, urlLeadSource, fetchMessages]);

  const handleAttachChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (e.target) e.target.value = "";
    if (!file) return;
    const mime = (file.type || "").toLowerCase();
    if (!["image/jpeg", "image/jpg", "image/png", "image/webp"].includes(mime)) {
      setAttachError(chromeCopy.attachTypeError);
      return;
    }
    if (file.size > WEBCHAT_IMAGE_MAX_BYTES) {
      setAttachError(chromeCopy.attachSizeError);
      return;
    }
    setAttachError(null);
    setPendingFile(file);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const composing =
      e.nativeEvent.isComposing || (typeof e.keyCode === "number" && e.keyCode === 229);
    const decision = resolveComposerEnterAction({
      channel: "webchat",
      isMobile: composerIsMobile,
      key: e.key,
      shiftKey: e.shiftKey,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      canSend: Boolean(inputText.trim() || pendingFile) && !isSending && !widgetUnavailable && !isLoading,
      isComposing: composing,
    });
    if (decision.preventDefault) e.preventDefault();
    if (decision.action === "send") sendMessage(inputText);
  };

  if (recovery) {
    return (
      <div dir={widgetLocale === "he" ? "rtl" : "ltr"} className="flex h-full flex-col justify-center gap-4 overflow-auto bg-white p-5">
        <p role="status" data-testid="recovery-status">{copy[recovery]}</p>
        {inputText && <textarea readOnly data-testid="recovery-draft" className="w-full rounded border p-2" dir="auto" value={inputText} />}
        {pendingFile && <span className="truncate">{pendingFile.name}</span>}
        {(recovery === "blocked" || recovery === "retry") && (
          <button type="button" data-testid="recover-chat" className="rounded-lg bg-emerald-800 p-3 text-white" onClick={recover}>
            {copy.open}
          </button>
        )}
      </div>
    );
  }

  if (!userId) {
    return (
      <div className="flex h-full w-full min-w-0 items-center justify-center bg-gray-50">
        <p className="text-sm text-gray-500">Widget not found</p>
      </div>
    );
  }

  if (!presentation) {
    return (
      <div
        className="h-full w-full min-w-0 bg-transparent"
        data-testid="webchat-branding-pending"
        aria-busy="true"
        aria-hidden="true"
        style={{ visibility: "hidden" }}
      />
    );
  }

  const widgetColor = presentation.color;
  const accentColor = presentation.accentColor;
  const accentTextColor = presentation.accentForeground;

  return (
    <div
      className="flex h-full w-full min-w-0 max-w-full flex-col overflow-hidden bg-white"
      dir={widgetChromeDir(widgetLocale)}
      lang={widgetLocale}
    >
      {/* Header */}
      <WebchatPanelHeader presentation={presentation} />

      {/* Messages */}
      <div
        ref={scrollerRef}
        className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden bg-gray-50 p-3 space-y-2 [overflow-anchor:none]"
        data-testid="webchat-message-list"
        onScroll={syncStickToBottom}
      >
        {isLoading && (
          <div className="flex justify-center py-6" data-testid="webchat-loading">
            <Loader2 className="h-8 w-8 animate-spin" style={{ color: widgetColor }} />
          </div>
        )}
        {widgetUnavailable && !isLoading && (
          <p className="text-xs text-red-600" data-testid="text-settings-error" role="alert">
            {chromeCopy.chatUnavailable}
          </p>
        )}
        {pollError && (
          <p className="text-xs text-amber-800" data-testid="text-poll-error" role="status">
            {chromeCopy.pollError}
          </p>
        )}
        {/* Welcome bubble */}
        {!isLoading && historyReady && pageSettingsReady && !widgetUnavailable && deduped.length === 0 && (
          <div className="flex justify-start">
            <div className="min-w-0 max-w-[75%] break-words bg-white text-gray-800 rounded-2xl rounded-bl-none px-3 py-2 text-sm shadow-sm border border-gray-100 whitespace-pre-wrap [overflow-wrap:anywhere]">
              <WebchatLinkedText
                text={
                  pageRulePresentation === "empty"
                    ? settingsWelcome
                    : settingsWelcome
                }
              />
            </div>
          </div>
        )}
        {!isLoading && !widgetUnavailable && pageRulePresentation === "empty" && suggestedQuestions.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1" data-testid="webchat-page-rule-empty-actions">
            {suggestedQuestions.map((q, index) => (
              <button
                key={`${index}:${q}`}
                type="button"
                className="text-xs rounded-full border border-gray-200 bg-white px-2.5 py-1 text-gray-700 hover:bg-gray-50"
                data-testid={`webchat-page-rule-action-${index}`}
                onClick={() => sendMessage(q, undefined, null, { pageRuleActionIndex: index })}
              >
                {q}
              </button>
            ))}
          </div>
        )}
        {!isLoading && !widgetUnavailable && pageRulePresentation === "card" && (
          <div
            className="rounded-xl border border-gray-200 bg-white p-3 space-y-2 shadow-sm"
            data-testid="webchat-page-rule-card"
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm text-gray-800 whitespace-pre-wrap [overflow-wrap:anywhere]">{settingsWelcome}</p>
              <button
                type="button"
                className="shrink-0 text-gray-400 hover:text-gray-600"
                aria-label="Dismiss"
                data-testid="webchat-page-rule-dismiss"
                onClick={() => {
                  activePageRuleRef.current = null;
                  setPageRuleDismissed(true);
                  if (pageRuleKey) markRuleShown(pageRuleKey);
                }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {suggestedQuestions.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {suggestedQuestions.map((q, index) => (
                  <button
                    key={`${index}:${q}`}
                    type="button"
                    className="text-xs rounded-full border border-gray-200 bg-white px-2.5 py-1 text-gray-700 hover:bg-gray-50"
                    data-testid={`webchat-page-rule-action-${index}`}
                    onClick={() => sendMessage(q, undefined, null, { pageRuleActionIndex: index })}
                  >
                    {q}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )}
        {!isLoading && !widgetUnavailable && deduped.length === 0 && ctaLabel && ctaUrl && (
          <a
            href={ctaUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex text-xs font-medium underline"
            style={{ color: accentColor }}
          >
            {ctaLabel}
          </a>
        )}

        {!isLoading && !widgetUnavailable && leadForm && !submittedFormIds.has(leadForm.id) && !deduped.some((m) => m.contentType === "form" || m.contentType === "form_result") && (
          <WebchatMessageErrorBoundary>
          <div data-testid="webchat-settings-lead-form">
          <WebchatFormCard
            form={leadForm}
            widgetColor={accentColor}
            accentForeground={accentTextColor}
            disabled={widgetUnavailable}
            onSubmit={(values) => submitForm(leadForm, values)}
          />
          </div>
          </WebchatMessageErrorBoundary>
        )}

        {deduped.map((msg) => {
          const isOutbound = msg.direction === "outbound";
          const sendFailed = !isOutbound && msg.status === "failed";
          const rawButtons = msg.templateVariables?.chatbotButtons;
          const buttons: ButtonOption[] = Array.isArray(rawButtons)
            ? rawButtons.filter(
                (btn): btn is ButtonOption =>
                  !!btn &&
                  typeof btn === "object" &&
                  typeof btn.label === "string" &&
                  typeof btn.value === "string",
              )
            : [];
          const isButtonMessage = msg.contentType === "buttons" && buttons.length > 0;
          const formDef = sanitizeWebchatFormDefinition(msg.templateVariables?.webchatForm);
          const isFormMessage = msg.contentType === "form" && !!formDef && isOutbound;
          const laterInbound = deduped.some(
            (other) =>
              other.direction === "inbound" &&
              String(other.createdAt || "") > String(msg.createdAt || ""),
          );
          const messageResponded = clickedButtons.has(msg.id) || laterInbound;
          const formSubmitted = formDef ? submittedFormIds.has(formDef.id) || deduped.some((m) => m.contentType === "form_result") : false;

          return (
            <WebchatMessageErrorBoundary key={msg.id}>
            <div
              className={`flex ${isOutbound ? "justify-start" : "justify-end"}`}
              data-testid={`msg-${msg.id}`}
            >
              <div className="min-w-0 max-w-[80%]">
                {msg.contentType === "image" && msg.mediaUrl ? (
                  <WebchatMediaBubble
                    src={msg.mediaUrl}
                    caption={msg.content}
                    isOutbound={isOutbound}
                    sendFailed={sendFailed}
                    widgetColor={accentColor}
                    accentForeground={accentTextColor}
                  />
                ) : (msg.contentType === "document" || msg.contentType === "application/pdf") && msg.mediaUrl ? (
                  <WebchatDocumentBubble
                    src={msg.mediaUrl}
                    filename={msg.mediaFilename}
                    caption={msg.content}
                    isOutbound={isOutbound}
                    sendFailed={sendFailed}
                    widgetColor={accentColor}
                    accentForeground={accentTextColor}
                  />
                ) : (msg.content || msg.contentType === "buttons") ? (
                  <div
                    className={`px-3 py-2 rounded-2xl text-sm shadow-sm break-words [overflow-wrap:anywhere] ${
                      isOutbound
                        ? "bg-white text-gray-800 rounded-bl-none border border-gray-100"
                        : sendFailed
                          ? "bg-red-50 text-gray-800 rounded-br-none border border-red-200"
                          : "rounded-br-none"
                    }`}
                    style={
                      !isOutbound && !sendFailed
                        ? { background: accentColor, color: accentTextColor }
                        : {}
                    }
                  >
                    <WebchatLinkedText
                      text={msg.content}
                      className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                    />
                  </div>
                ) : null}

                {isFormMessage && formDef && (
                  <div className="mt-1.5 min-w-0" data-testid={`webchat-form-msg-${msg.id}`}>
                    <WebchatFormCard
                      form={formDef}
                      widgetColor={accentColor}
                      accentForeground={accentTextColor}
                      disabled={widgetUnavailable}
                      submitted={formSubmitted}
                      onSubmit={(values) => submitForm(formDef, values, msg.id)}
                    />
                  </div>
                )}
                {isButtonMessage && isOutbound && (
                  <>
                    <WebchatQuickReplyButtons
                      buttons={buttons}
                      accentColor={accentColor}
                      messageId={msg.id}
                      disabled={widgetUnavailable || messageResponded}
                      selectedValue={
                        buttons.find((btn) => clickedButtons.has(`${msg.id}_${btn.value}`))?.value
                      }
                      onSelect={(btn) => handleButtonClick(msg.id, btn)}
                    />
                    {messageResponded && (
                      <p className="text-xs text-gray-400 text-center">{chromeCopy.optionSelected}</p>
                    )}
                  </>
                )}
                {sendFailed && (
                  <div className="mt-1 flex items-center justify-end gap-2">
                    <p className="text-xs text-red-600" data-testid="text-delivery-error">
                      Message could not be delivered.
                    </p>
                    <button
                      type="button"
                      data-testid="btn-retry-send"
                      disabled={isSending || widgetUnavailable}
                      className="text-xs font-medium text-red-700 underline disabled:opacity-40"
                      onClick={() => sendMessage(msg.content || "", msg.id)}
                    >
                      Retry
                    </button>
                  </div>
                )}
              </div>
            </div>
            </WebchatMessageErrorBoundary>
          );
        })}
      </div>

      {/* Input */}
      <div className="min-w-0 border-t border-gray-100 p-3 bg-white flex-shrink-0">
        {widgetUnavailable && (
          <p className="text-xs text-red-600 mb-2" data-testid="text-widget-unavailable">
            {chromeCopy.chatUnavailable}
          </p>
        )}
        {attachError && (
          <p className="text-xs text-red-600 mb-2" data-testid="text-attach-error">
            {attachError}
          </p>
        )}
        {pendingFile && (
          <div className="mb-2 flex min-w-0 items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-2 py-1.5">
            <span className="min-w-0 flex-1 truncate text-xs text-gray-600" data-testid="text-pending-image">
              {pendingFile.name}
            </span>
            <button
              type="button"
              className="flex-shrink-0 text-gray-400 hover:text-gray-700"
              data-testid="btn-remove-image"
              onClick={() => setPendingFile(null)}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        <div className="flex min-w-0 gap-2 items-end">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            className="hidden"
            data-testid="input-chat-image"
            onChange={handleAttachChange}
          />
          <button
            type="button"
            data-testid="btn-attach-image"
            disabled={isSending || widgetUnavailable || isLoading}
            className="flex-shrink-0 w-9 h-9 rounded-xl border border-gray-200 flex items-center justify-center text-gray-500 disabled:opacity-40"
            onClick={() => fileInputRef.current?.click()}
            aria-label={chromeCopy.attachAriaLabel}
          >
            <Paperclip className="h-4 w-4" />
          </button>
          <textarea
            ref={inputRef}
            rows={1}
            value={inputText}
            onChange={e => {
              setInputText(e.target.value);
              setComposerDirty(true);
            }}
            onKeyDown={handleKeyDown}
            placeholder={widgetUnavailable ? chromeCopy.chatUnavailable : chromeCopy.inputPlaceholder}
            dir="auto"
            disabled={isSending || widgetUnavailable || isLoading}
            data-testid="input-chat-message"
            aria-label={chromeCopy.inputPlaceholder}
            className="min-w-0 flex-1 px-3 py-2 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:border-transparent disabled:opacity-50 resize-none overflow-x-hidden whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
            style={{
              "--tw-ring-color": accentColor,
              height: `${composerHeightPx}px`,
              overflowY: composerOverflowY,
              maxHeight: `${WIDGET_COMPOSER_TEXTAREA_MAX_PX}px`,
            } as React.CSSProperties}
          />
          <button
            onClick={() => sendMessage(inputText)}
            disabled={isSending || widgetUnavailable || isLoading || (!inputText.trim() && !pendingFile)}
            data-testid="btn-send-chat"
            className="flex-shrink-0 w-9 h-9 rounded-xl flex items-center justify-center transition-opacity disabled:opacity-40"
            style={{ background: accentColor, color: accentTextColor }}
          >
            {isSending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </button>
        </div>
        <p className="text-center text-xs text-gray-300 mt-2">{chromeCopy.poweredBy}</p>
      </div>
    </div>
  );
}

/** iframe embed route — parent `/widget.js` can pass `greeting` / `prefill` query params. */
export function WidgetFrame() {
  const noindex = <NoIndexHelmet />;
  const [match, params] = useRoute("/widget-frame/:widgetId");
  if (!match || !params?.widgetId) {
    return (
      <>
        {noindex}
      <div className="flex h-screen items-center justify-center bg-gray-50">
        <p className="text-sm text-gray-500">Widget not found</p>
      </div>
      </>
    );
  }
  return (
    <>
      {noindex}
      <WidgetFrameErrorBoundary>
        <WebchatWidget key={params.widgetId} widgetId={params.widgetId} />
      </WidgetFrameErrorBoundary>
    </>
  );
}
