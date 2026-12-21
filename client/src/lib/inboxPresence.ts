function isMarketingHost(hostname: string) {
  return hostname === "www.whachatcrm.com" || hostname === "whachatcrm.com";
}

// SPA navigation bypasses the server's /app redirect. Move the document first:
// a cross-origin WebSocket would still carry the marketing page's Origin.
export function appRedirectUrl(location: Pick<Location, "hostname" | "pathname" | "search" | "hash">): string | null {
  if (!isMarketingHost(location.hostname) || !/^\/app(?:\/|$)/.test(location.pathname)) return null;
  return "https://app.whachatcrm.com" + location.pathname + location.search + location.hash;
}

export function presenceUrl(location: Pick<Location, "hostname" | "protocol" | "host">): string | null {
  if (isMarketingHost(location.hostname)) return null;
  if (location.protocol !== "https:" && location.protocol !== "http:") return null;
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/presence`;
}

interface PresenceOptions {
  user: { id: string; name?: string | null };
  onAttempt?: () => void;
  onOpen?: (socket: WebSocket) => void;
  onMessage: (event: MessageEvent) => void;
  onClose: () => void;
}

export function startInboxPresence(options: PresenceOptions) {
  const url = presenceUrl(window.location);
  if (!url) return () => {};

  let socket: WebSocket | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let stopped = false;

  function cancelRetry() {
    clearTimeout(retry);
    retry = undefined;
  }

  function canConnect() {
    return !stopped && !socket && !document.hidden && navigator.onLine !== false;
  }

  function scheduleRetry() {
    if (!canConnect() || retry !== undefined) return;
    // Equal jitter, capped at one minute. A short-lived open is still a failure.
    const ceiling = Math.min(60_000, 4_000 * 2 ** Math.min(failures++, 4));
    retry = setTimeout(() => {
      retry = undefined;
      connect();
    }, ceiling * (0.5 + Math.random() / 2));
  }

  function connect() {
    if (!canConnect() || retry !== undefined) return;
    options.onAttempt?.();
    let ws: WebSocket;
    try {
      ws = new WebSocket(url!);
    } catch {
      scheduleRetry();
      return;
    }
    socket = ws;
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "auth", userId: options.user.id, userName: options.user.name || "Agent" }));
      options.onOpen?.(ws);
      heartbeat = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          failures = 0;
          ws.send(JSON.stringify({ type: "heartbeat" }));
        }
      }, 25_000);
    };
    ws.onmessage = options.onMessage;
    // Browser connection failures emit close after error. Retry only once.
    ws.onclose = (event) => {
      clearInterval(heartbeat);
      socket = undefined;
      options.onClose();
      // The server also uses 1008 for an idle tab whose heartbeat was throttled.
      if (event.code === 1008 && event.reason !== "Session idle") stopped = true;
      scheduleRetry();
    };
  }

  function reconcile() {
    if (document.hidden || navigator.onLine === false) cancelRetry();
    else connect();
  }

  document.addEventListener("visibilitychange", reconcile);
  window.addEventListener("online", reconcile);
  window.addEventListener("offline", reconcile);
  connect();
  return () => {
    stopped = true;
    document.removeEventListener("visibilitychange", reconcile);
    window.removeEventListener("online", reconcile);
    window.removeEventListener("offline", reconcile);
    cancelRetry();
    clearInterval(heartbeat);
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = null;
      socket.close();
    }
  };
}
