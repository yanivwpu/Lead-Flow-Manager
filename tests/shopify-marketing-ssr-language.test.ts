import assert from "node:assert/strict";
import test from "node:test";
import { generateMarketingPageSsrHtml } from "../server/seo";

for (const [locale, heading, limit] of [
  ["es", "Convierte conversaciones", "sigue desactivada"],
  ["he", "הופכים שיחות", "עדיין מושבתת"],
]) {
  test(`Shopify marketing HTML preserves ${locale} eligibility copy`, () => {
    const html = generateMarketingPageSsrHtml(`/${locale}/shopify-growth-engine`);
    assert.ok(html);
    assert.ok(html.includes(heading));
    assert.ok(html.includes(limit));
    assert.ok(html.includes(`href="/${locale}/pricing"`));
    assert.doesNotMatch(html, /Turn Shopify conversations/);
  });
}
