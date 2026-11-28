import { shopifyAvailabilityLabel, shopifyProductStatusLabel } from "@/lib/shopifyCatalogPresentation";
import { formatRegionalDate, formatRegionalNumber } from "@/lib/regionalFormatting";
import { productInformationGaps } from "@shared/commerceCatalog";
import { useTranslation } from "react-i18next";
import type { CommerceProduct } from "@shared/commerceCatalog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
export function ShopifyCatalogView(props: {
  status?: {
    status: string;
    connection: string;
    missingScopes: string[];
    eligibleProductCount: number;
    publishedProductCount?: number;
    inventoryUnverifiedProductCount?: number;
    inventoryCapability: string;
    lastSyncAt: string | null;
    freshness: string;
    authorizationEnabled: boolean;
    sourceId: string | null;
  };
  items: CommerceProduct[];
  selectedProductId?: string | null;
  authorizationOrigin?: "ecommerce";
  loading: boolean;
  error?: string;
  query: string;
  filtered?: boolean;
  onQuery(v: string): void;
  onSync(): void;
  syncing: boolean;
  onSelect(p: CommerceProduct): void;
}) {
  const { t, i18n } = useTranslation();
  const s = props.status;
  const number = (value: number) => formatRegionalNumber(value, i18n.language);
  const statusLabel = () => {
    switch (s?.status) {
      case "ready": return t("salesCatalog.commerce.ready");
      case "syncing": return t("salesCatalog.commerce.syncing");
      case "disconnected": return t("salesCatalog.commerce.disconnected");
      case "permission_required": return t("salesCatalog.commerce.permission_required");
      case "error": return t("salesCatalog.commerce.errorStatus");
      default: return props.loading ? t("salesCatalog.commerce.loading") : t("salesCatalog.commerce.unavailable");
    }
  };
  return (
    <div className="space-y-4">
      <section className="rounded-xl border bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">Shopify</h2>
            <p className="mt-1 text-sm text-gray-600">
              {statusLabel()}
            </p>
          </div>
          <Button
            variant="outline"
            disabled={props.syncing || s?.connection !== "connected"}
            onClick={props.onSync}
          >
            {props.syncing ? t("salesCatalog.commerce.syncing") : s?.lastSyncAt ? t("salesCatalog.commerce.retry") : t("salesCatalog.commerce.syncProducts")}
          </Button>
        </div>
        {s?.missingScopes.length ? (
          <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            <p>{t("salesCatalog.commerce.accessRequired")}</p>
            {s.authorizationEnabled ? (
              <a
                href={props.authorizationOrigin === "ecommerce" ? "/api/shopify/catalog/authorize?origin=ecommerce" : "/api/shopify/catalog/authorize"}
                className="mt-2 inline-block font-semibold underline"
              >
                {t("salesCatalog.commerce.approve")}
              </a>
            ) : (
              <p className="mt-1">
                {t("salesCatalog.commerce.releaseRequired")}
              </p>
            )}
          </div>
        ) : null}
        {s && (
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-500">
            <span>
              {number(s.eligibleProductCount)} {t("salesCatalog.commerce.products")}
            </span>
            {s.publishedProductCount !== undefined && (
              <span>
                {number(s.publishedProductCount)}{" "}
                {t("salesCatalog.commerce.publishedProducts")}
              </span>
            )}
            {s.inventoryUnverifiedProductCount !== undefined && (
              <span>
                {number(s.inventoryUnverifiedProductCount)}{" "}
                {t("salesCatalog.commerce.inventoryUnverified")}
              </span>
            )}
            <span>
              {t("salesCatalog.commerce.freshness")}:{" "}
              {s.freshness === "fresh" ? t("salesCatalog.commerce.fresh") : t("salesCatalog.commerce.stale")}
            </span>
            <span>
              {t("salesCatalog.commerce.lastSync")}:{" "}
              {s.lastSyncAt
                ? formatRegionalDate(new Date(s.lastSyncAt), i18n.language, { dateStyle: "medium", timeStyle: "short" })
                : t("salesCatalog.commerce.notSynced")}
            </span>
          </div>
        )}
      </section>
      <Input
        maxLength={200}
        aria-label={t("salesCatalog.search")}
        placeholder={t("salesCatalog.search")}
        value={props.query}
        onChange={(e) => props.onQuery(e.target.value)}
      />
      {props.error && (
        <p role="alert" className="text-sm text-red-700">
          {props.error}
        </p>
      )}
      {props.loading ? (
        <p role="status" className="text-sm text-gray-500">
          {t("salesCatalog.commerce.loading")}
        </p>
      ) : props.error && !props.items.length ? null : !props.items.length ? (
        <div className="rounded-xl border border-dashed p-8 text-center text-sm text-gray-500">
          {props.filtered ? t("salesCatalog.commerce.noMatches") : t("salesCatalog.commerce.empty")}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {props.items.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => props.onSelect(p)}
              aria-label={`${p.title} — ${t("salesCatalog.commerce.editGuidance")}`}
              aria-haspopup="dialog"
              aria-expanded={props.selectedProductId === p.id}
              className={`flex flex-col rounded-xl border bg-white p-4 text-start shadow-sm hover:border-brand-green focus-visible:outline focus-visible:outline-brand-green ${props.selectedProductId === p.id ? "border-brand-green ring-1 ring-brand-green" : ""}`}
            >
              <div className="flex w-full gap-3">
                {p.images[0] ? (
                  <img
                    src={p.images[0].url}
                    alt={p.images[0].altText || p.title}
                    className="h-16 w-16 shrink-0 rounded-lg object-cover"
                    loading="lazy"
                  />
                ) : (
                  <div className="h-16 w-16 shrink-0 rounded-lg bg-gray-100" />
                )}
                <div className="min-w-0">
                  <h3 dir="auto" className="break-words font-semibold text-gray-900">{p.title}</h3>
                  <p className="mt-1 text-xs text-gray-500">
                    <bdi>Shopify</bdi> · {shopifyProductStatusLabel(t, p.status)}
                  </p>
                </div>
              </div>
              {productInformationGaps(p).includes("description") && (
                <p className="mt-2 text-xs text-amber-800">
                  {t("salesCatalog.commerce.missingDescription")}
                </p>
              )}
              <p className="mt-3 text-start text-sm"><bdi dir="ltr">
                {p.minPrice ?? "—"}
                {p.maxPrice && p.maxPrice !== p.minPrice
                  ? ` – ${p.maxPrice}`
                  : ""}{" "}
                {p.currency ?? ""}
              </bdi></p>
              <p className="mt-1 text-xs text-gray-500">
                {number(p.variantCount)} {t("salesCatalog.commerce.variants")} ·{" "}
                <bdi>{p.productType}</bdi>
              </p>
              <p className="mt-2 text-xs font-medium">
                {p.published ? t("salesCatalog.commerce.published") : t("salesCatalog.commerce.unpublished")}
                {" · "}
                {shopifyAvailabilityLabel(t, p.availability)}
                {p.freshness === "stale" && (
                  <> · {t("salesCatalog.commerce.stale")}</>
                )}
              </p>
              <span className="mt-3 text-xs font-semibold text-blue-700 underline underline-offset-2">{t("salesCatalog.commerce.editGuidance")}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
