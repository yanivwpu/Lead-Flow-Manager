import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import en from "../client/src/locales/en.json";
import es from "../client/src/locales/es.json";
import he from "../client/src/locales/he.json";

test("Full Auto exposes editable property outreach and restores the composer after cancel and send", { timeout: 90_000 }, async t => {
  if (process.env.AGENT_PAGE_BROWSER_TEST !== "1") return t.skip("Chromium runs in RGE CI");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH, headless: true });
  t.after(() => browser.close());

  const script = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import React, { useState } from "react";
      import { createRoot } from "react-dom/client";
      import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
      import i18n from "i18next";
      import { initReactI18next } from "react-i18next";
      import { AIComposer } from "./client/src/components/AIComposer";
      import { ListingDetailDialog } from "./client/src/components/inventory/ListingDetailDialog";
      import { usePropertyOutreach } from "./client/src/hooks/usePropertyOutreach";
      import en from "./client/src/locales/en.json";
      import es from "./client/src/locales/es.json";
      import he from "./client/src/locales/he.json";
      const language = window.fixtureLanguage;
      const listingId = "00000000-0000-4000-8000-000000000001";
      const contactId = "00000000-0000-4000-8000-000000000002";
      const conversationId = "00000000-0000-4000-8000-000000000003";
      const messages = [{ role: "assistant", direction: "outbound", id: "last", content: "Welcome" }];
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      function Fixture() {
        const [open, setOpen] = useState(false);
        const [value, setValue] = useState("Existing unrelated draft");
        const property = usePropertyOutreach(contactId, conversationId, () => {});
        return <>
          <button onClick={() => setOpen(true)} data-testid="open-match">Property</button>
          <ListingDetailDialog open={open} onOpenChange={setOpen} contactId={contactId} listingId={listingId}
            fallback={language === "en" ? null : { sheets: { title: "Rio Vista House" }, city: "Rio Vista" }}
            directShareAllowed onInsertComposerDraft={property.attach} />
          <AIComposer value={value} onChange={setValue} onSend={() => property.send(conversationId)}
            conversationId={conversationId} contactId={contactId} aiEnabled hasFullAIBrain businessAiMode="auto"
            messages={messages} channel="whatsapp" propertyOutreach={property.composer} />
          <output data-testid="ordinary-draft">{value}</output>
        </>;
      }
      i18n.use(initReactI18next).init({ lng: language, resources: { en: { translation: en }, es: { translation: es }, he: { translation: he } } })
        .then(() => {
          document.documentElement.dir = i18n.dir();
          createRoot(document.getElementById("root")).render(<QueryClientProvider client={queryClient}><Fixture /></QueryClientProvider>);
        });
    ` },
    bundle: true, write: false, platform: "browser", jsx: "automatic", alias: { "@": "./client/src", "@shared": "./shared" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": '{"PROD":false}' }, loader: { ".css": "empty" },
  });

  for (const [language, dictionary, note] of [
    ["en", en, "Hi John, I found a three-bedroom property for you."],
    ["es", es, "Hola Juan, encontré una propiedad de tres dormitorios."],
    ["he", he, "שלום יואב, מצאתי נכס עם שלושה חדרי שינה."],
  ] as const) {
    const page = await browser.newPage({ viewport: { width: language === "en" ? 1280 : 390, height: 720 } });
    page.setDefaultTimeout(7000);
    const attachment = "Rio Vista · USD 749,000\nhttps://fixture.example/share/listings/rio-vista";
    const calls: Array<{ path: string; payload: any }> = [];
    let sent = false;
    await page.route("https://outreach.fixture.test/**", route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
      calls.push({ path, payload: request.postDataJSON() });
      if (path.endsWith("/draft")) return route.fulfill({ json: sent ? { previouslyShared: true } : { approvalDraft: { note, attachment } } });
      if (path.endsWith("/review")) {
        sent = true;
        return route.fulfill({ json: { success: true } });
      }
      return route.fulfill({ json: { listing: { city: "Rio Vista", priceCents: 74900000, currency: "USD", photos: [] }, directShare: { allowed: true } } });
    });
    await page.goto("https://outreach.fixture.test/");
    await page.evaluate(lang => Object.assign(window, { fixtureLanguage: lang }), language);
    await page.addScriptTag({ content: script.outputFiles[0].text });
    const passive = page.getByTestId("auto-mode-passive-input");
    const input = page.getByTestId("input-message");
    const send = page.getByTestId("button-send-message");
    const dialog = page.getByRole("dialog");
    await passive.waitFor();
    assert.equal(await send.count(), 0);
    assert.equal(await page.locator("html").getAttribute("dir"), language === "he" ? "rtl" : "ltr");

    for (const action of ["cancel", "send"]) {
      await page.getByTestId("open-match").click();
      await dialog.waitFor();
      assert.equal(await dialog.locator("img").count(), 0);
      await dialog.getByText(note, { exact: false }).waitFor();
      await dialog.getByTestId("button-insert-listing-draft").click();
      await dialog.waitFor({ state: "hidden" });
      await input.waitFor();
      assert.equal(await input.inputValue(), note);
      await page.waitForFunction(() => document.activeElement?.getAttribute("data-testid") === "input-message");
      await page.getByTestId("composer-property-attachment").getByText("https://fixture.example/share/listings/rio-vista", { exact: false }).waitFor();
      assert.equal(await page.getByTestId("composer-ai-mode-auto").getAttribute("aria-pressed"), "true");
      const edited = `${note}\n${dictionary.common.cancel}.`;
      await input.fill(edited);
      if (action === "cancel") await page.getByRole("button", { name: dictionary.common.cancel, exact: true }).click();
      else {
        const reviewResponse = page.waitForResponse(response =>
          response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/review"));
        await send.click();
        assert.equal((await reviewResponse).ok(), true);
        const requests = calls.filter(call => call.path.endsWith("/review"));
        assert.equal(requests.length, 1);
        assert.equal(requests[0].payload.outreach.note, edited);
        assert.equal(requests[0].payload.outreach.attachment, attachment);
        assert.deepEqual(requests[0].payload.listingIds, ["00000000-0000-4000-8000-000000000001"]);
      }
      await passive.waitFor();
      assert.equal(await input.count(), 0);
      assert.equal(await page.getByTestId("ordinary-draft").textContent(), "Existing unrelated draft");
    }
    await page.getByTestId("open-match").click();
    await dialog.getByTestId("listing-already-shared").waitFor();
    assert.equal(await dialog.getByTestId("button-insert-listing-draft").isDisabled(), true);
    assert.equal(calls.some(call => call.path.includes("/api/ai/")), false);
    await page.close();
  }
});
