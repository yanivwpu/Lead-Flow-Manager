import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { createServer, type ServerResponse, type IncomingMessage } from "node:http";
import { buildMetaOAuthUrl, exchangeCodeForToken, exchangeForLongLivedToken } from "../server/metaOAuth";
import { discoverFacebookPages } from "../server/facebookPageDiscovery";
import { metaPageDisplay } from "../server/metaOAuthSession";

const origin = new URL(process.env.QA_PICKER_ORIGIN ?? "http://127.0.0.1:8080").origin;
const callbackPath = "/api/integrations/facebook/callback";
const callback = origin + callbackPath;
const accessKey = process.env.QA_TEST_ACCESS_KEY ?? "";
const configured = accessKey.length >= 32 && !!process.env.META_APP_ID && !!process.env.META_APP_SECRET;
const ttl = 12 * 60_000;
const cookieName = "__Host-pr480qa";

type Report = Awaited<ReturnType<typeof discoverFacebookPages>>;
type Batch = { status: number; hasNext: boolean | null; valid: boolean };
type Result = { issues: Report["issues"]; permissionAudit: Report["permissionAudit"]; pages: ReturnType<typeof metaPageDisplay>[]; batches: Batch[] };
type Attempt = { expires: number; state?: string; result?: Result };
const sessions = new Map<string, Attempt>();
const trace = new AsyncLocalStorage<Batch[]>();
const fetchGraph = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const evidence = trace.getStore();
  const url = new URL(input instanceof Request ? input.url : String(input));
  const accounts = evidence && url.origin === "https://graph.facebook.com" && url.pathname.endsWith("/me/accounts");
  if (!accounts) return fetchGraph(input, init);
  try {
    const response = await fetchGraph(input, init);
    const body = await response.clone().json().catch(() => null);
    evidence.push({
      status: response.status,
      valid: response.ok && Array.isArray(body?.data) && !body.error,
      hasNext: body ? Boolean(body.paging?.next) : null,
    });
    return response;
  } catch {
    evidence.push({ status: 0, valid: false, hasNext: null });
    throw new Error("Graph request failed");
  }
};

