import crypto from "crypto";
import {
  EMAIL_BOOTSTRAP_IN_PROGRESS_TOTAL,
  EMAIL_DEFAULT_INITIAL_SYNC_MODE,
  GMAIL_OAUTH_SCOPES,
  isEmailBootstrapInProgress,
  type EmailMailboxPublic,
  type EmailInitialSyncMode,
  type EmailSyncMode,
  type GmailWatchStatus,
} from "@shared/emailChannel";
import {
  encryptEmailCredential,
  assertEmailEncryptionConfigured,
  decryptEmailCredentialField,
  EmailCredentialDecryptError,
  isEmailCredentialDecryptFailure,
  logEmailChannelHealthDiag,
  syncErrorFromUnknown,
} from "./credentials";
import { getEmailProvider } from "./gmailProvider";
import {
  countEmailMailboxes,
  insertEmailMailbox,
  saveOauthState,
  consumeOauthState,
  getPrimaryEmailMailbox,
  updateEmailMailbox,
  deleteEmailMailbox,
  getEmailMailboxById,
  setMailboxSyncStatus,
} from "./mailboxStore";
import { storage } from "../storage";
import {
  GmailOAuthDiagnosticError,
  categoryFromUnknownError,
  gmailOAuthErrorUiMessage,
  gmailOAuthErrorUiMessageFromDiagnostic,
  logGmailOAuthDiag,
} from "./gmailOAuthDiagnostic";

function getAppOrigin(): string {
  return String(process.env.APP_URL || "https://app.whachatcrm.com").replace(/\/+$/, "");
}

export function getGmailOAuthRedirectUri(): string {
  return (
    String(process.env.GMAIL_OAUTH_REDIRECT_URI || "").trim() ||
    `${getAppOrigin()}/api/integrations/email/gmail/callback`
  );
}

