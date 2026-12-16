/**
 * Public widget request hardening: existence, enabled, origin, payload, rate limits.
 * Origin allowlist is an abuse control — not the only security boundary.
 */

import type { Request, Response } from "express";
import {
  normalizeAllowedOriginsList,
  canonicalizeOriginInput,
  originMatchesAllowlist,
  parseAllowAnyOrigin,
  publicWidgetEmbedDecision,
  publicWidgetOriginGateRequired,
} from "@shared/webchatOriginPolicy";
import { parseHttpUrl } from "@shared/webchatPageContext";
import { createWebchatVisitorId, isPublicWebchatVisitorId } from "@shared/webchatVisitorId";
import {
  matchWidgetPageRule as matchWidgetPageRuleShared,
  type MatchedWidgetPageRule,
} from "@shared/webchatPageRuleMatch";
import {
  WEBCHAT_POLL_LIMIT_IP,
  WEBCHAT_POLL_LIMIT_VISITOR,
  WEBCHAT_POLL_LIMIT_WIDGET,
  WEBCHAT_POLL_WINDOW_MS,
} from "@shared/webchatPollPolicy";
import {
  WEBCHAT_MEDIA_GET_LIMIT_IP,
  WEBCHAT_MEDIA_GET_LIMIT_VISITOR,
  WEBCHAT_MEDIA_GET_WINDOW_MS,
  WEBCHAT_VISITOR_UPLOAD_LIMIT_PER_WINDOW,
  WEBCHAT_VISITOR_UPLOAD_WINDOW_MS,
} from "@shared/webchatImagePolicy";
import { consumeRateLimit, getClientIp } from "./rateLimitMiddleware";
import { getWidgetOwnerByPublicId, type WidgetOwner } from "./widgetIdentity";

export const WEBCHAT_GENERIC_NOT_FOUND = { error: "Not found" };
export const WEBCHAT_GENERIC_RATE_LIMIT = { error: "Too many requests. Please try again shortly." };

const MAX_MESSAGE = 4000;
const MAX_NAME = 120;
const MAX_TITLE = 300;

export const WEBCHAT_PUBLIC_CACHE_CONTROL = "private, no-store, no-cache, must-revalidate";
export const WEBCHAT_CDN_CACHE_CONTROL = "no-store";
export const WEBCHAT_PUBLIC_NOSNIFF = "nosniff";

export function applyWebchatPublicCacheHeaders(res: {
  setHeader(name: string, value: string): unknown;
}): void {
  res.setHeader("Cache-Control", WEBCHAT_PUBLIC_CACHE_CONTROL);
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.setHeader("Surrogate-Control", WEBCHAT_CDN_CACHE_CONTROL);
  res.setHeader("CDN-Cache-Control", WEBCHAT_CDN_CACHE_CONTROL);
  res.setHeader("Cloudflare-CDN-Cache-Control", WEBCHAT_CDN_CACHE_CONTROL);
  res.setHeader("X-Content-Type-Options", WEBCHAT_PUBLIC_NOSNIFF);
}

export function sendWebchatPublicJson(
  res: {
    setHeader(name: string, value: string): unknown;
    status(code: number): { json(body: unknown): unknown };
    json(body: unknown): unknown;
  },
  status: number,
  body: unknown,
): unknown {
  applyWebchatPublicCacheHeaders(res);
  if (status === 200) return res.json(body);
  return res.status(status).json(body);
}

export type WidgetSettingsShape = {
  enabled?: boolean;
  allowedOrigins?: unknown;
};

export function isWidgetEnabled(settings: Record<string, unknown> | undefined): boolean {
  return settings?.enabled === true;
}

export function parseAllowedOrigins(settings: Record<string, unknown> | undefined): string[] {
  return normalizeAllowedOriginsList(settings?.allowedOrigins);
}

export function originFromHeader(value: string | undefined): string | null {
  if (!value) return null;
  try {
    if (value.startsWith("http://") || value.startsWith("https://")) {
      return new URL(value).origin.toLowerCase();
    }
    return `https://${value}`.replace(/\/$/, "").toLowerCase();
  } catch {
    return null;
  }
}

export function requestOrigin(req: Request): string | null {
  const origin = originFromHeader(
    typeof req.headers.origin === "string" ? req.headers.origin : undefined,
  );
  if (origin) return origin;
  const referer = originFromHeader(
    typeof req.headers.referer === "string" ? req.headers.referer : undefined,
  );
  return referer;
}

export function originAllowed(
  allowed: string[],
  candidateOrigin: string | null,
  parentUrl?: string | null,
  opts?: { allowAny?: boolean },
): boolean {
  if (opts?.allowAny) return true;
  if (allowed.length === 0) return false;
  if (candidateOrigin && originMatchesAllowlist(allowed, candidateOrigin)) return true;
  const parent = parseHttpUrl(parentUrl || "");
  if (parent && originMatchesAllowlist(allowed, parent.origin.toLowerCase())) return true;
  return false;
}

