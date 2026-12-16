import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import he from "../client/src/locales/he.json";
import es from "../client/src/locales/es.json";

test("Integration dialogs preserve canonical provider settings across dashboard locales", { timeout: 120_000 }, async (t) => {
  if (process.env.INTEGRATIONS_LOCALE_BROWSER_TEST !== "1") return t.skip("Set INTEGRATIONS_LOCALE_BROWSER_TEST=1 to run Chromium");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH, headless: true });
  t.after(() => browser.close());

  const result = await build({
    stdin: {
      loader: "tsx", resolveDir: process.cwd(), contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
        import { Integrations } from "./client/src/pages/Integrations";
        import { ChannelSettings } from "./client/src/components/ChannelSettings";
        import { LanguageSelector } from "./client/src/components/LanguageSelector";
        import { changeLanguage } from "./client/src/lib/i18n";
        import { Toaster } from "./client/src/components/ui/toaster";
        window.changeLocale = changeLanguage;
        const queryClient = new QueryClient({ defaultOptions: { queries: {
          retry: false,
          queryFn: async ({ queryKey }) => (await fetch(queryKey[0])).json(),
        } } });
        changeLanguage(new URL(location.href).searchParams.get("locale")).then(() =>
          createRoot(document.getElementById("root")).render(
            <QueryClientProvider client={queryClient}>
              <Toaster />
              <LanguageSelector />
              {location.pathname === "/channels" ? <ChannelSettings /> : <Integrations />}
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
          contents: args.path === "subscription" ? "export const useSubscription = () => ({ data: { limits: { integrationsEnabled: true, maxWebhooks: 5 } } });"
            : 'const language = new URL(location.href).searchParams.get("locale"); export const useAuth = () => ({ user: { id: "fixture-merchant", language }, sessionAligned: true });',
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
    "pages/Integrations", "components/ChannelSettings", "components/LanguageSelector",
    "components/ui/button", "components/ui/input", "components/ui/dialog", "components/ui/switch",
    "components/ui/dropdown-menu",
  ].map(name => ({ content: readFileSync(`client/src/${name}.tsx`, "utf8"), extension: "tsx" }))));

  const resources = { en, he, es };
  type Locale = keyof typeof resources;
  const origin = "https://integrations.fixture.test";
  for (const width of [390, 1366]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    let healthCalls = 0;
    page.setDefaultTimeout(12000);
    const writes: Array<{ path: string; payload: unknown }> = [];
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (req.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      const path = url.pathname;
      if (req.method() !== "GET") {
        writes.push({ path, payload: req.postDataJSON() });
        if (path === "/api/user/language") return route.fulfill({ json: { ok: true } });
        if (path === "/api/webhooks") return route.fulfill({ json: { id: "fixture-webhook" } });
        return route.fulfill({ status: 403 });
      }
      if (path === "/api/integrations/whatsapp/meta/config") return route.fulfill({ json: {
        metaConfigured: true, embeddedSignupEnabled: true, coexistenceLaunchAllowed: false,
      } });
      if (path === "/api/ext/connection-status") return route.fulfill({ json: {
        connected: true, connectionState: "connected", canAccessCrmDiagnostics: false,
      } });
      if (path === "/api/ext/marketplace-install") return route.fulfill({ json: { configured: false, installUrl: null } });
      if (path === "/api/integrations") return route.fulfill({ json: [
        { id: "fixture-ghl", type: "gohighlevel", name: "Fixture GoHighLevel", isActive: true, config: { locationId: "fixture-location" } },
      ] });
      if (path === "/api/channel-health") {
        healthCalls++;
        // Exercise an invalid success envelope, null row and valid empty list.
        return route.fulfill({ json: healthCalls === 1 ? {} : healthCalls === 2 ? [null] : [] });
      }
      if (path === "/api/channels" || path === "/api/webhooks") return route.fulfill({ json: [] });
      return route.fulfill({ json: {} });
    });

    async function load(path: string, locale: Locale) {
      await page.goto(`${origin}${path}${path.includes("?") ? "&" : "?"}locale=${locale}`);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: result.outputFiles[0].text });
    }
    async function changeLocale(locale: Locale) {
      await page.evaluate(lang => (window as unknown as { changeLocale: (value: string) => Promise<void> }).changeLocale(lang), locale);
    }
    for (const [locale, dict] of Object.entries(resources) as [Locale, typeof en][]) {
      const before = writes.length;
      const copy = dict.integrationSettings;
      const alternate = ({ en: "he", he: "es", es: "en" } as const)[locale];
      const alternateCopy = resources[alternate].integrationSettings;
      await load("/channels?meta_oauth=denied", locale);
      await page.getByRole("heading", { name: copy.channels }).waitFor();
      await page.getByText(copy.facebookDenied, { exact: true }).waitFor();
      await page.getByText(copy.gmailInbox, { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.dir), locale === "he" ? "rtl" : "ltr");

      await page.getByTestId("button-setup-whatsapp").click();
      const disabledCoexistence = page.getByRole("button", { name: new RegExp(dict.whatsappSettings.coexistence.replace(/[?]/g, "")) });
      assert.equal(await disabledCoexistence.isDisabled(), true);
      await page.getByRole("button", { name: dict.whatsappSettings.manual }).click();
      const manual = page.getByRole("dialog", { name: dict.whatsappSettings.manualTitle });
      const phone = manual.getByLabel(dict.whatsappSettings.phoneId);
      await phone.fill("123456789");
      await changeLocale(alternate);
      const translatedManual = page.getByRole("dialog", { name: resources[alternate].whatsappSettings.manualTitle });
      assert.equal(await translatedManual.getByLabel(resources[alternate].whatsappSettings.phoneId).inputValue(), "123456789");
      assert.equal(await translatedManual.getAttribute("dir"), alternate === "he" ? "rtl" : "ltr");
      assert.equal(writes.length, before);
      await page.keyboard.press("Escape");

      await load("/app/integrations", locale);
      await page.getByRole("heading", { name: copy.integrations }).waitFor();
      const manageCrm = page.getByTestId("button-leadconnector-manage");
      await manageCrm.click();
      const crmDialog = page.getByRole("dialog");
      await crmDialog.getByText(dict.integrations.crm.manageDescription).waitFor();
      assert.equal(await crmDialog.getAttribute("dir"), locale === "he" ? "rtl" : "ltr");
      const other = await page.context().newPage();
      await page.bringToFront();
      await other.close();
      assert.equal(await crmDialog.isVisible(), true);
      await page.keyboard.press("Escape");

      await page.getByTestId("button-connect-google_sheets").click();
      const sheet = page.getByRole("dialog");
      await sheet.getByLabel(copy.spreadsheetId).fill("fixture-spreadsheet");
      assert.equal(await sheet.getByLabel(copy.spreadsheetId).getAttribute("dir"), "ltr");
      await changeLocale(alternate);
      assert.equal(await sheet.getByLabel(alternateCopy.spreadsheetId).inputValue(), "fixture-spreadsheet");
      assert.equal(await sheet.getAttribute("dir"), alternate === "he" ? "rtl" : "ltr");
      assert.equal(writes.length, before);
      await changeLocale(locale);
      await page.keyboard.press("Escape");

      await page.getByTestId("tab-webhooks").click();
      await page.getByText(copy.noConnections, { exact: true }).waitFor();
      await page.getByRole("button", { name: copy.addConnection }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByTestId("input-webhook-name").fill("Fixture connection");
      await dialog.getByTestId("input-webhook-url").fill("https://receiver.example.invalid/fixture");
      await dialog.getByTestId("checkbox-event-new_chat").check();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await page.keyboard.press("Escape");

      await page.getByTestId("language-selector").click();
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/api/user/language")),
        page.getByTestId(`language-option-${alternate}`).click(),
      ]);
      await page.getByText(alternateCopy.noConnections, { exact: true }).waitFor();
      await page.getByRole("button", { name: alternateCopy.addConnection }).click();
      assert.equal(await dialog.getByTestId("input-webhook-name").inputValue(), "Fixture connection");
      assert.equal(await dialog.getByTestId("input-webhook-url").inputValue(), "https://receiver.example.invalid/fixture");
      assert.equal(await dialog.getByTestId("checkbox-event-new_chat").isChecked(), true);
      assert.equal(await dialog.getAttribute("dir"), alternate === "he" ? "rtl" : "ltr");
      assert.deepEqual(writes.slice(before), [
        { path: "/api/user/language", payload: { language: alternate, expectedAccountId: "fixture-merchant" } },
      ]);
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/api/webhooks") && response.request().method() === "POST"),
        dialog.getByTestId("button-save-webhook").click(),
      ]);
      assert.deepEqual(writes.at(-1), {
        path: "/api/webhooks", payload: { name: "Fixture connection", url: "https://receiver.example.invalid/fixture", events: ["new_chat"] },
      });
    }
    assert.ok(healthCalls >= 3);
    assert.deepEqual(errors, []);
    await context.close();
  }
});
