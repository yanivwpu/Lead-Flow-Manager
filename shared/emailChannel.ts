/** Native email channel — shared types & constants (Gmail-first Phase 1A). */

export const EMAIL_PROVIDERS = ["gmail", "microsoft"] as const;
export type EmailProviderId = (typeof EMAIL_PROVIDERS)[number];

export const GMAIL_MODIFY_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
const GMAIL_LEGACY_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

/** Gmail modify covers sync, send, and moving messages to Trash. */
export const GMAIL_OAUTH_SCOPES = ["openid", "email", "profile", GMAIL_MODIFY_SCOPE] as const;

export function hasGmailSendPermission(scopes: string | null | undefined): boolean {
  return (scopes ?? "").split(/[\s,]+/).some(
    scope => scope === GMAIL_MODIFY_SCOPE || scope === GMAIL_LEGACY_SEND_SCOPE,
  );
}

export const EMAIL_INITIAL_SYNC_MODES = ["last_7_days", "last_30_days", "last_90_days", "new_only"] as const;
export type EmailInitialSyncMode = (typeof EMAIL_INITIAL_SYNC_MODES)[number];

/** Phase 1 live-first bootstrap: recent week, not a heavy 30-day import. */
export const EMAIL_DEFAULT_INITIAL_SYNC_MODE: EmailInitialSyncMode = "last_7_days";

export const EMAIL_SYNC_STATUSES = [
  "disconnected",
  "connecting",
  "syncing",
  "connected",
  "needs_reconnect",
  "error",
] as const;
export type EmailSyncStatus = (typeof EMAIL_SYNC_STATUSES)[number];

/** Gmail users.watch / Pub/Sub push status — separate from credential syncStatus. */
export const GMAIL_WATCH_STATUSES = [
  "active",
  "renewal_due",
  "error",
  "not_configured",
] as const;
export type GmailWatchStatus = (typeof GMAIL_WATCH_STATUSES)[number];

/** Soft caps for manual one-to-one sends (WhachatCRM-side). Browser-safe defaults only. */
export const EMAIL_SEND_HOURLY_SOFT_CAP_DEFAULT = 30;
export const EMAIL_SEND_DAILY_SOFT_CAP_DEFAULT = 200;

/**
 * Safety cap for recent historical bootstrap per mailbox.
 * Default 100 — not a fake "mailbox total" for UI progress.
 * Browser-safe default; server may override via ENV (see resolveEmailChannelCaps).
 */
export const EMAIL_INITIAL_SYNC_MESSAGE_CAP_DEFAULT = 100;

/** @deprecated Prefer EMAIL_*_DEFAULT / resolveEmailChannelCaps — kept as aliases for defaults. */
export const EMAIL_SEND_HOURLY_SOFT_CAP = EMAIL_SEND_HOURLY_SOFT_CAP_DEFAULT;
export const EMAIL_SEND_DAILY_SOFT_CAP = EMAIL_SEND_DAILY_SOFT_CAP_DEFAULT;
export const EMAIL_INITIAL_SYNC_MESSAGE_CAP = EMAIL_INITIAL_SYNC_MESSAGE_CAP_DEFAULT;

export type EmailChannelCaps = {
  hourlySoftCap: number;
  dailySoftCap: number;
  initialSyncMessageCap: number;
};

/**
 * Resolve email channel soft caps from an ENV map.
 * Shared-safe: caller passes env (server passes process.env). Never reads process itself.
 */
export function resolveEmailChannelCaps(
  env: Record<string, string | undefined>,
): EmailChannelCaps {
  const positiveInt = (raw: string | undefined, fallback: number): number => {
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
  };
  return {
    hourlySoftCap: positiveInt(env.EMAIL_SEND_HOURLY_SOFT_CAP, EMAIL_SEND_HOURLY_SOFT_CAP_DEFAULT),
    dailySoftCap: positiveInt(env.EMAIL_SEND_DAILY_SOFT_CAP, EMAIL_SEND_DAILY_SOFT_CAP_DEFAULT),
    initialSyncMessageCap: positiveInt(
      env.EMAIL_INITIAL_SYNC_MESSAGE_CAP,
      EMAIL_INITIAL_SYNC_MESSAGE_CAP_DEFAULT,
    ),
  };
}

/**
 * Sentinel for `syncProgressTotal` while recent bootstrap is running.
 * UI must not invent a fake `/ 2000` (or `/ cap`) denominator.
 */
export const EMAIL_BOOTSTRAP_IN_PROGRESS_TOTAL = -1;

