import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import he from "../client/src/locales/he.json";
import es from "../client/src/locales/es.json";

test("Shopify overview and setup switch languages without merchant writes", { timeout: 120_000 }, async (t) => {
  if (process.env.ECOMMERCE_LOCALE_BROWSER_TEST !== "1") return t.skip("Set ECOMMERCE_LOCALE_BROWSER_TEST=1 to run Chromium");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH, headless: true });
  t.after(() => browser.close());
  const result = await build({
    stdin: {
      contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
        import { EcommerceGrowthEngineDashboard } from "./client/src/pages/EcommerceGrowthEngineDashboard.tsx";
        import i18n from "i18next";
        import { initReactI18next } from "react-i18next";
        import en from "./client/src/locales/en.json";
        import he from "./client/src/locales/he.json";
        import es from "./client/src/locales/es.json";
        const resources = { en: { translation: en }, he: { translation: he }, es: { translation: es } };
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        window.changeLocale = async (lang) => {
          await i18n.changeLanguage(lang);
          document.documentElement.lang = lang;
          document.documentElement.dir = i18n.dir(lang);
        };
        i18n.use(initReactI18next).init({ lng: "en", resources }).then(() => {
          createRoot(document.getElementById("root")).render(
            <QueryClientProvider client={client}><EcommerceGrowthEngineDashboard /></QueryClientProvider>,
          );
        });
      `,
      resolveDir: process.cwd(), loader: "tsx",
    },
    plugins: [{
      name: "merchant-fixture",
      setup(builder) {
        const stubs: Record<string, string> = {
          "auth-context": 'export const useAuth = () => ({ user: { id: "merchant-fixture" }, sessionAligned: true });',
          ShoppingSettings: "export const ShoppingSettings = () => null;",
          ShopifyCatalog: "export const ShopifyCatalog = () => null;",
          ShopifySimpleSetup: "export const ShopifySimpleSetup = () => null;",
          ShopifyTemplateSetup: "export const ShopifyTemplateSetup = () => null;",
          ShopifyPostPurchasePreview: "export const ShopifyPostPurchasePreview = () => null;",
        };
        builder.onResolve({ filter: /(?:auth-context|ShoppingSettings|ShopifyCatalog|ShopifySimpleSetup|ShopifyTemplateSetup|ShopifyPostPurchasePreview)$/ }, ({ path }) =>
          ({ path: path.split("/").at(-1)!, namespace: "merchant-fixture" }));
        builder.onLoad({ filter: /.*/, namespace: "merchant-fixture" }, ({ path }) => ({ contents: stubs[path] }));
      },
    }],
    bundle: true, write: false, platform: "browser", jsx: "automatic", alias: { "@": "./client/src", "@shared": "./shared" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": "{}" }, loader: { ".css": "empty" },
  });
  const { compile } = await import("@tailwindcss/node");
  const { Scanner } = await import("@tailwindcss/oxide");
  const tailwind = await compile('@import "tailwindcss";', { base: process.cwd(), onDependency() {} });
  const candidates = new Scanner({ sources: [] }).scanFiles([
    "EcommerceGrowthEngineDashboard", "EcommerceGrowthEngineOnboarding", "EcommerceGrowthEngineDetails",
  ].map(name => ({ content: readFileSync(`client/src/pages/${name}.tsx`, "utf8"), extension: "tsx" })));
  const css = tailwind.build(candidates);

  for (const width of [390, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    const writes: string[] = [];
    let connected = false, activated = false, eligible = false, fault = false, waiting = false;
    await page.route("https://shopify.fixture.test/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      if (req.method() !== "GET") { writes.push(req.method() + " " + path); return route.fulfill({ status: 400 }); }
      if (path.endsWith("/merchant-engine/status")) {
        if (waiting) await new Promise(resolve => setTimeout(resolve, 500));
        return fault ? route.fulfill({ status: 503 }) : route.fulfill({ json: {
          connected, activated, eligible, planEligible: true, outboundMessagingEnabled: false, cartExecutionEnabled: false,
        } });
      }
      if (path.endsWith("/connection-status")) return route.fulfill({ json: { connected, shop: "fixture.myshopify.com", syncEnabled: false } });
      if (path.endsWith("/capabilities")) return route.fulfill({ json: { available: activated } });
      if (path.endsWith("/commerce/status")) return route.fulfill({ json: { initialSyncCompleted: false } });
      return route.fulfill({ json: {} });
    });
    async function load(view: string) {
      await page.goto(`https://shopify.fixture.test/app/ecommerce-growth-engine${view}`);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: result.outputFiles[0].text });
      await page.locator("main").waitFor();
    }
    async function checkLocales(select: (dictionary: typeof en) => string) {
      for (const [locale, dictionary] of Object.entries({ en, he, es })) {
        await page.evaluate(lang => (window as unknown as { changeLocale: (value: string) => Promise<void> }).changeLocale(lang), locale);
        await page.getByText(select(dictionary as typeof en), { exact: true }).waitFor();
        assert.equal(await page.locator("main").getAttribute("dir"), locale === "he" ? "rtl" : "ltr");
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      }
    }

    waiting = true;
    await load("?view=setup");
    await page.getByText(en.commerceEngine.checkingSetup, { exact: true }).waitFor();
    await page.getByTestId("ecommerce-install-connect-shopify").waitFor();
    waiting = false;
    assert.equal(await page.getByTestId("ecommerce-install-connect-shopify").getAttribute("href"), "/app/integrations?setup=shopify");

    connected = true;
    await load("?view=setup");
    await checkLocales(d => d.commerceEngine.setupRestricted);
    assert.equal(await page.getByTestId("ecommerce-install-activate").isDisabled(), true);

    eligible = true;
    await load("?view=setup");
    await page.getByTestId("ecommerce-install-activate").waitFor();
    assert.equal(await page.getByTestId("ecommerce-install-activate").isEnabled(), true);

    fault = true;
    await load("?view=setup");
    await page.getByRole("alert").waitFor();
    await page.evaluate(() => (window as unknown as { changeLocale: (value: string) => Promise<void> }).changeLocale("he"));
    await page.getByRole("alert").getByText("לא ניתן לאמת את מצב ההגדרה. לא בוצעו שינויים.", { exact: false }).waitFor();
    fault = false;

    activated = true;
    await load("");
    await checkLocales(d => d.commerceEngine.noCatalogMetrics);
    assert.equal(await page.getByTestId("ecommerce-first-catalog-sync").getByRole("link").getAttribute("href"),
      "/app/ecommerce-growth-engine?view=products");
    assert.deepEqual(writes, []);
    await page.close();
  }
});
