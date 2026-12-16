import type { Request, Response, NextFunction } from "express";
import IORedis from "ioredis";
import { WEBCHAT_POLL_GLOBAL_IP_LIMIT, WEBCHAT_POLL_WINDOW_MS } from "@shared/webchatPollPolicy";

/** Webhook routes must never be rate-limited (provider retries + signature verification). */
export const WEBHOOK_RATE_LIMIT_EXCLUDED_PREFIXES = [
  "/api/webhook/meta",
  "/api/stripe/webhook",
  "/api/shopify/webhooks",
  "/api/webhooks/calendly",
  "/api/webhooks/woocommerce",
] as const;

export function isWebhookPath(path: string): boolean {
  if (path.includes("/webhook")) return true;
  return WEBHOOK_RATE_LIMIT_EXCLUDED_PREFIXES.some((prefix) => path.startsWith(prefix));
}

export type RateLimitRule = {
  id: string;
  match: (path: string, method: string) => boolean;
  limit: number;
  windowMs: number;
};

function isIntegrationStartOrComplete(path: string): boolean {
  if (!path.startsWith("/api/integrations/")) return false;
  const last = path.split("/").filter(Boolean).pop() ?? "";
  return last === "start" || last.startsWith("complete") || last === "start-redirect";
}

const INVENTORY_MATCHES_PATH = /^\/api\/contacts\/[^/]+\/inventory-matches$/;
const CONTACTS_API_PREFIX = "/api/contacts";
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Contact / CRM rate limits.
 *
 * IMPORTANT: Do not share one low bucket across all /api/contacts* traffic.
 * Authenticated Inbox uses many GETs (detail, timeline, notes, appointments).
 * That used to exhaust a combined 120/15m "contact" limit and 429 manual CRM
 * PATCH saves (Prospect Intelligence email enrichment).
 *
 * Split:
 * - public-contact: unauthenticated lead capture form
 * - contacts-read: authenticated CRM reads (generous)
 * - contacts-write: authenticated CRM mutations (manual edits / sends)
 */
const AUTH_WINDOW_MS = 15 * 60 * 1000;

function isAuthSessionPath(path: string, method: string): boolean {
  if (method === "GET" && path === "/api/auth/me") return true;
  if (method === "POST" && path === "/api/auth/logout") return true;
  return false;
}

function isAuthSensitivePath(path: string, method: string): boolean {
  if (method !== "POST" || !path.startsWith("/api/auth/")) return false;
  // Login uses a dedicated failed-attempt limiter (not this request counter).
  if (path === "/api/auth/login" || path === "/api/auth/logout") return false;
  return true;
}

export const RATE_LIMIT_RULES: RateLimitRule[] = [
  {
    id: "auth-session",
    match: (path, method) => isAuthSessionPath(path, method),
    limit: 300,
    windowMs: AUTH_WINDOW_MS,
  },
  {
    id: "auth-sensitive",
    match: (path, method) => isAuthSensitivePath(path, method),
    limit: 40,
    windowMs: AUTH_WINDOW_MS,
  },
  {
    id: "portal-password-reset",
    match: (path) =>
      path === "/api/partner-portal/forgot-password" ||
      path === "/api/partner-portal/reset-password" ||
      path === "/api/sales-portal/forgot-password" ||
      path === "/api/sales-portal/reset-password",
    limit: 20,
    windowMs: 15 * 60 * 1000,
  },
  {
    id: "public-contact",
    match: (path) => path === "/api/contact",
    limit: 30,
    windowMs: 15 * 60 * 1000,
  },
  {
    id: "inventory-matches-read",
    match: (path, method) => method === "GET" && INVENTORY_MATCHES_PATH.test(path),
    limit: 240,
    windowMs: 15 * 60 * 1000,
  },
  {
    id: "contacts-write",
    match: (path, method) =>
      WRITE_METHODS.has(method.toUpperCase()) && path.startsWith(CONTACTS_API_PREFIX),
    // Manual CRM edits + send: ample for normal use, still abuse-resistant
    limit: 180,
    windowMs: 15 * 60 * 1000,
  },
  {
    id: "contacts-read",
    match: (path, method) => method.toUpperCase() === "GET" && path.startsWith(CONTACTS_API_PREFIX),
    // Inbox polls detail/timeline/notes heavily — keep separate from writes
    limit: 1200,
    windowMs: 15 * 60 * 1000,
  },
  {
    id: "widget-settings",
    match: (path, method) => method.toUpperCase() === "GET" && /^\/api\/webchat\/[^/]+\/settings\/?$/i.test(path),
    limit: 300,
    windowMs: 15 * 60 * 1000,
  },
  {
    id: "widget-poll",
    match: (path, method) =>
      method.toUpperCase() === "GET" && path.startsWith("/api/webchat"),
    limit: WEBCHAT_POLL_GLOBAL_IP_LIMIT,
    windowMs: WEBCHAT_POLL_WINDOW_MS,
  },
  {
    id: "widget",
    match: (path) =>
      path.startsWith("/api/widget") || path.startsWith("/api/webchat") || path === "/widget.js",
    limit: 180,
    windowMs: 15 * 60 * 1000,
  },
  { id: "ai", match: (path) => path.startsWith("/api/ai"), limit: 90, windowMs: 15 * 60 * 1000 },
  {
    id: "templates-send",
    match: (path, method) => method === "POST" && path === "/api/templates/send",
    limit: 40,
    windowMs: 60 * 60 * 1000,
  },
  {
    id: "neighborhood-guide-photo-upload",
    match: (path, method) =>
      method.toUpperCase() === "POST" && /^\/api\/agent-page\/neighborhoods\/[^/]+\/photos$/.test(path),
    limit: 24,
    windowMs: 15 * 60 * 1000,
  },
  {
    id: "marketing-assets-write",
    match: (path, method) =>
      WRITE_METHODS.has(method.toUpperCase()) && path.startsWith("/api/marketing-assets"),
    limit: 30,
    windowMs: 15 * 60 * 1000,
  },
  {
    id: "campaigns",
    match: (path) =>
      path.startsWith("/api/campaign-enrollments") || path.startsWith("/api/preset-campaigns"),
    limit: 90,
    windowMs: 15 * 60 * 1000,
  },
  {
    id: "integrations-oauth",
    match: (path) => isIntegrationStartOrComplete(path),
    limit: 25,
    windowMs: 60 * 60 * 1000,
  },
];

