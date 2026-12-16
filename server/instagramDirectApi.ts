import { getAppOrigin } from "./urlOrigins";
import { getMetaGraphVersionSegment } from "./metaGraphVersion";
export const instagramPermissions = [
  "instagram_business_basic",
  "instagram_business_manage_messages",
];
const redirect = () =>
  getAppOrigin() + "/api/integrations/instagram/direct/callback";
export function instagramEnabled() {
  return (
    process.env.INSTAGRAM_DIRECT_LOGIN_ENABLED === "true" &&
    !!process.env.INSTAGRAM_APP_ID?.trim() &&
    !!process.env.INSTAGRAM_APP_SECRET?.trim() &&
    process.env.INSTAGRAM_APP_ID !== process.env.META_APP_ID
  );
}
export function instagramAuthUrl(state: string) {
  if (!instagramEnabled()) throw Error("disabled");
  const url = new URL("https://www.instagram.com/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: process.env.INSTAGRAM_APP_ID!,
    redirect_uri: redirect(),
    scope: instagramPermissions.join(","),
    response_type: "code",
    state,
    enable_fb_login: "0",
    force_authentication: "1",
  }).toString();
  return url.toString();
}
const api = "https://graph.instagram.com";
export function directGraph() {
  return api + "/" + getMetaGraphVersionSegment();
}
async function request(url: string, options: RequestInit = {}) {
  if (!instagramEnabled()) throw Error("disabled");
  const r = await fetch(url, {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(9000),
  }).catch(() => {
    throw Error("unavailable");
  });
  if (r.status >= 500 || r.status === 429) throw Error("unavailable");
  const data = await r.json().catch(() => null);
  if (!r.ok || !data || data.error) throw Error("authorization");
  return data;
}
function credentials(data: any) {
  if (
    typeof data.access_token !== "string" ||
    !data.access_token ||
    !Number.isSafeInteger(data.expires_in) ||
    data.expires_in <= 0
  )
    throw Error("authorization");
  return {
    accessToken: data.access_token,
    expiresAt: new Date(Date.now() + data.expires_in * 1000).toISOString(),
    issuedAt: new Date().toISOString(),
  };
}
function bearer(token: string) {
  return { Authorization: "Bearer " + token };
}
export async function directProfile(token: string) {
  const profile = await request(
    directGraph() + "/me?fields=id,user_id,username,account_type",
    { headers: bearer(token) },
  );
  if (!["BUSINESS", "MEDIA_CREATOR", "CREATOR"].includes(profile.account_type))
    throw Error("professional");
  const id = String(profile.id || ""),
    canonical = String(profile.user_id || "");
  if (!/^\d+$/.test(id) || !/^\d+$/.test(canonical)) throw Error("identity");
  return {
    instagramAccountId: canonical,
    directId: id,
    pageName: String(profile.username || "Instagram"),
    method: "instagram_login",
  };
}
export async function exchangeInstagram(code: string) {
  const form = new FormData();
  for (const [k, v] of Object.entries({
    client_id: process.env.INSTAGRAM_APP_ID!,
    client_secret: process.env.INSTAGRAM_APP_SECRET!,
    grant_type: "authorization_code",
    redirect_uri: redirect(),
    code,
  }))
    form.set(k, v);
  const short = await request("https://api.instagram.com/oauth/access_token", {
    method: "POST",
    body: form,
  });
  const permissions = String(short.permissions ?? "").split(/[, ]+/);
  if (
    !short.access_token ||
    !instagramPermissions.every((s) => permissions.includes(s))
  )
    throw Error("permissions");
  const token = credentials(
    await request(
      api +
        "/access_token?" +
        new URLSearchParams({
          grant_type: "ig_exchange_token",
          client_secret: process.env.INSTAGRAM_APP_SECRET!,
          access_token: short.access_token,
        }),
    ),
  );
  const identity = await directProfile(token.accessToken);
  if (short.user_id && !matchesInstagram(identity, String(short.user_id)))
    throw Error("identity");
  return { ...identity, ...token };
}
export function matchesInstagram(
  config: { instagramAccountId: string; directId?: string },
  id: string,
) {
  return !!id && (config.instagramAccountId === id || config.directId === id);
}
export async function refreshInstagram(token: string) {
  return credentials(
    await request(
      api +
        "/refresh_access_token?" +
        new URLSearchParams({
          grant_type: "ig_refresh_token",
          access_token: token,
        }),
    ),
  );
}
export async function directSubscription(
  config: { directId: string; accessToken: string },
  install = false,
) {
  if (!/^\d+$/.test(config.directId)) throw Error("identity");
  const endpoint = directGraph() + "/" + config.directId + "/subscribed_apps";
  const headers = bearer(config.accessToken);
  if (install) {
    const result = await request(endpoint, {
      method: "POST",
      headers,
      body: new URLSearchParams({
        subscribed_fields: "messages,messaging_postbacks",
      }),
    });
    if (result.success !== true) throw Error("subscription");
  }
  const result = await request(endpoint, { headers });
  if (
    !result.data?.some(
      (app: any) =>
        String(app.id) === process.env.INSTAGRAM_APP_ID &&
        app.subscribed_fields?.includes("messages"),
    )
  )
    throw Error("subscription");
}
