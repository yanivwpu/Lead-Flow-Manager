import React from "react";
import test from "node:test";
import assert from "node:assert/strict";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { parseHTML } from "linkedom";
import en from "../client/src/locales/en.json";
import es from "../client/src/locales/es.json";
import he from "../client/src/locales/he.json";
import { renderToStaticMarkup } from "react-dom/server";
import { ShopifyWebhookHealthSummary } from "../client/src/components/integrations/ShopifyWebhookHealthSummary";
import { buildShopWebhookHealthReport } from "../server/shopifyWebhookHealthAudit";

test("Admin summary separates unknown grants, reported approval, and live registration", async () => {
  const report = buildShopWebhookHealthReport({ shop: "test.myshopify.com", host: "https://crm.example.com", requestedScopes: ["read_orders", "read_customers"], scopes: { status: "unknown", grantedScopes: [], reason: "Unavailable" }, subscriptions: { status: "unknown", listed: [] } });
  for (const [locale, resource] of Object.entries({ en, he, es })) {
    const i18n = createInstance();
    await i18n.init({ lng: locale, resources: { [locale]: { translation: resource } }, interpolation: { escapeValue: false } });
    const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><ShopifyWebhookHealthSummary report={report} /></I18nextProvider>);
    const rendered = parseHTML(html).document.querySelector("[data-testid=shopify-health-summary]")!.textContent;
    const labels = resource.shopifyWebhook;
    for (const content of [labels.unavailable, labels.requested, labels.granted, `${labels.missingScopes}: ${labels.unknown}`,
      labels.unknownScopes, labels.app_config, labels.recommendation, labels.verifyAgain, labels.audit, "read_orders"]) {
      assert.ok(rendered.includes(content), content);
    }
    const date = new Intl.DateTimeFormat({ en: "en-US", he: "he-IL", es: "es-419" }[locale],
      { dateStyle: "long", timeZone: "UTC" }).format(new Date("2026-06-25"));
    assert.ok(rendered.includes(labels.protected.replace("{{date}}", date)));
    assert.ok(!html.includes(`>${labels.healthy}<`));
  }
});
