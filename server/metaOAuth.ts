import { getMetaGraphApiBase, getMetaFacebookOAuthDialogBase } from "./metaGraphVersion";

const GRAPH = () => getMetaGraphApiBase();

/** Sanitized reason categories for Embedded Signup code exchange failures (never secrets). */
export type MetaCodeExchangeFailureCategory =
  | "invalid_code"
  | "redirect_uri_mismatch"
  | "app_credentials_mismatch"
  | "unsupported_token_response"
  | "long_lived_exchange_failed"
  | "meta_temporary_failure"
  | "unknown";

export class MetaOAuthExchangeError extends Error {
  public readonly meta?: {
    code?: number;
    type?: string;
    subcode?: number;
    message?: string;
    fbtraceId?: string;
  };
  public readonly httpStatus?: number;
  public readonly failureCategory?: MetaCodeExchangeFailureCategory;

  constructor(
    message: string,
    opts?: {
      meta?: MetaOAuthExchangeError["meta"];
      httpStatus?: number;
      failureCategory?: MetaCodeExchangeFailureCategory;
    },
  ) {
    super(message);
    this.name = "MetaOAuthExchangeError";
    this.meta = opts?.meta;
    this.httpStatus = opts?.httpStatus;
    this.failureCategory = opts?.failureCategory;
  }
}

/**
 * Classify Meta OAuth code-exchange failures without storing secrets.
 * Subcode 36008 is the documented redirect_uri mismatch for verification codes.
 */
export function classifyMetaCodeExchangeFailure(params: {
  httpStatus?: number;
  meta?: {
    code?: number;
    type?: string;
    subcode?: number;
    message?: string;
  } | null;
}): MetaCodeExchangeFailureCategory {
  const msg = String(params.meta?.message || "").toLowerCase();
  const sub = params.meta?.subcode;
  const code = params.meta?.code;
  const status = params.httpStatus;

  if (sub === 36008 || msg.includes("redirect_uri")) {
    return "redirect_uri_mismatch";
  }
  if (
    msg.includes("client secret") ||
    msg.includes("app secret") ||
    msg.includes("invalid client_id") ||
    code === 101
  ) {
    return "app_credentials_mismatch";
  }
  if (
    msg.includes("code has expired") ||
    msg.includes("authorization code has expired") ||
    msg.includes("invalid verification code") ||
    msg.includes("validating verification code")
  ) {
    return "invalid_code";
  }
  if (status != null && status >= 500) {
    return "meta_temporary_failure";
  }
  if (code === 1 || code === 2) {
    return "meta_temporary_failure";
  }
  if (msg.includes("unsupported") || msg.includes("unexpected token")) {
    return "unsupported_token_response";
  }
  return "unknown";
}

/**
 * Whether Graph `/oauth/access_token` must omit `redirect_uri` for Embedded Signup.
 *
 * - Redirect OAuth callbacks: always include the exact dialog redirect_uri.
 * - Standard Embedded Signup SDK + architecture v4: omit (Login for Business SUAT).
 * - Coexistence SDK: omit even though architecture label is intentionally "v2"
 *   (config_id FB.login never used our callback redirect_uri).
 * - Standard Embedded Signup SDK + architecture v2: include (legacy production contract).
 */
export function shouldOmitRedirectUriForWhatsappEmbeddedSignupCodeExchange(params: {
  tokenExchange: "sdk" | "redirect";
  architecture: "v2" | "v4" | string;
  flow: "embedded" | "coexistence" | string;
}): boolean {
  if (params.tokenExchange !== "sdk") return false;
  if (params.flow === "coexistence") return true;
  if (params.architecture === "v4") return true;
  return false;
}

/**
 * Build Graph OAuth code-exchange URL.
 * Login for Business **system-user / Embedded Signup SDK** codes: omit redirect_uri
 * (official Meta docs: client_id + client_secret + code only).
 * Redirect OAuth and legacy user-token dialogs: include the exact redirect_uri from the dialog.
 */
