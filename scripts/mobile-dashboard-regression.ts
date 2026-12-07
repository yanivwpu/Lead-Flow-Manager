import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, webkit, devices, type CDPSession, type Locator, type Page, type WebSocketRoute } from "playwright";

const origin = new URL(process.env.MOBILE_AUDIT_URL ?? "http://127.0.0.1:4173").origin;
assert.ok(/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin), "Requires a loopback static build");
const engine = process.env.MOBILE_AUDIT_WEBKIT ? webkit : chromium;
const browser = await engine.launch({
  executablePath: process.env.MOBILE_AUDIT_CHROMIUM,
});
const userId = "audit-user";
const timestamp = new Date().toISOString();
const fixtureReply = "Unsent fixture draft";
const dashboardBenchmark = process.env.MOBILE_AUDIT_DASHBOARD_BENCHMARK === "1";
const rows = Array.from({ length: dashboardBenchmark ? 350 : 60 }, (_, i) => ({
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
  { signedIn = true, allowReply = false, diagnosticsAdmin = false, layout = false, onSocket }: {
    signedIn?: boolean;
    allowReply?: boolean;
    diagnosticsAdmin?: boolean;
    layout?: boolean;
    onSocket?: (socket: WebSocketRoute) => void;
  } = {},
) {
  const fixtureRows = allowReply ? rows.map(row => ({
    ...row,
    contact: { ...row.contact, whatsappId: row.contact.phone },
  })) : rows;
  const contacts = dashboardBenchmark
    ? Array.from({ length: 1500 }, (_, index) => ({
        ...rows[index % rows.length].contact,
        id: `fixture-contact-${index}`,
        name: `Fixture Contact ${index}`,
      }))
    : fixtureRows.map(row => row.contact);
  let sentFixtureReply = false;
  await page.routeWebSocket("**/*", socket => onSocket?.(socket));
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
    if (dashboardBenchmark && url.pathname === "/api/contacts/activity") {
      const start = Number(url.searchParams.get("afterId")?.replace("fixture-contact-", "")) + 1 || 0;
      const end = start + 500;
      return route.fulfill({ json: {
        contacts: contacts.slice(start, end),
        nextCursor: end < contacts.length ? { at: timestamp, id: contacts[end - 1].id } : null,
      } });
    }
    const responses: Record<string, unknown> = {
      "/api/auth/me": { id: userId, name: "Mobile Fixture", email: "fixture@example.test", language, emailVerifiedAt: timestamp,
        ...(diagnosticsAdmin ? { canUseMobileDiagnostics: true } : {}) },
      "/api/subscription": { subscription: { plan: "pro", status: "active", isPaidSubscriber: true }, limits: { ...(layout ? { plan: "pro", effectiveHasAIBrain: true } : {}), conversationsLimit: 1000, conversationsUsed: 1, canSendMessages: false, workflowsEnabled: true, integrationsEnabled: true } },
      ...(layout ? {
        "/api/ai/settings": { aiMode: "full_auto" },
        "/api/ai/usage": {
          plan: "pro", hasAIBrain: true, canUseAuto: true, canUseSuggest: true,
          canUseCopilotIntelligence: true, creditsUsed: 0, monthlyLimit: 1000, creditsRemaining: 1000, creditPercent: 0,
        },
      } : {}),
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

async function verifyProgressiveContacts() {
  const context = await browser.newContext(devices["iPhone 13"]);
  let releasePage!: () => void;
  const pagePending = new Promise<void>(resolve => { releasePage = resolve; });
  try {
    const page = await context.newPage();
    await fixture(page, "en", []);
    await page.route("**/api/contacts/activity**", async route => {
      const second = new URL(route.request().url()).searchParams.has("afterId");
      if (second) await pagePending;
      await route.fulfill({ json: {
        contacts: [rows[second ? 1 : 0].contact],
        nextCursor: second ? null : { at: timestamp, id: rows[0].contact.id },
      } });
    });
    await page.goto(origin + "/app/contacts");
    await page.getByTestId("row-contact-fixture-contact-0").filter({ visible: true }).waitFor();
    const selectAll = page.getByTestId("checkbox-select-all-contacts-mobile");
    assert.equal(await selectAll.isDisabled(), true);
    assert.equal(await page.getByTestId("row-contact-fixture-contact-1").count(), 0);
    releasePage();
    await page.getByTestId("row-contact-fixture-contact-1").filter({ visible: true }).waitFor();
    await selectAll.tap();
    await page.getByTestId("contacts-selected-count").filter({ hasText: "2" }).waitFor();
    const desktop = await browser.newContext();
    try {
      const desktopPage = await desktop.newPage();
      await fixture(desktopPage, "en", []);
      await desktopPage.route("**/api/contacts/activity**", async route => {
        const second = new URL(route.request().url()).searchParams.has("afterId");
        await route.fulfill({ json: {
          contacts: [rows[second ? 1 : 0].contact],
          nextCursor: second ? null : { at: timestamp, id: rows[0].contact.id },
        } });
      });
      await desktopPage.goto(origin + "/app/contacts");
      const exportButton = desktopPage.getByTestId("button-export-contacts");
      const downloading = desktopPage.waitForEvent("download");
      await exportButton.click();
      const download = await downloading;
      const stream = await download.createReadStream();
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      const csv = Buffer.concat(chunks).toString("utf8");
      assert.match(csv, /^"Fixture Contact 0",/m);
      assert.match(csv, /^"Fixture Contact 1",/m);
    } finally {
      await desktop.close();
    }
    console.log("Mobile Contacts renders page one while page two is pending, selects both when complete, and exports on desktop");
  } finally {
    releasePage();
    await context.close();
  }
}

if (process.env.MOBILE_AUDIT_CONTACTS_ONLY === "1") {
  try {
    await verifyProgressiveContacts();
  } finally {
    await browser.close();
  }
  process.exit(0);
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
        const activeSockets = new Set<WebSocketRoute>();
        await fixture(app, language, matrixRequests, {
          signedIn: width !== 320,
          allowReply: width === 390,
          onSocket(socket) {
            activeSockets.add(socket);
            socket.onClose(() => { activeSockets.delete(socket); });
          },
        });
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
          await app.getByTestId("chat-bubble-fixture-reply").getByText(fixtureReply, { exact: true }).waitFor();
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
          await app.getByTestId("toggle-calendar-view").waitFor();
          if (width === 390) {
            assert.equal(activeSockets.size, 1, "Follow-ups reuses the authenticated shell socket");
            const title = "Fixture Calendly booking";
            const appointments = app.waitForResponse(response => response.url() === origin + "/api/appointments");
            for (const socket of activeSockets) socket.send(JSON.stringify({ type: "calendly_booking_confirmed", title }));
            await appointments;
            await app.getByText(title, { exact: true }).waitFor();
          }
          await app.getByTestId("toggle-calendar-view").tap();
          await app.getByTestId("calendar-view").waitFor();
          await app.getByTestId("toggle-pipeline-view").tap();
          await app.getByTestId("pipeline-view").waitFor();
          await app.getByTestId("mobile-nav-inbox").tap();
          await firstRow.waitFor();
          if (width === 390) {
            await app.getByTestId("mobile-nav-contacts").tap();
            await app.getByTestId("contacts-title").waitFor();
            const contacts = app.locator('[data-testid^="row-contact-"]');
            await contacts.first().waitFor();
            assert.equal(await contacts.count(), rows.length);
            await app.setViewportSize({ width: 1024, height: 844 });
            await app.getByTestId("checkbox-select-all-contacts").waitFor();
            assert.equal(await contacts.count(), rows.length);
            await app.setViewportSize({ width, height: 844 });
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

async function benchmarkDashboard() {
  assert.equal(engine, chromium, "Dashboard benchmark requires Chromium CDP");
  const context = await browser.newContext({ ...devices["Pixel 7"], viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(120000);
    const requests: string[] = [];
    const sockets: string[] = [];
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
      if (message.text().startsWith("[AuthenticatedApp] render error")) errors.push(message.text());
    });
    await fixture(page, process.env.MOBILE_AUDIT_LOCALE ?? "en", requests, {
      onSocket: socket => sockets.push(socket.url()),
    });
    await page.addInitScript(() => {
      localStorage.setItem("whachat_cookie_consent", JSON.stringify({
        v: 1, analytics: false, decidedAt: "2026-01-01T00:00:00.000Z", basis: "explicit",
      }));
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    if (isThrottled) {
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 93_750,
      });
    }
    if (process.env.MOBILE_AUDIT_TRACE) await context.tracing.start({ snapshots: true });
    const start = performance.now();
    await page.goto(origin + "/app/inbox", { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.locator('[data-testid^="inbox-item-"]').first().waitFor();
    const startupMs = Math.round(performance.now() - start);
    const startup = await page.evaluate(() => performance.getEntriesByType("resource")
      .filter(entry => entry.name.includes("/assets/") && entry.name.endsWith(".js"))
      .map(entry => {
        const resource = entry as PerformanceResourceTiming;
        return { file: new URL(entry.name).pathname.split("/").at(-1), bytes: resource.encodedBodySize };
      }));
    const routeTimings: Array<{ pass: string; id: string; ms: number; unlockedMs: number }> = [];
    const passes = process.env.MOBILE_AUDIT_COLD_ONLY ? [] : ["first", "warm", "repeat"];
    for (const pass of passes) {
      for (const [id, path, marker, inMore] of [
        ["followups", "/app/followups", page.getByTestId("view-toggle"), false],
        ["contacts", "/app/contacts", page.getByTestId("row-contact-fixture-contact-0").first(), false],
        ["automation", "/app/workflows", page.getByTestId("button-create-workflow"), true],
        ["ai-brain", "/app/ai-brain", page.getByRole("heading", { level: 1 }), true],
        ["integrations", "/app/integrations", page.getByTestId("tab-native"), true],
        ["settings", "/app/settings", page.getByRole("heading", { level: 1 }), true],
        ["realtor-growth-engine", "/app/templates/realtor-growth-engine",
          page.getByRole("heading", { level: 1 }).or(page.getByRole("heading", { name: "Guided launch" })).first(), true],
        ["ecommerce-growth-engine", "/app/ecommerce-growth-engine", page.getByTestId("ecommerce-growth-engine-dashboard"), true],
        ["inbox", "/app/inbox", page.locator('[data-testid^="inbox-item-"]').first(), false],
      ] as const) {
        if (inMore) await page.getByTestId("mobile-nav-more").tap();
        const target = page.getByTestId(`mobile-${inMore ? "menu" : "nav"}-${id}`);
        const started = performance.now();
        await target.tap();
        await page.waitForURL(url => url.pathname.startsWith(path));
        await marker.waitFor().catch(async error => {
          console.error({ pass, id, errors, content: (await page.locator("body").innerText()).slice(0, 500) });
          throw error;
        });
        const ms = Math.round(performance.now() - started);
        if (inMore) await assertUnlocked(page);
        console.log(JSON.stringify({ pass, route: id, ms }));
        routeTimings.push({ pass, id, ms, unlockedMs: Math.round(performance.now() - started) });
        if (id === "contacts") {
          // Alternate back and forth at the same breakpoint with the full list mounted.
          const mountedRows = await page.locator('[data-testid^="row-contact-"]').count();
          const counters = await cdp.send("Memory.getDOMCounters");
          console.log(JSON.stringify({ pass, contactsMounted: mountedRows, counters }));
        }
      }
    }
    const { metrics } = await cdp.send("Performance.getMetrics");
    const longTasks = await page.evaluate(() => {
      const list = (window as unknown as { mobileAuditEntries: PerformanceEntry[] }).mobileAuditEntries
        .filter(entry => entry.entryType === "longtask");
      return { count: list.length, duration: Math.round(list.reduce((sum, entry) => sum + entry.duration, 0)) };
    });
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ startupMs, startup, routeTimings, requests, sockets: sockets.length, longTasks,
      performance: metrics.filter(metric => ["LayoutDuration", "RecalcStyleDuration", "ScriptDuration", "JSHeapUsedSize", "JSEventListeners"].includes(metric.name)),
    }));
    if (process.env.MOBILE_AUDIT_TRACE) await context.tracing.stop({ path: process.env.MOBILE_AUDIT_TRACE });
    if (!isBaseline && passes.length > 0) {
      await page.getByTestId("mobile-nav-contacts").tap();
      const contactRows = page.locator('[data-testid^="row-contact-"]');
      await contactRows.first().waitFor();
      assert.equal(await contactRows.count(), 100);
      await page.getByTestId("button-load-more-contacts").scrollIntoViewIfNeeded();
      await page.waitForFunction(() =>
        document.querySelectorAll('[data-testid^="row-contact-"]').length > 100,
      );
      assert.ok(!requests.some(request => request === "PATCH /api/users/auto-reply-settings"),
        "Reading Settings must not write business hours");
    }
  } finally {
    await context.close();
  }
}

async function runDiagnosticsRegression() {
  const context = await browser.newContext({
    ...devices["Pixel 7"], viewport: { width: 390, height: 844 }, serviceWorkers: "block",
  });
  try {
    const customer = await context.newPage();
    await fixture(customer, "en", []);
    await customer.addInitScript(id => sessionStorage.setItem("crm.mobileDiagnostics.session",
      JSON.stringify({ accountId: id, expires: Date.now() + 60_000 })), userId);
    await customer.goto(origin + "/app/settings");
    await customer.getByTestId("button-delete-account").waitFor({ state: "attached" });
    assert.equal(await customer.getByRole("heading", { name: "Advanced Diagnostics" }).count(), 0);
    const ordinaryRequest = customer.waitForRequest(request =>
      ["/api/inbox", "/api/inbox/rows"].includes(new URL(request.url()).pathname));
    await customer.getByTestId("mobile-nav-inbox").tap();
    assert.equal((await ordinaryRequest).headers()["x-crm-diagnostics"], undefined);
    await customer.close();

    const page = await context.newPage();
    const requests: string[] = [];
    await fixture(page, "en", requests, { diagnosticsAdmin: true });
    const diagnosticHeaders: string[] = [];
    page.on("request", request => {
      if (new URL(request.url()).pathname === "/api/inbox") {
        diagnosticHeaders.push(request.headers()["x-crm-diagnostics"] ?? "");
      }
    });
    await page.goto(origin + "/app/settings", { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Advanced Diagnostics" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "View timing report" }).count(), 0);
    await page.getByRole("button", { name: "Start and open Inbox" }).tap();
    await page.waitForURL("**/app/inbox");
    await page.locator('[data-testid^="inbox-item-"]').first().waitFor();
    await page.evaluate(() => {
      window.dispatchEvent(new Event("vite:preloadError"));
    });
    await page.getByTestId("mobile-nav-contacts").tap();
    await page.locator('[data-testid^="row-contact-"]:visible').first().waitFor();
    await page.getByTestId("mobile-nav-inbox").tap();
    await page.locator('[data-testid^="inbox-item-"]').first().waitFor();
    await page.getByTestId("mobile-nav-more").tap();
    await page.getByTestId("mobile-menu-settings").tap();
    await page.getByRole("button", { name: "View timing report" }).tap();
    const report = await page.getByRole("textbox", { name: "View timing report" }).inputValue();
    const parsed = JSON.parse(report);
    const eventNames = parsed.events.map((item: { event: string }) => item.event);
    for (const event of ["auth-start", "auth-ready", "shell-ready", "route-commit", "first-actionable", "chunk-failed"]) {
      assert.ok(eventNames.includes(event), event);
    }
    assert.ok(parsed.events.some((item: { event: string; route: string; source?: string }) =>
      item.event === "tap-to-actionable" && item.route === "contacts" && item.source === "fresh"));
    assert.ok(parsed.events.some((item: { event: string; route: string; source?: string }) =>
      item.event === "tap-to-actionable" && item.route === "inbox" && item.source === "cached"));
    assert.ok(eventNames.includes("navigation-handler"));
    assert.ok(eventNames.includes("tap-to-location"));
    assert.equal(typeof parsed.navigation.requestToResponseMs, "number");
    if (!process.env.MOBILE_AUDIT_WEBKIT) assert.ok(Array.isArray(parsed.longTasks));
    assert.ok(parsed.resources.some((resource: { kind: string }) => resource.kind === "inbox"));
    assert.ok(diagnosticHeaders.includes("1"));
    assert.doesNotMatch(report, /fixture-contact|fixture-thread|audit-user|localhost|127\.0\.0\.1|Fixture Contact/);
    await page.getByRole("button", { name: "Stop and clear" }).tap();
    await page.getByRole("textbox", { name: "View timing report" }).waitFor({ state: "detached" });
    console.log("Mobile diagnostics opt-in, report privacy, phase capture, and stop passed");
  } finally {
    await context.close();
  }
}

async function runInboxPagesRegression() {
  for (const { language, desktop } of [
    { language: "en", desktop: false }, { language: "es", desktop: false },
    { language: "he", desktop: false }, { language: "en", desktop: true },
  ]) {
    const context = await browser.newContext({
      ...(desktop ? { viewport: { width: 1280, height: 800 } } : devices["Pixel 7"]),
      serviceWorkers: "block",
    });
    try {
      const page = await context.newPage();
      const requests: string[] = [];
      const pageRequests: string[] = [];
      const small = language === "es";
      const fixtureRows = rows.slice(0, small ? 7 : desktop ? 100 : 60);
      let emailTrashed = false;
      const emailRowId = "fixture-thread-6";
      const emailMessageId = "fixture-email-message";
      const sockets: WebSocketRoute[] = [];
      let authenticateReconnect = false;
      await fixture(page, language, requests, { onSocket: socket => {
        sockets.push(socket);
        if (authenticateReconnect) socket.onMessage(data => {
          if (JSON.parse(String(data)).type === "auth") socket.send(JSON.stringify({ type: "auth_success" }));
        });
      } });
      if (small) await page.route(`**/api/messages/${emailMessageId}/trash-email`, route => {
        assert.equal(route.request().method(), "POST");
        emailTrashed = true;
        return route.fulfill({ json: { ok: true, messageId: emailMessageId, conversationId: emailRowId, conversationDeleted: true } });
      });
      const rowPattern = /\/api\/inbox\/rows(?:\?|$)/;
      await page.route(rowPattern, async route => {
        const params = new URL(route.request().url()).searchParams;
        const contactId = params.get("contactId");
        const cursor = params.get("after");
        pageRequests.push(contactId ? "target" : cursor ?? "first");
        const offset = cursor ? Number(cursor) : 0;
        const after = offset + 30;
        return route.fulfill({ json: {
          rows: (contactId ? fixtureRows.filter(item => item.contact.id === contactId) : fixtureRows.slice(offset, after)).filter(item => !emailTrashed || item.conversation.id !== emailRowId).map(item => ({
            id: item.conversation.id, contactId: item.contact.id, conversationId: item.conversation.id,
            contactName: item.contact.name, channel: small && item.conversation.id === emailRowId ? "email" : item.channel,
            lastEmailMessageId: small && item.conversation.id === emailRowId ? emailMessageId : null,
            unreadCount: 0, status: "open",
            tag: item.contact.tag, pipelineStage: item.contact.pipelineStage,
            lastMessage: contactId ? "Updated fixture preview" : item.lastMessage,
            lastMessageAt: contactId ? new Date(Date.now() + 60_000).toISOString() : item.lastMessageAt, crmListed: true,
          })),
          nextCursor: !contactId && after < fixtureRows.length ? String(after) : null,
        } });
      });
      await page.goto(origin + "/app/inbox");
      const first = page.getByTestId("inbox-item-fixture-thread-0");
      await first.waitFor();
      const visibleRows = page.locator('[data-testid^="inbox-item-"]');
      assert.equal(await visibleRows.count(), small ? 7 : 30);
      assert.deepEqual(pageRequests, ["first"]);
      assert.ok(!requests.includes("GET /api/inbox"));
      assert.ok(!requests.includes("GET /api/contacts/fixture-contact-0"));
      if (small) {
        assert.equal(await page.getByTestId("inbox-load-more").count(), 0);
      } else {
        await page.getByTestId("inbox-load-more").click();
        await page.getByTestId("inbox-item-fixture-thread-30").waitFor();
        assert.equal(await visibleRows.count(), 60);
        assert.deepEqual(pageRequests, ["first", "30"]);
        const later = page.getByTestId("inbox-item-fixture-thread-30");
        await later.click();
        await page.getByTestId("inbox-selected-contact-name").waitFor();
        assert.ok(requests.includes("GET /api/contacts/fixture-contact-30"));
        if (!desktop) {
          await page.getByTestId("button-back-inbox").tap();
          await later.waitFor();
          assert.ok(await page.getByTestId("inbox-conversation-list").evaluate(el => el.scrollTop > 0));
        } else {
          await page.getByTestId("inbox-copilot-column").waitFor();
        }
      }
      if (small) {
        assert.equal(sockets.length, 2);
        for (const socket of sockets) socket.send(JSON.stringify({
          type: "new_message", contactId: "fixture-contact-2", conversationId: "fixture-thread-2",
        }));
        await page.getByTestId("inbox-item-fixture-thread-2").getByText("Updated fixture preview").waitFor();
        assert.deepEqual(pageRequests, ["first", "target"]);
        assert.ok(!requests.includes("GET /api/inbox"));
        const fullRefresh = page.waitForResponse(response => {
          const url = new URL(response.url());
          return url.pathname === "/api/inbox/rows" && !url.searchParams.has("contactId");
        });
        for (const socket of sockets) socket.send(JSON.stringify({
          type: "new_message", contactId: "unknown", conversationId: "unknown",
        }));
        await fullRefresh;
        const catchup = page.waitForResponse(response => new URL(response.url()).pathname === "/api/inbox/rows");
        const originalSockets = [...sockets];
        authenticateReconnect = true;
        await Promise.all(originalSockets.map(socket => socket.close({ code: 1012 })));
        assert.equal((await catchup).status(), 200);
        assert.ok(sockets.length > originalSockets.length);
        await page.getByTestId(`button-trash-email-row-${emailRowId}`).tap();
        await page.getByTestId(`inbox-item-${emailRowId}`).waitFor({ state: "detached" });
        assert.ok(emailTrashed);
        assert.equal(new URL(page.url()).pathname, "/app/inbox");
      }
      await page.unroute(rowPattern);
      await page.route(rowPattern, route => route.fulfill({ status: 404, body: "" }));
      if (small) {
        const legacy = page.waitForResponse(response => new URL(response.url()).pathname === "/api/inbox");
        for (const socket of sockets.slice(2)) socket.send(JSON.stringify({ type: "inbox_resync" }));
        assert.equal((await legacy).status(), 200);
      } else {
        await page.reload();
      }
      await first.waitFor();
      assert.ok(requests.includes("GET /api/inbox"));
    } finally {
      await context.close();
    }
  }
  console.log("Lightweight Inbox loads compact pages, restores scroll, catches up after reconnect, and falls back on desktop and mobile in en/es/he");
}

async function verifyInboxClipboard() {
  for (const language of ["en", "es", "he"]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, serviceWorkers: "block" });
    try {
      await fixture(page, language, [], { layout: true, allowReply: true });
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      let uploads = 0;
      let failUpload = false;
      let sends = 0;
      let delayedUpload: Promise<void> | undefined;
      const mediaUrl = "/fixtures/pasted-image.png";
      const aiBodies: string[] = [];
      await page.route("**/api/ai/**", async route => {
        if (route.request().method() === "POST") aiBodies.push(route.request().postData() ?? "");
        await route.fallback();
      });
      await page.route("**/api/media/upload", async route => {
        uploads++;
        assert.match(route.request().postData() ?? "", /name="file"/);
        await delayedUpload;
        await route.fulfill({
          status: failUpload ? 400 : 200,
          json: failUpload ? { error: "Fixture upload failure" } :
            { mediaUrl, mediaType: "image", mediaFilename: "clipboard.png", mimeType: "image/png" },
        }).catch(error => {
          if (!delayedUpload) throw error;
        });
      });
      await page.route("**/api/contacts/*/send", async route => {
        sends++;
        assert.match(route.request().url(), /fixture-contact-0\/send$/);
        const body = route.request().postDataJSON();
        assert.equal(body.channel, "whatsapp");
        assert.equal(body.mediaUrl, mediaUrl);
        assert.equal(body.mediaType, "image");
        assert.equal(body.content, "Caption");
        await route.fulfill({ json: { success: true } });
      });

      await page.goto(origin + "/app/inbox/fixture-contact-0");
      const composer = page.getByTestId("input-message");
      const thumbnail = page.getByTestId("inbox-attachment-preview").locator("img");
      const hint = page.getByTestId("inbox-attachment-hint");
      await page.getByTestId("composer-ai-mode-manual").click();
      await composer.waitFor();
      assert.equal(await page.locator("main").evaluate(el => getComputedStyle(el).direction), language === "he" ? "rtl" : "ltr");

      await composer.focus();
      const pasteShortcut = () => page.keyboard.press("ControlOrMeta+v");
      const text = "Plain text https://example.test";
      await page.evaluate(value => navigator.clipboard.writeText(value), text);
      await pasteShortcut();
      await page.waitForFunction(value => (document.querySelector('[data-testid="input-message"]') as HTMLTextAreaElement)?.value === value, text);
      assert.equal(uploads, 0);

      const pasteImage = (type: string, size: number) => composer.evaluate((element, file) => {
        const data = new DataTransfer();
        data.items.add(new File([new Uint8Array(file.size)], "copied-image", { type: file.type }));
        element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      }, { type, size });

      await pasteImage("image/gif", 32);
      const unsupported = { en: /unsupported/, es: /no es compatible/, he: /אינו נתמך/ }[language];
      await hint.filter({ hasText: unsupported }).waitFor();
      await pasteImage("image/png", 5 * 1024 * 1024 + 1);
      await hint.getByText(/5/).waitFor();
      assert.equal(uploads, 0);

      failUpload = true;
      await pasteImage("image/png", 32);
      await hint.waitFor();
      assert.equal(uploads, 1);
      assert.equal(await thumbnail.count(), 0);
      failUpload = false;

      await page.evaluate(async () => {
        const canvas = document.createElement("canvas");
        const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!), "image/png"));
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      });
      await pasteShortcut();
      await thumbnail.waitFor();
      await page.waitForFunction(() => {
        const image = document.querySelector<HTMLImageElement>('[data-testid="inbox-attachment-preview"] img');
        return image?.complete && image.naturalWidth > 0;
      });
      await pasteShortcut();
      await hint.waitFor();
      assert.equal(uploads, 2);
      assert.equal(sends, 0);
      assert.equal(await composer.inputValue(), text);

      await page.getByTestId("button-remove-attachment").click();
      await thumbnail.waitFor({ state: "detached" });
      const filePicker = page.locator('input[type="file"][accept*="image"]');
      await filePicker.setInputFiles({ name: "picked.png", mimeType: "image/png", buffer: Buffer.from("fixture") });
      await thumbnail.waitFor();
      await page.getByTestId("inbox-item-fixture-thread-1").click();
      await thumbnail.waitFor({ state: "detached" });
      await page.getByTestId("inbox-item-fixture-thread-0").click();
      await page.getByTestId("composer-ai-mode-manual").click();
      await composer.waitFor();

      let releaseUpload!: () => void;
      delayedUpload = new Promise<void>(resolve => { releaseUpload = resolve; });
      try {
        await pasteImage("image/png", 32);
        await page.getByTestId("inbox-attachment-preview").waitFor();
        await page.getByTestId("inbox-item-fixture-thread-1").click();
        await page.getByTestId("inbox-attachment-preview").waitFor({ state: "detached" });
      } finally {
        releaseUpload();
      }
      await page.getByTestId("inbox-item-fixture-thread-0").click();
      await page.getByTestId("composer-ai-mode-manual").click();
      await composer.fill("Caption");
      await pasteImage("image/png", 32);
      await thumbnail.waitFor();
      await page.getByTestId("button-send-message").evaluate(button => {
        (button as HTMLButtonElement).click();
        (button as HTMLButtonElement).click();
      });
      await thumbnail.waitFor({ state: "detached" });
      assert.equal(sends, 1);

      await page.getByTestId("composer-ai-mode-suggest").click();
      await page.waitForFunction(() => {
        const input = document.querySelector<HTMLTextAreaElement>('[data-testid="input-message"]');
        return input && !input.readOnly;
      });
      await pasteImage("image/png", 32);
      await thumbnail.waitFor();
      assert.equal(await page.getByTestId("composer-ai-mode-suggest").getAttribute("aria-pressed"), "true");
      await page.getByTestId("button-remove-attachment").click();

      await page.getByTestId("composer-ai-mode-auto").click();
      await page.getByTestId("auto-mode-passive-input").click();
      await pasteImage("image/png", 32);
      await thumbnail.waitFor();
      assert.equal(await page.getByTestId("composer-ai-mode-manual").getAttribute("aria-pressed"), "true");
      await page.getByTestId("button-remove-attachment").click();

      assert.equal(sends, 1);
      assert.ok(aiBodies.every(body => !/pasted-image|copied-image|clipboard\.png|data:image\//.test(body)));
      console.log(`Passed ${language} clipboard and simulated media delivery`);
    } finally {
      await page.close();
    }
  }
}

async function captureInboxLayout(directory: string) {
  await mkdir(directory, { recursive: true });
  for (const [width, height, language] of [
    [1024, 720, "en"], [1280, 720, "en"], [1440, 810, "es"], [1920, 1080, "he"], [390, 844, "he"],
  ] as const) {
    const mobile = width < 600;
    const page = await browser.newPage({
      viewport: { width, height }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile, serviceWorkers: "block",
    });
    try {
      await fixture(page, language, [], { layout: true });
      await page.goto(origin + "/app/inbox/fixture-contact-0");
      const copilot = page.getByTestId("button-copilot-collapse");
      if (!mobile) await copilot.waitFor();
      for (const mode of ["auto", "manual", "suggest"]) {
        await page.getByTestId(`composer-ai-mode-${mode}`).click();
        const composer = await page.getByTestId("inbox-chat-composer").boundingBox();
        assert.ok(composer && composer.y >= 0 && composer.y + composer.height <= height);
        for (const expanded of [true, false]) {
          if (mobile && expanded) await page.getByTestId("button-mobile-crm-details").click();
          if (!mobile || expanded) {
            if ((await copilot.getAttribute("aria-expanded")) !== String(expanded)) await copilot.click();
            assert.equal(await copilot.getAttribute("aria-expanded"), String(expanded));
          }
          if (mobile && !expanded) await page.getByTestId("inbox-lead-details-panel").waitFor({ state: "hidden" });
          const file = `${width}x${height}-${language}-${mode}-${expanded ? "open" : "closed"}`;
          if (!mobile && mode === "manual" && expanded) {
            const list = await page.getByTestId("inbox-conversation-list").boundingBox();
            assert.ok(list);
            console.log(`${width}×${height} expanded navigation contact list: ${Math.round(list.width)}px`);
          }
          await page.screenshot({ path: join(directory, `${file}.png`), animations: "disabled" });
          if (!mobile) {
            const toggle = page.getByTestId("button-toggle-sidebar");
            await toggle.click();
            await page.screenshot({ path: join(directory, `${file}-nav-collapsed.png`), animations: "disabled" });
            await toggle.click();
          }
          if (mobile && expanded) await page.keyboard.press("Escape");
        }
      }
      const notes = page.getByTestId("button-add-note");
      if (mobile) await page.getByTestId("button-mobile-crm-details").click();
      await notes.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(directory, `${width}x${height}-${language}-team-notes.png`), animations: "disabled" });
      await notes.click();
      await page.getByTestId("textarea-new-note").waitFor();
    } finally {
      await page.close();
    }
  }
}

async function verifyInboxBrowserZoom(directory: string) {
  await mkdir(directory, { recursive: true });
  const comparisonOnly = process.env.MOBILE_AUDIT_ZOOM_BEFORE === "1";
  for (const { width, height } of [{ width: 1280, height: 800 }, { width: 1440, height: 900 }]) {
    const context = await chromium.launchPersistentContext("", {
      executablePath: process.env.MOBILE_AUDIT_CHROMIUM,
      viewport: null,
      args: [`--window-size=${width},${height}`],
    });
    try {
      const page = context.pages()[0];
      const settings = await context.newPage();
      await settings.goto("chrome://settings/appearance");
      await page.bringToFront();
      const zoomTo = async (zoom: number) => {
        await settings.evaluate(factor => {
          const settingsApi = (globalThis as unknown as {
            chrome: { settingsPrivate: { setDefaultZoom: (value: number) => void } };
          }).chrome.settingsPrivate;
          settingsApi.setDefaultZoom(factor);
        }, zoom);
        await page.waitForFunction(factor => Math.abs(devicePixelRatio - factor) < 0.02, zoom);
      };
      await fixture(page, "en", [], { layout: true, allowReply: true });
      await page.route(/\/api\/conversations\/[^/]+\/messages(?:\?|$)/, route => route.fulfill({ json:
        Array.from({ length: 70 }, (_, index) => ({
          id: `zoom-message-${index}`, direction: "outbound",
          content: `Zoom fixture message ${index + 1}`, contentType: "text",
          status: "sent", createdAt: new Date(Date.UTC(2026, 0, 2, 12, index)).toISOString(),
        })),
      }));
      await page.goto(origin + "/app/inbox/fixture-contact-0");
      const latest = page.getByText("Zoom fixture message 70", { exact: true });
      await latest.waitFor();
      const history = page.getByTestId("inbox-conversation-messages");
      const inbox = page.getByTestId("unified-inbox");
      const composer = page.getByTestId("inbox-chat-composer");
      const list = page.getByTestId("inbox-conversation-list");
      await page.getByTestId("composer-ai-mode-auto").click();
      const cdp = await context.newCDPSession(page);
      const capture = async (name: string) => {
        const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
        await writeFile(join(directory, `${width}x${height}-${name}.png`), Buffer.from(data, "base64"));
      };
      for (const percent of [100, 110, 125, 150, 80, 90]) {
        await zoomTo(percent / 100);
        if (!comparisonOnly) {
          await page.waitForFunction(() => {
            const history = document.querySelector('[data-testid="inbox-conversation-messages"]');
            return history && history.scrollHeight - history.scrollTop - history.clientHeight < 2;
          });
        }
        // Let responsive controls and the browser's next paint settle before capturing.
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await capture(`${percent}pct`);
        if (comparisonOnly) continue;
        const [frame, input, pane, tail, listBox] = await Promise.all([
          inbox.boundingBox(), composer.boundingBox(), history.boundingBox(), latest.boundingBox(), list.boundingBox(),
        ]);
        const viewportHeight = await page.evaluate(() => innerHeight);
        assert.ok(frame && input && pane && tail && listBox, `${width} at ${percent}%`);
        assert.ok(Math.abs(frame.y + frame.height - viewportHeight) <= 2);
        assert.ok(Math.abs(input.y + input.height - frame.y - frame.height) <= 2);
        assert.ok(pane.height > 0 && pane.y + pane.height <= input.y + 1);
        assert.ok(tail.y >= pane.y && tail.y + tail.height <= input.y + 1);
        assert.ok(Math.abs(listBox.y + listBox.height - frame.y - frame.height) <= 2);
        const historyTop = await history.evaluate(element => element.scrollTop);
        await list.evaluate(element => { element.scrollTop = 120; });
        assert.equal(await list.evaluate(element => element.scrollTop), 120);
        await list.evaluate(element => { element.scrollTop = 0; });
        const details = page.getByTestId("inbox-copilot-column");
        if (await details.isVisible()) {
          const notes = details.getByTestId("button-add-note");
          await notes.scrollIntoViewIfNeeded();
          await notes.locator('xpath=ancestor::div[contains(@class,"overflow-y-auto")][1]')
            .evaluate(element => { element.scrollTop = 0; });
          assert.equal(await history.evaluate(element => element.scrollTop), historyTop);
        } else {
          await page.getByTestId("button-mobile-crm-details").click();
          await page.getByTestId("mobile-crm-sheet").getByTestId("button-add-note").scrollIntoViewIfNeeded();
          await page.keyboard.press("Escape");
          await page.getByTestId("mobile-crm-sheet").waitFor({ state: "hidden" });
        }
      }
      await zoomTo(1);
      if (!comparisonOnly) {
        for (const mode of ["manual", "suggest", "auto"]) {
          await page.getByTestId(`composer-ai-mode-${mode}`).click();
          assert.equal(await page.getByTestId(`composer-ai-mode-${mode}`).getAttribute("aria-pressed"), "true");
        }
      }
      await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1.5 });
      await page.waitForFunction(() => visualViewport?.scale === 1.5);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await capture("pinch-150pct");
      if (!comparisonOnly) {
        assert.ok(await inbox.evaluate(element => Math.abs(element.getBoundingClientRect().bottom - innerHeight) <= 2));
        await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
        await history.evaluate(async element => {
          if (!element.scrollTop) return;
          await new Promise<void>(resolve => {
            element.addEventListener("scroll", () => resolve(), { once: true });
            element.scrollTop = 0;
          });
        });
        const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
        await cdp.send("Emulation.setDeviceMetricsOverride", {
          width: viewport.width, height: viewport.height - 120, deviceScaleFactor: 1, mobile: false,
        });
        await page.waitForFunction(before => innerHeight < before - 80, viewport.height);
        assert.ok(await inbox.evaluate(element => Math.abs(element.getBoundingClientRect().bottom - innerHeight) <= 2));
        assert.equal(await history.evaluate(element => element.scrollTop), 0);
      }
    } finally {
      await context.close();
    }
  }
}

