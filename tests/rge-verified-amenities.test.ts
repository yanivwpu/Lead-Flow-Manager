import assert from "node:assert/strict";
import test from "node:test";
import { loadBuyerPreferenceProfileForSearch } from "../server/buyerPreferenceService";
import { resolveSavedHousingRequest } from "../server/rgeWhatsAppPreferenceMemory";
import { storage } from "../server/storage";
import { resolveBuyerAmenities, resolveBuyerAmenityBudgets } from "../shared/buyerAmenities";
import { buildBuyerPreferenceAiContext } from "../shared/buyerPreferenceDisplay";
import { emptyBuyerPreferenceProfile } from "../shared/buyerPreferenceSchema";
import { describeVerifiedListingBudget, extractBuyerMatchCriteria, getListingExclusionReason, scoreListingAgainstCriteria, type MatchListingInput } from "../shared/inventory/inventoryMatchScoring";
import type { Contact, Message } from "../shared/schema";

const old = new Date("2026-11-01T12:00:00Z");
const event = {
  id: "amenity-request", userId: "owner", contactId: "contact", conversationId: "whatsapp",
  direction: "inbound", contentType: "text", createdAt: old,
} as const;
const confirmed = <T>(value: T, evidence?: string) => ({
  value, source: "explicit" as const, confidence: 1, updatedAt: old.toISOString(), evidence,
  conversationId: event.conversationId, messageId: event.id,
});
const baseProfile = {
  ...emptyBuyerPreferenceProfile(),
  transactionIntent: confirmed("buy" as const), targetAreas: confirmed(["Aventura"]),
  priceMax: confirmed(850_000), budgetCurrency: confirmed("USD"),
};
const listing = {
  id: "home", providerListingId: "home", city: "Aventura", country: "US", status: "active",
  priceCents: 80_000_000, currency: "USD", features: [], photos: [],
  listingDetails: { listingTransactionType: "sale" },
} as MatchListingInput;

const languages = [
  { locale: "en", pool: "swimming pool", garage: "garage", outdoor: "outdoor space", waterfront: "waterfront", parking: "parking",
    prior: "I need a garage. I’d also prefer a house with a swimming pool.",
    condition: "if the house has a pool", recall: "Could you tell me my preferred name and recap my home search?",
    expected: /garage as a requirement.*pool as a preference.*850,000.*900,000.*with a pool/u },
  { locale: "es", pool: "piscina", garage: "garaje", outdoor: "espacio exterior", waterfront: "frente al agua", parking: "estacionamiento",
    prior: "Necesito un garaje. También prefiero una vivienda con piscina.",
    condition: "si tiene piscina", recall: "¿Puedes recordar mi nombre y resumir mi búsqueda de vivienda?",
    expected: /garaje como requisito.*piscina.*como preferencia.*850,000.*900,000.*con piscina/u },
  { locale: "he", pool: "בריכה", garage: "מוסך", outdoor: "שטח חוץ", waterfront: "קו המים", parking: "חניה",
    prior: "אני צריך מוסך. אני מעדיף בית עם בריכה.",
    condition: "אם יש בריכה", recall: "אפשר להזכיר לי את שמי ולסכם את פרטי חיפוש הנכס שלי?",
    expected: /מוסך.*כדרישת חובה.*עדיפות.*בריכה.*850,000.*900,000.*עם בריכה/u },
] as const;

