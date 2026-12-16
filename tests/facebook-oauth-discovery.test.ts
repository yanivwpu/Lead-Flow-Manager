import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import en from "../client/src/locales/en.json";
import es from "../client/src/locales/es.json";
import he from "../client/src/locales/he.json";
import { discoverFacebookPages } from "../server/facebookPageDiscovery";
import { sanitizeMetaError } from "../server/metaFacebookReconnectDiag";
import { buildMetaOAuthUrl, connectPage, enrichWithInstagramData, type MetaPage } from "../server/metaOAuth";
import { findMetaOAuthPage, matchMetaOAuthState, metaOAuthSelectionStatus, metaPageDisplay } from "../server/metaOAuthSession";

const appId = "test-meta-app";
const userToken = "example-private-user-token";
const appSecret = "example-private-app-secret";
const requiredPages = ["pages_show_list", "pages_manage_metadata", "pages_messaging"];
const permission = "business_management";
const scopes = [...requiredPages, permission];
const direct = { id: "101", name: "Directly managed", access_token: "direct-token" };
const owned = { id: "102", name: "Portfolio-owned", access_token: "owned-token" };
const partner = { id: "103", name: "Partner-managed", access_token: "partner-token" };
const pager = { paging: { next: "https://untrusted.invalid/?access_token=private", cursors: { after: "cursor" } } };
const page: MetaPage = { id: "101", name: "Page", category: "", accessToken: "example-private-page-token" };

function setup(t: TestContext, reply: (url: URL, init?: RequestInit) => Response) {
  const originalAppId = process.env.META_APP_ID;
  const originalAppSecret = process.env.META_APP_SECRET;
  process.env.META_APP_ID = appId;
  process.env.META_APP_SECRET = appSecret;
  t.after(() => {
    if (originalAppId === undefined) delete process.env.META_APP_ID;
    else process.env.META_APP_ID = originalAppId;
    if (originalAppSecret === undefined) delete process.env.META_APP_SECRET;
    else process.env.META_APP_SECRET = originalAppSecret;
  });
  const request = t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    assert.equal(url.hostname, "graph.facebook.com");
    return reply(url, init);
  });
  return request;
}

function graph(
  url: URL,
  init: RequestInit | undefined,
  options: {
    grants?: string[];
    declined?: string;
    granular?: { scope: string; target_ids?: string[] }[];
    account: (after: string | null) => Response;
    permissionFailure?: boolean;
  },
) {
  const grants = options.grants ?? scopes;
  if (url.pathname.endsWith("/debug_token")) {
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${appId}|${appSecret}`);
    assert.equal(url.searchParams.get("input_token"), userToken);
    return Response.json({ data: { app_id: appId, type: "USER", is_valid: true, scopes: grants, granular_scopes: options.granular } });
  }
  assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${userToken}`);
  assert.equal(url.searchParams.has("access_token"), false);
  if (url.pathname.endsWith("/me/permissions")) {
    if (options.permissionFailure) return new Response(null, { status: 503 });
    const data = grants.map(permission => ({ permission, status: "granted" }));
    if (options.declined) data.push({ permission: options.declined, status: "declined" });
    return Response.json({ data });
  }
  assert.ok(url.pathname.endsWith("/me/accounts"));
  return options.account(url.searchParams.get("after"));
}

test("Facebook requests business access and re-asks explicitly, with separate Instagram permissions and stable callback URI", t => {
  setup(t, () => { throw new Error("Unexpected request"); });
  const uri = "https://www.whachatcrm.com/api/integrations/facebook/callback";
  const regular = new URL(buildMetaOAuthUrl("nonce:facebook", uri));
  assert.deepEqual(regular.searchParams.get("scope")?.split(","), scopes);
  assert.equal(regular.searchParams.get("redirect_uri"), uri);
  assert.equal(regular.searchParams.get("response_type"), "code");
  assert.equal(regular.searchParams.has("auth_type"), false);
  assert.equal(new URL(buildMetaOAuthUrl("nonce:facebook", uri, "facebook", true)).searchParams.get("auth_type"), "rerequest");
  const instagram = new URL(buildMetaOAuthUrl("nonce:instagram", uri, "instagram", true));
  assert.deepEqual(instagram.searchParams.get("scope")?.split(","), ["pages_show_list","pages_manage_metadata","pages_read_engagement","instagram_basic","instagram_manage_messages"]);
  assert.equal(instagram.searchParams.has("auth_type"), false);
});

