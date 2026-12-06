const KEY = "crm.mobileDiagnostics.session";
const DURATION_MS = 15 * 60_000;
const MAX_EVENTS = 160;
const MAX_RESOURCES = 120;
const MAX_MS = 15 * 60_000;

type ConversationStage = "conversation-tap" | "conversation-handler" | "conversation-route" |
  "conversation-selection" | "conversation-loading" | "conversation-actionable" | "conversation-tap-missed";
type EventName = ConversationStage | "shell-ready" | "route-commit" | "first-actionable" |
  "tap-to-route" | "tap-to-actionable" | "foreground" | "background" |
  "tap-to-location" | "navigation-handler" | "auth-start" | "auth-ready" | "locale-loaded" | "chunk-failed" |
  "socket-open" | "socket-closed" | "socket-reconnect" | "catchup-settled" |
  "shell-socket-open" | "shell-socket-closed" | "shell-socket-reconnect" |
  "socket-recovery" | "socket-auth-ready" | "shell-socket-recovery" | "shell-socket-auth-ready";

const routeNames = ["inbox", "contacts", "followups", "settings", "workflows", "integrations",
  "ai-brain", "templates", "ecommerce-growth-engine", "sales-catalog", "campaigns", "prospect-ai", "chatbot", "widget", "search", "help"];

function routeCategory(pathname = location.pathname) {
  if (/^\/app\/templates\/realtor-growth-engine(?:\/|$)/.test(pathname)) return "realtor-growth-engine";
  const segment = pathname.split("/")[2];
  return pathname.startsWith("/app/") && routeNames.includes(segment) ? segment : "other";
}

type DataSource = "cached" | "fresh";
const events: Array<{ event: EventName; route: string; atMs: number; durationMs?: number; source?: DataSource }> = [];
let navigationTap: { route: string; start: number; wallTime: number; committed: boolean; locationCommitted: boolean; actionable: boolean } | undefined;

let conversationPointer: { id: number; x: number; y: number; start: number } | undefined;
let conversationTap: { start: number; stages: Set<ConversationStage>; timer?: number } | undefined;

export function startConversationPointer(event: Pick<PointerEvent, "pointerId" | "pointerType" | "isPrimary" | "clientX" | "clientY">) {
  if (!isMobileDiagnosticsActive() || event.pointerType !== "touch" || !event.isPrimary) return;
  conversationPointer = { id: event.pointerId, x: event.clientX, y: event.clientY, start: performance.now() };
}

export function cancelConversationPointer() {
  conversationPointer = undefined;
}

export function finishConversationPointer(event: Pick<PointerEvent, "pointerId" | "clientX" | "clientY">) {
  const pointer = conversationPointer;
  cancelConversationPointer();
  if (!pointer || pointer.id !== event.pointerId || Math.hypot(pointer.x - event.clientX, pointer.y - event.clientY) > 12 ||
      performance.now() - pointer.start > 600) return;
  resetConversationTap();
  conversationTap = { start: pointer.start, stages: new Set() };
  recordConversationStage("conversation-tap");
  conversationTap.timer = window.setTimeout(() => {
    recordConversationStage("conversation-tap-missed");
    resetConversationTap();
  }, 750);
}

function resetConversationTap() {
  if (conversationTap?.timer !== undefined) window.clearTimeout(conversationTap.timer);
  conversationTap = undefined;
}

export function recordConversationHandler() {
  if (!isMobileDiagnosticsActive()) return;
  if (conversationTap?.timer === undefined) {
    conversationTap = { start: performance.now(), stages: new Set() };
    recordConversationStage("conversation-tap");
  } else {
    window.clearTimeout(conversationTap.timer);
    conversationTap.timer = undefined;
  }
  recordConversationStage("conversation-handler");
}

