import test from "node:test";
import assert from "node:assert/strict";
import {
  instagramAuthUrl,
  instagramEnabled,
  exchangeInstagram,
  directProfile,
  refreshInstagram,
  directSubscription,
} from "../server/instagramDirectApi";
import { isInstagramConnectedInAnotherWorkspace } from "../shared/instagramWorkspaceOwnership";
process.env.INSTAGRAM_APP_ID = "42";
process.env.INSTAGRAM_APP_SECRET = "synthetic-secret";
process.env.APP_URL = "https://example.invalid";
test("no direct authorization by default or with a shared app ID", () => {
  delete process.env.INSTAGRAM_DIRECT_LOGIN_ENABLED;
  assert.equal(instagramEnabled(), false);
  assert.throws(() => instagramAuthUrl("nonce"));
  process.env.INSTAGRAM_DIRECT_LOGIN_ENABLED = "true";
  process.env.META_APP_ID = "42";
  assert.equal(instagramEnabled(), false);
  process.env.META_APP_ID = "43";
  const url = new URL(instagramAuthUrl("nonce"));
  assert.equal(url.origin, "https://www.instagram.com");
  assert.equal(url.searchParams.get("state"), "nonce");
  assert.equal(
    url.searchParams.get("scope"),
    "instagram_business_basic,instagram_business_manage_messages",
  );
  assert.ok(!url.href.includes("synthetic-secret"));
});
for (const type of ["BUSINESS", "MEDIA_CREATOR"])
  test(
    type + " can use direct OAuth, read-back and refresh without a Page",
    async (t) => {
      let install = false;
      t.mock.method(
        globalThis,
        "fetch",
        async (input: string, options: RequestInit) => {
          const url = new URL(input);
          if (url.host === "api.instagram.com") {
            assert.equal((options.body as FormData).get("code"), "code");
            return Response.json({
              user_id: "123",
              access_token: "short",
              permissions: [
                "instagram_business_basic",
                "instagram_business_manage_messages",
              ],
            });
          }
          assert.equal(url.host, "graph.instagram.com");
          if (url.pathname.endsWith("access_token"))
            return Response.json({ access_token: "long", expires_in: 5184000 });
          assert.equal(
            new Headers(options.headers).get("Authorization"),
            "Bearer long",
          );
          if (url.pathname.endsWith("/me"))
            return Response.json({
              id: "321",
              user_id: "123",
              username: "fixture",
              account_type: type,
            });
          assert.ok(url.pathname.endsWith("/321/subscribed_apps"));
          if (options.method === "POST") {
            install = true;
            return Response.json({ success: true });
          }
          return Response.json({
            data: install
              ? [{ id: "42", subscribed_fields: ["messages"] }]
              : [],
          });
        },
      );
      const data = await exchangeInstagram("code");
      assert.equal(data.instagramAccountId, "123");
      assert.equal(data.accessToken, "long");
      await assert.rejects(directSubscription(data), /subscription/);
      await directSubscription(data, true);
      assert.equal((await refreshInstagram("long")).accessToken, "long");
      const row = {
        userId: "a",
        channel: "instagram",
        isConnected: true,
        config: data,
      };
      for (const id of ["123", "321"])
        assert.ok(
          isInstagramConnectedInAnotherWorkspace([row], "b", {
            instagramAccountId: id,
          }),
        );
      assert.ok(!isInstagramConnectedInAnotherWorkspace([row], "a", data));
    },
  );
test("deny personal accounts and partial grants", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      account_type: "PERSONAL",
      permissions: ["instagram_business_basic"],
    }),
  );
  await assert.rejects(directProfile("token"), /professional/);
  await assert.rejects(exchangeInstagram("code"), /permissions/);
});
