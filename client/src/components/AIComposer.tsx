import { useTranslation } from "react-i18next";
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, forwardRef, useImperativeHandle } from "react";
import {
  Send,
  Smile,
  Paperclip,
  RefreshCw,
  Loader2,
  Sparkles,
  Zap,
  User,
  CheckCircle2,
  Clock,
  Lock,
  LayoutTemplate,
  Timer,
  Brain,
} from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import EmojiPicker from "emoji-picker-react";
import { cn } from "@/lib/utils";
import type { AICapabilities } from "@/lib/useAICapabilities";
import { useIsMobile } from "@/hooks/use-mobile";
import type { LucideIcon } from "lucide-react";
import { resolveAiRouting, routingShouldTriggerHandoff } from "@shared/aiRouting";
import {
  shouldApplyComposerDraft,
  type ComposerDraftMeta,
  type ComposerDraftSource,
} from "@/lib/composerDraftScope";
import { captureBuyerMatchingTraceFromApi } from "@/lib/buyerMatchingTraceStore";
import {
  fingerprintInboxAutoKey,
  inboxAutoScopeKey,
  isUsableInboxAutoScopeKey,
  loadInboxAutoSession,
  reduceInboxAutoSession,
  saveInboxAutoSession,
} from "@shared/inboxAutoSendTrigger";
import { logAiReplyDecision } from "@shared/aiReplyDecisionLog";
import {
  resolveComposerEnterAction,
} from "@shared/composerKeyboard";
import {
  composerTextareaBounds,
  nextComposerTextareaLayout,
} from "@shared/composerTextareaHeight";

type AIMode = "manual" | "suggest" | "auto";
type AutoPhase = "idle" | "typing" | "replied" | "waiting";

export interface AIComposerMessage {
  role: "user" | "assistant";
  content: string;
  /** When provided, waiting-state UI uses this (aligned with `Message.direction`). */
  direction?: "inbound" | "outbound";
  id?: string;
  createdAt?: string;
}

export interface ContactContext {
  name?: string;
  tag?: string;
  pipelineStage?: string;
  notes?: string;
  budget?: string;
  timeline?: string;
  financing?: string;
  intent?: string;
  leadScore?: string;
  buyerPreferences?: string;
  /** Website form inquiry context for Copilot (visitor message + identity). */
  websiteFormInquiry?: string;
  leadSource?: string;
}

export interface AIComposerProps {
  value: string;
  propertyOutreach?: {
    attemptId: string;
    title: string;
    note: string;
    attachment: string;
    pending: boolean;
    onChange: (note: string) => void;
    onCancel: () => void;
  };
  aiContextEpoch?: number;
  onChange: (val: string, meta?: ComposerDraftMeta) => void;
  onSend: () => void;
  onPaste?: React.ClipboardEventHandler<HTMLTextAreaElement>;
  attachmentUploading?: boolean;
  /** Direct send callback for Auto mode — bypasses controlled state */
  onAutoSend?: (message: string, meta?: { idempotencyKey?: string; sendAttemptId?:string; replyRevision?:string; aiEpoch?:number }) => void;
  aiEnabled: boolean;
  hasFullAIBrain?: boolean;
  /** Full capability object from useAICapabilities — drives gating & credit display */
  capabilities?: AICapabilities;
  /** Business AI mode from `/api/ai/settings` (off | suggest | auto). Source of truth for Full Auto. */
  businessAiMode?: "off" | "suggest" | "auto";
  /** Optional list of handoff keywords for local pre-check before calling AI. */
  handoffKeywords?: string[];
  /** Contact id for `[AI-AUTO]` logs (inbox CRM contact, not conversation id). */
  contactId?: string | null;
  /** CRM context injected into AI prompt to improve reply quality */
  contactContext?: ContactContext;
  conversationId: string | null;
  messages: AIComposerMessage[];
  /** False while the thread query is still loading. Refetch/polling must stay true. */
  messagesReady?: boolean;
  /** Inbox reply baseline must load before a new human draft can begin. */
  replyStateReady?: boolean;
  demoMode?: boolean;
  setTyping?: (typing: boolean) => void;
  typingTimeoutRef?: React.MutableRefObject<NodeJS.Timeout | null>;
  fileInputRef?: React.RefObject<HTMLInputElement | null>;
  handleFileSelect?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  /** When set, Copilot can attach listing photo without switching AI mode to Manual. */
  onAttachPendingMedia?: (media: {
    url: string;
    mediaType: "image" | "video";
    filename?: string;
  } | null) => void;
  /** When true (e.g. Prospect Intelligence new-email outreach), stay in Manual so drafts are visible. */
  forceManualMode?: boolean;
  className?: string;
  /** Meta reply-window hint (Inbox only); merged into composer chip bar. */
  metaReplyWindowNotice?: { variant: "soon" | "expired"; text: string } | null;
  /** When true, Send works with empty text (attachment-only send). */
  hasPendingAttachment?: boolean;
  /** Opens template picker when provided (inbox composer). */
  onTemplate?: () => void;
  /** Messaging channel for AI tone/context (e.g. email vs WhatsApp). */
  channel?: string | null;
  /** Server Auto hold — surface the persisted review draft instead of "Ready to respond." */
  serverHeldDraft?: { text: string; reason?: string } | null;
}

/**
 * Subtle notice when auto-send was blocked. Returns null to hide the row (no misleading generic copy).
 * When the server reports strong intent, we never show a warning — avoids contradicting clear user behavior.
 */
function autoSkipNoticeForReason(
  gateReason: string,
  opts: { strongIntent: boolean }
): string | null {
  if (opts.strongIntent) return null;
  if (gateReason === "missing_required_gt_one") {
    return "Waiting for missing details";
  }
  if (gateReason === "low_confidence") {
    return "Low confidence — waiting for more signals";
  }
  return null;
}

