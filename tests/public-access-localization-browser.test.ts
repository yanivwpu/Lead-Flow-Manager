import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import he from "../client/src/locales/he.json";
import es from "../client/src/locales/es.json";

test("Public recovery and legal pages preserve actions, clause structure and links", { timeout: 120_000 }, async (t) => {
  if (process.env.PUBLIC_LOCALE_BROWSER_TEST !== "1") return t.skip("Set PUBLIC_LOCALE_BROWSER_TEST=1 to run Chromium");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH, headless: true });
  t.after(() => browser.close());

  const result = await build({
    stdin: {
      loader: "tsx", resolveDir: process.cwd(), contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
        import { ResetPassword } from "./client/src/pages/ResetPassword";
        import { DataDeletion } from "./client/src/pages/DataDeletion";
        import { Unsubscribe } from "./client/src/pages/Unsubscribe";
        import { LanguageSelector } from "./client/src/components/LanguageSelector";
        import { changeLanguage } from "./client/src/lib/i18n";
        import { Toaster } from "./client/src/components/ui/toaster";
        const queryClient = new QueryClient({ defaultOptions: { queries: {
          retry: false,
          queryFn: async ({ queryKey }) => (await fetch(queryKey[0])).json(),
        } } });
        changeLanguage(new URL(location.href).searchParams.get("locale")).then(() =>
          createRoot(document.getElementById("root")).render(
            <QueryClientProvider client={queryClient}>
              {location.pathname === "/data-deletion" ? <DataDeletion /> : location.pathname === "/unsubscribe" ? <Unsubscribe /> : <ResetPassword />}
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
    "pages/ResetPassword", "pages/DataDeletion", "pages/Unsubscribe", "components/LanguageSelector",
    "components/ui/button", "components/ui/input", "components/ui/dialog", "components/ui/switch",
    "components/ui/dropdown-menu",
  ].map(name => ({ content: readFileSync(`client/src/${name}.tsx`, "utf8"), extension: "tsx" }))));

  const origin = "https://public.fixture.test";
  const password = "Fixture123";
  const requests: unknown[] = [];
  for (const width of [390, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (req.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      if (url.pathname === "/api/auth/reset-password" && req.method() === "POST") {
        requests.push(req.postDataJSON());
        return route.fulfill({ status: 400, json: { error: "Reset token has expired" } });
      }
      if (req.method() !== "GET") requests.push(url.pathname);
      return route.fulfill({ status: 404 });
    });
    async function load(path: string, locale: string) {
      await page.goto(`${origin}${path}?locale=${locale}&token=fixture-token`);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: result.outputFiles[0].text });
    }
    for (const [locale, dict] of Object.entries({ en, he, es })) {
      const before = requests.length;
      await load("/data-deletion", locale);
      await page.getByRole("heading", { name: dict.publicLegal.deleteTitle, exact: true }).waitFor();
      const body = page.locator(".prose");
      assert.equal(await body.locator("h2").count(), 3);
      assert.equal(await body.locator("p").count(), 7);
      assert.deepEqual(await body.locator("a[href]").evaluateAll(links => links.map(link => link.getAttribute("href"))), [
        "mailto:support@whachatcrm.com", "/privacy-policy", "mailto:support@whachatcrm.com", "/privacy-policy", "mailto:support@whachatcrm.com",
      ]);
      await body.getByText("Data deletion request", { exact: true }).waitFor();
      assert.equal(await page.locator('link[rel=canonical]').getAttribute("href"), "https://www.whachatcrm.com/data-deletion");

      await load("/unsubscribe", locale);
      await page.getByRole("heading", { name: dict.publicLegal.emailTitle, exact: true }).waitFor();
      assert.equal(await body.locator("p").count(), 3);
      assert.deepEqual(await body.locator("a[href]").evaluateAll(links => links.map(link => link.getAttribute("href"))), [
        "mailto:support@whachatcrm.com?subject=Unsubscribe%20from%20marketing", "/privacy-policy",
      ]);
      await body.getByText("Unsubscribe", { exact: true }).waitFor();

      await load("/reset-password", locale);
      await page.getByTestId("input-new-password").fill(password);
      await page.getByTestId("input-confirm-password").fill(password);
      const alternate = ({ en: "he", he: "es", es: "en" } as const)[locale as "en" | "he" | "es"];
      const next = { en, he, es }[alternate];
      await page.getByTestId("language-selector").click();
      await page.getByTestId(`language-option-${alternate}`).click();
      await page.getByRole("heading", { name: next.auth.resetPassword }).waitFor();
      assert.equal(await page.getByTestId("input-new-password").inputValue(), password);
      assert.equal(await page.evaluate(() => document.documentElement.dir), alternate === "he" ? "rtl" : "ltr");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      assert.equal(requests.length, before);
      await page.getByTestId("button-reset-password").click();
      await page.getByText(next.publicAccess.expiredToken, { exact: true }).first().waitFor();
      assert.deepEqual(requests.slice(before), [{ token: "fixture-token", password }]);
    }
    await page.close();
  }
});