function pkce(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export async function startGmailOAuth(params: {
  workspaceUserId: string;
  connectedByUserId: string;
}): Promise<{ url: string }> {
  assertEmailEncryptionConfigured();
  const existing = await getPrimaryEmailMailbox(params.workspaceUserId);
  const state = crypto.randomBytes(24).toString("hex");
  const { verifier, challenge } = pkce();
  const redirectUri = getGmailOAuthRedirectUri();
  await saveOauthState({
    state,
    workspaceUserId: params.workspaceUserId,
    connectedByUserId: params.connectedByUserId,
    // Bind a reconnect to the original mailbox using the server-only PKCE record.
    codeVerifier: existing ? verifier + ":" + existing.id : verifier,
    redirectUri,
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
  });

  const provider = getEmailProvider("gmail");
  const url = provider.getAuthorizationUrl({
    state,
    redirectUri,
    codeChallenge: challenge,
  });
  return { url };
}

export async function completeGmailOAuth(params: {
  code: string;
  caller: string;
  state: string;
}): Promise<{ mailboxId: string; emailAddress: string }> {
  assertEmailEncryptionConfigured();
  const oauthState = await consumeOauthState(params.state);
  if (!oauthState || oauthState.connectedByUserId !== params.caller || oauthState.workspaceUserId !== params.caller) {
    throw new GmailOAuthDiagnosticError(
      "invalid_or_expired_oauth_state",
      "Invalid or expired OAuth state",
    );
  }

  const [verifier, target] = (oauthState.codeVerifier || "").split(":");
  const provider = getEmailProvider("gmail");
  const exchanged = await provider.exchangeAuthorizationCode({
    code: params.code,
    redirectUri: oauthState.redirectUri || getGmailOAuthRedirectUri(),
    codeVerifier: verifier || undefined,
  });

  if (!exchanged.refreshToken) {
    logGmailOAuthDiag("callback_failed", {
      category: "missing_refresh_token",
      hasAccessToken: !!exchanged.accessToken,
      hasRefreshToken: false,
      grantedScopes: exchanged.scopes ?? null,
    });
    throw new GmailOAuthDiagnosticError(
      "missing_refresh_token",
      "Google did not return a refresh token. Remove WhachatCRM access in Google Account permissions and reconnect with consent.",
    );
  }

  logGmailOAuthDiag("mailbox_persist_started", {
    workspaceUserId: oauthState.workspaceUserId,
    hasAccessToken: true,
    hasRefreshToken: true,
    grantedScopes: exchanged.scopes ?? null,
  });

  try {
    const syncFromDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const baselineHistoryId =
      "historyId" in exchanged && exchanged.historyId
        ? String(exchanged.historyId)
        : null;
    const mailbox = await insertEmailMailbox({
      workspaceUserId: oauthState.workspaceUserId,
      connectedByUserId: oauthState.connectedByUserId,
      provider: "gmail",
      emailAddress: exchanged.emailAddress,
      displayName: exchanged.displayName,
      providerAccountId: exchanged.providerAccountId,
      accessTokenEncrypted: encryptEmailCredential(exchanged.accessToken),
      refreshTokenEncrypted: encryptEmailCredential(exchanged.refreshToken),
      tokenExpiresAt: exchanged.expiresAt ?? null,
      scopes: exchanged.scopes || GMAIL_OAUTH_SCOPES.join(" "),
      syncStatus: "connected",
      syncCursor: baselineHistoryId,
      syncProgressCurrent: 0,
      syncProgressTotal: EMAIL_BOOTSTRAP_IN_PROGRESS_TOTAL,
      isPrimary: true,
      visibility: "workspace",
      syncFromDate,
      initialSyncMode: EMAIL_DEFAULT_INITIAL_SYNC_MODE,
    }, target);

    await storage.upsertChannelSetting(oauthState.workspaceUserId, "email", {
      isConnected: true,
      isEnabled: true,
      config: {
        mailboxId: mailbox.id,
        emailAddress: mailbox.emailAddress,
        provider: "gmail",
      },
    });

    logGmailOAuthDiag("mailbox_persist_ok", {
      mailboxId: mailbox.id,
      syncStatus: "connected",
      baselineHistoryIdPresent: Boolean(baselineHistoryId),
    });

    if (target) {
      // Preserve the stored history cursor during watch renewal.
      void import("./gmailWatch").then(({ensureGmailWatch}) => ensureGmailWatch(mailbox.id))
        .catch(() => console.warn("[EmailOAuth] watch renewal deferred"));
      return { mailboxId: mailbox.id, emailAddress: mailbox.emailAddress };
    }

    // Live-first: ensure cursor (profile refresh if missing) + watch, then small bootstrap.
    void import("./syncService")
      .then(async ({ establishGmailLiveSyncBaseline, runRecentEmailBootstrap }) => {
        await establishGmailLiveSyncBaseline(mailbox.id);
        await runRecentEmailBootstrap(mailbox.id);
      })
      .catch((err) =>
        console.error(
          "[EmailOAuth] live baseline / bootstrap failed:",
          err instanceof Error ? err.message : String(err),
        ),
      );

    return { mailboxId: mailbox.id, emailAddress: mailbox.emailAddress };
  } catch (err) {
    if (err instanceof GmailOAuthDiagnosticError) throw err;
    if (err instanceof Error && err.message === "Mailbox already connected") {
      throw new GmailOAuthDiagnosticError("mailbox_already_connected", "Authorize the original mailbox in its own workspace.");
    }
    logGmailOAuthDiag("mailbox_persist_failed", {
      message: err instanceof Error ? err.message.slice(0, 200) : "persist_failed",
    });
    throw new GmailOAuthDiagnosticError(
      "mailbox_persist_failed",
      err instanceof Error ? err.message : "Failed to save mailbox",
    );
  }
}

export function toGmailOAuthRedirectError(err: unknown): {
  category: ReturnType<typeof categoryFromUnknownError>;
  uiMessage: string;
} {
  const category = categoryFromUnknownError(err);
  const fallback = err instanceof Error ? err.message : "oauth_failed";
  const uiMessage =
    err instanceof GmailOAuthDiagnosticError
      ? gmailOAuthErrorUiMessageFromDiagnostic(err)
      : gmailOAuthErrorUiMessage(category, fallback);
  return {
    category,
    uiMessage,
  };
}

export async function getValidMailboxAccessToken(mailboxId: string): Promise<{
  accessToken: string;
  mailbox: NonNullable<Awaited<ReturnType<typeof getEmailMailboxById>>>;
}> {
  const { runMailboxTokenSingleFlight } = await import("./credentials");
  return runMailboxTokenSingleFlight(mailboxId, () => getValidMailboxAccessTokenUnlocked(mailboxId));
}

async function getValidMailboxAccessTokenUnlocked(mailboxId: string): Promise<{
  accessToken: string;
  mailbox: NonNullable<Awaited<ReturnType<typeof getEmailMailboxById>>>;
}> {
  const mailbox = await getEmailMailboxById(mailboxId);
  if (!mailbox) throw new Error("Mailbox not found");

  const diagBase = {
    mailboxId: mailbox.id,
    workspaceId: mailbox.workspaceUserId,
    syncStatus: mailbox.syncStatus,
    lastSyncAt: mailbox.lastSyncAt,
    hasRefreshToken: Boolean(mailbox.refreshTokenEncrypted),
  };

  const expiresAt = mailbox.tokenExpiresAt?.getTime() ?? 0;
  const needsRefresh = !expiresAt || expiresAt < Date.now() + 60_000;

  let accessToken: string;
  try {
    accessToken = decryptEmailCredentialField(mailbox.accessTokenEncrypted, "access_token", {
      ...diagBase,
      stage: "token_read_access",
    });
  } catch (err) {
    if (isEmailCredentialDecryptFailure(err)) {
      await setMailboxSyncStatus(mailbox.id, "needs_reconnect", {
        syncError: syncErrorFromUnknown(err),
      });
    }
    throw err;
  }

  if (needsRefresh) {
    if (!mailbox.refreshTokenEncrypted) {
      logEmailChannelHealthDiag({
        ...diagBase,
        stage: "token_refresh_missing_refresh",
        hasRefreshToken: false,
      });
      await setMailboxSyncStatus(mailbox.id, "needs_reconnect", {
        syncError: "Missing refresh token",
      });
      throw new Error("Mailbox needs reconnect");
    }
    let refreshToken: string;
    try {
      refreshToken = decryptEmailCredentialField(mailbox.refreshTokenEncrypted, "refresh_token", {
        ...diagBase,
        stage: "token_read_refresh",
      });
    } catch (err) {
      if (isEmailCredentialDecryptFailure(err)) {
        await setMailboxSyncStatus(mailbox.id, "needs_reconnect", {
          syncError: syncErrorFromUnknown(err),
        });
      }
      throw err;
    }
    const provider = getEmailProvider(mailbox.provider);
    try {
      const refreshed = await provider.refreshAccessToken(refreshToken);
      accessToken = refreshed.accessToken;
      const newCipher = encryptEmailCredential(refreshed.accessToken);
      await updateEmailMailbox(mailbox.id, {
        accessTokenEncrypted: newCipher,
        tokenExpiresAt: refreshed.expiresAt ?? null,
        ...(refreshed.scopes ? { scopes: refreshed.scopes } : {}),
        syncStatus: "connected",
        syncError: null,
      });
    } catch (err) {
      if (err instanceof EmailCredentialDecryptError) throw err;
      logEmailChannelHealthDiag({
        ...diagBase,
        stage: "token_refresh_provider",
        encryptedField: "refresh_token",
        error: err,
      });
      await setMailboxSyncStatus(mailbox.id, "needs_reconnect", {
        syncError: "Token refresh failed",
      });
      throw new Error("Mailbox needs reconnect");
    }
  } else if (mailbox.syncStatus === "needs_reconnect" || mailbox.syncStatus === "error") {
    // Successful decrypt without refresh — clear sticky failure from a prior flaky probe.
    await setMailboxSyncStatus(mailbox.id, "connected", { syncError: null });
  }

  const fresh = (await getEmailMailboxById(mailboxId))!;
  return { accessToken, mailbox: fresh };
}

export async function disconnectEmailMailbox(params: {
  workspaceUserId: string;
  mailboxId: string;
}): Promise<void> {
  const mailbox = await getEmailMailboxById(params.mailboxId);
  if (!mailbox || mailbox.workspaceUserId !== params.workspaceUserId) {
    throw new Error("Mailbox not found");
  }
  // Best-effort stop watch; never block disconnect on watch failure.
  try {
    if (mailbox.provider === "gmail" && mailbox.gmailWatchStatus === "active") {
      const { accessToken } = await getValidMailboxAccessToken(mailbox.id);
      const provider = getEmailProvider(mailbox.provider);
      if (provider.stopWatch) await provider.stopWatch({ accessToken });
    }
  } catch {
    /* ignore */
  }
  await deleteEmailMailbox(mailbox.id);
  const remaining = await countEmailMailboxes(params.workspaceUserId);
  if (remaining === 0) {
    await storage.upsertChannelSetting(params.workspaceUserId, "email", {
      isConnected: false,
      isEnabled: false,
      config: {},
    });
  }
}

export function resolveEmailSyncMode(m: {
  gmailWatchStatus?: string | null;
  gmailWatchExpiration?: Date | null;
}): { syncMode: EmailSyncMode; syncModeLabel: string; watchStatus: GmailWatchStatus } {
  const watchStatus = (m.gmailWatchStatus as GmailWatchStatus) || "not_configured";
  const expOk =
    m.gmailWatchExpiration instanceof Date &&
    m.gmailWatchExpiration.getTime() > Date.now() &&
    watchStatus === "active";
  if (expOk) {
    return {
      watchStatus: "active",
      syncMode: "realtime",
      syncModeLabel: "Near-real-time sync active",
    };
  }
  if (watchStatus === "not_configured") {
    return {
      watchStatus,
      syncMode: "polling_fallback",
      syncModeLabel: "Email sync active via polling",
    };
  }
  return {
    watchStatus,
    syncMode: "polling_fallback",
    syncModeLabel: "Polling fallback active",
  };
}

export function toPublicMailbox(
  m: NonNullable<Awaited<ReturnType<typeof getEmailMailboxById>>>,
): EmailMailboxPublic {
  const mode = resolveEmailSyncMode(m);
  return {
    id: m.id,
    provider: (m.provider as "gmail") || "gmail",
    emailAddress: m.emailAddress,
    displayName: m.displayName,
    syncStatus: m.syncStatus as EmailMailboxPublic["syncStatus"],
    syncError: m.syncError,
    lastSyncAt: m.lastSyncAt?.toISOString() ?? null,
    syncProgressCurrent: m.syncProgressCurrent ?? 0,
    syncProgressTotal: m.syncProgressTotal ?? 0,
    bootstrapInProgress: isEmailBootstrapInProgress(m),
    isPrimary: m.isPrimary,
    initialSyncMode: (m.initialSyncMode as EmailInitialSyncMode) || EMAIL_DEFAULT_INITIAL_SYNC_MODE,
    connectedAt: m.createdAt?.toISOString() ?? null,
    watchStatus: mode.watchStatus,
    syncMode: mode.syncMode,
    syncModeLabel: mode.syncModeLabel,
  };
}

/**
 * Settings health check: same credential path as sync/send.
 * Heals stale decrypt/sync errors when tokens still decrypt (and refresh if needed).
 * Does not overwrite a working mailbox with a blind reconnect.
 */
export async function getWorkspaceEmailStatus(workspaceUserId: string) {
  const mailbox = await getPrimaryEmailMailbox(workspaceUserId);
  if (!mailbox) {
    return { connected: false, mailbox: null as EmailMailboxPublic | null };
  }

  const stickyFailure =
    mailbox.syncStatus === "error" || mailbox.syncStatus === "needs_reconnect";

  try {
    await getValidMailboxAccessToken(mailbox.id);
    // Credentials readable on this instance — clear sticky Needs attention from a
    // prior poll/decrypt failure (e.g. another instance with a different key).
    if (stickyFailure) {
      logEmailChannelHealthDiag({
        mailboxId: mailbox.id,
        workspaceId: workspaceUserId,
        stage: "status_heal_credentials_ok",
        syncStatus: mailbox.syncStatus,
        lastSyncAt: mailbox.lastSyncAt,
        hasRefreshToken: Boolean(mailbox.refreshTokenEncrypted),
      });
      await setMailboxSyncStatus(mailbox.id, "connected", { syncError: null });
      void import("./gmailWatch")
        .then(({ ensureGmailWatch }) => ensureGmailWatch(mailbox.id))
        .catch(() => undefined);
    }
  } catch (err) {
    logEmailChannelHealthDiag({
      mailboxId: mailbox.id,
      workspaceId: workspaceUserId,
      stage: "status_probe_failed",
      encryptedField: err instanceof EmailCredentialDecryptError ? err.field : null,
      error: err,
      syncStatus: mailbox.syncStatus,
      lastSyncAt: mailbox.lastSyncAt,
      hasRefreshToken: Boolean(mailbox.refreshTokenEncrypted),
    });
    // Persist a user-safe message when the DB still has the raw OpenSSL string.
    const safe = syncErrorFromUnknown(err);
    if (
      isEmailCredentialDecryptFailure(err) &&
      (mailbox.syncError !== safe || !stickyFailure)
    ) {
      await setMailboxSyncStatus(mailbox.id, "needs_reconnect", { syncError: safe });
    }
  }

  const fresh = (await getPrimaryEmailMailbox(workspaceUserId))!;
  return { connected: true, mailbox: toPublicMailbox(fresh) };
}

/** Soft-cap exports are browser-safe defaults; runtime ENV overrides via getEmailChannelCaps(). */
export { EMAIL_SEND_DAILY_SOFT_CAP, EMAIL_SEND_HOURLY_SOFT_CAP } from "@shared/emailChannel";
export { getEmailChannelCaps } from "./emailChannelConfig";
