import type { TFunction } from "i18next";

export const shopifyProductStatuses = ["ACTIVE", "DRAFT", "ARCHIVED"] as const;

export function shopifyProductStatusLabel(t: TFunction, status: string) {
  switch (status) {
    case "ACTIVE": return t("salesCatalog.commerce.ACTIVE");
    case "DRAFT": return t("salesCatalog.commerce.DRAFT");
    case "ARCHIVED": return t("salesCatalog.commerce.ARCHIVED");
    default: return t("salesCatalog.commerce.unavailable");
  }
}

export function shopifyAvailabilityLabel(t: TFunction, status: string | undefined) {
  switch (status) {
    case "available": return t("salesCatalog.commerce.available");
    case "out_of_stock": return t("salesCatalog.commerce.out_of_stock");
    case "not_tracked": return t("salesCatalog.commerce.not_tracked");
    case "stale": return t("salesCatalog.commerce.stale");
    case "not_published": return t("salesCatalog.commerce.not_published");
    case "unknown": return t("salesCatalog.commerce.unknown");
    default: return t("salesCatalog.commerce.unavailable");
  }
}
