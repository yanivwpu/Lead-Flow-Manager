import { listingHasPoolAttribute, listingHasVerifiedBuyerAmenity, verifiedMustHaveReason } from "@shared/inventory/listingVerifiedMatchReasons";
import { projectSheetsPublicListing } from "./googleSheetsPublicShare";
import { buildListingShareUrl } from "@shared/inventory/listingViewUrl";
import { resolveBuyerAmenities } from "@shared/buyerAmenities";
import { isInventoryContactEligible } from "./inventoryContactEligibility";
import type { InventoryListing } from "@shared/schema";
import type { InventoryMatchesResponse, InventoryMatchResult } from "@shared/inventory/inventoryMatchTypes";
import {
  buildDbInventoryMatchDiagnostics,
  buildInventoryMatchDiagnostics,
} from "@shared/inventory/inventoryMatchDiagnostics";
import { formatInventoryMatchSummaryForAi } from "@shared/inventory/inventoryMatchDisplay";
import {
  buildPersistedProfileSnapshotForDiagnostics,
  describeActiveSearchFilters,
} from "@shared/buyerSearchCommandDebug";
import {
  logReplacementSearchTraceAlias,
  summarizeListingsForTrace,
  traceBuyerMatchingInventoryResult,
} from "@shared/buyerMatchingTrace";
import { resolveBuyerMatchingTraceId } from "../buyerMatchingTraceRegistry";
import {
  extractBuyerMatchCriteria,
  rankInventoryMatchesPage,
  buildMatchFunnelSummary,
  countExclusionReasons,
  countQualifyingInventoryMatches,
  scoreListingAgainstCriteria,
  resolveListingPropertyType,
  passesMatchingPoolHardGates,
  auditBuySearchMatchFunnel,
  summarizeExclusionCounts,
  type MatchListingInput,
  describeVerifiedListingBudget,
} from "@shared/inventory/inventoryMatchScoring";
import { loadBuyerPreferenceProfileForSearch, readBuyerPreferenceProfile } from "../buyerPreferenceService";
import { loadScopedVerifiedBuyerSearch, type VerifiedSearchScope } from "../rgeVerifiedBuyerSearch";
import { storage } from "../storage";
import { canUseInventoryConnector } from "./inventoryGate";
import { countActiveListingsForUser, createDirectShareLinkForUserListing, fetchMatchingPoolListings, getAgentShareExclusionCountsForUser, listInventorySources, resolveMatchingListingLimitForUser } from "./inventoryDb";
import { normalizeListingCompliance } from "@shared/inventory/inventoryListingCompliance";
import { canDirectShareListing, isCopilotAgentShareListing } from "@shared/inventory/publicListingPublication";
import { getAppOrigin } from "../urlOrigins";
import { listSavedListingIdsForContact } from "./inventorySavedMatchDb";
import { loadSheetsListingsForAgentMatching } from "./googleSheetsSync";
import { listingIsRentalOrLease } from "@shared/inventory/listingTransactionIntent";
import { addressIndicatesUnitNumber } from "@shared/inventory/reso/resoListingClassification";
import { sheetsMatchPriceSchema } from "@shared/inventory/sheetsMatchPrice";

function parseNumericField(raw: string | number | null | undefined): number | null {
  if (raw == null || raw === "") return null;
  const n = typeof raw === "number" ? raw : parseFloat(String(raw));
  return Number.isFinite(n) ? n : null;
}

function parseFeatures(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (typeof item === "string") return item;
      if (item && typeof item === "object" && "name" in item) {
        return String((item as { name: unknown }).name);
      }
      return null;
    })
    .filter((s): s is string => !!s && s.trim().length > 0);
}

function parsePhotos(raw: unknown): MatchListingInput["photos"] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item, idx) => {
      if (!item || typeof item !== "object") return null;
      const row = item as { url?: unknown; order?: unknown };
      if (typeof row.url !== "string" || !row.url.startsWith("http")) return null;
      return {
        url: row.url,
        order: typeof row.order === "number" ? row.order : idx,
      };
    })
    .filter(Boolean) as MatchListingInput["photos"];
}

