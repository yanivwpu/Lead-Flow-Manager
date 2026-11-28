import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import he from "../client/src/locales/he.json";
import es from "../client/src/locales/es.json";

test("Shopify shopping and messaging settings keep their payloads independent of locale", { timeout: 120_000 }, async (t) => {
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
        import { ShoppingSettings } from "./client/src/components/ShoppingSettings";
        import { ShopifyTemplateSetup } from "./client/src/components/ecommerce/ShopifyTemplateSetup";
        import i18n from "i18next";
        import { initReactI18next, useTranslation } from "react-i18next";
        import en from "./client/src/locales/en.json";
        import he from "./client/src/locales/he.json";
        import es from "./client/src/locales/es.json";

        function MerchantSetup() {
          const { i18n } = useTranslation();
          return <div dir={i18n.dir()} className="mx-auto max-w-5xl space-y-4 p-4">
            <ShoppingSettings /><ShopifyTemplateSetup locale={i18n.language} />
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
          contents: 'export const useAuth = () => ({ user: { id: "fixture-merchant" }, sessionAligned: true });',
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
    "components/ShoppingSettings", "components/ShopifyCheckoutTest", "components/ecommerce/ShopifyTemplateSetup", "components/ui/button",
  ].map(name => ({ content: readFileSync(`client/src/${name}.tsx`, "utf8"), extension: "tsx" }))));

  const dictionaries = { en, he, es };
  type Locale = keyof typeof dictionaries;
  const status = { canActivate: false, merchantEnabled: false, deliveryEnabled: false, reason: "operator_release_required" };
  const initialSettings = { enabled: false, checkoutEnabled: false, maxRecommendations: 3, allowedChannels: ["webchat"], handoffOnFailure: false };
  const merchantMessage = "Gracias por tu compra — תודה";
  const settingsPath = "/api/ai/shopping-settings";
  const templatePath = "/api/shopify/merchant-engine/template-setup";
  const selectionPath = "/api/shopify/merchant-engine/template-selection";
  const checkoutTest = "/api/sales-catalog/commerce/checkout-test";

  for (const width of [390, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const origin = "https://shopping.fixture.test";
    const writes: Array<{ method: string; path: string; body: unknown }> = [];
    let mode: "restricted" | "configured" | "error" = "restricted";
    let settings = initialSettings;
    let templateId = "";
    let activeDelivery = false;
    let releaseTemplate: (() => void) | undefined;
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (req.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      if (req.method() !== "GET") {
        const body = req.postDataJSON();
        writes.push({ method: req.method(), path: url.pathname, body });
        if (url.pathname === `${checkoutTest}/preflight`) return route.fulfill({ json: {
          requestId: "fixture-preflight", selectionSha256: "a".repeat(64), expiresAt: "2099-12-01T12:00:00Z",
          productTitle: "Merchant product", selection: { productId: "fixture-product", variantId: "fixture-variant",
            options: [{ name: "Color", value: "Rojo" }], price: "19.990001", currency: "ILS" },
        } });
        if (url.pathname === `${checkoutTest}/approve`) return route.fulfill({ json: { ok: true } });
        if (url.pathname === settingsPath && req.method() === "PATCH") {
          settings = body;
          return route.fulfill({ json: { settings } });
        }
        if (url.pathname === selectionPath && req.method() === "POST") {
          templateId = body.templateId;
          return route.fulfill({ json: { ok: true } });
        }
        return route.fulfill({ status: 403 });
      }
      if (url.pathname === `${checkoutTest}/access`) return route.fulfill({ status: mode === "configured" ? 200 : 404 });
      if (url.pathname === settingsPath) return mode === "error" ? route.fulfill({ status: 503 }) : route.fulfill({ json: {
        settings, entitled: mode === "configured", checkoutReady: false,
        checkout: { status: mode === "restricted" ? "pro_required" : "awaiting_review" },
      } });
      if (url.pathname === templatePath) {
        if (mode === "error") {
          await new Promise<void>(resolve => { releaseTemplate = resolve; });
          return route.fulfill({ status: 503 });
        }
        return route.fulfill({ json: {
          available: mode === "configured", connected: mode === "configured", authorized: mode === "configured",
          rows: [{
            journey: "checkoutRecovery", status: "ready", reason: "approved_and_bound", templateId,
            choices: [{ id: "fixture-template", name: "Merchant message", language: "es", bodyText: merchantMessage }],
          }],
          delivery: { postPurchase: status, checkoutRecovery: activeDelivery ? { ...status, merchantEnabled: true, deliveryEnabled: true } : status },
        } });
      }
      return route.fulfill({ status: 409, json: {} });
    });

    const messaging = page.getByTestId("shopify-template-setup");
    async function load(locale: Locale) {
      await page.goto(`${origin}/?locale=${locale}`);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: result.outputFiles[0].text });
    }
    async function checkLayout(locale: Locale) {
      const direction = locale === "he" ? "rtl" : "ltr";
      assert.equal(await messaging.getAttribute("dir"), direction);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
    for (const [locale, dict] of Object.entries(dictionaries) as [Locale, typeof en][]) {
      const before = writes.length;
      activeDelivery = false;
      mode = "error";
      await load(locale);
      await messaging.getByText(dict.commerceEngine.templateChecking).waitFor();
      assert.equal(await messaging.getAttribute("aria-busy"), "true");
      assert.ok(releaseTemplate);
      releaseTemplate();
      await messaging.getByRole("alert").waitFor();
      await page.getByText(dict.shopping.loadError, { exact: false }).waitFor();

      mode = "restricted";
      await load(locale);
      await page.getByText(dict.shopping.checkoutAuthorization.pro_required).waitFor();
      assert.ok(await page.getByLabel(dict.shopping.enable, { exact: true }).isDisabled());
      assert.equal(await page.getByLabel(dict.checkoutTest.title).count(), 0);

      mode = "configured";
      settings = initialSettings;
      templateId = "";
      await load(locale);
      await page.getByLabel(dict.checkoutTest.title).getByText(dict.checkoutTest.notice).waitFor();
      await page.getByText(dict.shopping.checkoutAuthorization.awaiting_review).waitFor();
      const count = page.getByRole("spinbutton");
      const shopping = page.getByLabel(dict.shopping.enable, { exact: true });
      assert.ok(await messaging.getByTestId("activate-checkoutRecovery").isDisabled());
      assert.ok(await messaging.getByTestId("activate-postPurchase").isDisabled());
      await count.fill("9");
      await page.getByText(dict.shopping.recommendationRange).waitFor();
      assert.ok(await page.getByRole("button", { name: dict.shopping.save, exact: true }).isDisabled());
      await count.fill("4");
      await shopping.check();
      const choice = messaging.getByTestId("template-progress-checkoutRecovery").locator("select");
      for (const next of ["en", "he", "es", locale] as const) {
        await page.evaluate(lang => (window as unknown as { changeLocale: (lang: string) => Promise<void> }).changeLocale(lang), next);
        await page.getByLabel(dictionaries[next].checkoutTest.title).getByText(dictionaries[next].checkoutTest.notice).waitFor();
        await checkLayout(next);
        assert.equal(await count.inputValue(), "4");
        assert.ok(await page.getByLabel(dictionaries[next].shopping.enable, { exact: true }).isChecked());
        assert.equal(await choice.inputValue(), "");
      }
      assert.equal(writes.length, before);
      await page.getByRole("button", { name: dict.shopping.save, exact: true }).click();
      await page.getByText(dict.shopping.saved, { exact: true }).waitFor();
      await choice.selectOption("fixture-template");
      await messaging.getByText(merchantMessage).waitFor();
      assert.equal(await choice.inputValue(), "fixture-template");
      const diagnostic = page.getByLabel(dict.checkoutTest.title);
      await diagnostic.getByRole("button", { name: dict.checkoutTest.verify }).click();
      await diagnostic.getByText("19.990001 ILS").waitFor();
      const approve = diagnostic.getByRole("button", { name: dict.checkoutTest.approve });
      assert.ok(await approve.isDisabled());
      await diagnostic.getByRole("checkbox").check();
      await approve.click();
      await diagnostic.getByRole("button", { name: dict.checkoutTest.create }).waitFor();
      assert.deepEqual(writes.slice(before), [
        { method: "PATCH", path: settingsPath, body: { ...initialSettings, enabled: true, maxRecommendations: 4 } },
        { method: "POST", path: selectionPath, body: { action: "select_journey_template", journey: "checkoutRecovery", templateId: "fixture-template" } },
        { method: "POST", path: `${checkoutTest}/preflight`, body: {} },
        { method: "POST", path: `${checkoutTest}/approve`, body: {
          requestId: "fixture-preflight", selectionSha256: "a".repeat(64), confirmation: "CREATE EXACTLY ONE DEVELOPMENT STORE CART",
        } },
      ]);
      const after = writes.length;
      activeDelivery = true;
      await load(locale);
      await messaging.getByTestId("activate-checkoutRecovery").waitFor();
      assert.ok(await messaging.getByTestId("activate-checkoutRecovery").isEnabled());
      await checkLayout(locale);
      assert.equal(writes.length, after);
    }
    await page.close();
  }
});