function parseRedisUrl(raw: string): string {
  let url = raw.trim();
  const match = url.match(/(rediss?:\/\/.+)/);
  if (match) url = match[1];
  if (url.includes("upstash.io") && url.startsWith("redis://")) {
    url = url.replace("redis://", "rediss://");
  }
  return url;
}

let optionalRedis: IORedis | null | undefined;

function getOptionalRedis(): IORedis | null {
  if (optionalRedis !== undefined) return optionalRedis;

  const rawUrl = process.env.REDIS_URL;
  if (!rawUrl) {
    optionalRedis = null;
    console.log("[RATE_LIMIT] REDIS_URL unset — using in-memory fallback (local/dev only)");
    return null;
  }

  try {
    const redisUrl = parseRedisUrl(rawUrl);
    const useTls = redisUrl.startsWith("rediss://") || redisUrl.includes("upstash.io");
    optionalRedis = new IORedis(redisUrl, {
      maxRetriesPerRequest: 1,
      enableReadyCheck: false,
      lazyConnect: true,
      tls: useTls ? {} : undefined,
    });
    optionalRedis.on("error", (err) => {
      console.warn("[RATE_LIMIT] Redis error (falling back to in-memory for this check):", err.message);
    });
    void optionalRedis.connect().catch((err) => {
      console.warn("[RATE_LIMIT] Redis connect failed — in-memory fallback:", err.message);
      optionalRedis = null;
    });
    console.log("[RATE_LIMIT] Redis-backed rate limiting enabled");
  } catch (err) {
    console.warn("[RATE_LIMIT] Redis init failed — in-memory fallback:", err);
    optionalRedis = null;
  }

  return optionalRedis;
}

type MemEntry = { count: number; expiresAt: number };
const memoryCounters = new Map<string, MemEntry>();

/** Test-only: clear in-memory counters between suites. */
export function __resetRateLimitMemoryForTests(): void {
  memoryCounters.clear();
}

function memoryIncrement(key: string, windowMs: number): number {
  const now = Date.now();
  const existing = memoryCounters.get(key);
  if (!existing || existing.expiresAt <= now) {
    memoryCounters.set(key, { count: 1, expiresAt: now + windowMs });
    return 1;
  }
  existing.count += 1;
  return existing.count;
}

function memoryInspect(key: string): { count: number; ttlMs: number } {
  const now = Date.now();
  const existing = memoryCounters.get(key);
  if (!existing || existing.expiresAt <= now) {
    if (existing) memoryCounters.delete(key);
    return { count: 0, ttlMs: 0 };
  }
  return { count: existing.count, ttlMs: Math.max(0, existing.expiresAt - now) };
}

async function incrementCounter(key: string, windowMs: number): Promise<number> {
  const redis = getOptionalRedis();
  if (redis && redis.status === "ready") {
    try {
      const count = await redis.incr(key);
      if (count === 1) {
        await redis.pexpire(key, windowMs);
      }
      return count;
    } catch (err) {
      console.warn("[RATE_LIMIT] Redis incr failed — in-memory fallback:", err);
    }
  }
  return memoryIncrement(key, windowMs);
}

/**
 * Shared counter for auth-specific buckets (signup IP/email, forgot-password, etc.).
 * Uses Redis when REDIS_URL is available; falls back to in-memory on local/dev or Redis failure.
 */
