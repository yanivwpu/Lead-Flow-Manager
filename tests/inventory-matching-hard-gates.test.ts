/**
 * Hard matching gates — property type, pool, waterfront.
 * Run: npx tsx tests/inventory-matching-hard-gates.test.ts
 */
import {
  extractBuyerMatchCriteria,
  rankInventoryMatches,
  listingPassesHardGatesForCriteria,
  normalizeListingPropertyType,
  type MatchListingInput,
} from "../shared/inventory/inventoryMatchScoring";
import { PgDialect } from "drizzle-orm/pg-core";
import { buildMatchingPoolProfileSqlConditions } from "../shared/inventory/inventoryMatchingPoolSql";
import { emptyBuyerPreferenceProfile } from "../shared/buyerPreferenceSchema";

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg);
}

const now = new Date().toISOString();
const inf = <T>(value: T) => ({
  value,
  source: "explicit" as const,
  confidence: 1,
  updatedAt: now,
});

const base = (overrides: Partial<MatchListingInput>): MatchListingInput => ({
  id: "x",
  providerListingId: "PX",
  status: "active",
  priceCents: 500_000_00,
  city: "Pompano Beach",
  state: "FL",
  addressLine1: "1 Main St",
  addressLine2: null,
  zip: "33062",
  beds: 3,
  baths: 2,
  propertyType: "house",
  description: "",
  features: [],
  listingUrl: null,
  photos: [],
  ...overrides,
});

assert(normalizeListingPropertyType("Single Family Residence", "SFH") === "house", "SFH normalizes to house");

const houseCriteria = extractBuyerMatchCriteria({
  ...emptyBuyerPreferenceProfile(),
  propertyTypes: inf(["house"]),
  targetAreas: inf(["Pompano"]),
});

const condoListing = base({ id: "c1", providerListingId: "C1", propertyType: "condo" });
const houseListing = base({ id: "h1", providerListingId: "H1", propertyType: "house" });

assert(
  !listingPassesHardGatesForCriteria(condoListing, houseCriteria),
  "condo excluded when buyer wants house",
);
assert(
  listingPassesHardGatesForCriteria(houseListing, houseCriteria),
  "house passes when buyer wants house",
);

const rankedType = rankInventoryMatches([condoListing, houseListing], houseCriteria, 10);
assert(rankedType.length === 1 && rankedType[0].listing.propertyType === "house", "only house in results");

const poolCriteria = extractBuyerMatchCriteria({
  ...emptyBuyerPreferenceProfile(),
  propertyTypes: inf(["house"]),
  pool: inf(true),
  mustHaves: inf(["must have pool"]),
});

const poolListing = base({
  id: "p1",
  providerListingId: "P1",
  listingDetails: { pool: true },
  features: ["Pool"],
});
const dryListing = base({
  id: "p2",
  providerListingId: "P2",
  listingDetails: { pool: false },
  description: "No pool here",
});

const rankedPool = rankInventoryMatches([poolListing, dryListing], poolCriteria, 10);
assert(rankedPool.length === 1, "no-pool listing excluded when pool required");
assert(rankedPool[0].listingId === "p1", "pool listing ranks");

const wfCriteria = extractBuyerMatchCriteria({
  ...emptyBuyerPreferenceProfile(),
  waterfront: inf(true),
});

const wfListing = base({
  id: "w1",
  providerListingId: "W1",
  listingDetails: { waterfront: true },
  description: "waterfront home",
});
const inland = base({ id: "w2", providerListingId: "W2", description: "inland lot" });

const rankedWf = rankInventoryMatches([wfListing, inland], wfCriteria, 10);
assert(rankedWf.length === 1, "non-waterfront excluded when waterfront required");

const budgetCriteria = extractBuyerMatchCriteria({
  ...emptyBuyerPreferenceProfile(),
  targetAreas: inf(["Pompano Beach"]),
  priceMax: inf(600_000),
  bedsMin: inf(3),
  bathsMin: inf(2),
  pool: inf(true),
});

