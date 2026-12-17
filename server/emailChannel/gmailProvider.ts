import { GMAIL_MODIFY_SCOPE, GMAIL_OAUTH_SCOPES, type NormalizedEmailAddress, type NormalizedEmailMessage } from "@shared/emailChannel";
import type {
  EmailHistoryResult,
  EmailMailboxProfile,
  EmailMailboxTokens,
  EmailProvider,
  EmailSendResult,
  EmailSyncPageResult,
} from "./provider";
import { htmlToPlainText } from "./htmlSanitize";
import {
  GmailOAuthDiagnosticError,
  categorizeProfileFetchFailure,
  logGmailOAuthDiag,
  parseGoogleApiErrorBody,
} from "./gmailOAuthDiagnostic";

const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const GMAIL_API = "https://gmail.googleapis.com/gmail/v1";
const GMAIL_PROFILE_PATH = "/users/me/profile";
const GMAIL_PROFILE_ENDPOINT = `${GMAIL_API}${GMAIL_PROFILE_PATH}`;

function requireGmailEnv(): { clientId: string; clientSecret: string } {
  const clientId = String(process.env.GMAIL_CLIENT_ID || process.env.GOOGLE_EMAIL_CLIENT_ID || "").trim();
  const clientSecret = String(
    process.env.GMAIL_CLIENT_SECRET || process.env.GOOGLE_EMAIL_CLIENT_SECRET || "",
  ).trim();
  if (!clientId || !clientSecret) {
    throw new Error(
      "Gmail OAuth is not configured. Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET (separate Google Cloud OAuth client recommended).",
    );
  }
  return { clientId, clientSecret };
}

