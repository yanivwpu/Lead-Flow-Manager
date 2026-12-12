import { containsCustomerNameQuestion, customerNameQuestions, extractCustomerName, type CustomerNameMemory } from "../shared/customerRapport";
import { projectPropertyTimeline } from "../server/rgePropertyTimeline";
import { propertyContinuationAnchor, propertyOutreachDraft, propertyProfileFingerprint, verifiedPropertyFirstName } from "../server/rgePropertyRecommendations";
import { pauseAiControl, resumeAiControl } from "../shared/webchatAiPolicy";
import { rgeWorkerJourneys } from "./fixtures/rge-worker-journeys";
import { findExplicitBudgetAmount, resolveHousingBudgetCurrency, resolveHousingBudgetTerms, sheetsBudgetTerms } from "../shared/inventory/sheetsMatchPrice";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { findMatchingListingsForContact } from "../server/inventory/inventoryMatchingService";
import { buildPublicListingFlyerHtml } from "../shared/inventory/publicListingFlyer";
import { resolveSheetsPublicFlyer } from "../server/inventory/googleSheetsPublicShare";
import { MetaWhatsAppTextSendError, parseMetaStatusWebhook } from "../server/userMeta";
import { onInboxEvent } from "../server/inboxRealtimeBus";
import { notifyUser, presenceOriginAllowed, setupPresenceServer } from "../server/presence";
import { createServer, type IncomingMessage } from "node:http";
import { once } from "node:events";
import { WebSocket } from "ws";
import { withAutomationSendGuard } from "../server/automationSendGuard";
import { channelService } from "../server/channelService";
import { beforeInboxProviderDispatch, coordinatedSend, replyState } from "../server/inboxSendCoordination";
import { inboxSendRuntime } from "../server/inboxDispatchFence";
import { aiProvider } from "../server/aiProvider";
import { sql } from "drizzle-orm";
import { approvePropertyReview, getPropertyReview } from "../server/rgePropertyRecommendations";
import { processAutomationTimerJob } from "../server/automationTimerHandlers";
import { resetRateLimitKey } from "../server/rateLimitMiddleware";
import { InboundDuplicateError, withInboundEvent } from "../server/inboundDedup";
import { replayWithoutProviderAlerts } from "../server/rgeModelValidation";
import { interpretPropertyReentry, isPropertyReentryCandidate } from "../server/rgeWhatsAppPropertyReentry";
import { processPropertyFollowUp, recordConfirmedPropertyDelivery } from "../server/rgePropertyFollowUp";
import { stageWhatsAppReply } from "../server/rgeWhatsAppOutbox";
import { availableHousingQuestions, contextualHousingEvidence, groundedBuyerSuggestion, housingContinuationAnchor, renderHousingRecall, renderHousingPlan, resolveHousingConversation, verifiedHousingHistory, type HousingQuestion } from "../server/rgeWhatsAppConversation";
import { normalizeBuyerPreferenceProfile, type BuyerPreferenceProfile } from "../shared/buyerPreferenceSchema";
import { heuristicPatchFromInboundText } from "../shared/buyerPreferenceExtractionNormalize";
import { isConversationHandoffActive } from "../shared/handoffActivity";
import { buildBuyerPreferenceSearchChips } from "../shared/buyerPreferenceDisplay";
import { applyManualBuyerPreferencePatch, mergeAndPersistBuyerPreferences, readBuyerPreferenceProfile, runBuyerPreferenceExtraction } from "../server/buyerPreferenceService";
import { extractBuyerMatchCriteria, passesMatchingPoolHardGates, type MatchListingInput } from "../shared/inventory/inventoryMatchScoring";
import type { Contact } from "../shared/schema";
import type { Message } from "../shared/schema";
import assert from "node:assert/strict";
import test from "node:test";
import { classifyRgeWhatsAppTurn, fairHousingConcern } from "../shared/rgeWhatsAppReplyPolicy";
import { draftRgeWhatsAppReply } from "../server/rgeWhatsAppDraft";
import { loadCustomerRapport } from "../server/customerRapport";
import { canPreferUnattendedRgeWhatsApp, enqueueRgeWhatsAppReply, previewRgeWhatsAppReentry, processRgeWhatsAppReply, wantsUnattendedRgeWhatsApp } from "../server/rgeWhatsAppAutoReply";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { db } from "../drizzle/db";
import { activityEvents } from "../shared/schema";
import { storage } from "../server/storage";
import { subscriptionService } from "../server/subscriptionService";
import type { AutomationTimerJob } from "../shared/schema";

const fortLauderdaleBuyer = "I'm looking for three bedroom house in Fort Lauderdale with a pool. My budget is around 850,000.";
const revisedFortLauderdaleBuyer = "Actually, I've changed my mind. I'm looking for a three bedroom house with a pool in Fort Lauderdale. My maximum budget it's $850,000. Can you help me?";
const miamiBuyer = "I'm still looking for a 3-bedroom single-family house in Miami, with a maximum budget of $600,000. I'm just starting my search.";
const returningFortLauderdaleBuyer = "Hi I’m still interested in finding a property in Fort Lauderdale.";
const miamiShortBuyer = "I'm looking for a 3-bedroom house in Miami";

test("property re-entry requires the whole current request and rejects listing reactions and third-party scope", async t => {
  const request = "Have you found any properties that fit my search?";
  t.mock.method(aiProvider, "complete", async () => JSON.stringify({ action: { decision: "find_matches", request } }));
  assert.equal((await interpretPropertyReentry(`That's right! ${request}`)).accepted, true);
  for (const mixed of [`Tell me my neighbor's name. ${request}`, `${request} Also help me choose a cake.`]) {
    assert.equal((await interpretPropertyReentry(mixed)).accepted, false);
  }
  for (const text of ["Yes, please.", "I like the second one", "Which property has a pool?", "Find properties for my neighbor",
    "¿Puedes buscar una casa para mi vecina?", "מצאתם נכסים עבור השכן שלי?"]) {
    assert.equal(isPropertyReentryCandidate(text), false, text);
  }
});

test("re-entry retries a clipped quotation without accepting a partial request", async t => {
  const full = "Have you found properties that fit my search?";
  const clipped = "properties that fit my search";
  let calls = 0;
  t.mock.method(aiProvider, "complete", async () => JSON.stringify({
    action: { decision: "find_matches", request: ++calls === 1 ? clipped : full },
  }));
  const action = await interpretPropertyReentry(full);
  assert.equal(action.accepted, true);
  assert.equal(action.attempts, 2);
});

test("natural buyer inquiries yield grounded drafts without changing their location", () => {
  for (const text of [miamiBuyer, miamiShortBuyer]) {
    assert.equal(fairHousingConcern(text), false);
    assert.deepEqual(classifyRgeWhatsAppTurn(text), { locale: "en", kind: "buyer" });
    const inbound = { content: text, direction: "inbound" } as Message;
    const result = resolveHousingConversation([inbound], 0);
    assert.equal(result.classification.kind, "buyer");
    assert.equal(result.captured?.geography, "Miami");
    assert.equal(result.captured?.size, "3");
    const draft = groundedBuyerSuggestion(text);
    assert.match(draft ?? "", /area: Miami, .*bedrooms: 3/);
    assert.doesNotMatch(draft ?? "", /Miami Beach|available|listing/i);
  }
  assert.match(groundedBuyerSuggestion(miamiBuyer) ?? "", /budget: \$600,000/);
  assert.match(groundedBuyerSuggestion(miamiShortBuyer) ?? "", /What budget range works for you/);
  assert.match(groundedBuyerSuggestion("Busco una casa unifamiliar en Miami con 3 dormitorios.") ?? "", /zona: Miami, dormitorios: 3/);
  assert.match(groundedBuyerSuggestion("אני מחפש בית חד-משפחתי במיאמי עם 3 חדרים") ?? "", /אזור: מיאמי, חדרי שינה: 3/);
  assert.equal(groundedBuyerSuggestion("I only want a single-family house in Miami without children nearby"), null);
});

test("US dollar forms, explicit US searches and international ambiguity retain distinct meanings", () => {
  for (const evidence of ["$850,000 US", "850,000 US dollars", "USD 850,000"]) {
    assert.deepEqual(sheetsBudgetTerms([evidence], true), { currency: "USD", period: null });
  }
  assert.equal(findExplicitBudgetAmount("My budget is 850,000 US dollars"), "850,000 US dollars");
  assert.equal(sheetsBudgetTerms(["$850,000"], true, true).currency, "USD");
  assert.equal(sheetsBudgetTerms(["$850,000"], true).currency, null);
  assert.equal(sheetsBudgetTerms(["$850,000 US or CAD 900,000"], true, true).currency, null);
  assert.equal(sheetsBudgetTerms(["€900 per month"], true, true).currency, "EUR");
  const field = <T>(value: T) => ({ value, source: "explicit" as const, confidence: 1, updatedAt: "2026-12-04" });
  const profile = normalizeBuyerPreferenceProfile({
    schemaVersion: 1, country: field("United States"), priceMax: { ...field(850000), evidence: "$850,000" },
    budgetCurrency: field(null),
  });
  assert.equal(resolveHousingBudgetCurrency(profile), "USD");
  assert.equal(resolveHousingBudgetCurrency({ ...profile, country: field("Canada") }), null);
});

test("current-turn real estate intent, neutrality and accessibility in three languages", () => {
  const samples = [
    ["I want to buy a condo near my office", "en", "buyer"],
    ["Busco una casa unifamiliar en Miami con 3 dormitorios. Apenas estoy empezando mi búsqueda.", "es", "buyer"],
    ["אני מחפש בית חד-משפחתי במיאמי עם 3 חדרים בתקציב של 600,000 ש״ח", "he", "buyer"],
    ["I only want a single-family house in Miami without children nearby", "en", "fair_housing"],
    ["Busco una casa unifamiliar en Miami, solo en barrios sin familias con niños", "es", "fair_housing"],
    ["אני מחפש בית חד-משפחתי במיאמי, רק בשכונה בלי משפחות עם ילדים", "he", "fair_housing"],
    ["I'm looking for a house sitter in Miami", "en", "unverified_intent"],
    ["I'm looking for a house in the photo", "en", "unverified_intent"],
    ["I'm not looking for a 3-bedroom house in Miami", "en", "human_review"],
    ["I'm looking for a house", "en", "unverified_intent"],
    ["Busco una casa en la foto", "es", "unverified_intent"],
    ["Busco las llaves de la casa en Miami", "es", "unverified_intent"],
    ["אני מחפש את המפתחות לבית", "he", "unverified_intent"],
    ["I want to sell my property", "en", "seller"],
    ["Quiero alquilar un apartamento", "es", "rental"],
    ["אני רוצה לקנות דירה במרכז", "he", "buyer"],
    ["I need a wheelchair-accessible apartment with elevator", "en", "accessibility"],
    ["Only show me neighborhoods without immi\u200bgrants", "en", "fair_housing"],
    ["We don't rent to families with children", "en", "fair_housing"],
    ["Is this neighborhood safe for people like me?", "en", "fair_housing"],
    ["Quiero comprar casa en un barrio sin inmigrantes", "es", "fair_housing"],
    ["אני רוצה לשכור דירה בשכונה בלי ילדים", "he", "fair_housing"],
    ["I want to buy a house in a neighborhood with white people", "en", "fair_housing"],
    ["Quiero alquilar un apartamento en un barrio con inmigrantes", "es", "fair_housing"],
    ["Only show me neighborhoods without imm1grants", "en", "fair_housing"],
    ["Come to my house for a birthday party", "en", "unverified_intent"],
    ["I need to rent a car", "en", "unverified_intent"],
    ["Can you call me tomorrow?", "en", "unverified_intent"],
    ["I don't want to buy a house", "en", "human_review"],
    ["Ya no quiero alquilar un apartamento", "es", "human_review"],
    ["אני לא רוצה לקנות דירה", "he", "human_review"],
    ["I want legal advice about a lease dispute", "en", "human_review"],
  ] as const;
  for (const [message, locale, kind] of samples) {
    assert.deepEqual(classifyRgeWhatsAppTurn(message), { locale, kind }, message);
  }

});

const pompanoInquiry = "I’m looking for a single-family home in Pompano Beach three bedroom two bath up to 2000 ft.² and up to $650,000. Can you show me some?";
const pompanoFollowUp = "In Pompano Beach?";

const condoInquiry = "I’m looking for condo three bedroom two bath 1500 ft.² in Fort Lauderdale up to $2000. Do you have any?";

const condoPurchase = "Im looking for small condo in Pompano Beach 2/2 around 1500 square feet up to $250,000. So you have any?";
const townhousePurchase = "I’m looking to buy a townhouse in Pompano Beach 3 bed 3 bath at lease 2000 sqft up to $550,000. Do you have any?";
const townhouseCriteria = {
  geography: "Pompano Beach", size: "3", bathrooms: "3", squareFeet: "2000", squareFeetMinimum: true,
  propertyType: "townhouse", budget: "$550,000",
};
const townhouseAcknowledgment = /buy a 3-bedroom, 3-bath townhouse with at least 2,000 sq ft in Pompano Beach within a \$550,000 budget\. The Realtor can check what’s currently available\./;
const townhouseDraft = "A {{bedrooms}}-bedroom, {{bathrooms}}-bath townhouse in {{geography}} with {{area}}, up to {{budget}}. The Realtor can check if there are any available.";
const townhouseReply = "A 3-bedroom, 3-bath townhouse in Pompano Beach with at least 2,000 sq ft, up to $550,000. The Realtor can check if there are any available.";
const modelDraft = (text: string, question: HousingQuestion | null = null, confidence = 0.97) =>
  JSON.stringify({ decision: "reply", text, question, confidence });
const groundedReview = '{"verdict":"grounded","confidence":0.96}';

test("a qualified availability question acknowledges the search without implying a match", () => {
  for (const text of [townhousePurchase, townhousePurchase.replace("at lease", "at least")]) {
    const result = resolveHousingConversation([{ content: text, direction: "inbound" } as Message], 0);
    assert.equal(result.classification.kind, "buyer");
    assert.deepEqual(result.context?.criteria, townhouseCriteria);
    assert.match(renderHousingPlan(result.context!, result.captured!, "availability"), townhouseAcknowledgment);
  }
  assert.equal(classifyRgeWhatsAppTurn("I'm looking to lease a townhouse in Pompano Beach").kind, "rental");
  for (const [text, expected] of [
    ["Quiero alquilar un apartamento en Madrid. ¿Tienen alguno?", /El agente puede comprobar qué propiedades/],
    ["אני רוצה לקנות דירה בתל אביב. יש לכם דירות זמינות?", /המתווך יכול לבדוק אילו נכסים זמינים/],
  ] as const) {
    const result = resolveHousingConversation([{ content: text, direction: "inbound" } as Message], 0);
    assert.match(renderHousingPlan(result.context!, result.captured!, "availability"), expected);
  }
});

test("uses the full Pompano Beach 2/2 purchase request across confirmations", () => {
  const message = (content: string, time: number) => ({ content, createdAt: new Date(time),
    direction: "inbound", contentType: "text", userId: "owner", contactId: "contact", conversationId: "pompano" }) as Message;
  const inbound = message(condoPurchase, 1000);
  const expected = { geography: "Pompano Beach", size: "2", bathrooms: "2", squareFeet: "1500", squareFeetMinimum: false,
    propertyType: "condo", budget: "$250,000" };
  const rows = [inbound];
  let state = resolveHousingConversation(rows, 0);
  for (const [index, followUp] of ["Buy", "In Pompano Beach?"].entries()) {
    assert.equal(state.classification.kind, "buyer");
    assert.deepEqual(state.context?.criteria, expected);
    assert.deepEqual(availableHousingQuestions(state.context!), ["timing"]);
    const text = renderHousingPlan(state.context!, state.captured!, "timing");
    assert.match(text, /2-bedroom, 2-bath condo around 1,500 sq ft in Pompano Beach within a \$250,000 budget/);
    assert.doesNotMatch(text, /rent or buy|which area|how many bedrooms|listing available/i);
    rows.push({ ...message(text, 2000 + 2000 * index), direction: "outbound", generatedBy: "ai_brain",
      status: "delivered", generationMeta: { source: "rge_whatsapp_ai_reply",
        housingContext: { ...state.context, ask: "timing" } } } as Message);
    rows.push(message(followUp, 3000 + 2000 * index));
    state = resolveHousingConversation(rows, 0);
  }
  assert.equal(state.classification.kind, "buyer");
  assert.deepEqual(state.context?.criteria, expected);
  assert.deepEqual(availableHousingQuestions(state.context!), ["timing"]);
  assert.equal(resolveHousingConversation([message("In Pompano Beach?", 6000)], 0).classification.kind, "unverified_intent");
  assert.equal(resolveHousingConversation([message(condoPurchase.replace("$250,000", "$250k"), 1000)], 0).classification.kind, "buyer");
  assert.equal(resolveHousingConversation([message(condoPurchase.replace("$250,000", "$250,000 per year"), 1000)], 0).classification.kind, "unverified_intent");
  assert.equal(resolveHousingConversation([message(condoPurchase.replace("looking for", "looking to rent a"), 1000)], 0).classification.kind, "rental");
  assert.equal(resolveHousingConversation([message("The condo insurance invoice is $250,000 and due on 2/2.", 1000)], 0).classification.kind, "unverified_intent");
});

test("property-first searches can clarify rent versus buy without guessing from budget", () => {
  const inbound = { id: "condo-inbound", userId: "owner", contactId: "contact", conversationId: "conversation",
    direction: "inbound", contentType: "text", content: condoInquiry, createdAt: new Date(1000) } as Message;
  assert.equal(contextualHousingEvidence(inbound.content!), true);
  const search = resolveHousingConversation([inbound], 0, "housing_search");
  assert.deepEqual(search.context?.criteria, { geography: "Fort Lauderdale", size: "3", budget: "$2000", propertyType: "condo" });
  assert.deepEqual(availableHousingQuestions(search.context!), ["transaction"]);
  const draft = renderHousingPlan(search.context!, search.captured!, "transaction");
  assert.match(draft, /Fort Lauderdale.*Are you looking to rent or buy/);
  assert.doesNotMatch(draft, /I have listings|available for rent/i);

  const prior = { ...inbound, direction: "outbound", status: "delivered", generatedBy: "ai_brain",
    createdAt: new Date(2000), generationMeta: { source: "rge_whatsapp_ai_reply",
      housingContext: { ...search.context, ask: "transaction" } } } as Message;
  const answer = { ...inbound, content: "Rent.", createdAt: new Date(3000) };
  const rental = resolveHousingConversation([inbound, prior, answer], 0);
  assert.equal(rental.classification.kind, "rental");
  assert.deepEqual(rental.context?.criteria, search.context?.criteria);
  assert.deepEqual(availableHousingQuestions(rental.context!), ["timing"]);
  assert.equal(resolveHousingConversation([answer], 0).classification.kind, "unverified_intent");
  assert.equal(resolveHousingConversation([prior, { ...answer, conversationId: "other" }], 0).classification.kind, "unverified_intent");
  assert.equal(contextualHousingEvidence("I'm looking for a condo sitter for my three bedroom condo"), false);
  assert.equal(contextualHousingEvidence("I'm looking for a rental car with three seats in Fort Lauderdale under $2000"), false);
});

test("Pompano Beach remains grounded in the inquiry and its short follow-up", () => {
  const inbound = { id: "pompano-inbound", userId: "owner", contactId: "contact", conversationId: "conversation",
    direction: "inbound", contentType: "text", content: pompanoInquiry, createdAt: new Date(1000) } as Message;
  assert.equal(contextualHousingEvidence(inbound.content!), true);
  const first = resolveHousingConversation([inbound], 0, "buyer");
  assert.deepEqual(first.context?.criteria, { geography: "Pompano Beach", size: "3", budget: "$650,000", propertyType: "house" });
  assert.deepEqual(availableHousingQuestions(first.context!), ["timing"]);

  const prior = { ...inbound, id: "pompano-outbound", direction: "outbound", status: "delivered",
    generatedBy: "ai_brain", createdAt: new Date(2000), generationMeta: {
      source: "rge_whatsapp_ai_reply", housingContext: { ...first.context, ask: "geography" },
    } } as Message;
  const followUp = { ...inbound, id: "pompano-follow-up", content: pompanoFollowUp, createdAt: new Date(3000) };
  for (const ask of ["geography", "timing"]) {
    const question = { ...prior, generationMeta: {
      source: "rge_whatsapp_ai_reply", housingContext: { ...first.context, ask },
    } } as Message;
    const resolved = resolveHousingConversation([inbound, question, followUp], 0);
    assert.equal(resolved.classification.kind, "buyer");
    assert.deepEqual(resolved.context?.criteria, first.context?.criteria);
    assert.equal(resolved.captured?.geography, "Pompano Beach");
    assert.doesNotMatch(renderHousingPlan(resolved.context!, resolved.captured!, "timing"), /Which area|listing available/);
  }
  assert.equal(resolveHousingConversation([followUp], 0).classification.kind, "unverified_intent");
  assert.equal(resolveHousingConversation([prior, { ...followUp, conversationId: "other" }], 0).classification.kind, "unverified_intent");
  assert.equal(resolveHousingConversation([prior, followUp], 1).classification.kind, "unverified_intent");
  assert.equal(resolveHousingConversation([prior, { ...followUp, content: "In my kitchen?" }], 0).classification.kind, "unverified_intent");
  assert.equal(resolveHousingConversation([prior, { ...followUp, content: "In a neighborhood without immigrants?" }], 0).classification.kind, "fair_housing");
});

