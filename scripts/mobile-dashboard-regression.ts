import assert from "node:assert/strict";
import { chromium, webkit, devices, type CDPSession, type Locator, type Page } from "playwright";

const origin = new URL(process.env.MOBILE_AUDIT_URL ?? "http://127.0.0.1:4173").origin;
assert.ok(/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin), "Requires a loopback static build");
const engine = process.env.MOBILE_AUDIT_WEBKIT ? webkit : chromium;
const browser = await engine.launch({
  executablePath: process.env.MOBILE_AUDIT_CHROMIUM,
});
const userId = "audit-user";
const timestamp = new Date().toISOString();
const fixtureReply = "Unsent fixture draft";
const rows = Array.from({ length: 60 }, (_, i) => ({
  contact: { id: `fixture-contact-${i}`, name: `Fixture Contact ${i}`, phone: "+15550100000", createdAt: timestamp, pipelineStage: "Lead", tag: "Lead", source: "whatsapp", tags: [] },
  conversation: { id: `fixture-thread-${i}`, contactId: `fixture-contact-${i}`, channel: "whatsapp", status: "open", lastMessageAt: timestamp },
  channel: "whatsapp",
  unreadCount: 0,
  lastMessage: "Fixture message",
  lastMessageAt: timestamp,
}));

async function fixture(
  page: Page,
  language: string,
  requests: string[],
  { signedIn = true, allowReply = false } = {},
) {
  const fixtureRows = allowReply ? rows.map(row => ({
    ...row,
    contact: { ...row.contact, whatsappId: row.contact.phone },
  })) : rows;
  let sentFixtureReply = false;
  await page.routeWebSocket("**/*", () => { /* Keep fixture sockets local and inert. */ });
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    requests.push(`${request.method()} ${url.pathname}`);
    if (request.method() === "POST" && url.pathname === "/api/auth/login") {
      signedIn = true;
      return route.fulfill({ json: { success: true } });
    }
    if (request.method() === "PATCH" && url.pathname === "/api/user/language" && signedIn) {
      language = request.postDataJSON().language;
      return route.fulfill({ json: { ok: true } });
    }
    if (url.pathname === "/api/auth/me" && !signedIn) return route.fulfill({ status: 401, json: {} });
    if (request.method() === "POST" && url.pathname === "/api/inbox/activity/ack") return route.fulfill({ json: { count: 0 } });
    if (allowReply && request.method() === "POST" && url.pathname === "/api/contacts/fixture-contact-0/send" &&
        request.postDataJSON().content === fixtureReply && request.postDataJSON().channel === "whatsapp") {
      sentFixtureReply = true;
      return route.fulfill({ json: { success: true } });
    }
    if (request.method() !== "GET") return route.fulfill({ status: 405, json: {} });
    const contact = fixtureRows.find(row => url.pathname === `/api/contacts/${row.contact.id}`);
    const responses: Record<string, unknown> = {
      "/api/auth/me": { id: userId, name: "Mobile Fixture", email: "fixture@example.test", language, emailVerifiedAt: timestamp },
      "/api/subscription": { subscription: { plan: "pro", status: "active", isPaidSubscriber: true }, limits: { conversationsLimit: 1000, conversationsUsed: 1, canSendMessages: false, workflowsEnabled: true, integrationsEnabled: true } },
      "/api/activation-status": { hasAnyMessagingChannel: true },
      "/api/inbox/channel-status": { workspaceId: userId, hasAnyMessagingChannel: true },
      "/api/inbox/activity": { count: 0 },
      "/api/inbox/workspaces": { currentWorkspaceId: userId, workspaces: [{ id: userId, name: "Fixture", role: "owner" }] },
      "/api/inbox": fixtureRows,
      "/api/contacts": fixtureRows.map(row => row.contact),
      "/api/contacts/activity": { contacts: fixtureRows.map(row => row.contact), nextCursor: null },
      "/api/templates/realtor-growth-engine": { entitlement: { status: "purchased" } },
      "/api/shopify/merchant-engine/status": { connected: true, eligible: true, activated: true, outboundMessagingEnabled: false },
      "/api/shopify/connection-status": { connected: true, shop: "fixture.myshopify.com" },
      "/api/inbox/whatsapp-availability": { available: true },
    };
    if (/^\/api\/conversations\/[^/]+\/messages$/.test(url.pathname)) {
      const messages = sentFixtureReply && url.pathname.includes("/fixture-thread-0/") ? [{
        id: "fixture-reply", direction: "outbound", content: fixtureReply, contentType: "text",
        status: "sent", createdAt: timestamp,
      }] : [];
      return route.fulfill({ headers: { "X-Inbox-Reply-Revision": "fixture-revision", "X-Inbox-Ai-Epoch": "0" }, json: messages });
    }
    return route.fulfill({ json: contact ? { contact: contact.contact, conversations: [contact.conversation] } :
      responses[url.pathname] ?? [] });
  });
  await page.addInitScript(() => {
    const entries: PerformanceEntry[] = [];
    for (const type of ["longtask", "event"]) {
      if (PerformanceObserver.supportedEntryTypes.includes(type)) {
        new PerformanceObserver(list => entries.push(...list.getEntries()))
          .observe({ type, buffered: true, ...(type === "event" ? { durationThreshold: 16 } : {}) });
      }
    }
    Object.assign(window, { mobileAuditEntries: entries });
  });
}