export function recordConversationStage(stage: ConversationStage) {
  const tap = conversationTap;
  if (!tap || tap.stages.has(stage) || performance.now() - tap.start > 30_000) return;
  if (stage !== "conversation-tap" && stage !== "conversation-handler" && stage !== "conversation-tap-missed" &&
      !tap.stages.has("conversation-handler")) return;
  tap.stages.add(stage);
  recordMobileTiming(stage, tap.start);
  if (stage === "conversation-actionable") resetConversationTap();
}

function recordNavigationTap(event: MouseEvent) {
  if (!isMobileDiagnosticsActive() || !event.isTrusted || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>("a[href]");
  if (!link || link.download || (link.target && link.target !== "_self")) return;
  const target = new URL(link.href);
  const route = routeCategory(target.pathname);
  if (target.origin !== location.origin || target.href === location.href || route === "other") return;
  const now = performance.now();
  const start = event.timeStamp > 0 && event.timeStamp <= now ? event.timeStamp : now;
  navigationTap = { route, start, wallTime: Date.now() - (now - start), committed: false, locationCommitted: false, actionable: false };
}

export function recordMobileNavigationHandler() {
  if (navigationTap) recordMobileTiming("navigation-handler", navigationTap.start);
}

export function recordMobileRouteLocation() {
  const tap = navigationTap;
  if (tap && !tap.locationCommitted && tap.route === routeCategory() && performance.now() - tap.start <= 30_000) {
    tap.locationCommitted = true;
    recordMobileTiming("tap-to-location", tap.start);
  }
}

export function recordMobileRouteCommit() {
  recordMobileTiming("route-commit");
  const tap = navigationTap;
  if (tap && !tap.committed && tap.route === routeCategory() && performance.now() - tap.start <= 30_000) {
    tap.committed = true;
    recordMobileTiming("tap-to-route", tap.start);
  }
}

export function recordMobileActionable(dataUpdatedAt?: number) {
  recordMobileTiming("first-actionable");
  const tap = navigationTap;
  if (tap && !tap.actionable && tap.route === routeCategory() && performance.now() - tap.start <= 30_000) {
    tap.actionable = true;
    const source = dataUpdatedAt ? (dataUpdatedAt < tap.wallTime ? "cached" : "fresh") : undefined;
    recordMobileTiming("tap-to-actionable", tap.start, source);
  }
}
let expires = 0;
let diagnosticsAccountId: string | undefined;
let listeners: AbortController | undefined;
let expiryTimer: number | undefined;

function round(value: number) {
  return Math.min(MAX_MS, Math.max(0, Math.round(value / 5) * 5));
}

export function isMobileDiagnosticsActive() {
  return expires > 0 && Date.now() < expires;
}

let longTaskObserver: PerformanceObserver | undefined;
const longTasks: Array<{ atMs: number; durationMs: number }> = [];

function observeLongTasks() {
  if (typeof PerformanceObserver === "undefined" ||
      !PerformanceObserver.supportedEntryTypes?.includes("longtask")) return;
  longTaskObserver = new PerformanceObserver(list => {
    if (!isMobileDiagnosticsActive()) { longTaskObserver?.disconnect(); return; }
    for (const entry of list.getEntries()) {
      if (longTasks.length >= 80) longTasks.splice(40, 1);
      longTasks.push({ atMs: round(entry.startTime), durationMs: round(entry.duration) });
    }
  });
  longTaskObserver.observe({ type: "longtask", buffered: true });
}

export function syncMobileDiagnostics(accountId: string | undefined) {
  if (accountId === diagnosticsAccountId) return;
  if (diagnosticsAccountId) stopMobileDiagnostics();
  diagnosticsAccountId = accountId;
  if (!accountId) return;
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    const now = Date.now();
    if (saved?.accountId !== accountId || typeof saved.expires !== "number" ||
        saved.expires <= now || saved.expires > now + DURATION_MS) return;
    expires = saved.expires;
    listeners = new AbortController();
    const { signal } = listeners;
    observeLongTasks();
    window.addEventListener("vite:preloadError", () => recordMobileTiming("chunk-failed"), { signal });
    document.addEventListener("click", recordNavigationTap, { capture: true, passive: true, signal });
    document.addEventListener("visibilitychange", () => {
      navigationTap = undefined;
      cancelConversationPointer();
      resetConversationTap();
      recordMobileTiming(document.hidden ? "background" : "foreground");
    }, { signal });
    expiryTimer = window.setTimeout(stopMobileDiagnostics, expires - now);
  } catch { /* Storage is optional. */ }
}

