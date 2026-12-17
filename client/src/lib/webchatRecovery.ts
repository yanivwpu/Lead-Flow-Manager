import { isWidgetPublicId } from "@shared/opaquePublicToken";
import { isPublicWebchatVisitorId } from "@shared/webchatVisitorId";
import { saveWebchatPending, type WebchatOutboxEntry } from "./webchatOutbox";

const waitMs = 30000;
const ready = "whachat:recovery-ready";
const offer = "whachat:recovery-offer";
export type RecoverySession = { widgetId: string; visitorId: string; parentUrl: string };

function validSession(s: RecoverySession, widgetId: string) {
  if (!s || s.widgetId !== widgetId || !isWidgetPublicId(widgetId) ||
      typeof s.visitorId !== "string" || !isPublicWebchatVisitorId(s.visitorId) ||
      typeof s.parentUrl !== "string" || s.parentUrl.length > 4000) return false;
  try {
    const url = new URL(s.parentUrl);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}

export function validateTransfer(entry: WebchatOutboxEntry, widgetId: string): RecoverySession {
  if (typeof entry?.body?.parentUrl !== "string") throw Error("Invalid recovery");
  const session = {
    widgetId: entry.widgetId, visitorId: entry.visitorId, parentUrl: entry.body.parentUrl,
  };
  if (!validSession(session, widgetId) || entry.visitorId !== entry.body.visitorId ||
      typeof entry.id !== "string" || !entry.id.startsWith("opt_") ||
      !isPublicWebchatVisitorId(entry.id.slice(4)) || entry.body.clientMessageId !== entry.id ||
      typeof entry.text !== "string" || entry.text !== entry.body.message ||
      entry.attempts !== 0 || entry.nextAttemptAt !== 0 ||
      (entry.file !== undefined && !(entry.file instanceof File))) throw Error("Invalid recovery");
  return session;
}

// The button opens the same origin synchronously. No content, visitor key,
// or merchant URL travels through the address bar or a parent window.
export function openRecovery(entry: WebchatOutboxEntry, locale: string): Promise<void> {
  return new Promise((resolve, reject) => {
    validateTransfer(entry, entry.widgetId);
    const origin = location.origin;
    const popup = window.open("/chat/" + entry.widgetId + "?locale=" + encodeURIComponent(locale) + "#recover", "_blank");
    if (!popup) return reject();
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => finish(false), waitMs);
    function finish(accepted: boolean) {
      window.clearTimeout(timer);
      window.removeEventListener("message", onReady);
      channel.port1.close();
      if (accepted) resolve();
      else reject();
    }
    function onReady(event: MessageEvent) {
      if (event.source !== popup || event.origin !== origin ||
          event.data?.kind !== ready || event.data.widgetId !== entry.widgetId) return;
      window.removeEventListener("message", onReady);
      channel.port1.onmessage = e => finish(e.data === entry.id);
      try {
        popup?.postMessage({ kind: offer, entry }, origin, [channel.port2]);
      } catch { finish(false); }
    }
    window.addEventListener("message", onReady);
  });
}

// A reload resumes this tab's visitor only. Never replace another first-party
// visitor's localStorage identity or read a visitor ID supplied by the URL.
export function receiveRecovery(widgetId: string, complete: (s: RecoverySession | null) => void) {
  const origin = location.origin;
  const opener = window.opener;
  const key = "webchat-recovery:" + widgetId;
  if (window.top !== window.self || !isWidgetPublicId(widgetId)) {
    complete(null);
    return;
  }
  if (!opener) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) || "null");
      complete(validSession(saved, widgetId) ? saved : null);
    } catch { complete(null); }
    return;
  }
  let disposed = false;
  const timer = window.setTimeout(() => { cleanup(); complete(null); }, waitMs);
  function cleanup() {
    disposed = true;
    window.clearTimeout(timer);
    window.removeEventListener("message", onOffer);
  }
  async function onOffer(event: MessageEvent) {
    if (event.origin !== origin || event.source !== opener ||
        event.data?.kind !== offer || event.ports.length !== 1) return;
    window.removeEventListener("message", onOffer);
    const port = event.ports[0];
    try {
      const entry = event.data.entry as WebchatOutboxEntry;
      const session = validateTransfer(entry, widgetId);
      window.opener = null;
      sessionStorage.setItem(key, JSON.stringify(session));
      await saveWebchatPending(entry);
      if (disposed) return;
      port.postMessage(entry.id);
      complete(session);
    } catch {
      port.postMessage(false);
      if (!disposed) complete(null);
    } finally { port.close(); cleanup(); }
  }
  window.addEventListener("message", onOffer);
  opener.postMessage({ kind: ready, widgetId }, origin);
  return cleanup;
}