export function buildWhatsappEmbeddedSignupCodeExchangeUrl(params: {
  graphBase: string;
  clientId: string;
  clientSecret: string;
  code: string;
  includeRedirectUri: boolean;
  redirectUri?: string | null;
}): { url: string; redirectUriSent: boolean } {
  let url =
    `${params.graphBase}/oauth/access_token` +
    `?client_id=${encodeURIComponent(params.clientId)}` +
    `&client_secret=${encodeURIComponent(params.clientSecret)}` +
    `&code=${encodeURIComponent(params.code)}`;
  let redirectUriSent = false;
  if (params.includeRedirectUri) {
    const redirectUri = (params.redirectUri || "").trim();
    if (!redirectUri) {
      throw new Error("redirect_uri is required when includeRedirectUri is true");
    }
    url += `&redirect_uri=${encodeURIComponent(redirectUri)}`;
    redirectUriSent = true;
  }
  return { url, redirectUriSent };
}

export type WhatsappEmbeddedSignupCodeExchangeResult = {
  accessToken: string;
  expiresIn: number | null;
  tokenType: string | null;
  redirectUriSent: boolean;
  graphEndpoint: string;
};

/**
 * Exchange an Embedded Signup authorization code for a business / system-user access token.
 * Does not perform the user-token `fb_exchange_token` extension.
 */
export async function exchangeWhatsappEmbeddedSignupAuthorizationCode(params: {
  code: string;
  includeRedirectUri: boolean;
  redirectUri?: string | null;
}): Promise<WhatsappEmbeddedSignupCodeExchangeResult> {
  const appId = process.env.META_APP_ID;
  const appSecret = process.env.META_APP_SECRET;
  if (!appId?.trim() || !appSecret?.trim()) {
    throw new MetaOAuthExchangeError("META_APP_ID / META_APP_SECRET are not configured", {
      failureCategory: "app_credentials_mismatch",
      httpStatus: 500,
    });
  }
  const graphBase = GRAPH();
  const built = buildWhatsappEmbeddedSignupCodeExchangeUrl({
    graphBase,
    clientId: appId,
    clientSecret: appSecret,
    code: params.code,
    includeRedirectUri: params.includeRedirectUri,
    redirectUri: params.redirectUri,
  });
  const resp = await fetch(built.url);
  const data = (await resp.json()) as any;
  if (!resp.ok || !data.access_token) {
    const err = data?.error ?? {};
    const meta = {
      code: typeof err?.code === "number" ? (err.code as number) : undefined,
      type: typeof err?.type === "string" ? (err.type as string) : undefined,
      subcode: typeof err?.error_subcode === "number" ? (err.error_subcode as number) : undefined,
      message: typeof err?.message === "string" ? (err.message as string) : undefined,
      fbtraceId: typeof err?.fbtrace_id === "string" ? (err.fbtrace_id as string) : undefined,
    };
    const failureCategory =
      !data.access_token && resp.ok
        ? ("unsupported_token_response" as const)
        : classifyMetaCodeExchangeFailure({ httpStatus: resp.status, meta });
    throw new MetaOAuthExchangeError(meta.message || "Failed to exchange code for access token", {
      meta,
      httpStatus: resp.status,
      failureCategory,
    });
  }
  const expiresIn =
    typeof data.expires_in === "number" && data.expires_in > 0 ? (data.expires_in as number) : null;
  const tokenType = typeof data.token_type === "string" ? (data.token_type as string) : null;
  return {
    accessToken: data.access_token as string,
    expiresIn,
    tokenType,
    redirectUriSent: built.redirectUriSent,
    graphEndpoint: `${graphBase}/oauth/access_token`,
  };
}

// ── Facebook Messenger / Pages flow ──────────────────────────────────────────
// Messenger permissions and discovery of Business Portfolio Pages.
const FACEBOOK_SCOPES = [
  "pages_show_list",
  "pages_manage_metadata",
  "pages_messaging",
  "business_management",
].join(",");

// ── Instagram DMs flow ────────────────────────────────────────────────────────
// Facebook Login for Instagram uses Page discovery and professional messaging grants.
const INSTAGRAM_SCOPES = [
 "pages_show_list","pages_manage_metadata","pages_read_engagement",
 "instagram_basic","instagram_manage_messages",
].join(",");

export interface MetaPage {
  id: string;
  name: string;
  category: string;
  picture?: string;
  accessToken: string;
  instagramAccountId?: string;
  instagramUsername?: string;
}

