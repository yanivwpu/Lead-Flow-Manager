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
      import { Link, Route, Switch } from "wouter";
      import { createRoot } from "react-dom/client";
      import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
      import i18n from "i18next";
      import { initReactI18next } from "react-i18next";
      import en from "./client/src/locales/en.json";
      import es from "./client/src/locales/es.json";
      import he from "./client/src/locales/he.json";
      import { InventorySourcesSection } from "./client/src/components/inventory/InventorySourcesSection";
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5 * 60 * 1000 } } });
      window.refreshInventory = () => Promise.all([
        client.invalidateQueries({ queryKey: ["/api/inventory/sources"] }),
        client.invalidateQueries({ queryKey: ["/api/inventory/google-sheets"] }),
      ]);
      i18n.use(initReactI18next).init({ lng: window.fixtureLocale, resources: { en: {translation: en}, es: {translation: es}, he: {translation: he} } }).then(() => {
        document.documentElement.dir = i18n.dir();
        createRoot(document.getElementById("root")).render(
          <QueryClientProvider client={client}>
            <Link href="/other">Other dashboard</Link>
            <Link href="/">RGE dashboard</Link>
            <Link href="/?sheets=authorized#inventory-sources">OAuth return</Link>
            <Switch><Route path="/other"><p>Other page</p></Route>
              <Route><InventorySourcesSection variant="compact" /></Route></Switch>
          </QueryClientProvider>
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
    let failSheets = false;
    const syncActions: string[] = [];
    let phase3a = false;
    let syncMode = "inactive";
    let pendingSheetsRefresh: Promise<void> | undefined;
    let sheetsRequests = 0;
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
      if (path === "/api/inventory/google-sheets") {
        sheetsRequests++;
        if (pendingSheetsRefresh) await pendingSheetsRefresh;
        if (failSheets) return route.fulfill({ status: 503, body: "Unavailable" });
        return route.fulfill(status === "denied" ?
          { status: 403, json: { code: "accessRequired" } } : { json: { available: true, status, workspaceId,
            ...(phase3a ? { dataset: { spreadsheetId: "fixture", tabId: 7, title: "Listings", mapping: {} }, sync: {
              mode: syncMode, state: "success", freshness: "fresh", total: 4, available: 3, unavailable: 1,
              invalid: 0, warnings: 0, lastSuccessfulAt: "2026-11-29T17:00:00.000Z", nextSyncAt: null, error: null,
            } } : {}),
          } });
      }
      if (path.endsWith("/sync")) {
        const { action } = route.request().postDataJSON();
        syncActions.push(action);
        syncMode = action === "pause" ? "paused" : "active";
        return route.fulfill({ json: { sync: { mode: syncMode, state: "success", freshness: "fresh",
          total: 4, available: 3, unavailable: 1, invalid: 0, warnings: 0,
          lastSuccessfulAt: "2026-11-29T17:00:00.000Z", nextSyncAt: null, error: null } } });
      }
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
    await editor.getByRole("button", { name: dictionary.rgeSheets.copy, exact: true }).waitFor();
    await editor.getByText(dictionary.rgeSheets.copyHelp, { exact: true }).waitFor();
    assert.equal(await editor.count(), 1);

    status = "configuring";
    await load("?sheets=authorized#inventory-sources");
    await sheetsSource.getByText(dictionary.rgeSheets.status.configuring).waitFor();
    await sheetsSource.getByText(dictionary.rgeSheets.syncInactive).waitFor();
    await sheetsSource.getByTestId("rge-google-sheets").waitFor();
    const closeSheets = page.getByRole("button", { name: dictionary.rgeSheets.close, exact: true });
    assert.equal(await closeSheets.count(), 1);
    assert.equal(await closeSheets.getAttribute("aria-expanded"), "true");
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
    let releaseSheetsRefresh!: () => void;
    pendingSheetsRefresh = new Promise(resolve => { releaseSheetsRefresh = resolve; });
    const requestStarted = page.waitForRequest(request => request.url().endsWith("/api/inventory/google-sheets"));
    await page.bringToFront();
    const refresh = page.evaluate(() => (window as unknown as { refreshInventory(): Promise<void> }).refreshInventory());
    try {
      await requestStarted;
      assert.equal(await closeSheets.getAttribute("aria-expanded"), "true");
      assert.equal(await editor.getByRole("checkbox").isChecked(), true);
      assert.equal(await grid.isVisible(), true);
    } finally {
      releaseSheetsRefresh();
      pendingSheetsRefresh = undefined;
    }
    await refresh;
    await page.getByTestId("button-inventory-sources-retry").waitFor();
    assert.equal(await editor.getByLabel(dictionary.rgeSheets.url).inputValue(), privateSheet);
    assert.equal(await editor.getByLabel(dictionary.rgeSheets.tab, { exact: true }).inputValue(), "7");
    assert.equal(await editor.getByLabel(dictionary.rgeSheets.fields.address, { exact: true }).inputValue(), "3");
    assert.equal(await editor.getByRole("checkbox").isChecked(), true);
    assert.equal(await grid.count(), 1);
    assert.equal(await editor.count(), 1);
    assert.equal(await closeSheets.count(), 1);
    await closeSheets.click();
    await editor.waitFor({ state: "detached" });
    await sheetsSource.getByRole("button", { name: dictionary.rgeSheets.setup, exact: true }).click();
    await sheetsSource.getByTestId("rge-google-sheets").waitFor();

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

    // A denial from a prior visit must not suppress the connector on a later SPA visit.
    await page.getByRole("link", { name: "Other dashboard" }).click();
    await page.getByText("Other page").waitFor();
    status = "disconnected";
    await page.getByRole("link", { name: "RGE dashboard" }).click();
    await page.getByTestId("button-inventory-add-another-source").click();
    await sheetsConnector.waitFor();

    // A background failure on remount keeps the last authorized result.
    await page.getByRole("link", { name: "Other dashboard" }).click();
    failSheets = true;
    const previousRequests = sheetsRequests;
    await page.getByRole("link", { name: "RGE dashboard" }).click();
    await page.getByTestId("button-inventory-add-another-source").click();
    await sheetsConnector.waitFor();
    assert.ok(sheetsRequests > previousRequests);
    failSheets = false;

    // Workspace selection in another tab while the inventory component is unmounted.
    await page.getByRole("link", { name: "Other dashboard" }).click();
    await second.goto(url + "/other");
    workspaceId = "c";
    status = "denied";
    await second.evaluate(() => localStorage.setItem("inbox-workspace-changed", "new-workspace"));
    await page.getByRole("link", { name: "RGE dashboard" }).click();
    await page.getByTestId("button-inventory-add-another-source").click();
    assert.equal(await sheetsConnector.count(), 0);

    // An OAuth return can arrive while the cache still contains the previous denial.
    await page.getByRole("link", { name: "Other dashboard" }).click();
    await page.getByText("Other page").waitFor();
    status = "configuring";
    await page.getByRole("link", { name: "OAuth return" }).click();
    await editor.getByRole("button", { name: dictionary.rgeSheets.reconnect, exact: true }).waitFor();
    await sheetsSource.getByText(dictionary.rgeSheets.status.configuring).waitFor();
    assert.equal(new URL(page.url()).searchParams.has("sheets"), false);
    phase3a = true;
    status = "connected";
    await page.evaluate(() => (window as unknown as { refreshInventory(): Promise<void> }).refreshInventory());
    await sheetsSource.getByText(dictionary.rgeSheets.syncInactive).waitFor();
    assert.deepEqual(syncActions, [], "saved settings do not activate inventory");
    await sheetsSource.getByRole("button", { name: dictionary.rgeSheets.sync.activate }).click();
    await sheetsSource.getByRole("button", { name: dictionary.rgeSheets.sync.now }).click();
    await sheetsSource.getByRole("button", { name: dictionary.rgeSheets.sync.pause }).click();
    const [resumeResponse] = await Promise.all([
      page.waitForResponse((response) => {
        const request = response.request();
        return new URL(request.url()).pathname.endsWith("/sync") &&
          request.method() === "POST" && request.postDataJSON()?.action === "resume";
      }),
      sheetsSource.getByRole("button", { name: dictionary.rgeSheets.sync.resume }).click(),
    ]);
    assert.equal(resumeResponse.ok(), true);
    assert.deepEqual(syncActions, ["activate", "sync", "pause", "resume"]);
    await second.close();
    await context.close();
  }
});
