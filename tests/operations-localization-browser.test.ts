import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import he from "../client/src/locales/he.json";
import es from "../client/src/locales/es.json";

test("Team, billing and support keep their state and canonical actions across locales", { timeout: 120_000 }, async (t) => {
  if (process.env.OPERATIONS_LOCALE_BROWSER_TEST !== "1") return t.skip("Set OPERATIONS_LOCALE_BROWSER_TEST=1 to run Chromium");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH, headless: true });
  t.after(() => browser.close());

  const result = await build({
    stdin: {
      loader: "tsx", resolveDir: process.cwd(), contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
        import { Settings } from "./client/src/pages/Settings";
        import { HelpCenter } from "./client/src/pages/HelpCenter";
        import { UsageWarningBanner } from "./client/src/components/UsageWarningBanner";
        import { LanguageSelector } from "./client/src/components/LanguageSelector";
        import { changeLanguage } from "./client/src/lib/i18n";
        import { Toaster } from "./client/src/components/ui/toaster";
        window.changeLocale = changeLanguage;
        const queryClient = new QueryClient({ defaultOptions: { queries: {
          retry: false,
          queryFn: async ({ queryKey }) => { const response = await fetch(queryKey[0]); if (!response.ok) throw new Error("Fixture failure"); return response.json(); },
        } } });
        changeLanguage(new URL(location.href).searchParams.get("locale")).then(() =>
          createRoot(document.getElementById("root")).render(
            <QueryClientProvider client={queryClient}>
              <LanguageSelector />
              {location.pathname === "/help" ? <HelpCenter /> : <>
                <UsageWarningBanner conversationsUsed={1000} conversationsLimit={1000} planName="Pro" />
                <Settings />
              </>}
              <Toaster />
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
          contents: args.path === "subscription" ? "export const useSubscription = () => ({ data: {} });"
            : 'export const useAuth = () => ({ user: { id: "fixture-merchant" }, name: "Fixture user", sessionAligned: true });',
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
    "pages/Settings", "pages/HelpCenter", "components/UsageWarningBanner", "components/LanguageSelector",
    "components/ui/button", "components/ui/input", "components/ui/dialog", "components/ui/switch",
    "components/ui/dropdown-menu",
  ].map(name => ({ content: readFileSync(`client/src/${name}.tsx`, "utf8"), extension: "tsx" }))));

  const dictionaries = { en, he, es };
  type Locale = keyof typeof dictionaries;
  const origin = "https://operations.fixture.test";
  const team = [
    { id: "owner", ownerId: "fixture-merchant", memberId: "fixture-merchant", name: "Ari כהן", email: "owner@example.invalid", role: "owner", status: "active" },
    { id: "pending", ownerId: "fixture-merchant", name: "Lucía נווה", email: "pending@example.invalid", role: "member", status: "pending" },
  ];
  for (const width of [390, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.setDefaultTimeout(12000);
    const writes: Array<{ path: string; payload: unknown }> = [];
    let plan: "free" | "trial" | "pro" = "free";
    let feedbackFails = false;
    const draft = "Gracias — תודה";
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (req.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      const path = url.pathname;
      if (path === "/api/users/auto-reply-settings") return route.fulfill({ json: { businessDays: [1, 2, 3, 4, 5] } });
      if (req.method() !== "GET") {
        writes.push({ path, payload: req.postDataJSON() });
        if (path === "/api/team") return route.fulfill({ json: { deliveryStatus: "sent" } });
        if (path === "/api/user/language") return route.fulfill({ json: { ok: true } });
        if (path === "/api/subscription/portal") return route.fulfill({ status: 503, json: {} });
        if (path === "/api/help-feedback") return route.fulfill({ status: feedbackFails ? 503 : 200, json: {} });
        return route.fulfill({ status: 403 });
      }
      if (path === "/api/team") return route.fulfill({ json: team });
      if (["/api/channel-health", "/api/channels", "/api/integrations", "/api/phones"].includes(path)) return route.fulfill({ json: [] });
      if (path === "/api/subscription") return route.fulfill({ json: {
        limits: { plan: plan === "pro" ? "pro" : "free", planName: plan === "pro" ? "Pro" : "Free",
          usersCount: 2, usersLimit: plan === "free" ? 1 : -1, isInTrial: plan === "trial", trialDaysRemaining: 2 },
        subscription: {
          isPaidSubscriber: plan === "pro", trialIncludesAIBrain: plan === "trial", trialPlan: plan === "trial" ? "pro_ai" : null,
          currentPeriodEnd: plan === "pro" ? "2026-12-01T12:00:00Z" : null,
        },
      } });
      return route.fulfill({ json: {} });
    });

    async function load(path: string, locale: Locale) {
      await page.goto(`${origin}${path}?locale=${locale}`);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: result.outputFiles[0].text });
    }
    async function changeLocale(locale: Locale) {
      await page.evaluate(lang => (window as unknown as { changeLocale: (value: string) => Promise<void> }).changeLocale(lang), locale);
    }
    for (const [locale, dict] of Object.entries(dictionaries) as [Locale, typeof en][]) {
      const before = writes.length;
      const labels = dict.operationsSettings;
      const alternate = ({ en: "he", he: "es", es: "en" } as const)[locale];
      const alternateLabels = dictionaries[alternate].operationsSettings;
      plan = "free";
      await load("/app/settings", locale);
      await page.getByText(labels.freeLimit, { exact: true }).waitFor();
      assert.equal(await page.getByTestId("input-team-invite-email").isDisabled(), true);
      await page.getByTestId("banner-usage-warning").getByText(dict.inboxUi.youVeReachedYourConversationLimit).waitFor();
      assert.equal(await page.getByRole("button", { name: labels.removeMember.replace("{{name}}", team[0].name) }).count(), 0);
      await page.getByRole("button", { name: labels.removeMember.replace("{{name}}", team[1].name) }).waitFor();

      await page.getByText(labels.freeLimit, { exact: true }).locator("..").getByRole("button").click();
      const upgrade = page.getByTestId("modal-upgrade");
      await upgrade.getByText(labels.inviteMore, { exact: true }).waitFor();
      await changeLocale(alternate);
      await upgrade.getByText(alternateLabels.inviteMore, { exact: true }).waitFor();
      assert.equal(await upgrade.getAttribute("dir"), alternate === "he" ? "rtl" : "ltr");
      assert.equal(writes.length, before);
      await page.keyboard.press("Escape");

      plan = "trial";
      await load("/app/settings", locale);
      await page.getByText(labels.proTrial, { exact: true }).waitFor();

      plan = "pro";
      await load("/app/settings", locale);
      const inviteEmail = "new-member@example.invalid";
      await page.getByTestId("input-team-invite-email").fill(inviteEmail);
      await page.getByTestId("language-selector").click();
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/api/user/language")),
        page.getByTestId(`language-option-${alternate}`).click(),
      ]);
      assert.equal(await page.getByTestId("input-team-invite-email").inputValue(), inviteEmail);
      assert.equal(await page.evaluate(() => document.documentElement.dir), alternate === "he" ? "rtl" : "ltr");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      assert.equal(writes.length, before + 1);
      await page.getByRole("button", { name: alternateLabels.invite, exact: true }).click();
      await page.getByText(dictionaries[alternate].teamInvite.sent, { exact: true }).waitFor();
      await page.getByRole("button", { name: alternateLabels.manageStripe }).click();
      await page.getByText(alternateLabels.portalFailed, { exact: true }).waitFor();
      assert.deepEqual(writes.slice(before), [
        { path: "/api/user/language", payload: { language: alternate, expectedAccountId: "fixture-merchant" } },
        { path: "/api/team", payload: { email: inviteEmail } },
        { path: "/api/subscription/portal", payload: null },
      ]);

      await load("/help", locale);
      await page.locator('[data-testid^="button-article-"]').first().click();
      await page.getByRole("button", { name: labels.helpNo, exact: true }).click();
      await page.getByRole("textbox", { name: labels.helpImprove }).fill(draft);
      await changeLocale(alternate);
      assert.equal(await page.getByRole("textbox", { name: alternateLabels.helpImprove }).inputValue(), draft);
      assert.equal(writes.length, before + 3);
      feedbackFails = true;
      await page.getByRole("button", { name: alternateLabels.helpSend }).click();
      await page.getByText(alternateLabels.helpFailed, { exact: true }).waitFor();
      feedbackFails = false;
      await page.getByRole("button", { name: alternateLabels.helpSend }).click();
      await page.getByText(alternateLabels.helpFeedbackThanks, { exact: true }).waitFor();
      assert.deepEqual(writes.at(-1), writes.at(-2));
      assert.equal((writes.at(-1)?.payload as { feedback: string }).feedback, draft);
    }
    await page.close();
  }
});