function parseListingDetails(raw: unknown): MatchListingInput["listingDetails"] {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const out: NonNullable<MatchListingInput["listingDetails"]> = {};
  if (typeof o.parkingGarage === "string") out.parkingGarage = o.parkingGarage;
  if (typeof o.waterfront === "boolean") out.waterfront = o.waterfront;
  if (typeof o.pool === "boolean") out.pool = o.pool;
  if (o.view === "string") out.view = o.view;
  if (o.listingTransactionType === "sale" || o.listingTransactionType === "rent") {
    out.listingTransactionType = o.listingTransactionType;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function inventoryListingToMatchInput(row: InventoryListing): MatchListingInput {
  const details = row.listingDetails as { sheets?: { originalPrice?: unknown; neighborhood?: unknown; title?: unknown } } | null;
  const sheets = details?.sheets;
  const price = row.provider === "google_sheets" ? sheetsMatchPriceSchema.safeParse(sheets?.originalPrice) : undefined;
  return {
    ...(price && {
      sheets: {
        price: price.success ? price.data : null,
        neighborhood: typeof sheets?.neighborhood === "string" ? sheets.neighborhood : undefined,
        title: typeof sheets?.title === "string" ? sheets.title : undefined,
      },
    }),
    country: row.country,
    id: row.id,
    providerListingId: row.providerListingId,
    status: row.status,
    priceCents: row.priceCents,
    currency: row.currency,
    city: row.city,
    state: row.state,
    addressLine1: row.addressLine1,
    addressLine2: row.addressLine2,
    zip: row.zip,
    beds: parseNumericField(row.beds),
    baths: parseNumericField(row.baths),
    propertyType: row.propertyType,
    propertySubtype: row.propertySubtype ?? null,
    squareFeet: row.squareFeet != null ? Number(row.squareFeet) : null,
    yearBuilt: row.yearBuilt != null ? Number(row.yearBuilt) : null,
    hoaFeeCents: row.hoaFeeCents != null ? Number(row.hoaFeeCents) : null,
    listingDetails: parseListingDetails(row.listingDetails),
    description: row.description,
    features: parseFeatures(row.features),
    listingUrl: row.listingUrl,
    photos: parsePhotos(row.photos),
    latitude: row.latitude != null ? Number(row.latitude) : null,
    longitude: row.longitude != null ? Number(row.longitude) : null,
  };
}

function listingAddressKey(listing: MatchListingInput): string | null {
  const parts = [listing.country, listing.zip, listing.city, listing.addressLine1];
  if (parts.some(part => !part?.trim())) return null;
  if (resolveListingPropertyType(listing) !== "house" &&
    !addressIndicatesUnitNumber(listing.addressLine1, listing.addressLine2)) return null;
  return JSON.stringify([
    ...[...parts, listing.addressLine2].map(part => part?.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ") ?? ""),
    listingIsRentalOrLease(listing) ? "rent" : "sale",
  ]);
}

const countryNames = ["en", "es", "he"].map(locale => new Intl.DisplayNames(locale, { type: "region", fallback: "none" }));
const normalizeLocation = (text: string) => text.normalize("NFKC").trim().toLowerCase();

export type VerifiedMatchEvidence = {
  poolPreference: "preferred" | "required" | "excluded" | null;
  poolConditionalBudgetAppliedToSearch: boolean;
  listings: {
    position: number;
    propertyType: "condo" | "house" | "townhouse" | "multi_family" | "land" | null;
    verifiedPool: boolean;
    budget: ReturnType<typeof describeVerifiedListingBudget>;
    passesVerifiedSearchGates: boolean;
    verifiedDeliveryFacts: boolean;
    deliveryFactBlocker: ReturnType<typeof deliveryFactBlocker>;
  }[];
};

function suitabilityPropertyType(listing: MatchListingInput): VerifiedMatchEvidence["listings"][number]["propertyType"] {
  const propertyType = resolveListingPropertyType(listing);
  switch (propertyType) {
    case "condo": case "house": case "townhouse": case "multi_family": case "land": return propertyType;
    default: return null;
  }
}

function deliveryFactBlocker(
  listing: MatchListingInput,
  criteria: ReturnType<typeof extractBuyerMatchCriteria>,
  country: string | undefined,
) {
  const transaction = listing.listingDetails?.listingTransactionType;
  if (criteria.transactionIntent !== "buy" && criteria.transactionIntent !== "rent") return "search_transaction_unverified";
  if (transaction !== "sale" && transaction !== "rent") return "listing_transaction_unverified";
  if (transaction !== (criteria.transactionIntent === "rent" ? "rent" : "sale")) return "listing_transaction_mismatch";
  if ((criteria.bedsMin != null || criteria.bedsMax != null) && listing.beds == null) return "bedrooms_unverified";
  if (criteria.bathsMin != null && listing.baths == null) return "bathrooms_unverified";
  if ((criteria.sqftMin != null || criteria.sqftMax != null) && listing.squareFeet == null) return "floor_area_unverified";

  if (country) {
    const region = listing.country?.trim() ?? "";
    const names = [region, ...(/^[A-Z]{2}$/i.test(region) ? countryNames.map(names => names.of(region.toUpperCase()) ?? "") : [])];
    if (region.toUpperCase() === "US") names.push("USA", "United States of America");
    if (!names.some(name => normalizeLocation(name) === normalizeLocation(country))) return "listing_country_unverified_or_mismatched";
  }

  const features = listing.features.map(normalizeLocation);
  if (criteria.mustHaves.some(requirement =>
    !requirement.startsWith("sqft_") && !verifiedMustHaveReason(requirement, listing) &&
      !features.includes(normalizeLocation(requirement)))) return "required_feature_unverified";
  if (criteria.excludedAmenities.includes("pool") && listingHasPoolAttribute(listing)) return "excluded_amenity";
  if (criteria.dealBreakers.some(exclusion =>
    features.includes(normalizeLocation(exclusion)) ||
      (/^(?:no |without (?:a )?|sin |ללא )?(?:pool|piscina|בריכה)$/iu.test(exclusion.trim()) && listingHasPoolAttribute(listing)))) return "deal_breaker";
  return null;
}

function toMatchResult(
  scored: Awaited<ReturnType<typeof rankInventoryMatchesPage>>[number],
): InventoryMatchResult {
  const listing = scored.listing;
  const sortedPhotos = [...listing.photos].sort(
    (a, b) => (a.order ?? 0) - (b.order ?? 0),
  );
  return {
    listingId: scored.listingId,
    providerListingId: scored.providerListingId,
    score: scored.score,
    reasons: scored.reasons,
    listing: {
      id: listing.id,
      providerListingId: listing.providerListingId,
      status: listing.status,
      city: listing.city,
      state: listing.state,
      addressLine1: listing.addressLine1,
      priceCents: listing.priceCents,
      currency: listing.currency,
      ...(listing.sheets && {
        sheets: {
          price: listing.sheets.price,
          title: listing.sheets.title,
          transaction: listing.listingDetails?.listingTransactionType,
          country: listing.country ?? null,
          postalCode: listing.zip,
        },
      }),
      beds: listing.beds,
      baths: listing.baths,
      propertyType: listing.propertyType,
      listingUrl: listing.listingUrl,
      thumbnailUrl: sortedPhotos[0]?.url ?? null,
    },
  };
}

export async function findMatchingListingsForContact(
  contactId: string,
  userId: string,
  options?: {
    traceId?: string;
    offset?: number;
    limit?: number;
    shuffleSeed?: number;
    includeDiagnostics?: boolean;
    agentInbox?: { includeMls: boolean };
    includeSheets?: boolean;
    requireCurrentInventory?: boolean;
    listingIds?: string[];
    excludeListingIds?: string[];
    requireShareLinks?: boolean;
    verifiedSearch?: VerifiedSearchScope;
    onVerifiedMatchEvidence?: (evidence: VerifiedMatchEvidence) => void;
  },
): Promise<InventoryMatchesResponse & { httpStatus?: number; buyerMatchingTraceId?: string }> {
  const buyerMatchingTraceId =
    options?.traceId ?? resolveBuyerMatchingTraceId(contactId);

  const contact = await storage.getContact(contactId);
  if (!contact) {
    return {
      eligible: false,
      reason: "contact_not_found",
      matchCount: 0,
      matches: [],
      httpStatus: 404,
    };
  }
  if (contact.userId !== userId) {
    return {
      eligible: false,
      reason: "forbidden",
      matchCount: 0,
      matches: [],
      httpStatus: 403,
    };
  }

  const gate = await canUseInventoryConnector(userId);
  if (!gate.ok) {
    return {
      eligible: false,
      reason: gate.reason,
      matchCount: 0,
      matches: [],
    };
  }

  if (!(await isInventoryContactEligible(contact, readBuyerPreferenceProfile(contact)))) {
    return { eligible: false, reason: "contact_intent_ineligible", matchCount: 0, matches: [] };
  }
  const includeMls = options?.agentInbox?.includeMls ?? true;
  const savedListingIds = includeMls ? await listSavedListingIdsForContact(userId, contactId) : [];
  const refreshed = await storage.getContact(contactId);
  if (refreshed?.userId !== userId) return { eligible: false, reason: "contact_not_found", matchCount: 0, matches: [] };
  const profile = options?.verifiedSearch ? await loadScopedVerifiedBuyerSearch(refreshed, options.verifiedSearch) :
    await loadBuyerPreferenceProfileForSearch(refreshed);
  if (!profile) return { eligible: false, reason: "verified_search_unavailable", matchCount: 0, matches: [] };
  const criteria = extractBuyerMatchCriteria(profile);
  const verifiedCountry = profile.country?.source !== "inferred" ? profile.country?.value : undefined;
  if (options?.requireShareLinks) criteria.features.schoolPriority = false;
  const activeFilterSummary = describeActiveSearchFilters(profile, criteria);

  const sheetsRows = options?.agentInbox || options?.includeSheets
    ? await loadSheetsListingsForAgentMatching(userId) : [];
  const inventoryCount = (includeMls ? await countActiveListingsForUser(userId) : 0) + sheetsRows.length;
  if (!criteria.hasAnyCriteria) {
    return {
      eligible: true,
      reason: "no_buyer_preferences",
      profileStatus: profile.profileStatus,
      inventoryCount,
      matchCount: 0,
      matches: [],
      savedListingIds,
      diagnostics: buildInventoryMatchDiagnostics({
        activeInventoryCount: inventoryCount,
        listingsScored: 0,
        matchesReturned: 0,
        persistedProfileSnapshot: buildPersistedProfileSnapshotForDiagnostics(profile, criteria),
        activeFilterSummary,
      }),
    };
  }

  const agentShareCounts = includeMls ? await getAgentShareExclusionCountsForUser(userId) : {
    agentShareEligible: 0, excludedInactive: 0, excludedMissingInternetDisplay: 0, excludedMissingAttribution: 0,
  };
  const agentShareExclusions = {
    inactive: agentShareCounts.excludedInactive,
    missingInternetDisplay: agentShareCounts.excludedMissingInternetDisplay,
    missingAttribution: agentShareCounts.excludedMissingAttribution,
  };
  const agentShareEligibleCount = agentShareCounts.agentShareEligible;

  if (agentShareEligibleCount === 0 && sheetsRows.length === 0) {
    const profileSnapshot = buildPersistedProfileSnapshotForDiagnostics(profile, criteria);
    return {
      eligible: true,
      reason: "no_shareable_inventory",
      profileStatus: profile.profileStatus,
      inventoryCount,
      matchCount: 0,
      matches: [],
      savedListingIds,
      diagnostics: buildInventoryMatchDiagnostics({
        activeInventoryCount: inventoryCount,
        agentShareEligibleCount,
        agentShareExclusions,
        listingsScored: 0,
        matchesReturned: 0,
        persistedProfileSnapshot: profileSnapshot,
        activeFilterSummary,
        noMatchSummary: "No Copilot-shareable listings in synced inventory (MLS compliance).",
      }),
    };
  }

  let matchingLimit = 0;
  let poolFetch = { listings: [] as InventoryListing[], dbCandidatesAfterHardFilters: 0, cappedAfterHardFilters: false };
  try {
    if (agentShareEligibleCount > 0) {
      matchingLimit = await resolveMatchingListingLimitForUser(userId);
      poolFetch = await fetchMatchingPoolListings(userId, { limit: matchingLimit, criteria });
    }
    matchingLimit += sheetsRows.length;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[inventory-matches] fetchActiveListingsForMatching failed", {
      userId,
      contactId,
      message,
    });
    return {
      eligible: false,
      reason: "listing_fetch_failed",
      profileStatus: profile.profileStatus,
      inventoryCount,
      matchCount: 0,
      matches: [],
      savedListingIds,
      error: message,
      diagnostics: buildInventoryMatchDiagnostics({
        activeInventoryCount: inventoryCount,
        agentShareEligibleCount,
        agentShareExclusions,
        listingsScored: 0,
        matchesReturned: 0,
        lastMatchingError: message,
      }),
    };
  }

  // Reconciliation runs every six hours. Allow one missed run while requiring
  // a successful, connected source. Sheets applies its own snapshot freshness.
  const now = Date.now();
  const currentSourceIds = options?.requireCurrentInventory && poolFetch.listings.length
    ? new Set((await listInventorySources(userId)).filter(source =>
        source.isActive && source.connectionStatus === "connected" && source.lastSyncStatus === "success" &&
        source.lastSyncAt && source.lastSyncAt.getTime() <= now &&
        now - source.lastSyncAt.getTime() < 12 * 60 * 60_000,
      ).map(source => source.id))
    : undefined;
  const rows = currentSourceIds
    ? poolFetch.listings.filter(row => row.status === "active" && currentSourceIds.has(row.sourceId))
    : poolFetch.listings;
  const cappedAfterHardFilters = poolFetch.cappedAfterHardFilters;

  const mlsInputs = rows
    .filter((row) =>
      isCopilotAgentShareListing({
        status: row.status,
        listingCompliance: normalizeListingCompliance(row.listingCompliance),
      }),
    )
    .map(inventoryListingToMatchInput);
  const sheetsInputs = sheetsRows
    .filter(row => !options?.requireCurrentInventory || row.status === "active")
    .map(inventoryListingToMatchInput);
  const inputs = [...mlsInputs, ...sheetsInputs];
  const dbCandidatesAfterHardFilters = poolFetch.dbCandidatesAfterHardFilters +
    sheetsInputs.filter(listing => passesMatchingPoolHardGates(listing, criteria)).length;
  const directShareByListingId = new Map(
    rows.map((row) => [
      row.id,
      canDirectShareListing({
        status: row.status,
        listingCompliance: normalizeListingCompliance(row.listingCompliance),
      }),
    ]),
  );
  // Prefer a qualifying MLS record when both feeds identify the same complete address and transaction.
  const mlsAddresses = new Set(sheetsRows.length > 0 ? mlsInputs.flatMap(listing => {
    const key = listingAddressKey(listing);
    return key && scoreListingAgainstCriteria(listing, criteria) ? [key] : [];
  }) : []);
  const shareableSheets = new Map(sheetsRows.flatMap(row => {
    const flyer = projectSheetsPublicListing(row);
    return flyer ? [[row.id, flyer] as const] : [];
  }));
  const matchingInputs = inputs.filter(listing =>
    (!options?.listingIds || options.listingIds.includes(listing.id)) &&
    !options?.excludeListingIds?.includes(listing.id) &&
    (!options?.requireShareLinks || deliveryFactBlocker(listing, criteria, verifiedCountry) === null) &&
    (!listing.sheets || ((!options?.requireShareLinks || shareableSheets.has(listing.id)) && !mlsAddresses.has(listingAddressKey(listing) ?? ""))),
  );
  const totalMatchCount = countQualifyingInventoryMatches(matchingInputs, criteria);
  const pageLimit = Math.max(1, Math.min(options?.limit ?? 10, 50));
  const pageOffset = Math.max(0, options?.offset ?? 0);
  const ranked = rankInventoryMatchesPage(matchingInputs, criteria, {
    offset: pageOffset,
    limit: pageLimit,
    shuffleSeed: options?.shuffleSeed,
  });
  const appOrigin = getAppOrigin();
  const matches = (
    await Promise.all(
      ranked.map(async (scored) => {
        const base = {
          ...toMatchResult(scored),
          ...(options?.requireShareLinks && { verifiedPool: listingHasVerifiedBuyerAmenity(scored.listing, "pool") }),
        };
        if (scored.listing.sheets) {
          const flyer = shareableSheets.get(base.listingId);
          const listing = {
            ...base.listing,
            thumbnailUrl: flyer?.photos[0]?.url ?? null,
            ...(options?.requireShareLinks && flyer && { city: flyer.city }),
          };
          return flyer ? {
            ...base, listing, directShareAllowed: true, shareUrl: buildListingShareUrl(flyer.id, appOrigin),
          } : { ...base, listing, directShareAllowed: false };
        }
        try {
          const share = await createDirectShareLinkForUserListing(
            userId,
            base.listingId,
            appOrigin,
          );
          return {
            ...base,
            shareUrl: share.shareUrl,
            directShareAllowed: true,
          };
        } catch (error) {
          console.warn("[inventory-matches] dropping match without verified share URL", {
            listingId: base.listingId,
            error: error instanceof Error ? error.message : String(error),
          });
          return null;
        }
      }),
    )
  ).filter((m): m is NonNullable<typeof m> => m != null);
  if (options?.verifiedSearch && options.onVerifiedMatchEvidence) {
    const rankedById = new Map(ranked.map(match => [match.listingId, match.listing]));
    options.onVerifiedMatchEvidence({
      poolPreference: resolveBuyerAmenities(profile).find(amenity => amenity.amenity === "pool")?.mode ?? null,
      poolConditionalBudgetAppliedToSearch: criteria.conditionalAmenityBudgets?.pool != null,
      listings: matches.flatMap((match, index) => {
        const listing = rankedById.get(match.listingId);
        if (!listing) return [];
        const blocker = deliveryFactBlocker(listing, criteria, verifiedCountry);
        return [{ position: index + 1, propertyType: suitabilityPropertyType(listing),
          verifiedPool: listingHasVerifiedBuyerAmenity(listing, "pool"), budget: describeVerifiedListingBudget(listing, criteria),
          passesVerifiedSearchGates: passesMatchingPoolHardGates(listing, criteria),
          verifiedDeliveryFacts: blocker === null, deliveryFactBlocker: blocker }];
      }),
    });
  }
  const funnel = auditBuySearchMatchFunnel(matchingInputs, criteria, { rankLimit: pageLimit, sampleLimit: 20 });
  const profileSnapshot = buildPersistedProfileSnapshotForDiagnostics(profile, criteria);

  const exclusionCounts = inputs.length > 0 ? countExclusionReasons(inputs, criteria) : new Map();
  const exclusionSummary =
    exclusionCounts.size > 0 ? summarizeExclusionCounts(exclusionCounts) : null;
  const noMatchSummary =
    inputs.length > 0
      ? buildMatchFunnelSummary(inputs.length, totalMatchCount, exclusionCounts)
      : inventoryCount === 0
        ? "No active listings in synced inventory."
        : null;

  const diagnostics = buildDbInventoryMatchDiagnostics({
    activeInventoryCount: inventoryCount,
    agentShareEligibleCount,
    agentShareExclusions,
    directShareByListingId,
    dbCandidatesAfterHardFilters,
    rowsLoadedForScoring: inputs.length,
    matchesReturned: matches.length,
    totalQualifyingMatches: totalMatchCount,
    matchingFetchLimit: matchingLimit,
    cappedAfterHardFilters,
    funnel,
    persistedProfileSnapshot: profileSnapshot,
    activeFilterSummary,
    exclusionSummary,
    noMatchSummary,
  });

  const includeDiagnostics = options?.includeDiagnostics === true;

  traceBuyerMatchingInventoryResult({
    traceId: buyerMatchingTraceId,
    contactId,
    userId,
    source: "findMatchingListingsForContact",
    profile,
    matches: summarizeListingsForTrace(matches.filter(match => !match.listing.sheets)),
    matchCount: totalMatchCount,
    activeFilterSummary,
  });

  console.info("[inventory-match-funnel]", {
    contactId,
    userId,
    matchCount: totalMatchCount,
    returned: matches.length,
    rowsLoaded: inputs.length,
    dbCandidatesAfterHardFilters,
    cappedAfterHardFilters,
    activeInventory: inventoryCount,
    matchingLimit,
    profileSnapshot,
    debugBuildMarker: diagnostics.debugBuildMarker,
    funnelSteps: funnel.steps,
    topExclusions: Object.entries(funnel.exclusionByReason)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5),
  });

  logReplacementSearchTraceAlias("inventory_matching_profile", {
    contactId,
    userId,
    traceId: buyerMatchingTraceId,
    profileForMatching: profileSnapshot,
    debugBuildMarker: diagnostics.debugBuildMarker,
  });

  return {
    eligible: true,
    reason: matches.length > 0 ? "ok" : "no_matches",
    profileStatus: profile.profileStatus,
    inventoryCount,
    matchCount: totalMatchCount,
    matches,
    savedListingIds,
    diagnostics: includeDiagnostics ? diagnostics : undefined,
    buyerMatchingTraceId: includeDiagnostics ? buyerMatchingTraceId : undefined,
  };
}

