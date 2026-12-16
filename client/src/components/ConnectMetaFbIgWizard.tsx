import { useTranslation } from "react-i18next";
import { useState, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  CheckCircle2,
  AlertCircle,
  Loader2,
  Facebook,
  Instagram,
  Inbox,
  RefreshCcw,
  ChevronRight,
  MessageSquare,
  ExternalLink,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth-context";
import { instagramAccountHintStorageKey, LEGACY_IG_ACCOUNT_HINT_KEY } from "@/lib/accountQueryScope";
import { trackFacebookConnected, trackInstagramConnected } from "@/lib/ga4Events";

import type { FacebookDiscoveryIssue, MetaPageDisplay as MetaPage } from "@shared/metaPageDiscovery";

interface ConnectPageResult {
  success: boolean;
  pageId?: string;
  pageName?: string;
  instagramAccountId?: string;
  instagramUsername?: string;
  steps: {
    tokenValid: boolean;
    permissionsOk: boolean;
    webhookSubscribed: boolean;
    instagramDetected: boolean;
  };
  warnings: string[];
  error?: string;
  code?: string;
  failedAt?: "token" | "permissions" | "webhook";
}

type WizardStage = "idle" | "page_select" | "ig_account_id" | "connecting" | "success";

type ProgressStatus = "pending" | "running" | "done" | "warn" | "error";

interface ProgressState {
  token: ProgressStatus;
  permissions: ProgressStatus;
  webhook: ProgressStatus;
  instagram: ProgressStatus;
  saving: ProgressStatus;
}

// Official Page creation link. Creation happens on Facebook, never inside our OAuth flow.
const FACEBOOK_PAGE_CREATE_URL = "https://www.facebook.com/pages/create";

const BLANK_PROGRESS: ProgressState = {
  token: "pending",
  permissions: "pending",
  webhook: "pending",
  instagram: "pending",
  saving: "pending",
};

function ProgressItem({ label, status }: { label: string; status: ProgressStatus }) {
  return (
    <div className="flex items-center gap-3 py-1.5">
      {status === "pending" && (
        <div className="h-4 w-4 rounded-full border-2 border-gray-200 flex-shrink-0" />
      )}
      {status === "running" && (
        <Loader2 className="h-4 w-4 text-blue-500 animate-spin flex-shrink-0" />
      )}
      {status === "done" && (
        <CheckCircle2 className="h-4 w-4 text-emerald-500 flex-shrink-0" />
      )}
      {status === "warn" && (
        <CheckCircle2 className="h-4 w-4 text-amber-500 flex-shrink-0" />
      )}
      {status === "error" && (
        <AlertCircle className="h-4 w-4 text-red-500 flex-shrink-0" />
      )}
      <span
        className={
          status === "pending"
            ? "text-sm text-gray-400"
            : status === "running"
            ? "text-sm text-gray-700 font-medium"
            : status === "done"
            ? "text-sm text-gray-700"
            : status === "warn"
            ? "text-sm text-amber-700"
            : "text-sm text-red-700"
        }
      >
        {label}
      </span>
    </div>
  );
}

export interface ConnectMetaFbIgWizardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  channel: "facebook" | "instagram";
  initialStage?: "idle" | "page_select";
  attemptId?: string;
  existingInstagramAccountId?: string;
}