export interface ConnectPageResult {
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
  failedAt?: string;
  /** Diagnostic only — never includes tokens. */
  subscriptionDiag?: {
    attempted: boolean;
    succeeded: boolean;
    attempts: Array<{
      subscribedFields: string;
      httpStatus: number;
      success: boolean | null;
      metaError: {
        code: number | string | null;
        errorSubcode: number | string | null;
        type: string | null;
        fbtraceId: string | null;
        message: string | null;
      } | null;
    }>;
  };
}

export type ConnectPageDiagContext = {
  correlationId?: string;
  userId?: string;
};

export function buildMetaOAuthUrl(state: string, redirectUri: string, channel: "facebook" | "instagram" = "facebook", rerequest = false): string {
  const appId = process.env.META_APP_ID;
  if (!appId) throw new Error("META_APP_ID is not configured on this server");

  const scopes = channel === "instagram" ? INSTAGRAM_SCOPES : FACEBOOK_SCOPES;
  console.log(`[Meta OAuth] Building auth URL — channel: ${channel}, scopes: ${scopes}`);

  return (
    `${getMetaFacebookOAuthDialogBase()}` +
    `?client_id=${encodeURIComponent(appId)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&scope=${encodeURIComponent(scopes)}` +
    `&state=${encodeURIComponent(state)}` +
    `&response_type=code` +
    (channel === "facebook" && rerequest ? "&auth_type=rerequest" : "")
  );
}

export async function exchangeCodeForToken(code: string, redirectUri: string): Promise<string> {
  const result = await exchangeWhatsappEmbeddedSignupAuthorizationCode({
    code,
    includeRedirectUri: true,
    redirectUri,
  });
  return result.accessToken;
}

export async function exchangeForLongLivedToken(shortToken: string): Promise<string> {
  const r = await exchangeForLongLivedUserToken(shortToken);
  return r.accessToken;
}

/** Long-lived user token exchange; includes expiry when Meta returns `expires_in`. */
export async function exchangeForLongLivedUserToken(shortToken: string): Promise<{
  accessToken: string;
  expiresAt: Date | null;
}> {
  const appId = process.env.META_APP_ID!;
  const appSecret = process.env.META_APP_SECRET!;
  const url =
    `${GRAPH()}/oauth/access_token` +
    `?grant_type=fb_exchange_token` +
    `&client_id=${encodeURIComponent(appId)}` +
    `&client_secret=${encodeURIComponent(appSecret)}` +
    `&fb_exchange_token=${encodeURIComponent(shortToken)}`;
  const resp = await fetch(url);
  const data = (await resp.json()) as any;
  if (!resp.ok || !data.access_token) {
    return { accessToken: shortToken, expiresAt: null };
  }
  const expiresIn = data.expires_in;
  let expiresAt: Date | null = null;
  if (typeof expiresIn === "number" && expiresIn > 0) {
    expiresAt = new Date(Date.now() + expiresIn * 1000);
  }
  return { accessToken: data.access_token as string, expiresAt };
}

