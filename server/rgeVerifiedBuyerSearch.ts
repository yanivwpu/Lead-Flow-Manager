import type { Contact, Message } from "@shared/schema";
import { buyerPreferenceExtractionPatchSchema, deriveProfileStatus, emptyBuyerPreferenceProfile,
  type BuyerPreferenceExtractionPatch, type BuyerPreferenceProfile } from "@shared/buyerPreferenceSchema";
import { fairHousingConcern } from "@shared/rgeWhatsAppReplyPolicy";
import { loadBuyerPreferenceProfileForSearch } from "./buyerPreferenceService";
import { storage } from "./storage";

export type SavedSearchFieldRejection = "inferred" | "newer_than_inbound" | "other_conversation" | "fair_housing";
export type VerifiedSearchScope = { inboundId: string; conversationId: string };

export function projectVerifiedBuyerSearch(contact: Contact, inbound: Message, profile: BuyerPreferenceProfile,
  onExcluded?: (key: keyof BuyerPreferenceExtractionPatch, reason: SavedSearchFieldRejection) => void) {
  if (inbound.userId !== contact.userId || inbound.contactId !== contact.id || inbound.direction !== "inbound" ||
      (inbound.generatedBy && inbound.generatedBy !== "human") || !inbound.createdAt) return;
  const at = inbound.createdAt.getTime();
  const verified = emptyBuyerPreferenceProfile();
  for (const key of Object.keys(buyerPreferenceExtractionPatchSchema.shape) as (keyof BuyerPreferenceExtractionPatch)[]) {
    const field = profile[key];
    if (!field) continue;
    const reason = field.source === "inferred" ? "inferred" : !(Date.parse(field.updatedAt) <= at) ? "newer_than_inbound" :
      field.conversationId && field.conversationId !== inbound.conversationId ? "other_conversation" :
      fairHousingConcern(JSON.stringify(field.value)) ? "fair_housing" : undefined;
    if (reason) onExcluded?.(key, reason);
    else Object.assign(verified, { [key]: field });
  }
  verified.profileStatus = deriveProfileStatus(verified);
  return verified;
}

/** Reconstruct the policy from the owned persisted inbound each time the inventory is checked. */
export async function loadScopedVerifiedBuyerSearch(contact: Contact, scope: VerifiedSearchScope) {
  const inbound = await storage.getMessage(scope.inboundId);
  if (!inbound || inbound.conversationId !== scope.conversationId || inbound.userId !== contact.userId ||
      inbound.contactId !== contact.id) return;
  const profile = projectVerifiedBuyerSearch(contact, inbound, await loadBuyerPreferenceProfileForSearch(contact));
  const intent = profile?.transactionIntent?.value;
  if (profile?.targetAreas?.value.length && (intent === "buy" || intent === "rent")) return profile;
}
