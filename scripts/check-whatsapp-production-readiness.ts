import { Pool } from "pg";
import { classifyWhatsAppGraphHealth, summarizeWhatsAppGraphEntities } from "../shared/whatsappAccountHealth";
import { getMetaGraphApiBase } from "../server/metaGraphVersion";

async function readProvider(url: URL, token: string) {
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    const body = await response.json().catch(() => null);
    const errorCode = body?.error?.code;
    return {
      ok: response.ok, status: response.status, body,
      providerCode: typeof errorCode === "number" ? errorCode : null,
    };
  } catch {
    return { ok: false, status: null, body: null, providerCode: null };
  }
}

function containsRegistration(found: boolean, body: { paging?: { next?: unknown }; has_more?: boolean } | null) {
  return found ? true : body?.paging?.next || body?.has_more ? null : false;
}

async function storedConnection(shop: string, databaseUrl: string) {
  const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5_000 });
  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN READ ONLY");
      await client.query("SET LOCAL statement_timeout = '5s'");
      const result = await client.query<{ waba: string; phone: string; token: string }>(
        `SELECT meta_business_account_id AS waba, meta_phone_number_id AS phone, meta_access_token AS token
          FROM users WHERE shopify_shop = $1 AND meta_connected IS TRUE LIMIT 2`,
        [shop],
      );
      await client.query("ROLLBACK");
      return result.rows.length === 1 ? result.rows[0] : null;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

async function main() {
  const [shop, expectedWaba, expectedPhone] = process.argv.slice(2);
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop ?? "") ||
      !/^\d+$/.test(expectedWaba ?? "") || !/^\d+$/.test(expectedPhone ?? "")) {
    console.error("Usage: tsx scripts/check-whatsapp-production-readiness.ts <shop.myshopify.com> <waba-id> <phone-id>");
    process.exitCode = 1;
    return;
  }

  const appId = process.env.META_APP_ID?.trim();
  const appSecret = process.env.META_APP_SECRET?.trim();
  const databaseUrl = process.env.DATABASE_URL;
  const resendKey = process.env.RESEND_API_KEY;
  const graphBase = getMetaGraphApiBase();
  const graph = (path: string, token: string) => readProvider(new URL(`${graphBase}/${path}`), token);

  const [app, resend, connection] = await Promise.all([
    appId && /^\d+$/.test(appId) && appSecret ? graph(`${appId}/subscriptions`, `${appId}|${appSecret}`) : null,
    resendKey ? readProvider(new URL("https://api.resend.com/domains"), resendKey) : null,
    databaseUrl ? storedConnection(shop, databaseUrl).catch(() => null) : null,
  ]);

  const subscription = Array.isArray(app?.body?.data)
    ? app.body.data.find((entry: any) => entry?.object === "whatsapp_business_account") : null;
  const subscribed = Array.isArray(subscription?.fields) &&
    subscription.fields.some((field: any) => field === "account_update" || field?.name === "account_update");
  const domain = Array.isArray(resend?.body?.data)
    ? resend.body.data.find((entry: any) => entry?.name === "whachatcrm.com") : null;
  console.log(JSON.stringify({
    healthEmailEnabled: process.env.WHATSAPP_HEALTH_EMAILS_ENABLED === "true",
    appSubscriptionsHttp: app?.status ?? null,
    appSubscriptionsCode: app?.providerCode ?? null,
    accountUpdateSubscribed: app?.ok && Array.isArray(app.body?.data)
      ? containsRegistration(subscribed && subscription?.active !== false, app.body) : null,
    resendDomainsHttp: resend?.status ?? null,
    exactResendDomainVerified: resend?.ok && Array.isArray(resend.body?.data)
      ? containsRegistration(domain?.status === "verified", resend.body) : null,
    resendSendingEnabled: domain?.capabilities?.sending === "enabled" ? true :
      domain?.capabilities?.sending === "disabled" ? false : null,
    savedConnectionMatches: connection ? connection.waba === expectedWaba && connection.phone === expectedPhone : null,
  }, null, 2));

  if (!connection || connection.waba !== expectedWaba || connection.phone !== expectedPhone) return;
  const { decryptMetaCredentialOrNull, isEncrypted } = await import("../server/metaCredentialCrypto");
  const token = connection.token && (isEncrypted(connection.token)
    ? decryptMetaCredentialOrNull(connection.token) : connection.token);
  if (!token) {
    console.log(JSON.stringify({ merchantCredentialUsable: false }));
    return;
  }

  const [registration, wabaHealth, phoneHealth, credential] = await Promise.all([
    graph(`${expectedWaba}/subscribed_apps`, token),
    graph(`${expectedWaba}?fields=id,health_status`, token),
    graph(`${expectedPhone}?fields=id,health_status,code_verification_status`, token),
    appId && /^\d+$/.test(appId) && appSecret
      ? graph(`debug_token?${new URLSearchParams({ input_token: token })}`, `${appId}|${appSecret}`)
      : null,
  ]);
  const registered = !!appId && Array.isArray(registration.body?.data) &&
    registration.body.data.some((entry: any) =>
      String(entry?.whatsapp_business_api_data?.id ?? entry?.id ?? "") === appId);
  const wabaStatus = wabaHealth.body?.id === expectedWaba
    ? wabaHealth.body?.health_status?.can_send_message : null;
  const classify = (read: Awaited<ReturnType<typeof readProvider>>) =>
    classifyWhatsAppGraphHealth(read.body, read.ok && read.body?.id === expectedPhone,
      { wabaId: expectedWaba, phoneId: expectedPhone });

  console.log(JSON.stringify({
    credentialDebugHttp: credential?.status ?? null,
    credentialValid: typeof credential?.body?.data?.is_valid === "boolean" ? credential.body.data.is_valid : null,
    credentialMatchesProductionApp: credential?.body?.data?.app_id ? credential.body.data.app_id === appId : null,
    credentialWhatsAppScopes: Array.isArray(credential?.body?.data?.scopes)
      ? credential.body.data.scopes.filter((scope: string) =>
        scope === "whatsapp_business_management" || scope === "whatsapp_business_messaging")
      : null,
    wabaSubscribedAppsHttp: registration.status,
    wabaSubscribedAppsCode: registration.providerCode,
    productionAppRegistered: appId && registration.ok && Array.isArray(registration.body?.data)
      ? containsRegistration(registered, registration.body) : null,
    wabaHealthHttp: wabaHealth.status,
    wabaHealthCode: wabaHealth.providerCode,
    wabaEntities: summarizeWhatsAppGraphEntities(wabaHealth.body?.health_status?.entities),
    wabaHealthStatus: wabaHealth.ok && ["AVAILABLE", "LIMITED", "BLOCKED"].includes(wabaStatus) ? wabaStatus : null,
    phoneHealthHttp: phoneHealth.status,
    phoneHealthCode: phoneHealth.providerCode,
    phoneHealth: classify(phoneHealth),
  }, null, 2));
}

main().catch(() => {
  console.error("The readiness check could not complete. Credentials and provider bodies were omitted.");
  process.exitCode = 1;
});
