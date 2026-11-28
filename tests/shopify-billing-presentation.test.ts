import assert from "node:assert/strict";
import test from "node:test";
import en from "../client/src/locales/en.json";
import he from "../client/src/locales/he.json";
import es from "../client/src/locales/es.json";
import { shopifyBillingNotice } from "../client/src/lib/shopifyBillingPresentation";
import { SHOPIFY_RECONNECT_REQUIRED_CODE, SHOPIFY_RECONNECT_REQUIRED_MESSAGE } from "../shared/shopifyBilling";
import { SHOPIFY_MANAGED_PRICING_CODE, SHOPIFY_MANAGED_PRICING_INSTRUCTIONS } from "../shared/shopifyManagedPricing";

test("known billing errors use the dashboard language and provider-specific details survive", () => {
  for (const dictionary of [en, he, es]) {
    const reconnect = dictionary.shopifyConnection.reconnectBillingHelp;
    const instructions = dictionary.pricingPage.shopifyManagedPricingInstructions;
    const notice = (error: { code?: string; message?: string }) => shopifyBillingNotice(error, reconnect, instructions);
    assert.equal(notice({ code: SHOPIFY_RECONNECT_REQUIRED_CODE }), reconnect);
    assert.equal(notice({ message: SHOPIFY_RECONNECT_REQUIRED_MESSAGE }), reconnect);
    assert.equal(notice({ code: SHOPIFY_MANAGED_PRICING_CODE }), instructions);
    assert.equal(notice({ message: SHOPIFY_MANAGED_PRICING_INSTRUCTIONS }), instructions);
    assert.equal(notice({ message: "shopify_unopened" }), instructions);
    assert.equal(notice({ message: "Provider diagnostic: SHOP_STATUS_123" }), "Provider diagnostic: SHOP_STATUS_123");
  }
});