for (const language of languages) {
  test(`verified ${language.locale} amenity provenance agrees across WhatsApp, inventory and Copilot`, async t => {
    const profile = {
      ...baseProfile,
      mustHaves: confirmed([language.garage, language.pool], language.pool),
      preferredAmenities: confirmed([language.outdoor, language.parking]),
      dealBreakers: confirmed([language.waterfront]),
      conditionalBudgets: confirmed([{ maximum: 900_000, currency: "USD", period: null, condition: language.condition }]),
    };
    const contact = { id: event.contactId, userId: event.userId, buyerPreferenceProfile: profile,
      customerNameMemory: { preferredName: "Jordan", recordedAt: old.getTime(), channel: "whatsapp" } } as Contact;
    t.mock.method(storage, "getMessage", async () => ({ ...event, content: language.prior }) as Message);
    const before = JSON.stringify(profile);
    const projected = await loadBuyerPreferenceProfileForSearch(contact);
    assert.equal(JSON.stringify(profile), before, "reading the source does not rewrite stored fields");
    const modes = Object.fromEntries(resolveBuyerAmenities(projected).map(item => [item.amenity, item.mode]));
    assert.deepEqual(modes, { garage: "required", pool: "preferred", outdoorSpace: "preferred", parking: "preferred", waterfront: "excluded" });
    const inbound = { ...event, id: "fresh-inbound", content: language.recall, createdAt: new Date() } as Message;
    const replay = resolveSavedHousingRequest(contact, inbound, language.recall, 0, projected);
    assert.ok(replay?.draft.includes("Jordan"));
    assert.match(replay!.draft, language.expected);

    const copilot = buildBuyerPreferenceAiContext(projected).buyerPreferences ?? "";
    assert.match(copilot, /Must-have: Garage/u);
    assert.match(copilot, /Preferred amenity: Pool/u);
    assert.match(copilot, /Preferred amenity: Outdoor Space/u);
    assert.match(copilot, /Preferred amenity: Parking/u);
    assert.match(copilot, /Excluded amenity: Waterfront/u);
    assert.match(copilot, /Conditional budget: Up to USD 900,000 with pool/u);

    const criteria = extractBuyerMatchCriteria(projected);
    assert.deepEqual(criteria.requiredAmenities, ["garage"]);
    assert.equal(criteria.hardRequirePool, false);
    assert.equal(getListingExclusionReason({ ...listing, features: ["parking"] }, criteria), "missing garage");
    const dry = { ...listing, features: ["garage", "yard"] };
    const wet = { ...dry, features: [...dry.features, language.pool] };
    assert.ok(scoreListingAgainstCriteria(wet, criteria)!.score > scoreListingAgainstCriteria(dry, criteria)!.score);
    assert.equal(getListingExclusionReason({ ...wet, listingDetails: { waterfront: true } }, criteria), "deal-breaker: waterfront");
    assert.ok(scoreListingAgainstCriteria({ ...wet, priceCents: 89_000_000 }, criteria)?.reasons.includes("Within conditional budget with a verified pool"));
    assert.equal(getListingExclusionReason({ ...dry, priceCents: 89_000_000, description: "Room for a future pool" }, criteria), "over budget");
    assert.equal(describeVerifiedListingBudget({ ...dry, priceCents: 84_000_000 }, criteria), "standard_budget");
    assert.equal(describeVerifiedListingBudget({ ...wet, priceCents: 89_000_000 }, criteria), "pool_conditional_budget");
    assert.equal(describeVerifiedListingBudget({ ...dry, priceCents: 89_000_000, description: "Room for a future pool" }, criteria), "outside_verified_budget");
  });
}

test("budget-only amenities, evidence from another tenant, and Realtor-confirmed requirements stay distinct", async t => {
  t.mock.method(storage, "getMessage", async () => ({ ...event, userId: "another-tenant", content: "I prefer a pool." }) as Message);
  const profile = {
    ...baseProfile,
    mustHaves: confirmed(["pool"], "pool"),
    pool: { ...confirmed(true), source: "realtor" as const },
    preferredAmenities: confirmed(["pool"], "I prefer a pool."),
  };
  const contact = { id: event.contactId, userId: event.userId, buyerPreferenceProfile: profile } as Contact;
  const projected = await loadBuyerPreferenceProfileForSearch(contact);
  assert.equal(projected.mustHaves?.evidence, "pool");
  assert.equal(resolveBuyerAmenities(projected)[0]?.mode, "required");
  const condition = "if the house has a garage";
  const budgetOnly = { ...baseProfile, mustHaves: confirmed(["garage"], condition),
    conditionalBudgets: confirmed([{ maximum: 900_000, currency: "USD", period: null, condition }]) };
  assert.deepEqual(resolveBuyerAmenities(budgetOnly), []);
  assert.equal(resolveBuyerAmenityBudgets(budgetOnly)[0]?.amenity, "garage");
  const criteria = extractBuyerMatchCriteria(budgetOnly);
  assert.ok(scoreListingAgainstCriteria(listing, criteria));
  assert.equal(getListingExclusionReason({ ...listing, priceCents: 89_000_000, features: ["parking"] }, criteria), "over budget");
  assert.ok(scoreListingAgainstCriteria({ ...listing, priceCents: 89_000_000, features: ["garage"] }, criteria));
  assert.deepEqual(resolveBuyerAmenities({ ...baseProfile, mustHaves: confirmed(["pool"], "With or without a pool.") }), []);
  assert.deepEqual(resolveBuyerAmenities({ ...baseProfile, mustHaves: confirmed(["garage"], "No garage required.") }), []);
  assert.equal(resolveBuyerAmenities({ ...baseProfile,
    additionalRequirements: confirmed(["outdoor space"], "Ideally with outdoor space.") })[0]?.mode, "preferred");
});
