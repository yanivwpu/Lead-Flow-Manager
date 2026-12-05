import { and, eq } from "drizzle-orm";
import { inventoryListings, type InventoryListing } from "@shared/schema";
import { buildListingShareUrl } from "@shared/inventory/listingViewUrl";
import { inventoryRowToFlyerListing } from "@shared/inventory/publicListingFlyer";
import { sheetsMatchPriceSchema } from "@shared/inventory/sheetsMatchPrice";
import { fairHousingConcern } from "@shared/rgeWhatsAppReplyPolicy";
import { db } from "../../drizzle/db";
import { loadSheetsListingsForAgentMatching } from "./googleSheetsSync";

export const sheetsPublicSlug = /^sheet-[a-z0-9_-]{43}$/;

function publicPhoto(raw: unknown): raw is { url: string; order?: number } {
  if (!raw || typeof raw !== "object" || !("url" in raw) || typeof raw.url !== "string") return false;
  try {
    const url = new URL(raw.url);
    return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash &&
      !/(^|\.)(google\.com|googleapis\.com|googleusercontent\.com)$/i.test(url.hostname.replace(/\.$/u, "")) &&
      /\.(png|jpe?g|webp|avif)$/i.test(url.pathname);
  } catch {
    return false;
  }
}

function authorizedText(value: unknown, maxLength: number) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || /https?:|www\.|(?:docs|drive)\.google|[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu.test(text) || fairHousingConcern(text)) return null;
  return text.slice(0, maxLength);
}

function authorizedSize(raw: unknown) {
  if (!raw || typeof raw !== "object" || !("value" in raw) || !("unit" in raw) ||
      typeof raw.value !== "number" || !Number.isFinite(raw.value) || raw.value <= 0 ||
      (raw.unit !== "sqm" && raw.unit !== "sqft")) return;
  return { value: raw.value, unit: raw.unit } as const;
}

/** Only fields disclosed by the mapping consent label reach the flyer. */
export function projectSheetsPublicListing(row: InventoryListing) {
  const details = row.listingDetails as { listingTransactionType?: "sale" | "rent"; sheets?: {
    publicShare?: boolean; publicDetails?: boolean; publicPhotos?: boolean; originalPrice?: unknown;
    title?: string; neighborhood?: string; originalSize?: unknown; originalLotSize?: unknown;
  } } | undefined;
  const slug = row.publicSlug;
  const price = sheetsMatchPriceSchema.safeParse(details?.sheets?.originalPrice);
  const transaction = details?.listingTransactionType;
  if (row.provider !== "google_sheets" || row.status !== "active" || !slug || !sheetsPublicSlug.test(slug) ||
      details?.sheets?.publicShare !== true || !price.success || !(Number(price.data.amount) > 0) || !Number.isSafeInteger(Math.round(Number(price.data.amount) * 100)) ||
      (transaction !== "sale" && transaction !== "rent") || (transaction === "rent" && !price.data.rentalPeriod)) return;
  const city = row.city?.trim();
  const safeCity = city && /^[\p{L}\p{M} .’'-]{1,100}$/u.test(city) && !fairHousingConcern(city) ? city : null;
  const propertyType = row.propertyType && /^(house|condo|townhouse|villa|multi_family|land|apartment|residential_lease)$/.test(row.propertyType)
    ? row.propertyType : null;
  const publicDetails = details.sheets.publicDetails === true;
  return {
    ...inventoryRowToFlyerListing({
      id: slug, providerListingId: "", status: "active", city: safeCity, propertyType,
      priceCents: Math.round(Number(price.data.amount) * 100), currency: price.data.currency,
      beds: row.beds, baths: row.baths,
      photos: details.sheets.publicPhotos === true && Array.isArray(row.photos) ? row.photos.filter(publicPhoto).slice(0, 8).map(({ url, order }) => ({ url, order })) : [],
      addressLine1: publicDetails ? authorizedText(row.addressLine1, 300) : null,
      addressLine2: publicDetails ? authorizedText(row.addressLine2, 200) : null,
      state: publicDetails ? authorizedText(row.state, 100) : null,
      zip: publicDetails ? authorizedText(row.zip, 24) : null,
      latitude: null, longitude: null,
      description: publicDetails ? authorizedText(row.description, 4000) : null,
      features: publicDetails && Array.isArray(row.features)
        ? row.features.map(value => authorizedText(value, 100)).filter(Boolean).slice(0, 20) : [],
      squareFeet: publicDetails ? row.squareFeet : null, propertySubtype: null,
      yearBuilt: publicDetails ? row.yearBuilt : null, hoaFeeCents: null,
      listingDetails: { listingTransactionType: transaction },
    }),
    title: publicDetails ? authorizedText(details.sheets.title, 160) : null,
    neighborhood: publicDetails ? authorizedText(details.sheets.neighborhood, 100) : null,
    size: publicDetails ? authorizedSize(details.sheets.originalSize) : undefined,
    lotSize: publicDetails ? authorizedSize(details.sheets.originalLotSize) : undefined,
    publicDetails,
    rentalPeriod: transaction === "rent" ? price.data.rentalPeriod : undefined,
  };
}

export async function resolveSheetsPublicFlyer(slug: string, origin: string) {
  if (!sheetsPublicSlug.test(slug)) return;
  const [owner] = await db.select({ userId: inventoryListings.userId }).from(inventoryListings)
    .where(and(eq(inventoryListings.provider, "google_sheets"), eq(inventoryListings.publicSlug, slug))).limit(1);
  if (!owner) return;
  const current = (await loadSheetsListingsForAgentMatching(owner.userId)).find(row => row.publicSlug === slug);
  const listing = current && projectSheetsPublicListing(current);
  if (!listing || !current) return;
  return { listing, listingId: current.id, userId: owner.userId, shareUrl: buildListingShareUrl(slug, origin) };
}

export async function resolveSheetsPublicFlyerForOwner(userId: string, listingId: string, origin: string) {
  const row = (await loadSheetsListingsForAgentMatching(userId)).find(listing => listing.id === listingId);
  const listing = row && projectSheetsPublicListing(row);
  return listing ? { listing, shareUrl: buildListingShareUrl(listing.id, origin) } : undefined;
}