export function parentUrlAllowed(
  allowed: string[],
  parentUrl: string | undefined,
  opts?: { allowAny?: boolean },
): boolean {
  if (!parentUrl) return true;
  const parsed = parseHttpUrl(parentUrl);
  if (!parsed) return false;
  if (opts?.allowAny) return true;
  if (allowed.length === 0) return false;
  return originAllowed(allowed, parsed.origin.toLowerCase(), parentUrl, opts);
}

export type WebchatInboundBody = {
  clientMessageId?: string;
  visitorId: string;
  message: string;
  name?: string;
  source?: string;
  parentUrl?: string;
  pageTitle?: string;
  referrer?: string;
  locale?: string;
  pageRuleActionIndex?: number;
};

export type { MatchedWidgetPageRule };

export function matchWidgetPageRule(
  settings: Record<string, unknown> | undefined,
  href: string,
  locale?: string | null,
  widgetId?: string | null,
): MatchedWidgetPageRule | null {
  return matchWidgetPageRuleShared(settings, href, locale, widgetId);
}

export function parseWebchatInboundBody(body: unknown): { ok: true; data: WebchatInboundBody } | { ok: false } {
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const clientMessageId = b.clientMessageId;
  if (clientMessageId !== undefined && (typeof clientMessageId !== "string" || !/^[a-zA-Z0-9_-]{8,100}$/.test(clientMessageId))) return { ok: false };
  const message = typeof b.message === "string" ? b.message.trim() : "";
  if (!message || message.length > MAX_MESSAGE) return { ok: false };
  let visitorId = typeof b.visitorId === "string" ? b.visitorId.trim() : "";
  if (!visitorId) visitorId = createWebchatVisitorId();
  if (!isPublicWebchatVisitorId(visitorId)) return { ok: false };
  const name = typeof b.name === "string" ? b.name.trim().slice(0, MAX_NAME) : undefined;
  const source = typeof b.source === "string" ? b.source.trim().slice(0, 80) : undefined;
  const parentUrl = typeof b.parentUrl === "string" ? b.parentUrl.trim().slice(0, 2000) : undefined;
  if (parentUrl && !parseHttpUrl(parentUrl)) return { ok: false };
  const pageTitle = typeof b.pageTitle === "string" ? b.pageTitle.trim().slice(0, MAX_TITLE) : undefined;
  const referrer = typeof b.referrer === "string" ? b.referrer.trim().slice(0, 2000) : undefined;
  if (referrer && !parseHttpUrl(referrer)) return { ok: false };
  const localeRaw = typeof b.locale === "string" ? b.locale.trim().toLowerCase().split("-")[0] : "";
  const locale = localeRaw && /^[a-z]{2,8}$/.test(localeRaw) ? localeRaw.slice(0, 8) : undefined;
  const actionRaw =
    b.pageRuleAction && typeof b.pageRuleAction === "object"
      ? (b.pageRuleAction as Record<string, unknown>).actionIndex
      : b.pageRuleActionIndex;
  const pageRuleActionIndex =
    typeof actionRaw === "number" && Number.isInteger(actionRaw) && actionRaw >= 0 && actionRaw <= 7
      ? actionRaw
      : undefined;
  return {
    ok: true,
    data: { visitorId, message, name, source, parentUrl, pageTitle, referrer, locale, pageRuleActionIndex, ...(typeof clientMessageId === "string" ? { clientMessageId } : {}) },
  };
}

export async function consumeWebchatRateLimits(params: {
  req: Request;
  widgetPublicId: string;
  visitorId?: string;
}): Promise<boolean> {
  const ip = getClientIp(params.req);
  const windowMs = 15 * 60 * 1000;
  const widget = await consumeRateLimit(`webchat:widget:${params.widgetPublicId}`, 120, windowMs);
  if (!widget.allowed) return false;
  const ipBucket = await consumeRateLimit(`webchat:ip:${ip}`, 60, windowMs);
  if (!ipBucket.allowed) return false;
  if (params.visitorId) {
    const vis = await consumeRateLimit(
      `webchat:visitor:${params.widgetPublicId}:${params.visitorId}`,
      40,
      windowMs,
    );
    if (!vis.allowed) return false;
  }
  return true;
}

/** Separate from inbound buckets so 2.5s polling cannot starve POST or trip the 40/visitor write cap. */
export async function consumeWebchatPollRateLimits(params: {
  req: Request;
  widgetPublicId: string;
  visitorId: string;
}): Promise<boolean> {
  const ip = getClientIp(params.req);
  const windowMs = WEBCHAT_POLL_WINDOW_MS;
  const widget = await consumeRateLimit(
    `webchat:poll:widget:${params.widgetPublicId}`,
    WEBCHAT_POLL_LIMIT_WIDGET,
    windowMs,
  );
  if (!widget.allowed) return false;
  const ipBucket = await consumeRateLimit(`webchat:poll:ip:${ip}`, WEBCHAT_POLL_LIMIT_IP, windowMs);
  if (!ipBucket.allowed) return false;
  const vis = await consumeRateLimit(
    `webchat:poll:visitor:${params.widgetPublicId}:${params.visitorId}`,
    WEBCHAT_POLL_LIMIT_VISITOR,
    windowMs,
  );
  return vis.allowed;
}