export async function fetchUserPages(userToken: string): Promise<MetaPage[]> {
  // First debug the token to understand what permissions were actually granted
  const debugUrl = `${GRAPH()}/debug_token?input_token=${encodeURIComponent(userToken)}&access_token=${encodeURIComponent(process.env.META_APP_ID + '|' + process.env.META_APP_SECRET)}`;
  try {
    const debugResp = await fetch(debugUrl);
    const debugData = (await debugResp.json()) as any;
    console.log('[Meta OAuth] Token debug:', JSON.stringify({
      app_id: debugData?.data?.app_id,
      type: debugData?.data?.type,
      scopes: debugData?.data?.scopes,
      is_valid: debugData?.data?.is_valid,
      errorCode: debugData?.data?.error?.code,
    }));
  } catch {
    console.warn('[Meta OAuth] Token debug failed (non-fatal):');
  }

  // --- Try /me/accounts first (works for pages directly administered by the personal FB account) ---
  const url =
    `${GRAPH()}/me/accounts` +
    `?fields=id,name,category,picture,access_token` +
    `&access_token=${encodeURIComponent(userToken)}` +
    `&limit=50`;
  const resp = await fetch(url);
  const data = (await resp.json()) as any;
  console.log('[Meta OAuth] /me/accounts raw response:', JSON.stringify({
    status: resp.status,
    data_length: Array.isArray(data?.data) ? data.data.length : 'not-array',
    errorCode: data?.error?.code,
  }));
  if (resp.ok && Array.isArray(data.data) && data.data.length > 0) {
    return data.data.map((p: any) => ({
      id: p.id as string,
      name: p.name as string,
      category: (p.category as string) || "",
      picture: p.picture?.data?.url as string | undefined,
      accessToken: p.access_token as string,
    }));
  }

  // --- Fallback: Business Portfolio pages (pages managed via Meta Business Suite) ---
  console.log('[Meta OAuth] /me/accounts returned 0 pages — trying Business Portfolio API fallback');
  try {
    const bizResp = await fetch(
      `${GRAPH()}/me/businesses?fields=id,name&access_token=${encodeURIComponent(userToken)}&limit=10`
    );
    const bizData = (await bizResp.json()) as any;
    console.log('[Meta OAuth] /me/businesses response:', JSON.stringify({
      status: bizResp.status,
      biz_count: Array.isArray(bizData?.data) ? bizData.data.length : 'not-array',
      errorCode: bizData?.error?.code,
    }));

    if (bizResp.ok && Array.isArray(bizData?.data) && bizData.data.length > 0) {
      const allPages: MetaPage[] = [];
      for (const biz of bizData.data) {
        try {
          const pagesResp = await fetch(
            `${GRAPH()}/${biz.id}/owned_pages?fields=id,name,category,picture,access_token&access_token=${encodeURIComponent(userToken)}&limit=50`
          );
          const pagesData = (await pagesResp.json()) as any;
          console.log(`[Meta OAuth] Business ${biz.id} owned_pages:`, JSON.stringify({
            status: pagesResp.status,
            count: Array.isArray(pagesData?.data) ? pagesData.data.length : 'not-array',
            errorCode: pagesData?.error?.code,
          }));
          if (pagesResp.ok && Array.isArray(pagesData?.data)) {
            for (const p of pagesData.data) {
              if (p.access_token) {
                allPages.push({
                  id: p.id as string,
                  name: p.name as string,
                  category: (p.category as string) || "",
                  picture: p.picture?.data?.url as string | undefined,
                  accessToken: p.access_token as string,
                });
              }
            }
          }
        } catch {
          console.warn(`[Meta OAuth] Failed to fetch pages for business ${biz.id}:`);
        }
      }
      if (allPages.length > 0) {
        console.log(`[Meta OAuth] Business Portfolio fallback found ${allPages.length} page(s)`);
        return allPages;
      }
    }
  } catch {
    console.warn('[Meta OAuth] Business Portfolio fallback failed:');
  }

  if (!resp.ok || !Array.isArray(data.data)) {
    throw new Error("Failed to fetch your Facebook Pages");
  }
  return [];
}