export function isEmailBootstrapInProgress(mailbox: {
  syncProgressTotal?: number | null;
}): boolean {
  return Number(mailbox.syncProgressTotal) === EMAIL_BOOTSTRAP_IN_PROGRESS_TOTAL;
}

/** Customer-facing bootstrap / post-connect copy for Settings Email channel. */
export function describeEmailMailboxBootstrapUi(mailbox: {
  syncStatus?: string | null;
  syncProgressCurrent?: number | null;
  syncProgressTotal?: number | null;
}): {
  bootstrapInProgress: boolean;
  primaryLine: string | null;
  secondaryLine: string | null;
} {
  const status = String(mailbox.syncStatus || "").toLowerCase();
  if (status !== "connected" && status !== "syncing") {
    return { bootstrapInProgress: false, primaryLine: null, secondaryLine: null };
  }
  if (isEmailBootstrapInProgress(mailbox)) {
    const n = Math.max(0, Number(mailbox.syncProgressCurrent) || 0);
    return {
      bootstrapInProgress: true,
      primaryLine:
        n > 0
          ? `Gmail connected — importing recent conversations (${n} imported)…`
          : "Gmail connected — importing recent conversations…",
      secondaryLine: "New emails sync automatically",
    };
  }
  if (status === "connected") {
    const imported = Math.max(0, Number(mailbox.syncProgressCurrent) || 0);
    return {
      bootstrapInProgress: false,
      primaryLine: imported > 0 ? "Recent conversations imported" : "Gmail connected",
      secondaryLine: "New emails sync automatically",
    };
  }
  return { bootstrapInProgress: false, primaryLine: null, secondaryLine: null };
}

export type NormalizedEmailAddress = {
  email: string;
  name?: string | null;
};

export type NormalizedEmailAttachmentMeta = {
  filename: string;
  mimeType?: string | null;
  size?: number | null;
  providerAttachmentId: string;
  /** Content-ID without angle brackets (inline MIME parts). */
  contentId?: string | null;
  /** True when Content-Disposition is inline or Content-ID is present. */
  isInline?: boolean;
};

export type NormalizedEmailMessage = {
  provider: EmailProviderId;
  providerMessageId: string;
  providerThreadId: string;
  direction: "inbound" | "outbound";
  subject: string | null;
  snippet: string | null;
  textBody: string | null;
  /** Preserve native plaintext vs an HTML/snippet display fallback for intent checks. */
  textBodySource?: "plain" | "html" | "snippet";
  htmlBody: string | null;
  from: NormalizedEmailAddress;
  to: NormalizedEmailAddress[];
  cc: NormalizedEmailAddress[];
  bcc: NormalizedEmailAddress[];
  replyTo: NormalizedEmailAddress | null;
  rfcMessageId: string | null;
  inReplyTo: string | null;
  references: string[];
  sentAt: Date;
  hasAttachments: boolean;
  attachments: NormalizedEmailAttachmentMeta[];
  permanentDeliveryFailure?: { recipient: string; originalMessageId: string | null };
  selectedHeaders?: Record<string, string>;
};

export type EmailRichSendPayload = {
  mailboxId: string;
  subject?: string;
  htmlBody?: string;
  textBody?: string;
  to?: string[];
  cc?: string[];
  bcc?: string[];
  replyMode?: "reply" | "reply_all" | "new";
  /** Gmail thread id when replying */
  providerThreadId?: string;
  inReplyTo?: string;
  references?: string[];
  /**
   * True when this send originated from Prospect Intelligence "Send outreach email".
   * Used to mark outreach_sent only after Gmail send succeeds.
   */
  prospectOutreach?: boolean;
  messagePurpose?: "marketing" | "transactional";
  /** Internal server-generated header only; never trust a client-supplied URL. */
  marketingUnsubscribeUrl?: string;
};

/**
 * Normalize / whitelist emailRich from POST /api/contacts/:id/send.
 * Must preserve prospectOutreach so channelService can mark PI outreach_sent.
 */