export async function consumeWebchatMediaGetRateLimits(params: {
  req: Request;
  widgetPublicId: string;
  visitorId: string;
}): Promise<boolean> {
  const ip = getClientIp(params.req);
  const windowMs = WEBCHAT_MEDIA_GET_WINDOW_MS;
  const vis = await consumeRateLimit(
    `webchat:media:get:visitor:${params.widgetPublicId}:${params.visitorId}`,
    WEBCHAT_MEDIA_GET_LIMIT_VISITOR,
    windowMs,
  );
  if (!vis.allowed) return false;
  const ipBucket = await consumeRateLimit(
    `webchat:media:get:ip:${ip}`,
    WEBCHAT_MEDIA_GET_LIMIT_IP,
    windowMs,
  );
  return ipBucket.allowed;
}

export async function consumeWebchatMediaUploadRateLimits(params: {
  req: Request;
  widgetPublicId: string;
  visitorId: string;
}): Promise<boolean> {
  const vis = await consumeRateLimit(
    `webchat:media:upload:visitor:${params.widgetPublicId}:${params.visitorId}`,
    WEBCHAT_VISITOR_UPLOAD_LIMIT_PER_WINDOW,
    WEBCHAT_VISITOR_UPLOAD_WINDOW_MS,
  );
  if (!vis.allowed) return false;
  const ip = getClientIp(params.req);
  const ipBucket = await consumeRateLimit(
    `webchat:media:upload:ip:${ip}`,
    WEBCHAT_VISITOR_UPLOAD_LIMIT_PER_WINDOW * 8,
    WEBCHAT_VISITOR_UPLOAD_WINDOW_MS,
  );
  return ipBucket.allowed;
}

export async function consumeWebchatContactCap(params: {
  widgetPublicId: string;
  visitorId: string;
  isNewContact: boolean;
}): Promise<boolean> {
  if (!params.isNewContact) return true;
  const cap = await consumeRateLimit(`webchat:newcontact:${params.widgetPublicId}`, 30, 60 * 60 * 1000);
  return cap.allowed;
}

export type ResolvedWidgetAccess =
  | { ok: true; owner: WidgetOwner; allowedOrigins: string[] }
  | { ok: false; status: number; body: Record<string, string> };

export async function resolvePublicWidgetAccess(
  req: Request,
  publicId: string,
  opts?: { parentUrl?: string | null; requireEnabled?: boolean; strictOrigin?: boolean },
): Promise<ResolvedWidgetAccess> {
  const owner = await getWidgetOwnerByPublicId(publicId);
  if (!owner) {
    return { ok: false, status: 404, body: WEBCHAT_GENERIC_NOT_FOUND };
  }
  const requireEnabled = opts?.requireEnabled !== false;
  const embed = publicWidgetEmbedDecision(owner.widgetSettings);
  if (requireEnabled && !embed.ok) {
    return { ok: false, status: 404, body: WEBCHAT_GENERIC_NOT_FOUND };
  }
  const allowAny = parseAllowAnyOrigin(owner.widgetSettings);
  const allowedOrigins = embed.ok ? embed.allowedOrigins : parseAllowedOrigins(owner.widgetSettings);
  const origin = requestOrigin(req);
  const strictOrigin = opts?.strictOrigin !== false;
  if (publicWidgetOriginGateRequired({ strictOrigin, allowAny })) {
    if (!originAllowed(allowedOrigins, origin, opts?.parentUrl, { allowAny })) {
      return { ok: false, status: 404, body: WEBCHAT_GENERIC_NOT_FOUND };
    }
    if (opts?.parentUrl && !parentUrlAllowed(allowedOrigins, opts.parentUrl, { allowAny })) {
      return { ok: false, status: 404, body: WEBCHAT_GENERIC_NOT_FOUND };
    }
  } else if (!allowAny && opts?.parentUrl) {
    if (!parentUrlAllowed(allowedOrigins, opts.parentUrl, { allowAny })) {
      return { ok: false, status: 404, body: WEBCHAT_GENERIC_NOT_FOUND };
    }
  }
  return { ok: true, owner, allowedOrigins };
}

// The merchant loader fetches public settings without cookies. Trust only
// the actual browser Origin here, never the caller-supplied href.
export function applyWidgetSettingsCors(
  req: Request,
  res: Response,
  access: Extract<ResolvedWidgetAccess, { ok: true }>,
): void {
  const origin = req.get("origin");
  if (!origin || canonicalizeOriginInput(origin)?.origin !== origin) return;
  if (!originMatchesAllowlist(access.allowedOrigins, origin) &&
      !parseAllowAnyOrigin(access.owner.widgetSettings)) return;
  res.vary("Origin");
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.removeHeader("Access-Control-Allow-Credentials");
}
