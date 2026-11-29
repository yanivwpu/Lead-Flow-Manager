import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import he from "../client/src/locales/he.json";
import es from "../client/src/locales/es.json";

test("Prospect discovery preserves search criteria and selected IDs across locales", { timeout: 120_000 }, async (t) => {
  if (process.env.PROSPECT_LOCALE_BROWSER_TEST !== "1") return t.skip("Set PROSPECT_LOCALE_BROWSER_TEST=1 to run Chromium");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH, headless: true });
  t.after(() => browser.close());

  const result = await build({
    stdin: {
      loader: "tsx", resolveDir: process.cwd(), contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
        import { ProspectAI } from "./client/src/pages/ProspectAI";
        import i18n from "i18next";
        import { initReactI18next, useTranslation } from "react-i18next";
        import en from "./client/src/locales/en.json";
        import he from "./client/src/locales/he.json";
        import es from "./client/src/locales/es.json";

        localStorage.setItem("prospect-ai-onboarding-complete:fixture-merchant", "1");
        window.changeLocale = (lang) => i18n.changeLanguage(lang);
        i18n.use(initReactI18next).init({
          lng: new URL(location.href).searchParams.get("locale"), fallbackLng: "en",
          resources: { en: { translation: en }, he: { translation: he }, es: { translation: es } },
        }).then(() => createRoot(document.getElementById("root")).render(
          <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <ProspectAI />
          </QueryClientProvider>,
        ));
      `,
    },
    plugins: [{
      name: "fixture-session",
      setup(builder) {
        builder.onResolve({ filter: /auth-context$/ }, () => ({ path: "session", namespace: "fixture" }));
        builder.onResolve({ filter: /subscription-context$/ }, () => ({ path: "subscription", namespace: "fixture" }));
        builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({
          contents: args.path === "subscription" ? "export const useSubscription = () => ({ data: {} });"
            : 'export const useAuth = () => ({ user: { id: "fixture-merchant" }, sessionAligned: true });',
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
    "pages/ProspectAI", "components/prospectAi/ProspectAiPageLayout", "components/ui/button",
  ].map(name => ({ content: readFileSync(`client/src/${name}.tsx`, "utf8"), extension: "tsx" }))));

  for (const width of [390, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    const origin = "https://prospect.fixture.test";
    const writes: Array<{ path: string; body: Record<string, unknown> }> = [];
    let found = false;
    const results = [{ id: "fixture-result", businessName: "Taller נווה", businessType: "Plumber",
      address: "123 Avenida Reforma", email: "contact@example.invalid", disposition: "needs_attention", attentionReason: "category_uncertain" }];
    const quota = { remaining: 200, monthlyQuota: 250, used: 50 };
    await page.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (request.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      if (request.method() !== "GET") {
        writes.push({ path: url.pathname, body: request.postDataJSON() });
        if (url.pathname.endsWith("/discover")) {
          found = true;
          return route.fulfill({ json: { search: { id: "fixture-search" }, results, quota, diagnostics: { rawResults: 1 } } });
        }
        if (url.pathname.endsWith("/send-to-review")) {
          found = false;
          return route.fulfill({ json: { sent: 1, searchId: "fixture-search", analysisStarted: false } });
        }
        return route.fulfill({ status: 400 });
      }
      if (url.pathname.endsWith("/prospect-ai/status")) return route.fulfill({ json: { activated: true, plan: "pro", ...quota } });
      if (url.pathname.endsWith("/discover/active")) return route.fulfill({ json: {
        search: found ? { id: "fixture-search" } : null, results: found ? results : [], diagnostics: { rawResults: found ? 1 : 0 },
      } });
      return route.fulfill({ json: {} });
    });
    const resources = { en, he, es };
    type Locale = keyof typeof resources;
    async function switchTo(locale: Locale) {
      await page.evaluate(value => (window as unknown as { changeLocale: (lang: string) => Promise<void> }).changeLocale(value), locale);
      const shell = page.locator('[data-prospect-ai-layout="shell"]');
      assert.equal(await shell.getAttribute("dir"), locale === "he" ? "rtl" : "ltr");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
    for (const [locale, dict] of Object.entries(resources) as [Locale, typeof en][]) {
      const before = writes.length;
      await page.goto(`${origin}/app/prospect-ai?locale=${locale}`);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: result.outputFiles[0].text });
      await page.getByLabel(dict.prospectAiDiscovery.businessType, { exact: true }).fill("Plumber");
      await page.locator("#pai-location").fill("Ciudad de México");
      await page.locator("#pai-radius").fill("10");
      await page.locator("#pai-geo").selectOption("metro");
      const next = locale === "he" ? "es" : "he";
      await switchTo(next);
      assert.equal(await page.locator("#pai-location").inputValue(), "Ciudad de México");
      await switchTo(locale);
      assert.equal(writes.length, before);
      await page.getByTestId("prospect-ai-discover").click();
      await page.getByText(results[0].businessName, { exact: true }).waitFor();
      await page.getByText(dict.prospectAiDiscovery.categoryUncertain, { exact: true }).waitFor();
      await page.getByTestId("prospect-ai-send-to-review").click();
      const dialog = page.getByRole("alertdialog");
      await dialog.getByText(dict.prospectAiDiscovery.sendConfirm).waitFor();
      await switchTo(next);
      await dialog.getByText(resources[next].prospectAiDiscovery.sendConfirm).waitFor();
      assert.equal(writes.length, before + 1);
      await switchTo(locale);
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/send-to-review")),
        dialog.getByRole("button", { name: dict.prospectAiDiscovery.sendReview }).click(),
      ]);
      const [search, send] = writes.slice(before);
      const { idempotencyKey, ...criteria } = search.body;
      assert.equal(typeof idempotencyKey, "string");
      assert.deepEqual(criteria, { businessType: "Plumber", location: "Ciudad de México", targetCount: 50,
        locationExpansion: "metro", radiusKm: 16.09344, locale });
      assert.deepEqual(send.body, { resultIds: ["fixture-result"] });
      assert.equal(writes.length, before + 2);
    }
    await page.close();
  }
});
