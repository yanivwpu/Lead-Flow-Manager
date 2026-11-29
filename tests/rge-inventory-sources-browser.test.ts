import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import es from "../client/src/locales/es.json";
import he from "../client/src/locales/he.json";

test("Sheets uses the inventory grid and its editor survives background refresh within one workspace", { timeout: 90000 }, async t => {
  if (process.env.AGENT_PAGE_BROWSER_TEST !== "1") return t.skip("Chromium runs in RGE CI");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH, headless: true });
  t.after(() => browser.close());
  const result = await build({
    stdin: {
      resolveDir: process.cwd(), loader: "tsx",
      contents: `
      import { createRoot } from "react-dom/client";
      import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
      import i18n from "i18next";
      import { initReactI18next } from "react-i18next";
      import en from "./client/src/locales/en.json";
      import es from "./client/src/locales/es.json";
      import he from "./client/src/locales/he.json";
      import { InventorySourcesSection } from "./client/src/components/inventory/InventorySourcesSection";
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      window.refreshInventory = () => Promise.all([
        client.invalidateQueries({ queryKey: ["/api/inventory/sources"] }),
        client.invalidateQueries({ queryKey: ["/api/inventory/google-sheets"] }),
      ]);
      i18n.use(initReactI18next).init({ lng: window.fixtureLocale, resources: { en: {translation: en}, es: {translation: es}, he: {translation: he} } }).then(() => {
        document.documentElement.dir = i18n.dir();
        createRoot(document.getElementById("root")).render(
          <QueryClientProvider client={client}><InventorySourcesSection variant="compact" /></QueryClientProvider>
        );
      });`,
    },
    plugins: [{
      name: "inventory-fixture",
      setup(builder) {
        builder.onResolve({ filter: /^@\/lib\/(auth-context|shopifyMerchantExperience)$/ }, args =>
          ({ path: args.path, namespace: "inventory-fixture" }));
        builder.onLoad({ filter: /.*/, namespace: "inventory-fixture" }, () => ({
          contents: 'export const useAuth = () => ({user:{id:"fixture"}}); export const useHideGrowthEngineForShopify = () => false;',
        }));
      },
    }],
    bundle: true, write: false, platform: "browser", jsx: "automatic",
    alias: { "@": "./client/src", "@shared": "./shared" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": '{"PROD":false}' },
    loader: { ".css": "empty" }, logOverride: { "empty-import-meta": "silent" },
  });
  for (const [locale, dictionary] of Object.entries({ en, es, he })) {
    const context = await browser.newContext({ viewport: { width: locale === "en" ? 1100 : 390, height: 900 } });
    t.after(() => context.close());
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    let status = "disconnected";
    let workspaceId = "a";
    let failSources = false;
    const url = "https://inventory.fixture.test";
    const source = {
      id: "bridge", provider: "bridge_interactive", displayName: "Fixture MLS", config: {},
      connectionStatus: "connected", lastSyncStatus: "success", lastSyncStats: {},
      isActive: true, listingSyncSupported: true, hasCredentials: true, listingCount: 1,
    };
    await context.route(url + "/**", async route => {
      const path = new URL(route.request().url()).pathname;
      if (route.request().isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      if (path === "/api/inventory/status") return route.fulfill({ json: { canUse: true, featureEnabled: true, rgeInstalled: true } });
      if (path === "/api/inventory/sources") return route.fulfill(failSources ? { status: 500, body: "Unavailable" } : { json: { sources: [source] } });
      if (path === "/api/inventory/google-sheets") return route.fulfill(status === "denied" ?
        { status: 403, json: { code: "accessRequired" } } : { json: { available: true, status, workspaceId } });
      if (path.endsWith("/tabs")) return route.fulfill({ json: { tabs: [{ id: 7, title: "Listings" }] } });
      if (path.endsWith("/headers")) return route.fulfill({
        json: { headers: ["ID", "Listing Type", "Status", "Address"], mapping: { id: 0, transaction: 1, status: 2 } },
      });
      if (path.endsWith("/preview")) return route.fulfill({ json: {
        preview: { total: 1, valid: 1, invalid: 0, warnings: 0, duplicateCount: 0, duplicateIds: [], issues: [], samples: [] }, proof: "fixture",
      } });
      return route.fulfill({ status: 404 });
    });
    const load = async (suffix = "") => {
      await page.goto(url + "/" + suffix);
      await page.evaluate(lang => Object.assign(window, { fixtureLocale: lang }), locale);
      await page.addScriptTag({ content: result.outputFiles[0].text });
    };
    const grid = page.getByTestId("inventory-available-connectors");
    const sheetsConnector = grid.getByTestId("inventory-connector-google_sheets");
    const sheetsSource = page.getByTestId("inventory-source-card-google_sheets");
    const editor = page.getByTestId("rge-google-sheets");
    await load();
    await page.getByTestId("button-inventory-add-another-source").click();
    await sheetsConnector.getByText(dictionary.rgeSheets.description).waitFor();
    assert.equal(await grid.locator("[data-testid^=inventory-connector-]").first().getAttribute("data-testid"), "inventory-connector-google_sheets");
    await page.getByTestId("button-inventory-connect-google_sheets").click();
    await editor.getByRole("button", { name: dictionary.rgeSheets.connect, exact: true }).waitFor();
    assert.equal(await editor.count(), 1);

    status = "configuring";
    await load("?sheets=authorized#inventory-sources");
    await sheetsSource.getByText(dictionary.rgeSheets.status.configuring).waitFor();
    await sheetsSource.getByText(dictionary.rgeSheets.syncInactive).waitFor();
    assert.equal(await page.locator("html").getAttribute("dir"), locale === "he" ? "rtl" : "ltr");
    assert.equal(await sheetsConnector.count(), 0);
    await page.getByTestId("button-inventory-add-another-source").click();
    assert.equal(await sheetsConnector.count(), 0);
    const privateSheet = "https://docs.google.com/spreadsheets/d/fixture/edit";
    await editor.getByLabel(dictionary.rgeSheets.url).fill(privateSheet);
    await editor.getByRole("button", { name: dictionary.rgeSheets.loadTabs }).click();
    await editor.getByLabel(dictionary.rgeSheets.tab, { exact: true }).selectOption("7");
    await editor.getByLabel(dictionary.rgeSheets.fields.address, { exact: true }).selectOption("3");
    await editor.getByRole("button", { name: dictionary.rgeSheets.preview }).click();
    await editor.getByRole("checkbox").check();
    const second = await context.newPage();
    await second.bringToFront();
    failSources = true;
    await page.bringToFront();
    await page.evaluate(() => (window as unknown as { refreshInventory(): Promise<void> }).refreshInventory());
    await page.getByTestId("button-inventory-sources-retry").waitFor();
    assert.equal(await editor.getByLabel(dictionary.rgeSheets.url).inputValue(), privateSheet);
    assert.equal(await editor.getByLabel(dictionary.rgeSheets.tab, { exact: true }).inputValue(), "7");
    assert.equal(await editor.getByLabel(dictionary.rgeSheets.fields.address, { exact: true }).inputValue(), "3");
    assert.equal(await editor.getByRole("checkbox").isChecked(), true);
    assert.equal(await grid.count(), 1);

    failSources = false;
    workspaceId = "b";
    await page.evaluate(() => (window as unknown as { refreshInventory(): Promise<void> }).refreshInventory());
    await editor.waitFor({ state: "detached" });
    await sheetsSource.getByRole("button", { name: dictionary.rgeSheets.setup, exact: true }).click();
    assert.equal(await editor.getByLabel(dictionary.rgeSheets.url).inputValue(), "");
    status = "denied";
    await page.evaluate(() => (window as unknown as { refreshInventory(): Promise<void> }).refreshInventory());
    await editor.waitFor({ state: "detached" });
    assert.equal(await sheetsSource.count(), 0);
    assert.equal(await sheetsConnector.count(), 0);
    await second.close();
    await context.close();
  }
});