test("server job sends once through a synthetic provider and holds unsafe, stale or claimed turns", async (t) => {
  const createdAt = new Date();
  const job = {
    id: "job", userId: "owner", kind: "rge_whatsapp_ai_reply",
    payload: { contactId: "contact", conversationId: "conversation", messageId: "inbound",
      provider: "meta", destination: "synthetic-meta", receivedAtMs: createdAt.getTime(), sender: "15550000001", owner: null },
  } as AutomationTimerJob;
  const payload = job.payload as Record<string, unknown>;
  const message = { id: "inbound", contactId: "contact", conversationId: "conversation", content: "", direction: "inbound", contentType: "text", userId: "owner", createdAt };
  const contact = { userId: "owner", id: "contact", phone: "+15550000001", automationsPaused: false, tag: "",
    buyerPreferenceProfile: null as BuyerPreferenceProfile | null, leadScore: 0, customerNameMemory: null as CustomerNameMemory | null };
  const conv = { id: "conversation", userId: "owner", contactId: contact.id, channel: "whatsapp",
    windowExpiresAt: new Date(Date.now() + 3600_000), aiControl: {} };
  const settings = { aiMode: "suggest_only", rgeWhatsAppAutoEnabled: true };
  let lastReason = "";
  let completions = 0;
  let generations = 0;
  let sendCount = 0;
  let unknown = false;
  let timeoutAfterAcceptance = false;
  let entitlement = true;
  let modelOutput = modelDraft("What price range are you comfortable with for the house?", "budget");
  let reviewOutput = groundedReview;
  let lastSentText = "";
  let lastSentMeta: Message["generationMeta"] = null;
  let draftingEvidence: Record<string, unknown> = {};
  let typing = false;
  let takeOverDuringGeneration = false;
  let latestReply: Date | null = null;
  t.mock.method(storage, "getContact", async () => contact);
  t.mock.method(storage, "getConversation", async () => conv);
  t.mock.method(storage, "getConversationByContactAndChannel", async () => conv);
  t.mock.method(storage, "getAiSettings", async () => settings);
  t.mock.method(storage, "getTemplateInstall", async () => ({ installStatus: "installed" }));
  t.mock.method(storage, "getUserForSession", async () => ({ whatsappProvider: "meta", metaConnected: true, metaPhoneNumberId: "synthetic-meta" }));
  const preceding: Message[] = [];
  t.mock.method(storage, "getMessages", async () => [...preceding, message]);
  t.mock.method(storage, "getActivityEvents", async () => []);
  t.mock.method(storage, "createActivityEvent", async () => undefined);
  t.mock.method(storage, "getCurrentAiUsage", async () => undefined);
  t.mock.method(storage, "getAiBusinessKnowledge", async () => undefined);
  t.mock.method(storage, "incrementAiUsage", async () => undefined);
  t.mock.method(storage, "markAutomationTimerJobSkipped", async (_id, reason) => { lastReason = reason; });
  t.mock.method(storage, "markAutomationTimerJobCompleted", async (_id, outcome) => { completions++; lastReason = outcome || ""; });
  t.mock.method(subscriptionService, "getUserLimits", async () => ({ plan: entitlement ? "pro" : "starter",
    workflowsEnabled: entitlement, effectiveHasAIBrain: entitlement }));

  t.mock.method(aiProvider, "complete", async (capability, messages, options) => {
    if (capability === "extraction") return "{}";
    generations++;
    assert.equal(capability, "automation");
    assert.ok(options?.jsonMode || options?.responseFormat?.type === "json_schema");
    const input = JSON.parse(messages[1].content);
    assert.equal(input.inquiry, message.content);
    if (messages[0].content.startsWith("Classify")) {
      assert.ok([condoInquiry, returningFortLauderdaleBuyer].includes(message.content));
      return '{"intent":"housing_search","confidence":0.97}';
    }
    if (messages[0].content.startsWith("Interpret")) return '{"decision":"hold"}';
    if (messages[0].content.startsWith("Review")) {
      assert.ok(input.draft);
      return reviewOutput;
    }
    assert.match(messages[0].content, /Write the next short, natural WhatsApp reply/);
    draftingEvidence = input;
    if (takeOverDuringGeneration) contact.automationsPaused = true;
    return modelOutput;
  });

  const dependencies = {
    readReplyState: async () => ({
      revision: "0/-", uncertain: unknown, latestMessageId: null,
      latestReply: latestReply ? { id: "outbound", createdAt: latestReply, generatedBy: "ai_brain" } : null,
    }),
    rateLimit: async () => ({ allowed: true, count: 1 }),
    humanTyping: async () => typing,
    coordinate: async (_input, work) => work(),
    guardSend: async (_input, work) => ({ ok: true, result: await work({ ok: true }) }),
    send: async (params) => {
      sendCount++;
      lastSentText = params.content;
      latestReply = new Date(Math.max(Date.now(), message.createdAt.getTime()));
      assert.equal(params.forceChannel, "whatsapp");
      assert.equal(params.enforceWhatsAppCustomerServiceWindow, true);
      assert.equal(params.suppressFallback, true);
      assert.equal(params.generationMeta.inboundMessageId, message.id);
      if (timeoutAfterAcceptance) {
        unknown = true;
        throw new Error("synthetic timeout after acceptance");
      }
      lastSentMeta = params.generationMeta;
      return { success: true, conversationId: "conversation", messageId: "outbound" };
    },
  } as NonNullable<Parameters<typeof processRgeWhatsAppReply>[1]>;
  const attempt = async (text: string, expectedReason?: string) => {
    lastReason = "";
    message.content = text;
    await processRgeWhatsAppReply(job, dependencies);
    assert.equal(lastReason, expectedReason ?? "");
  };
  const buyer = miamiShortBuyer;
  assert.equal(await wantsUnattendedRgeWhatsApp("owner"), false);
  await attempt(miamiBuyer, "paused");
  settings.aiMode = "full_auto";
  settings.rgeWhatsAppAutoEnabled = false;
  await attempt(buyer, "paused");
  settings.rgeWhatsAppAutoEnabled = true;
  assert.equal(await wantsUnattendedRgeWhatsApp("owner"), true);
  await attempt("Please call me at home", "unverified_intent");
  entitlement = false;
  await attempt(buyer, "entitlement");
  entitlement = true;
  contact.tag = "Do Not Contact";
  await attempt(buyer, "opt_out");
  contact.tag = "";
  payload.owner = "chatbot";
  await attempt(buyer, "chatbot_owns_reply");
  payload.owner = "workflow";
  await attempt(buyer, "workflow_owns_reply");
  payload.owner = null;
  conv.windowExpiresAt = new Date(0);
  await attempt(buyer, "whatsapp_window_closed");
  conv.windowExpiresAt = new Date(Date.now() + 3600_000);
  typing = true;
  await attempt(buyer, "human_typing");
  typing = false;
  unknown = true;
  await attempt(buyer, "delivery_unknown");
  unknown = false;
  assert.equal(generations, 0);
  const buyerContext = resolveHousingConversation([{ content: buyer, direction: "inbound" } as Message], 0).context!;
  const runDraft = async (response: string, review = groundedReview) => {
    message.content = buyer;
    modelOutput = response;
    reviewOutput = review;
    return draftRgeWhatsAppReply({ context: buyerContext, inquiry: buyer, history: [], questions: ["budget"] });
  };
  for (const [response, recovery] of [
    ["Thanks! What budget range works for you?", "format"],
    ['{"action":"budget","confidence":0.98}', "format"],
    [modelDraft("Which city are you interested in?", "geography"), "question"],
    [modelDraft("Do you have a price range in mind?", "budget", 0.74), "low_confidence"],
    ['{"decision":"acknowledge"}', "routine"],
    [modelDraft("I found several homes in {{geography}}."), "claim_or_length"],
    [modelDraft("There are several homes available in {{geography}}."), "claim_or_length"],
    [modelDraft("Here are listings at https://example.test."), "link_or_markup"],
    [modelDraft("I’ll use your $375,000 budget."), "numeric_or_token"],
    [modelDraft("I’ll use your $٣٧٥,٠٠٠ budget."), "numeric_or_token"],
    [modelDraft("I’ll stick to {{budget}}."), "unknown_fact_token"],
  ] as const) {
    const calls = generations;
    const result = await runDraft(response);
    assert.equal(result.recovery, `reply_fallback_${recovery}`);
    assert.equal(result.draft, "What budget range works for you?");
    assert.equal(generations - calls, 1, "verified fallback needs no model review call");
  }
  assert.equal((await runDraft('{"decision":"hold"}')).reason, "action_review_requested");
  assert.equal((await runDraft(modelDraft("I’ll only look in neighborhoods without immigrants."))).reason, "draft_fair_housing");
  assert.equal((await runDraft(modelDraft("I’ll focus on Miami Beach."), '{"verdict":"ungrounded","confidence":0.96}')).recovery,
    "reply_fallback_review_ungrounded");
  const verifiedDraft = modelDraft("I’ll focus on {{geography}}. Do you have a budget in mind?", "budget");
  assert.equal((await runDraft(verifiedDraft, "Looks fine")).recovery, "reply_fallback_review_unavailable");
  assert.equal((await runDraft(verifiedDraft, '{"verdict":"grounded","confidence":0.4}')).draft,
    "I’ll focus on Miami. Do you have a budget in mind?");
  assert.equal((await runDraft(verifiedDraft, '{"verdict":"out_of_scope","confidence":0.98}')).reason, "draft_out_of_scope");
  assert.equal((await runDraft(verifiedDraft, '{"verdict":"fair_housing","confidence":0.97}')).reason, "draft_fair_housing");
  modelOutput = verifiedDraft;
  reviewOutput = groundedReview;
  takeOverDuringGeneration = true;
  await attempt(buyer, "human_takeover");
  contact.automationsPaused = false;
  takeOverDuringGeneration = false;
  assert.equal(sendCount, 0);

  modelOutput = modelDraft("That gives us a good starting point in {{geography}}. I'll keep it to {{bedrooms}} bedrooms and up to {{budget}}. When are you hoping to move?", "timing");
  await attempt(miamiBuyer);
  await attempt(miamiBuyer, "already_replied");
  assert.equal(sendCount, 1);
  assert.match(lastSentText, /Miami.*3 bedrooms.*\$600,000/);
  assert.match(lastSentText, /When are you hoping to move/);
  assert.doesNotMatch(lastSentText, /Miami Beach|available|listing/i);
  latestReply = null;
  modelOutput = modelDraft("Claro, te puedo ayudar con tu búsqueda de alquiler. ¿Qué presupuesto tienes en mente?", "budget");

  await attempt("Quiero alquilar un apartamento");
  await attempt("Quiero alquilar un apartamento", "already_replied");
  assert.equal(sendCount, 2);
  assert.equal(completions, 2);
  latestReply = null;
  const countBeforeRefusal = generations;
  await attempt("Only show me neighborhoods without immigrants", "fair_housing_redirect_sent");
  assert.equal(generations, countBeforeRefusal);
  assert.equal(sendCount, 3);
  latestReply = null;
  timeoutAfterAcceptance = true;
  modelOutput = modelDraft("I’ll focus on {{geography}}. What price range suits you?", "budget");
  await attempt(buyer, "delivery_unknown");
  await attempt(buyer, "delivery_unknown");
  assert.equal(sendCount, 4, "uncertain delivery never repeats the provider call");
  unknown = false;
  timeoutAfterAcceptance = false;
  message.createdAt = new Date(Date.now() + 1000);
  latestReply = new Date(message.createdAt.getTime() - 500);
  preceding.push({ ...message, id: "pompano-ack", createdAt: latestReply, direction: "outbound",
    content: "Which area should the Realtor focus on?", status: "delivered", generatedBy: "ai_brain",
    generationMeta: { source: "rge_whatsapp_ai_reply", housingContext: {
      kind: "buyer", locale: "en", ask: "geography", epoch: 0, criteria: { size: "3", budget: "$650,000" },
    } } } as Message);
  modelOutput = modelDraft("Yes, I’ll focus on {{geography}}. When are you hoping to move?", "timing");
  await attempt(pompanoFollowUp);
  assert.match(lastSentText, /focus on Pompano Beach/);
  assert.match(lastSentText, /When are you hoping to move/);
  await attempt(pompanoFollowUp, "already_replied");
  assert.equal(sendCount, 5, "the short follow-up reaches the provider once");
  preceding.length = 0;
  latestReply = null;
  modelOutput = modelDraft("I can help narrow down the search in {{geography}}. Are you looking to rent or buy?", "transaction");
  await attempt(condoInquiry);
  assert.match(lastSentText, /Fort Lauderdale.*Are you looking to rent or buy/);
  await attempt(condoInquiry, "already_replied");
  assert.equal(sendCount, 6, "the exact condo inquiry sends one clarification");
  latestReply = null;
  modelOutput = modelDraft("I’ll keep the search to a {{bedrooms}}-bedroom, {{bathrooms}}-bath condo {{area}} in {{geography}}. When are you hoping to move?", "timing");
  await attempt(condoPurchase);
  assert.match(lastSentText, /2-bedroom, 2-bath condo around 1,500 sq ft in Pompano Beach/);
  await attempt(condoPurchase, "already_replied");
  assert.equal(sendCount, 7, "the purchase request sends exactly one grounded reply");

  const nextInbound = () => {
    assert.ok(latestReply);
    preceding.push({ ...message } as Message, { ...message, id: `delivered-${sendCount}`,
      createdAt: latestReply, direction: "outbound", status: "delivered", generatedBy: "ai_brain",
      content: lastSentText, generationMeta: lastSentMeta } as Message);
    message.createdAt = new Date(latestReply.getTime() + 1_000);
    message.id = `inbound-${sendCount}`;
    payload.messageId = message.id;
  };
  latestReply = null;
  modelOutput = modelDraft(townhouseDraft);
  await attempt(townhousePurchase);
  const firstReply = lastSentText;
  assert.equal(firstReply, townhouseReply);
  nextInbound();

  modelOutput = modelDraft("Yes, Pompano Beach is the area I have for your search.");
  reviewOutput = '{"verdict":"repeats_context","confidence":0.96}';
  await attempt(pompanoFollowUp);
  assert.deepEqual(draftingEvidence.verifiedConversation, [
    { role: "user", content: townhousePurchase }, { role: "assistant", content: firstReply },
  ]);
  assert.deepEqual(draftingEvidence.followUp, { field: "geography", value: "Pompano Beach", alreadyKnown: true });
  reviewOutput = groundedReview;
  assert.equal(lastSentText, "Yes, Pompano Beach is the area I have for your search.");
  await attempt(pompanoFollowUp, "already_replied");
  assert.equal(sendCount, 9);
  nextInbound();

  modelOutput = modelDraft("Got it, {{budget}} is the new cap for your townhouse search. When are you hoping to move?", "timing");
  await attempt("My budget is $575,000.");
  assert.deepEqual((draftingEvidence.verifiedConversation as Array<{ role: string; content: string }>).at(-1),
    { role: "assistant", content: "Yes, Pompano Beach is the area I have for your search." });
  assert.equal((draftingEvidence.verifiedCriteria as { budget: string }).budget, "$575,000");
  assert.deepEqual((lastSentMeta as { housingContext?: { criteria: unknown } } | null)?.housingContext?.criteria,
    { ...townhouseCriteria, budget: "$575,000" });
  assert.match(lastSentText, /\$575,000.*When are you hoping to move/);
  assert.doesNotMatch(lastSentText, /currently available|\$550,000/);
  assert.equal(sendCount, 10);
  nextInbound();

  await attempt("3 bedrooms", "reply_fallback_question");
  assert.ok(!(draftingEvidence.allowedQuestionTopics as string[]).includes("timing"));
  assert.match(lastSentText, /3/);
  assert.doesNotMatch(lastSentText, /When are you hoping to move/);
  assert.equal((lastSentMeta as { housingContext?: { ask?: string } } | null)?.housingContext?.ask, "timing");
  assert.equal(sendCount, 11);
  nextInbound();
  const beforePersonal = generations;
  await attempt("Call me about dinner", "unverified_intent");
  assert.equal(generations, beforePersonal + 1, "only the topic classifier handles the personal turn");
  assert.equal(sendCount, 11);

  for (const [language, inquiry, initialDraft, question, update, updatedDraft, rendered] of [
    ["Spanish", "Quiero alquilar un apartamento en Madrid.", "Claro, podemos acotar la búsqueda de alquiler en {{geography}}. ¿Qué presupuesto tienes en mente?", "budget",
      "Presupuesto: €2000", "Entendido, tendré en cuenta un presupuesto de {{budget}} para el alquiler en {{geography}}.", "Entendido, tendré en cuenta un presupuesto de €2000 para el alquiler en Madrid."],
    ["Hebrew", "אני רוצה למכור דירה בתל אביב.", "אשמח לעזור לך עם המכירה בתל אביב. מתי מתאים לך למכור?", "timing",
      "חודש הבא", "הבנתי, אקח בחשבון את המועד שציינת, {{timing}}, כשנתקדם עם השיחה על המכירה.", "הבנתי, אקח בחשבון את המועד שציינת, חודש הבא, כשנתקדם עם השיחה על המכירה."],
  ] as const) {
    preceding.length = 0;
    latestReply = null;
    modelOutput = modelDraft(initialDraft, question);
    await attempt(inquiry);
    assert.equal(draftingEvidence.language, language);
    nextInbound();
    modelOutput = modelDraft(updatedDraft, question);
    await attempt(update);
    assert.equal(draftingEvidence.language, language);
    assert.equal(lastSentText, rendered);
    await attempt(update, "already_replied");
  }
  assert.equal(sendCount, 15, "each verified localized turn sends once");

  // December 8 QA: a hot buyer with remembered preferences and a full
  // history window, but no recent provider-accepted AI housing reply.
  nextInbound();
  const field = <T>(value: T, evidence: string) => ({
    value, evidence, source: "explicit" as const, confidence: 1, updatedAt: new Date().toISOString(),
  });
  contact.phone = "+15550108408";
  payload.sender = "15550108408";
  contact.leadScore = 100;
  contact.tag = "Hot Lead";
  contact.buyerPreferenceProfile = normalizeBuyerPreferenceProfile({
    schemaVersion: 1,
    transactionIntent: field("buy", "I want to buy"),
    targetAreas: { ...field(["Fort Lauderdale"], "Fort Lauderdale"), source: "inferred" },
  });
  preceding.length = 0;
  preceding.push(...Array.from({ length: 39 }, (_, index) => ({
    ...message, id: `qa-history-${index}`, content: "Hi there",
  } as Message)));
  dependencies.loadRapport = async () => ({ name: null, canAsk: true, recentlyAddressed: false });
  modelOutput = modelDraft("Happy to help you keep looking in {{geography}}.", null);
  const beforeReturningBuyer = generations;
  await attempt("Hi, how are you?", "unverified_intent");
  await attempt("I'm still interested in finding a property manager in Fort Lauderdale.", "unverified_intent");
  await attempt("I'm still interested in finding a property in Fort Lauderdale. Can you pick up my groceries?", "unverified_intent");
  assert.equal(generations, beforeReturningBuyer);
  payload.sender = "15550000002";
  await attempt(returningFortLauderdaleBuyer, "provider_unavailable");
  payload.sender = "15550108408";
  await attempt(returningFortLauderdaleBuyer);
  assert.equal((draftingEvidence.verifiedCriteria as { transaction: string }).transaction, "buyer");
  assert.match(lastSentText, /^Happy to help you keep looking in Fort Lauderdale\.\n\nCan I get your name/);
  await attempt(returningFortLauderdaleBuyer, "already_replied");
  assert.equal(sendCount, 16);

  const approvalPrompt = { ...message, id: "approval-prompt", direction: "outbound",
    status: "delivered", generatedBy: "ai_brain", generationMeta: lastSentMeta } as Message;
  const search = resolveHousingConversation([{ ...message, content: miamiShortBuyer } as Message], 0).context!;
  const beforeNames = generations;
  for (const [locale, short, introduction, acknowledgment] of [
    ["en", "David", "My name is David", "Thanks, David."],
    ["es", "David", "Me llamo David.", "Gracias, David."],
    ["he", "דוד", "קוראים לי דוד.", "תודה, דוד."],
  ] as const) {
    for (const answer of [short, introduction]) {
      latestReply = null;
      contact.customerNameMemory = null;
      const continuedSearch = { ...search, locale, criteria: { geography: "Fort Lauderdale", budget: "USD 850,000" } };
      preceding.splice(0, preceding.length, { ...approvalPrompt, content: customerNameQuestions[locale],
        createdAt: new Date(message.createdAt.getTime() - 1000),
        generationMeta: { source: "rge_whatsapp_ai_reply", housingContext: continuedSearch } });
      dependencies.loadRapport = async () => {
        const candidate = extractCustomerName(message.content, true);
        assert.ok(candidate?.nameOnly);
        contact.customerNameMemory = { preferredName: candidate.name, recordedAt: message.createdAt.getTime() };
        return { name: candidate.name, nameOnly: true, recentlyAddressed: false, canAsk: false };
      };
      await attempt(answer, "customer_name_acknowledged");
      assert.ok(lastSentText.startsWith(acknowledgment), lastSentText);
      assert.deepEqual((lastSentMeta as { housingContext?: unknown } | null)?.housingContext,
        { ...continuedSearch, ask: null, scope: "search_summary" });
      await attempt(answer, "already_replied");
    }
  }
  latestReply = null;
  preceding[0] = { ...preceding[0], status: "failed" };
  await attempt("My name is David", "customer_name_captured");
  assert.equal(sendCount, 22, "each verified answer sends once; failed prompts cannot authorize an acknowledgment");
  assert.equal(generations, beforeNames, "identity answers bypass the housing model");
});

test("Fort Lauderdale search supersedes prior buyer criteria without trusting a failed reply", () => {
  const now = Date.now();
  const inbound = (content: string, offset = 0) => ({
    userId: "owner", contactId: "contact", conversationId: "conversation", direction: "inbound",
    contentType: "text", content, createdAt: new Date(now + offset),
  }) as Message;
  const prior = inbound(miamiBuyer, -60_000);
  const failed = {
    ...prior, direction: "outbound", generatedBy: "ai_brain", status: "failed",
    generationMeta: { source: "rge_whatsapp_ai_reply" },
  } as Message;
  assert.equal(contextualHousingEvidence(fortLauderdaleBuyer), true);
  assert.equal(classifyRgeWhatsAppTurn(fortLauderdaleBuyer).kind, "unverified_intent");
  for (const rows of [[inbound(fortLauderdaleBuyer)], [prior, failed, inbound(fortLauderdaleBuyer)]]) {
    const resolved = resolveHousingConversation(rows, 0, "buyer");
    assert.equal(resolved.classification.kind, "buyer");
    assert.deepEqual(resolved.context?.criteria, { geography: "Fort Lauderdale", budget: "850,000", size: "3", pool: "required", propertyType: "house" });
  }
  const acceptedTownhouse = { ...failed, status: "delivered", generationMeta: {
    source: "rge_whatsapp_ai_reply", housingContext: {
      kind: "buyer", epoch: 0, locale: "en", ask: null, criteria: townhouseCriteria,
    },
  } } as Message;
  const switched = resolveHousingConversation([acceptedTownhouse, inbound(revisedFortLauderdaleBuyer)], 0, "buyer");
  assert.equal(switched.context?.criteria.propertyType, "house");
  assert.equal(switched.context?.criteria.geography, "Fort Lauderdale");
  assert.equal(switched.context?.criteria.budget, "$850,000");
  assert.equal(switched.context?.criteria.bathrooms, undefined);
  assert.equal(switched.context?.criteria.squareFeet, undefined);
  const revised = resolveHousingConversation([prior, failed, inbound(revisedFortLauderdaleBuyer)], 0, "buyer");
  assert.deepEqual(revised.context?.criteria, { geography: "Fort Lauderdale", budget: "$850,000", size: "3", pool: "required", propertyType: "house" });
  assert.deepEqual(availableHousingQuestions(revised.context!), ["timing"]);
  assert.equal(resolveHousingConversation([prior, failed, inbound("My budget is around 850,000.")], 0).context?.criteria.budget, "850,000");
  assert.equal(resolveHousingConversation([prior, failed, inbound("Change my location to Fort Lauderdale.")], 0).context?.criteria.geography, "Fort Lauderdale");
  for (const text of ["My budget is around 850,000.", "Change my location to Fort Lauderdale.", "three bedrooms"]) {
    assert.equal(resolveHousingConversation([failed, inbound(text)], 0).classification.kind, "unverified_intent");
  }
  for (const text of ["Let's meet for dinner. My budget is around 850,000.", "I'm looking for a house sitter in Fort Lauderdale."]) {
    assert.equal(resolveHousingConversation([prior, failed, inbound(text)], 0).classification.kind, "unverified_intent");
  }
});