export async function consumeRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): Promise<{ allowed: boolean; count: number }> {
  const count = await incrementCounter(key, windowMs);
  return { allowed: count <= limit, count };
}

export async function inspectRateLimit(key: string): Promise<{ count: number; ttlMs: number }> {
  const redis = getOptionalRedis();
  if (redis && redis.status === "ready") {
    try {
      const [raw, pttl] = await Promise.all([redis.get(key), redis.pttl(key)]);
      const count = raw ? parseInt(raw, 10) || 0 : 0;
      return { count, ttlMs: pttl > 0 ? pttl : 0 };
    } catch (err) {
      console.warn("[RATE_LIMIT] Redis inspect failed — in-memory fallback:", err);
    }
  }
  return memoryInspect(key);
}

export async function resetRateLimitKey(key: string): Promise<void> {
  memoryCounters.delete(key);
  const redis = getOptionalRedis();
  if (redis && redis.status === "ready") {
    try {
      await redis.del(key);
    } catch (err) {
      console.warn("[RATE_LIMIT] Redis del failed:", err);
    }
  }
}

/** Strip IPv4-mapped IPv6 and trailing ports so limiter keys stay stable. */
export function normalizeClientIp(raw: string | null | undefined): string {
  let ip = String(raw || "").trim().toLowerCase();
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.replace(/:\d+$/, "");
  }
  return ip || "unknown";
}

/**
 * Client IP for rate limiting. Uses Express `req.ip` after `trust proxy` (Railway = 1 hop).
 * Does **not** read X-Forwarded-For directly — that header is attacker-controlled beyond
 * the trusted hop count Express already applied.
 */
export function getClientIp(req: Request): string {
  if (typeof req.ip === "string" && req.ip.trim()) {
    return normalizeClientIp(req.ip);
  }
  const remote = req.socket?.remoteAddress;
  if (typeof remote === "string" && remote.trim()) {
    return normalizeClientIp(remote);
  }
  return "unknown";
}

export function remainingWindowRetryAfterSec(windowMs: number, now = Date.now()): number {
  const windowStart = Math.floor(now / windowMs);
  const windowEnd = (windowStart + 1) * windowMs;
  return Math.max(1, Math.ceil((windowEnd - now) / 1000));
}

export function setRetryAfterHeader(res: Response, retryAfterSec: number): void {
  res.set("Retry-After", String(Math.max(1, Math.floor(retryAfterSec))));
}

export function findRateLimitRule(path: string, method: string): RateLimitRule | undefined {
  const normalizedMethod = method.toUpperCase();
  return RATE_LIMIT_RULES.find((rule) => rule.match(path, normalizedMethod));
}

export function listProtectedRateLimitPatterns(): string[] {
  return [
    "GET /api/auth/me",
    "POST /api/auth/logout",
    "POST /api/auth/* (except login — dedicated failure limiter)",
    "POST /api/contact",
    "GET /api/contacts/*",
    "PATCH|POST|PUT|DELETE /api/contacts/*",
    "/api/widget*",
    "GET /api/webchat*",
    "/widget.js",
    "/api/ai/*",
    "POST /api/templates/send",
    "POST|PATCH|DELETE /api/marketing-assets*",
    "/api/campaign-enrollments/*",
    "/api/preset-campaigns/*",
    "/api/integrations/*/start",
    "/api/integrations/*/complete*",
    "/api/integrations/*/start-redirect",
  ];
}

export function rateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
  const path = req.path || "";
  if (isWebhookPath(path)) {
    next();
    return;
  }

  const rule = findRateLimitRule(path, req.method);
  if (!rule) {
    next();
    return;
  }

  const user = (req as Request & { user?: { id?: string } }).user;
  const userId = user?.id ?? null;
  const ip = getClientIp(req);
  const identifier = userId ? `user:${userId}` : `ip:${ip}`;
  const windowStart = Math.floor(Date.now() / rule.windowMs);
  const key = `ratelimit:${rule.id}:${identifier}:${windowStart}`;

  void incrementCounter(key, rule.windowMs)
    .then((count) => {
      if (count > rule.limit) {
        const retryAfterSec = remainingWindowRetryAfterSec(rule.windowMs);
        console.info(
          JSON.stringify({
            tag: "[RATE_LIMIT]",
            event: "blocked",
            method: req.method,
            path,
            limiter: rule.id,
            limit: rule.limit,
            count,
            retryAfterSec,
          }),
        );
        setRetryAfterHeader(res, retryAfterSec);
        res.status(429).json({
          error: "Too many requests. Please try again shortly.",
          code: "RATE_LIMITED",
          limiter: rule.id,
          retryAfterSec,
        });
        return;
      }
      next();
    })
    .catch((err) => {
      console.warn("[RATE_LIMIT] check failed, allowing request:", err);
      next();
    });
}