export function ConnectMetaFbIgWizard({
  open,
  onOpenChange,
  channel,
  initialStage = "idle",
  attemptId,
  existingInstagramAccountId,
}: ConnectMetaFbIgWizardProps) {
  const { t, i18n } = useTranslation();
  const discoveryMessages = {
    noPages: t("integrationSettings.facebookDiscovery.noPages"),
    missingPermissions: t("integrationSettings.facebookDiscovery.missingPermissions"),
    declinedPermissions: t("integrationSettings.facebookDiscovery.declinedPermissions"),
    incomplete: t("integrationSettings.facebookDiscovery.incomplete"),
    metaFailure: t("integrationSettings.facebookDiscovery.metaFailure"),
    workspaceConflict: t("integrationSettings.facebookDiscovery.workspaceConflict"),
    webhookFailure: t("integrationSettings.facebookDiscovery.webhookFailure"),
  };
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const isFacebook = channel === "facebook";
  const ChannelIcon = isFacebook ? Facebook : Instagram;
  const iconColor = isFacebook ? "#1877F2" : "#E4405F";

  const [stage, setStage] = useState<WizardStage>(
    initialStage === "page_select" ? "page_select" : "idle"
  );
  const [pages, setPages] = useState<MetaPage[]>([]);
  const [pagesLoading, setPagesLoading] = useState(initialStage === "page_select");
  const [discoveryIssues, setDiscoveryIssues] = useState<FacebookDiscoveryIssue[]>([]);
  const [pagesError, setPagesError] = useState<string | null>(null);
  const [failedPagePictures, setFailedPagePictures] = useState<string[]>([]);
  const [missingPageHelpOpen, setMissingPageHelpOpen] = useState(false);
  const [redirectLoading, setRedirectLoading] = useState(false);
  const [selectedPage, setSelectedPage] = useState<MetaPage | null>(null);
  const [connectResult, setConnectResult] = useState<ConnectPageResult | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [progress, setProgress] = useState<ProgressState>(BLANK_PROGRESS);
  const [manualInstagramId, setManualInstagramId] = useState("");

  // Fetch pending pages from session when opened in page_select stage
  useEffect(() => {
    if (open && stage === "page_select") {
      void fetchPendingPages();
    }
  }, [open, stage]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchPendingPages = async () => {
    setPagesLoading(true);
    setPagesError(null);
    try {
      const query = new URLSearchParams({ attempt: attemptId ?? "" });
      const resp = await fetch(`/api/integrations/meta/oauth-pages?${query}`, { credentials: "include" });
      if (!resp.ok) {
        setPagesError(t("integrationSettings.metaLoadFailed"));
        setStage("idle");
        return;
      }
      const data = (await resp.json()) as { channel: string; pages: MetaPage[]; issues: FacebookDiscoveryIssue[] };
      if (data.channel !== channel) {
        setPagesError(t("integrationSettings.metaLoadFailed"));
        setStage("idle");
        return;
      }
      setPages(data.pages);
      setDiscoveryIssues(data.issues);
    } catch (e: any) {
      setPagesError(t("integrationSettings.metaLoadFailed"));
      setStage("idle");
    } finally {
      setPagesLoading(false);
    }
  };

  const handleConnect = async (rerequest = false) => {
    setRedirectLoading(true);
    try {
      const query = new URLSearchParams({ channel, ...(rerequest ? { rerequest: "1" } : {}) });
      const resp = await fetch(
        `/api/integrations/meta/auth-url?${query}`,
        { credentials: "include" }
      );
      if (!resp.ok) {
        toast({
          title: t("integrationSettings.connectionFailed"),
          description: t("integrationSettings.tryAgain"),
          variant: "destructive",
        });
        setRedirectLoading(false);
        return;
      }
      const data = (await resp.json()) as { url: string };
      window.location.href = data.url;
    } catch (e: any) {
      toast({ title: t("integrationSettings.connectionFailed"), description: t("integrationSettings.tryAgain"), variant: "destructive" });
      setRedirectLoading(false);
    }
  };

  // Called when user picks a page. For Instagram without auto-detected IG account
  // ID, we first collect it manually before proceeding to the connecting stage.
  const igHintKey = instagramAccountHintStorageKey(user?.id);

  const handlePageSelect = (page: MetaPage) => {
    setSelectedPage(page);
    setConnectError(null);
    if (channel === "instagram" && !page.instagramAccountId) {
      // Pre-fill order: server-stored ID → scoped localStorage hint → legacy hint → empty
      const hint =
        existingInstagramAccountId ||
        (typeof localStorage !== "undefined"
          ? localStorage.getItem(igHintKey) || localStorage.getItem(LEGACY_IG_ACCOUNT_HINT_KEY) || ""
          : "");
      setManualInstagramId(hint);
      setStage("ig_account_id");
    } else {
      void handleDoConnect(page, undefined);
    }
  };

  const handleDoConnect = async (page: MetaPage, manualIgId: string | undefined) => {
    setStage("connecting");

    // Persist the entered Instagram account ID so reconnects are pre-filled
    if (manualIgId && typeof localStorage !== "undefined") {
      localStorage.setItem(igHintKey, manualIgId);
      localStorage.removeItem(LEGACY_IG_ACCOUNT_HINT_KEY);
    }

    // Animate steps optimistically, fire request in background
    setProgress({ ...BLANK_PROGRESS, token: "running" });
    await delay(500);
    setProgress((p) => ({ ...p, token: "running", permissions: "pending" }));

    let result: ConnectPageResult;
    try {
      // Fire the request (validation + subscription + save all happen server-side)
      const resp = await fetch("/api/integrations/meta/connect-page", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          pageId: page.id,
          attemptId,
          ...(manualIgId ? { manualInstagramAccountId: manualIgId } : {}),
        }),
      });
      result = (await resp.json()) as ConnectPageResult;
      if (!resp.ok || !result.success) {
        const key = result.code === "FACEBOOK_WORKSPACE_CONFLICT" ? "workspaceConflict"
          : result.failedAt === "permissions" ? "missingPermissions"
          : result.failedAt === "webhook" ? "webhookFailure"
          : "metaFailure";
        throw new Error(isFacebook
          ? discoveryMessages[key]
          : result.error || "Connection could not be completed");
      }
    } catch (e: any) {
      setProgress({
        token: "error",
        permissions: "error",
        webhook: "error",
        instagram: "error",
        saving: "error",
      });
      setConnectError(e.message || t("integrationSettings.tryAgain"));
      return;
    }

    // Animate remaining steps based on what succeeded
    setProgress((p) => ({ ...p, token: "done", permissions: "running" }));
    await delay(350);
    setProgress((p) => ({
      ...p,
      permissions: result.steps.permissionsOk ? "done" : "warn",
      webhook: "running",
    }));
    await delay(350);
    setProgress((p) => ({
      ...p,
      webhook: result.steps.webhookSubscribed ? "done" : "warn",
      instagram: "running",
    }));
    await delay(350);
    setProgress((p) => ({
      ...p,
      instagram:
        channel === "instagram"
          ? result.steps.instagramDetected
            ? "done"
            : "warn"
          : "done",
      saving: "running",
    }));
    await delay(300);
    setProgress((p) => ({ ...p, saving: "done" }));

    setConnectResult(result);
    queryClient.invalidateQueries({ queryKey: ["/api/channels"] });
    queryClient.invalidateQueries({ queryKey: ["/api/integrations"] });
    queryClient.invalidateQueries({ queryKey: ["/api/integrations/meta-webhook-config"] });

    // GA4: facebook_connected / instagram_connected — page connect succeeded
    if (user?.id) {
      if (channel === "facebook") trackFacebookConnected({ userId: user.id });
      else trackInstagramConnected({ userId: user.id });
    }

    await delay(400);
    setStage("success");
  };

  const handleClose = () => {
    onOpenChange(false);
    // Reset after dialog close animation
    setTimeout(() => {
      setStage("idle");
      setPages([]);
      setFailedPagePictures([]);
      setDiscoveryIssues([]);
      setSelectedPage(null);
      setConnectResult(null);
      setConnectError(null);
      setPagesError(null);
      setProgress(BLANK_PROGRESS);
      setManualInstagramId("");
    }, 300);
  };

  const channelNoun = isFacebook ? "Facebook Page" : "Instagram account";
  const channelTitle = isFacebook ? "Facebook Messenger" : "Instagram DMs";
  const idleDescription = isFacebook
    ? "Sign in with your personal Facebook account to authorize a Facebook Page. Personal Messenger inboxes cannot connect."
    : "Instagram business messaging is managed through Meta Business and connected Facebook Pages. Continue with Facebook to securely connect your Instagram DMs.";

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) handleClose(); }}>
      <DialogContent dir={i18n.dir()} className="sm:max-w-md max-h-[90vh] overflow-y-auto" data-testid="dialog-meta-connect">
        <DialogHeader>
          <div className="flex items-center gap-2.5 mb-1">
            <div
              className="h-8 w-8 rounded-lg flex items-center justify-center flex-shrink-0"
              style={{ backgroundColor: `${iconColor}18` }}
            >
              <ChannelIcon className="h-4 w-4" style={{ color: iconColor }} />
            </div>
            <DialogTitle className="text-base">
              {stage === "success"
                ? t("integrationSettings.providerConnected", { provider: channelTitle })
                : t("integrationSettings.connectProvider", { provider: channelTitle })}
            </DialogTitle>
          </div>
          {stage === "idle" && (
            <DialogDescription className="text-sm text-gray-500">
              {idleDescription}
            </DialogDescription>
          )}
          {stage === "page_select" && !pagesLoading && pages.length > 0 && (
            <DialogDescription className="text-sm text-gray-500">
              Select which {channelNoun} to connect to this workspace.
            </DialogDescription>
          )}
        </DialogHeader>

        {/* ── IDLE ── */}
        {stage === "idle" && (
          <div className="space-y-4">
            {pagesError && (
              <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-100 rounded-lg">
                <AlertCircle className="h-4 w-4 text-red-500 flex-shrink-0 mt-0.5" />
                <p className="text-xs text-red-700">{pagesError}</p>
              </div>
            )}

            {isFacebook && (
              <div
                className="rounded-lg border border-blue-100 bg-blue-50/60 p-3 space-y-2"
                data-testid="facebook-page-requirement"
              >
                <p className="text-sm font-semibold text-slate-900">{t("integrationSettings.facebookPageRequired")}</p>
                <p className="text-xs leading-relaxed text-slate-700">
                  {t("integrationSettings.facebookPageHelp")}
                </p>
                <a
                  href={FACEBOOK_PAGE_CREATE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
                  data-testid="link-create-facebook-page-idle"
                >
                  {t("integrationSettings.facebookCreatePage")}
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
                <p className="text-xs text-slate-600">
                  {t("integrationSettings.facebookReturn")}
                </p>
              </div>
            )}

            <div className="p-4 bg-gray-50 rounded-lg space-y-2">
              <p className="text-xs font-medium text-gray-700">{t("integrationSettings.metaPermissions")}</p>
              <ul className="space-y-1.5">
                {(isFacebook
                  ? [
                      t("integrationSettings.facebookMessages"),
                      t("integrationSettings.facebookRead"),
                      t("integrationSettings.facebookSubscribe"),
                    ]
                  : [
                      t("integrationSettings.instagramAccess"),
                      t("integrationSettings.instagramReceive"),
                      t("integrationSettings.instagramReply"),
                      t("integrationSettings.metaSync"),
                    ]
                ).map((item) => (
                  <li key={item} className="flex items-center gap-2 text-xs text-gray-600">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 flex-shrink-0" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            <Button
              className="w-full text-white font-medium"
              style={{ backgroundColor: iconColor }}
              onClick={() => void handleConnect()}
              disabled={redirectLoading}
              data-testid="button-connect-meta-oauth"
            >
              {redirectLoading ? (
                <>
                  <Loader2 className="h-4 w-4 me-2 animate-spin" />
                  {t("integrationSettings.metaRedirect")}
                </>
              ) : (
                <>
                  <Facebook className="h-4 w-4 me-2" />
                  {t("integrationSettings.metaContinue")}
                </>
              )}
            </Button>

            <p className="text-[10px] text-gray-400 text-center">
              You'll be taken to Facebook to approve access, then returned here automatically.
            </p>
          </div>
        )}

        {/* ── PAGE SELECT ── */}
        {stage === "page_select" && (
          <div className="space-y-3">
            {!pagesLoading && isFacebook && discoveryIssues.length > 0 && (
              <div role="status" className="flex gap-2 rounded-lg border border-amber-100 bg-amber-50 p-3 text-start text-xs text-amber-800">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <div className="space-y-2">
                  {discoveryIssues.map(issue => <p key={issue}>{discoveryMessages[issue]}</p>)}
                </div>
              </div>
            )}
            {pagesLoading ? (
              <div className="flex items-center justify-center py-10 gap-2 text-gray-500">
                <Loader2 className="h-5 w-5 animate-spin" />
                <span className="text-sm">Loading your {isFacebook ? "Pages" : "Instagram accounts"}…</span>
              </div>
            ) : pages.length === 0 ? (
              <div className="space-y-3">
                {!isFacebook && (
                  <div className="flex items-start gap-2 p-3 bg-amber-50 border border-amber-100 rounded-lg">
                    <AlertCircle className="h-4 w-4 text-amber-500 flex-shrink-0 mt-0.5" />
                    <div className="text-xs text-amber-800 space-y-2">
                      <p className="font-medium">
                        No authorized Facebook Pages were returned.
                      </p>
                      <p>
                        Meta only shows Pages that were shared with WhachatCRM during Facebook
                        authorization. Managing a Page in Facebook does not automatically make it
                        available here.
                      </p>
                      <p>
                        Reconnect and grant access to the missing Page, or choose{" "}
                        <span className="font-medium">&quot;All current and future Pages&quot;</span>{" "}
                        during Facebook authorization. Granting access does not connect every Page —
                        only the Page you select next will be connected to this workspace.
                      </p>
                    </div>
                  </div>
                )}
                {isFacebook && (
                  <div className="rounded-lg border border-blue-100 bg-blue-50/60 p-3 space-y-2">
                    <p className="text-sm font-semibold text-slate-900">Don't have a Facebook Page?</p>
                    <p className="text-xs leading-relaxed text-slate-700">
                      Create a free Page using your current Facebook login. Then come back and
                      authorize that Page to connect its Messenger inbox.
                    </p>
                    <a
                      href={FACEBOOK_PAGE_CREATE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
                      data-testid="link-create-facebook-page-empty"
                    >
                      Create Facebook Page
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>
                )}
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => {
                    if (isFacebook) void handleConnect(discoveryIssues.includes("declinedPermissions"));
                    else setStage("idle");
                  }}
                  disabled={redirectLoading}
                  data-testid="button-try-again"
                >
                  <RefreshCcw className="h-4 w-4 me-2" />
                  {isFacebook ? t("integrationSettings.facebookDiscovery.reauthorize") : "Authorize additional Facebook Pages"}
                </Button>
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <p className="text-xs text-gray-600">
                    Only Facebook Pages authorized for WhachatCRM appear here.
                  </p>
                  <p className="text-xs text-gray-500" data-testid="meta-authorized-page-count">
                    Showing {pages.length} authorized Page{pages.length === 1 ? "" : "s"}.
                  </p>
                </div>
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {pages.map((page) => (
                    <button
                      key={page.id}
                      className="w-full flex items-center gap-3 p-3 rounded-lg border border-gray-200 hover:border-blue-300 hover:bg-blue-50/40 transition-colors text-left group"
                      onClick={() => handlePageSelect(page)}
                      data-testid={`button-select-page-${page.id}`}
                    >
                      {page.picture && !failedPagePictures.includes(page.id) ? (
                        <img
                          src={page.picture}
                          onError={() => setFailedPagePictures(current => [...current, page.id])}
                          alt={page.name}
                          className="h-9 w-9 rounded-full object-cover flex-shrink-0"
                        />
                      ) : (
                        <div
                          className="h-9 w-9 rounded-full flex items-center justify-center flex-shrink-0"
                          style={{ backgroundColor: `${iconColor}18` }}
                        >
                          <ChannelIcon className="h-4 w-4" style={{ color: iconColor }} />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-sm text-gray-900 truncate">{page.name}</p>
                        <p className="text-xs text-gray-500 truncate">
                          {channel === "instagram" && page.instagramUsername
                            ? `@${page.instagramUsername}`
                            : page.category || "Facebook Page"}
                        </p>
                      </div>
                      <ChevronRight className="h-4 w-4 text-gray-400 flex-shrink-0 group-hover:text-blue-500 transition-colors" />
                    </button>
                  ))}
                </div>
                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    className="text-xs font-medium text-blue-600 hover:underline"
                    onClick={() => setMissingPageHelpOpen((open) => !open)}
                    data-testid="button-missing-page-help"
                  >
                    Missing a Page?
                  </button>
                  {missingPageHelpOpen && (
                    <div
                      className="rounded-lg border border-gray-200 bg-gray-50 p-3 space-y-2 text-xs text-gray-600 leading-relaxed"
                      data-testid="missing-page-help-panel"
                    >
                      <p>
                        Your Facebook account may manage additional Pages that have not been shared
                        with WhachatCRM. Authorize additional Pages and grant access to the missing
                        Page, or choose{" "}
                        <span className="font-medium">&quot;All current and future Pages&quot;</span>{" "}
                        during Facebook authorization.
                      </p>
                      <p>
                        Granting access to multiple Pages does not connect all of them to this
                        workspace. Only the Page you select here will be connected.
                      </p>
                      {isFacebook && (
                        <>
                          <p>
                            Only have a personal Facebook account? You must create a Page to
                            receive Messenger messages in WhachatCRM.
                          </p>
                          <a
                            href={FACEBOOK_PAGE_CREATE_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
                            data-testid="link-create-facebook-page-missing"
                          >
                            Create a Facebook Page
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        </>
                      )}
                    </div>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full"
                    onClick={() => {
                      if (isFacebook) void handleConnect(discoveryIssues.includes("declinedPermissions"));
                      else setStage("idle");
                    }}
                    disabled={redirectLoading}
                    data-testid="button-authorize-additional-pages"
                  >
                    <RefreshCcw className="h-3.5 w-3.5 me-2" />
                    {isFacebook ? t("integrationSettings.facebookDiscovery.reauthorize") : "Authorize additional Facebook Pages"}
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        {/* ── IG ACCOUNT ID ── */}
        {stage === "ig_account_id" && selectedPage && (
          <div className="space-y-4">
            <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
              {selectedPage.picture ? (
                <img
                  src={selectedPage.picture}
                  alt={selectedPage.name}
                  className="h-8 w-8 rounded-full object-cover"
                />
              ) : (
                <div
                  className="h-8 w-8 rounded-full flex items-center justify-center flex-shrink-0"
                  style={{ backgroundColor: "#E4405F18" }}
                >
                  <Instagram className="h-4 w-4" style={{ color: "#E4405F" }} />
                </div>
              )}
              <div className="min-w-0">
                <p className="font-medium text-sm text-gray-900 truncate">{selectedPage.name}</p>
                <p className="text-xs text-gray-500">Facebook Page selected</p>
              </div>
            </div>

            <div className="p-3 bg-blue-50 border border-blue-100 rounded-lg space-y-1.5">
              <p className="text-xs font-medium text-blue-800">{t("integrationSettings.instagramId")}</p>
              {manualInstagramId ? (
                <p className="text-xs text-blue-700">
                  Your Instagram Account ID has been pre-filled from a previous connection. Click <strong>Connect</strong> to continue, or paste a different ID below.
                </p>
              ) : (
                <p className="text-xs text-blue-700">
                  We couldn't auto-detect the linked Instagram account. Paste your Instagram Business Account ID below.
                  Find it in <strong>Meta Business Suite → Settings → Instagram Accounts</strong> or in your Business Manager.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-gray-700">{t("integrationSettings.instagramId")}</label>
              <input
                type="text"
                className="w-full border border-gray-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pink-300 focus:border-pink-400"
                placeholder="17841480019232860" dir="ltr"
                value={manualInstagramId}
                onChange={(e) => setManualInstagramId(e.target.value.trim())}
                data-testid="input-instagram-account-id"
              />
            </div>

            <div className="flex gap-2">
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => setStage("page_select")}
                data-testid="button-ig-id-back"
              >
                {t("common.back")}
              </Button>
              <Button
                className="flex-1 text-white"
                style={{ backgroundColor: "#E4405F" }}
                disabled={!manualInstagramId}
                onClick={() => void handleDoConnect(selectedPage, manualInstagramId)}
                data-testid="button-ig-id-connect"
              >
                {t("integrationSettings.connect")}
              </Button>
            </div>
          </div>
        )}

        {/* ── CONNECTING ── */}
        {stage === "connecting" && (
          <div className="space-y-4">
            {selectedPage && (
              <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
                {selectedPage.picture ? (
                  <img
                    src={selectedPage.picture}
                    alt={selectedPage.name}
                    className="h-8 w-8 rounded-full object-cover"
                  />
                ) : (
                  <div
                    className="h-8 w-8 rounded-full flex items-center justify-center flex-shrink-0"
                    style={{ backgroundColor: `${iconColor}18` }}
                  >
                    <ChannelIcon className="h-4 w-4" style={{ color: iconColor }} />
                  </div>
                )}
                <div className="min-w-0">
                  <p className="font-medium text-sm text-gray-900 truncate">{selectedPage.name}</p>
                  <p className="text-xs text-gray-500">
                    {connectError ? "Connection needs attention" : "Setting up…"}
                  </p>
                </div>
              </div>
            )}

            <div className="space-y-0.5 px-1">
              <ProgressItem label="Verifying page access" status={progress.token} />
              <ProgressItem label="Checking granted permissions" status={progress.permissions} />
              <ProgressItem label="Subscribing to incoming messages" status={progress.webhook} />
              <ProgressItem
                label={
                  channel === "instagram"
                    ? "Detecting linked Instagram account"
                    : "Finalising channel setup"
                }
                status={progress.instagram}
              />
              <ProgressItem label="Saving connection" status={progress.saving} />
            </div>

            {connectError && (
              <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-100 rounded-lg">
                <AlertCircle className="h-4 w-4 text-red-500 flex-shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-xs font-medium text-red-700">Connection needs attention</p>
                  <p className="text-xs text-red-600">{connectError}</p>
                  <button
                    className="text-xs text-blue-600 hover:underline mt-0.5"
                    onClick={() => {
                      setStage("page_select");
                      setConnectError(null);
                      setProgress(BLANK_PROGRESS);
                    }}
                  >
                    Go back and try a different page
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── SUCCESS ── */}
        {stage === "success" && connectResult && (
          <div className="space-y-4">
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg space-y-1.5">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-emerald-600 flex-shrink-0" />
                <p className="font-semibold text-emerald-800">Ready to receive messages</p>
              </div>
              <p className="text-sm text-emerald-700 pl-7">
                {channel === "instagram" && connectResult.instagramUsername
                  ? `@${connectResult.instagramUsername}`
                  : connectResult.pageName}
              </p>
              {channel === "instagram" && connectResult.instagramUsername && (
                <p className="text-xs text-emerald-600 pl-7">via {connectResult.pageName}</p>
              )}
            </div>

            {connectResult.warnings && connectResult.warnings.length > 0 && (
              <div className="space-y-1.5">
                {connectResult.warnings.map((w, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-2 p-2.5 bg-amber-50 border border-amber-100 rounded-lg"
                  >
                    <AlertCircle className="h-3.5 w-3.5 text-amber-500 flex-shrink-0 mt-0.5" />
                    <p className="text-xs text-amber-700">{w}</p>
                  </div>
                ))}
              </div>
            )}

            <div className="p-3 bg-blue-50 border border-blue-100 rounded-lg flex gap-2">
              <MessageSquare className="h-4 w-4 text-blue-500 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-xs text-blue-800 font-medium mb-1">Test your connection</p>
                <ol className="text-xs text-blue-700 space-y-0.5 list-decimal list-inside">
                  <li>
                    Send a message to your {isFacebook ? "Facebook Page" : "Instagram account"} from another account
                  </li>
                  <li>
                    Open your{" "}
                    <a
                      href="/app/inbox"
                      className="underline font-medium"
                      onClick={handleClose}
                    >
                      Unified Inbox
                    </a>{" "}
                    — it should appear within seconds
                  </li>
                  <li>Reply from the inbox to confirm two-way messaging</li>
                </ol>
              </div>
            </div>

            <p className="text-[10px] text-gray-400 text-center">
              Only new inbound messages will sync — existing conversation history is not imported.
            </p>

            <div className="flex gap-2">
              <Button
                variant="outline"
                className="flex-1"
                onClick={handleClose}
                data-testid="button-close-success"
              >
                {t("common.close")}
              </Button>
              <Button
                className="flex-1 bg-emerald-600 hover:bg-emerald-700"
                onClick={() => {
                  handleClose();
                  window.location.href = "/app/inbox";
                }}
                data-testid="button-go-to-inbox"
              >
                <Inbox className="h-4 w-4 me-1.5" />
                {t("integrationSettings.inboxOpen")}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}
