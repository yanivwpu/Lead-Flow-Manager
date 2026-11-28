import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import he from "../client/src/locales/he.json";
import es from "../client/src/locales/es.json";
import { CONSENT_PURPOSES, emptyEnrollment, enrollmentNotice, type EnrollmentDraft } from "../shared/shopifyConsentEnrollment";

test("Shopify connection and consent stay localized without changing merchant payloads", { timeout: 120_000 }, async (t) => {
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
        import { ShopifyManagePanel } from "./client/src/components/integrations/ShopifyManagePanel";
        import { ShopifyConsentEnrollment } from "./client/src/components/ecommerce/ShopifyConsentEnrollment";
        import i18n from "i18next";
        import { initReactI18next, useTranslation } from "react-i18next";
        import en from "./client/src/locales/en.json";
        import he from "./client/src/locales/he.json";
        import es from "./client/src/locales/es.json";

        function MerchantSetup() {
          const { i18n } = useTranslation();
          return <main dir={i18n.dir()} className="mx-auto max-w-5xl space-y-4 p-4">
            <ShopifyManagePanel onConnect={() => {}} onDisconnect={() => {}} onToggleSync={(id, active) =>
              fetch("/fixture/sync", { method: "POST", body: JSON.stringify({ id, active }) })}/>
            <ShopifyConsentEnrollment locale={i18n.language} />
          </main>;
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
    "integrations/ShopifyManagePanel", "integrations/ShopifySimpleSetup", "ecommerce/ShopifyConsentEnrollment", "ecommerce/ShopifyConsentThemeSetup",
  ].map(name => ({ content: readFileSync(`client/src/components/${name}.tsx`, "utf8"), extension: "tsx" }))));

  const shop = "synthetic-merchant-store.myshopify.com";
  const expectedDraft = emptyEnrollment();
  expectedDraft.merchantName = "Fixture Store";
  expectedDraft.sourceUrl = `https://${shop}/`;
  expectedDraft.purposes.orderConfirmation = { selected: true, additionalText: "Aviso del comercio" };
  const dictionaries = { en, he, es };
  type Locale = keyof typeof dictionaries;

  for (const width of [390, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    const origin = "https://shopify-setup.fixture.test";
    const writes: { path: string; body: unknown }[] = [];
    let connected = false;
    let enrollmentStatus = 409;
    let draft: EnrollmentDraft | null = null;
    let activated = false;
    let delay = false;
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (req.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      if (req.method() !== "GET") {
        const body = req.postDataJSON();
        writes.push({ path: url.pathname, body });
        if (url.pathname.endsWith("/consent-enrollment")) {
          draft = body;
          return route.fulfill({ json: { ok: true, consentGranted: false, messagingEnabled: false } });
        }
        return route.fulfill({ status: 200, json: {} });
      }
      if (url.pathname.endsWith("/connection-status")) {
        return route.fulfill({ json: { connected, uninstalled: !connected, shop, syncEnabled: false, integrationId: "fixture-integration" } });
      }
      if (url.pathname.endsWith("/consent-enrollment")) {
        if (delay) await new Promise(resolve => setTimeout(resolve, 800));
        if (enrollmentStatus !== 200) return route.fulfill({ status: enrollmentStatus, json: {} });
        return route.fulfill({ json: {
          shop, draft, revision: "a".repeat(64), savedAt: null, connectionCurrent: true, phoneAvailable: true,
          rows: CONSENT_PURPOSES.map(purpose => {
            const selected = !!draft?.purposes[purpose].selected;
            return {
              purpose, selected, templateReady: activated, merchantEnabled: activated && selected,
              operatorReleased: activated, captureReady: false, activationBlocked: !activated,
              recipientConsent: "required_per_recipient", blockers: [],
              notice: selected && draft ? enrollmentNotice(shop, purpose, draft) : null, link: null,
            };
          }),
        } });
      }
      return route.fulfill({ json: {} });
    });

    const consent = page.getByTestId("shopify-consent-enrollment");
    async function load(locale: Locale) {
      await page.goto(`${origin}/?locale=${locale}`);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: result.outputFiles[0].text });
    }
    async function switchTo(locale: Locale) {
      await page.evaluate(lang => (window as unknown as { changeLocale: (lang: string) => Promise<void> }).changeLocale(lang), locale);
      await consent.locator(`xpath=self::*[@lang="${locale}"]`).waitFor();
      assert.equal(await page.locator("main").getAttribute("dir"), locale === "he" ? "rtl" : "ltr");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }

    await load("he");
    await page.getByRole("button", { name: he.shopifyConnection.reconnect }).waitFor();
    await consent.getByRole("status").filter({ hasText: "יש לחבר Shopify" }).waitFor();

    connected = true;
    enrollmentStatus = 503;
    delay = true;
    await load("es");
    await consent.getByText("Comprobando la configuración de consentimiento…", { exact: true }).waitFor();
    await consent.getByRole("alert").getByText("No se pudo verificar la configuración de consentimiento. Inténtalo de nuevo.").waitFor();
    delay = false;
    enrollmentStatus = 200;

    for (const locale of ["en", "he", "es"] as const) {
      draft = null;
      const before = writes.length;
      await load(locale);
      await page.getByRole("switch", { name: dictionaries[locale].shopifyConnection.sync }).waitFor();
      const noticeLanguage = consent.locator("select");
      assert.equal(await noticeLanguage.inputValue(), expectedDraft.locale);
      await consent.locator('input[type="text"]').first().fill(expectedDraft.merchantName);
      const purpose = consent.getByTestId("enroll-orderConfirmation");
      await purpose.getByRole("checkbox").check();
      await purpose.locator("textarea").fill(expectedDraft.purposes.orderConfirmation.additionalText);
      for (const next of ["he", "es", "en", locale] as const) {
        await switchTo(next);
        assert.equal(await noticeLanguage.inputValue(), expectedDraft.locale);
        assert.equal(await purpose.locator("textarea").inputValue(), "Aviso del comercio");
      }
      assert.equal(writes.length, before);
      await Promise.all([
        page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/consent-enrollment")),
        consent.getByTestId("consent-save-bar").getByRole("button").click(),
      ]);
      await Promise.all([
        page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/fixture/sync")),
        page.getByTestId("switch-shopify-sync").click(),
      ]);
      assert.deepEqual(writes.slice(before), [
        { path: "/api/shopify/merchant-engine/consent-enrollment", body: expectedDraft },
        { path: "/fixture/sync", body: { id: "fixture-integration", active: true } },
      ]);
    }

    activated = true;
    draft = { ...expectedDraft, locale: "es" };
    const before = writes.length;
    await load("he");
    await consent.getByTestId("readiness-orderConfirmation").getByRole("cell", { name: /^מופעל/ }).waitFor();
    for (const locale of ["en", "es", "he"] as const) {
      await switchTo(locale);
      assert.equal(await consent.locator("select").inputValue(), "es");
    }
    assert.equal(writes.length, before);
    await page.close();
  }
});