const underBudget = base({
  id: "b1",
  providerListingId: "B1",
  priceCents: 575_000_00,
  listingDetails: { pool: true },
});
const overBudget = base({
  id: "b2",
  providerListingId: "B2",
  priceCents: 799_000_00,
  listingDetails: { pool: true },
});
const nearOverBudget = base({
  id: "b3",
  providerListingId: "B3",
  priceCents: 715_000_00,
  listingDetails: { pool: true },
});

assert(
  !listingPassesHardGatesForCriteria(overBudget, budgetCriteria),
  "over-budget listing hard-excluded",
);
assert(
  !listingPassesHardGatesForCriteria(nearOverBudget, budgetCriteria),
  "$715k excluded when max is $600k",
);
assert(
  listingPassesHardGatesForCriteria(underBudget, budgetCriteria),
  "under-budget listing passes hard gates",
);

const rankedBudget = rankInventoryMatches(
  [overBudget, nearOverBudget, underBudget],
  budgetCriteria,
  10,
);
assert(rankedBudget.length === 1, "only in-budget listing ranks");
assert(rankedBudget[0].listingId === "b1", "top match is under budget");


const conditionalPurchase = extractBuyerMatchCriteria({
  ...emptyBuyerPreferenceProfile(),
  transactionIntent: inf("buy"),
  budgetCurrency: inf("USD"),
  priceMax: inf(850_000),
  conditionalBudgets: inf([{ maximum: 900_000, currency: "USD", period: null, condition: "if the house has a pool" }]),
});
const sqlParams = buildMatchingPoolProfileSqlConditions(conditionalPurchase)
  .flatMap(condition => new PgDialect().sqlToQuery(condition).params);
assert(sqlParams.includes(90_000_000) && !sqlParams.includes(85_000_000), "MLS SQL pool keeps listings eligible for the conditional cap");
const overBase = base({ priceCents: 89_000_000, currency: "USD" });
assert(listingPassesHardGatesForCriteria({ ...overBase, listingDetails: { pool: true } }, conditionalPurchase), "verified pool unlocks stretch budget");
assert(!listingPassesHardGatesForCriteria(overBase, conditionalPurchase), "missing pool keeps base cap");
assert(!listingPassesHardGatesForCriteria({ ...overBase, description: "Room to build a pool" }, conditionalPurchase), "a future pool is unverified");
assert(!listingPassesHardGatesForCriteria({ ...overBase, listingDetails: { pool: false }, features: ["pool"] }, conditionalPurchase), "structured negative takes precedence");
assert(listingPassesHardGatesForCriteria({ ...overBase, priceCents: 80_000_000 }, conditionalPurchase), "base cap does not require a pool");
assert(rankInventoryMatches([{ ...overBase, features: ["pool"] }], conditionalPurchase, 1)[0]?.reasons.includes(
  "Within conditional budget with a verified pool",
), "ranking explains the conditional qualification");

const conditionalRental = extractBuyerMatchCriteria({
  ...emptyBuyerPreferenceProfile(),
  transactionIntent: inf("rent"),
  budgetCurrency: inf("EUR"),
  budgetPeriod: inf("month"),
  priceMax: inf(900),
  conditionalBudgets: inf([{ maximum: 13_200, currency: "EUR", period: "year", condition: "si tiene piscina" }]),
});
const sheetsRental = base({
  sheets: { price: { amount: "240", currency: "EUR", rentalPeriod: "week" } },
  features: ["piscina"],
  listingDetails: { listingTransactionType: "rent" },
});
assert(listingPassesHardGatesForCriteria(sheetsRental, conditionalRental), "compares weekly EUR inventory to conditional annual EUR budget");
assert(!listingPassesHardGatesForCriteria({ ...sheetsRental, features: [] }, conditionalRental), "unverified Sheets feature keeps base cap");
assert(!listingPassesHardGatesForCriteria({
  ...sheetsRental, sheets: { price: { amount: "240", currency: "USD", rentalPeriod: "week" } },
}, conditionalRental), "different currencies are incomparable");
assert(!listingPassesHardGatesForCriteria({
  ...sheetsRental, sheets: { price: { amount: "240", currency: "EUR" } },
}, conditionalRental), "unknown rental period is incomparable");

console.log("inventory-matching-hard-gates.test.ts: OK");