export function startMobileDiagnostics() {
  if (!diagnosticsAccountId) return false;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ accountId: diagnosticsAccountId, expires: Date.now() + DURATION_MS }));
    location.assign("/app/inbox");
    return true;
  } catch {
    return false;
  }
}

export function stopMobileDiagnostics() {
  expires = 0;
  listeners?.abort();
  listeners = undefined;
  window.clearTimeout(expiryTimer);
  expiryTimer = undefined;
  events.length = 0;
  cancelConversationPointer();
  resetConversationTap();
  navigationTap = undefined;
  longTasks.length = 0;
  longTaskObserver?.disconnect();
  longTaskObserver = undefined;
  try { sessionStorage.removeItem(KEY); } catch { /* Storage is optional. */ }
}

export function recordMobileTiming(event: EventName, startedAt?: number, source?: DataSource, observedAt?: number) {
  if (!isMobileDiagnosticsActive() || events.length >= MAX_EVENTS) return;
  const now = observedAt ?? performance.now();
  events.push({
    event,
    route: routeCategory(),
    atMs: round(now),
    ...(source ? { source } : {}),
    ...(startedAt !== undefined ? { durationMs: round(now - startedAt) } : {}),
  });
}

const apiCategories: Readonly<Record<string, string>> = {
  "/api/auth/me": "auth", "/api/inbox": "inbox", "/api/inbox/rows": "inbox-rows", "/api/inbox/followups": "followups",
  "/api/inbox/workspaces": "workspaces", "/api/inbox/channel-status": "channels",
  "/api/contacts/activity": "contacts", "/api/subscription": "subscription",
};
const serverMetrics = new Set(["crm_auth", "crm_pool", "crm_sql", "crm_enrich", "crm_json"]);

function resourceTiming(item: PerformanceResourceTiming) {
  const url = new URL(item.name);
  if (url.origin !== location.origin) return;
  const path = url.pathname;
  const kind = path === "/api/inbox/rows" && url.searchParams.has("contactId") ? "inbox-row-update" :
    Object.prototype.hasOwnProperty.call(apiCategories, path) ? apiCategories[path] :
    /^\/api\/conversations\/[^/]+\/messages$/.test(path) ? "messages" :
    /^\/assets\/[\w-]+\.(js|css)$/.test(path) ? "asset" : undefined;
  if (!kind) return;
  return {
    kind,
    atMs: round(item.startTime),
    durationMs: round(item.duration),
    transferKiB: Math.min(16_384, Math.round(item.transferSize / 1024)),
    encodedKiB: Math.min(16_384, Math.round(item.encodedBodySize / 1024)),
    decodedKiB: Math.min(16_384, Math.round(item.decodedBodySize / 1024)),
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
    navigation: nav ? {
      type: nav.type, ttfbMs: round(nav.responseStart), documentMs: round(nav.duration),
      dnsMs: round(nav.domainLookupEnd - nav.domainLookupStart),
      connectMs: round(nav.connectEnd - nav.connectStart),
      tlsMs: nav.secureConnectionStart > 0 ? round(nav.connectEnd - nav.secureConnectionStart) : 0,
      requestToResponseMs: round(nav.responseStart - nav.requestStart),
    } : null,
    events: [...events].sort((a, b) => a.atMs - b.atMs),
    ...(longTaskObserver ? { longTasks: [...longTasks] } : {}),
    resources,
  };
}
