import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import he from "../client/src/locales/he.json";
import es from "../client/src/locales/es.json";

test("Shopify merchant callbacks and task schedules preserve their actions across locales", { timeout: 120_000 }, async (t) => {
  if (process.env.ECOMMERCE_LOCALE_BROWSER_TEST !== "1") return t.skip("Set ECOMMERCE_LOCALE_BROWSER_TEST=1 to run Chromium");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH, headless: true });
  t.after(() => browser.close());

  const result = await build({
    stdin: {
      loader: "tsx", resolveDir: process.cwd(), contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
        import { ShopifyStart } from "./client/src/pages/ShopifyStart";
        import { PostCheckout } from "./client/src/pages/PostCheckout";
        import { ShopifyTaskScheduleEditor } from "./client/src/components/followups/ShopifyTaskScheduleEditor";
        import i18n from "i18next";
        import { initReactI18next, useTranslation } from "react-i18next";
        import en from "./client/src/locales/en.json";
        import he from "./client/src/locales/he.json";
        import es from "./client/src/locales/es.json";

        function MerchantSetup() {
          const { i18n } = useTranslation();
          return <div dir={i18n.dir()} className="mx-auto max-w-5xl space-y-4 p-4">
            {location.pathname === "/shopify/start" ? <ShopifyStart /> : location.pathname === "/post-checkout" ? <PostCheckout /> :
              <ShopifyTaskScheduleEditor task={{ id:"order-task", assigneeUserId: null, dueAt:"2026-12-01T14:00:00Z", reminderMinutes:null, reminderDue:false }}
                choices={[{ id:"employee-1", label:"Merchant teammate" }]} ready queryKey={["fixture-tasks"]} />}
          </div>;
        }
        window.changeLocale = (lang) => i18n.changeLanguage(lang);
        i18n.use(initReactI18next).init({
          lng: new URL(location.href).searchParams.get("locale"), fallbackLng: "en",
          resources: { en: { translation: en }, he: { translation: he }, es: { translation: es } },
        }).then(() => createRoot(document.getElementById("root")).render(
          <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <MerchantSetup />
          </QueryClientProvider>,
        ));
      `,
    },
    plugins: [{
      name: "fixture-session",
      setup(builder) {
        builder.onResolve({ filter: /auth-context$/ }, () => ({ path: "session", namespace: "fixture" }));
        builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents: 'export const useAuth = () => ({ user: { id: "fixture-merchant" }, sessionAligned: true, refreshSession: async () => {} });',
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
    "pages/PostCheckout", "components/ShopifyStartView", "components/followups/ShopifyTaskScheduleEditor", "components/ui/button",
  ].map(name => ({ content: readFileSync(`client/src/${name}.tsx`, "utf8"), extension: "tsx" }))));

  const dictionaries = { en, he, es };
  type Locale = keyof typeof dictionaries;

  for (const width of [390, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, timezoneId: "UTC" });
    const origin = "https://merchant-return.fixture.test";
    const writes: Array<{ path: string; body: unknown }> = [];
    let releaseSubscription: (() => void) | undefined;
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (req.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      if (req.method() !== "GET") {
        writes.push({ path: url.pathname, body: req.postDataJSON() });
        return route.fulfill({ json: {} });
      }
      if (url.pathname === "/api/subscription") {
        await new Promise<void>(resolve => { releaseSubscription = resolve; });
        return route.fulfill({ status: 503 });
      }
      return route.fulfill({ json: {} });
    });

    async function load(path: string, locale: Locale) {
      await page.goto(`${origin}${path}${path.includes("?") ? "&" : "?"}locale=${locale}`);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: result.outputFiles[0].text });
    }
    async function switchTo(locale: Locale) {
      await page.evaluate(lang => (window as unknown as { changeLocale: (lang: string) => Promise<void> }).changeLocale(lang), locale);
    }
    async function checkLayout(locale: Locale) {
      assert.equal(await page.locator("#root > div").getAttribute("dir"), locale === "he" ? "rtl" : "ltr");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
    for (const [locale, dict] of Object.entries(dictionaries) as [Locale, typeof en][]) {
      const before = writes.length;
      await load("/shopify/start?installation_error=1&shop=fixture.myshopify.com", locale);
      await page.getByRole("alert").getByText(dict.shopifyConnection.installationFailed).waitFor();
      assert.equal(await page.locator('a[target="_top"]').getAttribute("href"), "/api/shopify/install?shop=fixture.myshopify.com");
      await checkLayout(locale);

      await load("/post-checkout?redirectTo=%2Fapp%2Finbox", locale);
      await page.getByText(dict.shopifyConnection.finishCheckout).waitFor();
      const next = locale === "he" ? "es" : "he";
      await switchTo(next);
      await page.getByText(dictionaries[next].shopifyConnection.finishCheckout).waitFor();
      await checkLayout(next);
      await switchTo(locale);
      assert.ok(releaseSubscription);
      releaseSubscription();
      await page.getByRole("alert").getByText(dict.shopifyConnection.checkoutReturnError).waitFor();
      await page.getByTestId("button-post-checkout-continue").getByText(dict.shopifyConnection.continueAccount).waitFor();

      await load("/followups", locale);
      const schedule = page.getByTestId("shopify-task-schedule-order-task");
      await schedule.locator("select").first().selectOption("employee-1");
      await schedule.locator("input").fill("2026-12-02T16:00");
      await schedule.locator("select").last().selectOption("15");
      await switchTo(next);
      await schedule.locator(`xpath=self::*[@lang="${next}"]`).waitFor();
      await checkLayout(next);
      assert.equal(await schedule.locator("input").inputValue(), "2026-12-02T16:00");
      assert.equal(await schedule.locator("select").last().inputValue(), "15");
      await switchTo(locale);
      assert.equal(writes.length, before);
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/order-support-task-schedule") && response.request().method() === "POST"),
        schedule.getByRole("button").click(),
      ]);
      assert.deepEqual(writes.slice(before), [{
        path: "/api/shopify/ecommerce/order-support-task-schedule",
        body: { action: "schedule_internal_order_task", taskId: "order-task", assigneeUserId: "employee-1",
          dueAt: "2026-12-02T16:00:00.000Z", reminderMinutes: 15 },
      }]);
    }
    await page.close();
  }
});
