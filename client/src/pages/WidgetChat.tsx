import { receiveRecovery, type RecoverySession } from "@/lib/webchatRecovery";
import { normalizeWidgetStaticLocale, recoveryCopy } from "@shared/webchatWidgetLocale";
import { useEffect, useState } from "react";
import { useRoute } from "wouter";
import { Loader2 } from "lucide-react";
import { WebchatWidget } from "@/pages/WidgetFrame";
import { WidgetFrameErrorBoundary } from "@/components/webchat/WidgetFrameErrorBoundary";
import { NoIndexHelmet } from "@/components/NoIndexHelmet";

/**
 * Full-page hosted chat at `/chat/:widgetId`.
 * Uses the same WebchatWidget as the iframe embed; passes the page URL so the API can
 * resolve `pageRules` (when the hosted URL contains the rule fragment) and default greeting/prefill.
 * Does not load `/widget.js` — the floating script is for third-party sites only.
 */
export function WidgetChat() {
  const noindex = <NoIndexHelmet />;
  const [match, params] = useRoute("/chat/:widgetId");
  const widgetId = params?.widgetId;
  const recovering = window.location.hash === "#recover";
  const [transfer, setTransfer] = useState<RecoverySession | null>();
  useEffect(() => {
    if (recovering && widgetId) return receiveRecovery(widgetId, setTransfer);
  }, [recovering, widgetId]);
  const [pageHref, setPageHref] = useState<string | null>(null);

  useEffect(() => {
    setPageHref(window.location.href);
  }, []);

  if (!match || !widgetId) {
    return (
      <>
        {noindex}
      <div className="flex h-screen items-center justify-center bg-gray-50">
        <div className="text-center">
          <p className="text-sm text-gray-500">Chat widget not found</p>
        </div>
      </div>
      </>
    );
  }

  if (recovering) {
    const locale = normalizeWidgetStaticLocale(new URLSearchParams(window.location.search).get("locale"));
    if (!transfer || transfer.widgetId !== widgetId) {
      return <main className="p-6" dir={locale === "he" ? "rtl" : "ltr"} role="status">
        {noindex}
        {transfer === undefined ? recoveryCopy[locale].waiting : recoveryCopy[locale].retry}
      </main>;
    }
    return <WebchatWidget key={widgetId} widgetId={widgetId} recoveryVisitor={transfer.visitorId} resolvePageHref={transfer.parentUrl} />;
  }

  if (pageHref === null) {
    return (
      <>
        {noindex}
      <div className="flex h-screen items-center justify-center bg-gray-50">
        <Loader2 className="h-8 w-8 animate-spin text-emerald-600" aria-label="Loading chat" />
      </div>
      </>
    );
  }

  return (
    <>
      {noindex}
      <WidgetFrameErrorBoundary>
        <WebchatWidget widgetId={widgetId} resolvePageHref={pageHref} />
      </WidgetFrameErrorBoundary>
    </>
  );
}
