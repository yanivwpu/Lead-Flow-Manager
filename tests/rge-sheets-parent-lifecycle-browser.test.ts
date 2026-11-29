import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import { RGE_TEMPLATE_DETAIL_PATH } from "../shared/rgePaths";

test("the RGE parent can remount Sheets after a focus session probe without discarding a private draft", { timeout: 90_000 }, async t => {
  if (process.env.AGENT_PAGE_BROWSER_TEST !== "1") return t.skip("Chromium runs in RGE CI");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH, headless: true });
  t.after(() => browser.close());
  const script = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { useEffect } from "react";
      import { createRoot } from "react-dom/client";
      import { QueryClientProvider } from "@tanstack/react-query";
      import { useLocation, Link } from "wouter";
      import { AuthProvider, useAuth } from "./client/src/lib/auth-context";
      import { queryClient } from "./client/src/lib/queryClient";
      import { RealtorGrowthEngine } from "./client/src/pages/RealtorGrowthEngine";
      import { TooltipProvider } from "./client/src/components/ui/tooltip";
      import { RGE_TEMPLATE_DETAIL_PATH } from "./shared/rgePaths";
      function Route() {
        const [location] = useLocation();
        const { user, isLoading, sessionAligned } = useAuth();
        useEffect(() => {
          if (user) document.body.dataset.sessionGeneration = String(Number(document.body.dataset.sessionGeneration || 0) + 1);
        }, [user]);
        if (isLoading || (user && !sessionAligned)) return null;
        if (!user) return <p>Session ended</p>;
        return <><Link href="/other">Other page</Link><Link href={RGE_TEMPLATE_DETAIL_PATH}>RGE</Link>
          {location === RGE_TEMPLATE_DETAIL_PATH && <RealtorGrowthEngine />}</>;
      }
      window.resetTemplateQuery = () => queryClient.resetQueries({ queryKey: ["/api/templates/realtor-growth-engine"], exact: false });
      createRoot(document.getElementById("root")).render(
        <QueryClientProvider client={queryClient}><AuthProvider><TooltipProvider><Route /></TooltipProvider></AuthProvider></QueryClientProvider>);
    ` },
    bundle: true, write: false, platform: "browser", jsx: "automatic",
    alias: { "@": "./client/src", "@shared": "./shared", "@assets": "./attached_assets" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": '{"PROD":true}' },
    loader: { ".css": "empty", ".png": "dataurl", ".svg": "dataurl", ".webp": "dataurl" },
    logOverride: { "empty-import-meta": "silent" },
  });
  const context = await browser.newContext();
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);

  let holdTemplate: Promise<void> | undefined;
  await context.route("https://rge-parent.fixture.test/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    if (path === "/api/auth/me") return route.fulfill({ json: { id: "fixture", language: "en" } });
    if (path === "/api/templates/realtor-growth-engine") {
      if (holdTemplate) await holdTemplate;
      return route.fulfill({ json: { entitlement: { status: "installed" }, onboardingComplete: true } });
    }
    if (path === "/api/inventory/status") return route.fulfill({ json: { canUse: true, featureEnabled: true, rgeInstalled: true } });
    if (path === "/api/inventory/sources") return route.fulfill({ json: { sources: [] } });
    if (path === "/api/inventory/google-sheets") return route.fulfill({ json: { available: true, status: "configuring", workspaceId: "fixture" } });
    if (path.endsWith("/tabs")) return route.fulfill({ json: { tabs: [{ id: 7, title: "Listings" }] } });
    if (path.endsWith("/headers")) return route.fulfill({
      json: { headers: ["ID", "Listing Type", "Status", "Address"], mapping: { id: 0, transaction: 1, status: 2 } },
    });
    if (path.endsWith("/preview")) return route.fulfill({ json: {
      preview: { total: 1, valid: 1, invalid: 0, warnings: 0, duplicateCount: 0, duplicateIds: [], issues: [], samples: [] }, proof: "fixture",
    } });
    if (path === "/api/agent-page/neighborhoods") return route.fulfill({ json: { pages: [] } });
    if (path === "/api/workflows") return route.fulfill({ json: [] });
    return route.fulfill({ json: {} });
  });
  await page.goto("https://rge-parent.fixture.test" + RGE_TEMPLATE_DETAIL_PATH);
  page.on("pageerror", error => t.diagnostic(error.message));
  page.on("console", message => { if (message.type() === "error") t.diagnostic(message.text()); });
  await page.addScriptTag({ content: script.outputFiles[0].text });
  const card = page.getByTestId("inventory-source-card-google_sheets");
  const editor = card.getByTestId("rge-google-sheets");
  await card.getByRole("button", { name: en.rgeSheets.setup, exact: true }).click();
  const sheet = "https://docs.google.com/spreadsheets/d/fixture/edit";
  await editor.getByLabel(en.rgeSheets.url).fill(sheet);
  await editor.getByRole("button", { name: en.rgeSheets.loadTabs }).click();
  await editor.getByLabel(en.rgeSheets.tab, { exact: true }).selectOption("7");
  await editor.getByLabel(en.rgeSheets.fields.address, { exact: true }).selectOption("3");
  await editor.getByRole("button", { name: en.rgeSheets.preview }).click();
  await editor.getByRole("checkbox").check();

  await editor.evaluate(node => { (node as HTMLElement).dataset.retained = "true"; });
  const generation = Number(await page.locator("body").getAttribute("data-session-generation"));
  const second = await context.newPage();
  await second.bringToFront();
  const sessionProbe = page.waitForResponse(res => res.url().endsWith("/api/auth/me"));
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await sessionProbe;
  await page.waitForFunction(previous => Number(document.body.dataset.sessionGeneration) > previous, generation);
  assert.equal(await editor.getAttribute("data-retained"), "true");
  assert.equal(await editor.getByRole("checkbox").isChecked(), true);

  let releaseTemplate!: () => void;
  holdTemplate = new Promise(resolve => { releaseTemplate = resolve; });
  const reset = page.evaluate(() => (window as unknown as { resetTemplateQuery(): Promise<void> }).resetTemplateQuery());
  try {
    await page.getByTestId("state-loading").waitFor();
    await editor.waitFor({ state: "detached" });
  } finally {
    holdTemplate = undefined;
    releaseTemplate();
  }
  await reset;
  await editor.getByRole("checkbox").waitFor();
  assert.equal(await editor.getByLabel(en.rgeSheets.url).inputValue(), sheet);
  assert.equal(await editor.getByLabel(en.rgeSheets.tab, { exact: true }).inputValue(), "7");
  assert.equal(await editor.getByLabel(en.rgeSheets.fields.address, { exact: true }).inputValue(), "3");
  assert.equal(await editor.getByRole("checkbox").isChecked(), true);

  await page.getByRole("link", { name: "Other page" }).click();
  await page.getByRole("link", { name: "RGE", exact: true }).click();
  await card.getByRole("button", { name: en.rgeSheets.setup, exact: true }).waitFor();
  assert.equal(await editor.count(), 0);
});