function parseEmailHeader(raw: string | undefined | null): NormalizedEmailAddress | null {
  const v = String(raw || "").trim();
  if (!v) return null;
  const angle = v.match(/^(.*)<([^>]+)>$/);
  if (angle) {
    const email = angle[2].trim().toLowerCase();
    const name = angle[1].trim().replace(/^["']+|["']+$/g, "").trim() || null;
    if (!email.includes("@")) return null;
    return { email, name };
  }
  if (v.includes("@")) return { email: v.toLowerCase(), name: null };
  return null;
}

function parseAddressList(raw: string | undefined | null): NormalizedEmailAddress[] {
  if (!raw?.trim()) return [];
  return raw
    .split(",")
    .map((p) => parseEmailHeader(p.trim()))
    .filter((x): x is NormalizedEmailAddress => !!x);
}

function headerMap(headers: Array<{ name?: string; value?: string }> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of headers || []) {
    const n = String(h.name || "").toLowerCase();
    if (!n) continue;
    out[n] = String(h.value || "");
  }
  return out;
}

function decodeBase64Url(data: string | undefined | null): string {
  if (!data) return "";
  const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
  try {
    return Buffer.from(normalized, "base64").toString("utf8");
  } catch {
    return "";
  }
}

function extractBodies(payload: any): { text: string | null; html: string | null } {
  let text: string | null = null;
  let html: string | null = null;

  const walk = (part: any) => {
    if (!part) return;
    const mime = String(part.mimeType || "").toLowerCase();
    if (mime === "text/plain" && part.body?.data && !text) {
      text = decodeBase64Url(part.body.data);
    }
    if (mime === "text/html" && part.body?.data && !html) {
      html = decodeBase64Url(part.body.data);
    }
    for (const child of part.parts || []) walk(child);
  };
  walk(payload);
  return { text, html };
}

function isDeliveryStatusMime(mime: string | undefined): boolean {
  return /^(?:message\/(?:global-)?delivery-status)$/i.test(mime || "");
}

function extractPermanentDeliveryFailure(
  payload: any,
  headers: Record<string, string>,
  text: string,
): NormalizedEmailMessage["permanentDeliveryFailure"] {
  const from = parseEmailHeader(headers.from)?.email || "";
  if (!/^(?:mailer-daemon|postmaster)@/i.test(from)) return undefined;

  const failures = new Set<string>();
  let hasStatusPart = false;
  let originalMessageId = headers["in-reply-to"] || null;
  const walk = (part: any) => {
    const mime = String(part?.mimeType || "").toLowerCase();
    if (isDeliveryStatusMime(mime)) {
      hasStatusPart = true;
      // Gmail format=full can wrap internationalized status fields in a text/plain child.
      const statusText = part.body?.data
        ? decodeBase64Url(part.body.data)
        : (part.parts || [])
          .filter((child: any) => child.mimeType?.toLowerCase() === "text/plain")
          .map((child: any) => decodeBase64Url(child.body?.data))
          .join("\r\n\r\n");
      for (const block of statusText.split(/\r?\n\s*\r?\n/)) {
        if (!/^Action:[ \t]*failed[ \t]*\r?$/im.test(block) ||
            !/^Status:[ \t]*5\.1\.[136][ \t]*\r?$/im.test(block)) continue;
        const recipient = /^Final-Recipient:[ \t]*rfc822;[ \t]*([^\s<>]+)[ \t]*\r?$/im.exec(block)?.[1];
        const parsed = recipient && parseEmailHeader(recipient)?.email;
        if (parsed) failures.add(parsed.toLowerCase());
      }
      return;
    }
    if (["message/rfc822", "message/global", "message/global-headers", "text/rfc822-headers"].includes(mime)) {
      originalMessageId = headerMap(part.headers)["message-id"] ||
        /^Message-ID:[ \t]*(<[^>]+>)/im.exec(decodeBase64Url(part.body?.data))?.[1] ||
        originalMessageId;
      return;
    }
    for (const child of part?.parts || []) walk(child);
  };
  walk(payload);
  if (!hasStatusPart && from.toLowerCase() === "mailer-daemon@googlemail.com" &&
      /\b550[ \t-]+5\.1\.1\b/.test(text)) {
    const recipients = parseAddressList(headers["x-failed-recipients"]);
    if (recipients.length === 1) failures.add(recipients[0].email.toLowerCase());
    if (recipients.length === 0) {
      const address = /(?:wasn['’]t|was not|could not be) delivered to\s+([^\s<>]+@[^\s<>]+)\s+because/i.exec(text)?.[1];
      const parsed = address && parseEmailHeader(address)?.email;
      if (parsed) failures.add(parsed.toLowerCase());
    }
  }
  if (failures.size !== 1) return undefined;
  return { recipient: [...failures][0], originalMessageId };
}

function extractAttachments(payload: any): NormalizedEmailMessage["attachments"] {
  const out: NormalizedEmailMessage["attachments"] = [];
  const walk = (part: any) => {
    if (!part) return;
    const filename = String(part.filename || "").trim();
    const attId = part.body?.attachmentId;
    const partHeaders = headerMap(part.headers);
    const rawCid = partHeaders["content-id"] || "";
    const contentId = rawCid.replace(/^<|>$/g, "").trim() || null;
    const disposition = String(partHeaders["content-disposition"] || "").split(";")[0].trim().toLowerCase();
    const mime = String(part.mimeType || "").toLowerCase();
    const isInline = mime.startsWith("image/") && (disposition === "inline" || !!contentId);
    const looksLikeInlineImage =
      !!attId &&
      (isInline || mime.startsWith("image/")) &&
      (contentId || filename || mime.startsWith("image/"));

    const embeddedId = typeof part.partId === "string" && (filename || disposition === "attachment")
      ? `mime-part:${part.partId}` : null;
    if ((attId || embeddedId) && (filename || looksLikeInlineImage || disposition === "attachment")) {
      out.push({
        filename: filename || (isInline ? "inline" : "attachment"),
        mimeType: part.mimeType || null,
        size: typeof part.body?.size === "number" ? part.body.size : null,
        providerAttachmentId: String(attId || embeddedId),
        contentId: isInline ? contentId : null,
        isInline: isInline || undefined,
      });
    }
    for (const child of part.parts || []) walk(child);
  };
  walk(payload);
  return out;
}

export const GMAIL_ATTACHMENT_METADATA_VERSION = "1";

function mimePartFields(fieldList: string, depth: number): string {
  return depth === 0 ? fieldList : `${fieldList},parts(${mimePartFields(fieldList, depth - 1)})`;
}

function findMimePart(part: any, id: string): any {
  if (part?.partId === id) return part;
  for (const child of part?.parts || []) {
    const found = findMimePart(child, id);
    if (found) return found;
  }
  return null;
}

/**
 * Raw non-ASCII in an RFC 5322 Subject is not portable: Gmail recipients can
 * display mojibake ("Â..." instead of an em dash). Use RFC 2047 UTF-8 encoded
 * words and fold each complete Unicode code point without splitting bytes.
 */
export function encodeMimeSubject(subject: string): string {
  if (/^[\x20-\x7e]*$/.test(subject)) return subject;
  const words: string[] = [];
  let chunk = "";
  let size = 0;
  const push = () => {
    if (!chunk) return;
    words.push("=?UTF-8?B?" + Buffer.from(chunk, "utf8").toString("base64") + "?=");
    chunk = "";
    size = 0;
  };
  for (const cp of subject) {
    const n = Buffer.byteLength(cp, "utf8");
    if (size + n > 36) push();
    chunk += cp;
    size += n;
  }
  push();
  return words.join("\r\n ");
}

export function toRfc2822(params: {
  from: string;
  unsubscribeUrl?: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  textBody: string;
  htmlBody?: string | null;
  inReplyTo?: string | null;
  references?: string[] | null;
}): string {
  const headerValues = [params.from, ...params.to, ...(params.cc || []), ...(params.bcc || []), params.subject, params.inReplyTo || "", ...(params.references || [])];
  if (headerValues.some(v => /[\r\n\0]/.test(v))) throw new Error("Unsafe email header");
  const lines: string[] = [];
  if (params.unsubscribeUrl) {
    const u = new URL(params.unsubscribeUrl);
    if (u.protocol !== "https:" || u.username || u.password || /[\r\n<>]/.test(params.unsubscribeUrl)) throw new Error("Unsafe unsubscribe header");
    lines.push(`List-Unsubscribe: <${params.unsubscribeUrl}>`);
    lines.push("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
  }
  lines.push(`From: ${params.from}`);
  lines.push(`To: ${params.to.join(", ")}`);
  if (params.cc?.length) lines.push(`Cc: ${params.cc.join(", ")}`);
  if (params.bcc?.length) lines.push(`Bcc: ${params.bcc.join(", ")}`);
  lines.push(`Subject: ${encodeMimeSubject(params.subject)}`);
  lines.push("MIME-Version: 1.0");
  if (params.inReplyTo) lines.push(`In-Reply-To: ${params.inReplyTo}`);
  if (params.references?.length) lines.push(`References: ${params.references.join(" ")}`);

  const html = params.htmlBody?.trim();
  if (html) {
    const boundary = `whachat_${Date.now()}`;
    lines.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    lines.push("");
    lines.push(`--${boundary}`);
    lines.push("Content-Type: text/plain; charset=UTF-8");
    lines.push("");
    lines.push(params.textBody);
    lines.push(`--${boundary}`);
    lines.push("Content-Type: text/html; charset=UTF-8");
    lines.push("");
    lines.push(html);
    lines.push(`--${boundary}--`);
  } else {
    lines.push("Content-Type: text/plain; charset=UTF-8");
    lines.push("");
    lines.push(params.textBody);
  }
  return lines.join("\r\n");
}

function encodeRawMessage(rfc2822: string): string {
  return Buffer.from(rfc2822)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function normalizeGmailApiMessage(raw: any): NormalizedEmailMessage | null {
  const labels = Array.isArray(raw?.labelIds) ? raw.labelIds : [];
  if (labels.includes("DRAFT")) return null;
  const id = String(raw?.id || "").trim();
  const threadId = String(raw?.threadId || "").trim();
  if (!id || !threadId) return null;

  const headers = headerMap(raw?.payload?.headers);
  const from = parseEmailHeader(headers.from) || { email: "unknown@invalid", name: null };
  const to = parseAddressList(headers.to);
  const cc = parseAddressList(headers.cc);
  const bcc = parseAddressList(headers.bcc);
  const replyTo = parseEmailHeader(headers["reply-to"]);
  const subject = headers.subject || null;
  const rfcMessageId = headers["message-id"] || null;
  const inReplyTo = headers["in-reply-to"] || null;
  const references = headers.references
    ? headers.references.split(/\s+/).map((s) => s.trim()).filter(Boolean)
    : [];

  const bodies = extractBodies(raw.payload);
  const attachments = extractAttachments(raw.payload);
  const direction = labels.includes("SENT") ? "outbound" : "inbound";

  const textBody =
    bodies.text?.trim() ||
    (bodies.html ? htmlToPlainText(bodies.html) : null) ||
    String(raw.snippet || "").trim() ||
    null;

  const internalDate = raw.internalDate ? new Date(Number(raw.internalDate)) : new Date();

  return {
    provider: "gmail",
    providerMessageId: id,
    providerThreadId: threadId,
    direction,
    subject,
    snippet: raw.snippet || textBody?.slice(0, 200) || null,
    textBody,
    textBodySource: bodies.text?.trim() ? "plain" : bodies.html ? "html" : "snippet",
    htmlBody: bodies.html,
    permanentDeliveryFailure: direction === "inbound"
      ? extractPermanentDeliveryFailure(raw.payload, headers, textBody || "")
      : undefined,
    from,
    to,
    cc,
    bcc,
    replyTo,
    rfcMessageId,
    inReplyTo,
    references,
    sentAt: Number.isNaN(internalDate.getTime()) ? new Date() : internalDate,
    hasAttachments: attachments.length > 0,
    attachments,
    selectedHeaders: {
      "x-whachat-attachment-metadata-version": GMAIL_ATTACHMENT_METADATA_VERSION,
      from: headers.from || "",
      to: headers.to || "",
      cc: headers.cc || "",
      subject: headers.subject || "",
      date: headers.date || "",
      "reply-to": headers["reply-to"] || "",
      "content-type": headers["content-type"] || "",
      "auto-submitted": headers["auto-submitted"] || "",
      "list-id": headers["list-id"] || "",
      precedence: headers.precedence || "",
    },
  };
}

export class GmailEmailProvider implements EmailProvider {
  readonly id = "gmail" as const;

  getAuthorizationUrl(params: { state: string; redirectUri: string; codeChallenge?: string }): string {
    const { clientId } = requireGmailEnv();
    const q = new URLSearchParams({
      client_id: clientId,
      redirect_uri: params.redirectUri,
      response_type: "code",
      scope: GMAIL_OAUTH_SCOPES.join(" "),
      access_type: "offline",
      prompt: "consent",
      state: params.state,
    });
    if (params.codeChallenge) {
      q.set("code_challenge", params.codeChallenge);
      q.set("code_challenge_method", "S256");
    }
    return `${GOOGLE_AUTH}?${q.toString()}`;
  }

  async exchangeAuthorizationCode(params: {
    code: string;
    redirectUri: string;
    codeVerifier?: string;
  }): Promise<EmailMailboxTokens & EmailMailboxProfile> {
    const { clientId, clientSecret } = requireGmailEnv();
    const body = new URLSearchParams({
      code: params.code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: params.redirectUri,
      grant_type: "authorization_code",
    });
    if (params.codeVerifier) body.set("code_verifier", params.codeVerifier);

    logGmailOAuthDiag("token_exchange_started", {
      redirectUriHost: (() => {
        try {
          return new URL(params.redirectUri).host;
        } catch {
          return "invalid_redirect_uri";
        }
      })(),
      hasCodeVerifier: !!params.codeVerifier,
    });

    const tokenRes = await fetch(GOOGLE_TOKEN, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const tokenJson = (await tokenRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (!tokenRes.ok || !tokenJson.access_token) {
      const parsed = parseGoogleApiErrorBody(tokenRes.status, tokenJson);
      logGmailOAuthDiag("token_exchange_failed", {
        httpStatus: parsed.httpStatus,
        googleErrorCode: parsed.googleErrorCode,
        googleErrorMessage: parsed.googleErrorMessage,
        googleErrorStatus: parsed.googleErrorStatus,
        endpoint: GOOGLE_TOKEN,
      });
      throw new GmailOAuthDiagnosticError(
        "token_exchange_failed",
        "Gmail OAuth token exchange failed",
        {
          httpStatus: parsed.httpStatus,
          googleErrorCode: parsed.googleErrorCode,
          googleErrorMessage: parsed.googleErrorMessage,
        },
      );
    }

    const accessToken = String(tokenJson.access_token);
    const refreshToken = tokenJson.refresh_token ? String(tokenJson.refresh_token) : null;
    const expiresIn = Number(tokenJson.expires_in || 3600);
    const grantedScopes = tokenJson.scope ? String(tokenJson.scope) : null;

    logGmailOAuthDiag("token_exchange_ok", {
      httpStatus: tokenRes.status,
      hasAccessToken: true,
      hasRefreshToken: !!refreshToken,
      grantedScopes,
      expiresIn,
    });

    if (grantedScopes !== null && !grantedScopes.split(/\s+/).includes(GMAIL_MODIFY_SCOPE)) {
      throw new GmailOAuthDiagnosticError("insufficient_permissions", "Gmail mailbox permission was not granted");
    }

    const profile = await this.getMailboxProfile(accessToken, {
      grantedScopes,
      hasRefreshToken: !!refreshToken,
    });

    return {
      accessToken,
      refreshToken,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
      scopes: grantedScopes || GMAIL_OAUTH_SCOPES.join(" "),
      ...profile,
    };
  }

  async refreshAccessToken(refreshToken: string): Promise<EmailMailboxTokens> {
    const { clientId, clientSecret } = requireGmailEnv();
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    });
    const tokenRes = await fetch(GOOGLE_TOKEN, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const tokenJson = (await tokenRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (!tokenRes.ok || !tokenJson.access_token) {
      throw new Error("Gmail token refresh failed — reconnect required");
    }
    const expiresIn = Number(tokenJson.expires_in || 3600);
    return {
      accessToken: String(tokenJson.access_token),
      refreshToken,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
      scopes: tokenJson.scope ? String(tokenJson.scope) : null,
    };
  }

  async getMailboxProfile(
    accessToken: string,
    opts?: { grantedScopes?: string | null; hasRefreshToken?: boolean },
  ): Promise<EmailMailboxProfile> {
    logGmailOAuthDiag("profile_fetch_started", {
      endpoint: GMAIL_PROFILE_ENDPOINT,
      path: GMAIL_PROFILE_PATH,
      hasAccessToken: !!accessToken,
      hasRefreshToken: opts?.hasRefreshToken ?? null,
      grantedScopes: opts?.grantedScopes ?? null,
    });

    const res = await fetch(GMAIL_PROFILE_ENDPOINT, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;

    if (!res.ok) {
      const parsed = parseGoogleApiErrorBody(res.status, json);
      const category = categorizeProfileFetchFailure(parsed);

      // TEMPORARY: plain console.log probe — Railway indexes stdout startup logs reliably.
      console.log(
        `[GmailProfile403Probe] ${JSON.stringify({
          status: res.status,
          statusText: res.statusText || null,
          googleErrorCode: parsed.googleErrorCode,
          googleErrorMessage: parsed.googleErrorMessage,
          googleErrorStatus: parsed.googleErrorStatus,
          googleErrorReason: parsed.googleErrorReason,
          endpoint: GMAIL_PROFILE_PATH,
          grantedScopes: opts?.grantedScopes ?? null,
        })}`,
      );

      logGmailOAuthDiag("profile_fetch_failed", {
        httpStatus: parsed.httpStatus,
        googleErrorCode: parsed.googleErrorCode,
        googleErrorMessage: parsed.googleErrorMessage,
        endpoint: GMAIL_PROFILE_PATH,
        grantedScopes: opts?.grantedScopes ?? null,
        hasAccessToken: !!accessToken,
        hasRefreshToken: !!opts?.hasRefreshToken,
        category,
        googleErrorStatus: parsed.googleErrorStatus,
        googleErrorReason: parsed.googleErrorReason,
      });
      throw new GmailOAuthDiagnosticError(category, "Failed to load Gmail profile", {
        httpStatus: parsed.httpStatus,
        googleErrorCode: parsed.googleErrorCode,
        googleErrorMessage: parsed.googleErrorMessage,
        googleErrorStatus: parsed.googleErrorStatus,
        googleErrorReason: parsed.googleErrorReason,
      });
    }

    // Gmail users.getProfile returns { emailAddress, messagesTotal?, threadsTotal?, historyId? }
    const emailAddress = String(json.emailAddress || "").trim().toLowerCase();
    if (!emailAddress) {
      logGmailOAuthDiag("profile_fetch_failed", {
        httpStatus: res.status,
        googleErrorCode: "missing_emailAddress",
        googleErrorMessage: "Gmail profile JSON missing emailAddress field",
        endpoint: GMAIL_PROFILE_PATH,
        grantedScopes: opts?.grantedScopes ?? null,
        hasAccessToken: !!accessToken,
        hasRefreshToken: !!opts?.hasRefreshToken,
        category: "profile_response_invalid",
        responseKeys: Object.keys(json).slice(0, 12),
      });
      throw new GmailOAuthDiagnosticError(
        "profile_response_invalid",
        "Gmail profile missing emailAddress",
      );
    }

    logGmailOAuthDiag("profile_fetch_ok", {
      endpoint: GMAIL_PROFILE_PATH,
      hasEmailAddress: true,
      hasHistoryId: typeof json.historyId !== "undefined",
    });

    let displayName: string | null = null;
    try {
      const ui = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (ui.ok) {
        const u = (await ui.json()) as { name?: string };
        displayName = u.name?.trim() || null;
      }
    } catch {
      /* optional — not required for mailbox connect */
    }

    const historyId =
      json.historyId != null && String(json.historyId).trim()
        ? String(json.historyId).trim()
        : null;

    return {
      emailAddress,
      displayName,
      providerAccountId: emailAddress,
      historyId,
    };
  }

  async listRecentMessages(params: {
    accessToken: string;
    afterDate: Date | null;
    pageToken?: string | null;
    maxResults?: number;
  }): Promise<EmailSyncPageResult> {
    const qParts = ["(in:inbox OR in:sent)"];
    if (params.afterDate) {
      const epoch = Math.floor(params.afterDate.getTime() / 1000);
      qParts.push(`after:${epoch}`);
    }
    const qs = new URLSearchParams({
      q: qParts.join(" "),
      maxResults: String(Math.min(Math.max(params.maxResults || 50, 1), 100)),
    });
    if (params.pageToken) qs.set("pageToken", params.pageToken);

    const listRes = await fetch(`${GMAIL_API}/users/me/messages?${qs}`, {
      headers: { Authorization: `Bearer ${params.accessToken}` },
    });
    const listJson = (await listRes.json().catch(() => ({}))) as {
      messages?: Array<{ id: string }>;
      nextPageToken?: string;
      resultSizeEstimate?: number;
    };
    if (!listRes.ok) {
      throw new Error("Gmail messages.list failed");
    }

    const profile = await this.getMailboxProfile(params.accessToken);
    const messages: NormalizedEmailMessage[] = [];
    for (const row of listJson.messages || []) {
      const msg = await this.getMessage(params.accessToken, row.id);
      if (msg) messages.push(msg);
    }

    // historyId from profile endpoint is better; fetch once
    let historyId: string | null = null;
    try {
      const prof = await fetch(`${GMAIL_API}/users/me/profile`, {
        headers: { Authorization: `Bearer ${params.accessToken}` },
      });
      if (prof.ok) {
        const p = (await prof.json()) as { historyId?: string };
        historyId = p.historyId ? String(p.historyId) : null;
      }
    } catch {
      /* ignore */
    }

    void profile;
    return {
      messages,
      nextPageToken: listJson.nextPageToken || null,
      historyId,
    };
  }

  async getMessage(accessToken: string, providerMessageId: string): Promise<NormalizedEmailMessage | null> {
    const res = await fetch(
      `${GMAIL_API}/users/me/messages/${encodeURIComponent(providerMessageId)}?format=full`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    // Gmail replaces the underlying message ID on draft edits and on send.
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Gmail messages.get failed (${res.status})`);
    const raw = await res.json();
    const sender = parseEmailHeader(headerMap(raw.payload?.headers).from)?.email || "";
    if (!raw.labelIds?.includes("SENT") && /^(?:mailer-daemon|postmaster)@/i.test(sender)) {
      for (const part of raw.payload?.parts || []) {
        if (!isDeliveryStatusMime(part.mimeType) ||
            part.body?.data || !part.body?.attachmentId) continue;
        const attachment = await this.getAttachment({
          accessToken, providerMessageId, providerAttachmentId: part.body.attachmentId,
        });
        if (!attachment) throw new Error("Gmail delivery status attachment unavailable");
        part.body.data = attachment.data.toString("base64url");
      }
    }
    return normalizeGmailApiMessage(raw);
  }

  async getAttachmentMetadata(accessToken: string, messageId: string) {
    const fields = mimePartFields("partId,filename,mimeType,headers(name,value),body(size,attachmentId)", 10);
    const params = new URLSearchParams({ format: "full", fields: `id,threadId,payload(${fields})` });
    const response = await fetch(`${GMAIL_API}/users/me/messages/${encodeURIComponent(messageId)}?${params}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const raw = await response.json();
    return {
      id: String(raw.id || ""),
      threadId: String(raw.threadId || ""),
      rfcMessageId: headerMap(raw.payload?.headers)["message-id"] || null,
      attachments: extractAttachments(raw.payload),
    };
  }

  async getAttachment(params: {
    accessToken: string;
    providerMessageId: string;
    providerAttachmentId: string;
  }): Promise<{ data: Buffer; mimeType?: string | null } | null> {
    const msgId = encodeURIComponent(params.providerMessageId);
    if (params.providerAttachmentId.startsWith("mime-part:")) {
      const partId = params.providerAttachmentId.slice("mime-part:".length);
      const fields = mimePartFields("partId,body(data)", 10);
      const query = new URLSearchParams({ format: "full", fields: `payload(${fields})` });
      const response = await fetch(`${GMAIL_API}/users/me/messages/${msgId}?${query}`, {
        headers: { Authorization: `Bearer ${params.accessToken}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) return null;
      const raw = await response.json();
      const data = findMimePart(raw.payload, partId)?.body?.data;
      return typeof data === "string" ? { data: Buffer.from(data, "base64url") } : null;
    }
    const attId = encodeURIComponent(params.providerAttachmentId);
    const res = await fetch(`${GMAIL_API}/users/me/messages/${msgId}/attachments/${attId}`, {
      headers: { Authorization: `Bearer ${params.accessToken}` },
    });
    if (!res.ok) return null;
    const json = (await res.json().catch(() => ({}))) as { data?: string; size?: number };
    if (!json.data) return null;
    const normalized = String(json.data).replace(/-/g, "+").replace(/_/g, "/");
    try {
      return { data: Buffer.from(normalized, "base64"), mimeType: null };
    } catch {
      return null;
    }
  }

  async historyList(params: {
    accessToken: string;
    startHistoryId: string;
  }): Promise<EmailHistoryResult> {
    const qs = new URLSearchParams({ startHistoryId: params.startHistoryId });
    qs.append("historyTypes", "messageAdded");
    qs.append("historyTypes", "labelAdded");

    const ids = new Set<string>();
    let historyId: string | null = null;
    let pageToken: string | undefined;
    do {
      if (pageToken) qs.set("pageToken", pageToken);
      const res = await fetch(`${GMAIL_API}/users/me/history?${qs}`, {
        headers: { Authorization: `Bearer ${params.accessToken}` },
      });
      if (res.status === 404) {
        return { messageIds: [], historyId: null, needsBoundedResync: true };
      }
      if (!res.ok) throw new Error("Gmail history.list failed");

      const json = (await res.json()) as {
        history?: Array<{
          messagesAdded?: Array<{ message?: { id?: string } }>;
          labelsAdded?: Array<{ message?: { id?: string }; labelIds?: string[] }>;
        }>;
        historyId?: string;
        nextPageToken?: string;
      };
      for (const record of json.history || []) {
        for (const added of record.messagesAdded || []) {
          if (added.message?.id) ids.add(added.message.id);
        }
        for (const added of record.labelsAdded || []) {
          if (added.labelIds?.includes("SENT") && added.message?.id) ids.add(added.message.id);
        }
      }
      historyId = json.historyId ? String(json.historyId) : null;
      pageToken = json.nextPageToken;
    } while (pageToken);

    return { messageIds: Array.from(ids), historyId, needsBoundedResync: false };
  }

  async watchMailbox(params: {
    accessToken: string;
    topicName: string;
    labelIds?: string[];
  }): Promise<import("./provider").GmailWatchResult> {
    const topicName = String(params.topicName || "").trim();
    if (!/^projects\/[^/]+\/topics\/[^/]+$/.test(topicName)) {
      throw new Error("Invalid Gmail Pub/Sub topicName");
    }
    const body: { topicName: string; labelIds?: string[] } = { topicName };
    if (params.labelIds?.length) body.labelIds = params.labelIds;

    const res = await fetch(`${GMAIL_API}/users/me/watch`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as {
      historyId?: string;
      expiration?: string;
      error?: { message?: string; code?: number };
    };
    if (!res.ok) {
      throw new Error(json.error?.message || `Gmail users.watch failed (${res.status})`);
    }
    const historyId = json.historyId ? String(json.historyId) : "";
    const expirationMs = json.expiration ? Number(json.expiration) : NaN;
    if (!historyId || !Number.isFinite(expirationMs)) {
      throw new Error("Gmail users.watch response missing historyId/expiration");
    }
    return {
      historyId,
      expiration: new Date(expirationMs),
    };
  }

  async stopWatch(params: { accessToken: string }): Promise<void> {
    const res = await fetch(`${GMAIL_API}/users/me/stop`, {
      method: "POST",
      headers: { Authorization: `Bearer ${params.accessToken}` },
    });
    if (!res.ok && res.status !== 204) {
      // Best-effort on disconnect — do not throw hard.
      const text = await res.text().catch(() => "");
      console.warn(
        JSON.stringify({
          tag: "[GmailWatch]",
          event: "stop_watch_failed",
          status: res.status,
          detail: text.slice(0, 120),
        }),
      );
    }
  }

  async trashMessage(params: {
    accessToken: string;
    providerMessageId: string;
  }): Promise<{ success: boolean; error?: string; alreadyTrashed?: boolean }> {
    const id = String(params.providerMessageId || "").trim();
    if (!id) return { success: false, error: "Missing Gmail message id" };

    const res = await fetch(`${GMAIL_API}/users/me/messages/${encodeURIComponent(id)}/trash`, {
      method: "POST",
      headers: { Authorization: `Bearer ${params.accessToken}` },
    });

    if (res.ok || res.status === 204) {
      return { success: true };
    }

    // Already gone / already in trash — treat as success for local cleanup.
    if (res.status === 404) {
      return { success: true, alreadyTrashed: true };
    }

    const json = (await res.json().catch(() => ({}))) as {
      error?: { message?: string; status?: string; code?: number };
    };
    const message = json.error?.message || `Gmail trash failed (${res.status})`;
    return { success: false, error: message };
  }

  async sendNewEmail(params: {
    accessToken: string;
    from: string;
    payload: import("@shared/emailChannel").EmailRichSendPayload;
    textBody: string;
    htmlBody?: string | null;
    onDispatch?: () => void;
  }): Promise<EmailSendResult> {
    const to = params.payload.to || [];
    if (!to.length) return { success: false, error: "Recipient required" };
    const subject = String(params.payload.subject || "").trim();
    if (!subject) return { success: false, error: "Subject required" };

    const raw = encodeRawMessage(
      toRfc2822({
        from: params.from,
        unsubscribeUrl: params.payload.marketingUnsubscribeUrl,
        to,
        cc: params.payload.cc,
        bcc: params.payload.bcc,
        subject,
        textBody: params.textBody,
        htmlBody: params.htmlBody,
      }),
    );

    params.onDispatch?.();
    const res = await fetch(`${GMAIL_API}/users/me/messages/send`, {
      signal: AbortSignal.timeout(30_000),
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw }),
    }).catch(() => {
      // Delivery may have succeeded before transport loss: never auto-retry it.
      throw new Error("ambiguous_provider_delivery: inspect provider delivery before retry");
    });
    const json = (await res.json().catch(() => ({}))) as {
      id?: string;
      threadId?: string;
      error?: { message?: string };
    };
    if (params.payload.marketingUnsubscribeUrl &&
        (res.status >= 500 || res.status === 408 || (res.ok && !json.id))) {
      throw new Error("ambiguous_provider_delivery: inspect provider delivery before retry");
    }
    if (!res.ok) {
      return { success: false, error: json.error?.message || "Gmail send failed" };
    }
    return {
      success: true,
      providerMessageId: json.id,
      providerThreadId: json.threadId,
    };
  }

  async replyToThread(params: {
    accessToken: string;
    from: string;
    threadId: string;
    payload: import("@shared/emailChannel").EmailRichSendPayload;
    textBody: string;
    htmlBody?: string | null;
    onDispatch?: () => void;
  }): Promise<EmailSendResult> {
    const to = params.payload.to || [];
    if (!to.length) return { success: false, error: "Recipient required" };
    const subject = String(params.payload.subject || "").trim() || "Re:";

    const raw = encodeRawMessage(
      toRfc2822({
        from: params.from,
        unsubscribeUrl: params.payload.marketingUnsubscribeUrl,
        to,
        cc: params.payload.cc,
        bcc: params.payload.bcc,
        subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`,
        textBody: params.textBody,
        htmlBody: params.htmlBody,
        inReplyTo: params.payload.inReplyTo,
        references: params.payload.references,
      }),
    );

    params.onDispatch?.();
    const res = await fetch(`${GMAIL_API}/users/me/messages/send`, {
      signal: AbortSignal.timeout(30_000),
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw, threadId: params.threadId }),
    }).catch(() => {
      // Delivery may have succeeded before transport loss: never auto-retry it.
      throw new Error("ambiguous_provider_delivery: inspect provider delivery before retry");
    });
    const json = (await res.json().catch(() => ({}))) as {
      id?: string;
      threadId?: string;
      error?: { message?: string };
    };
    if (params.payload.marketingUnsubscribeUrl &&
        (res.status >= 500 || res.status === 408 || (res.ok && !json.id))) {
      throw new Error("ambiguous_provider_delivery: inspect provider delivery before retry");
    }
    if (!res.ok) {
      return { success: false, error: json.error?.message || "Gmail reply failed" };
    }
    return {
      success: true,
      providerMessageId: json.id,
      providerThreadId: json.threadId || params.threadId,
    };
  }
}

export const gmailEmailProvider = new GmailEmailProvider();

export function getEmailProvider(id: string = "gmail"): EmailProvider {
  if (id === "gmail") return gmailEmailProvider;
  throw new Error(`Email provider not implemented: ${id}`);
}