test("accounts-only comparison covers directly managed, owned and partner fixtures across portfolios and cursors", async t => {
  let grants = requiredPages;
  const requests = setup(t, (url, init) => graph(url, init, {
    grants,
    account: after => {
      if (grants === requiredPages) return Response.json({ data: [direct] });
      return after ? Response.json({ data: [owned, partner, direct] }) : Response.json({ data: [direct], ...pager });
    },
  }));

  const before = await discoverFacebookPages(userToken);
  assert.deepEqual(before.pages.map(page => page.id), ["101"]);
  assert.deepEqual(before.issues, ["missingPermissions"]);
  assert.equal(before.permissionAudit?.businessManagementOnToken, false);
  grants = scopes;
  const after = await discoverFacebookPages(userToken);
  assert.deepEqual(after.pages.map(page => page.id), ["101", "102", "103"]);
  assert.deepEqual(after.issues, []);
  assert.equal(after.permissionAudit?.businessManagementStatus, "granted");
  assert.equal(requests.mock.calls.length, 7);
});

test("discovery intersects explicit Page targets and omits entries without a Page token", async t => {
  setup(t, (url, init) => graph(url, init, {
    granular: [
      { scope: "business_management", target_ids: ["portfolio-id"] },
      { scope: "pages_show_list", target_ids: [owned.id, partner.id, "104"] },
      { scope: "pages_manage_metadata" },
      { scope: "pages_messaging", target_ids: [owned.id, "104"] },
    ],
    account: () => Response.json({ data: [direct, owned, partner, { id: "104", name: "No token" }] }),
  }));
  const result = await discoverFacebookPages(userToken);
  assert.deepEqual(result.pages.map(page => page.id), [owned.id]);
  assert.deepEqual(result.issues, ["incomplete"]);
});

test("a declined Page permission takes precedence over the old token grant", async t => {
  const calls = setup(t, (url, init) => graph(url, init, {
    declined: "pages_messaging",
    account: () => { throw new Error("Discovery should not proceed"); },
  }));
  assert.deepEqual((await discoverFacebookPages(userToken)).issues, ["declinedPermissions"]);
  assert.equal(calls.mock.calls.length, 2);
});

test("a declined business grant allows an eligible directly managed Page", async t => {
  setup(t, (url, init) => graph(url, init, {
    grants: requiredPages, declined: permission,
    account: () => Response.json({ data: [direct] }),
  }));
  const result = await discoverFacebookPages(userToken);
  assert.deepEqual(result.issues, ["declinedPermissions"]);
  assert.deepEqual(result.pages.map(page => page.id), [direct.id]);
});

test("distinguishes a legitimate empty list, a Graph failure and partial pagination", async t => {
  let response = () => Response.json({ data: [] });
  let permissionFailure = false;
  const requests = setup(t, (url, init) => graph(url, init, {
    permissionFailure,
    account: after => after ? new Response(null, { status: 503 }) : response(),
  }));
  assert.deepEqual((await discoverFacebookPages(userToken)).issues, ["noPages"]);
  response = () => new Response(null, { status: 503 });
  assert.deepEqual((await discoverFacebookPages(userToken)).issues, ["metaFailure"]);
  response = () => Response.json({ data: [direct], ...pager });
  const partial = await discoverFacebookPages(userToken);
  assert.deepEqual(partial.pages.map(page => page.id), [direct.id]);
  assert.deepEqual(partial.issues, ["incomplete"]);
  assert.equal(requests.mock.calls.length, 10);
  permissionFailure = true;
  response = () => Response.json({ data: [] });
  assert.deepEqual((await discoverFacebookPages(userToken)).issues, ["incomplete"]);
});

test("overlapping, expired and mismatched OAuth flows cannot reuse another attempt's Page selection", () => {
  const stored = { stateToken: "latest", userId: "workspace-a", channel: "facebook" as const, redirectUri: "https://example.com", expiresAt: 20 };
  assert.equal(matchMetaOAuthState(stored, "latest:facebook", "workspace-a", "facebook", 19), true);
  assert.equal(matchMetaOAuthState(stored, "previous:facebook", "workspace-a", "facebook", 19), false);
  assert.equal(matchMetaOAuthState(stored, "latest:instagram", "workspace-a", "facebook", 19), false);
  assert.equal(matchMetaOAuthState(stored, "latest:facebook", "workspace-a", "instagram", 19), false);
  assert.equal(matchMetaOAuthState(stored, "latest:facebook", "workspace-b", "facebook", 19), false);
  assert.equal(matchMetaOAuthState(stored, "latest:facebook", "workspace-a", "facebook", 20), false);

  const pending = { ...stored, attemptId: "current", correlationId: "audit", pages: [page], issues: [] };
  assert.equal(metaOAuthSelectionStatus(pending, "current", "workspace-a", 19), null);
  assert.equal(metaOAuthSelectionStatus(pending, "old", "workspace-a", 19), 404);
  assert.equal(metaOAuthSelectionStatus(pending, "current", "workspace-b", 19), 403);
  assert.equal(metaOAuthSelectionStatus(pending, "current", "workspace-a", 20), 410);
  assert.equal(findMetaOAuthPage(pending, "unlisted-page"), undefined);
  assert.equal(findMetaOAuthPage(pending, page.id)?.accessToken, page.accessToken);
});

