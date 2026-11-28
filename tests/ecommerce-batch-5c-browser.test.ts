import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import he from "../client/src/locales/he.json";
import es from "../client/src/locales/es.json";

test("Shopify product editing and order details stay localized without unintended writes", { timeout: 120_000 }, async (t) => {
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
        import { ShopifyCatalog } from "./client/src/components/ShopifyCatalog";
        import { ContactDetails } from "./client/src/pages/ContactDetails";
        import i18n from "i18next";
        import { initReactI18next, useTranslation } from "react-i18next";
        import en from "./client/src/locales/en.json";
        import he from "./client/src/locales/he.json";
        import es from "./client/src/locales/es.json";

        function MerchantSetup() {
          const { i18n } = useTranslation();
          return <div dir={i18n.dir()} className="mx-auto max-w-5xl space-y-4 p-4">
            {location.pathname.startsWith("/app/contacts/") ? <ContactDetails /> : <ShopifyCatalog showShoppingSettings={false} />}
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
    "components/ShopifyCatalog", "components/ShopifyCatalogView", "components/ui/dialog", "components/ui/button", "pages/ContactDetails",
  ].map(name => ({ content: readFileSync(`client/src/${name}.tsx`, "utf8"), extension: "tsx" }))));

  const product = {
    id: "fixture-product", title: "Chaussures — נעלי הליכה", description: "Merchant description",
    collections: [{ title: "Merchant collection" }], images: [], merchantTags: ["shopping:prefer"],
    status: "ACTIVE", published: true, availability: "available", freshness: "fresh",
    variantCount: 1, minPrice: "19.990001", currency: "ILS",
  };
  const order = {
    id: "fixture-order", number: "#1042", store: "fixture.myshopify.com", total: "19.990001", currency: "ILS",
    paymentStatus: "PAID", fulfillmentStatus: "partially-fulfilled", createdAt: "2026-11-01",
    products: [{ name: product.title, quantity: 1 }],
  };
  const dictionaries = { en, he, es };
  type Locale = keyof typeof dictionaries;

  for (const width of [390, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    const origin = "https://shopify-catalog.fixture.test";
    const writes: { method: string; path: string; body: unknown }[] = [];
    const filters: string[] = [];
    let itemsAvailable = true;
    let ordersAvailable = true;
    let syncFails = false;
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (req.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      if (req.method() !== "GET") {
        writes.push({ method: req.method(), path: url.pathname, body: req.postDataJSON() });
        if (syncFails && url.pathname.endsWith("/sync")) {
          return route.fulfill({ status: 503, json: { error: "Untranslated provider detail" } });
        }
        return route.fulfill({ json: {} });
      }
      if (url.pathname.endsWith("/commerce/status")) return route.fulfill({ json: {
        status: "ready", connection: "connected", missingScopes: [], sourceId: "fixture-source",
        eligibleProductCount: 10000, freshness: "fresh", lastSyncAt: null,
      } });
      if (url.pathname.endsWith("/commerce/products")) {
        const status = url.searchParams.get("status");
        if (status) filters.push(status);
        return route.fulfill({ json: { items: itemsAvailable ? [product] : [], nextCursor: null } });
      }
      if (url.pathname.endsWith("/variants")) return route.fulfill({ json: {
        items: [{ id: "fixture-variant", title: "Blue / כחול", sku: "WALK-1", price: "19.990001", currency: "ILS",
          availability: "available", tracked: true, quantity: 10000, verifiedAt: "2026-11-01" }], nextCursor: null,
      } });
      if (url.pathname.endsWith("/products/fixture-product")) return route.fulfill({ json: { item: product } });
      if (url.pathname.endsWith("/contacts/fixture/details")) return route.fulfill({ json: {
        contact: { id: "fixture", name: "Fixture customer", source: "shopify", primaryChannel: "shopify" },
        conversations: [], orders: ordersAvailable ? [order] : [], activity: [], shopify: true,
      } });
      return route.fulfill({ json: [] });
    });

    async function load(locale: Locale, path = "/app/ecommerce-growth-engine") {
      await page.goto(`${origin}${path}?locale=${locale}`);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: result.outputFiles[0].text });
    }
    async function checkLayout(locale: Locale) {
      assert.equal(await page.locator("#root > div").getAttribute("dir"), locale === "he" ? "rtl" : "ltr");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
    async function switchTo(locale: Locale) {
      await page.evaluate(lang => (window as unknown as { changeLocale: (lang: string) => Promise<void> }).changeLocale(lang), locale);
    }
    for (const [locale, dictionary] of Object.entries(dictionaries) as [Locale, typeof en][]) {
      const catalog = dictionary.salesCatalog.commerce;
      const before = writes.length;
      await load(locale);
      await page.getByLabel(dictionary.salesCatalog.search).waitFor();
      await page.getByLabel(catalog.statusFilter).selectOption("ACTIVE");
      const card = page.getByRole("button", { name: `${product.title} — ${catalog.editGuidance}` });
      await card.click();
      const dialog = page.getByTestId("shopify-product-editor-dialog");
      await dialog.getByText("WALK-1").waitFor();
      await dialog.getByText(catalog.noImages).waitFor();
      const guidance = dialog.locator("textarea").first();
      await guidance.fill("Merchant guidance — נעלי הליכה");
      for (const next of ["he", "es", "en", locale] as const) {
        await switchTo(next);
        await dialog.getByRole("button", { name: dictionaries[next].salesCatalog.commerce.save }).waitFor();
        assert.equal(await guidance.inputValue(), "Merchant guidance — נעלי הליכה");
        assert.equal(await dialog.getAttribute("dir"), next === "he" ? "rtl" : "ltr");
        await checkLayout(next);
      }
      assert.equal(writes.length, before);
      await dialog.getByRole("button", { name: catalog.save }).click();
      await page.getByText(catalog.annotationsSaved, { exact: true }).waitFor();
      await page.getByRole("button", { name: catalog.syncProducts }).click();
      await page.getByText(catalog.syncRequested, { exact: true }).waitFor();
      assert.deepEqual(writes.slice(before), [
        { method: "PATCH", path: "/api/sales-catalog/commerce/products/fixture-product",
          body: { aiGuidance: "Merchant guidance — נעלי הליכה", notes: null, merchantTags: ["shopping:prefer"] } },
        { method: "POST", path: "/api/sales-catalog/commerce/sync", body: {} },
      ]);

      const beforeReads = writes.length;
      itemsAvailable = false;
      await load(locale);
      await page.getByText(catalog.empty, { exact: true }).waitFor();
      await page.getByLabel(catalog.statusFilter).selectOption("ACTIVE");
      await page.getByText(catalog.noMatches, { exact: true }).waitFor();
      itemsAvailable = true;

      await load(locale, "/app/contacts/fixture");
      const cardOrder = page.locator("#shopify-order-fixture-order");
      await cardOrder.getByText(order.number).waitFor();
      const html = await cardOrder.textContent();
      assert.ok(html?.includes(dictionary.crmDetails.shopifyOrderStatus.paid));
      assert.ok(html?.includes(dictionary.crmDetails.shopifyOrderStatus.partially_fulfilled));
      assert.ok(html?.includes("19.990001 ILS"));
      assert.ok(html?.includes(product.title));
      await checkLayout(locale);
      ordersAvailable = false;
      await load(locale, "/app/contacts/fixture");
      await page.getByText(dictionary.crmDetails.noOrders, { exact: true }).waitFor();
      await checkLayout(locale);
      ordersAvailable = true;
      assert.equal(writes.length, beforeReads);
    }
    assert.ok(filters.length >= 6 && filters.every(value => value === "ACTIVE"));

    syncFails = true;
    await load("en");
    await page.getByRole("button", { name: en.salesCatalog.commerce.syncProducts }).click();
    await page.getByRole("alert").getByText(en.salesCatalog.commerce.error).waitFor();
    const before = writes.length;
    await switchTo("he");
    await page.getByRole("alert").getByText(he.salesCatalog.commerce.error).waitFor();
    assert.equal(writes.length, before);
    await page.close();
  }
});