async function verifyFilteredInboxRefreshDuringPagination() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: "block" });
  let releaseAppend!: () => void;
  const appendPending = new Promise<void>(resolve => { releaseAppend = resolve; });
  try {
    const page = await context.newPage();
    const sockets: WebSocketRoute[] = [];
    await fixture(page, "en", [], { onSocket: socket => sockets.push(socket) });
    const pageRequests: string[] = [];
    const revalidatedPages: string[] = [];
    await page.route(/\/api\/inbox\/rows(?:\?|$)/, async route => {
      const cursor = new URL(route.request().url()).searchParams.get("after");
      pageRequests.push(cursor ?? "first");
      if (cursor && pageRequests.length === 2) await appendPending;
      const start = Number(cursor ?? 0);
      const validator = `"fixture-inbox-${start}"`;
      if (route.request().headers()["if-none-match"] === validator) {
        revalidatedPages.push(cursor ?? "first");
        return route.fulfill({ status: 304 });
      }
      return route.fulfill({ headers: { ETag: validator }, json: {
        rows: rows.slice(start, start + 30).map((item, index) => ({
          id: item.conversation.id,
          conversationId: item.conversation.id,
          contactId: item.contact.id,
          contactName: item.contact.name,
          status: "open",
          channel: index % 2 === 0 ? "whatsapp" : "telegram",
          unreadCount: index === 0 ? 1 : 0,
          lastMessage: item.lastMessage,
          lastMessageAt: item.lastMessageAt,
          crmListed: true,
        })),
        nextCursor: start === 0 ? "30" : null,
      } });
    });
    await page.goto(origin + "/app/inbox");
    await page.getByTestId("inbox-item-fixture-thread-0").waitFor();
    await page.getByTestId("button-channel-filter").click();
    await page.getByRole("checkbox", { name: "Telegram" }).uncheck();
    await page.keyboard.press("Escape");
    const list = page.getByTestId("inbox-conversation-list");
    await list.evaluate(element => { element.scrollTop = 180; });
    const position = await list.evaluate(element => element.scrollTop);
    assert.ok(position > 0);
    assert.equal(await page.getByTestId("inbox-load-more").count(), 0);
    assert.deepEqual(pageRequests, ["first", "30"]);
    const refreshFinished = page.waitForResponse(response =>
      new URL(response.url()).searchParams.get("after") === "30" && pageRequests.length >= 4);
    for (const socket of sockets) socket.send(JSON.stringify({ type: "inbox_resync" }));
    // Leave the append in flight while the resync event is delivered.
    await page.waitForTimeout(250);
    assert.deepEqual(pageRequests, ["first", "30"]);
    releaseAppend();
    await refreshFinished;
    await page.getByTestId("inbox-item-fixture-thread-58").waitFor();
    assert.equal(await page.getByTestId("inbox-item-fixture-thread-59").count(), 0);
    assert.equal(await list.locator('[data-testid^="inbox-item-"]').count(), 30);
    assert.equal(await page.getByTestId("inbox-load-more").count(), 0);
    assert.equal(await list.evaluate(element => element.scrollTop), position);
    assert.deepEqual(pageRequests, ["first", "30", "first", "30"]);
    assert.deepEqual(revalidatedPages, ["first", "30"]);
  } finally {
    releaseAppend();
    await context.close();
  }
  console.log("Filtered discovery retains its page through a WebSocket resync and keeps the list anchored.");
}

