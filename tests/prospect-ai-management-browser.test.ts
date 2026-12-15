import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import he from "../client/src/locales/he.json";
import es from "../client/src/locales/es.json";

test("Prospect activation, Review and CSV imports keep their canonical actions across locales", { timeout: 120_000 }, async (t) => {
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
        import { CsvProspectImport } from "./client/src/components/settings/CsvProspectImport";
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
            {location.pathname === "/fixture-csv" ? <div dir={i18n.dir()}><CsvProspectImport /></div> : <ProspectAI />}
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
    "pages/ProspectAI", "components/prospectAi/ProspectAiPageLayout", "components/prospectAi/ProspectAiOnboarding",
    "components/settings/ProspectIntelligencePanel", "components/settings/CsvProspectImport", "components/ui/button",
  ].map(name => ({ content: readFileSync(`client/src/${name}.tsx`, "utf8"), extension: "tsx" }))));

  const resources = { en, he, es };
  type Locale = keyof typeof resources;
  const csvText = "Name,Email\nTaller נווה,fixture@example.invalid";
  const row = { contactId: "fixture-prospect", name: "Taller נווה", company: "Fixture Company",
    email: "fixture@example.invalid", intelligence: { analysisStatus: "completed", reviewStatus: "pending" } };
  const stats = { totalContactsScanned: 2, totalMatching: 2, willImportNew: 1, alreadyExists: 1 };

  for (const width of [390, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    const origin = "https://management.fixture.test";
    const writes: Array<{ path: string; body: unknown }> = [];
    let active = false;
    let populated = false;
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (req.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      if (req.method() !== "GET") {
        const raw = req.postData();
        writes.push({ path: url.pathname, body: raw ? JSON.parse(raw) : null });
        if (url.pathname.endsWith("/activate")) {
          active = true;
          return route.fulfill({ json: { activated: true, plan: "pro", remaining: 500, monthlyQuota: 500, used: 0 } });
        }
        if (url.pathname.endsWith("/csv/preview")) return route.fulfill({ json: {
          preview: { previewJobId: "fixture-preview", filterFingerprint: "fixture-fingerprint", stats, contacts: [
            { externalId: "existing", name: "Existing contact", email: "existing@example.invalid", isDuplicate: true },
            { externalId: "new", name: "Taller נווה", email: row.email, isDuplicate: false },
          ] },
        } });
        if (url.pathname.endsWith("/csv/import")) return route.fulfill({ json: {
          job: { id: "fixture-job", batchName: "Fixture batch", status: "completed", imported: 1, duplicates: 1, errors: 0 },
        } });
        return route.fulfill({ status: 403 });
      }
      if (url.pathname.endsWith("/prospect-ai/status")) return route.fulfill({ json: { activated: active, plan: "pro", remaining: 500, monthlyQuota: 500, used: 0 } });
      if (url.pathname.endsWith("/prospect-intelligence")) return route.fulfill({ json: { items: populated ? [row] : [] } });
      if (url.pathname.endsWith("/prospect-intelligence/fixture-prospect")) return route.fulfill({ json: { item: row } });
      return route.fulfill({ json: {} });
    });
    async function load(path: string, locale: Locale) {
      await page.goto(`${origin}${path}${path.includes("?") ? "&" : "?"}locale=${locale}`);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: result.outputFiles[0].text });
    }
    async function switchTo(locale: Locale) {
      await page.evaluate(lang => (window as unknown as { changeLocale: (value: string) => Promise<void> }).changeLocale(lang), locale);
    }
    async function checkLayout() {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
    for (const [locale, dict] of Object.entries(resources) as [Locale, typeof en][]) {
      active = false;
      populated = false;
      const before = writes.length;
      const labels = dict.prospectAiManagement;
      await load("/app/prospect-ai", locale);
      await page.evaluate(() => localStorage.clear());
      await page.getByRole("button", { name: labels.activate, exact: true }).click();
      const guide = page.getByTestId("prospect-ai-onboarding");
      await guide.getByRole("heading", { name: labels.meetYourAiSalesTeam }).waitFor();
      const workflow = guide.getByTestId("prospect-ai-workflow-illustration");
      assert.equal(await workflow.getByRole("listitem").count(), 7);
      assert.notEqual(dict.prospectAiUx.quickTransfer, dict.prospectAiUx.quickReview);
      await workflow.getByText(dict.prospectAiUx.quickTransfer, { exact: true }).waitFor();
      await workflow.getByText(dict.prospectAiUx.quickReview, { exact: true }).waitFor();
      await guide.getByTestId("prospect-ai-guide-see-how").focus();
      await page.keyboard.press("Enter");
      assert.equal(await page.locator("#pai-onboarding-how").evaluate(node => node === document.activeElement), true);
      assert.equal(await guide.getAttribute("dir"), locale === "he" ? "rtl" : "ltr");
      const next = locale === "he" ? "es" : "he";
      await switchTo(next);
      await guide.getByRole("heading", { name: resources[next].prospectAiManagement.meetYourAiSalesTeam }).waitFor();
      await checkLayout();
      assert.equal(writes.length, before + 1);
      await switchTo(locale);
      await guide.getByRole("button", { name: labels.skipGuide }).click();

      await load("/app/prospect-ai?tab=review", locale);
      await page.getByTestId("pi-review-empty").getByText(labels.emptyAll).waitFor();
      populated = true;
      await load("/app/prospect-ai?tab=review", locale);
      const review = page.getByTestId("pi-review-table");
      await review.getByText(row.name, { exact: true }).click();
      const detail = page.getByRole("dialog");
      await detail.getByText(row.name, { exact: true }).first().waitFor();
      assert.equal(await detail.getAttribute("dir"), locale === "he" ? "rtl" : "ltr");
      await checkLayout();

      await load("/fixture-csv", locale);
      await page.locator("input[type=file]").setInputFiles({ name: "fixture.csv", mimeType: "text/csv", buffer: Buffer.from(csvText) });
      await page.getByRole("button", { name: labels.previewCsvNoImportYet }).click();
      await page.getByText(labels.duplicate, { exact: true }).waitFor();
      assert.equal(writes.length, before + 2);
      await page.getByRole("button", { name: labels.importOptions }).click();
      await page.getByLabel(labels.batchName, { exact: true }).fill("Fixture batch");
      await switchTo(next);
      await page.getByRole("button", { name: resources[next].prospectAiManagement.startCsvImport }).waitFor();
      assert.equal(await page.getByLabel(resources[next].prospectAiManagement.batchName, { exact: true }).inputValue(), "Fixture batch");
      assert.equal(writes.length, before + 2);
      await checkLayout();
      await switchTo(locale);
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: labels.startCsvImport }).click();
      await page.getByText(labels.importFinishedNewContactsCanBeReviewed).waitFor();
      assert.deepEqual(writes.slice(before), [
        { path: "/api/growth-engines/prospect-ai/activate", body: null },
        { path: "/api/growth-tools/prospect-import/csv/preview", body: { csvText, filters: { search: "", importLimit: 100, hasEmail: false } } },
        { path: "/api/growth-tools/prospect-import/csv/import", body: { previewJobId: "fixture-preview", filterFingerprint: "fixture-fingerprint",
          confirmOwnedData: true, importOptions: { batchName: "Fixture batch", importReason: "General prospecting" } } },
      ]);
    }
    await page.close();
  }
});
