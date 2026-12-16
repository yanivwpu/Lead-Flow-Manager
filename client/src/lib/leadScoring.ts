import type { ConversationMessage } from "./conversationIntelligence";
import {
  BUCKET_THRESHOLDS,
  bucketFromNumericScore,
  buildTagDiagnostics,
  hasGenuineConversationActivity,
  hasSubstantiveInboundText,
  isInboundMediaOnlyMessages,
  MIN_HOT_TAG_SCORE,
  type LeadBucket,
} from "@shared/leadQualification";
import { looksLikeSystemOrNotificationEmail } from "@shared/aiDomainEligibility";
import { flyerShowingReference, hasPropertyShowingIntent } from "@shared/conversationTextSignals";
import { classifyChatbotVisitorIntent } from "@shared/chatbotCompletionContext";
import {
  detectBookingAcknowledgment,
  detectHighConfidenceBookingIntent,
} from "@shared/bookingIntent";
import { resolveAiRouting } from "@shared/aiRouting";

export type { LeadBucket } from "@shared/leadQualification";

export type BusinessQualifyingQuestion = {
  key?: string;
  label?: string;
  question: string;
  required?: boolean;
  /** Absent means on. Explicit false stops the assistant asking it. */
  enabled?: boolean;
};

export type BusinessKnowledgeForScoring = {
  industry?: string;
  salesGoals?: string;
  servicesProducts?: string;
  qualifyingQuestions?: BusinessQualifyingQuestion[];
};

/** Core + optional industry layer + UI-friendly detections (stable string ids). */
export type LeadScoringSignals = {
  core: {
    engagementScore: number;
    interestScore: number;
    decisionScore: number;
    urgencyScore: number;
    /** Magnitude subtracted in the final sum (non-negative). */
    negativeScore: number;
  };
  industry: { layer: "real_estate" | "property_management"; bonus: number } | null;
  detected: string[];
  decisionOverride?: boolean;
  /** Strong purchase/commitment phrases → score floored at 90, hot, high confidence. */
  dealReadyOverride?: boolean;
};

export type LeadScoreResult = {
  score: number; // 0–100
  bucket: LeadBucket;
  reasons: string[];
  /** From business qualifying questions — for UI only; not used in core score. */
  missingRequired: string[];
  negativeSignals: string[];
  confidence: number; // 0–1
  signals: LeadScoringSignals;
  /** Why inbox system tags would apply (audit / logging). */
  tagDiagnostics: string[];
  mediaOnly: boolean;
};

type ScoreOptions = {
  /** Force a profile; otherwise inferred from businessKnowledge.industry */
  isRealEstate?: boolean;
  fromEmail?: string | null;
  channel?: string | null;
};

export type InterestIntent = "booking" | "pricing" | "quote" | "availability" | "inquiry";

export type StageSignalSummary = {
  isRealEstate: boolean;
  strongEngagement: boolean;
  strongIntent: boolean;
  viewingIntent: boolean;
  intents: InterestIntent[];
};

// ── Constants ───────────────────────────────────────────────────────────────

/** On 0–~32 scale; at or above → `hot` bucket (score also floored to 75). */
const DECISION_HOT_THRESHOLD = 18;