const isBaseline = process.env.MOBILE_AUDIT_BASELINE === "1";
const isThrottled = process.env.MOBILE_AUDIT_THROTTLE === "1";
const metricsOnly = process.env.MOBILE_AUDIT_METRICS_ONLY === "1";

async function assertUnlocked(page: Page) {
  await page.waitForFunction(() =>
    getComputedStyle(document.body).pointerEvents !== "none" &&
    !document.body.hasAttribute("data-scroll-locked"),
  );
}

async function assertHittable(target: Locator) {
  assert.ok(await target.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  }), "The control must receive the touch at its center");
}

async function swipeList(cdp: CDPSession, list: Locator) {
  const bounds = await list.boundingBox();
  assert.ok(bounds && bounds.height > 100);
  const x = Math.round(bounds.x + bounds.width / 2);
  const y = Math.round(bounds.y + bounds.height - 24);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let step = 1; step <= 8; step++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - step * 10 }] });
  }
  // Pause before release so the next tap isn't consumed to stop momentum scrolling.
  await new Promise(resolve => setTimeout(resolve, 180));
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

async function runMobileRegression() {
  const context = await browser.newContext({ ...devices[engine === webkit ? "iPhone 13" : "Pixel 7"], viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const requests: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) errors.push(message.text());
  });
  await fixture(page, "en", requests);
  if (process.env.MOBILE_AUDIT_TRACE) {
    await context.tracing.start({ screenshots: true, snapshots: true });
  }
  const cdp = engine === chromium ? await context.newCDPSession(page) : undefined;
  await cdp?.send("Performance.enable");
  if (isThrottled && cdp) {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 93_750 });
  }
  page.setDefaultTimeout(isThrottled ? 20000 : 10000);
  await page.goto(origin + "/app/inbox", { waitUntil: "domcontentloaded", timeout: 10000 });
  const inbox = page.getByTestId("unified-inbox");
  await inbox.waitFor().catch(async error => { console.error({ requests, errors, url: page.url(), body: (await page.locator("body").innerText()).slice(0, 1000) }); throw error; });
  const first = page.locator('[data-testid^="inbox-item-"]').first();
  await first.waitFor().catch(async error => { console.error({ requests, errors, url: page.url(), body: (await page.locator("body").innerText()).slice(0, 1000) }); throw error; });
  const more = page.getByTestId("mobile-nav-more");
  const getShell = () => page.evaluate(() => ({
    bodyPointer: getComputedStyle(document.body).pointerEvents,
    bodyScrollLocked: document.body.hasAttribute("data-scroll-locked"),
    desktopNavMounted: Boolean(document.querySelector("#desktop-sidebar-navigation")),
    dialog: Boolean(document.querySelector('[role="dialog"]')),
    rowsMounted: document.querySelectorAll('[data-testid^="inbox-item-"]').length,
    nestedNavLinks: document.querySelectorAll("nav:has([data-testid=mobile-nav-more]) a a").length,
  }));
  const listShell = await getShell();
  await assertHittable(first);
  const start = performance.now();
  await first.tap();
  await page.getByTestId("inbox-selected-contact-name").waitFor();
  const openMs = Math.round(performance.now() - start);
  const threadShell = await getShell();
  const composer = page.getByTestId("input-message");
  await composer.tap();
  await page.waitForFunction(() => !document.querySelector<HTMLTextAreaElement>('[data-testid="input-message"]')?.readOnly);
  await composer.pressSequentially("A fixture draft");
  assert.equal(await composer.inputValue(), "A fixture draft");
  await composer.blur();
  await page.getByTestId("button-back-inbox").tap();
  await first.waitFor();
  await more.tap();
  await page.getByRole("dialog").waitFor();
  await page.setViewportSize({ width: 768, height: 430 });
  await page.locator("#desktop-sidebar-navigation").waitFor();
  if (!isBaseline) await page.getByRole("dialog").waitFor({ state: "detached", timeout: 3000 });
  const breakpointShell = await getShell();
  const metrics = (await cdp?.send("Performance.getMetrics"))?.metrics;
  const timings = await page.evaluate(() => {
    const entries = (window as unknown as { mobileAuditEntries: PerformanceEntry[] }).mobileAuditEntries;
    const longTasks = entries.filter(entry => entry.entryType === "longtask");
    return {
      longTasks: longTasks.length,
      longTaskMs: Math.round(longTasks.reduce((sum, entry) => sum + entry.duration, 0)),
      maxObservedEventMs: Math.max(0, ...entries.filter(entry => entry.entryType === "event").map(entry => entry.duration)),
    };
  });
  const requestCounts: Record<string, number> = {};
  for (const request of requests) requestCounts[request] = (requestCounts[request] ?? 0) + 1;
  console.log(JSON.stringify({ isThrottled, listShell, threadShell, breakpointShell, openMs,
    apiRequests: requests.length, requestCounts, timings, errors,
    rendering: metrics?.filter(metric => ["LayoutDuration", "RecalcStyleDuration", "LayoutCount", "RecalcStyleCount"].includes(metric.name)),
  }));
  if (!isBaseline) {
    assert.ok(!listShell.desktopNavMounted);
    assert.equal(listShell.nestedNavLinks, 0);
    assert.equal(threadShell.rowsMounted, 0);
    assert.equal(breakpointShell.bodyPointer, "auto");
    assert.ok(!breakpointShell.bodyScrollLocked);
    assert.deepEqual(errors.filter(error => !error.includes("will cause a hydration error") && !error.includes("cannot contain a nested")), []);
  }
  if (isBaseline) await page.keyboard.press("Escape");
  await assertUnlocked(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await more.waitFor();
  const viewportMismatch = await more.evaluate(button => {
    // Emulate a keyboard that shrinks the visual viewport while the layout viewport stays put.
    const root = document.documentElement;
    const oldValue = root.style.getPropertyValue("--app-height");
    root.style.setProperty("--app-height", "460px");
    const dockBottom = button.closest("nav")!.parentElement!.getBoundingClientRect().bottom;
    root.style.setProperty("--app-height", oldValue);
    return Math.round(dockBottom - 460);
  });
  console.log(JSON.stringify({ dockBelowSimulatedVisualViewportPx: viewportMismatch }));
  if (!isBaseline) assert.equal(viewportMismatch, 0);
  if (process.env.MOBILE_AUDIT_TRACE) {
    await context.tracing.stop({ path: process.env.MOBILE_AUDIT_TRACE });
  }
  await context.close();

  if (!isBaseline && !metricsOnly) {
    for (const [language, width] of [["en", 320], ["es", 360], ["he", 375], ["en", 390], ["es", 414], ["he", 430], ["en", 768]] as const) {
      if (process.env.MOBILE_AUDIT_WIDTH && Number(process.env.MOBILE_AUDIT_WIDTH) !== width) continue;
      const mobile = await browser.newContext({
        ...devices[engine === webkit || language === "he" ? "iPhone 13" : "Pixel 7"],
        viewport: { width, height: 844 },
        serviceWorkers: "block",
      });
      try {
        const app = await mobile.newPage();
        app.setDefaultTimeout(isThrottled ? 20000 : 10000);
        const matrixRequests: string[] = [];
        const runtimeErrors: string[] = [];
        app.on("pageerror", error => runtimeErrors.push(error.message));
        app.on("console", message => {
          if (message.text().startsWith("[AuthenticatedApp] render error")) runtimeErrors.push(message.text());
        });
        await fixture(app, language, matrixRequests, { signedIn: width !== 320, allowReply: width === 390 });
        await app.goto(origin + "/app/inbox", { waitUntil: "domcontentloaded" });
        if (width === 320) {
          await app.waitForURL("**/auth?redirect=*");
          await app.goto(origin + "/auth?mode=login&redirect=%2Fapp%2Finbox", { waitUntil: "domcontentloaded" });
          await app.getByTestId("language-selector").tap();
          await app.getByTestId("language-option-es").tap();
          await app.waitForFunction(() => document.documentElement.lang === "es");
          await app.getByRole("menu").waitFor({ state: "detached" });
          await app.getByTestId("language-selector").tap();
          await app.getByTestId("language-option-en").tap();
          await app.getByRole("menu").waitFor({ state: "detached" });
          await app.locator("#email").fill("fixture@example.test");
          await app.getByTestId("input-password").fill("local-fixture");
          await app.locator('form button[type="submit"]').tap();
        }
        const firstRow = app.locator('[data-testid^="inbox-item-"]').first();
        await firstRow.waitFor().catch(async error => {
          console.error({ width, url: app.url(), matrixRequests, body: (await app.locator("body").innerText()).slice(0, 1000) });
          throw error;
        });
        await app.waitForFunction(locale =>
          document.documentElement.lang === locale &&
          document.documentElement.dir === (locale === "he" ? "rtl" : "ltr"), language);

        const openMore = app.getByTestId("mobile-nav-more");
        if (width < 768) {
          await assertHittable(openMore);
          const filter = app.getByTestId("button-channel-filter");
          for (let repeat = 0; repeat < 2; repeat++) {
            await openMore.tap();
            const menu = app.getByRole("dialog");
            await menu.waitFor();
            assert.equal(await menu.getAttribute("dir"), language === "he" ? "rtl" : "ltr");
            await menu.getByRole("button").first().tap();
            await menu.waitFor({ state: "detached" });
            await assertUnlocked(app);
            await filter.tap();
            await app.getByRole("dialog").waitFor();
            await filter.tap();
            await app.getByRole("dialog").waitFor({ state: "detached" });
            await assertUnlocked(app);
          }

          if (engine === chromium && width === 390) {
            const touch = await mobile.newCDPSession(app);
            const list = app.getByTestId("inbox-conversation-list");
            await touch.send("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: 34 } });
            assert.ok(await openMore.evaluate(button => {
              const dock = button.closest("nav")?.parentElement;
              const main = document.querySelector("main");
              if (!dock || !main) return false;
              return getComputedStyle(dock).paddingBottom === "34px" &&
                main.getBoundingClientRect().bottom - parseFloat(getComputedStyle(main).paddingBottom) <=
                  dock.getBoundingClientRect().top + 1;
            }));
            await touch.send("Emulation.setSafeAreaInsetsOverride", { insets: {} });
            await swipeList(touch, list);
            await app.waitForFunction(() => (document.querySelector('[data-testid="inbox-conversation-list"]')?.scrollTop ?? 0) > 30);
            await openMore.tap();
            await app.getByRole("dialog").getByRole("button").first().tap();
            await assertUnlocked(app);
            const scrollBefore = await list.evaluate(node => node.scrollTop);
            await swipeList(touch, list);
            await app.waitForFunction(previous =>
              (document.querySelector('[data-testid="inbox-conversation-list"]')?.scrollTop ?? 0) > previous + 30, scrollBefore);
            const visible = await list.evaluate(node => {
              const { x, y, width } = node.getBoundingClientRect();
              return document.elementFromPoint(x + width / 2, y + 25)
                ?.closest('[data-testid^="inbox-item-"]')?.getAttribute("data-testid");
            });
            assert.ok(visible);
            await app.getByTestId(visible).tap();
            await app.getByTestId("button-back-inbox").tap();
            await list.waitFor();
            assert.ok(await list.evaluate(node => node.scrollTop) > scrollBefore);
            const secondTab = await mobile.newPage();
            await secondTab.goto("about:blank");
            await secondTab.bringToFront();
            await app.bringToFront();
            await secondTab.close();
            await assertHittable(openMore);
          }
        }

        await firstRow.tap();
        await app.getByTestId("inbox-selected-contact-name").waitFor();
        await app.getByTestId("button-mobile-crm-details").tap();
        const details = app.getByTestId("mobile-crm-sheet");
        await details.getByTestId("inbox-lead-details-panel").waitFor().catch(async error => {
          console.error({ width, matrixRequests, body: (await app.locator("body").innerText()).slice(-1500) });
          throw error;
        });
        const copilot = details.getByTestId("button-copilot-collapse");
        const expanded = await copilot.getAttribute("aria-expanded");
        await copilot.tap();
        assert.notEqual(await copilot.getAttribute("aria-expanded"), expanded);
        await details.getByRole("button").first().tap();
        await details.waitFor({ state: "detached" });
        await assertUnlocked(app);
        const composer = app.getByTestId("input-message");
        await composer.tap();
        await composer.fill(fixtureReply);
        await app.setViewportSize({ width, height: 410 });
        assert.equal(await composer.inputValue(), fixtureReply);
        await composer.blur();
        if (width === 390) {
          await app.setViewportSize({ width, height: 844 });
          const [sent] = await Promise.all([
            app.waitForResponse(response => response.url() === origin + "/api/contacts/fixture-contact-0/send"),
            app.getByTestId("button-send-message").tap(),
          ]);
          assert.ok(sent.ok());
          await app.getByText(fixtureReply, { exact: true }).waitFor();
        }
        await app.setViewportSize({ width: 844, height: width });
        await app.getByTestId("button-mobile-crm-details").tap();
        await details.waitFor();
        await details.getByRole("button").first().tap();
        await details.waitFor({ state: "detached" });
        await assertUnlocked(app);

        if (width < 768) {
          await app.setViewportSize({ width, height: 844 });
          await app.getByTestId("button-back-inbox").tap();
          await firstRow.waitFor();
          await app.getByTestId("mobile-nav-followups").tap();
          await app.waitForURL("**/app/followups");
          await app.getByTestId("toggle-calendar-view").tap();
          await app.getByTestId("calendar-view").waitFor();
          await app.getByTestId("toggle-pipeline-view").tap();
          await app.getByTestId("pipeline-view").waitFor();
          await app.getByTestId("mobile-nav-inbox").tap();
          await firstRow.waitFor();
          if (width === 390) {
            await app.getByTestId("mobile-nav-contacts").tap();
            await app.getByTestId("contacts-title").waitFor();
            await app.getByTestId("button-add-contact").tap();
            await app.getByRole("dialog").waitFor();
            await app.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).tap();
            await assertUnlocked(app);
            for (const [id, path, destination] of [
              ["automation", "workflows", app.getByTestId("button-create-workflow")],
              ["integrations", "integrations", app.getByTestId("tab-native")],
              ["settings", "settings", app.getByRole("heading", { name: "Settings", exact: true })],
              ["ai-brain", "ai-brain", app.getByRole("heading", { level: 1 })],
              ["realtor-growth-engine", "templates/realtor-growth-engine", app.getByRole("heading", { level: 1 })],
              ["ecommerce-growth-engine", "ecommerce-growth-engine", app.getByTestId("ecommerce-growth-engine-dashboard")],
            ] as const) {
              await openMore.tap();
              const item = app.getByTestId(`mobile-menu-${id}`);
              assert.equal(await item.evaluate(node => node.closest("a")?.parentElement?.closest("a")), null);
              await item.tap();
              await app.waitForURL(url => url.pathname.startsWith(`/app/${path}`));
              await destination.waitFor().catch(async error => {
                console.error({ id, url: app.url(), runtimeErrors, body: (await app.locator("body").innerText()).slice(0, 1000) });
                throw error;
              });
              await assertUnlocked(app);
            }
            await openMore.tap();
            const languageMenu = app.getByTestId("language-selector");
            for (const locale of ["es", "he", "en"]) {
              await languageMenu.tap();
              const saved = app.waitForResponse(response => {
                const request = response.request();
                return request.method() === "PATCH" && response.url() === origin + "/api/user/language" &&
                  request.postDataJSON().language === locale && response.ok();
              });
              await app.getByTestId(`language-option-${locale}`).tap();
              await saved;
              await app.getByRole("menu").waitFor({ state: "detached" });
              await app.waitForFunction(language => {
                const { lang, dir } = document.documentElement;
                return lang === language && dir === (language === "he" ? "rtl" : "ltr");
              }, locale);
            }
            await app.getByRole("dialog").getByRole("button").first().tap();
            await assertUnlocked(app);
          }
        }
        assert.deepEqual(runtimeErrors, []);
        console.log(`Passed ${width}px ${language} portrait and 844×${width} landscape`);
      } finally {
        await mobile.close();
      }
    }

  }
}

