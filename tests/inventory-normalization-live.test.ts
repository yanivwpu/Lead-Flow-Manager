/**
 * Disposable inventory normalization regression — only backfills a fresh test workspace.
 * Run: ALLOW_DB_TEST_WRITES=1 npx tsx tests/inventory-normalization-live.test.ts
 *      (or set TEST_DATABASE_URL)
 */
import { prepareDbTestEnvironment } from "./helpers/dbTestGuard.js";

prepareDbTestEnvironment("inventory-normalization-live.test.ts");

import { sql, eq, and, inArray } from "drizzle-orm";
import { inventoryListings, inventorySources, users } from "../shared/schema";
import { MATCHABLE_INVENTORY_STATUSES } from "../shared/inventory/inventoryListingSchema";
import { heuristicPatchFromInboundText } from "../shared/buyerPreferenceExtractionNormalize";
import { mergeBuyerPreferenceProfile } from "../shared/buyerPreferenceMerge";
import { emptyBuyerPreferenceProfile } from "../shared/buyerPreferenceSchema";
import { parseBuyerSearchCommand } from "../shared/buyerSearchCommand";
import {
  auditBuySearchMatchFunnel,
  countQualifyingInventoryMatches,
  extractBuyerMatchCriteria,
  normalizeListingPropertyType,
} from "../shared/inventory/inventoryMatchScoring";
import { inventoryListingToMatchInput } from "../server/inventory/inventoryMatchingService";
import {
  fetchActiveListingsForMatching,
  resolveMatchingListingLimitForUser,
} from "../server/inventory/inventoryDb";
import {
  backfillStoredListingNormalizationForUser,
  countListingNormalizationSummary,
} from "../server/inventory/inventoryNormalizationBackfill";

const { db } = await import("../drizzle/db");

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg);
}

const MSG_RELAXED =
  "I'm a cash buyer I can buy a home up to $899,000 USD. Looking for SFH in Pompano with or without pool at least 3 bedrooms";

async function main() {
  const [{id:userId}]=await db.insert(users).values({name:"Listing fixture",email:crypto.randomUUID()+"@example.test",password:"unused"}).returning({id:users.id});
  try {
    const [source]=await db.insert(inventorySources).values({userId,provider:"bridge"}).returning();
    await db.insert(inventoryListings).values(Array.from({length:125},(_,i)=>({
      userId,sourceId:source.id,provider:source.provider,providerListingId:"fixture-"+i,
      priceCents:i<110?55000000:230000,city:i<95?"Pompano Beach":"Miami",state:"FL",beds:4,baths:2,
      propertyType:i<110?"Residential":"Residential Lease",propertySubtype:i%10?"Single Family Residence":"Townhouse",
      listingCompliance:{provider:"bridge",internetDisplay:true,listOfficeName:"Fixture",mlsSourceName:"Synthetic",mlsListingId:String(i)},
      listingDetails:{listingTransactionType:i<110?"sale":"rent"},
    })));
  await backfillStoredListingNormalizationForUser(userId, { activeOnly: true });

  const summary = await countListingNormalizationSummary(userId);
  assert(summary.total > 100, `expected substantial inventory (got ${summary.total})`);
  assert(summary.sale > summary.rent, `more sale than rent (sale=${summary.sale} rent=${summary.rent})`);
  assert(summary.house > 50, `expected SFH rows (got ${summary.house})`);

  assert(
    normalizeListingPropertyType("Townhouse", "Townhouse") === "townhouse",
    "townhouse never house",
  );
  assert(
    normalizeListingPropertyType("Townhome", null) === "townhouse",
    "townhome never house",
  );
  assert(
    normalizeListingPropertyType("Residential", "Single Family Residence") === "house",
    "SFR maps house",
  );

  const limit = await resolveMatchingListingLimitForUser(userId);
  const rows = await fetchActiveListingsForMatching(userId, limit);
  const inputs = rows.map(inventoryListingToMatchInput);

  const patch = heuristicPatchFromInboundText(MSG_RELAXED);
  const profile = mergeBuyerPreferenceProfile(emptyBuyerPreferenceProfile(), patch, undefined, {
    replaceArrayFields: parseBuyerSearchCommand(MSG_RELAXED, emptyBuyerPreferenceProfile()).replaceArrayFields,
  });
  const criteria = extractBuyerMatchCriteria(profile);
  assert(criteria.hardRequirePool === false, "with or without pool relaxes pool gate");

  const qualifying = countQualifyingInventoryMatches(inputs, criteria);
  assert(qualifying > 10, `relaxed Pompano SFH should exceed 10 (got ${qualifying})`);

  const funnel = auditBuySearchMatchFunnel(inputs, criteria, { rankLimit: 10, sampleLimit: 5 });
  const saleStep = funnel.steps.find((s) => s.label.includes("sale only"));
  assert((saleStep?.count ?? 0) > qualifying, "sale funnel step includes more than final matches");

  const pompanoRows = await db
    .select({
      propertyType: inventoryListings.propertyType,
      propertySubtype: inventoryListings.propertySubtype,
    })
    .from(inventoryListings)
    .where(
      and(
        eq(inventoryListings.userId, userId),
        inArray(inventoryListings.status, [...MATCHABLE_INVENTORY_STATUSES]),
        sql`${inventoryListings.city} ilike '%Pompano%'`,
      ),
    )
    .limit(500);

  for (const row of pompanoRows) {
    const t = normalizeListingPropertyType(row.propertyType, row.propertySubtype);
    if (/\btown/i.test(String(row.propertySubtype ?? row.propertyType ?? ""))) {
      assert(t !== "house", `town property must not be house: ${row.propertySubtype}`);
    }
  }

  console.log("inventory-normalization-live.test.ts: OK", {
    summary,
    qualifying,
    saleStep: saleStep?.count,
  });
  } finally { await db.delete(users).where(eq(users.id,userId)); }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
