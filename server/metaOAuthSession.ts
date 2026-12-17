import type { FacebookDiscoveryIssue, MetaPageDisplay } from "@shared/metaPageDiscovery";
import type { MetaPage } from "./metaOAuth";

export type MetaOAuthChannel = "facebook" | "instagram";
export const META_OAUTH_TTL_MS = 10 * 60 * 1000;

export interface MetaOAuthState {
  stateToken: string;
  channel: MetaOAuthChannel;
  userId: string;
  redirectUri: string;
  expiresAt: number;
}

export interface MetaOAuthPending {
  attemptId: string;
  channel: MetaOAuthChannel;
  pages: MetaPage[];
  userId: string;
  expiresAt: number;
  correlationId: string;
  issues: FacebookDiscoveryIssue[];
}

export function matchMetaOAuthState(
  stored: MetaOAuthState | undefined,
  state: unknown,
  userId: string | undefined,
  callback: MetaOAuthChannel | "legacy_meta",
  now = Date.now(),
): stored is MetaOAuthState {
  return Boolean(stored && stored.userId === userId && now < stored.expiresAt &&
    state === `${stored.stateToken}:${stored.channel}` &&
    (callback === "legacy_meta" || callback === stored.channel));
}

export function metaOAuthSelectionStatus(
  pending: MetaOAuthPending | undefined,
  attemptId: unknown,
  userId: string,
  now = Date.now(),
): 403 | 404 | 410 | null {
  if (!pending) return 404;
  if (pending.userId !== userId) return 403;
  if (now >= pending.expiresAt) return 410;
  if (!pending.attemptId || pending.attemptId !== attemptId) return 404;
  return null;
}

export function findMetaOAuthPage(pending: MetaOAuthPending, pageId: string): MetaPage | undefined {
  return pending.pages.find(page => page.id === pageId && Boolean(page.accessToken));
}

export function metaPageDisplay(page: MetaPage): MetaPageDisplay {
  // A Graph image URL can contain query credentials. Only trust the CDN origin
  // and discard its query string. The UI falls back to its channel icon.
  let picture: string | undefined;
  try {
    const url = new URL(page.picture ?? "");
    if (url.protocol === "https:" && !url.username && !url.password &&
        (url.hostname.endsWith(".fbcdn.net") || url.hostname.endsWith(".fbsbx.com")) &&
        !url.searchParams.has("access_token")) {
      picture = `${url.origin}${url.pathname}`;
    }
  } catch {
    // Optional image.
  }
  return {
    id: page.id,
    name: page.name,
    category: page.category,
    picture,
    instagramAccountId: page.instagramAccountId,
    instagramUsername: page.instagramUsername,
  };
}

declare module "express-session" {
  interface SessionData {
    metaOAuthState?: MetaOAuthState;
    metaOAuthPending?: MetaOAuthPending;
  }
}
