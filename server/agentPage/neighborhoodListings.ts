import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "../../drizzle/db";
import {
  aiBusinessKnowledge, inventoryListings, type InventoryListing,
} from "@shared/schema";
import { MATCHABLE_INVENTORY_STATUSES } from "@shared/inventory/inventoryListingSchema";
import { normalizeListingCompliance } from "@shared/inventory/inventoryListingCompliance";
import { canResolveIndexedPublicListing, canShowPublicStreetAddress } from "@shared/inventory/publicListingPublication";
import { isProductionDevSeedGuardEnabled } from "@shared/inventory/inventoryDevSeedGuard";
import type { AgentPageListingCard, NeighborhoodListingRenderData } from "@shared/agent/agentPageTypes";
import type { AgentPageListingBrowseFilters } from "@shared/agent/publicAgentPageBrowse";
import { pageVerifiedNeighborhoodCards } from "@shared/agent/neighborhoodPropertyBrowse";
import {
  coordinateWithinNeighborhood, normalizeNeighborhoodName,
} from "@shared/agent/neighborhoodListingGeo";
import { inventoryListingToAgentPageCard } from "./agentPageListingCard";
import { resolveNeighborhoodBoundary } from "./neighborhoodBoundaryService";

export const NEIGHBORHOOD_LISTING_MAX_PER_TYPE = 9;
export const NEIGHBORHOOD_LISTING_MAX_CANDIDATES = 3000;
// A cancelled feed must not market old inventory as presently available.
export const NEIGHBORHOOD_PUBLIC_FRESHNESS_DAYS = 14;

export type NeighborhoodListingResult = NeighborhoodListingRenderData & {
  totalSale: number;
  totalRent: number;
  hasMoreSale: boolean;
  hasMoreRent: boolean;
  candidateLimitReached: boolean;
};

export async function findNeighborhoodListings(input: {
  userId: string;
  neighborhood: { name: string; city: string; state: string; country?: string; customBoundary?: unknown };
  appOrigin: string;
  /** Allows historic examples only in private, authenticated owner previews. */
  ownerPreview?: boolean;
  filters?: AgentPageListingBrowseFilters;
  offset?: number;
  limit?: number;
}): Promise<NeighborhoodListingResult> {
  const mode = input.ownerPreview ? "owner_preview" : "public";
  const empty = (boundaryStatus: NeighborhoodListingResult["boundaryStatus"],
    boundarySource: string | null = null): NeighborhoodListingResult =>
    ({ boundaryStatus, boundarySource, mode, sale: [], rent: [], hasOlderMatchingInventory: false,
      totalSale: 0, totalRent: 0, hasMoreSale: false, hasMoreRent: false, candidateLimitReached: false });

  const boundary = await resolveNeighborhoodBoundary(input.neighborhood);
  if (boundary.status !== "verified" && boundary.status !== "custom") return empty(boundary.status);

  const [settings] = await db.select({
    enabled: aiBusinessKnowledge.publishListingsPublicly,
  }).from(aiBusinessKnowledge).where(eq(aiBusinessKnowledge.userId, input.userId)).limit(1);

  const officialMapBoundary = boundary.status === "verified" ? boundary.geometry : undefined;
  if (!settings?.enabled) return { ...empty(boundary.status, boundary.source), officialMapBoundary };

  const cutoff = new Date(Date.now() - NEIGHBORHOOD_PUBLIC_FRESHNESS_DAYS * 86400000);
  const conditions = [
    eq(inventoryListings.userId, input.userId),
    eq(inventoryListings.publishPublicly, true),
    inArray(inventoryListings.status, [...MATCHABLE_INVENTORY_STATUSES]),
    gte(inventoryListings.latitude, boundary.bounds.minLat),
    lte(inventoryListings.latitude, boundary.bounds.maxLat),
    gte(inventoryListings.longitude, boundary.bounds.minLon),
    lte(inventoryListings.longitude, boundary.bounds.maxLon),
  ];
  if (isProductionDevSeedGuardEnabled()) {
    conditions.push(sql`${inventoryListings.providerListingId} not like 'dev-seed-%'`);
  }

  const rows = await db.select().from(inventoryListings)
    .where(and(...conditions))
    .orderBy(desc(inventoryListings.syncedAt), desc(inventoryListings.id))
    .limit(NEIGHBORHOOD_LISTING_MAX_CANDIDATES);

  // MLS/workspace, exact polygon, compliance and freshness checks MUST precede
  // any visitor-provided filters, sorting or pagination.
  const allSale: AgentPageListingCard[] = [];
  const allRent: AgentPageListingCard[] = [];
  let hasOlderMatchingInventory = false;

  const cityKey = (value: string) => normalizeNeighborhoodName(value)
    .replace(/^ft /, "fort ").replace(/^st /, "saint ");
  for (const row of rows) {
    if (!coordinateWithinNeighborhood(row.latitude, row.longitude, boundary.geometry)) continue;
    // A hand-drawn area is not independently tied to the typed locality.
    // Do not advertise properties from a different city or country.
    if (boundary.status === "custom" && (
      cityKey(row.city ?? "") !== cityKey(input.neighborhood.city) ||
      (row.country ?? "US").toUpperCase() !== (input.neighborhood.country ?? "US").toUpperCase()
    )) continue;
    const listing = {
      ...row, listingCompliance: normalizeListingCompliance(row.listingCompliance),
    } satisfies InventoryListing;
    if (!canResolveIndexedPublicListing({
      workspacePublishListingsPublicly: true,
      listingPublishPublicly: listing.publishPublicly,
      status: listing.status,
      listingCompliance: listing.listingCompliance,
    })) continue;
    if (listing.syncedAt < cutoff && !input.ownerPreview) {
      hasOlderMatchingInventory = true;
      continue;
    }
    if (listing.syncedAt < cutoff) hasOlderMatchingInventory = true;
    const card = inventoryListingToAgentPageCard(listing, input.appOrigin);
    if (mode === "public" && row.longitude != null && row.latitude != null &&
      canShowPublicStreetAddress(listing.listingCompliance)) {
      card.publicMapPoint = [row.longitude, row.latitude];
    }
    if (card.listingLabel === "FOR RENT") allRent.push(card);
    else if (card.listingLabel === "FOR SALE") allSale.push(card);
  }

  const pageInput = {
    filters: input.filters,
    offset: input.offset,
    limit: input.limit ?? NEIGHBORHOOD_LISTING_MAX_PER_TYPE,
  };
  const salePage = pageVerifiedNeighborhoodCards({
    ...pageInput, cards: allSale,
    filters: input.filters ? { ...input.filters, listingType: "sale", location: null } : undefined,
  });
  const rentPage = pageVerifiedNeighborhoodCards({
    ...pageInput, cards: allRent,
    filters: input.filters ? { ...input.filters, listingType: "rent", location: null } : undefined,
  });
  return {
    boundaryStatus: boundary.status, boundarySource: boundary.source, officialMapBoundary, mode,
    sale: salePage.listings, rent: rentPage.listings, hasOlderMatchingInventory,
    totalSale: salePage.total, totalRent: rentPage.total,
    hasMoreSale: salePage.hasMore, hasMoreRent: rentPage.hasMore,
    // Candidate bounds are bounded to protect shared DB reads. Never suggest
    // these counts are exhaustive if this limit was reached.
    candidateLimitReached: rows.length >= NEIGHBORHOOD_LISTING_MAX_CANDIDATES,
  };
}
