import { SHOPIFY_RECONNECT_REQUIRED_CODE, SHOPIFY_RECONNECT_REQUIRED_MESSAGE } from "@shared/shopifyBilling";
import { SHOPIFY_MANAGED_PRICING_CODE, SHOPIFY_MANAGED_PRICING_INSTRUCTIONS } from "@shared/shopifyManagedPricing";

export function shopifyBillingNotice(
  error: { code?: string; message?: string },
  reconnect: string,
  instructions: string,
): string {
  if (error.code === SHOPIFY_RECONNECT_REQUIRED_CODE || error.message === SHOPIFY_RECONNECT_REQUIRED_MESSAGE) return reconnect;
  if (error.code === SHOPIFY_MANAGED_PRICING_CODE || error.code === "shopify_unopened" ||
    error.message === SHOPIFY_MANAGED_PRICING_INSTRUCTIONS || error.message === "shopify_unopened") return instructions;
  return error.message || instructions;
}