/** Inventory context for AI Brain suggest-reply when matches exist. */
export async function getInventoryMatchSummaryForContact(
  contactId: string,
  userId: string,
  options?: { qualificationLevel?: "low" | "medium" | "high" },
): Promise<string> {
  const result = await findMatchingListingsForContact(contactId, userId);
  if (!result.eligible) return "";

  const contact = await storage.getContact(contactId);
  const buyerAreas = contact?.userId === userId ? extractBuyerMatchCriteria(readBuyerPreferenceProfile(contact)).areas : [];

  const level = options?.qualificationLevel ?? "medium";
  if (level !== "high" && result.matchCount <= 0) return "";

  return formatInventoryMatchSummaryForAi({
    matchCount: result.matchCount,
    matches: result.matches,
    buyerAreas,
    qualificationLevel: level,
  });
}

/** Shared recommendation candidates. Sheets matches require a separate outbound delivery policy. */
export async function findMatchingListingsForContactActionContext(
  contactId: string,
  userId: string,
  options?: { includeSheets?: boolean },
) {
  const result = await findMatchingListingsForContact(contactId, userId, options);
  return {
    ...result,
    actionContext: {
      contactId,
      userId,
      matches: result.matches,
      triggeredAt: new Date().toISOString(),
    },
  };
}
