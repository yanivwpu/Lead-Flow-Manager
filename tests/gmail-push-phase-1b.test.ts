/**
 * Native Email Phase 1B — Gmail push + watch + coalescing unit tests (no live Gmail).
 * Run: npx tsx tests/gmail-push-phase-1b.test.ts
 */
import assert from "node:assert/strict";
import {
  EMAIL_POLL_FALLBACK_INTERVAL_MS,
  preferNewerHistoryId,
  resolveGmailPubSubConfig,
} from "../server/emailChannel/gmailPushConfig";
import { assertPubSubJwtClaims } from "../server/emailChannel/gmailPubSubAuth";
import { shouldRenewGmailWatch } from "../server/emailChannel/gmailWatch";
import { resolveEmailSyncMode } from "../server/emailChannel/oauth";
import { GmailEmailProvider } from "../server/emailChannel/gmailProvider";
import { GMAIL_MODIFY_SCOPE, GMAIL_OAUTH_SCOPES, hasGmailSendPermission } from "../shared/emailChannel";

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`✓ ${name}`))
    .catch((err) => {
      console.error(`✗ ${name}`);
      throw err;
    });
}

async function main() {
  await run("Gmail requests only modify for mailbox access and keeps legacy grants usable", () => {
    assert.deepEqual(GMAIL_OAUTH_SCOPES, ["openid", "email", "profile", GMAIL_MODIFY_SCOPE]);
    assert.equal(hasGmailSendPermission(GMAIL_MODIFY_SCOPE), true);
    assert.equal(hasGmailSendPermission("openid,https://www.googleapis.com/auth/gmail.send"), true);
    assert.equal(hasGmailSendPermission("https://www.googleapis.com/auth/gmail.readonly"), false);
    assert.equal(hasGmailSendPermission(GMAIL_MODIFY_SCOPE + ".other"), false);
    assert.equal(hasGmailSendPermission(null), false);
  });

  await run("fresh OAuth and refresh use only the consolidated Gmail grant", async () => {
    const originalFetch = globalThis.fetch;
    const oldId = process.env.GMAIL_CLIENT_ID;
    const oldSecret = process.env.GMAIL_CLIENT_SECRET;
    process.env.GMAIL_CLIENT_ID = "isolated-client";
    process.env.GMAIL_CLIENT_SECRET = "isolated-secret";
    const provider = new GmailEmailProvider();
    let scope = GMAIL_MODIFY_SCOPE as string;
    let profileCalls = 0;
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname === "oauth2.googleapis.com" && url.pathname === "/token") {
        const isRefresh = new URLSearchParams(String(init?.body)).get("grant_type") === "refresh_token";
        return Response.json({
          access_token: isRefresh ? "fresh-refreshed" : "fresh-access",
          refresh_token: "fresh-refresh",
          scope,
        });
      }
      assert.match(url.hostname, /^(gmail|openidconnect)\.googleapis\.com$/);
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer fresh-access");
      if (url.pathname.endsWith("/profile")) {
        profileCalls++;
        return Response.json({ emailAddress: "fixture@example.test", historyId: "123" });
      }
      assert.equal(url.pathname, "/v1/userinfo");
      return Response.json({ name: "Fixture" });
    };
    try {
      const redirectUri = "https://qa.example.test/api/integrations/email/gmail/callback";
      const params = new URL(provider.getAuthorizationUrl({
        state: "fixture-state", redirectUri, codeChallenge: "fixture-pkce",
      })).searchParams;
      assert.equal(params.get("scope"), GMAIL_OAUTH_SCOPES.join(" "));
      assert.equal(params.get("include_granted_scopes"), null);
      assert.equal(params.get("code_challenge_method"), "S256");
      const token = await provider.exchangeAuthorizationCode({ code: "fixture-code", redirectUri });
      assert.equal(token.scopes, GMAIL_MODIFY_SCOPE);
      assert.equal(token.emailAddress, "fixture@example.test");
      const refreshed = await provider.refreshAccessToken("fresh-refresh");
      assert.equal(refreshed.scopes, GMAIL_MODIFY_SCOPE);
      assert.equal(refreshed.accessToken, "fresh-refreshed");

      scope = "https://www.googleapis.com/auth/gmail.readonly";
      await assert.rejects(provider.exchangeAuthorizationCode({ code: "partial-code", redirectUri }), /permission was not granted/);
      assert.equal(profileCalls, 1, "A partial grant must be rejected before fetching mailbox data");
    } finally {
      globalThis.fetch = originalFetch;
      if (oldId === undefined) delete process.env.GMAIL_CLIENT_ID;
      else process.env.GMAIL_CLIENT_ID = oldId;
      if (oldSecret === undefined) delete process.env.GMAIL_CLIENT_SECRET;
      else process.env.GMAIL_CLIENT_SECRET = oldSecret;
    }
  });

  await run("the simulated modify-only token reaches Gmail history, attachment, send, reply, and Trash", async () => {
    const provider = new GmailEmailProvider();
    const accessToken = "modify-only-fixture";
    const originalFetch = globalThis.fetch;
    const sendThreads: Array<string | undefined> = [];
    const replies = new Map([
      ["/history", { historyId: "124", history: [{ messagesAdded: [{ message: { id: "inbound" } }] }] }],
      ["/messages/inbound/attachments/attachment", { data: Buffer.from("attachment content").toString("base64url") }],
      ["/messages/inbound/trash", {}],
    ]);
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://gmail.googleapis.com");
      assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${accessToken}`);
      const endpoint = url.pathname.replace(/^\/gmail\/v1\/users\/me/, "");
      if (endpoint === "/messages/send") {
        assert.equal(init?.method, "POST");
        const body = JSON.parse(String(init?.body)) as { raw: string; threadId?: string };
        assert.match(Buffer.from(body.raw, "base64url").toString(), /authorized internal fixture/);
        sendThreads.push(body.threadId);
        return Response.json({ id: "outbound", threadId: body.threadId || "new-thread" });
      }
      if (endpoint.endsWith("/trash")) assert.equal(init?.method, "POST");
      assert.ok(replies.has(endpoint), endpoint);
      return Response.json(replies.get(endpoint));
    };
    try {
      const history = await provider.historyList({ accessToken, startHistoryId: "123" });
      assert.deepEqual(history.messageIds, ["inbound"]);
      const attachment = await provider.getAttachment({
        accessToken, providerMessageId: "inbound", providerAttachmentId: "attachment",
      });
      assert.equal(attachment?.data.toString(), "attachment content");
      const mail = {
        accessToken,
        from: "owner@example.test",
        textBody: "authorized internal fixture",
        payload: { mailboxId: "fixture-mailbox", to: ["recipient@example.test"], subject: "Fixture" },
      };
      assert.equal((await provider.sendNewEmail(mail)).success, true);
      assert.equal((await provider.replyToThread({ ...mail, threadId: "existing-thread" })).success, true);
      assert.deepEqual(sendThreads, [undefined, "existing-thread"]);
      assert.equal((await provider.trashMessage({ accessToken, providerMessageId: "inbound" })).success, true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await run("missing GMAIL_PUBSUB_TOPIC → not configured (app still boots / polling ok)", () => {
    const prev = process.env.GMAIL_PUBSUB_TOPIC;
    delete process.env.GMAIL_PUBSUB_TOPIC;
    const cfg = resolveGmailPubSubConfig();
    assert.equal(cfg.configured, false);
    if (prev !== undefined) process.env.GMAIL_PUBSUB_TOPIC = prev;
  });

  await run("valid Pub/Sub env resolves FQ topic + audience + SA", () => {
    process.env.GMAIL_PUBSUB_TOPIC = "projects/demo-proj/topics/gmail-mailbox-updates";
    process.env.GMAIL_PUBSUB_AUDIENCE = "https://app.whachatcrm.com/api/webhooks/gmail/pubsub";
    process.env.GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT = "whachatcrm-gmail-push@demo-proj.iam.gserviceaccount.com";
    const cfg = resolveGmailPubSubConfig();
    assert.equal(cfg.configured, true);
    if (cfg.configured) {
      assert.equal(cfg.topicName, "projects/demo-proj/topics/gmail-mailbox-updates");
      assert.match(cfg.audience, /\/api\/webhooks\/gmail\/pubsub$/);
    }
  });

  await run("users.watch request uses topicName + Bearer access token", async () => {
    const provider = new GmailEmailProvider();
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(
        JSON.stringify({ historyId: "999001", expiration: String(Date.now() + 7 * 86400_000) }),
        { status: 200 },
      );
    }) as typeof fetch;

    try {
      const result = await provider.watchMailbox({
        accessToken: "ya29.test-token",
        topicName: "projects/demo-proj/topics/gmail-mailbox-updates",
      });
      assert.equal(result.historyId, "999001");
      assert.ok(result.expiration instanceof Date);
      assert.equal(calls.length, 1);
      assert.match(calls[0].url, /\/gmail\/v1\/users\/me\/watch$/);
      assert.equal((calls[0].init?.headers as Record<string, string>).Authorization, "Bearer ya29.test-token");
      const body = JSON.parse(String(calls[0].init?.body || "{}"));
      assert.equal(body.topicName, "projects/demo-proj/topics/gmail-mailbox-updates");
    } finally {
      globalThis.fetch = original;
    }
  });

  await run("active non-expiring watch → no renew needed", () => {
    const far = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
    assert.equal(shouldRenewGmailWatch(far), false);
  });

  await run("watch nearing expiration / missing → renew", () => {
    assert.equal(shouldRenewGmailWatch(null), true);
    const soon = new Date(Date.now() + 12 * 60 * 60 * 1000);
    assert.equal(shouldRenewGmailWatch(soon), true);
  });

  await run("out-of-order notification historyId never moves backward", () => {
    assert.equal(preferNewerHistoryId("100", "90"), "100");
    assert.equal(preferNewerHistoryId("100", "110"), "110");
    assert.equal(preferNewerHistoryId(null, "50"), "50");
    assert.equal(preferNewerHistoryId("50", null), "50");
  });

  await run("Pub/Sub JWT claims: missing issuer / wrong audience / wrong SA rejected", () => {
    const audience = "https://app.whachatcrm.com/api/webhooks/gmail/pubsub";
    const sa = "whachatcrm-gmail-push@demo.iam.gserviceaccount.com";
    assert.equal(
      assertPubSubJwtClaims({
        payload: { iss: "evil", email: sa, aud: audience },
        audience,
        pushServiceAccount: sa,
      }).ok,
      false,
    );
    assert.equal(
      assertPubSubJwtClaims({
        payload: { iss: "https://accounts.google.com", email: sa, aud: "https://other" },
        audience,
        pushServiceAccount: sa,
      }).ok,
      false,
    );
    const wrongSa = assertPubSubJwtClaims({
      payload: {
        iss: "https://accounts.google.com",
        email: "other@demo.iam.gserviceaccount.com",
        aud: audience,
      },
      audience,
      pushServiceAccount: sa,
    });
    assert.equal(wrongSa.ok, false);
    if (!wrongSa.ok) assert.equal(wrongSa.reason, "wrong_service_account");
  });

  await run("Pub/Sub JWT claims: valid issuer+audience+SA accepted", () => {
    const audience = "https://app.whachatcrm.com/api/webhooks/gmail/pubsub";
    const sa = "whachatcrm-gmail-push@demo.iam.gserviceaccount.com";
    const ok = assertPubSubJwtClaims({
      payload: { iss: "https://accounts.google.com", email: sa, aud: audience, email_verified: true },
      audience,
      pushServiceAccount: sa,
    });
    assert.equal(ok.ok, true);
  });

  await run("invalid base64/json payload decode fails safely", () => {
    assert.throws(() => JSON.parse(Buffer.from("%%%", "base64").toString("utf8")));
    const good = JSON.parse(
      Buffer.from(JSON.stringify({ emailAddress: "a@b.com", historyId: "1" }), "utf8").toString(
        "utf8",
      ),
    );
    assert.equal(good.emailAddress, "a@b.com");
  });

  await run("Settings sync mode: active watch → realtime; else polling fallback", () => {
    const rt = resolveEmailSyncMode({
      gmailWatchStatus: "active",
      gmailWatchExpiration: new Date(Date.now() + 86400_000),
    });
    assert.equal(rt.syncMode, "realtime");
    assert.match(rt.syncModeLabel, /Near-real-time/i);

    const poll = resolveEmailSyncMode({
      gmailWatchStatus: "error",
      gmailWatchExpiration: null,
    });
    assert.equal(poll.syncMode, "polling_fallback");
    assert.match(poll.syncModeLabel, /Polling fallback/i);

    const unset = resolveEmailSyncMode({
      gmailWatchStatus: "not_configured",
      gmailWatchExpiration: null,
    });
    assert.equal(unset.syncMode, "polling_fallback");
  });

  await run("polling fallback uses elapsed-time interval (not exact UTC minute)", () => {
    assert.ok(EMAIL_POLL_FALLBACK_INTERVAL_MS >= 5 * 60 * 1000);
    // Default Phase 1B: 10 minutes
    assert.equal(EMAIL_POLL_FALLBACK_INTERVAL_MS, 10 * 60 * 1000);
  });

  await run("auth without bearer returns 401 category", async () => {
    process.env.GMAIL_PUBSUB_TOPIC = "projects/demo-proj/topics/gmail-mailbox-updates";
    process.env.GMAIL_PUBSUB_AUDIENCE = "https://app.whachatcrm.com/api/webhooks/gmail/pubsub";
    process.env.GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT = "whachatcrm-gmail-push@demo-proj.iam.gserviceaccount.com";
    const { authenticateGmailPubSubRequest } = await import("../server/emailChannel/gmailPubSubAuth");
    const missing = await authenticateGmailPubSubRequest(undefined);
    assert.equal(missing.ok, false);
    if (!missing.ok) {
      assert.equal(missing.status, 401);
      assert.equal(missing.reason, "missing_bearer");
    }
    const badJwt = await authenticateGmailPubSubRequest("Bearer not.a.jwt");
    assert.equal(badJwt.ok, false);
    if (!badJwt.ok) assert.equal(badJwt.status, 401);
  });

  console.log("\nAll Gmail Phase 1B unit tests passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