async function runInboxSingleTap() {
  for (const lightweight of [false, true]) {
    const context = await browser.newContext({ ...devices["iPhone 13"], serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      await fixture(page, "en", [], { diagnosticsAdmin: true });
      await page.route(/\/api\/inbox\/rows(?:\?|$)/, route => lightweight
        ? route.fulfill({ json: { rows: rows.slice(0, 30).map(item => ({
          id: item.conversation.id, conversationId: item.conversation.id, contactId: item.contact.id,
          contactName: item.contact.name, status: "open", channel: item.channel, crmListed: true,
          tag: item.contact.tag, pipelineStage: item.contact.pipelineStage, unreadCount: 0,
          lastMessage: item.lastMessage, lastMessageAt: item.lastMessageAt,
        })), nextCursor: null } })
        : route.fulfill({ status: 404, body: "" }));
      let releaseDetail!: () => void;
      const detailPending = new Promise<void>(resolve => { releaseDetail = resolve; });
      await page.route("**/api/contacts/fixture-contact-0", async route => {
        await detailPending;
        return route.fallback();
      });
      await page.goto(origin + "/app/settings");
      await page.getByRole("button", { name: "Start and open Inbox" }).tap();
      const row = page.getByTestId("inbox-item-fixture-thread-0");
      await row.waitFor();
      await row.getByRole("link").tap({position:{x:17,y:36}}); // avatar
      await page.waitForURL("**/app/inbox/fixture-contact-0");
      if (lightweight) await page.getByTestId("inbox-center-skeleton").waitFor();
      releaseDetail();
      await page.getByTestId("inbox-selected-contact-name").waitFor();
      await page.getByTestId("input-message").waitFor();
      await page.getByTestId("button-back-inbox").tap();
      for (const position of [{x:70,y:18},{x:94,y:38},{x:235,y:60}]) {
        await row.getByRole("link").tap({ position }); // name, preview, open space
        await page.waitForURL("**/app/inbox/fixture-contact-0");
        await page.getByTestId("input-message").waitFor();
        await page.getByTestId("button-back-inbox").tap();
      }
      if (engine === chromium) {
        const cdp = await context.newCDPSession(page);
        await swipeList(cdp, page.getByTestId("inbox-conversation-list"));
        assert.equal(new URL(page.url()).pathname, "/app/inbox");
      }
      await page.getByTestId("mobile-nav-more").tap();
      await page.getByTestId("mobile-menu-settings").tap();
      await page.getByRole("button", { name: "View timing report" }).tap();
      const report = await page.getByRole("textbox", { name: "View timing report" }).inputValue();
      const events = JSON.parse(report).events.map(item => item.event);
      for (const stage of ["conversation-tap","conversation-handler","conversation-route","conversation-selection","conversation-actionable"]) {
        assert.equal(events.filter(event => event === stage).length, 4, stage);
      }
      if (lightweight) assert.ok(events.includes("conversation-loading"));
      assert.ok(!events.includes("conversation-tap-missed"));
      assert.doesNotMatch(report, /fixture-contact|fixture-thread|Fixture Contact/);
    } finally {
      await context.close();
    }
  }
  console.log("Single taps open avatar, name, preview and blank areas in both Inbox modes.");
}

try {
  const desktopOnly = process.env.MOBILE_AUDIT_DESKTOP_ONLY === "1";
  const inboxScreenshots = process.env.MOBILE_AUDIT_INBOX_SCREENSHOTS;
  const zoomScreenshots = process.env.MOBILE_AUDIT_INBOX_ZOOM;
  if (process.env.MOBILE_AUDIT_INBOX_CLIPBOARD === "1") {
    await verifyInboxClipboard();
  } else if (zoomScreenshots) {
    await verifyInboxBrowserZoom(zoomScreenshots);
  } else if (inboxScreenshots) {
    await captureInboxLayout(inboxScreenshots);
  } else if (process.env.MOBILE_AUDIT_SINGLE_TAP === "1") {
    await runInboxSingleTap();
  } else if (process.env.MOBILE_AUDIT_INBOX_PAGES === "1") {
    await runInboxPagesRegression();
    await verifyFilteredInboxRefreshDuringPagination();
  } else if (process.env.MOBILE_AUDIT_DIAGNOSTICS_ONLY === "1") {
    await runDiagnosticsRegression();
  } else if (dashboardBenchmark) {
    await benchmarkDashboard();
  } else {
    if (!desktopOnly) await runMobileRegression();
    if (desktopOnly || (!isBaseline && !metricsOnly)) await runDesktopRegression();
  }
} finally {
  await browser.close();
}
