const KEY = "crm.mobileDiagnostics.expires";
const DURATION_MS = 15 * 60_000;
const MAX_EVENTS = 160;
const MAX_RESOURCES = 120;
const MAX_MS = 15 * 60_000;

type EventName = "shell-ready" | "route-commit" | "first-actionable" |
  "auth-start" | "auth-ready" | "locale-loaded" | "chunk-failed" |
  "socket-open" | "socket-closed" | "socket-reconnect" | "catchup-settled" |
  "shell-socket-open" | "shell-socket-closed" | "shell-socket-reconnect" |
  "socket-recovery" | "socket-auth-ready" | "shell-socket-recovery" | "shell-socket-auth-ready";

const routeNames = ["inbox", "contacts", "followups", "settings", "workflows", "integrations",
  "ai-brain", "templates", "ecommerce-growth-engine", "sales-catalog", "campaigns"];

function routeCategory() {
  const segment = location.pathname.split("/")[2];
  return location.pathname.startsWith("/app/") && routeNames.includes(segment) ? segment : "other";
}

const events: Array<{ event: EventName; route: string; atMs: number; durationMs?: number }> = [];
let expires = 0;

function round(value: number) {
  return Math.min(MAX_MS, Math.max(0, Math.round(value / 5) * 5));
}

export function isMobileDiagnosticsActive() {
  return Date.now() < expires;
}

export function initMobileDiagnostics() {
  try {
    const saved = Number(sessionStorage.getItem(KEY));
    if (saved > Date.now() && saved <= Date.now() + DURATION_MS) expires = saved;
  } catch { /* Storage is optional. */ }
  if (isMobileDiagnosticsActive()) {
    window.addEventListener("vite:preloadError", () => recordMobileTiming("chunk-failed"));
  }
}

export function startMobileDiagnostics() {
  try {
    sessionStorage.setItem(KEY, String(Date.now() + DURATION_MS));
    location.assign("/app/inbox");
    return true;
  } catch {
    return false;
  }
}

export function stopMobileDiagnostics() {
  expires = 0;
  events.length = 0;
  try { sessionStorage.removeItem(KEY); } catch { /* Storage is optional. */ }
}

export function recordMobileTiming(event: EventName, startedAt?: number) {
  if (!isMobileDiagnosticsActive() || events.length >= MAX_EVENTS) return;
  const now = performance.now();
  events.push({
    event,
    route: routeCategory(),
    atMs: round(now),
    ...(startedAt !== undefined ? { durationMs: round(now - startedAt) } : {}),
  });
}

const apiCategories: Readonly<Record<string, string>> = {
  "/api/auth/me": "auth", "/api/inbox": "inbox",
  "/api/inbox/workspaces": "workspaces", "/api/inbox/channel-status": "channels",
  "/api/contacts/activity": "contacts", "/api/subscription": "subscription",
};
const serverMetrics = new Set(["crm_auth", "crm_pool", "crm_sql", "crm_enrich", "crm_json"]);

function resourceTiming(item: PerformanceResourceTiming) {
  const url = new URL(item.name);
  if (url.origin !== location.origin) return;
  const path = url.pathname;
  const kind = Object.prototype.hasOwnProperty.call(apiCategories, path) ? apiCategories[path] :
    /^\/api\/conversations\/[^/]+\/messages$/.test(path) ? "messages" :
    /^\/assets\/[\w-]+\.(js|css)$/.test(path) ? "asset" : undefined;
  if (!kind) return;
  return {
    kind,
    atMs: round(item.startTime),
    durationMs: round(item.duration),
    transferKiB: Math.min(16_384, Math.round(item.transferSize / 1024)),
    ...("responseStatus" in item && typeof item.responseStatus === "number" &&
      item.responseStatus >= 100 && item.responseStatus <= 599 ? { status: item.responseStatus } : {}),
    server: Object.fromEntries((item.serverTiming ?? [])
      .filter(entry => serverMetrics.has(entry.name) && Number.isFinite(entry.duration))
      .map(entry => [entry.name, round(entry.duration)])),
  };
}

export function mobileDiagnosticsReport() {
  if (!isMobileDiagnosticsActive()) return null;
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const appResources = (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
    .map(resourceTiming).filter(Boolean);
  // Keep early startup entries and the recent tail, even on a busy long-running Inbox.
  const resources = appResources.length <= MAX_RESOURCES ? appResources :
    [...appResources.slice(0, 40), ...appResources.slice(-80)];
  return {
    schema: 1,
    release: import.meta.env?.VITE_CRM_BUILD_SHA || undefined,
    capturedMinute: new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString(),
    viewport: innerWidth < 768 ? "mobile-width" : "desktop-width",
    navigation: nav ? { type: nav.type, ttfbMs: round(nav.responseStart), documentMs: round(nav.duration) } : null,
    events: [...events],
    resources,
  };
}
