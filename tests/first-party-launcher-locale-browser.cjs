/** Synthetic browser fixture for the first-party public website chat launcher. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { chromium } = require("playwright");
const { buildWebchatPublicScript } = require("../server/webchatPublicScript.ts");
const { MARKETING_WEBSITE_CHAT_WIDGET_PUBLIC_ID } = require("../shared/marketingWebsiteChatWidget.ts");
const { widgetChromeCopyForLocale } = require("../shared/webchatWidgetLocale.ts");

test("first-party launcher follows marketing URLs and preserves other widget copy", { timeout: 60000 }, async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium", args: ["--no-sandbox"] });
  try {
    for (const [host, id, official] of [
      ["www.whachatcrm.com", MARKETING_WEBSITE_CHAT_WIDGET_PUBLIC_ID, true],
      ["www.whachatcrm.com", "wgt_fixture", false],
      ["merchant.example.invalid", MARKETING_WEBSITE_CHAT_WIDGET_PUBLIC_ID, false],
    ]) {
      const origin = "https://" + host;
      const page = await browser.newPage();
      const loader = buildWebchatPublicScript({ origin });
      await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/widget.js") return route.fulfill({ contentType: "application/javascript; charset=utf-8", body: loader });
        if (url.pathname.endsWith("/settings")) return route.fulfill({ json: {
          launcherStyle: "pill", launcherLabel: "Fixture launcher", locale: "en",
          launcher: { launcherCss: "display:flex", launcherAriaLabel: "Fixture open" },
        } });
        if (route.request().isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en"><body><script src="/widget.js?id=' + id + '"></script></body></html>' });
        return route.abort();
      });
      const launcher = page.getByTestId("wcw-launcher");
      async function verify(locale) {
        await launcher.waitFor();
        const copy = widgetChromeCopyForLocale(locale);
        assert.equal(await launcher.textContent(), official ? copy.launcherLabel : "Fixture launcher");
        assert.equal(await launcher.getAttribute("aria-label"), official ? copy.launcherAriaLabel : "Fixture open");
        if (official) assert.equal(await launcher.getAttribute("dir"), locale === "he" ? "rtl" : "ltr");
      }
      await page.goto(origin + "/he/pricing");
      await verify("he");
      if (official) {
        await launcher.click();
        assert.equal(await launcher.getAttribute("aria-label"), widgetChromeCopyForLocale("he").closeAriaLabel);
        await launcher.click();
        await verify("he");
      }
      await page.reload();
      await verify("he");
      for (const [path, locale] of [["/es/pricing", "es"], ["/pricing", "en"]]) {
        await page.evaluate(path => history.pushState({}, "", path), path);
        await verify(locale);
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