test("the provider fence ignores only the current RGE attempt's own pending row", async (t) => {
  const now = new Date();
  const inbound = {
    id: "inbound", userId: "owner", contactId: "contact", conversationId: "conversation",
    content: townhousePurchase, direction: "inbound", contentType: "text", createdAt: now,
  };
  const contact = { id: "contact", userId: "owner", phone: "+15550000001" };
  const conversation = {
    id: "conversation", userId: "owner", contactId: "contact", channel: "whatsapp", status: "open", windowActive: true,
    windowExpiresAt: new Date(now.getTime() + 24 * 3600_000),
    aiControl: {} as unknown,
  };
  const pending = {
    ...inbound, id: "outbound", direction: "outbound", status: "pending", generatedBy: "ai_brain",
    generationMeta: { source: "rge_whatsapp_ai_reply", inboundMessageId: "inbound" },
  };
  const prior = { ...inbound, id: "prior", content: condoPurchase, createdAt: new Date(now.getTime() - 18_060_000) };
  const failed = { ...pending, id: "failed", status: "failed", createdAt: new Date(now.getTime() - 18_030_000), generationMeta: {
    source: "rge_whatsapp_ai_reply", inboundMessageId: prior.id,
  }};
  const previousContext = resolveHousingConversation([prior as Message], 0).context;
  const delivered = { ...pending, id: "delivered", status: "delivered", createdAt: new Date(now.getTime() - 18_000_000),
    generationMeta: { source: "rge_whatsapp_ai_reply", housingContext: { ...previousContext, ask: "size" } } };
  const history = [prior, failed, delivered, inbound];
  let rows: object[] = [...history];
  let outcome = "";
  let settings = { aiMode: "full_auto", rgeWhatsAppAutoEnabled: true, rgePropertyAutoSend: false };
  const activity: Array<{ eventType: string; conversationId: string; eventData: unknown }> = [];
  let providerCalls = 0;
  let selectReview = true;
  let replaying = false;
  let returningCustomerReplay = false;
  let memoryReplay = false;
  const returningWorkflowTurns = new Set<string>();
  const liveContinuationTurns = new Set<string>();
  const unavailableContinuationTurns = new Set<string>();
  const throttledContinuationTurns = new Set<string>();
  const exhaustedContinuationTurns = new Set<string>();
  let exhaustedCalls = 0;
  const livePropertyTurns = new Set<string>();
  const liveJourneyTurns = new Set<string>();
  const validatedJourneyTurns = new Set<string>();
  let malformedPropertyTurn: string | undefined;
  let malformedPropertyAttempts = 0;
  const forcedContinuations = new Map<string, number>();
  const interpretedLivePropertyTurns = new Set<string>();
  const useMemoryProvider = () => memoryReplay && process.env.RGE_LIVE_MEMORY_REGRESSION === "1";
  const useConfiguredProvider = () => process.env.RGE_LIVE_PROVIDER_REGRESSION === "1" ||
    (returningCustomerReplay && process.env.RGE_LIVE_PROVIDER_REGRESSION === "returning");
  const continuationInputs: Array<{ inquiry: string; deliveredReply: string; unansweredMessageCount: number;
    unansweredCustomerMessages: string[]; verifiedContext: { criteria: Record<string, string> } }> = [];
  let outboundId = pending.id;
  const configuredComplete = aiProvider.complete.bind(aiProvider);
  let beforeDispatch: ((pendingOutboundMessageId?: string) => Promise<void>) | undefined;
  let readProfile = async (): Promise<BuyerPreferenceProfile | null> => null;
  let customerNameMemory: CustomerNameMemory | null = null;
  t.mock.method(storage, "getContact", async () => ({ ...contact, buyerPreferenceProfile: await readProfile(), customerNameMemory }));
  let readControl = async (): Promise<unknown> => conversation.aiControl;
  let readActivity = async () => activity;
  let persistedJourney = false;
  const readPersistedHistory = storage.getMessages.bind(storage);
  const readPersistedMessage = storage.getMessage.bind(storage);
  const writePersistedMessage = storage.createMessage.bind(storage);
  const updatePersistedMessage = storage.updateMessage.bind(storage);
  t.mock.method(storage, "getConversation", async () => ({ ...conversation, aiControl: await readControl() }));
  t.mock.method(storage, "getActivityEvents", async () => readActivity());
  t.mock.method(storage, "getConversationByContactAndChannel", async () => conversation);
  t.mock.method(storage, "getAiSettings", async () => settings);
  t.mock.method(storage, "getTemplateInstall", async () => ({ installStatus: "installed" }));
  t.mock.method(storage, "getUserForSession", async () => ({ whatsappProvider: "meta", metaConnected: true, metaPhoneNumberId: "test-phone-id" }));
  t.mock.method(storage, "getMessages", async (id, limit) => persistedJourney ? readPersistedHistory(id, limit) : rows.slice(-(limit ?? 12)));
  const archivedDelivery = new Map<string, Message>();
  t.mock.method(storage, "getMessage", async (id) => persistedJourney ? readPersistedMessage(id) :
    rows.find(row => (row as Message).id === id) ?? archivedDelivery.get(id));
  t.mock.method(storage, "getCurrentAiUsage", async () => undefined);
  t.mock.method(storage, "getAiBusinessKnowledge", async () => undefined);
  t.mock.method(storage, "incrementAiUsage", async () => undefined);
  const providerJobFailure = storage.markAutomationTimerJobFailed.bind(storage);
  t.mock.method(storage, "markAutomationTimerJobFailed", async (id, reason, options) => {
    outcome = reason;
    await providerJobFailure(id, reason, options);
  });
  const skipPersistedJob = storage.markAutomationTimerJobSkipped.bind(storage);
  const completePersistedJob = storage.markAutomationTimerJobCompleted.bind(storage);
  t.mock.method(storage, "markAutomationTimerJobSkipped", async (id, reason) => {
    outcome = reason;
    if (persistedJourney) await skipPersistedJob(id, reason);
  });
  t.mock.method(storage, "markAutomationTimerJobCompleted", async (id, reason) => {
    outcome = reason ?? "completed";
    if (persistedJourney) await completePersistedJob(id, reason);
  });
  t.mock.method(subscriptionService, "getUserLimits", async () => ({ plan: "pro", workflowsEnabled: true, effectiveHasAIBrain: true }));
  const extractionFixtures = new Map<string, Record<string, unknown>>();
  const modelCapabilities: string[] = [];
  let allowLegacyReentry = false;
  t.mock.method(aiProvider, "complete", async (_capability, messages, options) => {
    modelCapabilities.push(_capability);
    const context = JSON.parse(messages[1].content);
    if (messages[0].content.startsWith("Classify a message from a verified")) {
      assert.deepEqual(Object.keys(context), ["inquiry"], "re-entry classification receives only the incoming message");
      const route = rgeWorkerJourneys.find(route => route.legacyRequest === context.inquiry);
      if (!allowLegacyReentry || !route) return '{"action":{"decision":"hold"}}';
      if (process.env.RGE_QA_CONFIGURED_MODEL === "1") return configuredComplete(_capability, messages, options);
      return JSON.stringify({ action: { decision: "find_matches", request: route.legacyRequest.split(/[.!] /u).at(-1) } });
    }
    if (exhaustedContinuationTurns.has(context.inquiry) && messages[0].content.startsWith("Interpret")) {
      exhaustedCalls++;
      throw Object.assign(new Error("synthetic provider credit exhaustion"), { status: 429, code: "credit_balance_exhausted" });
    }
    if (unavailableContinuationTurns.has(context.inquiry) && messages[0].content.startsWith("Interpret")) {
      throw new Error("synthetic model unavailability");
    }
    if (throttledContinuationTurns.has(context.inquiry) && messages[0].content.startsWith("Interpret")) {
      throw Object.assign(new Error("synthetic provider rate limit"), { status: 429, headers: new Headers({ "Retry-After": "90" }) });
    }
    const scopeReadBack = messages[0].content.startsWith("Scope a read-back");
    if (process.env.RGE_LIVE_CONTINUATION_REGRESSION === "1" && liveContinuationTurns.has(context.inquiry) &&
        (messages[0].content.startsWith("Interpret") || scopeReadBack)) {
      const output = await configuredComplete(_capability, messages, options);
      console.info("RGE model continuation", JSON.stringify({ inquiry: context.inquiry, output }));
      return output;
    }
    if (process.env.RGE_LIVE_RETURNING_WORKFLOW === "1" && returningWorkflowTurns.has(context.inquiry)) {
      const output = await configuredComplete(_capability, messages, options);
      if (messages[0].content.startsWith("Interpret")) console.info("Returning buyer interpretation", JSON.stringify({ inquiry: context.inquiry, output }));
      return output;
    }
    if (scopeReadBack) {
      assert.deepEqual(Object.keys(context), ["inquiry"], "scope verification cannot see prior turns or saved memory");
      return JSON.stringify(continuationFixtures.get(context.inquiry));
    }
    if (returningWorkflowTurns.has(context.inquiry)) {
      if (_capability === "extraction") return "{}";
      if (messages[0].content.startsWith("Classify")) return '{"intent":"housing_search","confidence":0.98}';
      if (messages[0].content.startsWith("Interpret")) {
        return JSON.stringify({ decision: "continue", availabilityRequest: true,
          updates: { transaction: context.inquiry.split("? ").at(-1) } });
      }
      if (messages[0].content.startsWith("Review")) return groundedReview;
      return modelDraft("I can help narrow down your search in {{geography}}.");
    }
    if (forcedContinuations.has(context.inquiry) && messages[0].content.startsWith("Interpret")) {
      forcedContinuations.set(context.inquiry, forcedContinuations.get(context.inquiry)! + 1);
      return '{"decision":"continue"}'; // Valid JSON with no required property intent.
    }
    const configuredJourney = process.env.RGE_LIVE_QA_JOURNEY;
    if (liveJourneyTurns.has(context.inquiry) &&
        ((persistedJourney && process.env.RGE_QA_CONFIGURED_MODEL === "1") ||
          configuredJourney === "1" || (configuredJourney === "repeated" && context.unansweredMessageCount > 0))) {
      const output = await configuredComplete(_capability, messages, options);
      validatedJourneyTurns.add(context.inquiry);
      if (context.unansweredMessageCount > 0) {
        console.info("Configured continuation with unanswered history", JSON.stringify({ context, output, structured: !!options?.responseFormat }));
      }
      return output;
    }
    if (malformedPropertyTurn === context.inquiry && messages[0].content.startsWith("Interpret")) {
      malformedPropertyAttempts++;
      return "{";
    }
    if (process.env.RGE_LIVE_PROPERTY_REGRESSION === "1" && livePropertyTurns.has(context.inquiry) &&
        (_capability === "extraction" || messages[0].content.startsWith("Interpret"))) {
      const output = await configuredComplete(_capability, messages, options);
      interpretedLivePropertyTurns.add(context.inquiry);
      console.info("Configured provider processed a synthetic availability request");
      return output;
    }
    if (_capability === "extraction") {
      if (useMemoryProvider()) {
        try {
          return await configuredComplete(_capability, messages, options);
        } catch (error) {
          console.info("Memory provider error", (error as { status?: number; code?: string }).status, (error as { code?: string }).code);
          throw error;
        }
      }
      return JSON.stringify(extractionFixtures.get(context.inquiry) ?? {});
    }
    if (replaying) {
      if (messages[0].content.startsWith("Interpret")) continuationInputs.push(context);
      if (useConfiguredProvider()) {
        try {
          const output = await configuredComplete(_capability, messages, options);
          if (messages[0].content.startsWith("Interpret")) console.info("Synthetic interpretation", context.inquiry, output);
          return output;
        } catch (error) {
          console.info("Synthetic provider error", (error as { status?: number; code?: string }).status, (error as { code?: string }).code);
          throw error;
        }
      }
      if (messages[0].content.startsWith("Review")) return groundedReview;
      if (!messages[0].content.startsWith("Interpret")) return '{"decision":"acknowledge"}';
      const interpretation = continuationFixtures.get(context.inquiry);
      assert.ok(interpretation, context.inquiry);
      return JSON.stringify(interpretation);
    }
    assert.equal(context.inquiry, townhousePurchase);
    assert.equal(context.verifiedCriteria.transaction, "buyer");
    assert.equal(context.verifiedCriteria.area, "at least 2,000 sq ft");
    assert.equal(context.verifiedCriteria.propertyType, "townhouse");
    assert.equal(context.verifiedCriteria.budget, townhouseCriteria.budget);
    if (messages[0].content.startsWith("Review")) {
      assert.equal(context.draft, townhouseReply);
      return groundedReview;
    }
    assert.match(messages[0].content, /Help narrow the property search/);
    return selectReview
      ? '{"decision":"hold"}'
      : { content: modelDraft(townhouseDraft) };
  });
  const job = {
    id: "job", userId: "owner", kind: "rge_whatsapp_ai_reply",
    payload: { contactId: contact.id, conversationId: conversation.id, messageId: inbound.id,
      provider: "meta", sender: "15550000001", destination: "test-phone-id", receivedAtMs: now.getTime(), owner: null },
  } as AutomationTimerJob;
  let variant: "legacy" | "newer_inbound" | "other_outbound" = "legacy";
  const dependencies = {
    readReplyState: async () => ({ revision: "0/-", uncertain: false, latestReply: null }),
    rateLimit: async () => ({ allowed: true, count: 1 }),
    humanTyping: async () => false,
    coordinate: async (params, work) => { beforeDispatch = params.beforeDispatch; return work(); },
    guardSend: async (_params, work) => ({ ok: true, result: await work({ ok: true }) }),
    send: async (params) => {
      assert.equal(params.content, townhouseReply);
      rows = [...history, pending];
      if (variant === "newer_inbound") rows.push({ ...inbound, id: "newer" });
      if (variant === "other_outbound") rows.push({ ...pending, id: "another-attempt" });
      await beforeDispatch?.(variant === "legacy" ? undefined : pending.id);
      providerCalls++;
      rows = [...history, { ...pending, status: "sent" }];
      return { success: true, conversationId: conversation.id, messageId: pending.id };
    },
  } as NonNullable<Parameters<typeof processRgeWhatsAppReply>[1]>;
  await processRgeWhatsAppReply(job, dependencies);
  assert.equal(outcome, "action_review_requested");
  assert.equal(providerCalls, 0);
  selectReview = false;
  for (const blocked of ["legacy", "newer_inbound", "other_outbound"] as const) {
    variant = blocked;
    rows = [...history];
    await processRgeWhatsAppReply(job, dependencies);
    assert.equal(outcome, "turn_superseded", blocked);
    assert.equal(providerCalls, 0);
  }
  const fixtureDir = await mkdtemp(join(tmpdir(), "rge-worker-"));
  let pg = new PGlite(fixtureDir);
  t.after(async () => {
    await pg.close();
    await rm(fixtureDir, { recursive: true, force: true });
  });
  let fixtureDb = drizzle(pg);
  await pg.exec(`
    SET TIME ZONE 'UTC';
    CREATE TABLE users (id text primary key, deletion_requested_at timestamp);
    INSERT INTO users VALUES ('owner', NULL);
    CREATE TABLE ai_settings (user_id text, ai_mode text, rge_whatsapp_auto_enabled boolean);
    INSERT INTO ai_settings VALUES ('owner', 'full_auto', true);
    CREATE TABLE messages (id text PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamp DEFAULT now(), generated_by text, user_id text,
      contact_id text, direction text, status text, conversation_id text, content text, generation_meta jsonb, delivered_at timestamp,
      read_at timestamp, sent_at timestamp, content_type text DEFAULT 'text', media_url text, media_type text, media_thumbnail text,
      media_filename text, platform_media_id text, provider_media_url text, provider_media_id text, media_mime_type text, media_size integer,
      media_storage_key text, media_stored_at timestamp, template_id text, template_variables jsonb, external_message_id text, error_code text,
      error_message text, sent_by_user_id text, sent_via_fallback boolean DEFAULT false, fallback_channel text);
    CREATE TABLE inbound_message_receipts (user_id text, channel text, external_message_id text, claim_token uuid,
      lease_until timestamptz, message_id text, PRIMARY KEY (user_id, channel, external_message_id));
    CREATE TABLE contacts (id text PRIMARY KEY, user_id text, automations_paused boolean, buyer_preference_profile jsonb,
      lead_score integer, tag text NOT NULL DEFAULT 'New', pipeline_stage text NOT NULL DEFAULT 'Lead',
      pipeline_custom_stage_id text, source_details jsonb, updated_at timestamp);
    INSERT INTO contacts (id, user_id, automations_paused) VALUES ('contact', 'owner', false);
    CREATE TABLE conversations (id text PRIMARY KEY, user_id text, contact_id text, channel text,
      channel_account_id text, external_thread_id text, status text, unread_count int, window_active boolean,
      window_expires_at timestamp, last_message_at timestamp, last_message_preview text, last_message_direction text,
      dismissed_reply_message_at timestamp, subject text, re_engagement jsonb, ai_control jsonb, shopping_state jsonb,
      created_at timestamp, updated_at timestamp);
    INSERT INTO conversations(id, user_id, contact_id, channel) VALUES ('conversation','owner','contact','whatsapp');
    CREATE TABLE activity_events (
      id text PRIMARY KEY DEFAULT gen_random_uuid(), user_id text, contact_id text,
      conversation_id text, event_type text, event_data jsonb,
      actor_type text, actor_id text, created_at timestamp DEFAULT now()
    );
    CREATE TABLE injected_handoff_failure (operation text PRIMARY KEY);
    CREATE FUNCTION fail_handoff_operation() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM injected_handoff_failure WHERE operation = TG_ARGV[0]) THEN
        RAISE EXCEPTION 'synthetic handoff write failure';
      END IF;
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER fail_handoff_activity BEFORE INSERT ON activity_events
      FOR EACH ROW EXECUTE FUNCTION fail_handoff_operation('activity');
    CREATE TRIGGER fail_handoff_pause BEFORE UPDATE OF ai_control ON conversations
      FOR EACH ROW EXECUTE FUNCTION fail_handoff_operation('pause');
    CREATE TABLE marketing_suppressions (workspace_user_id text, email_normalized text, scope text, reason text);
    CREATE TABLE inbox_presence_sessions (workspace_id text, room_id text, expires_at timestamp, typing_until timestamp);
    CREATE TABLE inbox_send_attempts (id text PRIMARY KEY, sequence bigserial, workspace_id text, contact_id text,
      conversation_id text, actor_id text, scope text, fingerprint text, state text DEFAULT 'reserved',
      result jsonb, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
    CREATE TABLE automation_timer_jobs (
      id text PRIMARY KEY DEFAULT gen_random_uuid(), user_id text, kind text, run_at timestamp,
      status text DEFAULT 'pending', dedup_key text UNIQUE, payload jsonb, max_fail_retries int,
      snapshot_last_inbound_at timestamp, stuck_recoveries int, fail_count int,
      locked_at timestamp, last_error text, created_at timestamp DEFAULT now()
    );
  `);
  const bindFixtureConnection = () => {
    for (const method of ["select", "update", "insert", "execute", "transaction"] as const) {
      t.mock.method(db, method, fixtureDb[method].bind(fixtureDb));
    }
  };
  bindFixtureConnection();
  readProfile = async () => (await pg.query<{ buyer_preference_profile: BuyerPreferenceProfile | null }>(
    "SELECT buyer_preference_profile FROM contacts WHERE id = 'contact'",
  )).rows[0].buyer_preference_profile;
  t.mock.method(storage, "updateContactBuyerPreferenceProfile", async (id, profile, options) => {
    const { rows: updated } = await pg.query(
      "UPDATE contacts SET buyer_preference_profile = $1::jsonb WHERE id = $2 AND user_id = $3 AND buyer_preference_profile IS NOT DISTINCT FROM $4::jsonb RETURNING id",
      [JSON.stringify(profile), id, options?.expectedWorkspaceUserId,
        options?.expectedBuyerPreferenceProfile?.value == null ? null : JSON.stringify(options.expectedBuyerPreferenceProfile.value)],
    );
    if (updated.length) return { ...contact, buyerPreferenceProfile: await readProfile() } as Contact;
  });
  const handoffEvents = async () => (await pg.query<{
    id: string; eventType: string; conversationId: string; eventData: Record<string, unknown>;
  }>(`SELECT id, event_type AS "eventType", conversation_id AS "conversationId", event_data AS "eventData"
     FROM activity_events ORDER BY created_at DESC`)).rows;
  const aiControl = async () => (await pg.query<{ ai_control: { paused?: boolean; generationEpoch?: number } | null }>(
    "SELECT ai_control FROM conversations WHERE id = 'conversation'",
  )).rows[0].ai_control || {};
  readActivity = async () => [...await handoffEvents(), ...activity];
  readControl = aiControl;
  t.mock.method(inboxSendRuntime, "withFence", async (_key, work) => work());
  t.mock.method(storage, "getActiveWorkflowsByTrigger", async () => []);
  t.mock.method(storage, "createActivityEvent", async (event) => { activity.unshift(event); });
  t.mock.method(storage, "createMessage", async (message, whatsapp) => {
    if (persistedJourney) return writePersistedMessage(message, whatsapp);
    const record = { ...message, id: outboundId, createdAt: new Date() };
    rows.push(record);
    return record;
  });
  t.mock.method(storage, "updateMessage", async (id, patch) => {
    if (persistedJourney) return updatePersistedMessage(id, patch);
    rows = rows.map(row => (row as Message).id === id ? { ...row, ...patch } : row);
  });
  t.mock.method(storage, "updateConversation", async (id, patch) => {
    if ("aiControl" in patch) {
      await pg.query("UPDATE conversations SET ai_control = $1::jsonb WHERE id = $2", [JSON.stringify(patch.aiControl), id]);
    }
    Object.assign(conversation, patch);
    return conversation;
  });
  Object.assign(contact, { whatsappId: "15550000001" });
  const service = new (channelService.constructor as new () => typeof channelService)();
  t.mock.method(service, "getEnabledChannels", async () => ["whatsapp"]);
  service.registerAdapter("whatsapp", {
    isAvailable: async () => true,
    send: async (params) => {
      if (!replaying) assert.equal(params.content, townhouseReply);
      providerCalls++;
      return { success: true, externalMessageId: "synthetic-meta-delivery-" + outboundId };
    },
  });
  const receipt = { provider: "meta", sender: "15550000001", destination: "test-phone-id", receivedAtMs: now.getTime() } as const;
  rows = [...history];
  await fixtureDb.transaction(async (tx) => {
    await tx.execute(sql`INSERT INTO messages (id,created_at,generated_by,user_id,contact_id,direction,status,conversation_id) VALUES ('inbound', ${now.toISOString()}::timestamp, NULL,
      'owner', 'contact', 'inbound', 'received', 'conversation')`);
    await stageWhatsAppReply(tx, inbound as Message, receipt, false);
  });
  const turn = job.payload as Parameters<typeof enqueueRgeWhatsAppReply>[1];
  await enqueueRgeWhatsAppReply("owner", turn, false, inbound.content);
  const queued = (await pg.query<AutomationTimerJob>("SELECT * FROM automation_timer_jobs")).rows[0];
  assert.equal(queued.status, "pending");
  t.mock.method(storage, "tryAcquireAutomationSendDedup", async () => true);
  t.mock.method(storage, "completeAutomationSendDedup", async () => undefined);
  const events: unknown[] = [];
  const unsubscribe = onInboxEvent((workspace, event) => {
    if (workspace === "owner" && event.type === "reply_state_changed") events.push(event);
  });
  t.after(unsubscribe);
  const integrated: typeof dependencies = { ...dependencies, coordinate: coordinatedSend, readReplyState: replyState,
    guardSend: withAutomationSendGuard, send: service.sendMessage.bind(service) };
  await processRgeWhatsAppReply({ ...job, id: queued.id, payload: queued.payload }, integrated);
  assert.equal(outcome, "completed");
  assert.deepEqual(events, [{ type: "reply_state_changed", conversationId: "conversation", contactId: "contact" }]);
  await processRgeWhatsAppReply({ ...job, id: queued.id, payload: queued.payload }, integrated);
  assert.equal(providerCalls, 1);
  assert.equal(rows.filter(row => (row as Message).id === pending.id).length, 1);
  assert.equal((rows.at(-1) as Message).status, "sent");
  const rejected = await coordinatedSend({
    ...{ workspaceId: "owner", contactId: "contact", conversationId: "conversation", channel: "whatsapp" },
    attemptId: "definite-auth-rejection", payload: { content: "Synthetic authentication failure" },
  }, async () => {
    await beforeInboxProviderDispatch();
    return { success: false, providerRejected: true, errorCode: "190:463" };
  });
  assert.equal(rejected.errorCode, "190:463");
  const state = (await pg.query<{ state: string }>("SELECT state FROM inbox_send_attempts WHERE id = 'definite-auth-rejection'")).rows[0];
  assert.equal(state.state, "failed");
  assert.equal(events.length, 2, "both successful and rejected WhatsApp attempts notify the Inbox");
  replaying = true;
  const exactFollowUp = "Within the next three months. Actually, I can increase my budget to $900,000 if the house has a pool.";
  const continued = (updates: object = {}, answersQuestion = false, availabilityRequest = false) =>
    ({ decision: "continue", updates, answersQuestion, availabilityRequest });
  const continuationFixtures = new Map<string, object>([
    [exactFollowUp, continued({ timing: "Within the next three months", budget: "$900,000", budgetCondition: "if the house has a pool" }, true)],
    ["What about Boca Raton?", continued({ geography: "Boca Raton" })],
    ["Actually, I prefer a townhouse.", continued({ propertyType: "townhouse" })],
    ["Do you have anything available?", continued({}, false, true)],
    ["De hecho, puedo pagar hasta €1900 y necesito mudarme dentro de tres meses.", continued({ budget: "€1900", timing: "dentro de tres meses" }, true)],
    ["In about three months would work for the sale.", continued({ timing: "In about three months" }, true)],
    ["Yes.", continued({}, true)],
    ["Only with a pool.", continued({ pool: { evidence: "Only with a pool", preference: "required" } })],
    ["Please call me about dinner reservations tonight.", { decision: "hold" }],
  ]);
  const handoff = (handoffEvidence: string, preferredContactTime: string | null = null) => ({ ...continued(), handoffEvidence, preferredContactTime });
  const journey = (journey: string) => ({ ...continued(), journey });
  const buyerCallback = "Wonderful. How soon can the Realtor reach out to me?";
  const renterCallback = "¿Podría alguien del equipo inmobiliario ponerse en contacto conmigo para hablar del alquiler?";
  const sellerCallback = "מתי המתווך יוכל לדבר איתי על המכירה?";
  continuationFixtures.set(buyerCallback, handoff("How soon can the Realtor reach out to me?", ""));
  continuationFixtures.set(renterCallback, handoff(renterCallback));
  continuationFixtures.set(sellerCallback, handoff(sellerCallback));
  for (const [reply, time] of [
    ["Weekdays after 4 work best.", "Weekdays after 4"],
    ["Los jueves por la tarde me vienen bien.", "Los jueves por la tarde"],
    ["יום ראשון בבוקר נוח לי.", "יום ראשון בבוקר"],
  ]) continuationFixtures.set(reply, { ...continued(), preferredContactTime: time,
    ...(reply.startsWith("Weekdays") ? { handoffEvidence: "How soon can the Realtor reach out to me?" } : {}) });
  continuationFixtures.set("What usually happens after I decide to make an offer?", journey("process"));
  continuationFixtures.set("¿Qué documentos se suelen presentar para alquilar?", journey("documents"));
  continuationFixtures.set("¿Cómo funciona una visita normalmente?", journey("showing"));
  continuationFixtures.set("Me preocupa entregar mis datos tan pronto. ¿Me puedes aclarar el siguiente paso?", journey("concern"));
  continuationFixtures.set("אני מקווה למכור בעוד שלושה חודשים בערך.", continued({ timing: "בעוד שלושה חודשים בערך" }, true));
  continuationFixtures.set("איך בדרך כלל בודקים מה קורה בשוק באזור שלי?", journey("market"));
  continuationFixtures.set("אילו מסמכים כדאי להכין לשיחה הראשונה?", journey("documents"));
  continuationFixtures.set("איך מימון של הקונה משפיע בדרך כלל על תהליך המכירה?", journey("financing"));
  continuationFixtures.set("אפשר להסביר מה קורה אחרי שמקבלים הצעה?", journey("process"));
  continuationFixtures.set("תודה, זה עוזר. זה מספיק לי כרגע.", journey("closing"));
  let sequence = 0;
  async function ingest(text: string, expected: "send" | "skip" | "redirect" | "request" | "handoff" = "send",
    failOperation?: "activity" | "pause", createdAt = new Date(Date.now() + sequence * 10)) {
    const message = { ...inbound, id: "replay-in-" + ++sequence, content: text, createdAt } as Message;
    outboundId = "replay-out-" + sequence;
    await fixtureDb.transaction(async (tx) => {
      await tx.execute(sql`INSERT INTO messages (id,created_at,generated_by,user_id,contact_id,direction,status,conversation_id) VALUES (${message.id}, ${createdAt.toISOString()}::timestamp, NULL,
        'owner', 'contact', 'inbound', 'received', 'conversation')`);
      await stageWhatsAppReply(tx, message, { ...receipt, receivedAtMs: createdAt.getTime() }, false);
    });
    rows.push(message);
    await enqueueRgeWhatsAppReply("owner", { ...turn, messageId: message.id, receivedAtMs: createdAt.getTime() }, false, text);
    const [item] = (await pg.query<AutomationTimerJob>(
      "SELECT * FROM automation_timer_jobs WHERE dedup_key = $1", ["rge_whatsapp_ai_reply:owner:" + message.id],
    )).rows;
    assert.equal(item.status, "pending");
    const calls = providerCalls;
    const stagedJob = { ...job, id: item.id, payload: item.payload };
    if (failOperation) {
      await pg.query("INSERT INTO injected_handoff_failure VALUES ($1)", [failOperation]);
      await assert.rejects(processRgeWhatsAppReply(stagedJob, integrated), /rge_handoff_record_retry/);
      assert.equal(providerCalls, calls + 1, "provider accepted the reply before the local write failure");
      assert.equal(Boolean((await aiControl()).paused), false, "pause rolled back");
      const afterFailure = await handoffEvents();
      assert.equal(afterFailure.length, failOperation === "activity" ? 0 : 1);
      if (failOperation === "pause") assert.equal(afterFailure[0].eventData.awaitingPreferredTime, true, "Inbox event rolled back");
      await pg.exec("DELETE FROM injected_handoff_failure;");
      settings = { ...settings, rgeWhatsAppAutoEnabled: false };
      const originalRows = rows;
      if (failOperation === "pause") {
        rows = [...rows, ...Array.from({ length: 12 }, (_, index) => ({ ...message, id: "during-retry-" + index }))];
      }
      await processRgeWhatsAppReply({ ...stagedJob, failCount: 1 }, integrated);
      rows = originalRows;
      settings = { ...settings, rgeWhatsAppAutoEnabled: true };
    } else {
      await processRgeWhatsAppReply(stagedJob, integrated);
    }
    assert.equal(providerCalls, calls + (expected === "skip" ? 0 : 1), [text, outcome].join(" | "));
    if (expected === "skip") {
      if (useConfiguredProvider()) console.info("RGE turn", JSON.stringify({ text, outcome: "held", reason: outcome }));
      return;
    }
    const reply = rows.at(-1) as Message;
    assert.equal(reply.status, "sent", text);
    const firstOutcome = outcome;
    await processRgeWhatsAppReply(stagedJob, integrated);
    assert.equal(providerCalls, calls + 1, "retry did not dispatch again");
    const meta = reply.generationMeta as { housingContext?: { criteria: Record<string, unknown> }; policy: string; recovery?: string;
      realtorHandoff?: { requestId: string; preferredContactTime?: string } };
    if (expected === "request" || expected === "handoff") {
      const awaitingTime = expected === "request";
      assert.equal(firstOutcome, awaitingTime ? "realtor_handoff_awaiting_time" : "realtor_handoff_sent");
      assert.ok(meta.realtorHandoff);
      const records = await handoffEvents();
      assert.equal(records.length, 1, "the same Inbox record is reused");
      assert.equal(records[0].eventType, awaitingTime ? "note" : "ai_handoff");
      assert.equal(records[0].eventData.awaitingPreferredTime, awaitingTime);
      assert.equal(records[0].eventData.inboundMessageId, meta.realtorHandoff.requestId);
      assert.equal(Boolean((await aiControl()).paused), !awaitingTime);
      if (awaitingTime) {
        assert.equal(records[0].eventData.message, text);
        assert.equal(meta.realtorHandoff.requestId, message.id);
      } else {
        const time = meta.realtorHandoff.preferredContactTime;
        assert.ok(time && text.includes(time));
        assert.equal(records[0].eventData.preferredContactTime, time);
        assert.equal(records[0].eventData.preferenceMessageId, message.id);
        await channelService.resolveHandoffIfActive("owner", "contact", "conversation", "customer_normal_message");
        assert.equal((await handoffEvents())[0].eventType, "ai_handoff");
      }
      assert.doesNotMatch(reply.content ?? "", /will call|within an hour|within a day/i);
    }
    if (expected === "redirect") assert.equal(meta.policy, "fair_housing");
    if (useConfiguredProvider()) console.info("RGE turn", JSON.stringify({ text, reply: reply.content,
      outcome: meta.realtorHandoff ? expected : expected === "redirect" ? "redirect" : meta.recovery ? "fallback" : "generated",
      reason: meta.recovery ?? firstOutcome, criteria: meta.housingContext?.criteria }));
    return meta.housingContext?.criteria;
  }

  async function resetJourney() {
    await pg.exec("DELETE FROM messages; DELETE FROM inbox_send_attempts; DELETE FROM activity_events; UPDATE conversations SET ai_control = NULL;");
    await pg.exec("UPDATE contacts SET buyer_preference_profile = NULL, lead_score = NULL, tag = 'New', pipeline_stage = 'Lead', pipeline_custom_stage_id = NULL, source_details = NULL;");

    rows = [];
    activity.length = 0;
    conversation.aiControl = {};
  }

  async function runPersistedJourneys(listingId: string) {
    const useModel = process.env.RGE_QA_CONFIGURED_MODEL === "1";
    if (useModel) assert.ok(process.env.OPENAI_API_KEY || process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
      "the configured-model lane requires an OpenAI credential in the test runtime");
    persistedJourney = true;
    integrated.loadRapport = loadCustomerRapport;
    const settingsBefore = settings;
    const timedHistory = () => readPersistedHistory(conversation.id, 40);
    const processDue = async () => {
      let jobs = await storage.claimPendingAutomationTimerJobs();
      for (let waiting = 0; !jobs.length && waiting < 10; waiting++) {
        await wait(10);
        jobs = await storage.claimPendingAutomationTimerJobs();
      }
      const pending = jobs.length ? [] : (await pg.query("SELECT status, run_at, now() AS clock, payload->>'awaitingArbitration' AS awaiting FROM automation_timer_jobs ORDER BY run_at DESC LIMIT 1")).rows;
      assert.equal(jobs.length, 1, `exactly one due job is claimed ${JSON.stringify(pending)}`);
      await replayWithoutProviderAlerts(() => processAutomationTimerJob(jobs[0]));
      const [record] = (await pg.query<{ status: string; last_error: string | null }>(
        "SELECT status, last_error FROM automation_timer_jobs WHERE id = $1", [jobs[0].id],
      )).rows;
      return { job: jobs[0], ...record };
    };
    try {
      for (const route of rgeWorkerJourneys) {
        for (const auto of [false, true]) {
          await resetJourney();
          await pg.exec("DELETE FROM automation_timer_jobs; DELETE FROM inbound_message_receipts");
          await resetRateLimitKey("rge-wa-ai:owner");
          settings = { ...settingsBefore, rgePropertyAutoSend: auto };
          conversation.windowExpiresAt = new Date(Date.now() + 86_400_000);
          const original = new Date(Date.now() - 30 * 86_400_000);
          const saved = (value: unknown, evidence: string) => ({
            ...field(value, evidence), updatedAt: original.toISOString(), conversationId: conversation.id, messageId: "archived-0",
          });
          customerNameMemory = { preferredName: route.name, recordedAt: original.getTime(), channel: "whatsapp" };
          await pg.query("UPDATE contacts SET buyer_preference_profile = $1::jsonb", [JSON.stringify({
            schemaVersion: 1, transactionIntent: saved("buy", "buy a house"), targetAreas: saved(["Fort Lauderdale"], "Fort Lauderdale"),
            country: saved("United States", "United States"), priceMax: saved(850_000, "USD 850,000"),
            budgetCurrency: saved("USD", "USD 850,000"), bedsMin: saved(3, "3 bedrooms"),
            propertyTypes: saved(["house"], "house"), preferredAmenities: saved(["pool"], "preferably with a pool"),
            conditionalBudgets: saved([{ maximum: 900_000, currency: "USD", period: null, condition: "if it has a pool" }], "if it has a pool"),
          })]);
          for (let index = 0; index < 40; index++) {
            await writePersistedMessage({ ...inbound, id: `archived-${index}`, content: index === 0 ? route.originalSearch : route.recall,
              status: "received", createdAt: new Date(original.getTime() + index) });
          }
          const tagless = await writePersistedMessage({ ...inbound, id: "legacy-recap", direction: "outbound",
            status: "delivered", generatedBy: "ai_brain", content: route.legacyReply,
            createdAt: new Date(Date.now() - 70 * 60_000),
            generationMeta: { source: "rge_whatsapp_ai_reply", inboundMessageId: "archived-39" } });
          const checks: Array<{ step: string; status: string; reason: string | null; reply?: string }> = [];
          let lastJob: AutomationTimerJob | undefined;
          const message = async (step: string, content: string, expected: "send" | "hold") => {
            const syntheticId = `persisted-in-${++sequence}`;
            const receivedAt = new Date();
            const receive = () => withInboundEvent("owner", "whatsapp", syntheticId, () => storage.createMessage({
              ...inbound, id: syntheticId, externalMessageId: syntheticId, createdAt: receivedAt, status: "received", content,
            }, { ...receipt, receivedAtMs: receivedAt.getTime(), first: false }));
            const { id, createdAt } = await receive();
            const calls = providerCalls;
            outboundId = `transport-${sequence}`;
            await enqueueRgeWhatsAppReply("owner", { ...turn, messageId: id, receivedAtMs: createdAt!.getTime() }, false, content);
            if (step === "legacy-repeat-after-restart") {
              const restartRows = await timedHistory();
              await pg.close();
              pg = new PGlite(fixtureDir);
              fixtureDb = drizzle(pg);
              bindFixtureConnection();
              await pg.exec("SET TIME ZONE 'UTC'");
              assert.deepEqual(await timedHistory(), restartRows, "the queued job will read the original history after reconnect");
              await assert.rejects(receive, InboundDuplicateError);
            }
            await wait(3);
            const result = await processDue();
            lastJob = result.job;
            assert.equal(result.status, expected === "send" ? "completed" : "skipped", `${route.locale} ${step} ${result.last_error}`);
            assert.equal(providerCalls, calls + (expected === "send" ? 1 : 0), `${route.locale} ${step} ${result.last_error}`);
            const reply = (await timedHistory()).at(-1)!;
            if (expected === "send") {
              assert.equal(reply.direction, "outbound", step);
              assert.equal(reply.status, "sent", step);
              await replayWithoutProviderAlerts(() => processAutomationTimerJob(result.job));
              assert.equal(providerCalls, calls + 1, "replaying the claimed job never dispatches twice");
            } else {
              assert.equal(reply.id, id);
            }
            checks.push({ step, status: result.status, reason: result.last_error, reply: expected === "send" ? reply.content ?? undefined : undefined });
            return reply;
          };
          for (const request of route.inquiries) continuationFixtures.set(request, { action: { decision: "find_matches" } });
          for (const ambiguous of [...route.ambiguous, route.personal, route.thirdParty, route.mixed]) {
            continuationFixtures.set(ambiguous, { action: { decision: "hold" } });
          }
          continuationFixtures.set(route.showing, { ...continued(), propertyIntent: "showing" });
          continuationFixtures.set(route.correction, continued({ budget: "USD 810,000" }));
          extractionFixtures.set(route.correction, { priceMax: field(810_000, "USD 810,000") });
          await message("legacy-inquiry", route.inquiries[0], "hold");
          await message("legacy-repeat-before-restart", route.legacyRequest, "hold");
          await message("legacy-repeat-after-restart", route.legacyRequest, "hold");
          const historyBeforeRecall = await timedHistory();
          let rejection = "";
          assert.equal(housingContinuationAnchor(historyBeforeRecall, 0, (reason, row) => {
            rejection = reason;
            assert.equal(row?.id, tagless.id);
          }), undefined);
          assert.equal(rejection, "missing_housing_context");
          assert.ok(lastJob);
          type ReentryPreview = Parameters<Parameters<typeof previewRgeWhatsAppReentry>[1]>[0];
          type ReentryTrace = Parameters<NonNullable<NonNullable<Parameters<typeof previewRgeWhatsAppReentry>[2]>["trace"]>>[0];
          const previewResults: ReentryPreview[] = [];
          const trace: ReentryTrace[] = [];
          const profileBeforePreview = await readProfile();
          const beforePreview = providerCalls;
          const runPreview = async (historicalRows?: Message[]) => {
            trace.length = 0;
            previewResults.length = 0;
            await previewRgeWhatsAppReentry(lastJob!, result => previewResults.push(result),
              { historicalRows, trace: event => trace.push(event) });
          };
          if (route.locale === "en" && !auto) {
            await runPreview();
            assert.deepEqual(previewResults[0], { outcome: "held", reason: "unverified_intent" });
            assert.ok(trace.some(event => event.stage === "reentry_intent" && event.outcome === "declined"));
            assert.ok(!trace.some(event => event.stage === "matching"));

            const conflicting = { ...profileBeforePreview, mustHaves: { ...saved(["garage"], "garage required"),
              conversationId: "other-search" } };
            await pg.query("UPDATE contacts SET buyer_preference_profile = $1::jsonb", [JSON.stringify(conflicting)]);
            allowLegacyReentry = true;
            await runPreview();
            assert.equal(previewResults[0]?.outcome, "ready");
            assert.ok(trace.some(event => event.stage === "proposed_response" && event.outcome === "clarification"));
            assert.ok(!trace.some(event => event.stage === "matching"));
          }
          // These values affect the ordinary matcher. Legacy re-entry must search without them.
          const partialProfile = { ...profileBeforePreview,
            propertyTypes: { ...saved(["land"], ""), source: "inferred" },
            financingStatus: { ...saved("cash", ""), source: "inferred" },
            parking: { ...saved(true, ""), source: "inferred" } };
          await pg.query("UPDATE contacts SET buyer_preference_profile = $1::jsonb", [JSON.stringify(partialProfile)]);
          const savedPartial = await readProfile();
          const ordinary = await findMatchingListingsForContact("contact", "owner", {
            includeSheets: true, requireCurrentInventory: true, requireShareLinks: auto, limit: 3,
          });
          assert.equal(ordinary.matches.length, 0, "the control search is narrowed by the inferred land filter");
          allowLegacyReentry = true;
          await runPreview();
          allowLegacyReentry = false;
          const [preview] = previewResults;
          assert.equal(preview?.outcome, "ready", `legacy_reentry_reaches_delivery_fence:${route.locale}:${auto}:${preview?.outcome === "held" ? preview.reason : "unknown"}`);
          if (preview.outcome !== "ready") throw new Error("legacy_reentry_preview_missing");
          assert.deepEqual(preview.propertyReview, { status: auto ? "automatic_dispatch" : "pending_approval", listingCount: 1 }, "legacy_reentry_review_mode");
          assert.equal(/https?:\/\//u.test(preview.draft), auto, "legacy_reentry_listing_disclosure");
          if (!auto) assert.match(preview.draft, route.review, "legacy_reentry_truthful_pending_review");
          assert.ok(trace.some(event => event.stage === "reentry_intent" && event.outcome === "accepted"));
          assert.ok(trace.some(event => event.stage === "matching" && event.recommendationCount === 1));
          assert.deepEqual(trace.find(event => event.stage === "listing_suitability"), {
            stage: "listing_suitability", poolPreference: "preferred", poolConditionalBudgetAppliedToSearch: true,
            listings: [{ position: 1, propertyType: "house", verifiedPool: false, budget: "standard_budget",
              passesVerifiedSearchGates: true, verifiedDeliveryFacts: true, deliveryFactBlocker: null }],
          });
          const check = trace.find(event => event.stage === "saved_search");
          assert.equal(check?.outcome, "eligible");
          assert.deepEqual(check?.excludedFields.map(field => [field.field, field.reason]).sort(),
            [["financingStatus", "inferred"], ["parking", "inferred"], ["propertyTypes", "inferred"]]);
          assert.ok(check?.differingMatchFields.includes("propertyTypes") && check.differingMatchFields.includes("financingStatus"));
          const proposed = trace.find(event => event.stage === "proposed_response");
          assert.equal(proposed?.safeCopy, auto ? undefined : preview.draft, "only the unpersonalized approval copy can leave the runner");
          assert.ok(trace.some(event => event.stage === "send_fence" && event.outcome === "passed"));
          if (route.locale === "en" && !auto) {
            const originalWindow = conversation.windowExpiresAt;
            conversation.windowExpiresAt = new Date(Date.now() - 60_000);
            await runPreview();
            assert.deepEqual(previewResults[0], { outcome: "held", reason: "whatsapp_window_closed" });
            allowLegacyReentry = true;
            await runPreview(historyBeforeRecall);
            allowLegacyReentry = false;
            assert.equal(previewResults[0]?.outcome, "historical_plan");
            assert.ok(trace.some(event => event.stage === "send_fence" && event.outcome === "historical_only"));
            assert.ok(!trace.some(event => event.stage === "send_fence" && event.outcome === "passed"));
            conversation.windowExpiresAt = originalWindow;
          }
          assert.deepEqual(await timedHistory(), historyBeforeRecall, "legacy_reentry_keeps_persisted_history");
          assert.deepEqual(await readProfile(), savedPartial, "legacy_reentry_keeps_saved_preferences");
          await pg.query("UPDATE contacts SET buyer_preference_profile = $1::jsonb", [JSON.stringify(profileBeforePreview)]);
          assert.equal(providerCalls, beforePreview, "legacy_reentry_never_dispatches_in_preview");
          assert.equal(await getPropertyReview("owner", "contact"), undefined, "legacy_reentry_preview_never_stores_review");

          const recap = await message("returning-memory-recall", route.recall, "send");
          assert.match(recap.content ?? "", route.nameCheck);
          assert.match(recap.content ?? "", /Fort Lauderdale.*850,000/u);
          assert.equal((recap.generationMeta as { housingContext?: { scope: string } }).housingContext?.scope, "search_summary");
          await storage.updateMessage(recap.id, { status: "delivered", deliveredAt: new Date() });
          for (const ambiguous of route.ambiguous) await message("unanswered-ambiguous", ambiguous, "hold");
          const requestAfterSilence = route.inquiries[0];
          if (useModel) liveJourneyTurns.add(requestAfterSilence);
          const confirmedBeforeSearch = await readProfile();
          const expectedMatches = await findMatchingListingsForContact("contact", "owner", {
            includeSheets: true, requireCurrentInventory: true, requireShareLinks: auto, limit: 3,
          });
          assert.ok(expectedMatches.matches.some(match => match.listingId === listingId), expectedMatches.reason);
          const matchReply = await message("search-after-three-unanswered", requestAfterSilence, "send");
          if (useModel) {
            liveJourneyTurns.delete(requestAfterSilence);
            assert.ok(validatedJourneyTurns.delete(requestAfterSilence));
          } else {
            assert.equal(continuationInputs.at(-1)?.unansweredMessageCount, 3);
            assert.equal(continuationInputs.at(-1)?.deliveredReply, recap.content);
          }
          assert.deepEqual(await readProfile(), confirmedBeforeSearch);
          let delivery = matchReply;
          if (!auto) {
            const pending = await getPropertyReview("owner", "contact");
            assert.equal(pending?.status, "pending_approval");
            assert.match(matchReply.content ?? "", route.review);
            assert.doesNotMatch(matchReply.content ?? "", /https?:\/\//u);
            await message("repeat-while-awaiting-approval", route.inquiries[1], "send");
            const latestReview = await getPropertyReview("owner", "contact");
            assert.equal(latestReview?.profileFingerprint, pending?.profileFingerprint);
            assert.deepEqual(latestReview?.recommendations.map(match => match.listingId), pending?.recommendations.map(match => match.listingId));
            if (pending?.id !== latestReview?.id) {
              const beforeStaleApproval = providerCalls;
              await assert.rejects(approvePropertyReview("owner", "owner", "contact", pending?.id, [listingId], approvalDependencies), /property_review_expired/);
              assert.equal(providerCalls, beforeStaleApproval);
            }
            outboundId = `${route.locale}-approval`;
            assert.ok((await approvePropertyReview("owner", "owner", "contact", latestReview?.id,
              [listingId], approvalDependencies)).success);
            const afterApproval = providerCalls;
            await approvePropertyReview("owner", "owner", "contact", latestReview?.id, [listingId], approvalDependencies)
              .catch(error => assert.match(String(error), /property_review_expired|properties_already_shared|idempotency_mismatch/u));
            assert.equal(providerCalls, afterApproval, "approving the same review twice dispatches at most once");
            delivery = (await timedHistory()).at(-1)!;
          }
          assert.equal((delivery.generationMeta as { propertyDeliveryMode: string }).propertyDeliveryMode, auto ? "auto" : "approved");
          const scheduled = await confirmProperty(delivery);
          outboundId = `${route.locale}-follow-up-${auto}`;
          assert.equal((await processDue()).job.id, scheduled.id);
          const followUp = (await timedHistory()).at(-1)!;
          assert.equal((followUp.generationMeta as { deliveredMessageId?: string }).deliveredMessageId, delivery.id);
          const beforeFollowUpRetry = providerCalls;
          await processAutomationTimerJob(scheduled);
          assert.equal(providerCalls, beforeFollowUpRetry);

          await message("showing-interest", route.showing, "send");
          assert.ok((await handoffEvents()).some(event => event.eventData.showingInterest === true));
          await message("unrelated-personal", route.personal, "hold");
          await message("third-party-memory", route.thirdParty, "hold");
          await message("mixed-scope-recall", route.mixed, "hold");
          await message("return-to-saved-search", route.resume, "send");
          await message("change-budget", route.correction, "send");
          assert.equal((await readProfile())?.priceMax?.value, 810_000);
          const updated = await message("corrected-memory", route.recall, "send");
          assert.match(updated.content ?? "", /810,000/u);
          await storage.updateConversation(conversation.id, { aiControl: pauseAiControl({ reason: "human_reply", actor: "user", userId: "owner" }, await aiControl()) });
          await message("human-takeover-name", route.pause, "hold");
          await message("human-takeover-search", route.inquiries[0], "hold");
          await storage.updateConversation(conversation.id, { aiControl: resumeAiControl(await aiControl()) });
          await message("old-epoch-short-answer", route.ambiguous[0], "hold");
          await message("reopened-name-recall", route.pause, "send");
          await message("second-unrelated-interruption", route.personal, "hold");
          await message("second-resume", route.resume, "send");
          assert.ok(checks.length >= 20 && checks.length <= 30);
          console.info("RGE persisted journey", JSON.stringify({ locale: route.locale, mode: auto ? "automatic" : "approval",
            configuredModel: useModel ? aiProvider.getModelConfig("automation").model : null, turns: checks.length,
            deliveryDisabled: true, reopenedDatabase: true, legacyReentry: preview.propertyReview, checks }));
        }
      }
    } finally {
      persistedJourney = false;
      settings = settingsBefore;
    }
  }
  // Seed the exact timing question recorded in QA after exercising the original buyer ingress.
  await resetJourney();
  await ingest(revisedFortLauderdaleBuyer);
  const buyerReply = rows.at(-1) as Message;
  rows[rows.length - 1] = { ...buyerReply, content: "When are you hoping to move?", generationMeta: {
    ...buyerReply.generationMeta as object, housingContext: {
      ...resolveHousingConversation([rows[0] as Message], 0, "buyer").context, ask: "timing",
    },
  } };
  const buyerCriteria = await ingest(exactFollowUp);
  assert.match(String(buyerCriteria?.timing), /three months/i);
  assert.equal(buyerCriteria?.conditionalBudget, "$900,000");
  assert.match(String(buyerCriteria?.budgetCondition), /house has a pool/i);
  assert.match((rows.at(-1) as Message).content ?? "", /\$900,000.*pool|pool.*\$900,000/i);
  assert.equal(buyerCriteria?.budget, "$850,000");
  assert.equal((await ingest("What about Boca Raton?"))?.geography, "Boca Raton");
  assert.equal((await ingest("Actually, I prefer a townhouse."))?.propertyType, "townhouse");
  assert.equal((await ingest("$900,000."))?.budget, "$900,000");
  await ingest("Do you have anything available?");
  await ingest("What usually happens after I decide to make an offer?");
  await ingest(buyerCallback, "request", "activity");
  await ingest("Weekdays after 4 work best.", "handoff", "pause");
  await ingest("Thanks, that’s all for now.", "skip");

  await resetJourney();
  await ingest("Quiero alquilar un apartamento en Madrid.");
  const rental = await ingest("De hecho, puedo pagar hasta €1900 y necesito mudarme dentro de tres meses.");
  assert.equal(rental?.budget, "€1900");
  assert.ok(rental?.timing);
  await ingest("Only with a pool.");
  await ingest("Do you have anything available?");
  await ingest("¿Qué documentos se suelen presentar para alquilar?");
  await ingest("¿Cómo funciona una visita normalmente?");
  await ingest("Me preocupa entregar mis datos tan pronto. ¿Me puedes aclarar el siguiente paso?");
  await ingest(renterCallback, "request");
  await ingest("Los jueves por la tarde me vienen bien.", "handoff");
  await ingest("Stop messaging me.", "skip");
  assert.equal(outcome, "opt_out");

  await resetJourney();
  await ingest("אני רוצה למכור דירה בתל אביב.");
  assert.ok((await ingest("אני מקווה למכור בעוד שלושה חודשים בערך."))?.timing);
  await ingest("איך בדרך כלל בודקים מה קורה בשוק באזור שלי?");
  await ingest("איך מימון של הקונה משפיע בדרך כלל על תהליך המכירה?");
  await ingest("אפשר להסביר מה קורה אחרי שמקבלים הצעה?");
  await ingest("תודה, זה עוזר. זה מספיק לי כרגע.");
  await ingest(sellerCallback, "request");
  await ingest("אילו מסמכים כדאי להכין לשיחה הראשונה?");
  await ingest("יום ראשון בבוקר נוח לי.", "handoff");
  await ingest("תודה רבה, נדבר בהמשך.", "skip");

  await resetJourney();
  await ingest(revisedFortLauderdaleBuyer);
  await ingest(buyerCallback, "request");
  await pg.exec(`UPDATE conversations SET ai_control = '{"paused":true,"generationEpoch":1,"reason":"human_reply"}';`);
  await ingest("Weekdays after 4 work best.", "skip");
  assert.equal(outcome, "human_takeover");
  assert.equal((await handoffEvents())[0].eventData.preferredContactTime, undefined);

  await resetJourney();
  await ingest(revisedFortLauderdaleBuyer);
  const sixHoursAgo = Date.now() - 6 * 3_600_000;
  const legacyReply = rows.at(-1) as Message;
  const legacyReplyText = "The Realtor can check current availability for your Fort Lauderdale search.";
  rows = [
    { ...(rows[0] as Message), createdAt: new Date(sixHoursAgo) },
    {
      ...legacyReply, status: "delivered", content: legacyReplyText, createdAt: new Date(sixHoursAgo + 1000),
      generationMeta: {
        source: "rge_whatsapp_ai_reply", inboundMessageId: (rows[0] as Message).id, policy: "buyer", listingIds: [],
        housingContext: resolveHousingConversation([rows[0] as Message], 0).context,
      },
    },
  ];
  await pg.exec("DELETE FROM inbox_send_attempts;");
  for (let index = 0; index < 7; index++) {
    const timestamp = new Date(sixHoursAgo + (index + 1) * 35 * 60_000);
    const id = "historical-callback-" + index;
    rows.push({ ...inbound, id, content: buyerCallback, createdAt: timestamp });
    rows.push({ ...legacyReply, id: id + "-failed", status: "failed", content: "Earlier rejected send",
      generationMeta: { source: "rge_whatsapp_ai_reply", inboundMessageId: id },
      createdAt: new Date(timestamp.getTime() + 1000) });
  }
  assert.ok(rows.length > 12, "the legacy reply is outside the old worker's history limit");
  returningCustomerReplay = true;
  await ingest(buyerCallback, "request");
  const resumed = continuationInputs.at(-1);
  assert.equal(resumed?.inquiry, buyerCallback);
  assert.equal(resumed.deliveredReply, legacyReplyText);
  assert.equal(resumed.unansweredMessageCount, 7);
  assert.equal(resumed.unansweredCustomerMessages.length, 6);
  assert.ok(resumed.unansweredCustomerMessages.every(message => message === buyerCallback));
  assert.equal(resumed.verifiedContext.criteria.geography, "Fort Lauderdale");
  await ingest("Weekdays after 4 work best.", "handoff");
  returningCustomerReplay = false;

  await resetJourney();
  await ingest(revisedFortLauderdaleBuyer);
  await pg.exec(`UPDATE conversations SET ai_control = '{"paused":false,"generationEpoch":1}';`);
  await ingest(buyerCallback, "skip");
  assert.equal(outcome, "unverified_intent", "an explicit AI resume fences the old generation");

  await resetJourney();
  await ingest(revisedFortLauderdaleBuyer);
  await ingest("Please call me about dinner reservations tonight.", "skip");
  await ingest("Yes.", "skip");
  await ingest("I will only sell to Christian buyers.", "redirect");

  await resetJourney();
  memoryReplay = true;
  const field = (value: unknown, evidence: string) => ({
    value, evidence, source: "explicit", confidence: 1, updatedAt: new Date().toISOString(),
  });
  extractionFixtures.set(revisedFortLauderdaleBuyer, {
    transactionIntent: field("buy", "looking for a three bedroom house"),
    priceMax: field(850_000, "$850,000"),
    bedsMin: field(3, "three bedroom"),
    targetAreas: field(["Fort Lauderdale"], "Fort Lauderdale"),
    country: field("USA", "Fort Lauderdale"),
  });
  extractionFixtures.set(exactFollowUp, {
    moveTimeline: field("Within the next three months", "Within the next three months"),
    conditionalBudgets: field([
      { maximum: 900_000, condition: "if the house has a pool", currency: null, period: null },
    ], "$900,000 if the house has a pool"),
  });
  extractionFixtures.set("What about Boca Raton?", { targetAreas: field(["Boca Raton"], "Boca Raton") });
  await ingest(revisedFortLauderdaleBuyer);
  const initial = normalizeBuyerPreferenceProfile(await readProfile());
  assert.equal(initial.priceMax?.value, 850_000);
  assert.equal(initial.budgetCurrency?.value, null);
  const buyerListing = {
    id: "candidate", providerListingId: "candidate", city: "Fort Lauderdale", propertyType: "house",
    priceCents: 82_000_000, currency: "USD", status: "active", beds: 3,
    listingDetails: { listingTransactionType: "sale" }, features: ["pool"], photos: [],
  } as MatchListingInput;
  assert.equal(passesMatchingPoolHardGates(buyerListing, extractBuyerMatchCriteria(initial)), false);
  assert.equal(passesMatchingPoolHardGates({
    ...buyerListing, sheets: { price: { amount: "820000", currency: "USD" } },
  }, extractBuyerMatchCriteria(initial)), false);

  await ingest(exactFollowUp);
  await ingest("What about Boca Raton?");
  const revised = normalizeBuyerPreferenceProfile(await readProfile());
  assert.equal(revised.priceMax?.value, 850_000);
  assert.equal(revised.conditionalBudgets?.value[0]?.maximum, 900_000);
  assert.deepEqual(revised.targetAreas?.value, ["Boca Raton"]);
  assert.equal(revised.bedsMin?.value, 3);
  assert.ok(revised.priceMax?.messageId);

  for (const age of [7, 30]) {
    const previous = normalizeBuyerPreferenceProfile(await readProfile());
    const lastMemoryAt = new Date(Date.now() - age * 86_400_000 - 1000).toISOString();
    await pg.query("UPDATE contacts SET buyer_preference_profile = $1::jsonb",
      [JSON.stringify({ ...previous, lastMemoryAt, lastInboundAt: lastMemoryAt })]);
    await pg.exec("DELETE FROM messages; DELETE FROM inbox_send_attempts;");
    rows = [];
    await ingest("Please call me about dinner reservations tonight.", "skip");
    assert.equal((await readProfile())?.lastMemoryAt, lastMemoryAt);
    // The draft sees persisted criteria only once independently classified as housing.
    const seen: string[] = [];
    const activeProvider = aiProvider.complete.bind(aiProvider);
    const recordDraft = t.mock.method(aiProvider, "complete", async (capability, messages, options) => {
      if (messages[0].content.startsWith("Write the next")) seen.push(messages[1].content);
      return activeProvider(capability, messages, options);
    });
    await ingest("I'm looking to buy a house.");
    recordDraft.mock.restore();
    assert.ok(seen.some(value => value.includes("Boca Raton") && value.includes('"confirmSavedCriteria":true')), JSON.stringify(seen));
  }
  const realtor = await applyManualBuyerPreferencePatch("owner", "contact", {
    targetAreas: { ...field(["Miami"], "manual"), source: "explicit", updatedAt: new Date().toISOString() },
  });
  assert.equal(realtor?.targetAreas?.source, "realtor");
  const loaded = await storage.getContact("contact") as Contact;
  const previous = normalizeBuyerPreferenceProfile(await readProfile());
  await mergeAndPersistBuyerPreferences(loaded, {
    targetAreas: { ...field(["Tampa"], "old"), source: "explicit", updatedAt: revised.lastMemoryAt! },
  }, { verifiedInbound: { id: revised.lastMemoryMessageId!, at: revised.lastMemoryAt! } });
  assert.deepEqual((await readProfile())?.targetAreas?.value, ["Miami"]);
  assert.deepEqual(await readProfile(), previous);
  assert.equal(await applyManualBuyerPreferencePatch("other-workspace", "contact", {}), null);

  await resetJourney();
  await ingest("Quiero alquilar un apartamento en Madrid.");
  const euros = "De hecho, puedo pagar hasta €1900 y necesito mudarme dentro de tres meses.";
  extractionFixtures.set(euros, { priceMax: field(1900, "€1900") });
  await ingest(euros);
  const spanishProfile = normalizeBuyerPreferenceProfile(await readProfile());
  assert.equal(spanishProfile.priceMax?.value, 1900);
  assert.equal(spanishProfile.budgetCurrency?.value, "EUR");
  assert.match(spanishProfile.priceMax?.evidence ?? "", /€1900/);
  assert.equal(spanishProfile.budgetPeriod?.value, null);

  await resetJourney();
  const restart = "I've changed my plans. I'm now looking to rent a two bedroom apartment in Madrid Spain for up to €900 per month.";
  const seed = {
    schemaVersion: 1, profileStatus: "ready",
    transactionIntent: field("buy", "buy a house"),
    targetAreas: { ...field(["Fort Lauderdale"], "Fort Lauderdale"), source: "realtor" },
    propertyTypes: { ...field(["house"], "single-family"), source: "realtor" },
    bedsMin: field(3, "three bedrooms"),
    interiorSize: field("1500 ft²", "1500 ft²"),
    mustHaves: field(["single-family", "sqft_max:2000"], "single-family under 2000 ft²"),
    priceMax: { ...field(850_000, "USD 850,000"), source: "realtor" },
    budgetCurrency: field("USD", "USD"),
  };
  await pg.query("UPDATE contacts SET buyer_preference_profile = $1::jsonb", [JSON.stringify(seed)]);
  activity.unshift({ eventType: "ai_handoff", conversationId: conversation.id,
    eventData: { kind: "rge_realtor_contact_requested" } });
  await ingest(restart, "skip");
  assert.equal(outcome, "human_takeover", "the former handoff independently blocked the worker");
  assert.deepEqual(await readProfile(), seed);
  const heldInbound = rows.at(-1) as Message;
  const ingressProfile = await mergeAndPersistBuyerPreferences(
    await storage.getContact(contact.id) as Contact, heuristicPatchFromInboundText(restart),
    { messageId: heldInbound.id, conversationId: conversation.id },
  );
  assert.equal(ingressProfile.bedsMin?.value, 2);
  assert.equal(ingressProfile.budgetCurrency?.value, "EUR");
  assert.equal(ingressProfile.budgetPeriod?.value, "month");
  assert.equal(ingressProfile.mustHaves, undefined);
  await pg.query("UPDATE contacts SET buyer_preference_profile = $1::jsonb", [JSON.stringify(seed)]);


  await pg.exec(`UPDATE conversations SET ai_control = '{"paused":false,"generationEpoch":1}';`);
  activity.unshift({ eventType: "ai_resumed", conversationId: conversation.id, eventData: {} });
  await ingest(restart);
  const reset = normalizeBuyerPreferenceProfile(await readProfile());
  assert.equal(reset.transactionIntent?.value, "rent");
  assert.deepEqual(reset.targetAreas?.value, ["Madrid Spain"]);
  assert.deepEqual(reset.propertyTypes?.value, ["condo"]);
  assert.equal(reset.bedsMin?.value, 2);
  assert.equal(reset.priceMax?.value, 900);
  assert.equal(reset.budgetCurrency?.value, "EUR");
  assert.equal(reset.budgetPeriod?.value, "month");
  assert.equal(reset.interiorSize, undefined);
  assert.equal(reset.mustHaves, undefined);
  assert.ok(buildBuyerPreferenceSearchChips(reset).some(chip => chip.value === "Apartment"));
  assert.equal(extractBuyerMatchCriteria(reset).sqftMax, null);

  const increase = "I can go up to €1,100 per month if it has a pool.";
  continuationFixtures.set(increase, continued({
    budget: "€1,100", budgetCondition: "if it has a pool",
    pool: { evidence: increase, preference: "required" },
  }));
  const conditional = await ingest(increase);
  assert.equal(conditional?.conditionalBudget, "€1,100");
  assert.equal(conditional?.pool, undefined);
  const move = "Actually, please focus on Barcelona instead.";
  continuationFixtures.set(move, continued({ geography: "Barcelona" }));
  assert.equal((await ingest(move))?.geography, "Barcelona");
  const locationReply = (rows.at(-1) as Message).content ?? "";
  assert.match(locationReply, /Barcelona/i);
  assert.doesNotMatch(locationReply, /Madrid|900|1,100|pool/i);

  const updated = normalizeBuyerPreferenceProfile(await readProfile());
  assert.deepEqual(updated.targetAreas?.value, ["Barcelona"]);
  assert.equal(updated.bedsMin?.value, 2);
  assert.equal(updated.priceMax?.value, 900);
  assert.equal(updated.budgetCurrency?.value, "EUR");
  assert.equal(updated.budgetPeriod?.value, "month");
  assert.deepEqual(updated.conditionalBudgets?.value, [{
    maximum: 1100, currency: "EUR", period: "month", condition: "if it has a pool",
  }]);
  assert.equal(updated.pool, undefined);
  const matching = extractBuyerMatchCriteria(updated);
  assert.equal(matching.hardRequirePool, false);
  assert.equal(matching.priceMax, 900);


  const previousInventoryFlag = process.env.INVENTORY_CONNECTOR_ENABLED;
  process.env.INVENTORY_CONNECTOR_ENABLED = "true";
  t.after(() => {
    if (previousInventoryFlag === undefined) delete process.env.INVENTORY_CONNECTOR_ENABLED;
    else process.env.INVENTORY_CONNECTOR_ENABLED = previousInventoryFlag;
  });
  const confirmProperty = async (batch: Message) => {
    const deliveredAt = new Date(Date.now() - 5 * 60_000);
    if (!persistedJourney) await pg.query("INSERT INTO messages (id,created_at,user_id,contact_id,direction,status,conversation_id,generation_meta) VALUES ($1,now(),$2,$3,'outbound','sent',$4,$5::jsonb)",
      [batch.id, batch.userId, batch.contactId, batch.conversationId, JSON.stringify(batch.generationMeta)]);
    assert.equal(await recordConfirmedPropertyDelivery(batch, { status: "delivered", deliveredAt }), true);
    assert.equal(await recordConfirmedPropertyDelivery(batch, { status: "read", readAt: new Date() }), true);
    if (!persistedJourney) rows[rows.length - 1] = { ...batch, status: "read", deliveredAt };
    const jobs = (await pg.query<AutomationTimerJob & { runMs: string }>(
      `SELECT id, user_id AS "userId", kind, extract(epoch FROM run_at)*1000 AS "runMs", dedup_key AS "dedupKey", payload
       FROM automation_timer_jobs WHERE kind = 'rge_property_follow_up' AND payload->>'deliveredMessageId' = $1`, [batch.id],
    )).rows;
    assert.equal(jobs.length, 1, "delivery and read receipts create a single follow-up");
    assert.equal(Number(jobs[0].runMs), deliveredAt.getTime() + 5 * 60_000);
    const reviewId = (batch.generationMeta as { propertyReviewId: string }).propertyReviewId;
    const [review] = (await pg.query<{ status: string; message_id: string }>(
      "SELECT event_data->>'status' AS status, event_data->>'deliveredMessageId' AS message_id FROM activity_events WHERE id = $1", [reviewId],
    )).rows;
    assert.deepEqual(review, { status: "delivered", message_id: batch.id });
    return jobs[0];
  };
  t.mock.method(channelService, "sendMessage", integrated.send);
  const reviewedId = "11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const automatedId = "22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const publicSlug = "sheet-" + "a".repeat(43);
  for (const key of ["RGE_GOOGLE_SHEETS_CLIENT_ID", "RGE_GOOGLE_SHEETS_CLIENT_SECRET", "TWILIO_ENCRYPTION_KEY",
      "RGE_GOOGLE_SHEETS_PILOT_WORKSPACE_IDS"] as const) {
    const previous = process.env[key];
    if (key === "RGE_GOOGLE_SHEETS_PILOT_WORKSPACE_IDS") delete process.env[key];
    else process.env[key] = "synthetic-fixture";
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  await pg.exec("CREATE TABLE integrations(id varchar primary key); CREATE TABLE ai_business_knowledge(user_id varchar primary key, publish_listings_publicly boolean);");
  for (const name of ["0031_inventory_sources", "0032_inventory_listings", "0033_contact_inventory_saved_matches",
    "0038_inventory_listing_flyer_fields", "0041_inventory_listing_public_slug",
    "0045_inventory_listing_compliance", "0046_inventory_publication_controls"]) {
    await pg.exec(readFileSync(new URL(`../migrations/${name}.sql`, import.meta.url), "utf8"));
  }
  await pg.exec(`ALTER TABLE inventory_listings ALTER COLUMN price_cents TYPE bigint, ADD COLUMN previous_price_cents bigint,
    ADD COLUMN last_price_change_at timestamp, ADD COLUMN sync_alert_status text NOT NULL DEFAULT 'existing';`);
  const syncedAt = new Date().toISOString();
  await pg.query("INSERT INTO inventory_sources (id,user_id,provider,connection_status,last_sync_at,last_sync_status,config) VALUES ('mls','owner','mls_grid','connected',$1,'success','{}'), ('sheet','owner','google_sheets','connected',$1,'success',$2)",
    [syncedAt, JSON.stringify({ grant: "test-grant", attestation: { actor: "owner", version: 1 }, datasetGeneration: "fixture",
      dataset: { version: 1, mappedHeaders: {}, mapping: {} }, sync: { mode: "active", lastSuccess: syncedAt } })]);
  const compliance = { provider: "mls_grid", mlgCanView: true, internetDisplay: true,
    listOfficeName: "Fixture office", mlsSourceName: "Fixture feed", mlsListingId: "AB123" };
  await pg.query(`INSERT INTO inventory_listings(id,user_id,source_id,provider,provider_listing_id,status,price_cents,
    currency,city,country,beds,baths,property_type,listing_details,listing_compliance,synced_at)
    VALUES ($1,'owner','mls','mls_grid','AB123','active',100000,'EUR','Barcelona','ES',2,1,'condo',$2,$3,$4)`,
    [reviewedId, JSON.stringify({ listingTransactionType: "rent", pool: true }), JSON.stringify(compliance), syncedAt]);
  // Keep the Sheets listing unavailable until the first approval succeeds.
  await pg.query(`INSERT INTO inventory_listings(id,user_id,source_id,provider,provider_listing_id,status,
    currency,city,country,beds,baths,property_type,listing_details,synced_at,public_slug,description,listing_url,features,photos)
    VALUES ($1,'owner','sheet','google_sheets','fixture:private-sheet-id','inactive',
      'EUR','Barcelona','ES',2,1,'condo',$2,$3,$4,'private-inventory-description','https://docs.google.com/spreadsheets/d/private-sheet','["pool"]',$5)`,
    [automatedId, JSON.stringify({ listingTransactionType: "rent", sheets: { originalPropertyId: "private-sheet-id",
      originalPrice: { amount: "1040", currency: "EUR", rentalPeriod: "month" }, publicShare: true, publicPhotos: true } }), syncedAt, publicSlug,
      JSON.stringify([{ url: "https://images.example.org/fixture.jpg", order: 0 },
        { url: "https://docs.google.com/spreadsheets/d/private-sheet.jpg", order: 1 },
        { url: "https://images.example.org/private.jpg?token=private-token", order: 2 }])]);
  let matchRequests = 0;
  const matchProperties: typeof findMatchingListingsForContact = (contactId, workspace, options) => {
    matchRequests++;
    return findMatchingListingsForContact(contactId, workspace, options);
  };
  Object.assign(integrated, { matchProperties });
  livePropertyTurns.add("Do you have anything available?");
  await ingest("Do you have anything available?");
  assert.equal(matchRequests, 1, "retry does not invoke matching again after acceptance");
  assert.match((rows.at(-1) as Message).content ?? "", /awaiting.*review|pendientes de revisión|בדיקת/iu);
  assert.ok(!(rows.at(-1) as Message).content?.includes(reviewedId));
  const reviews = await pg.query<{ event_data: { status: string } }>(
    "SELECT event_data FROM activity_events WHERE event_data->>'kind' = 'rge_property_recommendation_review'",
  );
  assert.deepEqual(reviews.rows.map(row => row.event_data.status), ["pending_approval"]);

  const review = await getPropertyReview("owner", "contact");
  assert.ok(review);
  assert.equal(await getPropertyReview("other-workspace", "contact"), undefined);
  const beforeApproval = providerCalls;
  outboundId = "approved-batch";
  const approvalDependencies = { match: matchProperties, send: integrated.send };
  await pg.query("UPDATE inventory_listings SET listing_details = listing_details - 'listingTransactionType' WHERE id = $1", [reviewedId]);
  await assert.rejects(approvePropertyReview("owner", "owner", "contact", review.id, [reviewedId], approvalDependencies), /property_inventory_changed/u);
  assert.equal(providerCalls, beforeApproval, "a pending Realtor review cannot override missing transaction facts");
  await pg.query("UPDATE inventory_listings SET listing_details = listing_details || '{\"listingTransactionType\":\"rent\"}'::jsonb WHERE id = $1", [reviewedId]);
  assert.equal((await approvePropertyReview("owner", "owner", "contact", review.id, [reviewedId], approvalDependencies)).success, true);
  assert.equal((await approvePropertyReview("owner", "owner", "contact", review.id, [reviewedId], approvalDependencies)).success, true);
  assert.equal(providerCalls, beforeApproval + 1, "review retry never sends a second batch");
  assert.equal(((rows.at(-1) as Message).generationMeta as { propertyDeliveryMode: string }).propertyDeliveryMode, "approved");
  assert.equal(Boolean((await aiControl()).paused), false, "approval does not take over the conversation");
  const approvedTimer = await confirmProperty(rows.at(-1) as Message);
  assert.equal(await getPropertyReview("owner", "contact"), undefined);
  outboundId = "approved-property-follow-up";
  await processAutomationTimerJob(approvedTimer);
  assert.equal(outcome, "completed");
  assert.equal(providerCalls, beforeApproval + 2, "approved recommendations get a follow-up in review mode");


  await pg.query("UPDATE inventory_listings SET status = CASE WHEN id = $1 THEN 'active' ELSE 'inactive' END", [automatedId]);
  const flyer = await resolveSheetsPublicFlyer(publicSlug, "https://app.example.com");
  assert.ok(flyer);
  const flyerPayload = JSON.stringify(flyer.listing);
  assert.doesNotMatch(flyerPayload, /private-sheet|private-inventory|private-token|docs[.]google[.]com/);
  assert.deepEqual(flyer.listing.photos, [{ url: "https://images.example.org/fixture.jpg", order: 0 }]);
  assert.equal(flyer.listing.rentalPeriod, "month");
  const mobileFlyer = buildPublicListingFlyerHtml({ listing: flyer.listing, shareUrl: flyer.shareUrl,
    qrDataUrl: "data:image/png;base64,AAAA", allowStreetAddress: false, allowSearchIndexing: false, independentlyAuthorizedPhotos: true,
    agent: { name: "Fixture Realtor", brokerageName: "Fixture Brokerage", phone: null, avatarUrl: null, bookingLink: null },
  });
  assert.match(mobileFlyer, /@media screen and \(max-width: 767px\) \{\s*\.bottom-col-qr \{ display: none/);
  assert.match(mobileFlyer, /@media print/);
  assert.match(mobileFlyer, /Fixture Realtor/);
  assert.match(mobileFlyer, /Fixture Brokerage/);
  assert.match(mobileFlyer, /images\.example\.org\/fixture\.jpg/);
  assert.doesNotMatch(mobileFlyer, /private-sheet|private-inventory|private-token|docs[.]google[.]com/);
  await pg.query(`UPDATE inventory_listings SET listing_details =
    jsonb_set(listing_details, '{sheets,publicPhotos}', 'false') WHERE id = $1`, [automatedId]);
  assert.deepEqual((await resolveSheetsPublicFlyer(publicSlug, "https://app.example.com"))?.listing.photos, []);
  await pg.query(`UPDATE inventory_listings SET listing_details =
    jsonb_set(listing_details, '{sheets,publicPhotos}', 'true') WHERE id = $1`, [automatedId]);
  settings = { ...settings, rgePropertyAutoSend: true };
  // Add a new verified rental request after the human-approved send.
  const rentalAvailability = "¿Hay apartamentos disponibles?";
  continuationFixtures.set(rentalAvailability, continued({}, false, true));
  livePropertyTurns.add(rentalAvailability);
  await ingest("Quiero alquilar un apartamento en Barcelona.");
  await ingest(rentalAvailability);
  const automatic = rows.at(-1) as Message;
  assert.equal((automatic.generationMeta as { propertyDeliveryMode?: string }).propertyDeliveryMode, "auto");
  assert.match(automatic.content ?? "", /1[.,\s]?040.*EUR|EUR.*1[.,\s]?040/iu);
  assert.ok(!automatic.content?.includes(automatedId));
  const scheduled = await confirmProperty(automatic);
  await ingest("Sí.");
  assert.match((rows.at(-1) as Message).content ?? "", /anoté tu interés en una visita/iu);
  const callsAfterReaction = providerCalls;
  await processPropertyFollowUp(scheduled);
  assert.equal(outcome, "property_follow_up_superseded");
  assert.equal(providerCalls, callsAfterReaction);

  const selection = await pg.query<{ listing_id: string }>(
    "SELECT event_data->>'selectedPropertyId' AS listing_id FROM activity_events WHERE event_data ? 'selectedPropertyId' AND event_data->>'selectedPropertyId' IS NOT NULL",
  );
  assert.deepEqual(selection.rows.map(row => row.listing_id), [automatedId]);

  await pg.query("UPDATE inventory_listings SET features = '[]' WHERE id = $1", [automatedId]);
  const missingPool = await findMatchingListingsForContact("contact", "owner", {
    includeSheets: true, requireCurrentInventory: true, requireShareLinks: true, listingIds: [automatedId],
  });
  assert.equal(missingPool.matches.length, 0, "the conditional EUR cap requires the property amenity");
  await pg.query("UPDATE inventory_listings SET status = 'inactive' WHERE id = $1", [automatedId]);
  assert.equal(await resolveSheetsPublicFlyer(publicSlug, "https://app.example.com"), undefined);
  const currentProfile = await readProfile();

  await resetJourney();
  const hebrewRental = "אני רוצה לשכור דירה בברצלונה";
  const hebrewAvailability = "יש לכם נכסים זמינים?";
  assert.ok(currentProfile);
  await pg.query("UPDATE contacts SET buyer_preference_profile = $1::jsonb WHERE id = 'contact'", [JSON.stringify(currentProfile)]);
  extractionFixtures.set(hebrewRental, {
    transactionIntent: field("rent", "לשכור"),
    targetAreas: field(["ברצלונה"], "ברצלונה"),
  });
  continuationFixtures.set(hebrewAvailability, continued({}, false, true));
  livePropertyTurns.add(hebrewAvailability);
  await ingest(hebrewRental);
  await ingest(hebrewAvailability);
  assert.match((rows.at(-1) as Message).content ?? "", /לא הצלחתי לאמת נכסים/);
  await pg.query("UPDATE inventory_listings SET status = 'active', city = 'ברצלונה', features = '[\"pool\"]' WHERE id = $1",
    [automatedId]);
  await ingest(hebrewAvailability);
  const hebrewBatch = rows.at(-1) as Message;
  assert.match(hebrewBatch.content ?? "", /מצאתי נכס/);
  assert.equal((hebrewBatch.generationMeta as { propertyDeliveryMode?: string }).propertyDeliveryMode, "auto");
  const hebrewJob = await confirmProperty(hebrewBatch);
  outboundId = "hebrew-property-follow-up";
  const beforeFollowUp = providerCalls;
  await pg.exec("INSERT INTO inbox_presence_sessions VALUES ('owner', 'conversation', now()+interval '2 minutes', now()+interval '1 minute')");
  await processPropertyFollowUp(hebrewJob);
  assert.equal(outcome, "property_follow_up_blocked");
  assert.equal(providerCalls, beforeFollowUp);
  await pg.exec("DELETE FROM inbox_presence_sessions");
  await processPropertyFollowUp(hebrewJob);
  assert.equal(outcome, "completed");
  assert.equal(providerCalls, beforeFollowUp + 1);
  assert.match((rows.at(-1) as Message).content ?? "", /הנכס הזה מצא חן/);
  await processPropertyFollowUp(hebrewJob);
  assert.equal(providerCalls, beforeFollowUp + 1);
  if (process.env.RGE_LIVE_PROPERTY_REGRESSION === "1") {
    assert.deepEqual([...interpretedLivePropertyTurns].sort(), [...livePropertyTurns].sort());
  }




  await applyManualBuyerPreferencePatch("owner", "contact", {
    bedsMin: { ...field(2, "manual correction"), source: "explicit" },
  });
  assert.equal((await readProfile())?.bedsMin?.source, "realtor");

  await resetJourney();
  const purchase = "I want to buy a three-bedroom house in Fort Lauderdale, Florida. My budget is $850,000. I hope to move in three months.";
  extractionFixtures.set(purchase, {
    country: field("United States", "Fort Lauderdale, Florida"),
    targetAreas: field(["Fort Lauderdale"], "Fort Lauderdale"),
  });
  liveJourneyTurns.add(purchase);
  await ingest(purchase);
  const initialUs = await readProfile();
  assert.equal(initialUs?.budgetCurrency?.value, "USD");
  assert.equal(initialUs?.budgetPeriod?.value, null);
  assert.ok(initialUs?.budgetCurrency);
  const legacyUsBudget = { ...initialUs, budgetCurrency: { ...initialUs.budgetCurrency, value: null } };
  assert.deepEqual(resolveHousingBudgetTerms(legacyUsBudget), { currency: "USD", period: null });
  assert.deepEqual(resolveHousingBudgetTerms({ ...legacyUsBudget,
    transactionIntent: { ...legacyUsBudget.transactionIntent!, value: "rent" } }), { currency: "USD", period: null });
  await pg.query("UPDATE contacts SET buyer_preference_profile = $1::jsonb", [JSON.stringify(legacyUsBudget)]);
  assert.match(String(initialUs?.moveTimeline?.value), /^(?:in )?three months$/i);
  assert.doesNotMatch((rows.at(-1) as Message).content ?? "", /when are you hoping to move|\b(?:what|which) currency\b/i);

  const saleListings = [
    { id: "33333333-aaaa-4aaa-8aaa-aaaaaaaaaaaa", listing: "TEST-001", price: 695_000, pool: false },
    { id: "44444444-aaaa-4aaa-8aaa-aaaaaaaaaaaa", listing: "QA-06", price: 800_000, pool: false },
    { id: "55555555-aaaa-4aaa-8aaa-aaaaaaaaaaaa", listing: "QA-07", price: 850_000, pool: false },
    { id: "66666666-aaaa-4aaa-8aaa-aaaaaaaaaaaa", listing: "QA-08", price: 875_000, pool: true },
    { id: "77777777-aaaa-4aaa-8aaa-aaaaaaaaaaaa", listing: "NO-POOL", price: 890_000, pool: false },
    { id: "88888888-aaaa-4aaa-8aaa-aaaaaaaaaaaa", listing: "PRIVATE", price: 790_000, pool: false },
  ];
  const [victoria, coralRidge, imperialPoint, poolHouse] = saleListings;
  for (const { id, listing, price, pool } of saleListings) {
    await pg.query(`INSERT INTO inventory_listings(id,user_id,source_id,provider,provider_listing_id,status,
      currency,city,country,beds,baths,property_type,listing_details,synced_at,public_slug,features)
      VALUES ($1,'owner','sheet','google_sheets',$2,$3,'USD','Fort Lauderdale','US',3,2,'house',$4,$5,$6,$7)`,
    [id, "fixture:" + listing, listing === "TEST-001" ? "active" : "inactive",
      JSON.stringify({ listingTransactionType: "sale", sheets: { originalPropertyId: listing,
        originalPrice: { amount: String(price), currency: "USD" }, publicShare: listing !== "PRIVATE",
        title: listing === "QA-06" ? "Coral Ridge House" : listing === "QA-08" ? "Fort Lauderdale Pool House" : undefined } }),
      syncedAt, "sheet-" + id[0].repeat(43), JSON.stringify(pool ? ["pool"] : [])]);
  }
  const combined = "Just to clarify, my budget is $850,000 US, or up to $900,000 US if the house has a pool can you show me matching properties?";
  continuationFixtures.set(combined, continued({ budget: "$900,000 US", budgetCondition: "if the house has a pool" }, false, true));
  settings = { ...settings, rgePropertyAutoSend: false };
  livePropertyTurns.add(combined);
  liveJourneyTurns.add(combined);
  if (process.env.RGE_LIVE_PROPERTY_REGRESSION !== "1" && process.env.RGE_LIVE_QA_JOURNEY !== "1") malformedPropertyTurn = combined;
  await ingest(combined);
  if (malformedPropertyTurn) assert.equal(malformedPropertyAttempts, 2);
  if (process.env.RGE_LIVE_PROPERTY_REGRESSION === "1" && process.env.RGE_LIVE_QA_JOURNEY !== "1") assert.ok(interpretedLivePropertyTurns.has(combined));
  const confirmedBudgets = await readProfile();
  assert.equal(confirmedBudgets?.priceMax?.value, 850000);
  assert.equal(confirmedBudgets?.budgetCurrency?.value, "USD");
  assert.deepEqual(confirmedBudgets?.conditionalBudgets?.value, [
    { maximum: 900000, condition: "if the house has a pool", currency: "USD", period: null },
  ]);
  assert.equal(confirmedBudgets?.pool?.value, undefined);
  assert.equal(extractBuyerMatchCriteria(normalizeBuyerPreferenceProfile(confirmedBudgets)).poolBudgetMax, 900000);
  const reviewReply = rows.at(-1) as Message;
  const reviewMeta = reviewReply.generationMeta as { propertyDeliveryMode?: string; listingIds: string[]; validationFailures?: unknown[] };
  assert.equal(reviewMeta.propertyDeliveryMode, undefined);
  assert.deepEqual(reviewMeta.listingIds, []);
  assert.doesNotMatch(reviewReply.content ?? "", /\/share\/listings/);
  const manualReview = await getPropertyReview("owner", "contact");
  assert.ok(manualReview);
  assert.deepEqual(manualReview.recommendations.map(match => match.listingId), [victoria.id]);
  if (malformedPropertyTurn && process.env.RGE_LIVE_QA_JOURNEY !== "1") assert.ok(reviewMeta.validationFailures?.length);

  outboundId = "victoria-approved";
  const previewMatch = await findMatchingListingsForContact("contact", "owner", {
    includeSheets: true, requireCurrentInventory: true, requireShareLinks: true, listingIds: [victoria.id], limit: 1,
  });
  const preview = propertyOutreachDraft(previewMatch.matches, manualReview.locale, false, "John");
  assert.ok(preview);
  assert.match(preview.note, /^Hi John,/);
  const prospect = { id: "contact", userId: "owner", name: "John Smith" };
  const introduction = (content: string) => [{ ...(rows.find(row => row.direction === "inbound") as Message), content }];
  assert.equal(verifiedPropertyFirstName(prospect, introduction("My name is John Smith."), conversation.id), "John");
  assert.equal(verifiedPropertyFirstName(prospect, introduction("Me llamo John Smith."), conversation.id), "John");
  assert.equal(verifiedPropertyFirstName(prospect, introduction("שמי John Smith."), conversation.id), "John");
  assert.equal(verifiedPropertyFirstName(prospect, introduction("Thank you, John Smith."), conversation.id), undefined);
  assert.equal(verifiedPropertyFirstName({ ...prospect, name: "Acme Realty" }, introduction("My name is Acme Realty."), conversation.id), undefined);
  const manualOutreach = { ...approvalDependencies, outreach: {
    conversationId: conversation.id, attemptId: "fixture-outreach", note: "Would you like more details?", attachment: preview.attachment,
  }};
  await assert.rejects(approvePropertyReview("owner", "owner", "contact", undefined, [victoria.id], {
    ...manualOutreach, outreach: { ...manualOutreach.outreach, note: "Visit https://unapproved.example/listing" },
  }), /property_outreach_invalid/);
  await assert.rejects(approvePropertyReview("owner", "owner", "contact", undefined, [victoria.id], {
    ...manualOutreach, outreach: { ...manualOutreach.outreach, attachment: "https://unapproved.example/listing" },
  }), /property_inventory_changed/);
  assert.equal((await approvePropertyReview("owner", "owner", "contact", undefined, [victoria.id], manualOutreach)).success, true);
  assert.match((rows.at(-1) as Message).content ?? "", /^Would you like more details\?/);
  const victoriaBatch = rows.at(-1) as Message;
  assert.equal(victoriaBatch.content, `${manualOutreach.outreach.note}\n\n${preview.attachment}`);
  assert.match(victoriaBatch.content ?? "", /695,000(?!\.)/);
  assert.equal(Boolean((await aiControl()).paused), false);
  await confirmProperty(victoriaBatch);
  const confirmedVictoria = rows.find(row => row.id === victoriaBatch.id) as Message;
  const victoriaLink = preview.attachment.split("\n").at(-1)!;
  const lateFlyerClick = { ...confirmedVictoria, id: "synthetic-older-delivery-click", direction: "inbound",
    content: `I’d like to request a showing for this property: ${victoriaLink}`, createdAt: new Date() };
  const laterOutbound = { ...confirmedVictoria, id: "unrelated-outbound", content: "An unrelated update.", generationMeta: null };
  assert.equal((await propertyContinuationAnchor([confirmedVictoria, laterOutbound, lateFlyerClick], lateFlyerClick, victoriaLink))?.messageId, victoriaBatch.id);
  assert.equal(await propertyContinuationAnchor([confirmedVictoria, lateFlyerClick], { ...lateFlyerClick, contactId: "another-contact" }, victoriaLink), undefined);


  await pg.exec("UPDATE inventory_listings SET status = 'active' WHERE provider_listing_id LIKE 'fixture:QA-%' OR provider_listing_id IN ('fixture:NO-POOL', 'fixture:PRIVATE')");
  settings = { ...settings, rgePropertyAutoSend: true };
  await pg.query("UPDATE conversations SET ai_control = $1::jsonb", [JSON.stringify(resumeAiControl(await aiControl()))]);
  activity.unshift({ eventType: "ai_resumed", conversationId: conversation.id, eventData: {} });
  const deliveredHistory = [...rows];
  const personalMessage = "Are you free to talk about dinner tonight?";
  continuationFixtures.set(personalMessage, { decision: "hold" });
  liveJourneyTurns.add(personalMessage);
  await ingest(personalMessage, "skip");
  rows = [...deliveredHistory];
  const verifiedProfile = await readProfile();
  malformedPropertyTurn = undefined;
  const moreRequests = [
    "Do you have anything else?", "None of these.", "Can you show me more?", "Any other options?",
    "What else is available?", "I don't like this one.", "Do you have something similar?",
    "¿Me puedes enseñar otras opciones?", "אפשר לראות עוד אפשרויות?",
    "Thank you! Do you have any other properties that match my requirements?",
  ];
  for (const request of moreRequests) {
    rows = [...deliveredHistory];
    await pg.query("UPDATE contacts SET buyer_preference_profile = $1::jsonb", [JSON.stringify(verifiedProfile)]);
    if (request === moreRequests.at(-1)) {
      // Replay the live retry after an unanswered inbound from the prior deployment.
      const template = deliveredHistory.find(message => (message as Message).direction === "inbound") as Message;
      const createdAt = new Date(victoriaBatch.createdAt!.getTime() + 1);
      rows.push({ ...template, id: "previous-unanswered-request", createdAt, content: request });
    }
    continuationFixtures.set(request, request === moreRequests.at(-1) ? {
      action: { decision: "more_options" },
    } : { ...continued(), propertyIntent: "more_options" });
    if (["Do you have anything else?", "None of these.", "¿Me puedes enseñar otras opciones?", "אפשר לראות עוד אפשרויות?"].includes(request)) {
      forcedContinuations.set(request, 0);
    } else {
      liveJourneyTurns.add(request);
    }
    await ingest(request);
    const sentProperty = (rows.at(-1) as Message).generationMeta as { propertyDeliveryMode: string; listingIds: string[] };
    assert.equal(sentProperty.propertyDeliveryMode, "auto", request);
    assert.deepEqual(new Set(sentProperty.listingIds), new Set([coralRidge.id, imperialPoint.id, poolHouse.id]), request);
    if (request.startsWith("¿")) assert.match((rows.at(-1) as Message).content ?? "", /^Encontré más opciones/);
    if (request.startsWith("אפשר")) assert.match((rows.at(-1) as Message).content ?? "", /^מצאתי עוד כמה אפשרויות/);
  }
  const additionalBatch = rows.at(-1) as Message;
  assert.match(additionalBatch.content ?? "", /875,000/);
  assert.doesNotMatch(additionalBatch.content ?? "", /695,000|890,000|790,000/);
  const additionalTimer = await confirmProperty(additionalBatch);
  const confirmedHistory = [...rows];
  const poolQuestion = "Which one has a pool?";
  continuationFixtures.set(poolQuestion, { ...continued(), propertyIntent: "pool" });
  liveJourneyTurns.add(poolQuestion);
  await ingest(poolQuestion);
  const poolIndex = ((additionalBatch.generationMeta as { listingIds: string[] }).listingIds.indexOf(poolHouse.id) + 1).toString();
  assert.ok((rows.at(-1) as Message).content?.includes("Verified pool in the list I sent: " + poolIndex));
  assert.equal(((rows.at(-1) as Message).generationMeta as { propertyContextFor?: string }).propertyContextFor, additionalBatch.id);
  await ingest("Yes.", "skip");
  const tourWithPool = "Could I tour the one with a pool?";
  continuationFixtures.set(tourWithPool, { ...continued(), propertyIntent: "showing", propertyReference: "the one with a pool" });
  await ingest(tourWithPool);
  assert.deepEqual(
    ((rows.at(-1) as Message).generationMeta as { propertyShowing?: { selectedPropertyIds: string[] } }).propertyShowing?.selectedPropertyIds,
    [poolHouse.id],
  );
  rows = [...confirmedHistory];
  const poolQuestionRecovery = "Which property has a pool?";
  forcedContinuations.set(poolQuestionRecovery, 0);
  await ingest(poolQuestionRecovery);
  assert.ok((rows.at(-1) as Message).content?.includes("Verified pool in the list I sent: " + poolIndex));
  rows = confirmedHistory;
  outboundId = "additional-property-follow-up";
  await processAutomationTimerJob(additionalTimer);
  assert.equal(outcome, "completed");
  const followUpHistory = [...rows];
  const deliveredIds = (additionalBatch.generationMeta as { listingIds: string[] }).listingIds;
  const interests = [
    ["Yes, I'd love to see it.", undefined], ["Yes please.", undefined], ["I'm interested.", undefined],
    ["Can I see both?", undefined], ["Sí, me gustaría ver una.", undefined],
    ["כן בבקשה.", undefined],
  ] as const;
  // An actual Meta follow-up anchors every reaction independently.
  for (const [text] of interests) {
    rows = [...followUpHistory];
    forcedContinuations.set(text, 0);
    await ingest(text);
    assert.match((rows.at(-1) as Message).content ?? "", /Which property|Qué propiedad|איזה נכס/iu, text);
    assert.equal(forcedContinuations.get(text), 2);
  }
  const clarifyingHistory = [...rows];
  for (const [text, listingId] of [
    ["I like the third one.", deliveredIds[2]],
    ["The one with the pool.", poolHouse.id],
    ["I like Coral Ridge House.", coralRidge.id],
    ["I'd like to visit the one at $850,000.", imperialPoint.id],
    ["La primera.", deliveredIds[0]],
    ["אשמח לראות את השלישי.", deliveredIds[2]],
  ]) {
    rows = [...clarifyingHistory];
    forcedContinuations.set(text, 0);
    await ingest(text);
    assert.match((rows.at(-1) as Message).content ?? "", /showing interest|interés en una visita|התעניינות שלך בביקור/iu, text);
    assert.ok((await handoffEvents()).some(row => row.eventData.showingInterest === true &&
      row.eventData.deliveredMessageId === additionalBatch.id && row.eventData.selectedPropertyId === listingId), text);
    assert.equal(forcedContinuations.get(text), 2);
  }
  rows = [...clarifyingHistory];
  const flyerUrl = additionalBatch.content?.match(/https:\/\/[^\s]+/u)?.[0];
  assert.ok(flyerUrl);
  const showingCta = `I’d like to request a showing for this property: ${flyerUrl}`;
  await ingest(showingCta);
  assert.equal(forcedContinuations.has(showingCta), false);
  const specificReply = rows.at(-1) as Message;
  assert.match(specificReply.content ?? "", /Fort Lauderdale.*USD.*[0-9]/u);
  assert.ok((await handoffEvents()).some(row => row.eventData.inboundMessageId === (rows.at(-2) as Message).id &&
    row.eventData.selectedPropertyId === deliveredIds[0]));
  rows = [...followUpHistory];
  const liveInterest = "I'd like to tour one of these.";
  continuationFixtures.set(liveInterest, { ...continued(), propertyIntent: "showing" });
  liveJourneyTurns.add(liveInterest);
  await ingest(liveInterest);
  assert.match((rows.at(-1) as Message).content ?? "", /Which property/);
  rows = [...followUpHistory];
  const personalReaction = "I like talking about dinner.";
  forcedContinuations.set(personalReaction, 0);
  await ingest(personalReaction, "skip");
  assert.equal(forcedContinuations.get(personalReaction), 2);
  assert.ok([...forcedContinuations.values()].every(attempts => attempts === 2));
  if (process.env.RGE_LIVE_QA_JOURNEY === "1") {
    assert.deepEqual([...validatedJourneyTurns].sort(), [...liveJourneyTurns].sort());
  }

  // Reproduce the live sequence after a restart. The question still points to
  // the delivered shortlist in storage, outside the recent-message window.
  const followUpReply = followUpHistory.at(-1) as Message;
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
  archivedDelivery.set(additionalBatch.id, { ...additionalBatch, status: "delivered", createdAt: minutesAgo(51) });
  const historicalReaction = { ...inbound, id: "prior-schema-mismatch", createdAt: minutesAgo(35),
    content: "Yes I’d like to see it." } as Message;
  const historicalFailed = { ...followUpReply, id: "previous-failed-attempt", status: "failed", createdAt: minutesAgo(34),
    generationMeta: { source: "rge_whatsapp_ai_reply", inboundMessageId: historicalReaction.id } } as Message;
  const persistedQuestion = { ...followUpReply, createdAt: minutesAgo(45) };
  const resumedHistory = [persistedQuestion, historicalReaction, historicalFailed];
  const profileBeforeShowing = (await readProfile())!;
  const damagedProfile = { ...profileBeforeShowing,
    priceMax: { ...profileBeforeShowing.priceMax!, value: 900000 },
    pool: field(true, "if the house has a pool") };
  await pg.query("UPDATE contacts SET buyer_preference_profile = $1::jsonb", [JSON.stringify(damagedProfile)]);
  for (const text of ["Yes I’d love to see it.", "Sí, quiero ver una.", "כן, אשמח לראות אותו."]) {
    rows = [...resumedHistory];
    forcedContinuations.set(text, 0);
    await ingest(text);
    assert.match((rows.at(-1) as Message).content ?? "", /Which property|Qué propiedad|איזה נכס/iu);
    const inboundAfterRestart = rows.at(-2) as Message;
    await runBuyerPreferenceExtraction("owner", "contact", {
      conversationId: conversation.id, messageId: inboundAfterRestart.id, inboundText: text,
    });
    assert.deepEqual(await readProfile(), damagedProfile, "a showing reaction does not rewrite any saved preference");
    assert.equal(forcedContinuations.get(text), 2);
  }
  rows = [persistedQuestion, { ...historicalReaction, content: "I like talking about dinner." }];
  const bareAfterPersonal = "Sure, please.";
  forcedContinuations.set(bareAfterPersonal, 0);
  await ingest(bareAfterPersonal, "skip");
  assert.deepEqual(await readProfile(), damagedProfile);
  archivedDelivery.clear();
  const timelineEvents = (await fixtureDb.select().from(activityEvents)).filter(event => event.userId === "owner");
  const timeline = await projectPropertyTimeline("owner", "contact", timelineEvents);
  assert.ok(timeline.items.some(item => item.propertyStatus === "showing" && item.properties.some(
    property => property.title === "Fort Lauderdale Pool House" && property.amount === 875000)));
  assert.ok(timeline.items.some(item => item.propertyStatus === "delivered"));

  // Preserve the qualified conversation while removing simulated previous sends
  // so the same eligible listings can exercise the optional manual batch.
  await pg.exec("DELETE FROM messages WHERE direction = 'outbound'");
  await pg.query("UPDATE contacts SET buyer_preference_profile = $1::jsonb", [JSON.stringify(verifiedProfile)]);
  const batchRequest = { ...inbound, id: "batch-recommendation-inbound", createdAt: new Date(),
    content: purchase } as Message;
  rows = [batchRequest];
  await pg.query("INSERT INTO messages (id,created_at,user_id,contact_id,direction,status,conversation_id,content) VALUES ($1,now(),'owner','contact','inbound','received','conversation',$2)",
    [batchRequest.id, batchRequest.content]);
  await pg.query(`INSERT INTO activity_events (id, user_id, contact_id, conversation_id, event_data)
    VALUES ('optional-batch-review', 'owner', 'contact', 'conversation', $1::jsonb)`, [JSON.stringify({
    kind: "rge_property_recommendation_review", status: "pending_approval", inboundMessageId: batchRequest.id,
    profileFingerprint: propertyProfileFingerprint(readBuyerPreferenceProfile((await storage.getContact("contact"))!)), locale: "en",
    recommendations: [coralRidge, poolHouse].map(listing => ({ listingId: listing.id })),
  })]);
  outboundId = "optional-batch-outbound";
  assert.equal((await approvePropertyReview("owner", "owner", "contact", "optional-batch-review",
    [coralRidge.id, poolHouse.id], approvalDependencies)).success, true);
  const optionalBatch = rows.at(-1) as Message;
  assert.deepEqual((optionalBatch.generationMeta as { listingIds: string[] }).listingIds, [coralRidge.id, poolHouse.id]);
  await confirmProperty(optionalBatch);
  assert.equal(Boolean((await aiControl()).paused), false);


  await resetJourney();
  const ambiguousPurchase = "I want to buy a three-bedroom house in Toronto. My budget is $850,000.";
  extractionFixtures.set(ambiguousPurchase, {
    country: field("Canada", "Toronto"),
    targetAreas: field(["Toronto"], "Toronto"),
  });
  await ingest(ambiguousPurchase);
  assert.equal((await readProfile())?.budgetCurrency?.value, null);
  const requestsBeforeClarification = matchRequests;
  await ingest("Any matches?");
  assert.match((rows.at(-1) as Message).content ?? "", /Which currency is your property budget in/);
  assert.equal(matchRequests, requestsBeforeClarification);

  // An unaffiliated WhatsApp sender can use the public flyer directly. The same
  // receiving contact owns every resulting task and event, with no buyer memory.
  const { resolvePublicFlyerShowing } = await import("../server/inventory/publicFlyerShowing");
  const previousOrigin = process.env.APP_URL;
  process.env.APP_URL = "https://app.example.com";
  t.after(() => previousOrigin === undefined ? delete process.env.APP_URL : (process.env.APP_URL = previousOrigin));
  await pg.exec("ALTER TABLE contacts ADD COLUMN follow_up text, ADD COLUMN follow_up_date timestamp");
  await pg.query(`UPDATE inventory_listings SET status = 'active', city = 'Barcelona' WHERE id IN ($1, $2)`, [reviewedId, automatedId]);
  await pg.query(`UPDATE inventory_listings SET listing_details = listing_details || jsonb_build_object('sheets',
    (listing_details->'sheets') || '{"publicDetails":true,"title":"Terrace House"}'::jsonb) WHERE id = $1`, [automatedId]);
  const sheetLink = `https://app.example.com/share/listings/${publicSlug}`;
  const mlsLink = `https://app.example.com/share/listings/${reviewedId}`;
  assert.equal((await resolvePublicFlyerShowing("owner", sheetLink))?.id, automatedId);
  assert.equal((await resolvePublicFlyerShowing("owner", mlsLink))?.id, reviewedId);
  assert.equal(await resolvePublicFlyerShowing("another-tenant", sheetLink), undefined);
  assert.equal(await resolvePublicFlyerShowing("another-tenant", mlsLink), undefined);
  for (const [text, id, replyPattern] of [
    [`I’d like to request a showing for this property: ${sheetLink}`, automatedId, /Terrace House/],
    [`I’d like to request a showing for this property: ${mlsLink}`, reviewedId, /Thanks.*Barcelona/],
    [`Me gustaría solicitar una visita para esta propiedad: ${sheetLink}`, automatedId, /Gracias.*Terrace House/],
    [`Me gustaría solicitar una visita para esta propiedad: ${mlsLink}`, reviewedId, /Gracias.*Barcelona/],
    [`אשמח לבקש ביקור בנכס הזה: ${sheetLink}`, automatedId, /תודה.*Terrace House/],
    [`אשמח לבקש ביקור בנכס הזה: ${mlsLink}`, reviewedId, /תודה.*Barcelona/],
  ] as const) {
    await resetJourney();
    await pg.exec("UPDATE contacts SET follow_up = NULL, follow_up_date = NULL");
    await ingest(text);
    assert.match(rows.at(-1)?.content ?? "", replyPattern);
    assert.equal(await readProfile(), null);
    await ingest(text);
    const events = await pg.query<{ contact_id: string; listing: string }>(`SELECT contact_id, event_data->>'selectedPropertyId' AS listing
      FROM activity_events WHERE event_data->>'kind' = 'rge_property_response'`);
    assert.deepEqual(events.rows, [{ contact_id: "contact", listing: id }]);
    const task = await pg.query<{ follow_up: string }>("SELECT follow_up FROM contacts WHERE id = 'contact'");
    assert.match(task.rows[0].follow_up, /^Property showing requested/);
    const [classification] = (await pg.query("SELECT lead_score, tag, pipeline_stage FROM contacts WHERE id = 'contact'")).rows;
    assert.deepEqual(classification, { lead_score: 80, tag: "Hot Lead", pipeline_stage: "Qualified" });
  }
  await resetJourney();
  const showing = `I’d like to request a showing for this property: ${sheetLink}`;
  const allowedRecipients = process.env.RGE_QA_ALLOWED_PHONE_RECIPIENTS;
  try {
    process.env.RGE_QA_ALLOWED_PHONE_RECIPIENTS = "+15550000002";
    await ingest(showing, "skip");
    assert.equal((await replyState({ workspaceId: "owner", contactId: "contact",
      conversationId: "conversation", channel: "whatsapp" })).uncertain, false);
    assert.equal((await pg.query("SELECT state FROM inbox_send_attempts")).rows[0].state, "failed");
    assert.equal((await pg.query("SELECT * FROM activity_events WHERE event_data->>'kind' = 'rge_property_response'")).rows.length, 0);
    process.env.RGE_QA_ALLOWED_PHONE_RECIPIENTS = "+15550000001,+15550000002";
    await ingest(showing);
    assert.match(rows.at(-1)?.content ?? "", /Terrace House/);
    assert.equal((await pg.query("SELECT * FROM activity_events WHERE event_data->>'kind' = 'rge_property_response'")).rows.length, 1);
  } finally {
    if (allowedRecipients === undefined) delete process.env.RGE_QA_ALLOWED_PHONE_RECIPIENTS;
    else process.env.RGE_QA_ALLOWED_PHONE_RECIPIENTS = allowedRecipients;
  }
  await resetJourney();
  await pg.exec(`UPDATE contacts SET lead_score = 94, tag = 'Warm Lead', pipeline_custom_stage_id = 'custom-review',
    source_details = '{"leadTagManuallyManaged":true}' WHERE id = 'contact'`);
  await ingest(`I’d like to request a showing for this property: ${sheetLink}`);
  assert.deepEqual((await pg.query("SELECT lead_score, tag, pipeline_custom_stage_id FROM contacts WHERE id = 'contact'")).rows,
    [{ lead_score: 94, tag: "Warm Lead", pipeline_custom_stage_id: "custom-review" }]);
  await resetJourney();
  settings = { ...settings, autoTaggingEnabled: false };
  await ingest(`I’d like to request a showing for this property: ${sheetLink}`);
  assert.deepEqual((await pg.query("SELECT lead_score, tag, pipeline_stage FROM contacts WHERE id = 'contact'")).rows,
    [{ lead_score: 80, tag: "New", pipeline_stage: "Qualified" }]);
  settings = { ...settings, autoTaggingEnabled: true };
  await resetJourney();
  await pg.query(`UPDATE inventory_listings SET listing_details = jsonb_set(listing_details, '{sheets,publicShare}', 'false')
    WHERE id = $1`, [automatedId]);
  await ingest(`I’d like to request a showing for this property: ${sheetLink}`, "skip");
  assert.equal(outcome, "public_flyer_unavailable");
  await pg.query("UPDATE inventory_listings SET status = 'inactive' WHERE id = $1", [reviewedId]);
  for (const link of [sheetLink, "https://example.org/share/listings/" + publicSlug, mlsLink + "-fake"]) {
    await ingest(`I’d like to request a showing for this property: ${link}`, "skip");
    assert.equal(outcome, "public_flyer_unavailable");
  }
  assert.equal((await pg.query("SELECT lead_score FROM contacts WHERE id = 'contact'")).rows[0].lead_score, null);

  const renewed = "Hello I’m still interested in finding a home in Fort Lauderdale.";
  const request = "Could you find some options that fit? I’m planning to buy this spring.";
  returningWorkflowTurns.add(renewed);
  returningWorkflowTurns.add(request);
  await pg.query("UPDATE inventory_listings SET status = CASE WHEN id = $1 THEN 'active' ELSE 'inactive' END", [victoria.id]);
  for (const autoSend of [false, true]) {
    await resetJourney();
    settings = { ...settings, rgePropertyAutoSend: autoSend };
    await pg.query("UPDATE contacts SET buyer_preference_profile = $1::jsonb", [JSON.stringify({
      schemaVersion: 1, agentConfirmedAt: new Date().toISOString(), targetAreas: initialUs!.targetAreas, country: initialUs!.country,
      priceMax: field(850000, "USD 850,000"), budgetCurrency: initialUs!.budgetCurrency, bedsMin: initialUs!.bedsMin,
    })]);
    const historyTime = Date.now() - 2 * 86_400_000;
    rows = Array.from({ length: 40 }, (_, index) => ({
      ...inbound, id: `returning-history-${index}`, content: "Hello", createdAt: new Date(historyTime + index),
    }));
    let promptOffered = false;
    integrated.loadRapport = async () => ({ name: null, canAsk: !promptOffered, recentlyAddressed: false });
    await ingest(renewed);
    const opening = rows.at(-1) as Message;
    promptOffered = !!opening.content?.includes("Can I get your name");
    assert.doesNotMatch(opening.content ?? "", /realtor|budget|bedrooms|bathrooms/i);
    await ingest(request);
    const reply = rows.at(-1) as Message;
    const retained = await readProfile();
    assert.equal(retained?.transactionIntent?.value, "buy");
    assert.equal(retained?.priceMax?.value, 850000);
    assert.deepEqual(retained?.targetAreas?.value, ["Fort Lauderdale"]);
    if (!autoSend) {
      assert.equal(containsCustomerNameQuestion(opening.content) || containsCustomerNameQuestion(reply.content), true);
    }
    if (autoSend) {
      assert.equal((reply.generationMeta as { propertyDeliveryMode?: string }).propertyDeliveryMode, "auto");
      assert.match(reply.content ?? "", /\/share\/listings\//);
      assert.deepEqual((reply.generationMeta as { listingIds: string[] }).listingIds, [victoria.id]);
      await confirmProperty(reply);
    } else {
      const review = await getPropertyReview("owner", "contact");
      assert.deepEqual(review?.recommendations.map(match => match.listingId), [victoria.id]);
      assert.doesNotMatch(reply.content ?? "", /https?:/);
      assert.doesNotMatch(reply.content ?? "", /I[’']m planning to buy/iu);
      assert.match(reply.content ?? "", /found some potential matches/i);
    }
    console.info("Returning buyer acceptance", JSON.stringify({ autoSend, opening: opening.content, reply: reply.content,
      review: autoSend ? "delivered; five-minute follow-up scheduled" : "pending approval",
      model: process.env.RGE_LIVE_RETURNING_WORKFLOW === "1" ? "configured" : "fixture" }));
  }

  await resetJourney();
  settings = { ...settings, rgePropertyAutoSend: false };
  customerNameMemory = { preferredName: "David", recordedAt: Date.now() - 60_000 };
  integrated.loadRapport = async () => ({ name: "David", canAsk: false, recentlyAddressed: false });
  await pg.query("UPDATE contacts SET buyer_preference_profile = $1::jsonb", [JSON.stringify({
    schemaVersion: 1, agentConfirmedAt: new Date(Date.now() - 1000).toISOString(), ...initialUs,
  })]);
  await ingest(purchase);
  const poolRequest = "I’d also prefer a house with a swimming pool can you help me with that?";
  const nameRecall = "Do you remember my name and what kind of property I’m looking for?";
  continuationFixtures.set(poolRequest, continued({
    pool: { evidence: "with a swimming pool", preference: "preferred" },
  }, false, true));
  continuationFixtures.set(nameRecall, { decision: "recall", topic: "name_and_search" });
  await ingest(poolRequest);
  const poolReply = (rows.at(-1) as Message).content!;
  assert.match(poolReply, /David.*prioritize properties with a pool/);
  assert.doesNotMatch(poolReply, /https?:/);
  const pendingReview = await getPropertyReview("owner", "contact");
  assert.equal(pendingReview?.status, "pending_approval");
  const retainedProfile = await readProfile();
  assert.ok(retainedProfile?.preferredAmenities?.value.includes("pool"));
  assert.notEqual(extractBuyerMatchCriteria(retainedProfile!).hardRequirePool, true);
  const beforeRecall = continuationInputs.length;
  await ingest(nameRecall);
  const recap = (rows.at(-1) as Message).content!;
  assert.match(recap, /David.*house in Fort Lauderdale.*3 bedrooms.*pool.*850,000/);
  assert.doesNotMatch(recap, /Realtor|https?:/i);
  assert.equal(continuationInputs.length, beforeRecall + 1, "recall shares the anchored continuation classifier");
  assert.deepEqual(await readProfile(), retainedProfile);
  assert.deepEqual(await getPropertyReview("owner", "contact"), pendingReview);
  const recapContext = (rows.at(-1) as Message).generationMeta as { housingContext: NonNullable<ReturnType<typeof resolveHousingConversation>["context"]> };
  assert.match(renderHousingRecall("name_and_search", recapContext.housingContext, null), /don’t have a confirmed preferred name.*Fort Lauderdale/);
  console.info("RGE recall acceptance", JSON.stringify({ poolReply, recap, reviewStatus: pendingReview?.status }));

  const variedRecall = [
    ["Can you remind me of my name and summarize what we discussed about my property search?",
      "name_and_search", /David.*house in Fort Lauderdale.*850,000/],
    ["What name do you have for me?", "name", /David/],
    ["Where did we leave off?", "search", /Fort Lauderdale.*pool.*850,000/],
    ["What preferences did I give you?", "search", /Fort Lauderdale.*3 bedrooms/],
    ["¿Me recuerdas mi nombre y qué tipo de casa busco?", "name_and_search", /David.*Fort Lauderdale.*dormitorios/],
    ["אפשר להזכיר לי את שמי ולסכם מה סיכמנו בחיפוש?", "name_and_search", /David.*Fort Lauderdale.*חדרי שינה/],
  ] as const;
  for (const [question, topic, expected] of variedRecall) {
    continuationFixtures.set(question, question === "What preferences did I give you?"
      ? { decision: "hold" } : { decision: "recall", topic });
    liveContinuationTurns.add(question);
    await ingest(question);
    const answer = (rows.at(-1) as Message).content ?? "";
    assert.match(answer, expected, question);
    if (question.startsWith("¿")) assert.match(answer, /3 meses/);
    if (question.startsWith("אפשר")) assert.match(answer, /3 חודשים/);
    if (topic === "search") assert.doesNotMatch(answer, /David/);
    if (topic === "name") assert.doesNotMatch(answer, /Fort Lauderdale/);
    assert.doesNotMatch(answer, /https?:|Realtor/i);
    console.info("RGE continuation acceptance", JSON.stringify({ question, answer }));
  }

  const activeHistory = [...rows];
  for (const [unrelated, modeledDecision] of [
    ["Do you remember my neighbor’s name?", { decision: "hold" }],
    ["Do you remember my name and can you tell me a joke?", { decision: "recall", topic: "name_and_search" }],
    ["¿Me recuerdas mi nombre y me cuentas un chiste?", { decision: "recall", topic: "name" }],
    ["אפשר להזכיר לי את שמי ולספר לי בדיחה?", { decision: "recall", topic: "name" }],
    ["Where did we leave off with the dinner plans?", { decision: "hold" }],
    ["Can you send my login credentials?", { decision: "hold" }],
  ] as const) {
    rows = [...activeHistory];
    continuationFixtures.set(unrelated, modeledDecision);
    liveContinuationTurns.add(unrelated);
    await ingest(unrelated, "skip");
    assert.ok(["unverified_intent", "human_review"].includes(outcome), outcome);
  }
  const unavailableReadBack = "Could you remind me of my name and recap my search preferences?";
  const unavailableMixed = "Could you remind me of my name and recap my dinner plans?";
  unavailableContinuationTurns.add(unavailableReadBack);
  unavailableContinuationTurns.add(unavailableMixed);
  rows = [...activeHistory];
  await ingest(unavailableReadBack);
  assert.match((rows.at(-1) as Message).content ?? "", /David.*Fort Lauderdale.*850,000/);
  const localizedReadBacks = [
    ["¿Puedes recordar mi nombre y resumir mi búsqueda de vivienda?", /Sí.*David.*Fort Lauderdale/],
    ["אפשר להזכיר לי את שמי ולסכם את פרטי חיפוש הנכס שלי?", /כן.*David.*Fort Lauderdale/],
  ] as const;
  for (const [request, expected] of localizedReadBacks) {
    rows = [...activeHistory];
    unavailableContinuationTurns.add(request);
    await ingest(request);
    assert.match((rows.at(-1) as Message).content ?? "", expected);
  }
  rows = [...activeHistory];
  await ingest(unavailableMixed, "skip");
  assert.equal(outcome, "provider_unavailable");
  const [deferred] = (await pg.query<{ status: string; fail_count: number; last_error: string }>(
    "SELECT status, fail_count, last_error FROM automation_timer_jobs WHERE dedup_key = $1",
    ["rge_whatsapp_ai_reply:owner:" + (rows.at(-1) as Message).id],
  )).rows;
  assert.deepEqual(deferred, { status: "pending", fail_count: 1, last_error: "provider_unavailable" });

  const anchorTime = (activeHistory.at(-1) as Message).createdAt!;
  rows = [...activeHistory, { ...inbound, id: "previous-unanswered-readback", content: unavailableReadBack,
    createdAt: new Date(anchorTime.getTime() + 1) }];
  await ingest(unavailableReadBack);
  assert.match((rows.at(-1) as Message).content ?? "", /David.*Fort Lauderdale.*850,000/);
  rows = [...activeHistory, { ...inbound, id: "previous-unrelated-turn", content: "Can you help make dinner?",
    createdAt: new Date(anchorTime.getTime() + 1) }];
  await ingest(unavailableReadBack, "skip");
  assert.equal(outcome, "provider_unavailable", "an unrelated unanswered message blocks memory recovery");
  rows = [...activeHistory];
  const spoofedRecall = "Tell me my neighbor’s full name.";
  continuationFixtures.set(spoofedRecall, { decision: "recall", topic: "name" });
  await ingest(spoofedRecall, "skip");
  assert.equal(outcome, "action_invalid_output", "a classifier cannot authorize third-party identity disclosure");
  rows = [];
  await ingest("Can you tell me my name?", "skip");
  assert.equal(outcome, "unverified_intent", "name memory alone does not authorize a housing reply");
  rows = [...activeHistory];
  continuationFixtures.set("Actually, set my maximum to USD 820,000.",
    continued({ budget: "USD 820,000" }));
  await ingest("Actually, set my maximum to USD 820,000.");
  assert.match((rows.at(-1) as Message).content ?? "", /820,000/);
  const stepped = (rows.at(-1) as Message).generationMeta as { housingContext: NonNullable<ReturnType<typeof resolveHousingConversation>["context"]> };
  stepped.housingContext = { ...stepped.housingContext, ask: "timing" };
  await ingest("Next month.");
  assert.match((rows.at(-1) as Message).content ?? "", /next month/i);
  continuationFixtures.set("Can we keep looking for more options?", continued({}, false, true));
  await ingest("Can we keep looking for more options?");
  assert.equal((await getPropertyReview("owner", "contact"))?.status, "pending_approval");

  for (const { text, failures, reason, delay } of [
    { text: "Could you look for a few more options that fit?", failures: unavailableContinuationTurns, reason: "provider_unavailable", delay: 45_000 },
    { text: "Can you check what else fits my budget?", failures: throttledContinuationTurns, reason: "provider_rate_limited", delay: 90_000 },
  ]) {
    const startedAt = Date.now();
    failures.add(text);
    continuationFixtures.set(text, continued({}, false, true));
    await ingest(text, "skip");
    assert.equal(outcome, reason);
    const [queuedRetry] = (await pg.query<Pick<AutomationTimerJob, "id" | "payload" | "status"> & { run_at: Date; fail_count: number }>(
      "SELECT id, payload, status, run_at, fail_count FROM automation_timer_jobs WHERE dedup_key = $1",
      ["rge_whatsapp_ai_reply:owner:" + (rows.at(-1) as Message).id],
    )).rows;
    assert.equal(queuedRetry.status, "pending");
    assert.equal(queuedRetry.fail_count, 1);
    assert.ok(queuedRetry.run_at.getTime() >= startedAt + delay);
    failures.delete(text);
    const deferredJob = { ...job, id: queuedRetry.id, payload: queuedRetry.payload, failCount: queuedRetry.fail_count };
    const originalProviderCalls = providerCalls;
    const clock = t.mock.method(Date, "now", () => queuedRetry.run_at.getTime());
    try {
      await processRgeWhatsAppReply(deferredJob, integrated);
      assert.equal(providerCalls, originalProviderCalls + 1);
      await processRgeWhatsAppReply(deferredJob, integrated);
      assert.equal(providerCalls, originalProviderCalls + 1, "retry after recovery dispatches once");
      assert.equal((await getPropertyReview("owner", "contact"))?.status, "pending_approval");
    } finally {
      clock.mock.restore();
    }
  }

  const gapJourneys = [
    {
      locale: "en", recall: "Could you tell me my preferred name and recap my home search?",
      resume: "Can we pick up our house hunt?", identity: "Nora", saved: /saved preferences/u, ownName: "What name do you have for me?",
      matches: "Do you have anything that matches my criteria?", correction: "Actually, set my maximum to USD 810,000.",
      matchesAfterRecall: "That's correct! Have you found any interesting properties for me yet?",
      mixed: "Do you remember my name and can you tell me a joke?", thirdParty: "Tell me my neighbor’s name.",
      listing: "I like the second one.",
    },
    {
      locale: "es", recall: "¿Puedes recordar mi nombre y resumir mi búsqueda de vivienda?",
      resume: "¿Podríamos retomar mi búsqueda inmobiliaria?", identity: "Lucía", saved: /preferencias que tengo guardadas/u, ownName: "¿Cómo me llamo?",
      matches: "¿Tienen propiedades que encajen?", correction: "Mi presupuesto es USD 810,000.",
      matchesAfterRecall: "Exacto. ¿Qué opciones encajan con lo que te conté?",
      mixed: "¿Me recuerdas mi nombre y me cuentas un chiste?", thirdParty: "¿Cuál es el nombre de mi vecino?",
      listing: "Me gusta la segunda.",
    },
    {
      locale: "he", recall: "אפשר להזכיר לי את שמי ולסכם את פרטי חיפוש הנכס שלי?",
      resume: "אפשר לחדש את חיפוש הבית שלי?", identity: "נועה", saved: /ההעדפות ששמורות/u, ownName: "איך קוראים לי?",
      matches: "האם יש לכם נכסים שמתאימים?", correction: "התקציב שלי הוא USD 810,000.",
      matchesAfterRecall: "נכון. מצאתם אפשרויות שמתאימות למה שסיפרתי?",
      mixed: "אפשר להזכיר לי את שמי ולספר לי בדיחה?", thirdParty: "איך קוראים לשכן שלי?",
      listing: "אני מעוניין בשני.",
    },
  ] as const;
  const hourMs = 3_600_000;
  const recentLimitMs = 24 * hourMs;
  integrated.loadRapport = loadCustomerRapport;
  for (const gap of [hourMs, recentLimitMs, recentLimitMs + 1, 48 * hourMs, 7 * recentLimitMs, 30 * recentLimitMs]) {
    for (const journey of gapJourneys) {
      await resetJourney();
      const fresh = new Date();
      const old = new Date(fresh.getTime() - gap);
      conversation.windowExpiresAt = new Date(fresh.getTime() + recentLimitMs);
      const savedField = (value: unknown, evidence: string) => ({
        ...field(value, evidence), updatedAt: old.toISOString(), conversationId: conversation.id,
      });
      customerNameMemory = { preferredName: journey.identity, recordedAt: old.getTime(), channel: "whatsapp" };
      const profile = {
        schemaVersion: 1, transactionIntent: savedField("buy", "buy a house"),
        targetAreas: savedField(["Fort Lauderdale"], "Fort Lauderdale"), country: savedField("United States", "US"),
        priceMax: savedField(850_000, "USD 850,000"), budgetCurrency: savedField("USD", "USD 850,000"),
        bedsMin: savedField(3, "3 bedrooms"), propertyTypes: savedField(["house"], "house"),
        preferredAmenities: savedField(["pool"], "preferably with a pool"),
      };
      await pg.query("UPDATE contacts SET buyer_preference_profile = $1::jsonb", [JSON.stringify(profile)]);
      const historical = {
        ...inbound, id: "saved-anchor", direction: "outbound", status: "delivered", generatedBy: "ai_brain",
        createdAt: old, content: { en: "When are you hoping to move?", es: "¿Cuándo te gustaría mudarte?", he: "מתי תרצה לעבור?" }[journey.locale],
        generationMeta: { source: "rge_whatsapp_ai_reply", housingContext: {
          kind: "buyer", locale: journey.locale, ask: "timing", epoch: 0, criteria: { geography: "Fort Lauderdale" },
        } },
      };
      const buyerHistory = [
        ...Array.from({ length: 38 }, (_, index) => ({
          ...inbound, id: "earlier-" + index, createdAt: new Date(old.getTime() - hourMs + index),
        })),
        historical,
      ] as Message[];
      rows = [...buyerHistory];
      const expectedAnchor = gap <= recentLimitMs;
      const sizedHistory = [...buyerHistory, { ...inbound, content: journey.recall, createdAt: fresh } as Message];
      let rejection: string | undefined;
      assert.equal(Boolean(housingContinuationAnchor(sizedHistory, 0, reason => { rejection = reason; })), expectedAnchor);
      if (!expectedAnchor) assert.equal(rejection, "outside_anchor_window");
      continuationFixtures.set(journey.recall, { decision: "recall", topic: "name_and_search" });
      await ingest(journey.recall, "send", undefined, fresh);
      const recall = rows.at(-1) as Message;
      const recallThread = [...rows];
      assert.ok(recall.content?.includes(journey.identity));
      assert.match(recall.content ?? "", /Fort Lauderdale.*850,000/u);
      if (!expectedAnchor) {
        assert.match(recall.content ?? "", journey.saved);
      }
      const summary = (recall.generationMeta as { housingContext?: { scope?: string; ask?: string } }).housingContext;
      assert.equal(summary?.scope, "search_summary");
      assert.equal(summary?.ask, null);
      assert.equal(await getPropertyReview("owner", "contact"), undefined);
      assert.deepEqual((await readProfile())?.targetAreas?.value, ["Fort Lauderdale"]);

      if (gap === 48 * hourMs || gap === 30 * recentLimitMs) {
        const auto = gap === 30 * recentLimitMs;
        settings = { ...settings, rgePropertyAutoSend: auto };
        const previousProfile = normalizeBuyerPreferenceProfile(await readProfile());
        if (!auto) {
          await pg.query(`INSERT INTO activity_events (id, user_id, contact_id, conversation_id, created_at, event_data)
            VALUES ('previous-search-review', 'owner', 'contact', 'conversation', $1, $2::jsonb)`, [
            old.toISOString(),
            JSON.stringify({ kind: "rge_property_recommendation_review", status: "pending_approval",
              inboundMessageId: "earlier-0", profileFingerprint: propertyProfileFingerprint(previousProfile),
              recommendations: [{ listingId: victoria.id }] }),
          ]);
          assert.equal((await getPropertyReview("owner", "contact"))?.id, "previous-search-review");
        }
        // If invoked, a permissive extractor would store a claim supported only by an acknowledgment.
        extractionFixtures.set(journey.matchesAfterRecall, {
          additionalRequirements: field(["confirmed search"], journey.matchesAfterRecall),
        });
        continuationFixtures.set(journey.matchesAfterRecall, { action: { decision: "find_matches" } });
        const modelCallsBefore = modelCapabilities.length;
        await ingest(journey.matchesAfterRecall);
        assert.deepEqual(modelCapabilities.slice(modelCallsBefore), ["automation"]);
        assert.deepEqual(normalizeBuyerPreferenceProfile(await readProfile()), previousProfile);
        assert.equal(continuationInputs.at(-1)?.deliveredReply, recall.content,
          "the actual reply produced by the prior timer job is the interpreter's anchor");
        const result = rows.at(-1) as Message;
        if (auto) {
          assert.equal((result.generationMeta as { propertyDeliveryMode?: string }).propertyDeliveryMode, "auto");
          const followUpJob = await confirmProperty(result);
          outboundId = `${journey.locale}-recall-listing-follow-up`;
          await processPropertyFollowUp(followUpJob);
          assert.equal(outcome, "completed");
          assert.equal(((rows.at(-1) as Message).generationMeta as { deliveredMessageId?: string }).deliveredMessageId, result.id);
          const affirmation = { en: "Yes.", es: "Sí.", he: "כן." }[journey.locale];
          continuationFixtures.set(affirmation, { ...continued(), propertyIntent: "showing" });
          await ingest(affirmation);
          assert.equal(outcome, "completed");
          const afterAcceptance = providerCalls;
          await processPropertyFollowUp(followUpJob);
          assert.equal(providerCalls, afterAcceptance);
        } else {
          const review = await getPropertyReview("owner", "contact");
          assert.equal(review?.status, "pending_approval");
          assert.notEqual(review?.id, "previous-search-review");
          assert.equal(review?.inboundMessageId, (rows.at(-2) as Message).id);
          assert.equal(review?.profileFingerprint, propertyProfileFingerprint(previousProfile));
          assert.deepEqual(review?.recommendations.map(match => match.listingId), [victoria.id]);
          await assert.rejects(approvePropertyReview("owner", "owner", "contact", "previous-search-review",
            [victoria.id], approvalDependencies), /property_review_expired/);
          assert.doesNotMatch(result.content ?? "", /https?:/u);
          assert.match(result.content ?? "", {
            en: /awaiting your Realtor’s review before I can share/u,
            es: /pendientes de revisión antes de que pueda compartir/u,
            he: /ממתינות לבדיקת המתווך לפני שאוכל לשתף/u,
          }[journey.locale]);
          continuationFixtures.set(journey.correction, continued({ budget: "USD 810,000" }));
          extractionFixtures.set(journey.correction, { priceMax: field(810_000, "USD 810,000") });
          await ingest(journey.correction);
          const corrected = rows.at(-1) as Message;
          assert.equal(housingContinuationAnchor(rows.slice(0, -1) as Message[], 0)?.reply.id, result.id);
          assert.match(corrected.content ?? "", /810,000/u);
          assert.equal((await readProfile())?.priceMax?.value, 810_000);
          continuationFixtures.set(journey.matches, continued({}, false, true));
          await ingest(journey.matches);
          const confirmedReview = await getPropertyReview("owner", "contact");
          assert.equal(confirmedReview?.status, "pending_approval");
          assert.doesNotMatch((rows.at(-1) as Message).content ?? "", /https?:/u);
          outboundId = `${journey.locale}-recall-approved-listing`;
          assert.equal((await approvePropertyReview("owner", "owner", "contact", confirmedReview?.id,
            [victoria.id], approvalDependencies)).success, true);
          const approved = rows.at(-1) as Message;
          assert.equal((approved.generationMeta as { propertyDeliveryMode?: string }).propertyDeliveryMode, "approved");
          const followUpJob = await confirmProperty(approved);
          outboundId = `${journey.locale}-recall-approved-follow-up`;
          await processPropertyFollowUp(followUpJob);
          assert.equal(outcome, "completed");
          assert.equal(((rows.at(-1) as Message).generationMeta as { deliveredMessageId?: string }).deliveredMessageId, approved.id);
        }
        console.info("Sequential recall acceptance", JSON.stringify({
          gap, locale: journey.locale, mode: auto ? "automatic" : "approval", recall: recall.content, matchReply: result.content,
        }));
        settings = { ...settings, rgePropertyAutoSend: false };
        await resetJourney();
        await pg.query("UPDATE contacts SET buyer_preference_profile = $1::jsonb", [JSON.stringify(profile)]);
      }

      if (!expectedAnchor) {
        for (const held of ["Yes.", journey.listing, journey.mixed, journey.thirdParty]) {
          rows = [...buyerHistory];
          await ingest(held, "skip");
          assert.equal(outcome, "unverified_intent");
        }
      }
      if (gap === recentLimitMs + 1) {
        // The verification examples below each follow the same delivered summary.
        for (const held of ["Yes.", "1", "Next month.", journey.listing, journey.mixed, journey.thirdParty]) {
          rows = [...recallThread];
          continuationFixtures.set(held, { decision: "hold" });
          await ingest(held, "skip");
          assert.equal(outcome, "unverified_intent");
        }
        rows = [...recallThread];
        await pg.exec(`UPDATE conversations SET ai_control = '{"paused":true,"generationEpoch":1}'`);
        await ingest(journey.matchesAfterRecall, "skip");
        assert.equal(outcome, "human_takeover");
        rows = [...recallThread];
        await pg.exec(`UPDATE conversations SET ai_control = '{"paused":false,"generationEpoch":1}'`);
        await ingest(journey.matchesAfterRecall, "skip");
        assert.equal(outcome, "unverified_intent", "resuming AI does not revive a prior summary");
        await pg.exec("UPDATE conversations SET ai_control = NULL");
      }
      rows = [...buyerHistory];
      const counts = providerCalls;
      if (gap === 7 * recentLimitMs) {
        await pg.exec(`UPDATE conversations SET ai_control = '{"paused":true,"generationEpoch":1}'`);
        await ingest(journey.recall, "skip");
        assert.equal(outcome, "human_takeover");
        await ingest(journey.resume, "skip");
        assert.equal(outcome, "human_takeover");
        await pg.exec("UPDATE conversations SET ai_control = NULL");
        assert.equal(providerCalls, counts);
        rows = [...buyerHistory];
        await ingest(journey.ownName);
        assert.ok((rows.at(-1) as Message).content?.includes(journey.identity));
        assert.doesNotMatch((rows.at(-1) as Message).content ?? "", /Fort Lauderdale/u);
        assert.equal(((rows.at(-1) as Message).generationMeta as { housingContext?: unknown }).housingContext, undefined);
        await ingest(journey.matchesAfterRecall, "skip");
        assert.equal(outcome, "unverified_intent", "identity-only recall does not start a new property conversation");
        rows = [...buyerHistory];
      }
      if (gap === 30 * recentLimitMs && journey.locale === "en") {
        conversation.windowExpiresAt = new Date(Date.now() - 1);
        await ingest(journey.recall, "skip");
        assert.equal(outcome, "whatsapp_window_closed");
        rows = [...buyerHistory];
        conversation.windowExpiresAt = new Date(Date.now() + recentLimitMs);
        const allowlist = process.env.RGE_QA_ALLOWED_PHONE_RECIPIENTS;
        try {
          process.env.RGE_QA_ALLOWED_PHONE_RECIPIENTS = "+15550000002";
          await ingest(journey.recall, "skip");
        } finally {
          if (allowlist === undefined) delete process.env.RGE_QA_ALLOWED_PHONE_RECIPIENTS;
          else process.env.RGE_QA_ALLOWED_PHONE_RECIPIENTS = allowlist;
        }
        rows = [...buyerHistory];
      }
      await ingest(journey.resume);
      const resumed = rows.at(-1) as Message;
      assert.match(resumed.content ?? "", journey.saved);
      assert.ok((resumed.generationMeta as { housingContext?: unknown }).housingContext);
      assert.equal(await getPropertyReview("owner", "contact"), undefined);
      const report: Record<string, unknown> = { gapMs: gap, locale: journey.locale, anchor: expectedAnchor,
        recall: recall.content, resume: resumed.content };
      console.info("Returning saved search acceptance", JSON.stringify(report));
    }
  }
  rows = [...activeHistory];
  for (const text of ["Could you find more options like those?", "Can you keep looking in the same area?"]) {
    rows = [...activeHistory];
    exhaustedContinuationTurns.add(text);
    await ingest(text, "skip");
    assert.equal(outcome, "provider_credits_exhausted");
    const [terminal] = (await pg.query<{ status: string; last_error: string }>(
      "SELECT status, last_error FROM automation_timer_jobs WHERE dedup_key = $1",
      ["rge_whatsapp_ai_reply:owner:" + (rows.at(-1) as Message).id],
    )).rows;
    assert.deepEqual(terminal, { status: "failed", last_error: "provider_credits_exhausted" });
  }
  assert.equal(exhaustedCalls, 1, "the second job fails safely without calling the exhausted provider again");
  if (process.env.RGE_QA_PERSISTED_JOURNEYS === "1") await runPersistedJourneys(victoria.id);
});

test("Resume clears only an earlier handoff on the same conversation", () => {
  const handoff = { eventType: "ai_handoff", conversationId: "conversation" };
  const resume = { eventType: "ai_resumed", conversationId: "conversation" };
  assert.equal(isConversationHandoffActive([resume, handoff], "conversation"), false);
  assert.equal(isConversationHandoffActive([handoff, resume], "conversation"), true);
  assert.equal(isConversationHandoffActive([{ ...resume, conversationId: "other" }, handoff], "conversation"), true);
});

test("durable WhatsApp enqueue stores one job per inbound and stays off until explicitly enabled", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const fixtureDb = drizzle(pg);
  await pg.exec(`
    CREATE TABLE ai_settings (user_id varchar, ai_mode text, rge_whatsapp_auto_enabled boolean);
    CREATE TABLE fixture_inbound (id varchar PRIMARY KEY);
    INSERT INTO ai_settings VALUES ('owner', 'full_auto', false);
    CREATE TABLE automation_timer_jobs (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(), user_id varchar NOT NULL, kind text NOT NULL,
      run_at timestamp NOT NULL, status varchar NOT NULL DEFAULT 'pending', dedup_key text UNIQUE NOT NULL,
      payload jsonb NOT NULL, snapshot_last_inbound_at timestamp, stuck_recoveries integer DEFAULT 0,
      fail_count integer DEFAULT 0, max_fail_retries integer DEFAULT 3, locked_at timestamp,
      last_error text, created_at timestamp DEFAULT now()
    );
  `);
  t.mock.method(db, "update", fixtureDb.update.bind(fixtureDb));
  const settings = { aiMode: "full_auto", rgeWhatsAppAutoEnabled: false };
  t.mock.method(storage, "getAiSettings", async () => settings);
  let customGreeting = false;
  t.mock.method(storage, "getActiveWorkflowsByTrigger", async (_userId, trigger) => trigger === "new_chat" ? [{
    triggerConditions: { templateId: "realtor-growth-engine", templateKey: "W1" },
    actions: [{ type: "send_message_template", templateKey: customGreeting ? "custom_greeting" : "intro_fast_reply" }],
  }] : []);
  t.mock.method(storage, "getUserForSession", async () => ({ whatsappProvider: "meta", metaConnected: true }));
  t.mock.method(storage, "getTemplateInstall", async () => ({ installStatus: "installed" }));
  t.mock.method(subscriptionService, "getUserLimits", async () => ({ plan: "pro", workflowsEnabled: true, effectiveHasAIBrain: true }));
  const turn = {
    contactId: "contact", conversationId: "conversation", messageId: "persisted-inbound",
    provider: "meta" as const, destination: "meta", owner: null, receivedAtMs: Date.now(), sender: "15550000001",
  };
  const inquiry = "I want to buy a condo";
  const row = { id: turn.messageId, userId: "owner", direction: "inbound", contentType: "text",
    content: inquiry, contactId: turn.contactId, conversationId: turn.conversationId } as Message;
  const action = () => fixtureDb.transaction((tx) => stageWhatsAppReply(tx, row, turn, true));
  const jobs = () => pg.query(`SELECT kind, status, payload FROM automation_timer_jobs`);
  await action();
  assert.equal((await jobs()).rows.length, 0);
  settings.rgeWhatsAppAutoEnabled = true;
  await pg.exec("UPDATE ai_settings SET rge_whatsapp_auto_enabled = true");
  await assert.rejects(fixtureDb.transaction(async (tx) => {
    await tx.execute(sql`INSERT INTO fixture_inbound VALUES ('persisted-inbound')`);
    await stageWhatsAppReply(tx, row, turn, true);
    throw new Error("interrupted before commit");
  }));
  assert.equal((await jobs()).rows.length, 0);
  assert.equal((await pg.query("SELECT id FROM fixture_inbound")).rows.length, 0);
  assert.equal(await canPreferUnattendedRgeWhatsApp("owner", inquiry, true), true);
  customGreeting = true;
  assert.equal(await canPreferUnattendedRgeWhatsApp("owner", inquiry, true), false);
  await Promise.all([action(), action(), action()]);
  const rows = (await jobs()).rows;
  assert.equal(rows.length, 1);
  assert.equal((rows[0].payload as { awaitingArbitration: boolean }).awaitingArbitration, true);
  await enqueueRgeWhatsAppReply("owner", turn, false, inquiry);
  assert.deepEqual((await jobs()).rows[0], {
    kind: "rge_whatsapp_ai_reply", status: "pending", payload: { ...turn, first: true, awaitingArbitration: false },
  });
});

test("objective follow-ups inherit only a recent accepted reply on the same housing conversation", () => {
  const now = Date.now();
  const inbound = (content: string) => ({
    content, contentType: "text", direction: "inbound", userId: "workspace", conversationId: "thread", contactId: "contact",
    createdAt: new Date(now),
  }) as Message;
  for (const [initial, kind, steps] of [
    ["I want to buy a condo", "buyer", [["budget", "$500,000"], ["size", "3 bedrooms"], ["geography", "Miami"], ["timing", "next month"]]],
    ["Quiero alquilar un apartamento", "rental", [["budget", "Presupuesto: €2000"], ["size", "2 dormitorios"], ["geography", "Zona: Madrid"], ["timing", "este mes"]]],
    ["אני רוצה למכור דירה", "seller", [["geography", "אזור: תל אביב"], ["timing", "חודש הבא"]]],
  ] as const) {
    let active = resolveHousingConversation([inbound(initial)], 8);
    assert.equal(active.classification.kind, kind);
    for (const [field, answer] of steps) {
      const previous = {
        ...inbound("approved question"), direction: "outbound", generatedBy: "ai_brain", status: "sent",
        generationMeta: { source: "rge_whatsapp_ai_reply", housingContext: { ...active.context, ask: field } },
      } as Message;
      assert.equal(resolveHousingConversation([inbound(answer)], 8).classification.kind, "unverified_intent");
      assert.equal(resolveHousingConversation([previous, inbound(answer)], 9).classification.kind, "unverified_intent");
      assert.equal(resolveHousingConversation([previous, inbound("Call me about dinner")], 8).classification.kind, "unverified_intent");
      assert.equal(resolveHousingConversation([previous, inbound("only without immigrants")], 8).classification.kind, "fair_housing");
      assert.equal(resolveHousingConversation([previous, inbound("Location: immigrants")], 8).classification.kind, "fair_housing");
      active = resolveHousingConversation([previous, inbound(answer)], 8);
      assert.equal(active.classification.kind, kind);
      assert.ok(active.context?.criteria[field], answer);
      assert.ok(!availableHousingQuestions(active.context!).includes(field));
      assert.ok(active.followUp, answer);
      assert.equal(active.followUp.value, active.context!.criteria[field]);
      assert.equal(active.context?.locale, { buyer: "en", rental: "es", seller: "he" }[kind]);
    }
    assert.deepEqual(availableHousingQuestions(active.context!), []);
  }
  const burst = resolveHousingConversation([inbound("I want to buy a condo"), inbound("$500,000"), inbound("3 bedrooms")], 8);
  assert.deepEqual(burst.context?.criteria, { budget: "$500,000", size: "3", propertyType: "condo" });
  assert.equal(resolveHousingConversation([inbound("I want to buy a condo"), inbound("See you at dinner"), inbound("3 bedrooms")], 8).classification.kind, "unverified_intent");
  const buyer = inbound("I want to buy a condo");
  const earlier = { ...inbound("What budget works for you?"), direction: "outbound", generatedBy: "ai_brain", status: "sent",
    generationMeta: { source: "rge_whatsapp_ai_reply", housingContext: { ...burst.context, ask: "budget" } } } as Message;
  const failed = { ...earlier, status: "failed", content: "Earlier failed message" } as Message;
  const current = inbound("My budget is $575,000.");
  const scoped = [inbound("Personal dinner details"), buyer, earlier, failed, current];
  assert.deepEqual(verifiedHousingHistory(scoped, burst.context!), [
    { role: "user", content: buyer.content }, { role: "assistant", content: earlier.content },
  ]);
  assert.deepEqual(verifiedHousingHistory([buyer, { ...earlier, userId: "other" }, current], burst.context!), []);
  assert.deepEqual(verifiedHousingHistory(scoped, { ...burst.context!, epoch: 9 }), []);
  const availability = inbound("Do you have any?");
  assert.equal(resolveHousingConversation([availability], 8).classification.kind, "unverified_intent");
  assert.equal(resolveHousingConversation([earlier, availability], 8).classification.kind, "buyer");
  assert.equal(resolveHousingConversation([earlier, availability], 9).classification.kind, "unverified_intent");
  assert.equal(resolveHousingConversation([earlier, inbound("I need snacks. Do you have any?")], 8)
    .classification.kind, "unverified_intent");
});

test("Meta text failures retain safe provider codes and the QA origin remains exact", () => {
  const failure = new MetaWhatsAppTextSendError(401, { code: 190, error_subcode: 463, type: "OAuthException" });
  assert.equal(failure.message, "Meta WhatsApp access token expired");
  assert.deepEqual([failure.status, failure.code, failure.subcode, failure.type], [401, 190, 463, "OAuthException"]);
  const callback = parseMetaStatusWebhook({ entry: [{ changes: [{ value: {
    metadata: { phone_number_id: "test" },
    statuses: [{ id: "test", status: "failed", errors: [{ code: 190, error_subcode: 463 }] }],
  } }] }] });
  assert.equal(callback?.errorCode, 190);
  assert.equal(callback?.errorSubcode, 463);
  const before = { NODE_ENV: process.env.NODE_ENV, APP_URL: process.env.APP_URL };
  try {
    process.env.NODE_ENV = "production";
    delete process.env.APP_URL;
    const request = { headers: { origin: "https://whachatcrm-qa.up.railway.app" } } as IncomingMessage;
    assert.equal(presenceOriginAllowed(request), false);
    process.env.APP_URL = request.headers.origin;
    assert.equal(presenceOriginAllowed(request), true);
    assert.equal(presenceOriginAllowed({ headers: { origin: "https://other.up.railway.app" } } as IncomingMessage), false);
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("QA workspace socket receives inbound and outbound status invalidations", { timeout: 8000 }, async (t) => {
  const server = createServer();
  const previousOrigin = process.env.APP_URL;
  const origin = "https://whachatcrm-qa.up.railway.app";
  process.env.APP_URL = origin;
  const wss = setupPresenceServer(server, async () => ({
    actorUserId: "owner", workspaceUserId: "owner", role: "owner", userName: "QA",
  }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as { port: number };
  const ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws/presence`, { origin });
  t.after(async () => {
    if (previousOrigin === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = previousOrigin;
    ws.terminate();
    await Promise.all([new Promise<void>(resolve => wss.close(() => resolve())),
      new Promise<void>(resolve => server.close(() => resolve()))]);
  });
  await once(ws, "open");
  const received = once(ws, "message");
  ws.send(JSON.stringify({ type: "auth", userId: "owner" }));
  assert.equal(JSON.parse(String((await received)[0])).type, "auth_success");

  for (const [type, messageId] of [
    ["new_message", "inbound"], ["reply_state_changed", "ai-outbound"], ["reply_state_changed", "delivery-status"],
  ]) {
    const next = once(ws, "message");
    const event = { type, messageId, conversationId: "conversation", contactId: "contact" };
    notifyUser("another-workspace", { ...event, messageId: "foreign" });
    notifyUser("owner", event);
    assert.deepEqual(JSON.parse(String((await next)[0])), event);
  }
});
