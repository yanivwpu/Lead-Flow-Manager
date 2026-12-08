import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { compile } from "@tailwindcss/node";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");

test("Shopify support spacing is present only while the prompt renders", async () => {
  const layout = readFileSync("client/src/pages/AppLayout.tsx", "utf8");
  const wrapper = layout.match(/<div className="([^"]+)">\s*<ShopifySupportContact\s*\/>\s*<\/div>/)?.[1];
  assert.ok(wrapper, "Expected the Shopify support wrapper in AppLayout");

  const stylesheet = resolve("client/src/index.css");
  const tailwind = await compile(readFileSync(stylesheet, "utf8"), {
    base: dirname(stylesheet),
    from: stylesheet,
    onDependency() {},
  });
  const utilities = wrapper.split(/\s+/);
  const browser = await chromium.launch({
    executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined,
    args: ["--no-sandbox"],
  });

  try {
    const page = await browser.newPage({
      viewport: { width: 1707, height: 938 },
      deviceScaleFactor: 1.5,
    });
    await page.setContent(`<!doctype html>
      <style>
        ${tailwind.build(utilities)}
        #shell { position: fixed; inset: 0; display: flex; flex-direction: column; border-top: 1px solid; }
        #inbox { display: flex; flex: 1; min-height: 0; flex-direction: column; }
        #conversation { flex: 1; }
      </style>
      <main id="shell">
        <div id="support" class="${wrapper}"></div>
        <div id="inbox"><div id="conversation"></div><textarea aria-label="Reply"></textarea></div>
      </main>`);
    const measure = () => page.evaluate(() => {
      const support = document.querySelector("#support")!.getBoundingClientRect();
      const inbox = document.querySelector("#inbox")!.getBoundingClientRect();
      const composer = document.querySelector("textarea")!.getBoundingClientRect();
      return {
        supportHeight: support.height,
        inboxTop: inbox.top,
        inboxHeight: inbox.height,
        composerBottom: composer.bottom,
      };
    });

    const empty = { supportHeight: 0, inboxTop: 1, inboxHeight: 937, composerBottom: 938 };
    const initial = await measure();
    console.log("Empty Shopify support slot", initial);
    assert.deepEqual(initial, empty);

    await page.locator("#support").evaluate((slot: HTMLElement) => {
      slot.innerHTML = '<section style="height: 40px"><button>Manage support contact</button></section>';
    });
    assert.deepEqual(await measure(), {
      supportHeight: 52,
      inboxTop: 53,
      inboxHeight: 885,
      composerBottom: 938,
    });
    assert.equal(await page.locator("#support section").evaluate((prompt: HTMLElement) => prompt.offsetLeft), 12);
    await page.getByRole("button", { name: "Manage support contact" }).focus();
    assert.equal(await page.getByRole("button", { name: "Manage support contact" }).evaluate(
      (button: HTMLElement) => document.activeElement === button,
    ), true);

    await page.locator("#support").evaluate((slot: HTMLElement) => slot.replaceChildren());
    assert.deepEqual(await measure(), empty);
  } finally {
    await browser.close();
  }
});