const escape = (value: unknown) => String(value).replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const nonce = () => randomBytes(32).toString("base64url");
const digest = (value: string) => createHash("sha256").update(value).digest();
function html(res: ServerResponse, message: string, status = 200) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Facebook Page discovery QA</title><main><h1>Facebook Page discovery QA</h1>${message}</main></html>`);
}
function redirect(res: ServerResponse, to: string) {
  res.writeHead(303, { Location: to });
  res.end();
}
async function form(req: IncomingMessage) {
  let body = "";
  for await (const chunk of req) {
    body += chunk.toString();
    if (Buffer.byteLength(body) > 2048) throw new Error("Invalid form");
  }
  return new URLSearchParams(body);
}
const action = (path: string, label: string) =>
  `<form action="${path}" method="post"><button>${label}</button></form>`;

const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://www.facebook.com");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  try {
    const url = new URL(req.url ?? "/", origin);
    if (req.method === "GET" && url.pathname === "/health") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      return res.end("qa-picker");
    }
    // Browsers can send Origin: null on a navigational POST from a
    // no-referrer document. Only the clean form page needs same-origin policy.
    if (req.method === "GET" && url.pathname === "/") {
      res.setHeader("Referrer-Policy", "same-origin");
    }
    if (req.method === "POST" && req.headers.origin !== origin) {
      if (url.pathname === "/unlock") {
        const supplied = req.headers.origin;
        console.info("QA unlock origin rejected", {
          origin: supplied === undefined ? "missing" : supplied === "null" ? "null" : "mismatch",
          externalHostMatches: req.headers.host === new URL(origin).host,
          forwardedHostMatches: req.headers["x-forwarded-host"] === new URL(origin).host,
          proxyUsesHttps: req.headers["x-forwarded-proto"] === "https",
          sameOriginFetch: req.headers["sec-fetch-site"] === "same-origin",
        });
      }
      return html(res, "<p>Forbidden.</p>", 403);
    }
    if (!configured) return html(res, "<p>Awaiting secure QA configuration.</p>", 503);
    const cookie = (req.headers.cookie ?? "").split(";").map(part => part.trim()).find(part => part.startsWith(cookieName + "="));
    const sessionId = cookie?.slice(cookieName.length + 1);
    const attempt = sessionId ? sessions.get(sessionId) : undefined;
    if (req.method === "POST" && url.pathname === "/unlock") {
      const entered = (await form(req)).get("key") ?? "";
      if (!timingSafeEqual(digest(entered), digest(accessKey))) return html(res, "<p>Access denied.</p>", 403);
      for (const [id, session] of sessions) if (session.expires <= Date.now()) sessions.delete(id);
      if (sessions.size >= 100) return html(res, "<p>Try again after the active sessions expire.</p>", 503);
      const id = nonce();
      sessions.set(id, { expires: Date.now() + ttl });
      res.setHeader("Set-Cookie", `${cookieName}=${id}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=720`);
      return redirect(res, "/");
    }
    if (!attempt || attempt.expires <= Date.now()) {
      if (req.method !== "GET" || url.pathname !== "/") return html(res, "<p>Open the QA start page and unlock a new session.</p>", 403);
      return html(res, '<form action="/unlock" method="post"><label>QA access key <input type="password" name="key" autocomplete="off" required></label><button>Unlock</button></form>');
    }
    if (req.method === "POST" && (url.pathname === "/authorize" || url.pathname === "/reauthorize")) {
      attempt.state = nonce() + ":facebook";
      delete attempt.result;
      return redirect(res, buildMetaOAuthUrl(attempt.state, callback, "facebook", url.pathname === "/reauthorize"));
    }
    if (req.method === "GET" && url.pathname === callbackPath) {
      const state = url.searchParams.get("state");
      const code = url.searchParams.get("code");
      if (!attempt.state || state !== attempt.state) return redirect(res, "/?result=expired");
      delete attempt.state;
      if (!code) return redirect(res, "/?result=denied");
      try {
        const token = await exchangeForLongLivedToken(await exchangeCodeForToken(code, callback));
        const batches: Batch[] = [];
        const report = await trace.run(batches, () => discoverFacebookPages(token));
        attempt.result = {
          pages: report.pages.map(metaPageDisplay),
          issues: report.issues,
          permissionAudit: report.permissionAudit,
          batches,
        };
      } catch {
        return redirect(res, "/?result=failed");
      }
      return redirect(res, "/");
    }
    if (req.method === "GET" && url.pathname === "/") {
      const result = attempt.result;
      if (!result) return html(res, `<p>Authorize with the intended Facebook profile. This test ends at Page discovery.</p>${
        url.searchParams.has("result") ? "<p>The authorization did not complete. Retry or explicitly re-request permissions.</p>" : ""
      }${action("/authorize", "Authorize with Facebook")}${action("/reauthorize", "Re-request declined permissions")}`);
      const { permissionAudit, batches, issues, pages } = result;
      const complete = batches.length > 0 && batches.every(batch => batch.valid) && batches.at(-1)?.hasNext === false;
      const targetFound = pages.some(page => page.name.trim().toLowerCase() === "360 home makeovers");
      return html(res, `<p>business_management on the actual token: <strong>${permissionAudit ? (permissionAudit.businessManagementOnToken ? "present" : "missing") : "unverified"}</strong></p>
        <p>Meta permissions endpoint: <strong>${escape(permissionAudit?.businessManagementStatus ?? "unverified")}</strong></p>
        <p>Accounts responses: ${batches.length}. Terminal response without a next page: <strong>${complete ? "yes" : "unverified"}</strong>.</p>
        <p>Discovery issues: ${escape(issues.join(", ") || "none")}.</p>
        <p>360 Home Makeovers: <strong>${targetFound ? "appeared" : "did not appear in the results"}</strong>.</p>
        <h2>Page picker results</h2><ul>${pages.map(page => `<li>${escape(page.name)} (${escape(page.id)})</li>`).join("")}</ul>`);
    }
    return html(res, "<p>This route is unavailable in picker-only QA.</p>", 404);
  } catch {
    return html(res, "<p>The QA request could not be completed.</p>", 400);
  }
});
server.listen(Number(process.env.PORT || 8080), "0.0.0.0");

// Use an inert query value to check whether the QA ingress includes query
// strings in request logs before anyone sends an actual OAuth callback.
if (process.env.RAILWAY_ENVIRONMENT_NAME === "qa") {
  const probe = setTimeout(() => {
    const url = new URL("/health", origin);
    url.searchParams.set("code", "pr480_inert_query_probe");
    void fetch(url, { redirect: "error", signal: AbortSignal.timeout(8000) })
      .then(response => console.info("QA ingress probe", { status: response.status }))
      .catch(() => console.info("QA ingress probe unavailable"));
    // These synthetic requests never use the real QA key. Classify only which
    // guard replied and whether Railway preserved the null Origin header.
    if (configured) {
      for (const probeOrigin of [origin, "null"]) {
        void fetch(new URL("/unlock", origin), {
          method: "POST",
          headers: { Origin: probeOrigin },
          body: new URLSearchParams({ key: nonce() }),
          redirect: "error",
          signal: AbortSignal.timeout(8000),
        }).then(async response => {
          const body = await response.text();
          console.info("QA unlock ingress check", {
            test: probeOrigin === origin ? "configured-origin" : "null-origin",
            status: response.status,
            reachedAccessKeyCheck: body.includes("Access denied."),
            blockedAtOriginCheck: body.includes("Forbidden."),
          });
        }).catch(() => console.info("QA unlock ingress check unavailable"));
      }
    }
  }, 12_000);
  probe.unref();
}
