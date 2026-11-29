import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import he from "../client/src/locales/he.json";
import es from "../client/src/locales/es.json";

test("Settings preserves profile drafts and canonical preferences across dashboard locales", { timeout: 120_000 }, async (t) => {
  if (process.env.SETTINGS_LOCALE_BROWSER_TEST !== "1") return t.skip("Set SETTINGS_LOCALE_BROWSER_TEST=1 to run Chromium");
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
        import { LanguageSelector } from "./client/src/components/LanguageSelector";
        import { changeLanguage } from "./client/src/lib/i18n";
        import { Toaster } from "./client/src/components/ui/toaster";
        const queryClient = new QueryClient({ defaultOptions: { queries: {
          retry: false,
          queryFn: async ({ queryKey }) => (await fetch(queryKey[0])).json(),
        } } });
        changeLanguage(new URL(location.href).searchParams.get("locale")).then(() =>
          createRoot(document.getElementById("root")).render(
            <QueryClientProvider client={queryClient}>
              <LanguageSelector />
              <Settings />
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
    "pages/Settings", "components/settings/BusinessProfileSettings", "components/LanguageSelector",
    "components/ui/button", "components/ui/input", "components/ui/dialog", "components/ui/switch",
    "components/ui/dropdown-menu",
  ].map(name => ({ content: readFileSync(`client/src/${name}.tsx`, "utf8"), extension: "tsx" }))));

  const resources = { en, he, es };
  type Locale = keyof typeof resources;
  const profile = {
    avatarUrl: null, displayName: "Ari כהן", businessName: "Taller Norte", companyLogo: null,
    publicEmail: "fixture@example.invalid", publicPhone: "+9725550100", publicWebsite: "https://example.invalid",
    aboutText: "Texto original", calendlyConnected: false, publishListingsPublicly: false,
  };
  const origin = "https://settings.fixture.test";
  for (const width of [390, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    const requests: Array<{ path: string; payload: unknown }> = [];
    let savedProfile = profile;
    let profileReadFailure = false;
    let profileSaveFailure = false;
    let initialHoursSave = false;
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (req.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      const path = url.pathname;
      if (path === "/api/users/auto-reply-settings") {
        if (req.method() === "GET") return route.fulfill({ json: { autoReplyEnabled: true, autoReplyMessage: "Texto original" } });
        // Settings already saves the initial days on mount. Count any later requests normally.
        if (!initialHoursSave && JSON.stringify(req.postDataJSON()) === JSON.stringify({ businessDays: [1, 2, 3, 4, 5] })) {
          initialHoursSave = true;
          return route.fulfill({ json: { ok: true } });
        }
      }
      if (req.method() !== "GET") {
        requests.push({ path, payload: req.postDataJSON() });
        if (path === "/api/business-profile") {
          if (profileSaveFailure) return route.fulfill({ status: 400, json: { fieldErrors: { publicEmail: "fixture-technical-detail" } } });
          savedProfile = { ...savedProfile, ...req.postDataJSON() };
          return route.fulfill({ json: savedProfile });
        }
        if (path === "/api/users/preferences" || path === "/api/user/language") return route.fulfill({ json: { ok: true } });
        return route.fulfill({ status: 403 });
      }
      if (path === "/api/business-profile") return profileReadFailure
        ? route.fulfill({ status: 503, json: { error: "fixture-technical-detail" } })
        : route.fulfill({ json: savedProfile });
      if (["/api/team", "/api/phones", "/api/channels", "/api/integrations"].includes(path)) return route.fulfill({ json: [] });
      if (path === "/api/users/preferences") return route.fulfill({ json: { pushEnabled: false, emailEnabled: false } });
      return route.fulfill({ json: {} });
    });
    async function load(locale: Locale) {
      initialHoursSave = false;
      await page.goto(`${origin}/app/settings?locale=${locale}`);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: result.outputFiles[0].text });
    }
    for (const [locale, dict] of Object.entries(resources) as [Locale, typeof en][]) {
      savedProfile = profile;
      const labels = dict.accountSettings;
      const alternate = ({ en: "he", he: "es", es: "en" } as const)[locale];
      const nextLabels = resources[alternate].accountSettings;
      const before = requests.length;
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/api/users/auto-reply-settings") && response.request().method() === "PATCH"),
        load(locale),
      ]);
      const panel = page.getByTestId("business-profile-settings");
      await panel.getByRole("heading", { name: labels.profile }).waitFor({ timeout: 8000 }).catch(async error => {
        throw new Error(`${error.message}\nBrowser errors: ${errors.join(" | ")}\n${await page.locator("body").innerText()}`);
      });
      const displayName = panel.getByLabel(labels.displayName);
      await page.waitForFunction(name => document.querySelector<HTMLInputElement>("#bp-display-name")?.value === name, profile.displayName);
      await displayName.fill("Ari כהן – revised").catch(async error => {
        throw new Error(`${error.message}\nBrowser errors: ${errors.join(" | ")}\n${await page.locator("body").innerText()}`);
      });
      assert.equal(await panel.getByLabel(dict.common.email).getAttribute("dir"), "ltr");
      await page.getByTestId("language-selector").click();
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/api/user/language") && response.request().method() !== "GET"),
        page.getByTestId(`language-option-${alternate}`).click(),
      ]);
      await panel.getByRole("heading", { name: nextLabels.profile }).waitFor();
      await page.waitForFunction(expected => document.documentElement.lang === expected, alternate);
      assert.equal(await page.getByTestId("textarea-auto-reply").inputValue(), "Texto original");
      assert.equal(await panel.getAttribute("dir"), alternate === "he" ? "rtl" : "ltr");
      assert.equal(await panel.getByLabel(nextLabels.displayName).inputValue(), "Ari כהן – revised");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      assert.deepEqual(requests.slice(before), [{ path: "/api/user/language", payload: { language: alternate, expectedAccountId: "fixture-merchant" } }]);
      await panel.getByTestId("button-save-business-profile").click();
      await page.getByText(nextLabels.profileSaved, { exact: true }).waitFor();
      await page.getByRole("switch", { name: nextLabels.emailReminders }).click();
      await page.getByTestId("button-delete-account").click();
      const dialog = page.getByRole("dialog", { name: nextLabels.deleteAccount });
      assert.equal(await dialog.getAttribute("dir"), alternate === "he" ? "rtl" : "ltr");
      await dialog.getByTestId("input-delete-account-confirm").fill("delete");
      assert.equal(await dialog.getByTestId("button-delete-account-confirm").isDisabled(), true);
      await dialog.getByTestId("input-delete-account-confirm").fill("DELETE");
      assert.equal(await dialog.getByTestId("button-delete-account-confirm").isEnabled(), true);
      await dialog.getByRole("button", { name: resources[alternate].common.cancel }).click();
      profileSaveFailure = true;
      await panel.getByTestId("button-save-business-profile").click();
      await page.getByText(nextLabels.invalidFields.replace("{{fields}}", resources[alternate].common.email), { exact: true }).waitFor();
      assert.equal(await page.getByText("fixture-technical-detail").count(), 0);
      profileSaveFailure = false;
      const expectedProfile = {
        displayName: "Ari כהן – revised", businessName: profile.businessName, publicPhone: profile.publicPhone,
        publicEmail: profile.publicEmail, publicWebsite: profile.publicWebsite, aboutText: profile.aboutText, companyLogo: null,
      };
      assert.deepEqual(requests.slice(before), [
        { path: "/api/user/language", payload: { language: alternate, expectedAccountId: "fixture-merchant" } },
        { path: "/api/business-profile", payload: expectedProfile },
        { path: "/api/users/preferences", payload: { emailEnabled: true } },
        { path: "/api/business-profile", payload: expectedProfile },
      ]);
      profileReadFailure = true;
      await load(locale);
      await panel.getByRole("alert").getByText(labels.loadFailed).waitFor();
      profileReadFailure = false;
    }
    await page.close();
  }
});