test("Page display and diagnostics cannot serialize credential fields or raw Graph errors", () => {
  const projected = metaPageDisplay({ ...page, picture: "https://example.fbcdn.net/picture?access_token=private" });
  assert.deepEqual(JSON.parse(JSON.stringify(projected)), { id: page.id, name: page.name, category: "" });
  assert.equal(sanitizeMetaError(400, { error: { code: 100, message: `Secret: ${page.accessToken}` } }).message, null);
  const routes = readFileSync("server/routes.ts", "utf8");
  const webhook = routes.slice(routes.indexOf('app.get("/api/webhook/meta"'), routes.indexOf('app.post("/api/webhook/meta"'));
  const picker = routes.slice(routes.indexOf('app.get("/api/integrations/meta/oauth-pages"'), routes.indexOf('app.post("/api/integrations/meta/connect-page"'));
  assert.doesNotMatch(webhook, /\{ mode, token \}|\$\{String\(token\)/);
  assert.match(picker, /pages: pending\.pages\.map\(metaPageDisplay\)/);
  assert.match(picker, /Cache-Control", "no-store"/);
  assert.doesNotMatch(routes, /JSON\.stringify\(channelSavePayload\)/);
  assert.match(routes, /accessToken: page\.accessToken \? encryptCredential\(page\.accessToken\)/);
});

test("Instagram portfolio candidates require an explicit connected Page match", async t => {
  let match = false;
  setup(t, url => {
    if (url.pathname.endsWith("/me/businesses")) return Response.json({ data: [{ id: "201" }] });
    if (url.pathname.endsWith("/owned_instagram_accounts")) return Response.json({ data: [{ id: "301", username: "example" }] });
    if (url.pathname.endsWith("/301")) return Response.json({ connected_page: { id: match ? page.id : "999" } });
    return Response.json({ data: [] });
  });
  const [unrelated] = await enrichWithInstagramData([page], userToken);
  assert.equal(unrelated.instagramAccountId, undefined);
  match = true;
  const [linked] = await enrichWithInstagramData([page], userToken);
  assert.equal(linked.instagramAccountId, "301");
});

test("failed Facebook Messenger subscriptions cannot replace an existing connection", async t => {
  let subscribe = false;
  setup(t, url => url.pathname.endsWith("/debug_token")
    ? Response.json({ data: { is_valid: true, app_id: appId, type: "PAGE", profile_id: page.id, scopes } })
    : subscribe ? Response.json({ success: true, data:[{id:appId,subscribed_fields:["messages"]}] })
      : Response.json({ error: { code: 100, message: page.accessToken } }, { status: 400 }));
  const failed = await connectPage("workspace-a", "facebook", page);
  assert.equal(failed.success, false);
  assert.equal(failed.failedAt, "webhook");
  assert.equal(JSON.stringify(failed).includes(page.accessToken), false);
  subscribe = true;
  assert.equal((await connectPage("workspace-a", "facebook", page)).success, true);

  const routes = readFileSync("server/routes.ts", "utf8");
  assert.ok(routes.indexOf("if (!result.success)", routes.indexOf('app.post("/api/integrations/meta/connect-page"')) <
    routes.indexOf("await storage.saveFacebookOAuthConnection"));
  const storage = readFileSync("server/storage.ts", "utf8");
  const save = storage.slice(storage.indexOf("  async saveFacebookOAuthConnection"), storage.indexOf("  async upsertChannelSetting"));
  assert.match(save, /db\.transaction/);
  assert.match(save, /if \(conflict\) return false/);
  assert.match(save, /tx\.update\(channelSettings\)/);
  assert.match(save, /tx\.update\(integrations\)/);
});

test("discovery and reauthorization messages exist in English, Spanish and Hebrew", () => {
  for (const locale of [en, es, he]) {
    for (const key of Object.keys(en.integrationSettings.facebookDiscovery) as Array<keyof typeof en.integrationSettings.facebookDiscovery>) {
      assert.ok(locale.integrationSettings.facebookDiscovery[key]);
    }
  }
  assert.match(readFileSync("client/src/components/ConnectMetaFbIgWizard.tsx", "utf8"), /dir=\{i18n\.dir\(\)\}/);
});