export async function enrichWithInstagramData(pages: MetaPage[], userAccessToken?: string): Promise<MetaPage[]> {
  // Helper: fetch IG profile (id + username) given an IG account ID and a page token
  async function fetchIgProfile(igId: string, token: string): Promise<{ id: string; username?: string }> {
    try {
      const r = await fetch(`${GRAPH()}/${igId}?fields=id,username&access_token=${encodeURIComponent(token)}`);
      const d = (await r.json()) as any;
      return { id: igId, username: (d.username as string) || undefined };
    } catch {
      return { id: igId };
    }
  }

  const enriched = await Promise.all(
    pages.map(async (page) => {
      try {
        // Attempt 1: instagram_business_account (Business accounts)
        // Attempt 2: connected_instagram_account (Creator accounts)
        const resp = await fetch(
          `${GRAPH()}/${page.id}?fields=instagram_business_account,connected_instagram_account&access_token=${encodeURIComponent(page.accessToken)}`
        );
        const data = (await resp.json()) as any;
        const igId: string | undefined =
          data.instagram_business_account?.id ||
          data.connected_instagram_account?.id;
        console.log(
          `[Meta OAuth] enrichWithInstagramData — page "${page.name}" (${page.id}): ` +
          `business_ig=${data.instagram_business_account?.id ?? 'none'} ` +
          `creator_ig=${data.connected_instagram_account?.id ?? 'none'} ` +
          `ok=${resp.ok} err=${String(data.error?.code ?? "none")}`
        );
        if (resp.ok && igId) {
          const profile = await fetchIgProfile(igId, page.accessToken);
          console.log(`[Meta OAuth] enrichWithInstagramData — IG profile for ${igId}: username=${profile.username ?? 'unknown'}`);
          return { ...page, instagramAccountId: igId, instagramUsername: profile.username };
        }
      } catch {
        console.warn(`[Meta OAuth] enrichWithInstagramData — failed for page "${page.name}":`);
      }
      return page;
    })
  );

  // Attempt 3: if no page yielded an IG account and we have a user token,
  // try querying /me/accounts with instagram_business_account + connected_instagram_account fields.
  // This catches accounts where the IG is in the Business Portfolio but the page token lacks the field.
  if (userAccessToken && enriched.every((p) => !p.instagramAccountId)) {
    console.log('[Meta OAuth] enrichWithInstagramData — no IG found via page tokens; trying user-level /me/accounts with IG fields');
    try {
      const r = await fetch(
        `${GRAPH()}/me/accounts?fields=id,name,access_token,instagram_business_account,connected_instagram_account&access_token=${encodeURIComponent(userAccessToken)}&limit=50`
      );
      const d = (await r.json()) as any;
      console.log('[Meta OAuth] enrichWithInstagramData — user /me/accounts with IG fields:', JSON.stringify({
        status: r.status,
        count: Array.isArray(d?.data) ? d.data.length : 'not-array',
        errorCode: d?.error?.code,
      }));
      if (r.ok && Array.isArray(d?.data)) {
        for (let i = 0; i < enriched.length; i++) {
          const match = d.data.find((p: any) => p.id === enriched[i].id);
          if (match) {
            const igId: string | undefined =
              match.instagram_business_account?.id ||
              match.connected_instagram_account?.id;
            if (igId) {
              const token = match.access_token || enriched[i].accessToken;
              const profile = await fetchIgProfile(igId, token);
              console.log(`[Meta OAuth] enrichWithInstagramData — user-level IG found for page ${enriched[i].id}: igId=${igId} username=${profile.username ?? 'unknown'}`);
              enriched[i] = { ...enriched[i], instagramAccountId: igId, instagramUsername: profile.username };
            }
          }
        }
      }
    } catch {
      console.warn('[Meta OAuth] enrichWithInstagramData — user-level IG fallback failed:');
    }
  }

  // Attempt 4: Business Manager instagram_accounts edge.
  // When the Instagram account is attached via Business Manager (not directly linked at Page level),
  // the previous attempts return nothing. Here we query /me/businesses → /{biz_id}/instagram_accounts
  // to collect all IG accounts in the portfolio, then try to match them to the enriched pages.
  // Requires business_management scope (often already granted via prior OAuth sessions).
  if (userAccessToken && enriched.every((p) => !p.instagramAccountId)) {
    console.log('[Meta OAuth] enrichWithInstagramData — Attempt 4: Business Manager instagram_accounts edge');
    try {
      const bizResp = await fetch(
        `${GRAPH()}/me/businesses?fields=id,name&access_token=${encodeURIComponent(userAccessToken)}&limit=10`
      );
      const bizData = (await bizResp.json()) as any;
      console.log('[Meta OAuth] enrichWithInstagramData — /me/businesses:', JSON.stringify({
        status: bizResp.status,
        count: Array.isArray(bizData?.data) ? bizData.data.length : 'not-array',
        errorCode: bizData?.error?.code,
      }));

      if (bizResp.ok && Array.isArray(bizData?.data)) {
        // Collect all IG accounts across all businesses in the portfolio
        const allBizIgAccounts: Array<{ id: string; username?: string; bizId: string }> = [];
        for (const biz of bizData.data) {
          // Try both owned_instagram_accounts and client_instagram_accounts edges
          for (const edge of ['owned_instagram_accounts', 'client_instagram_accounts'] as const) {
            try {
              const igResp = await fetch(
                `${GRAPH()}/${biz.id}/${edge}?fields=id,username&access_token=${encodeURIComponent(userAccessToken)}&limit=10`
              );
              const igData = (await igResp.json()) as any;
              console.log(`[Meta OAuth] enrichWithInstagramData — Business ${biz.id} ${edge}:`, JSON.stringify({
                status: igResp.status,
                count: Array.isArray(igData?.data) ? igData.data.length : 'not-array',
                errorCode: igData?.error?.code,
              }));
              if (igResp.ok && Array.isArray(igData?.data)) {
                for (const ig of igData.data) {
                  if (ig.id && !allBizIgAccounts.find(a => a.id === ig.id)) {
                    allBizIgAccounts.push({ id: ig.id, username: ig.username, bizId: biz.id });
                  }
                }
              }
            } catch {
              console.warn(`[Meta OAuth] enrichWithInstagramData — failed to fetch ${edge} for business ${biz.id}:`);
            }
          }
        }

        console.log('[Meta OAuth] enrichWithInstagramData — total BizManager IG accounts found:', allBizIgAccounts.length);

        // Require Meta to identify the linked Page even when there is only one candidate.
        for (let i = 0; i < enriched.length; i++) {
          if (enriched[i].instagramAccountId) continue;
          for (const ig of allBizIgAccounts) {
            try {
              const connResp = await fetch(
                `${GRAPH()}/${ig.id}?fields=connected_page&access_token=${encodeURIComponent(enriched[i].accessToken)}`
              );
              const connData = (await connResp.json()) as any;
              const connectedPageId = connData?.connected_page?.id;
              if (connResp.ok && connectedPageId === enriched[i].id) {
                console.log(`[Meta OAuth] enrichWithInstagramData — BizManager connected_page match: page=${enriched[i].id} igId=${ig.id}`);
                enriched[i] = { ...enriched[i], instagramAccountId: ig.id, instagramUsername: ig.username };
                break;
              }
            } catch {
              // ignore — try next
            }
          }
        }
      }
    } catch {
      console.warn('[Meta OAuth] enrichWithInstagramData — Business Manager IG fallback failed:');
    }
  }

  return enriched;
}

