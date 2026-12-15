import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import he from "../client/src/locales/he.json";
import es from "../client/src/locales/es.json";

test("Prospect qualification, campaign preview and reporting preserve dashboard-independent content", { timeout: 120_000 }, async (t) => {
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
        localStorage.setItem("prospect-ai-onboarding-complete:fixture-merchant", "1");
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
            <ProspectAI />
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
    "components/settings/ProspectIntelligencePanel", "components/settings/ProspectOutreachQueuePanel", "components/prospectAi/MessageCreationModal", "components/prospectAi/ProspectTemplateEditor", "components/ui/button",
  ].map(name => ({ content: readFileSync(`client/src/${name}.tsx`, "utf8"), extension: "tsx" }))));

  const resources = { en, he, es };
  type Locale = keyof typeof resources;
  const row = {
    contactId: "fixture-prospect", name: "Taller נווה", company: "Fixture Company",
    email: "fixture@example.invalid", intelligence: { analysisStatus: "completed", reviewStatus: "pending", leadScore: 90 },
  };
  const scheduledAt = "2026-11-30T15:00:00Z";
  const subject = "Hola {{business_name}}";
  const body = "Gracias por tu tiempo — תודה";
  const submitted: unknown[] = [];
  const previews: unknown[] = [];
  for (const width of [390, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, timezoneId: "UTC" });
    const origin = "https://outreach.fixture.test";
    const writes: string[] = [];
    let allowQueueFixture = false;
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (req.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      if (req.method() !== "GET") {
        writes.push(url.pathname);
        if (req.method() === "PATCH" && url.pathname.endsWith("/prospect-outreach/settings")) {
          submitted.push(req.postDataJSON());
          return route.fulfill({ json: { settings: {} } });
        }
        if (req.method() === "POST" && url.pathname.endsWith("/prospect-outreach/preview-message")) {
          previews.push(req.postDataJSON());
          return route.fulfill({ json: { preview: {
            contactId: row.contactId, prospectName: row.name, mode: "use_my_template",
            subject, body, unresolvedTokens: [],
          } } });
        }
        if (allowQueueFixture && req.method() === "POST" && url.pathname.endsWith("/queue/preview")) {
          return route.fulfill({ json: { preview: { selectedCount: 1, willQueue: 1, skips: [] } } });
        }
        if (allowQueueFixture && req.method() === "POST" && url.pathname.endsWith("/prospect-outreach/queue")) {
          return route.fulfill({ json: { preview: { selectedCount: 1, willQueue: 1 }, queuedContactIds: [row.contactId] } });
        }
        return route.fulfill({ status: 403 });
      }
      if (url.pathname.endsWith("/prospect-ai/status")) return route.fulfill({ json: { activated: true, plan: "pro", remaining: 500, monthlyQuota: 500, used: 0 } });
      if (url.pathname.endsWith("/inbox-unread")) return route.fulfill({ json: { conversations: [{
        conversationId: "fixture-thread", contactId: row.contactId, name: row.name, company: row.company,
        unreadCount: 2, lastMessageAt: scheduledAt, lastMessageDirection: "inbound", lastMessagePreview: "Thanks for reaching out.",
      }, {
        conversationId: "fixture-bounce-thread", contactId: "fixture-bounce", name: "Bounce fixture",
        unreadCount: 0, lastMessageAt: scheduledAt, lastMessageDirection: "outbound",
        lastMessagePreview: "Original outgoing message", bounced: true,
      }] } });
      if (url.pathname.endsWith("/prospect-intelligence")) return route.fulfill({ json: { items: [allowQueueFixture
        ? { ...row, campaignReady: true, intelligence: { ...row.intelligence, reviewStatus: "approved" } }
        : row] } });
      if (url.pathname.endsWith("/prospect-intelligence/fixture-prospect")) return route.fulfill({ json: { item: row } });
      if (url.pathname.endsWith("/prospect-outreach/queue")) return route.fulfill({ json: { items: [{
        id: "scheduled-queue-item", batchId: "fixture-batch", contactId: row.contactId, prospectName: row.name,
        selectedChannel: "email", recipientIdentity: row.email, queueStatus: "queued",
        attempts: 0, scheduledAt, createdAt: scheduledAt,
      }, ...[
        ["sent", null], ["sent", "gmail_permanent_bounce"], ["skipped", "marketing_suppressed"], ["failed", "provider_failure"],
      ].map(([queueStatus, lastError], index) => ({
        id: `history-${index}`, batchId: "fixture-history", contactId: row.contactId, prospectName: row.name,
        selectedChannel: "email", recipientIdentity: row.email, queueStatus, lastError,
        attempts: 1, sentAt: scheduledAt, createdAt: scheduledAt, subjectSnapshot: "A long original campaign subject available in row details",
      }))] } });
      if (url.pathname.endsWith("/prospect-outreach/dashboard")) return route.fulfill({ json: { queued: 0, settings: { dailySendLimit: 40 } } });
      if (url.pathname.endsWith("/prospect-ai/activity")) return route.fulfill({ json: {
        events: [{ id: "fixture-event", type: "outreach", label: "Fixture campaign event", createdAt: "2026-11-29T12:00:00Z", status: "sent" }],
      } });
      return route.fulfill({ json: {} });
    });
    async function load(tab: string, locale: Locale) {
      await page.goto(`${origin}/app/prospect-ai?tab=${tab}&locale=${locale}`);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: result.outputFiles[0].text });
    }
    async function switchTo(locale: Locale) {
      await page.evaluate(lang => (window as unknown as { changeLocale: (value: string) => Promise<void> }).changeLocale(lang), locale);
    }
    async function layout(locale: Locale) {
      assert.equal(await page.locator('[data-prospect-ai-layout="shell"]').getAttribute("dir"), locale === "he" ? "rtl" : "ltr");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
    for (const [locale, dict] of Object.entries(resources) as [Locale, typeof en][]) {
      const labels = dict.prospectAiOutreach;
      const before = writes.length;
      await load("review", locale);
      await page.getByTestId("pi-review-table").getByText(row.name, { exact: true }).click();
      const detail = page.getByRole("dialog");
      await detail.getByText(row.name, { exact: true }).first().waitFor();
      await detail.getByText(labels.needsReview, { exact: true }).first().waitFor();
      await layout(locale);

      await load("activity", locale);
      await page.getByRole("heading", { name: labels.prospectActivity }).waitFor();
      await page.getByTestId("prospect-activity-timeline").getByText("Fixture campaign event").waitFor();
      await page.getByTestId("activity-filter-outreach").click();
      await layout(locale);

      await load("inbox", locale);
      await page.getByTestId("prospect-inbox-open-fixture-prospect").getByText(row.name).waitFor();
      assert.equal(await page.getByTestId("prospect-inbox-open-fixture-prospect").getAttribute("href"), "/app/inbox/fixture-prospect?conversation=fixture-thread");
      const bounced = page.getByTestId("prospect-inbox-open-fixture-bounce");
      await bounced.getByTestId("prospect-inbox-bounced").getByText(dict.prospectAiUx.bounced).waitFor();
      await bounced.getByText(dict.prospectAiUx.outgoingPreview, { exact: true }).waitFor();
      assert.equal(await bounced.getByText(dict.prospectAiUx.incomingPreview, { exact: true }).count(), 0);
      await page.getByTestId("prospect-inbox-open-fixture-prospect").getByText(dict.prospectAiUx.incomingPreview, { exact: true }).waitFor();
      assert.equal(await page.locator('[role="tab"][data-state="active"]').getByText("2", { exact: true }).count(), 1);
      await layout(locale);

      await load("won", locale);
      const won = page.getByTestId("prospect-ai-won-tab");
      await won.getByTestId("prospect-won-empty").waitFor();
      await Promise.all([
        page.waitForResponse(response => new URL(response.url()).searchParams.get("filter") === "last_30_days"),
        won.getByRole("button", { name: labels.last30Days }).click(),
      ]);
      await layout(locale);

      await load("campaign", locale);
      const scheduleCell = page.getByTestId("po-queue-row-scheduled-queue-item");
      const region = { en: "en-US", he: "he-IL", es: "es-419" };
      await scheduleCell.getByText(new Intl.DateTimeFormat(region[locale], {
        dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
      }).format(new Date(scheduledAt))).waitFor();
      const history = page.getByTestId("po-campaign-history");
      assert.equal(await history.getAttribute("open"), null);
      await history.locator("summary").click();
      await history.getByText(dict.prospectAiUx.bounced, { exact: true }).waitFor();
      await history.getByText(dict.prospectAiUx.suppressed, { exact: true }).waitFor();
      const bouncedRow = history.getByTestId("po-queue-row-history-1");
      for (const text of ["A long original campaign subject available in row details", dict.prospectAiUx.bounceDetail]) {
        const trigger = bouncedRow.getByRole("button", { name: new RegExp(text) });
        await trigger.focus();
        await page.keyboard.press("Enter");
        await page.getByRole("dialog").getByText(text, { exact: true }).waitFor();
        await page.keyboard.press("Escape");
        await trigger.and(page.locator(":focus")).waitFor();
      }
      await history.locator("summary").click();
      const limits = page.getByText(dict.prospectAiUx.sendingSettings, { exact: true });
      await limits.click();
      await page.locator("#po-daily-limit").waitFor();
      await limits.click();
      await page.getByTestId("pi-outreach-instructions-configure").click();
      const settings = page.getByRole("dialog");
      await settings.getByTestId("pi-message-mode-use_my_template").check();
      await settings.getByTestId("pi-template-subject").fill(subject);
      await settings.getByTestId("pi-template-body").fill(body);
      const alternate = locale === "he" ? "es" : "he";
      await switchTo(alternate);
      await settings.getByRole("button", { name: resources[alternate].prospectAiOutreach.previewMessage, exact: true }).click();
      await settings.getByTestId("pi-preview-body").getByText(body).waitFor();
      assert.equal(await settings.getByTestId("pi-template-subject").inputValue(), subject);
      assert.equal(await settings.getAttribute("dir"), alternate === "he" ? "rtl" : "ltr");
      await layout(alternate);
      assert.equal(writes.length, before);
      await settings.getByTestId("pi-preview-prospect").click();
      await page.getByRole("option", { name: /Fixture Company/ }).click();
      assert.equal(writes.length, before);
      await settings.getByTestId("pi-preview-for-prospect").click();
      await settings.getByTestId("pi-preview-result").getByText(row.name, { exact: true }).waitFor();
      await settings.getByTestId("pi-preview-body").getByText(body).waitFor();
      await switchTo(locale);
      await settings.getByTestId("pi-preview-result").getByText(row.name, { exact: true }).waitFor();
      assert.equal(writes.length, before + 1);
      await Promise.all([
        page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith("/prospect-outreach/settings")),
        settings.getByTestId("pi-outreach-instructions-save").click(),
      ]);
      assert.deepEqual(writes.slice(before), [
        "/api/growth-tools/prospect-outreach/preview-message", "/api/growth-tools/prospect-outreach/settings",
      ]);
    }
    allowQueueFixture = true;
    const beforeQueue = writes.length;
    await load("review", "en");
    await page.getByTestId("pi-row-fixture-prospect").getByRole("checkbox").click();
    await page.getByTestId("pi-queue-outreach").click();
    await page.getByTestId("pi-confirm-queue").click();
    await page.getByTestId("prospect-outreach-queue").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("tab"), "campaign");
    assert.deepEqual(writes.slice(beforeQueue), [
      "/api/growth-tools/prospect-outreach/queue/preview", "/api/growth-tools/prospect-outreach/queue",
    ]);
    await page.close();
  }
  assert.equal(previews.length, 6);
  for (const payload of previews) assert.deepEqual(payload, previews[0]);
  assert.equal((previews[0] as { contactId: string }).contactId, row.contactId);
  assert.equal(submitted.length, 6);
  for (const payload of submitted) assert.deepEqual(payload, submitted[0]);
  assert.equal((submitted[0] as { outreachInstructions: { templateBody: string } }).outreachInstructions.templateBody, body);
});