async function runDesktopRegression() {
  for (const width of [1024, 1280]) {
    const desktop = await browser.newPage({ viewport: { width, height: 800 }, serviceWorkers: "block" });
    try {
      desktop.setDefaultTimeout(8000);
      await fixture(desktop, "en", []);
      await desktop.goto(origin + "/app/inbox", { waitUntil: "domcontentloaded" });
      await desktop.locator("#desktop-sidebar-navigation").waitFor();
      assert.equal(await desktop.getByTestId("mobile-nav-more").count(), 0);

      const rows = desktop.getByTestId("inbox-conversation-list").locator('[data-testid^="inbox-item-"]');
      const column = desktop.getByTestId("inbox-copilot-column");
      await rows.first().click();
      await column.getByTestId("inbox-lead-details-panel").waitFor();
      const before = await column.boundingBox();
      const conversation = await desktop.getByTestId("inbox-chat-composer").boundingBox();
      assert.ok(before && conversation);
      assert.ok(before.x >= conversation.x + conversation.width - 2, "Copilot sits beside the conversation");
      assert.equal(await desktop.getByTestId("button-mobile-crm-details").isVisible(), false);

      const mountedColumn = await column.elementHandle();
      await rows.nth(1).click();
      await desktop.waitForFunction(() =>
        document.querySelector('[data-testid="inbox-selected-contact-name"]')?.textContent === "Fixture Contact 1",
      );
      await column.getByTestId("inbox-lead-details-panel").waitFor();
      assert.ok(await column.evaluate((element, original) => element === original, mountedColumn));
      assert.deepEqual(await column.boundingBox(), before);
      await rows.first().waitFor();

      await desktop.getByTestId("sidebar-followups").click();
      await desktop.getByTestId("view-toggle").waitFor();
      console.log(`Passed desktop Copilot position, conversation switching and navigation at ${width}px`);
    } finally {
      await desktop.close();
    }
  }
}

try {
  const desktopOnly = process.env.MOBILE_AUDIT_DESKTOP_ONLY === "1";
  if (!desktopOnly) await runMobileRegression();
  if (desktopOnly || (!isBaseline && !metricsOnly)) await runDesktopRegression();
} finally {
  await browser.close();
}