export function resolveEmailRichFromSendBody(input: {
  requestedChannel?: string | null;
  emailRich?: Partial<EmailRichSendPayload> | null;
  hasEmailBody?: boolean;
  subject?: unknown;
  htmlBody?: unknown;
  textBody?: unknown;
  content?: unknown;
  to?: unknown;
  cc?: unknown;
  bcc?: unknown;
  replyMode?: unknown;
  providerThreadId?: unknown;
  mailboxId?: unknown;
}): EmailRichSendPayload | undefined {
  const emailRich = input.emailRich || undefined;
  const requested = input.requestedChannel ? String(input.requestedChannel).trim() : undefined;
  const hasEmailBody = Boolean(input.hasEmailBody);
  if (!(requested === "email" || emailRich || hasEmailBody)) return undefined;

  return {
    mailboxId:
      (typeof emailRich?.mailboxId === "string" && emailRich.mailboxId) ||
      (typeof input.mailboxId === "string" && input.mailboxId) ||
      "",
    subject:
      (typeof emailRich?.subject === "string" && emailRich.subject) ||
      (typeof input.subject === "string" ? input.subject : undefined),
    htmlBody:
      (typeof emailRich?.htmlBody === "string" && emailRich.htmlBody) ||
      (typeof input.htmlBody === "string" ? input.htmlBody : undefined),
    textBody:
      (typeof emailRich?.textBody === "string" && emailRich.textBody) ||
      (typeof input.textBody === "string" ? input.textBody : undefined) ||
      (typeof input.content === "string" ? input.content : undefined),
    to: Array.isArray(emailRich?.to)
      ? (emailRich!.to as string[])
      : Array.isArray(input.to)
        ? (input.to as string[])
        : undefined,
    cc: Array.isArray(emailRich?.cc)
      ? (emailRich!.cc as string[])
      : Array.isArray(input.cc)
        ? (input.cc as string[])
        : undefined,
    bcc: Array.isArray(emailRich?.bcc)
      ? (emailRich!.bcc as string[])
      : Array.isArray(input.bcc)
        ? (input.bcc as string[])
        : undefined,
    replyMode:
      emailRich?.replyMode ||
      (input.replyMode === "reply" || input.replyMode === "reply_all" || input.replyMode === "new"
        ? input.replyMode
        : undefined),
    providerThreadId:
      (typeof emailRich?.providerThreadId === "string" && emailRich.providerThreadId) ||
      (typeof input.providerThreadId === "string" ? input.providerThreadId : undefined),
    inReplyTo: typeof emailRich?.inReplyTo === "string" ? emailRich.inReplyTo : undefined,
    references: Array.isArray(emailRich?.references) ? (emailRich!.references as string[]) : undefined,
    // Critical: PI lifecycle marker must survive API sanitization.
    prospectOutreach: emailRich?.prospectOutreach === true,
    messagePurpose: emailRich?.messagePurpose === "marketing" ? "marketing" : undefined,
  };
}

export type EmailSyncMode = "realtime" | "polling_fallback" | "unknown";

export type EmailMailboxPublic = {
  id: string;
  provider: EmailProviderId;
  emailAddress: string;
  displayName: string | null;
  syncStatus: EmailSyncStatus;
  syncError: string | null;
  lastSyncAt: string | null;
  syncProgressCurrent: number;
  syncProgressTotal: number;
  /** True while recent bootstrap is running (syncProgressTotal sentinel). */
  bootstrapInProgress?: boolean;
  isPrimary: boolean;
  initialSyncMode: EmailInitialSyncMode;
  connectedAt: string | null;
  /** Phase 1B — watch/push vs polling; never forces reconnect alone. */
  watchStatus?: GmailWatchStatus | null;
  syncMode?: EmailSyncMode | null;
  syncModeLabel?: string | null;
};

export function normalizeEmailAddress(raw: string | null | undefined): string | null {
  const v = String(raw || "").trim().toLowerCase();
  if (!v || !v.includes("@")) return null;
  return v;
}

/**
 * Calendar / invite noise must not create Inbox CRM conversations or drive lead tags.
 * Matching is subject/header based — never by contact display name.
 */
export function isCalendarOrInviteEmail(input: {
  subject?: string | null;
  snippet?: string | null;
  selectedHeaders?: Record<string, string> | null;
}): boolean {
  const subject = String(input.subject || "").trim();
  if (
    /^(invitation|updated invitation|canceled invitation|cancelled invitation)\s*:/i.test(subject)
  ) {
    return true;
  }
  if (/^(accepted|declined|tentative)\s*:/i.test(subject)) return true;
  const headers = input.selectedHeaders || {};
  const headerBlob = Object.entries(headers)
    .map(([k, v]) => `${k}:${v}`)
    .join("\n")
    .toLowerCase();
  if (headerBlob.includes("text/calendar") || headerBlob.includes("method=request")) {
    return true;
  }
  const snippet = String(input.snippet || "").toLowerCase();
  if (snippet.includes("text/calendar") || snippet.includes("begin:vcalendar")) return true;
  return false;
}

export function initialSyncModeToDays(mode: EmailInitialSyncMode): number | null {
  switch (mode) {
    case "last_7_days":
      return 7;
    case "last_30_days":
      return 30;
    case "last_90_days":
      return 90;
    case "new_only":
      return null;
    default:
      return 30;
  }
}
