import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import he from "../client/src/locales/he.json";
import es from "../client/src/locales/es.json";

test("GoHighLevel and Shopify imports keep consent, selection and payloads across locales", { timeout: 120_000 }, async (t) => {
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
        import { GhlProspectImport } from "./client/src/components/settings/GhlProspectImport";
        import { ShopifyCustomerProspectImport } from "./client/src/components/settings/ShopifyCustomerProspectImport";
        import i18n from "i18next";
        import { initReactI18next, useTranslation } from "react-i18next";
        import en from "./client/src/locales/en.json";
        import he from "./client/src/locales/he.json";
        import es from "./client/src/locales/es.json";


        window.changeLocale = (lang) => i18n.changeLanguage(lang);
        i18n.use(initReactI18next).init({
          lng: new URL(location.href).searchParams.get("locale"), fallbackLng: "en",
          resources: { en: { translation: en }, he: { translation: he }, es: { translation: es } },
        }).then(() => createRoot(document.getElementById("root")).render(
          <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            {location.pathname === "/shopify" ? <ShopifyCustomerProspectImport /> : <GhlProspectImport view="embedded" />}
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
    "components/settings/GhlProspectImport", "components/settings/ShopifyCustomerProspectImport",
    "components/ui/button", "components/ui/table", "components/ui/input", "components/ui/checkbox",
  ].map(name => ({ content: readFileSync(`client/src/${name}.tsx`, "utf8"), extension: "tsx" }))));

  const resources = { en, he, es };
  type Locale = keyof typeof resources;
  const base = "/api/growth-tools/prospect-import";
  const name = "Taller נווה";
  const email = "fixture@example.invalid";
  const batchName = "Fixture batch";
  const origin = "https://prospect-provider.fixture.test";
  for (const width of [390, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    const requests: Array<{ path: string; body: unknown }> = [];
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (req.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      const path = url.pathname;
      if (req.method() !== "GET") {
        requests.push({ path, body: req.postDataJSON() });
        if (path === base + "/ghl/preview") return route.fulfill({ json: { async: false, preview: {
          previewJobId: "ghl-preview", filterFingerprint: "ghl-fingerprint", tagBreakdown: [],
          contacts: [{ externalId: "ghl-contact", name, email, tags: [], isDuplicate: true, duplicateReason: "email" }],
          stats: { ghlReportedTotal: 1200, totalContactsScanned: 1, estimatedFinalImport: 0, scanComplete: true },
        } } });
        if (path === base + "/ghl/import") return route.fulfill({ json: { job: {
          id: "ghl-job", status: "completed", totalProcessed: 1, imported: 0, duplicates: 1, errors: 0,
        } } });
        if (path === base + "/shopify/import") return route.fulfill({ json: { job: { imported: 1, skipped: 0, errors: 0 } } });
        return route.fulfill({ status: 403 });
      }
      if (path === base + "/ghl/locations") return route.fulfill({ json: { locations: [
        { id: "location-fixture", integrationId: "ghl-integration", locationId: "ghl-location", name: "Fixture location" },
      ] } });
      if (path.endsWith("/metadata")) return route.fulfill({ json: { tags: [], users: [], sources: [] } });
      if (path === base + "/shopify/preview") return route.fulfill({ json: { preview: {
        shop: "fixture.myshopify.com", previewJobId: "shop-preview", fingerprint: "shop-fingerprint",
        offset: 0, nextOffset: null, syncedTotal: 2, shown: 2, alreadyInReview: 1, available: 1,
        rows: [
          { contactId: "shop-contact", name, email, emailConsent: "subscribed", smsConsent: "not_subscribed", alreadyInReview: false },
          { contactId: "shop-existing", name: "Existing customer", alreadyInReview: true },
        ],
      } } });
      return route.fulfill({ json: {} });
    });

    async function load(provider: string, locale: Locale) {
      await page.goto(`${origin}/${provider}?locale=${locale}`);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: result.outputFiles[0].text });
    }
    async function switchTo(locale: Locale) {
      await page.evaluate(lang => (window as unknown as { changeLocale: (value: string) => Promise<void> }).changeLocale(lang), locale);
    }
    async function checkLayout(locale: Locale) {
      assert.equal(await page.locator("#root > div").getAttribute("dir"), locale === "he" ? "rtl" : "ltr");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }

    for (const [locale, dict] of Object.entries(resources) as [Locale, typeof en][]) {
      const labels = dict.prospectAiManagement;
      const alternate = locale === "he" ? "es" : "he";
      const alternateLabels = resources[alternate].prospectAiManagement;
      const before = requests.length;
      await load("ghl", locale);
      await page.getByRole("radio", { name: /Fixture location/ }).click();
      await page.getByRole("button", { name: labels.previewAnalyzeOnly }).click();
      await page.getByText(labels.duplicateDetails.replace("{{reason}}", "email")).waitFor();
      await page.getByRole("button", { name: labels.importOptions }).click();
      await page.getByPlaceholder(labels.exampleBatch).fill(batchName);
      await switchTo(alternate);
      await page.getByRole("button", { name: alternateLabels.startImport, exact: true }).waitFor();
      assert.equal(await page.getByPlaceholder(alternateLabels.exampleBatch).inputValue(), batchName);
      assert.equal(requests.length, before + 1);
      await checkLayout(alternate);
      await switchTo(locale);
      await page.getByRole("button", { name: labels.startImport, exact: true }).click();
      await page.getByText(dict.prospectAiUx.addedToReview, { exact: true }).waitFor();

      await load("shopify", locale);
      await page.getByRole("button", { name: labels.previewSyncedShopifyCustomers }).click();
      await page.getByText(email, { exact: true }).waitFor();
      const existing = page.getByRole("checkbox", { name: labels.selectCustomer.replace("{{name}}", "Existing customer") });
      assert.equal(await existing.isDisabled(), true);
      await page.getByRole("button", { name: labels.reviewImportOptions }).click();
      await page.getByLabel(labels.batchName2).fill(batchName);
      await switchTo(alternate);
      const submit = page.getByRole("button", { name: alternateLabels.importForInternalReview });
      await submit.waitFor();
      assert.equal(await submit.isDisabled(), true);
      assert.equal(await page.getByLabel(alternateLabels.batchName2).inputValue(), batchName);
      assert.equal(requests.length, before + 2);
      await checkLayout(alternate);
      await page.getByRole("checkbox", { name: alternateLabels.iManageThisConnectedStoreAndAuthorize }).check();
      assert.equal(await submit.isDisabled(), true);
      await page.getByRole("checkbox", { name: alternateLabels.iUnderstandThisImportDoesNotGrant }).check();
      await submit.click();
      await page.getByText(alternateLabels.shopifyCustomerReviewImportCompleted).waitFor();
      assert.deepEqual(requests.slice(before), [
        { path: base + "/ghl/preview", body: {
          integrationId: "ghl-integration", locationId: "ghl-location",
          filters: { importLimit: 100, scanScope: 1000 }, appliedTemplateHint: null,
        } },
        { path: base + "/ghl/import", body: {
          integrationId: "ghl-integration", locationId: "ghl-location", filters: { importLimit: 100, scanScope: 1000 },
          previewTotal: 0, previewJobId: "ghl-preview", filterFingerprint: "ghl-fingerprint",
          importOptions: { internalTag: "Imported-GHL", batchName, skipDuplicates: true, updateMissingFieldsOnly: false },
        } },
        { path: base + "/shopify/import", body: {
          previewJobId: "shop-preview", fingerprint: "shop-fingerprint", selectedContactIds: ["shop-contact"],
          batchName, confirmReviewOnly: true, confirmMerchantAuthority: true,
        } },
      ]);
    }
    await page.close();
  }
});