// Canned demo replies for when demoMode=true (no real API call)
const DEMO_SUGGESTIONS = [
  "Got it — I'll pull up the best matches for your criteria. Are you flexible on location or is it a hard requirement?",
  "That sounds like a great fit. Would a weekday or weekend viewing work better for you?",
  "Understood. Based on that budget, I have a few strong options ready. Want me to send over the details?",
  "Perfect — that timeline works well. Are you pre-approved, or would you like me to recommend a lender?",
  "Great choice. Shall I book a quick call with our specialist to walk you through the options?",
];
let _demoCycleIdx = 0;

export type AIComposerHandle = {
  /** Switch to Manual, insert draft text, and focus the composer (e.g. Copilot NBA). */
  insertExternalDraft: (
    text: string,
    options?: { preserveAiMode?: boolean; primaryPhotoUrl?: string | null },
  ) => boolean;
};

export const AIComposer = forwardRef<AIComposerHandle, AIComposerProps>(function AIComposer({
  value: regularValue,
  propertyOutreach,
  aiContextEpoch,
  onChange,
  onSend,
  onPaste,
  attachmentUploading = false,
  onAutoSend,
  aiEnabled,
  hasFullAIBrain = false,
  capabilities,
  contactContext,
  conversationId,
  messages,
  messagesReady = true,
  replyStateReady = true,
  demoMode = false,
  setTyping,
  typingTimeoutRef,
  fileInputRef,
  handleFileSelect,
  onTemplate,
  onAttachPendingMedia,
  className,
  businessAiMode = "suggest",
  handoffKeywords,
  contactId = null,
  metaReplyWindowNotice = null,
  hasPendingAttachment = false,
  channel = null,
  forceManualMode = false,
  serverHeldDraft = null,
}, ref) {
  const { t: inboxText } = useTranslation();
  const value = propertyOutreach?.note ?? regularValue;
  const isMobile = useIsMobile();
  // Resolve effective access from capabilities (falls back to legacy aiEnabled prop)
  const effectiveCanSuggest = capabilities ? capabilities.canUseSuggest : aiEnabled;
  const effectiveCanAuto    = capabilities ? capabilities.canUseAuto    : (aiEnabled && hasFullAIBrain);
  const showAIModes         = aiEnabled || (capabilities && capabilities.plan !== 'free');
  const [aiMode, setAiMode] = useState<AIMode>("manual");
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [isDrafting, setIsDrafting] = useState(false);
  const [aiDraft, setAiDraft] = useState<string | null>(null);
  const [aiCooldown, setAiCooldown] = useState(false);
  const [autoPhase, setAutoPhase] = useState<AutoPhase>("idle");
  const [autoOverride, setAutoOverride] = useState(false);
  /** After auto-send was blocked but we have suggestion text — show composer instead of passive panel. */
  const [autoSkippedWithDraft, setAutoSkippedWithDraft] = useState(false);
  const [autoSendBlockedMessage, setAutoSendBlockedMessage] = useState<string | null>(null);
  const textareaBounds = useMemo(() => composerTextareaBounds(channel), [channel]);
  const isEmailComposer = textareaBounds.kind === "email";
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [textareaLayout, setTextareaLayout] = useState<{ heightPx: number; overflowY: "hidden" | "auto" }>(() => ({
    heightPx: composerTextareaBounds(channel).minPx,
    overflowY: "hidden" as const,
  }));
  const prevScopeRef = useRef<{ conversationId: string | null; contactId: string | null }>({
    conversationId: null,
    contactId: null,
  });
  const lastAutoReplyKeyRef = useRef<string>("");
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const lastSuggestDraftKeyRef = useRef<string>("");
  /** User chose Manual while workspace default is suggest — don't force Suggest back on settings sync. */
  const userLockedManualRef = useRef(false);
  const autoReplyInFlightRef = useRef(false);
  const suggestGenerationRef = useRef(0);
  const autoReplyGenerationRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const applyComposerText = useCallback(
    (text: string, source: ComposerDraftSource, draftConversationId?: string | null) => {
      const draftContactId = contactId ?? null;
      if (
        !shouldApplyComposerDraft({
          activeContactId: contactId,
          activeConversationId: conversationId,
          draftContactId,
          draftConversationId: draftConversationId ?? conversationId,
        })
      ) {
        return false;
      }
      onChange(text, { contactId, conversationId: draftConversationId ?? conversationId, source });
      return true;
    },
    [contactId, conversationId, onChange],
  );

  useEffect(() => {
    const text = serverHeldDraft?.text?.trim();
    if (!text || autoOverride || forceManualMode) return;
    setAiDraft(text);
    applyComposerText(text, "auto_ai", conversationId);
    setAutoSkippedWithDraft(true);
    if (
      serverHeldDraft?.reason?.includes("grounding") ||
      serverHeldDraft?.reason?.startsWith("send_auto:held")
    ) {
      setAutoSendBlockedMessage("Review this draft before sending.");
    }
    setAutoPhase("waiting");
  }, [
    applyComposerText,
    autoOverride,
    conversationId,
    forceManualMode,
    serverHeldDraft?.reason,
    serverHeldDraft?.text,
  ]);

  useEffect(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = new AbortController();
    return () => {
      suggestGenerationRef.current += 1;
      autoReplyGenerationRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [conversationId, contactId]);

  useImperativeHandle(ref, () => ({
    insertExternalDraft: (text: string, options?: { preserveAiMode?: boolean; primaryPhotoUrl?: string | null }) => {
      const draft = text.trim();
      if (!draft) return false;
      if (!options?.preserveAiMode) {
        userLockedManualRef.current = true;
        setAutoOverride(true);
        setAiMode("manual");
      }
      setAiDraft(null);
      setIsDrafting(false);
      setAutoSkippedWithDraft(false);
      setAutoSendBlockedMessage(null);
      applyComposerText(draft, "copilot");
      const photoUrl = options?.primaryPhotoUrl?.trim();
      if (photoUrl && /^https?:\/\//i.test(photoUrl) && onAttachPendingMedia) {
        onAttachPendingMedia({
          url: photoUrl,
          mediaType: "image",
          filename: "listing-photo.jpg",
        });
      }
      const focusComposer = () => {
        const el = textareaRef.current;
        if (!el) return false;
        el.focus();
        el.setSelectionRange(draft.length, draft.length);
        return true;
      };
      requestAnimationFrame(() => {
        if (!focusComposer()) {
          requestAnimationFrame(focusComposer);
        }
      });
      return true;
    },
  }), [applyComposerText, onAttachPendingMedia]);

  const propertyAttemptId = propertyOutreach?.attemptId;
  useEffect(() => {
    if (!propertyAttemptId) return;
    const frame = requestAnimationFrame(() => {
      const el = textareaRef.current;
      el?.focus();
      if (el) el.setSelectionRange(el.value.length, el.value.length);
    });
    return () => cancelAnimationFrame(frame);
  }, [propertyAttemptId]);

  // Auto-grow within [min, max]. Email collapses to 0 and drops maxHeight while
  // measuring so content height is accurate; past max the textarea scrolls.
  // Chat keeps the prior height:auto measure so WhatsApp/IG/FB/SMS stay compact.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const { minPx, maxPx, kind } = textareaBounds;
    el.style.overflowY = "hidden";
    if (kind === "email") {
      el.style.maxHeight = "none";
      el.style.height = "0px";
    } else {
      el.style.height = "auto";
    }
    const layout = nextComposerTextareaLayout(el.scrollHeight, minPx, maxPx);
    el.style.maxHeight = `${maxPx}px`;
    el.style.height = `${layout.heightPx}px`;
    el.style.overflowY = layout.overflowY;
    setTextareaLayout((prev) =>
      prev.heightPx === layout.heightPx && prev.overflowY === layout.overflowY ? prev : layout,
    );
  }, [value, textareaBounds, aiMode, autoOverride, autoSkippedWithDraft, forceManualMode]);

  // Reset internal AI state when active contact/conversation changes — parent owns draft text.
  useEffect(() => {
    const prev = prevScopeRef.current;
    if (conversationId === prev.conversationId && contactId === prev.contactId) return;
    prevScopeRef.current = { conversationId, contactId };
    suggestGenerationRef.current += 1;
    autoReplyGenerationRef.current += 1;
    setAiDraft(null);
    setIsDrafting(false);
    setAutoOverride(false);
    setAutoPhase("idle");
    setAutoSkippedWithDraft(false);
    setAutoSendBlockedMessage(null);
    lastAutoReplyKeyRef.current = "";
    lastSuggestDraftKeyRef.current = "";
    userLockedManualRef.current = false;
    autoReplyInFlightRef.current = false;
  }, [conversationId, contactId]);

  // Sync composer mode from business settings (Full Auto only when business + plan allow).
  // Prospect Intelligence outreach compose forces Manual so the approved draft is visible.
  useEffect(() => {
    if (forceManualMode) {
      userLockedManualRef.current = true;
      setAiMode("manual");
      setAutoSkippedWithDraft(false);
      setAutoSendBlockedMessage(null);
      return;
    }
    if (autoOverride) return;
    if (!showAIModes) {
      setAiMode("manual");
      return;
    }
    if (businessAiMode === "off") {
      setAiMode("manual");
      return;
    }
    if (businessAiMode === "auto") {
      setAiMode(effectiveCanAuto ? "auto" : "suggest");
      return;
    }
    if (businessAiMode === "suggest") {
      if (userLockedManualRef.current) {
        setAiMode("manual");
        return;
      }
      setAiMode(effectiveCanSuggest ? "suggest" : "manual");
      return;
    }
  }, [
    autoOverride,
    businessAiMode,
    contactId,
    effectiveCanAuto,
    effectiveCanSuggest,
    forceManualMode,
    showAIModes,
  ]);

  // ─── Auto-reply engine ───────────────────────────────────────────────────
  const executeAutoReply = useCallback(async (history: AIComposerMessage[], inboundId?: string) => {
    if (!conversationId || !aiEnabled) return;
    if (autoReplyInFlightRef.current) return;
    const generation = autoReplyGenerationRef.current;
    autoReplyInFlightRef.current = true;
    setAutoPhase("typing");
    setAutoSendBlockedMessage(null);
    setAutoSkippedWithDraft(false);

    // Local handoff pre-check (cheap + immediate). If the latest inbound matches, do NOT call AI.
    const lastInboundText = (() => {
      const inbound = history.filter((m) => m.role === "user").map((m) => m.content || "");
      return (inbound[inbound.length - 1] || "").trim();
    })();
    console.info("[AI-AUTO-CLIENT]", {
      mode: "auto",
      channel: channel || null,
      inboundTextLen: lastInboundText.length,
    });
    if (lastInboundText) {
      const routing = resolveAiRouting({
        inbound: lastInboundText,
        history: history.slice(-12).map((m) => ({ role: m.role, content: m.content })),
        handoffKeywords,
      });
      if (routingShouldTriggerHandoff(routing)) {
        console.info("[HANDOFF_TRIGGERED]", {
          matchedKeyword: "routing_assign_agent",
          routingReason: routing.reason,
          channel: channel || null,
          inboundTextLen: lastInboundText.length,
        });
        setAutoPhase("waiting");
        autoReplyInFlightRef.current = false;
        return;
      }
    }

    // Natural human-like delay before "typing"
    await new Promise((r) => setTimeout(r, 1200 + Math.random() * 800));
    if (generation !== autoReplyGenerationRef.current) {
      autoReplyInFlightRef.current = false;
      return;
    }

    try {
      const res = await fetch("/api/ai/suggest-reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        signal: abortControllerRef.current?.signal,
        body: JSON.stringify({
          chatId: conversationId,
          aiContextEpoch,
          contactId: contactId || undefined,
          conversationHistory: history.slice(-12),
          aiMode: 'auto',
          autoDispatch: true,
          channel: channel || undefined,
          ...(contactContext ? { contactContext } : {}),
        }),
      });

      if (res.ok) {
        if (generation !== autoReplyGenerationRef.current) return;
        const data = await res.json();
        if (generation !== autoReplyGenerationRef.current) return;
        captureBuyerMatchingTraceFromApi(contactId, data);
        const responseContactId =
          typeof data.contactId === "string" ? data.contactId : contactId ?? null;
        const responseConversationId =
          typeof data.conversationId === "string" ? data.conversationId : conversationId;
        if (
          !shouldApplyComposerDraft({
            activeContactId: contactId,
            activeConversationId: conversationId,
            draftContactId: responseContactId,
            draftConversationId: responseConversationId,
          })
        ) {
          return;
        }
        const suggestion: string = data.suggestion || "";
        const allowed = data.autoSendAllowed === true;
        const reason = typeof data.autoSendReason === "string" ? data.autoSendReason : "unknown";
        const strongIntent = data.autoSendStrongIntent === true;
        const confidence = typeof data.confidence === "number" ? data.confidence : 0;
        const trimmed = suggestion.trim();
        const ownedByOther = data.flowMatched === true || reason === "chatbot_flow_active";
        const alreadySent = reason === "already_sent";
        const idempotencyKey =
          typeof data.autoSendIdempotencyKey === "string" && data.autoSendIdempotencyKey.trim()
            ? data.autoSendIdempotencyKey.trim()
            : undefined;
        const willSend = allowed && trimmed.length > 5 && !!onAutoSend && !ownedByOther && !alreadySent;
        let clientReason = reason;
        if (willSend) clientReason = "send_ok";
        else if (ownedByOther) clientReason = "owned_by_other_responder";
        else if (!allowed) clientReason = reason;
        else if (trimmed.length <= 5) clientReason = "suggestion_too_short";
        else if (!onAutoSend) clientReason = "missing_onAutoSend_callback";
        console.info("[AI-AUTO-CLIENT]", {
          mode: "auto",
          channel: channel || null,
          inboundTextLen: lastInboundText.length,
          autoSendAllowed: allowed,
          reason: clientReason,
          serverReason: reason,
          flowMatched: data.flowMatched === true,
          aiAutoSuppressed: data.aiAutoSuppressed === true,
          suggestionLength: trimmed.length,
          confidence,
        });

        if (willSend && onAutoSend) {
          onAutoSend(suggestion, {idempotencyKey,...data.autoSendContext});
          setAutoPhase("replied");
          setTimeout(() => {
            if (generation === autoReplyGenerationRef.current) setAutoPhase("waiting");
          }, 5000);
        } else {
          // Stay in Auto; block only this send. Surface suggestion for manual review when available.
          if (trimmed.length > 0 && !ownedByOther && !alreadySent) {
            setAiDraft(trimmed);
            if (generation === autoReplyGenerationRef.current) {
              applyComposerText(trimmed, "auto_ai", responseConversationId);
            }
            setAutoSkippedWithDraft(true);
          } else {
            setAutoSkippedWithDraft(false);
          }

          let effectiveReason = reason;
          if (allowed && trimmed.length <= 5) {
            effectiveReason = "missing_or_trivial_suggestion";
          } else if (allowed && !onAutoSend) {
            effectiveReason = "missing_onAutoSend_callback";
          } else if (!allowed) {
            effectiveReason = reason;
          }

          setAutoSendBlockedMessage(autoSkipNoticeForReason(effectiveReason, { strongIntent }));
          setAutoPhase("waiting");
        }
      } else {
        console.info("[AI-AUTO-CLIENT]", {
          mode: "auto",
          channel: channel || null,
          inboundTextLen: lastInboundText.length,
          autoSendAllowed: false,
          reason: "suggest_reply_request_failed",
          httpStatus: res.status,
          suggestionLength: 0,
        });
        setAutoSkippedWithDraft(false);
        setAutoSendBlockedMessage(null);
        setAutoPhase("waiting");
      }
    } catch {
      console.info("[AI-AUTO-CLIENT]", {
        mode: "auto",
        channel: channel || null,
        inboundTextLen: lastInboundText.length,
        autoSendAllowed: false,
        reason: "suggest_reply_exception",
        suggestionLength: 0,
      });
      setAutoSkippedWithDraft(false);
      setAutoSendBlockedMessage(null);
      setAutoPhase("waiting");
    } finally {
      if (generation === autoReplyGenerationRef.current) {
        autoReplyInFlightRef.current = false;
      }
      const scopeKey = inboxAutoScopeKey(conversationId, contactId);
      if (inboundId && isUsableInboxAutoScopeKey(scopeKey)) {
        const finished = reduceInboxAutoSession(loadInboxAutoSession(scopeKey), {
          type: "finished",
          inboundId,
        });
        saveInboxAutoSession(finished.session);
      }
    }
  }, [
    conversationId,
    aiEnabled,
    contactContext,
    contactId,
    channel,
    handoffKeywords,
    onAutoSend,
    aiContextEpoch,
    applyComposerText,
  ]);

  // Watch messages: when in auto mode and last message is from lead → auto-reply
  const lastMsg = messages[messages.length - 1];
  const lastMsgKey = messages.length > 0 ? `${messages.length}::${lastMsg?.content ?? ""}` : "";
  const lastInbound = [...messages].reverse().find((m) => {
    if (m.direction === "inbound") return true;
    if (m.direction === "outbound") return false;
    return m.role === "user";
  });
  const lastInboundId = lastInbound?.id ?? "";
  const lastInboundCreatedAt = lastInbound?.createdAt ?? "";
  /** Recomputed every render from latest `messages` (refetches / WS / polling). */
  const lastTurnIsInbound = (() => {
    const m = messages[messages.length - 1];
    if (!m) return false;
    if (m.direction === "inbound") return true;
    if (m.direction === "outbound") return false;
    return m.role === "user";
  })();
  const lastTurnIsOutbound = (() => {
    const m = messages[messages.length - 1];
    if (!m) return false;
    if (m.direction === "outbound") return true;
    if (m.direction === "inbound") return false;
    return m.role === "assistant";
  })();

  // Customer sent the latest turn → clear stale "waiting"/"replied" phase so UI matches the thread.
  useEffect(() => {
    if (aiMode !== "auto" || autoOverride) return;
    if (!lastTurnIsInbound) return;
    if (autoPhase === "waiting" || autoPhase === "replied") {
      setAutoPhase("idle");
    }
  }, [aiMode, autoOverride, lastTurnIsInbound, autoPhase]);

  useEffect(() => {
    if (aiMode !== "auto" || autoOverride) return;
    const scopeKey = inboxAutoScopeKey(conversationId, contactId);
    if (!isUsableInboxAutoScopeKey(scopeKey)) return;

    const inboundIds = messages
      .filter((m) => {
        if (m.direction === "inbound") return true;
        if (m.direction === "outbound") return false;
        return m.role === "user";
      })
      .map((m) => m.id)
      .filter((id): id is string => Boolean(id && String(id).trim()));

    let session = loadInboxAutoSession(scopeKey);
    if (messagesReady && !session.captured) {
      const captured = reduceInboxAutoSession(session, { type: "thread_ready", inboundIds });
      session = captured.session;
      saveInboxAutoSession(session);
    }

    const decision = reduceInboxAutoSession(session, {
      type: "poll",
      lastInboundId,
      lastTurnIsInbound,
      aiModeIsAuto: true,
      threadReady: messagesReady,
    });
    saveInboxAutoSession(decision.session);

    if (
      decision.trigger ||
      decision.reason === "hydration_pending" ||
      decision.reason === "not_auto" ||
      decision.reason === "thread_not_ready"
    ) {
      logAiReplyDecision({
        source: "inbox_auto_client",
        channel: channel || "unknown",
        outcome: "skipped",
        reasonCode: decision.reason,
        eligibility: {
          willDispatch: decision.trigger,
          messagesReady,
          lastTurnIsInbound,
          hydrationCaptured: decision.session.captured,
          supersedeInFlight: decision.supersedeInFlight,
          baselineCount: decision.session.baselineIds.length,
          inboundFp: lastInboundId ? fingerprintInboxAutoKey(lastInboundId) : null,
          scopeFp: fingerprintInboxAutoKey(scopeKey),
        },
      });
    }

    if (!decision.trigger) return;

    if (decision.supersedeInFlight) {
      autoReplyGenerationRef.current += 1;
      autoReplyInFlightRef.current = false;
    }
    lastAutoReplyKeyRef.current = decision.handleKey;
    const started = reduceInboxAutoSession(loadInboxAutoSession(scopeKey), {
      type: "started",
      inboundId: decision.handleKey,
    });
    saveInboxAutoSession(started.session);
    executeAutoReply(messagesRef.current, decision.handleKey);
  }, [
    aiMode,
    autoOverride,
    lastInboundId,
    lastTurnIsInbound,
    messagesReady,
    messages,
    conversationId,
    contactId,
    executeAutoReply,
    channel,
  ]);
  // ─────────────────────────────────────────────────────────────────────────

  /** Suggest mode: load editable AI draft when the latest turn is a new inbound message. */
  const loadSuggestDraftForInbound = useCallback(
    async (history: AIComposerMessage[]) => {
      if (!conversationId || !aiEnabled) return;
      const generation = suggestGenerationRef.current;
      setIsDrafting(true);
      setAiDraft(null);
      applyComposerText("", "suggest_reply");
      if (demoMode) {
        await new Promise((r) => setTimeout(r, 700 + Math.random() * 400));
        if (generation !== suggestGenerationRef.current) return;
        const demo = DEMO_SUGGESTIONS[_demoCycleIdx % DEMO_SUGGESTIONS.length];
        _demoCycleIdx++;
        setAiDraft(demo);
        applyComposerText(demo, "suggest_reply");
        setIsDrafting(false);
        return;
      }
      try {
        const res = await fetch("/api/ai/suggest-reply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          signal: abortControllerRef.current?.signal,
          body: JSON.stringify({
            chatId: conversationId,
            automaticSuggestion: true,
            aiContextEpoch,
            contactId: contactId || undefined,
            conversationHistory: history.slice(-12),
            channel: channel || undefined,
            ...(contactContext ? { contactContext } : {}),
          }),
        });
        if (generation !== suggestGenerationRef.current) return;
        if (res.ok) {
          const data = await res.json();
          if (generation !== suggestGenerationRef.current) return;
          captureBuyerMatchingTraceFromApi(contactId, data);
          const responseContactId =
            typeof data.contactId === "string" ? data.contactId : contactId ?? null;
          const responseConversationId =
            typeof data.conversationId === "string" ? data.conversationId : conversationId;
          if (
            !shouldApplyComposerDraft({
              activeContactId: contactId,
              activeConversationId: conversationId,
              draftContactId: responseContactId,
              draftConversationId: responseConversationId,
            })
          ) {
            return;
          }
          const suggestion = data.suggestion || null;
          setAiDraft(suggestion);
          if (suggestion) applyComposerText(suggestion, "suggest_reply", responseConversationId);
        } else {
          setAiDraft(null);
        }
      } catch {
        if (generation === suggestGenerationRef.current) setAiDraft(null);
      } finally {
        if (generation === suggestGenerationRef.current) setIsDrafting(false);
      }
    },
    [conversationId, aiEnabled, demoMode, contactContext, contactId, applyComposerText, aiContextEpoch],
  );

  useEffect(() => {
    if (aiMode !== "suggest" || !aiEnabled || !conversationId || autoOverride) return;
    if (!lastTurnIsInbound) return;
    if (lastMsgKey === lastSuggestDraftKeyRef.current) return;
    lastSuggestDraftKeyRef.current = lastMsgKey;
    loadSuggestDraftForInbound(messages);
  }, [
    aiMode,
    aiEnabled,
    conversationId,
    autoOverride,
    lastMsgKey,
    lastTurnIsInbound,
    messages,
    loadSuggestDraftForInbound,
  ]);

  const fetchSuggestion = useCallback(async () => {
    if (!conversationId || !aiEnabled || aiCooldown) return;
    const generation = suggestGenerationRef.current;
    setIsDrafting(true);
    setAiDraft(null);
    applyComposerText("", "suggest_reply");
    setAiCooldown(true);
    setTimeout(() => setAiCooldown(false), 3000);

    // Demo mode: simulate a realistic reply without a real API call
    if (demoMode) {
      await new Promise(r => setTimeout(r, 900 + Math.random() * 600));
      if (generation !== suggestGenerationRef.current) return;
      const demo = DEMO_SUGGESTIONS[_demoCycleIdx % DEMO_SUGGESTIONS.length];
      _demoCycleIdx++;
      setAiDraft(demo);
      applyComposerText(demo, "suggest_reply");
      setIsDrafting(false);
      return;
    }

    try {
      const res = await fetch("/api/ai/suggest-reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        signal: abortControllerRef.current?.signal,
        body: JSON.stringify({
          chatId: conversationId,
          aiContextEpoch,
          contactId: contactId || undefined,
          conversationHistory: messages.slice(-12),
          channel: channel || undefined,
          ...(contactContext ? { contactContext } : {}),
        }),
      });
      if (generation !== suggestGenerationRef.current) return;
      if (res.ok) {
        const data = await res.json();
        if (generation !== suggestGenerationRef.current) return;
        captureBuyerMatchingTraceFromApi(contactId, data);
        const responseContactId =
          typeof data.contactId === "string" ? data.contactId : contactId ?? null;
        const responseConversationId =
          typeof data.conversationId === "string" ? data.conversationId : conversationId;
        if (
          !shouldApplyComposerDraft({
            activeContactId: contactId,
            activeConversationId: conversationId,
            draftContactId: responseContactId,
            draftConversationId: responseConversationId,
          })
        ) {
          return;
        }
        const suggestion = data.suggestion || null;
        setAiDraft(suggestion);
        if (suggestion) applyComposerText(suggestion, "suggest_reply", responseConversationId);
      } else {
        setAiDraft(null);
      }
    } catch {
      if (generation === suggestGenerationRef.current) setAiDraft(null);
    } finally {
      if (generation === suggestGenerationRef.current) setIsDrafting(false);
    }
  }, [conversationId, aiEnabled, demoMode, aiCooldown, messages, contactContext, contactId, applyComposerText, aiContextEpoch]);

  const handleModeChange = (mode: AIMode) => {
    setAiMode(mode);
    if (mode === "manual") userLockedManualRef.current = true;
    if (mode === "suggest" || mode === "auto") userLockedManualRef.current = false;
    setAiDraft(null);
    setIsDrafting(false);
    setAutoOverride(false);
    setAutoSkippedWithDraft(false);
    setAutoSendBlockedMessage(null);
    applyComposerText("", "manual");

    if (mode === "suggest" && aiEnabled) {
      lastSuggestDraftKeyRef.current = "";
      fetchSuggestion();
    }

    if (mode === "auto") {
      setAutoPhase("idle");
      // Reset key so the effect will re-evaluate the current last message (historical inbounds still will not send).
      lastAutoReplyKeyRef.current = "";
      autoReplyInFlightRef.current = false;
    }
  };

  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const v = e.target.value;
    if (aiMode === "suggest" && aiEnabled && !v.trim()) setAiDraft(null);
    if (propertyOutreach) propertyOutreach.onChange(v);
    else onChange(v, { contactId, conversationId, source: "manual" });
    if (setTyping) {
      setTyping(true);
      if (typingTimeoutRef?.current) clearTimeout(typingTimeoutRef.current);
      if (typingTimeoutRef) typingTimeoutRef.current = setTimeout(() => setTyping(false), 2000);
    }
  };

  const canSend = replyStateReady && !attachmentUploading && (propertyOutreach
    ? !propertyOutreach.pending && !hasPendingAttachment
    : value.trim().length > 0 || !!hasPendingAttachment);

  const handleSendClick = () => {
    if (!canSend) return;
    onSend();
    if (propertyOutreach) return;
    if (aiMode === "suggest") {
      setAiDraft(null);
      lastSuggestDraftKeyRef.current = "";
    }
    if (aiMode === "auto") {
      setAutoSkippedWithDraft(false);
      setAutoSendBlockedMessage(null);
    }
    if (isMobile) {
      requestAnimationFrame(() => textareaRef.current?.blur());
    } else {
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
  };

  const keyboardHelperText = isEmailComposer ? inboxText("inboxUi.emailKeyboardHint") : inboxText("inboxUi.chatKeyboardHint");
  const composerMinHeight = textareaBounds.minPx;
  const keyboardHelperId = "ai-composer-keyboard-hint";

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const decision = resolveComposerEnterAction({
      channel,
      isMobile,
      key: e.key,
      shiftKey: e.shiftKey,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      canSend,
    });
    if (decision.preventDefault) e.preventDefault();
    if (decision.action === "send") {
      if (setTyping) setTyping(false);
      handleSendClick();
    }
  };

  const handleAutoOverride = () => {
    setAutoOverride(true);
    userLockedManualRef.current = true;
    setAiMode("manual");
    setAutoSkippedWithDraft(false);
    setAutoSendBlockedMessage(null);
    setTimeout(() => textareaRef.current?.focus(), 0);
  };

  /** Passive Auto panel (click to take over) — hidden when we need to show a skipped-auto draft in the textarea. */
  const isAutoPassive = aiMode === "auto" && !autoOverride && !autoSkippedWithDraft && !forceManualMode && !propertyOutreach;
  const isSuggestMode = aiMode === "suggest" && aiEnabled;

  // ─── Auto-passive icon & label ───────────────────────────────────────────
  const AutoIcon = autoPhase === "typing"
    ? Loader2
    : autoPhase === "replied"
    ? CheckCircle2
    : Clock;

  const autoLabel = (() => {
    if (autoPhase === "typing") return inboxText("inboxUi.autoTyping");
    // Latest message from customer → we're not waiting on them (updates every time `messages` changes).
    if (lastTurnIsInbound) return inboxText("inboxUi.autoReady");
    if (autoPhase === "replied") return inboxText("inboxUi.autoReplied");
    if (lastTurnIsOutbound) return inboxText("inboxUi.autoWaiting");
    return inboxText("inboxUi.autoReady");
  })();

  return (
    <div
      className={cn(
        "border-t border-gray-200 bg-white shrink-0",
        isEmailComposer && "w-full max-w-full overflow-hidden",
        className,
      )}
      data-testid={isEmailComposer ? "inbox-email-composer" : "inbox-chat-composer"}
      data-composer-layout={isEmailComposer ? "email" : "chat"}
    >

      <div className={cn("flex flex-col gap-1.5", isEmailComposer ? "px-4 sm:px-5 pt-2.5 pb-3" : "px-3 pt-1.5 pb-2")}>

        {/* Row 1: AI mode pills + usage hint (no public credit counts) */}
        {showAIModes && (
          <div className="flex items-center gap-1 flex-wrap" data-testid="ai-mode-selector">
            {(["manual", "suggest", "auto"] as AIMode[]).map((mode) => {
              const label  = mode === "manual" ? inboxText("inboxUi.modeManual") : mode === "suggest" ? inboxText("inboxUi.modeSuggest") : inboxText("inboxUi.modeAuto");
              const Icon   = mode === "manual" ? User : mode === "suggest" ? Sparkles : Zap;
              const active = aiMode === mode;
              const modeHelp =
                mode === "manual"
                  ? inboxText("inboxUi.manualHelp")
                  : mode === "suggest"
                    ? inboxText("inboxUi.suggestHelp")
                    : inboxText("inboxUi.autoHelp");

              // Capability + business-settings gate (Full Auto only when business mode is auto)
              const modeEnabled =
                mode === "manual"  ? true :
                mode === "suggest" ? effectiveCanSuggest && businessAiMode !== "off" :
                effectiveCanAuto && businessAiMode === "auto";

              const lockReason =
                !modeEnabled && mode === "suggest" && capabilities?.plan === "free"
                  ? inboxText("inboxUi.unlockSuggest")
                  : !modeEnabled && mode === "auto" && capabilities?.plan === "starter"
                  ? inboxText("inboxUi.unlockAuto")
                  : !modeEnabled && capabilities?.isExhausted
                  ? inboxText("inboxUi.aiLimited")
                  : !modeEnabled
                  ? inboxText("inboxUi.upgradeUnlock")
                  : null;

              return (
                <button
                  key={mode}
                  onClick={() => modeEnabled ? handleModeChange(mode) : undefined}
                  disabled={!modeEnabled || !!propertyOutreach}
                  title={lockReason ?? modeHelp}
                  data-testid={`composer-ai-mode-${mode}`}
                  aria-pressed={active}
                  className={cn(
                    "flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-all",
                    active && modeEnabled
                      ? "bg-purple-600 text-white shadow-sm"
                      : modeEnabled
                      ? "text-gray-400 hover:text-gray-600 hover:bg-gray-100 border border-gray-200 bg-white"
                      : "text-gray-300 border border-gray-100 bg-gray-50 cursor-not-allowed opacity-60"
                  )}
                >
                  {!modeEnabled ? (
                    <Lock className="w-2.5 h-2.5 shrink-0 text-gray-300" />
                  ) : (
                    <Icon className="w-2.5 h-2.5 shrink-0" />
                  )}
                  {label}
                </button>
              );
            })}

          </div>
        )}

        {aiMode === "auto" && !autoOverride && (
          <p className="text-[11px] text-slate-500 mt-1">{inboxText("inboxUi.autoHelper")}</p>
        )}

        {/* Suggest mode: primary draft lives in the composer */}
        {isSuggestMode && !isDrafting && Boolean(aiDraft) && value.trim().length > 0 && (
          <p
            className="text-[11px] text-violet-800/90 flex items-center gap-1.5 px-0.5 -mt-0.5"
            data-testid="composer-ai-draft-hint"
          >
            <span aria-hidden>✨</span>
            <span className="font-medium">{inboxText("inboxUi.aiDraftReadyEditOrSend")}</span>
          </p>
        )}

        {/* Row 2: Auto-passive panel or Textarea */}
        {isAutoPassive ? (
          <div
            onClick={handleAutoOverride}
            data-testid="auto-mode-passive-input"
            className={cn(
              "flex items-center gap-2.5 w-full rounded-xl px-3.5 py-3 cursor-pointer select-none transition-colors",
              autoPhase === "typing"
                ? "bg-purple-50 border border-purple-200"
                : "bg-gray-50 border border-gray-200 hover:bg-gray-100/60"
            )}
            style={{ minHeight: composerMinHeight }}
          >
            <AutoIcon
              className={cn(
                "w-4 h-4 shrink-0",
                autoPhase === "typing"
                  ? "text-purple-500 animate-spin"
                  : autoPhase === "replied"
                  ? "text-emerald-500"
                  : "text-gray-400"
              )}
            />
            <span
              className={cn(
                "italic flex-1 leading-relaxed text-[13px]",
                autoPhase === "typing" ? "text-purple-600" : "text-gray-500"
              )}
            >
              {autoLabel}
            </span>
            <span className="text-[10px] text-purple-400 not-italic font-medium whitespace-nowrap opacity-70">{inboxText("inboxUi.clickToTakeOver")}</span>
          </div>
        ) : (
          <textarea
            ref={textareaRef}
            dir="auto"
            rows={isEmailComposer ? 1 : 2}
            placeholder={
              !propertyOutreach && isSuggestMode && isDrafting
                ? inboxText("inboxUi.aiIsDrafting")
                : isEmailComposer
                  ? inboxText("inboxUi.writeYourEmail")
                  : inboxText("inboxUi.typeAMessage")
            }
            className={cn(
              "w-full border text-base md:text-[13px] leading-relaxed focus:outline-none transition-colors resize-none",
              isEmailComposer && "[field-sizing:fixed]",
              isEmailComposer ? "rounded-md px-3.5 py-2.5" : "rounded-xl px-3.5 py-2.5",
              (isSuggestMode && (isDrafting || aiDraft)) ||
                (aiMode === "auto" && autoSkippedWithDraft && value.trim())
                ? "bg-violet-50/30 border-purple-200/70 focus:border-purple-300 text-gray-800"
                : "bg-white border-gray-200 focus:border-brand-green text-gray-800"
            )}
            style={{
              height: textareaLayout.heightPx,
              minHeight: textareaBounds.minPx,
              maxHeight: textareaBounds.maxPx,
              overflowY: textareaLayout.overflowY,
              ...(isEmailComposer ? { overscrollBehavior: "contain" as const } : {}),
              touchAction: "manipulation",
            }}
            value={value}
            onChange={handleTextareaChange}
            onKeyDown={handleKeyDown}
            onPaste={e => { if (!e.currentTarget.readOnly) onPaste?.(e); }}
            onBlur={() => setTyping && setTyping(false)}
            readOnly={!replyStateReady || (propertyOutreach ? propertyOutreach.pending : isSuggestMode && isDrafting)}
            maxLength={propertyOutreach ? 600 : undefined}
            aria-describedby={!isMobile ? keyboardHelperId : undefined}
            data-testid="input-message"
            data-composer-layout={isEmailComposer ? "email" : "chat"}
            data-composer-min-height={textareaBounds.minPx}
            data-composer-max-height={textareaBounds.maxPx}
          />
        )}

        {propertyOutreach && (
          <div data-testid="composer-property-attachment" className="rounded-md border border-emerald-100 bg-emerald-50/50 px-3 py-2 text-xs">
            <p className="font-medium text-slate-800" dir="auto">{propertyOutreach.title}</p>
            <p className="whitespace-pre-wrap break-words text-slate-600" dir="auto">{propertyOutreach.attachment}</p>
          </div>
        )}
        {!isAutoPassive && !isMobile ? (
          <p
            id={keyboardHelperId}
            className="px-0.5 text-[10px] leading-tight text-gray-400"
            data-testid="composer-keyboard-hint"
          >
            {keyboardHelperText}
          </p>
        ) : null}

        {/* Row 3: Actions */}
        <div className="flex items-center justify-between">
          {/* Left: emoji + attach */}
          <div className={cn("items-center gap-1 text-gray-400", propertyOutreach ? "hidden" : "flex")}>
            <Popover open={emojiPickerOpen} onOpenChange={setEmojiPickerOpen}>
              <PopoverTrigger asChild>
                <button
                  className="p-1.5 rounded-md hover:bg-gray-100 hover:text-gray-600 transition-colors"
                  data-testid="button-emoji"
                >
                  <Smile className="h-4 w-4" />
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0 border-0" align="start" side="top">
                <EmojiPicker
                  onEmojiClick={(d) => {
                    onChange(value + d.emoji, { contactId, conversationId, source: "manual" });
                    setEmojiPickerOpen(false);
                  }}
                />
              </PopoverContent>
            </Popover>

            {fileInputRef && handleFileSelect && (
              <>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="p-1.5 rounded-md hover:bg-gray-100 hover:text-gray-600 transition-colors"
                  aria-label={inboxText("inboxUi.attachFile")}
                  data-testid="button-attach-file"
                >
                  <Paperclip className="h-4 w-4" />
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  accept="image/jpeg,image/png,image/webp,application/pdf,audio/mpeg,audio/mp3,audio/m4a,audio/x-m4a,audio/ogg,video/mp4"
                  onChange={handleFileSelect}
                />
              </>
            )}

            {onTemplate && (
              <button
                onClick={onTemplate}
                className="p-1.5 rounded-md hover:bg-gray-100 hover:text-gray-600 transition-colors"
                title={inboxText("inboxUi.sendAWhatsappTemplate")}
                data-testid="button-use-template"
              >
                <LayoutTemplate className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Right: regenerate + send (hidden in auto passive) */}
          {!isAutoPassive && (
            <div className="flex items-center gap-2">
              {propertyOutreach && (
                <button type="button" className="px-2 py-1 text-xs text-gray-700" onClick={propertyOutreach.onCancel}
                  disabled={propertyOutreach.pending} data-testid="button-cancel-property-outreach">
                  {inboxText("common.cancel")}
                </button>
              )}
              {!propertyOutreach && isSuggestMode && !isDrafting && aiDraft && (
                <button
                  onClick={fetchSuggestion}
                  disabled={aiCooldown}
                  className="flex items-center gap-1 text-[11px] text-gray-400 hover:text-purple-500 transition-colors disabled:opacity-30"
                  data-testid="button-regenerate-ai"
                >
                  <RefreshCw className={cn("w-3 h-3", aiCooldown && "animate-spin")} />{inboxText("inboxUi.regenerate")}</button>
              )}
              <button
                type="button"
                onClick={handleSendClick}
                disabled={!canSend}
                className={cn(
                  "px-3 py-1.5 rounded-lg flex items-center gap-1.5 text-white text-xs font-semibold transition-all",
                  "bg-emerald-600/90 shadow-none",
                  "hover:bg-emerald-700 hover:shadow-sm",
                  "disabled:opacity-40 disabled:pointer-events-none disabled:cursor-not-allowed disabled:hover:bg-emerald-600/90 disabled:hover:shadow-none",
                )}
                data-testid="button-send-message"
              >
                <Send className="h-3 w-3" />{inboxText("inboxUi.send")}</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