/** Inbound phrases that indicate deal-ready intent — always HOT with score ≥ 90. */
const DEAL_READY_INTENT_PATTERNS: RegExp[] = [
  /\bsend\s+papers?\b/i,
  /\bready\s+to\s+deposit\b/i,
  /\bmake\s+an?\s+offer\b/i,
  /\b(i\s*['']?ll|i\s+will)\s+take\s+it\b/i,
  /\blet'?s\s+(sign|proceed|close|do\s+it)\b/i,
  /\bproceed\s+(with|to)\b/i,
  /\bproceed\b/i,
  /\bsign\s+(the\s+)?(contract|papers|agreement|lease)\b/i,
  /\blet'?s\s+sign\b/i,
  /\b(want|ready|going|need|plan|hoping)\s+to\s+buy\b/i,
  /\blooking\s+to\s+buy\b/i,
  /\b(would\s+like|i'?d\s+like)\s+to\s+buy\b/i,
  /\b(?:want|need)\s+to\s+purchase\b/i,
  /\bready\s+to\s+purchase\b/i,
  /\b(i\s*['']?ll|i\s+will)\s+buy\b/i,
  /\bbuy\s+(it|now|today)\b/i,
  /\bbuy\s+now\b/i,
  /\b(place|put|pay)\s+(a\s+)?deposit\b/i,
  /\bshow\s+me\b[^.?!]{0,80}\b(homes?|houses?|properties|listings?)\b/i,
  /\b(homes?|houses?)\s+for\s+sale\b/i,
];

/** Active inventory search — explicit criteria + show/find language (buy or rent). */
const ACTIVE_INVENTORY_SEARCH_RE =
  /\b(show\s+me|looking\s+for|find\s+me|send\s+me|need\s+a|want\s+a)\b[^.?!]{0,100}\b(homes?|houses?|properties|listings?|condos?|townhouses?|sfh|apartments?)\b/i;

const BUY_SALE_INTENT_RE =
  /\b(homes?\s+for\s+sale|houses?\s+for\s+sale|for\s+sale|to\s+buy|buying|purchase)\b/i;

const RENT_INTENT_INBOUND_RE =
  /\b(for\s+rent|rentals?|rental|lease|leasing|renting|looking\s+to\s+rent|need\s+to\s+rent|want\s+to\s+rent)\b/i;

const MAX_INDUSTRY_BONUS = 20;
const MAX_PM_BONUS = 16;

const URGENCY_WORDS = [
  "asap",
  "as soon as possible",
  "immediately",
  "urgent",
  "urgently",
  "right away",
  "right now",
  "today",
  "this week",
  "tomorrow",
  "eod",
  "end of day",
];

const HARD_NEGATIVE_PATTERNS: Array<{
  key: string;
  re: RegExp;
  reason: string;
  hardDisqualify: true;
}> = [
  { key: "stop", re: /\b(stop|unsubscribe|do not contact|dont contact|remove me)\b/i, reason: "Asked to stop / unsubscribe", hardDisqualify: true },
  { key: "wrong_number", re: /\bwrong number\b/i, reason: "Wrong number", hardDisqualify: true },
  { key: "not_interested", re: /\bnot interested|no longer interested|not looking\b/i, reason: "Not interested", hardDisqualify: true },
  { key: "spam", re: /\bspam\b/i, reason: "Spam / irrelevant", hardDisqualify: true },
];

const SOFT_NEGATIVE_PATTERNS: Array<{ key: string; re: RegExp; pts: number; id: string }> = [
  { key: "defer", re: /\b(maybe later|not right now|not at this time|circle back)\b/i, pts: 6, id: "negative:defer" },
  { key: "price_objection", re: /\b(too expensive|out of (my )?budget|can'?t afford|cheaper (?:elsewhere|option))\b/i, pts: 7, id: "negative:price" },
  { key: "hesitation", re: /\b(i don'?t know|not sure (?:yet|if)|skeptical|wary)\b/i, pts: 4, id: "negative:hesitate" },
];

const DECISION_SIGNALS: Array<{ re: RegExp; pts: number; id: string }> = [
  { re: /\b(let'?s|lets)\s+(sign|close|proceed|do it|move forward)\b/i, pts: 18, id: "decision:commit" },
  { re: /\b(sign|signing)\s+(the\s+)?(contract|papers|agreement|lease)\b/i, pts: 18, id: "decision:sign" },
  { re: /\b(send|forward)\s+(the\s+)?(contract|papers|agreement|invoice|quote)\b/i, pts: 14, id: "decision:send_docs" },
  { re: /\b(put|pay|place|make)\s+(a\s+)?deposit\b/i, pts: 16, id: "decision:deposit" },
  { re: /\b(wire|transfer)\s+(the\s+)?(money|funds|payment)\b/i, pts: 14, id: "decision:wire" },
  { re: /\b(book|schedule|reserve)\b(?!\s+keeping)/i, pts: 12, id: "decision:book" },
  { re: /\b(proceed|move forward)\s+(with|to)\b/i, pts: 12, id: "decision:proceed" },
  { re: /\b(accept|take)\s+(your\s+|the\s+|my\s+)?offer\b/i, pts: 14, id: "decision:offer" },
  { re: /\bready\s+to\s+(buy|pay|sign|close|proceed|move|commit)\b/i, pts: 14, id: "decision:ready" },
  { re: /\b(enroll|register|checkout|purchase|subscribe)\b/i, pts: 10, id: "decision:transact" },
  /** Human handoff / sales — strong commercial intent, not a disqualifier */
  {
    re: /\b(speak|talk)\s+(with|to)\s+(a\s+|an\s+|the\s+|some\s+)?(agent|human|someone|person|sales|rep|manager)\b/i,
    pts: 14,
    id: "decision:human_request",
  },
  { re: /\b(connect|put)\s+me\s+(through|with)\b/i, pts: 12, id: "decision:connect_me" },
  { re: /\b(call|phone)\s+me\b/i, pts: 10, id: "decision:call_me" },
];

// ── Helpers ─────────────────────────────────────────────────────────────────

function clampScore(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function normalize(text: string): string {
  return (text || "")
    .toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d]/g, "'")
    .replace(/"/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function inboundText(messages: ConversationMessage[]): string {
  return normalize(messages.filter((m) => m.direction === "inbound").map((m) => m.content).join(" "));
}

function latestInboundText(messages: ConversationMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].direction === "inbound") {
      return normalize(messages[i].content || "");
    }
  }
  return "";
}

function messageStats(messages: ConversationMessage[]) {
  const inbound = messages.filter((m) => m.direction === "inbound").length;
  const outbound = messages.filter((m) => m.direction === "outbound").length;
  const turns = Math.min(inbound, outbound);
  return { inbound, outbound, turns, total: messages.length };
}

function detectIntent(inbound: string): InterestIntent[] {
  const intents: InterestIntent[] = [];
  if (/\b(book|booking|schedule|appointment|call|demo|meeting|viewing|tour)\b/i.test(inbound)) intents.push("booking");
  if (/\b(price|pricing|cost|how much|rate|rates|fee|fees)\b/i.test(inbound)) intents.push("pricing");
  if (/\bquote|estimate\b/i.test(inbound)) intents.push("quote");
  if (hasAvailabilityInterest(inbound)) intents.push("availability");
  if (/\b(interested|interest in)\b/i.test(inbound)) intents.push("inquiry");
  return intents;
}

function hasAvailabilityInterest(inbound: string): boolean {
  if (/\bavailable\s+(?:credit|balance|funds?|plans?)\b|\b(?:product|credit|account)\s+availability\b/i.test(inbound)) {
    return false;
  }
  if (/\b(?:in stock|still available|open slots?)\b/i.test(inbound)) return true;
  if (/\bis\s+(?:it|the\s+\w+)\s+(?:still\s+)?available\b/i.test(inbound)) return true;
  if (/\bavailable\b/i.test(inbound) && /\b(?:condo|home|house|property|listing|apartment|showing|tour)\b/i.test(inbound)) {
    return true;
  }
  return false;
}

function detectQuestionInterest(inbound: string): boolean {
  if (inbound.includes("?")) return true;
  return /\b(how much|how many|what(?:'s| is)|when can|where (?:is|do)|can you|could you|do you (?:have|offer)|is it (?:still )?available)\b/i.test(
    inbound,
  );
}

function computeEngagementScore(
  stats: ReturnType<typeof messageStats>,
  inboundJoined: string,
): { value: number; detected: string[] } {
  const detected: string[] = [];
  if (!hasGenuineConversationActivity(stats, inboundJoined)) {
    return { value: 0, detected: ["engagement:insufficient_activity"] };
  }

  const msgPts =
    stats.inbound >= 4 ? 14 : stats.inbound === 3 ? 12 : stats.inbound === 2 ? 8 : 0;
  if (msgPts >= 12) detected.push("engagement:messages_high");
  else if (msgPts >= 8) detected.push("engagement:messages_some");

  const turnPts = stats.turns >= 3 ? 11 : stats.turns === 2 ? 8 : 0;
  if (turnPts >= 8) detected.push("engagement:back_and_forth");
  else if (turnPts >= 4) detected.push("engagement:dialog_started");

  return { value: Math.min(25, msgPts + turnPts), detected };
}

function computeInterestScore(inbound: string): { value: number; detected: string[] } {
  const intents = detectIntent(inbound);
  const detected: string[] = [];
  let value = Math.min(21, intents.length * 7);
  for (const i of intents) {
    detected.push(`interest:${i}`);
  }
  if (detectQuestionInterest(inbound)) {
    value += 6;
    detected.push("interest:questions");
  }
  return { value: Math.min(24, value), detected };
}

function computeDecisionScore(inbound: string): { value: number; detected: string[] } {
  const detected: string[] = [];
  let sum = 0;
  for (const s of DECISION_SIGNALS) {
    if (s.re.test(inbound)) {
      sum += s.pts;
      if (!detected.includes(s.id)) detected.push(s.id);
    }
  }
  return { value: Math.min(32, sum), detected };
}

function computeUrgencyScore(inbound: string): { value: number; detected: string[] } {
  let hits = 0;
  for (const w of URGENCY_WORDS) {
    if (inbound.includes(w)) hits++;
  }
  if (/\b(asap|today|urgent|immediately|right now)\b/i.test(inbound)) {
    const v = hits >= 2 ? 12 : 9;
    return { value: v, detected: ["urgency:time_sensitive"] };
  }
  if (hits >= 1) return { value: 7, detected: ["urgency:time_sensitive"] };
  return { value: 0, detected: [] };
}

/** +10 if one of asap/today/immediately; +20 if two or more distinct matches. */
function computeCriticalUrgencyBoost(inbound: string): { boost: number; detected: string[] } {
  const hitAsap = /\basap\b/i.test(inbound);
  const hitToday = /\btoday\b/i.test(inbound);
  const hitImmediate = /\bimmediately\b/i.test(inbound);
  const distinct = (hitAsap ? 1 : 0) + (hitToday ? 1 : 0) + (hitImmediate ? 1 : 0);
  if (distinct >= 2) return { boost: 20, detected: ["urgency:critical_boost"] };
  if (distinct === 1) return { boost: 10, detected: ["urgency:critical_boost"] };
  return { boost: 0, detected: [] };
}

function detectDealReadyIntent(inbound: string): boolean {
  return DEAL_READY_INTENT_PATTERNS.some((re) => re.test(inbound));
}

/** Current-turn explicit demo/booking — strong commercial intent, not a deal-ready close. */
function currentTurnExplicitBookingRequest(latest: string): boolean {
  const t = (latest || "").trim();
  if (!t) return false;
  if (detectBookingAcknowledgment(t)) return false;
  if (classifyChatbotVisitorIntent(t) === "book_demo") return true;
  if (detectHighConfidenceBookingIntent(t)) return true;
  const routing = resolveAiRouting({ inbound: t });
  return routing.decision === "BOOK_APPOINTMENT" && routing.needsRoutingClarification !== true;
}

function threadHasVerifiedBookingRequest(joinedInbound: string, latest: string): boolean {
  if (currentTurnExplicitBookingRequest(latest)) return true;
  if (classifyChatbotVisitorIntent(joinedInbound) === "book_demo") return true;
  return /\bbook(?:ing)?\s+(?:a\s+)?demo\b|קביעת\s*הדגמה|reservar\s+(?:una\s+)?demo/i.test(joinedInbound);
}

function computeSoftNegativeScore(inbound: string): { value: number; detected: string[] } {
  const detected: string[] = [];
  let sum = 0;
  for (const s of SOFT_NEGATIVE_PATTERNS) {
    if (s.re.test(inbound)) {
      sum += s.pts;
      detected.push(s.id);
    }
  }
  return { value: Math.min(28, sum), detected };
}

function inferPropertyManagement(businessKnowledge?: BusinessKnowledgeForScoring): boolean {
  const i = (businessKnowledge?.industry || "").toLowerCase();
  return i === "property_management" || i.includes("property management") || i.includes("property_management");
}

function inferIsRealEstate(businessKnowledge?: BusinessKnowledgeForScoring, options?: ScoreOptions): boolean {
  if (options?.isRealEstate != null) return options.isRealEstate;
  if (inferPropertyManagement(businessKnowledge)) return false;
  const industry = (businessKnowledge?.industry || "").toLowerCase();
  return (
    industry.includes("real estate") ||
    industry.includes("realestate") ||
    industry.includes("property") ||
    industry.includes("realtor") ||
    industry === "real_estate"
  );
}

/** RE-specific layer: budget, timeline, financing, viewing, role intent. */
function extractRealEstateSignals(fullInbound: string, latestInbound?: string) {
  const latest = latestInbound ?? fullInbound;
  const hasBudget =
    /\$\s*[\d,]+(?:\.\d+)?(?:\s*(?:k|m|million|thousand))?/i.test(fullInbound) ||
    /\b(budget|price range|afford|spend|between\s+(?:\$\s*)?[\d,.]{1,24})\b/i.test(fullInbound);
  const hasTimeline =
    /\b(asap|urgent|immediately|this week|next week|next month|within \d+ (?:day|week|month|year)s?)\b/i.test(fullInbound) ||
    /\b(in|within|around)\s+\d+\s+(day|week|month|year)s?\b/i.test(fullInbound);
  const hasFinancing =
    /\b(pre-?approved|mortgage|loan|financing)\b/i.test(fullInbound) ||
    /\b(?:cash buyer|paying cash|all cash|cash offer)\b/i.test(fullInbound);
  const viewingIntent = hasPropertyShowingIntent(latest);

  const latestBuy =
    BUY_SALE_INTENT_RE.test(latest) ||
    (ACTIVE_INVENTORY_SEARCH_RE.test(latest) && !RENT_INTENT_INBOUND_RE.test(latest));
  const latestRent = RENT_INTENT_INBOUND_RE.test(latest);
  const threadRent = RENT_INTENT_INBOUND_RE.test(fullInbound);
  const threadBuy =
    !threadRent &&
    /\b(looking to buy|buying)\b/i.test(fullInbound);

  const renter = latestRent || (!latestBuy && threadRent);
  const buyer = latestBuy || (!renter && threadBuy);
  const seller = /\b(sell|selling|list|listing)\b/i.test(fullInbound);
  const investor = /\b(invest|investment|roi|cap rate|rental income)\b/i.test(fullInbound);
  const intent = investor ? "investor" : seller ? "seller" : renter ? "renter" : buyer ? "buyer" : null;

  const hasAreaInText = (text: string) =>
    /\b(?:in|near|around)\s+[a-z]|\b(pompano|miami|fort\s+lauderdale|boca|delray|hollywood)\b/i.test(text);

  const specificRentalSearch =
    renter &&
    !latestBuy &&
    /\b\d{1,4}\s*\/\s*\d{1,4}\b|\b\d{1,4}\s*(?:-\s*)?bed/i.test(fullInbound) &&
    hasBudget &&
    hasAreaInText(fullInbound);

  const hasMustHaveFeature =
    /\bpool\b/i.test(latest) ||
    /\bwaterfront\b/i.test(latest) ||
    /\bbeach\b/i.test(latest);

  const specificActiveBuySearch =
    buyer &&
    !latestRent &&
    ACTIVE_INVENTORY_SEARCH_RE.test(latest) &&
    hasBudget &&
    hasAreaInText(latest) &&
    (BUY_SALE_INTENT_RE.test(latest) || hasMustHaveFeature || /\bup\s+to\b/i.test(latest));

  return {
    hasBudget,
    hasTimeline,
    hasFinancing,
    viewingIntent,
    intent,
    specificRentalSearch,
    specificActiveBuySearch,
    renter,
    buyer,
  };
}

function computeSpecificRentalSearchBoost(inbound: string, latestInbound?: string): { boost: number; detected: string[] } {
  const re = extractRealEstateSignals(inbound, latestInbound);
  if (!re.specificRentalSearch) return { boost: 0, detected: [] };
  return { boost: 16, detected: ["re:specific_rental_criteria"] };
}

function computeSpecificActiveBuySearchBoost(
  inbound: string,
  latestInbound?: string,
): { boost: number; detected: string[] } {
  const re = extractRealEstateSignals(inbound, latestInbound);
  if (!re.specificActiveBuySearch) return { boost: 0, detected: [] };
  return { boost: 18, detected: ["re:specific_buy_search"] };
}

/** Property management / ops — complaints and urgent maintenance. */
function extractPropertyManagementSignals(inbound: string) {
  const complaint =
    /\b(complaint|unacceptable|disgusting|terrible|awful|not working|broken|leak|mold|noise|issue|problem with)\b/i.test(
      inbound,
    );
  const maintenanceUrgent =
    /\b(emergency|flooding|no heat|no ac|fire|unsafe|hazard|burst pipe|sewage)\b/i.test(inbound) ||
    (/\b(asap|urgent|immediately|today)\b/i.test(inbound) &&
      /\b(fix|repair|maintenance|technician|vendor|unit|apartment)\b/i.test(inbound));

  return { complaint, maintenanceUrgent };
}

function computeIndustryLayer(
  inbound: string,
  businessKnowledge: BusinessKnowledgeForScoring | undefined,
  options: ScoreOptions | undefined,
  latestInbound?: string,
): { bonus: number; layer: "real_estate" | "property_management"; detected: string[] } | null {
  if (inferPropertyManagement(businessKnowledge)) {
    const pm = extractPropertyManagementSignals(inbound);
    let bonus = 0;
    const detected: string[] = [];
    if (pm.maintenanceUrgent) {
      bonus += 10;
      detected.push("pm:maintenance_urgent");
    }
    if (pm.complaint) {
      bonus += 8;
      detected.push("pm:complaint");
    }
    bonus = Math.min(MAX_PM_BONUS, bonus);
    if (bonus <= 0) return { bonus: 0, layer: "property_management", detected: [] };
    return { bonus, layer: "property_management", detected };
  }

  const reLayer =
    (businessKnowledge?.industry || "").toLowerCase() === "real_estate" || inferIsRealEstate(businessKnowledge, options);
  if (!reLayer) return null;

  const re = extractRealEstateSignals(inbound, latestInbound);
  let bonus = 0;
  const detected: string[] = [];
  if (re.viewingIntent) {
    bonus += 10;
    detected.push("re:viewing");
  }
  if (re.hasBudget) {
    bonus += 6;
    detected.push("re:budget");
  }
  if (re.hasTimeline) {
    bonus += 6;
    detected.push("re:timeline");
  }
  if (re.hasFinancing) {
    bonus += 6;
    detected.push("re:financing");
  }
  if (re.intent) {
    bonus += 4;
    detected.push(`re:intent_${re.intent}`);
  }
  if (re.specificRentalSearch) {
    bonus += 10;
    detected.push("re:specific_rental_search");
  }
  bonus = Math.min(MAX_INDUSTRY_BONUS, bonus);
  if (bonus <= 0) return { bonus: 0, layer: "real_estate", detected: [] };
  return { bonus, layer: "real_estate", detected };
}

/**
 * Qualifying question gaps for CRM UI only — never affects numeric score.
 */
function computeQualificationCompleteness(params: {
  inbound: string;
  isRealEstate: boolean;
  realEstateSignals: ReturnType<typeof extractRealEstateSignals> | null;
  qualifyingQuestions?: BusinessQualifyingQuestion[];
}) {
  const { inbound, isRealEstate, qualifyingQuestions, realEstateSignals } = params;
  const raw = Array.isArray(qualifyingQuestions) ? qualifyingQuestions : [];
  const required = raw.filter(
    (q) => q?.question?.trim() && (q.required ?? true) && q.enabled !== false,
  );
  if (required.length === 0) return { missingRequired: [] as string[], completedRequiredCount: 0, requiredCount: 0 };

  const detectUrgency = (s: string) => URGENCY_WORDS.some((w) => s.includes(w));

  const answeredKey = (key: string): boolean => {
    const k = normalize(key);
    if (!k) return false;

    if (isRealEstate && realEstateSignals) {
      if (k.includes("budget")) return realEstateSignals.hasBudget;
      if (k.includes("timeline") || k.includes("move")) return realEstateSignals.hasTimeline;
      if (
        k.includes("financing") ||
        k.includes("preapproval") ||
        k.includes("pre-approved") ||
        k.includes("loan") ||
        k.includes("mortgage")
      )
        return realEstateSignals.hasFinancing;
      if (k.includes("view") || k.includes("show") || k.includes("tour")) return realEstateSignals.viewingIntent;
      if (k.includes("intent")) return !!realEstateSignals.intent;
    }

    if (k.includes("email")) return /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(inbound);
    if (k.includes("phone")) return /\b\+?\d[\d\s().-]{7,}\b/.test(inbound);
    if (k.includes("name")) return /\bmy name is\b/i.test(inbound);
    if (k.includes("budget") || k.includes("price"))
      return /\$\s*[\d,]+/i.test(inbound) || /\b(budget|price range|afford|spend)\b/i.test(inbound);
    if (k.includes("timeline") || k.includes("when"))
      return detectUrgency(inbound) || /\b(within|in)\s+\d+\s+(day|week|month|year)s?\b/i.test(inbound);

    return false;
  };

  const missingRequired = required
    .filter((q, i) => {
      const key = q.key || `q_${i}`;
      return !answeredKey(key);
    })
    .map((q, i) => q.label || q.key || `Question ${i + 1}`);

  const completedRequiredCount = required.length - missingRequired.length;
  return { missingRequired, completedRequiredCount, requiredCount: required.length };
}

function emptyCoreSignals(): LeadScoringSignals["core"] {
  return {
    engagementScore: 0,
    interestScore: 0,
    decisionScore: 0,
    urgencyScore: 0,
    negativeScore: 0,
  };
}

/**
 * Deterministic intent/engagement signals for stage suggestions.
 * This is explicitly NOT an auto-move mechanism — it only produces evidence flags.
 */
function getStageSignals(
  messages: ConversationMessage[],
  businessKnowledge?: BusinessKnowledgeForScoring,
  options?: ScoreOptions,
): StageSignalSummary {
  const inbound = inboundText(messages);
  const latest = latestInboundText(messages);
  const stats = messageStats(messages);
  const isRealEstate = inferIsRealEstate(businessKnowledge, options);
  const intents = detectIntent(latest || inbound);
  const reSignals = isRealEstate ? extractRealEstateSignals(inbound, latest) : null;

  const strongEngagement = stats.inbound >= 2 && stats.turns >= 1;
  const strongIntent = intents.length > 0;
  const viewingIntent = hasPropertyShowingIntent(latest);

  return { isRealEstate, strongEngagement, strongIntent, viewingIntent, intents };
}

export function scoreLead(
  messages: ConversationMessage[],
  businessKnowledge?: BusinessKnowledgeForScoring,
  options?: ScoreOptions,
): LeadScoreResult {
  const inbound = inboundText(messages);
  const latestInbound = latestInboundText(messages);
  const stats = messageStats(messages);
  const isRealEstate = inferIsRealEstate(businessKnowledge, options);
  const reSignalsForQual = isRealEstate ? extractRealEstateSignals(inbound, latestInbound) : null;
  const mediaOnly = isInboundMediaOnlyMessages(messages);
  const systemNotification = looksLikeSystemOrNotificationEmail({
    inboundText: latestInbound || inbound,
    fromEmail: options?.fromEmail,
    channel: options?.channel,
  });

  if (mediaOnly && !hasSubstantiveInboundText(inbound)) {
    const { missingRequired } = computeQualificationCompleteness({
      inbound,
      isRealEstate,
      realEstateSignals: reSignalsForQual,
      qualifyingQuestions: businessKnowledge?.qualifyingQuestions,
    });
    const reasons = ["Media-only message — no buyer inquiry"];
    const tagDiagnostics = buildTagDiagnostics({
      score: 8,
      bucket: "unqualified",
      confidence: 0.88,
      reasons,
      stats,
      mediaOnly: true,
      inboundJoined: inbound,
      scoreSource: "conversation",
    });
    console.info("[lead-qualification]", { tagDiagnostics });
    return {
      score: 8,
      bucket: "unqualified",
      reasons,
      missingRequired,
      negativeSignals: reasons,
      confidence: 0.88,
      signals: {
        core: { ...emptyCoreSignals(), negativeScore: 12 },
        industry: null,
        detected: ["negative:media_only"],
      },
      tagDiagnostics,
      mediaOnly: true,
    };
  }

  const hardHits = HARD_NEGATIVE_PATTERNS.filter((p) => p.re.test(inbound));
  const negativeSignals = hardHits.map((n) => n.reason);
  if (hardHits.length > 0) {
    const { missingRequired } = computeQualificationCompleteness({
      inbound,
      isRealEstate,
      realEstateSignals: reSignalsForQual,
      qualifyingQuestions: businessKnowledge?.qualifyingQuestions,
    });
    const tagDiagnostics = buildTagDiagnostics({
      score: 0,
      bucket: "unqualified",
      confidence: 0.9,
      reasons: negativeSignals,
      stats,
      mediaOnly,
      inboundJoined: inbound,
      scoreSource: "conversation",
    });
    console.info("[lead-qualification]", { tagDiagnostics });
    return {
      score: 0,
      bucket: "unqualified",
      reasons: negativeSignals.slice(0, 3),
      missingRequired,
      negativeSignals,
      confidence: 0.9,
      signals: {
        core: { ...emptyCoreSignals(), negativeScore: 100 },
        industry: null,
        detected: hardHits.map((h) => `negative:${h.key}`),
      },
      tagDiagnostics,
      mediaOnly,
    };
  }

  const engagement = computeEngagementScore(stats, inbound);
  const interest = computeInterestScore(systemNotification ? latestInbound : inbound);
  const decision = computeDecisionScore(systemNotification ? latestInbound : inbound);
  const urgency = computeUrgencyScore(systemNotification ? latestInbound : inbound);
  const softNeg = computeSoftNegativeScore(inbound);
  const criticalUrgency = computeCriticalUrgencyBoost(inbound);

  const industry = systemNotification
    ? null
    : computeIndustryLayer(inbound, businessKnowledge, options, latestInbound);

  const core: LeadScoringSignals["core"] = {
    engagementScore: engagement.value,
    interestScore: interest.value,
    decisionScore: decision.value,
    urgencyScore: urgency.value + criticalUrgency.boost,
    negativeScore: softNeg.value,
  };

  let score =
    core.engagementScore +
    core.interestScore +
    core.decisionScore +
    core.urgencyScore -
    core.negativeScore +
    (industry?.bonus ?? 0);

  /** Pricing + commercial action language across the thread (often split across messages). */
  const comboPricingAndBuy =
    /\b(price|pricing|cost|how much|rate|fees?)\b/i.test(inbound) &&
    (/\b(buy|purchase|bought|buying|order)\b/i.test(inbound) ||
      /\b(for\s+sale|homes?\s+for\s+sale|houses?\s+for\s+sale)\b/i.test(inbound) ||
      /\b(want|need|looking|hoping)\s+to\s+buy\b/i.test(inbound));
  const comboPricingAndRent =
    /\b(price|pricing|cost|how much|rate|fees?|between)\b/i.test(inbound) &&
    /\b(rent|rental|lease|for\s+rent)\b/i.test(inbound);
  const comboHumanAndCommercial =
    decision.detected.includes("decision:human_request") &&
    (/\b(price|pricing|cost|how much|buy|purchase|appointment|book)\b/i.test(inbound) ||
      interest.detected.some((d) => d === "interest:pricing" || d === "interest:booking"));
  let comboBoost = 0;
  if (!systemNotification && (comboPricingAndBuy || comboPricingAndRent || comboHumanAndCommercial)) {
    comboBoost = 12;
    score += comboBoost;
  }

  const rentalCriteriaBoost = systemNotification
    ? { boost: 0, detected: [] as string[] }
    : computeSpecificRentalSearchBoost(inbound, latestInbound);
  if (rentalCriteriaBoost.boost > 0) {
    score += rentalCriteriaBoost.boost;
  }

  const buySearchBoost = systemNotification
    ? { boost: 0, detected: [] as string[] }
    : computeSpecificActiveBuySearchBoost(inbound, latestInbound);
  if (buySearchBoost.boost > 0) {
    score += buySearchBoost.boost;
  }

  const dealReadyIntent = !mediaOnly && detectDealReadyIntent(inbound);
  const reSignals = isRealEstate ? extractRealEstateSignals(inbound, latestInbound) : null;
  const specificRentalSearch = isRealEstate && !!reSignals?.specificRentalSearch;
  const specificActiveBuySearch = isRealEstate && !!reSignals?.specificActiveBuySearch;
  const strongBookingIntent =
    !mediaOnly &&
    !dealReadyIntent &&
    threadHasVerifiedBookingRequest(inbound, latestInbound);

  let decisionOverride = false;
  let dealReadyOverride = false;

  if (dealReadyIntent) {
    dealReadyOverride = true;
    decisionOverride = true;
    score = Math.max(score, 90);
  } else if (specificActiveBuySearch) {
    decisionOverride = true;
    score = Math.max(score, 82);
  } else if (specificRentalSearch) {
    decisionOverride = true;
    score = Math.max(score, 75);
  } else if (core.decisionScore >= DECISION_HOT_THRESHOLD) {
    decisionOverride = true;
    score = Math.max(score, 75);
  } else if (strongBookingIntent) {
    // Published Warm floor (45). Missing qualification fields must not erase booking intent.
    score = Math.max(score, BUCKET_THRESHOLDS.warm);
  }

  score = clampScore(score);

  let bucket: LeadBucket =
    score >= 75 ? "hot" : score >= 45 ? "warm" : score >= 15 ? "cold" : "unqualified";

  if (decisionOverride || dealReadyOverride) {
    bucket = "hot";
  }

  const detected = Array.from(
    new Set([
      ...engagement.detected,
      ...interest.detected,
      ...decision.detected,
      ...urgency.detected,
      ...criticalUrgency.detected,
      ...softNeg.detected,
      ...(industry?.detected ?? []),
      ...(comboBoost > 0 ? ["combo:pricing_and_buy_intent"] : []),
      ...(comboPricingAndRent ? ["combo:pricing_and_rent_intent"] : []),
      ...(rentalCriteriaBoost.detected),
      ...(buySearchBoost.detected),
      ...(specificRentalSearch ? ["re:specific_rental_criteria"] : []),
      ...(specificActiveBuySearch ? ["re:specific_buy_search"] : []),
      ...(dealReadyIntent ? ["decision:deal_ready"] : []),
      ...(strongBookingIntent ? ["decision:demo_requested"] : []),
    ]),
  );

  const reasons: string[] = [];
  if (dealReadyIntent) {
    reasons.push("Customer appears ready to move forward");
  } else if (specificActiveBuySearch) {
    reasons.push("Customer shared specific home search criteria (buy)");
  } else if (specificRentalSearch) {
    reasons.push("Customer shared specific rental search criteria");
  }
  if (comboBoost > 0 && comboPricingAndBuy) reasons.push("Customer asked about pricing and buying");
  if (comboBoost > 0 && comboPricingAndRent) reasons.push("Customer shared rental budget and criteria");
  const genuineActivity = hasGenuineConversationActivity(stats, inbound);
  if (genuineActivity && engagement.value >= 12) reasons.push("Customer is highly engaged");
  else if (genuineActivity && engagement.value >= 6) reasons.push("Customer is engaged");
  if (interest.detected.some((d) => d.startsWith("interest:"))) reasons.push("Customer is exploring options");
  if (dealReadyIntent) {
    // already added
  } else if (strongBookingIntent || decision.detected.includes("decision:book")) {
    reasons.push(industry?.layer === "real_estate" || flyerShowingReference(latestInboundText(messages))
      ? "Property showing requested" : "Customer requested a demo and is awaiting scheduling");
  } else if (decision.detected.length > 0) {
    reasons.push("Customer appears ready to move forward");
  }
  if (urgency.detected.length > 0 || criticalUrgency.boost > 0) reasons.push("Customer seems time-sensitive");
  if (industry?.layer === "real_estate" && (industry.bonus ?? 0) > 0) {
    reasons.push("Customer shared property-related details");
  }
  if (industry?.layer === "property_management" && (industry.bonus ?? 0) > 0) {
    reasons.push("Customer shared rental-related details");
  }

  const { missingRequired } = computeQualificationCompleteness({
    inbound,
    isRealEstate,
    realEstateSignals: reSignalsForQual,
    qualifyingQuestions: businessKnowledge?.qualifyingQuestions,
  });
  if (missingRequired.length > 0 && !dealReadyIntent && !specificRentalSearch && !specificActiveBuySearch) {
    reasons.push("A few details are still missing");
  }

  const evidenceCount =
    (stats.inbound >= 2 ? 1 : 0) +
    (interest.value > 0 ? 1 : 0) +
    (decision.value > 0 ? 1 : 0) +
    (urgency.value > 0 || criticalUrgency.boost > 0 ? 1 : 0) +
    ((industry?.bonus ?? 0) > 0 ? 1 : 0) +
    (dealReadyIntent ? 2 : 0);
  let confidence = clamp01(0.25 + evidenceCount * 0.14 + Math.min(0.22, stats.inbound * 0.03));
  if (dealReadyIntent) {
    confidence = Math.max(confidence, 0.93);
  }

  const uniqReasons = Array.from(new Set(reasons)).slice(0, 10);

  const tagDiagnostics = buildTagDiagnostics({
    score,
    bucket,
    confidence,
    reasons: uniqReasons,
    stats,
    mediaOnly,
    inboundJoined: inbound,
    scoreSource: "conversation",
  });
  console.info("[lead-qualification]", { tagDiagnostics });

  return {
    score,
    bucket,
    reasons: uniqReasons,
    missingRequired,
    negativeSignals: [],
    confidence,
    signals: {
      core,
      industry: industry && industry.bonus > 0 ? { layer: industry.layer, bonus: industry.bonus } : null,
      detected,
      decisionOverride,
      dealReadyOverride,
    },
    tagDiagnostics,
    mediaOnly,
  };
}

export { getStageSignals };