export async function connectPage(
  userId: string,
  channel: "facebook" | "instagram",
  page: MetaPage,
  diag?: ConnectPageDiagContext,
): Promise<ConnectPageResult> {
  const result: ConnectPageResult = {
    success: false,
    steps: { tokenValid: false, permissionsOk: false, webhookSubscribed: false, instagramDetected: false },
    warnings: [],
    subscriptionDiag: { attempted: false, succeeded: false, attempts: [] },
  };
  const correlationId = diag?.correlationId || null;

  const REQUIRED_SCOPES: Record<string, string[]> = {
    facebook: ["pages_manage_metadata", "pages_messaging"],
    instagram: ["instagram_basic","instagram_manage_messages","pages_manage_metadata","pages_read_engagement"],
  };

  // Step 1 + 2: Verify token AND check scopes using /debug_token with the APP access token.
  // This uses app-level credentials (APP_ID|APP_SECRET), so it requires NO page permissions.
  // It is the correct Meta-compliant way to inspect any token.
  const appToken = `${process.env.META_APP_ID}|${process.env.META_APP_SECRET}`;
  const debugEndpoint = `${GRAPH()}/debug_token?input_token=<page_token>&access_token=<app_token>`;
  console.log(`[MetaOAuth] Step 1: GET ${debugEndpoint}`);
  try {
    const debugResp = await fetch(
      `${GRAPH()}/debug_token` +
      `?input_token=${encodeURIComponent(page.accessToken)}` +
      `&access_token=${encodeURIComponent(appToken)}`
    );
    const debugData = (await debugResp.json()) as any;
    const td = debugData?.data ?? {};
    console.log(`[MetaOAuth] debug_token result:`, JSON.stringify({
      is_valid: td.is_valid,
      type: td.type,
      app_id: td.app_id,
      scopes: td.scopes,
      granular_scopes: td.granular_scopes,
      errorCode: td.error?.code ?? debugData?.error?.code,
    }));
    if (td?.type && td.type !== "PAGE") {
      console.warn(
        `[MetaOAuth] WARNING: debug_token type=${td.type} (expected PAGE). ` +
          `This suggests you're not using a Page access token, and inbound webhooks may not deliver.`
      );
    }

    if (!debugResp.ok || !td.is_valid ||
        ((td.type !== "PAGE" || td.app_id !== process.env.META_APP_ID ||
          (td.profile_id != null && String(td.profile_id) !== page.id)))) {
      result.error = "Page access token could not be verified. Reconnect and select the Page again.";
      result.failedAt = "token";
      return result;
    }
    result.steps.tokenValid = true;

    // Step 2: Scopes come directly from the debug response — no extra API call needed.
    // For page tokens, scopes list shows permissions on the token.
    const grantedScopes: string[] = Array.isArray(td.scopes) ? td.scopes : [];
    const required = REQUIRED_SCOPES[channel] ?? [];
    const missing = required.filter((s) => !grantedScopes.includes(s));
    console.log(`[MetaOAuth] Step 2: granted=${grantedScopes.join(",") || "(none)"} required=${required.join(",")} missing=${missing.join(",") || "none"}`);
    if (missing.length > 0) {
      if (channel === "facebook") {
        result.error = "The selected Page lacks required Messenger permissions. Reauthorize with Facebook.";
        result.failedAt = "permissions";
        return result;
      }
      result.error="Instagram permissions unavailable. Check app approval and reauthorize."; result.failedAt="permissions";return result;
    }
    result.steps.permissionsOk = true;
  } catch {
    result.error = "Page access token could not be verified. Reconnect and select the Page again.";
    result.failedAt = "token";
    return result;
  }

  // Step 3: Subscribe page to webhooks.
  // Endpoint: POST /{page_id}/subscribed_apps
  //
  // Meta's subscription fields differ across products/versions, and a too-strict
  // list can fail silently in production (leading to "connected" UI but no inbound).
  // We try a broad set first, then progressively fall back to `messages`.
  const trySubscribedFields =
    channel === "instagram"
      ? [
          // IG DMs: keep `messages` and include newer IG-specific fields when available.
          "messages,messaging_postbacks,messaging_optins,messaging_referrals,messaging_seen,instagram_messages",
          "messages,messaging_postbacks,messaging_seen,instagram_messages",
          "messages,messaging_postbacks",
          "messages",
        ]
      : [
          // FB Messenger: include common Messenger events; fall back as needed.
          "messages,messaging_postbacks,messaging_optins,messaging_referrals,messaging_seen",
          "messages,messaging_postbacks,messaging_seen,messaging_referrals",
          "messages,messaging_postbacks",
          "messages",
        ];
  // Never log token-bearing URLs — endpoint path only.
  const { logFacebookReconnectDiag, sanitizeMetaError } = await import("./metaFacebookReconnectDiag");
  const subEndpointPath = `${GRAPH()}/${page.id}/subscribed_apps`;
  console.log(
    `[MetaOAuth] Step 3: POST /{pageId}/subscribed_apps pageId=${page.id} subscribed_fields candidates=${trySubscribedFields.join(" | ")}`,
  );
  try {
    result.subscriptionDiag!.attempted = true;
    for (const subscribedFields of trySubscribedFields) {
      const subResp = await fetch(subEndpointPath, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `subscribed_fields=${encodeURIComponent(subscribedFields)}&access_token=${encodeURIComponent(page.accessToken)}`,
      });
      const subData = (await subResp.json()) as any;
      const metaError = subData?.error ? sanitizeMetaError(subResp.status, subData) : null;
      const attemptSucceeded = Boolean(subResp.ok && subData.success);
      result.subscriptionDiag!.attempts.push({
        subscribedFields,
        httpStatus: subResp.status,
        success: subData?.success === true ? true : subData?.success === false ? false : null,
        metaError: metaError
          ? {
              code: metaError.code,
              errorSubcode: metaError.errorSubcode,
              type: metaError.type,
              fbtraceId: metaError.fbtraceId,
              message: metaError.message,
            }
          : null,
      });
      if (!attemptSucceeded) {
        logFacebookReconnectDiag("subscribed_apps_attempt_failure", {
          correlationId,
          userId: diag?.userId || userId,
          channel,
          pageId: page.id,
          pageName: page.name,
          subscribedFieldsRequested: subscribedFields,
          httpStatus: subResp.status,
          metaError,
        });
      }
      if (attemptSucceeded) {
        result.steps.webhookSubscribed = true;
        result.subscriptionDiag!.succeeded = true;
        break;
      }
      // keep trying fallbacks; only warn after exhausting candidates
      if (subscribedFields === trySubscribedFields[trySubscribedFields.length - 1]) {
        result.warnings.push(
          `Webhook subscription failed [${subData?.error?.code ?? subResp.status}]: ` +
            "messages may not arrive until resolved"
        );
      }
    }
    if (!result.subscriptionDiag!.succeeded) {
      logFacebookReconnectDiag("subscribed_apps_summary_failure", {
        correlationId,
        userId: diag?.userId || userId,
        channel,
        pageId: page.id,
        pageName: page.name,
        subscribedAppsAttempted: result.subscriptionDiag!.attempted,
        subscribedAppsSucceeded: false,
        attemptsCount: result.subscriptionDiag!.attempts.length,
      });
    }
  } catch {
    result.warnings.push("Webhook subscription failed — retry the connection.");
    logFacebookReconnectDiag("subscribed_apps_exception", {
      correlationId,
      userId: diag?.userId || userId,
      channel,
      pageId: page.id,
      pageName: page.name,
      subscribedAppsAttempted: true,
      subscribedAppsSucceeded: false,
    });
  }

  if (result.steps.webhookSubscribed) {
    try {
      const verify=await fetch(subEndpointPath+"?fields=id,subscribed_fields", {headers:{Authorization:"Bearer "+page.accessToken},signal:AbortSignal.timeout(8000)});
      result.steps.webhookSubscribed=verify.ok && (await verify.json()).data?.some((app:any)=>String(app.id)===process.env.META_APP_ID && app.subscribed_fields?.includes("messages"))===true;
    } catch { result.steps.webhookSubscribed=false; }
  }
  if (!result.steps.webhookSubscribed) {
    result.error = "Meta could not subscribe this Page to Messenger. Reauthorize and try again.";
    result.failedAt = "webhook";
    return result;
  }

  // Step 4: Instagram detection — only for instagram channel, all via the page token.
  // Fields requested: instagram_business_account (id only) — no broad metadata needed.
  let instagramAccountId = page.instagramAccountId;
  let instagramUsername = page.instagramUsername;
  if (channel === "instagram" && !instagramAccountId) {
    const igEndpoint = `${GRAPH()}/${page.id}?fields=instagram_business_account,connected_instagram_account`;
    console.log(`[MetaOAuth] Step 4: GET ${igEndpoint}`);
    try {
      const igPageResp = await fetch(
        `${GRAPH()}/${page.id}?fields=instagram_business_account,connected_instagram_account&access_token=${encodeURIComponent(page.accessToken)}`
      );
      const igPageData = (await igPageResp.json()) as any;
      const detectedIgId: string | undefined =
        igPageData?.instagram_business_account?.id ||
        igPageData?.connected_instagram_account?.id;
      console.log(`[MetaOAuth] IG account detection response:`, JSON.stringify({
        ok: igPageResp.ok,
        status: igPageResp.status,
        business_ig: igPageData?.instagram_business_account?.id,
        creator_ig: igPageData?.connected_instagram_account?.id,
        error_code: igPageData?.error?.code,
      }));
      if (igPageResp.ok && detectedIgId) {
        instagramAccountId = detectedIgId;
        const igResp = await fetch(
          `${GRAPH()}/${instagramAccountId}?fields=id,username&access_token=${encodeURIComponent(page.accessToken)}`
        );
        const igData = (await igResp.json()) as any;
        instagramUsername = (igData.username as string) || undefined;
        result.steps.instagramDetected = true;
      } else {
        result.warnings.push("No linked Instagram professional account found on this Facebook Page");
      }
    } catch {
      result.warnings.push("Could not detect Instagram account");
    }
  } else if (instagramAccountId) {
    result.steps.instagramDetected = true;
  } else {
    result.steps.instagramDetected = true; // Not required for Facebook-only
  }

  result.success = true;
  result.pageId = page.id;
  result.pageName = page.name;
  result.instagramAccountId = instagramAccountId;
  result.instagramUsername = instagramUsername;

  console.log(
    `[MetaOAuth] connectPage DONE userId=${userId} channel=${channel} ` +
    `page=${page.name}(${page.id}) webhookSubscribed=${result.steps.webhookSubscribed} ` +
    `igDetected=${result.steps.instagramDetected} warnings=${result.warnings.length}`
  );

  return result;
}
