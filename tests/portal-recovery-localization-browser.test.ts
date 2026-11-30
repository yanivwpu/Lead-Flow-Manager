import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import he from "../client/src/locales/he.json";
import es from "../client/src/locales/es.json";

test("Partner and sales recovery preserve canonical actions across locales", { timeout: 120_000 }, async (t) => {
  if (process.env.PORTAL_LOCALE_BROWSER_TEST !== "1") return t.skip("Set PORTAL_LOCALE_BROWSER_TEST=1 to run Chromium");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH, headless: true });
  t.after(() => browser.close());

  const result = await build({
    stdin: {
      loader: "tsx", resolveDir: process.cwd(), contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
        import { CookieConsentRoot } from "./client/src/components/CookieConsentRoot";
        import { COOKIE_CONSENT_STORAGE_KEY } from "./client/src/lib/cookieConsent";
        import { PartnerForgotPassword, SalesForgotPassword } from "./client/src/pages/PortalForgotPassword";
        import { PartnerResetPassword, SalesResetPassword } from "./client/src/pages/PortalResetPassword";
        import { LanguageSelector } from "./client/src/components/LanguageSelector";
        import { changeLanguage } from "./client/src/lib/i18n";
        import { Toaster } from "./client/src/components/ui/toaster";
        const queryClient = new QueryClient({ defaultOptions: { queries: {
          retry: false,
          queryFn: async ({ queryKey }) => (await fetch(queryKey[0])).json(),
        } } });
        window.fixtureConsent = () => JSON.parse(localStorage.getItem(COOKIE_CONSENT_STORAGE_KEY) || "null");
        if (location.pathname === "/cookies") localStorage.removeItem(COOKIE_CONSENT_STORAGE_KEY);
        changeLanguage(new URL(location.href).searchParams.get("locale")).then(() =>
          createRoot(document.getElementById("root")).render(
            <QueryClientProvider client={queryClient}>
              {location.pathname === "/cookies" ? <CookieConsentRoot><div /></CookieConsentRoot> : location.pathname.startsWith("/partner")
                ? location.pathname.endsWith("forgot-password") ? <PartnerForgotPassword /> : <PartnerResetPassword />
                : location.pathname.endsWith("forgot-password") ? <SalesForgotPassword /> : <SalesResetPassword />}
              <Toaster />
            </QueryClientProvider>,
          )
        );
      `,
    },
    plugins: [{
      name: "fixture-session",
      setup(builder) {
        builder.onResolve({ filter: /auth-context$/ }, () => ({ path: "session", namespace: "fixture" }));
        builder.onResolve({ filter: /subscription-context$/ }, () => ({ path: "subscription", namespace: "fixture" }));
        builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({
          contents: args.path === "subscription" ? "export const useSubscription = () => ({ data: {} });"
            : 'export const useAuth = () => ({ user: null, sessionAligned: true });',
        }));
      },
    }],
    bundle: true, write: false, platform: "browser", jsx: "automatic", alias: { "@": "./client/src", "@shared": "./shared" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": "{}" }, loader: { ".css": "empty" },
  });
  const { compile } = await import("@tailwindcss/node");
  const { Scanner } = await import("@tailwindcss/oxide");
  const tailwind = await compile('@import "tailwindcss";', { base: process.cwd(), onDependency() {} });
  const css = tailwind.build(new Scanner({ sources: [] }).scanFiles([
    "pages/PortalForgotPassword", "pages/PortalResetPassword", "components/CookieConsentRoot", "components/LanguageSelector",
    "components/ui/button", "components/ui/input", "components/ui/dialog", "components/ui/switch",
    "components/ui/dropdown-menu",
  ].map(name => ({ content: readFileSync(`client/src/${name}.tsx`, "utf8"), extension: "tsx" }))));

  const origin = "https://portal.fixture.test";
  const email = "recipient@example.invalid";
  const password = "Fixture123456";
  for (const width of [390, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const requests: unknown[] = [];
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (req.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      if (url.pathname === "/api/geo") return route.fulfill({ json: { country: "DE" } });
      if (req.method() !== "GET") requests.push({ path: url.pathname, body: req.postDataJSON() });
      return route.fulfill({ json: { message: "Fixture server message" } });
    });
    async function load(path: string, locale: string) {
      await page.goto(`${origin}${path}?locale=${locale}&token=fixture-token`);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: result.outputFiles[0].text });
    }
    for (const [locale, dict] of Object.entries({ en, he, es })) {
      await load("/cookies", locale);
      const consentBanner = page.getByRole("region", { name: dict.cookieNotice.label });
      await consentBanner.getByRole("button", { name: dict.cookieNotice.manage }).click();
      const preferences = page.getByRole("dialog", { name: dict.cookieNotice.preferences });
      assert.equal(await preferences.getAttribute("dir"), locale === "he" ? "rtl" : "ltr");
      await preferences.getByRole("button", { name: dict.cookieNotice.save }).click();
      const consent = await page.evaluate(() => (window as unknown as { fixtureConsent: () => Record<string, unknown> }).fixtureConsent());
      assert.equal(consent.analytics, false);
      assert.equal(consent.basis, "explicit");

      for (const kind of ["partner", "sales"] as const) {
        const before = requests.length;
        await load(`/${kind}-portal/forgot-password`, locale);
        await page.getByRole("heading", { name: dict.portalRecovery[kind] }).waitFor();
        await page.getByTestId("portal-forgot-email").fill(email);
        const alternate = ({ en: "he", he: "es", es: "en" } as const)[locale as "en" | "he" | "es"];
        await page.getByTestId("language-selector").click();
        await page.getByTestId(`language-option-${alternate}`).click();
        await page.getByRole("heading", { name: ({ en, he, es })[alternate].portalRecovery[kind] }).waitFor();
        assert.equal(await page.getByTestId("portal-forgot-email").inputValue(), email);
        await page.waitForFunction(lang => document.documentElement.lang === lang, alternate);
        assert.equal(await page.evaluate(() => document.documentElement.dir), alternate === "he" ? "rtl" : "ltr");
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        assert.equal(requests.length, before);
        await page.getByTestId("portal-forgot-submit").click();
        await page.getByTestId("portal-forgot-success").getByText(({ en, he, es })[alternate].portalRecovery[`${kind}Sent`]).waitFor();

        await load(`/${kind}-portal/reset-password`, locale);
        await page.getByTestId("portal-reset-password").fill(password);
        await page.getByTestId("portal-reset-confirm").fill(password);
        await page.getByTestId("portal-reset-submit").click();
        await page.getByTestId("portal-reset-success").getByText(dict.portalRecovery.updatedHelp).waitFor();
        assert.deepEqual(requests.slice(before), [
          { path: `/api/${kind}-portal/forgot-password`, body: { email } },
          { path: `/api/${kind}-portal/reset-password`, body: { password, confirmPassword: password, token: "fixture-token" } },
        ]);
      }
    }
    await page.close();
  }
});
