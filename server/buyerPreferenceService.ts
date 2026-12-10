import { fairHousingConcern } from "@shared/rgeWhatsAppReplyPolicy";
import { isVerifiedUsBudgetSearch, resolveHousingBudgetCurrency, sheetsBudgetTerms, statedBudgetAmounts } from "@shared/inventory/sheetsMatchPrice";
import { budgetIsConditional } from "@shared/buyerPreferenceExtractionNormalize";
import { buyerPreferenceEvidenceTranscript, customerAuthoredText } from "@shared/buyerPreferenceEvidence";
import { buyerAmenityFromLabel, buyerAmenityListFields, buyerAmenityModeFromEvidence, isVerifiedAmenityField } from "@shared/buyerAmenities";
import { isInventoryContactEligible } from "./inventory/inventoryContactEligibility";
/**
 * RGE Inventory Intelligence — buyer preference memory (Phase 1).
 */
import { detectHighConfidenceBookingIntent } from "@shared/bookingIntent";
import type { Contact, Message } from "@shared/schema";
import {
  buyerPreferenceExtractionPatchSchema,
  deriveProfileStatus,
  type BuyerPreferenceExtractionPatch,
  type BuyerPreferenceProfile,
} from "@shared/buyerPreferenceSchema";
import {
  heuristicPatchFromTranscript,
  normalizeLlmExtractionPatch,
  patchFieldCount,
} from "@shared/buyerPreferenceExtractionNormalize";
import {
  hasInventoryPreferenceSignals,
  hasStrongStructuredSearchSignals,
  logBuyerPreferenceFastPath,
  type PreferenceArrayReplaceKey,
} from "@shared/buyerPreferenceInventorySignals";
import { hasStrongRealEstateLeadEvidence, looksLikeSystemOrNotificationEmail } from "@shared/aiDomainEligibility";
import {
  applyInboundSearchCommandOverrides,
  isFullReplacementSearch,
  supersedesBuyerSearch,
  parseBuyerSearchCommand,
} from "@shared/buyerSearchCommand";
import {
  formatSearchCommandLog,
  snapshotPatchTraceFields,
  snapshotProfileTraceFields,
} from "@shared/buyerSearchCommandDebug";
import {
  logBuyerMatchingTrace,
  logBuyerProfileSyncLate,
  logReplacementSearchTraceAlias,
  traceBuyerMatchingPipeline,
} from "@shared/buyerMatchingTrace";
import { resolveBuyerMatchingTraceId } from "./buyerMatchingTraceRegistry";
import {
  mergeBuyerPreferenceProfile,
  type BuyerPreferenceMergeOptions,
} from "@shared/buyerPreferenceMerge";
import { formatBuyerPreferenceSummaryForAi, normalizeForDisplay } from "@shared/buyerPreferenceDisplay";
import { shouldSkipAutomaticBuyerPreferenceLlmForChannel } from "@shared/buyerPreferenceLlmGate";
import { aiProvider } from "./aiProvider";
import { storage } from "./storage";
import { channelService } from "./channelService";

export { shouldSkipAutomaticBuyerPreferenceLlmForChannel };

const RGE_TEMPLATE_ID = "realtor-growth-engine";
const DEBOUNCE_MS = 7 * 60 * 1000;
const TRIVIAL_INBOUND_RE =
  /^(test|hi|hey|hello|yo|sup|hola|ping|check|checking|thanks|thank you|ok|okay|yes|no|sure)[\s!?.]*$/i;

const lastExtractionByContact = new Map<string, number>();

function debugBuyerPreferenceLog(event: string, payload: Record<string, unknown>): void {
  if (process.env.DEBUG_BUYER_PREFS !== "1") return;
  const safe: Record<string, unknown> = { ...payload };
  for (const key of [
    "message",
    "inboundText",
    "rawPreview",
    "transcript",
    "prompt",
    "suggestion",
    "content",
  ]) {
    if (typeof safe[key] === "string") {
      safe[`${key}Len`] = (safe[key] as string).length;
      safe[`${key}Redacted`] = true;
      delete safe[key];
    }
  }
  console.log(JSON.stringify({ tag: "[BuyerPreference]", event, ...safe }));
}

/** @deprecated Alias — routes to [BuyerMatchingTrace] in verbose mode. */
function logReplacementSearchTrace(step: string, payload: Record<string, unknown>): void {
  logReplacementSearchTraceAlias(step, payload);
}

/** @internal Re-export for channel/workflow skip logging. */
export function debugLogBuyerPreference(
  event: string,
  payload: Record<string, unknown>,
): void {
  debugBuyerPreferenceLog(event, payload);
}

function logTrigger(
  event:
    | "extraction_triggered"
    | "extraction_skipped"
    | "extraction_started"
    | "extraction_completed"
    | "strong_sync_started"
    | "strong_sync_completed",
  payload: Record<string, unknown>,
): void {
  debugBuyerPreferenceLog(event, payload);
}

function verifyStrongSearchPersisted(params: {
  contactId: string;
  messageId?: string | null;
  conversationId?: string | null;
  source: string;
  command: ReturnType<typeof parseBuyerSearchCommand>;
  savedProfile: BuyerPreferenceProfile;
}): void {
  if (params.command.skipProfileUpdate || patchFieldCount(params.command.patch) === 0) return;

  const traceId = resolveBuyerMatchingTraceId(
    params.contactId,
    params.messageId ?? undefined,
    params.conversationId ?? undefined,
  );
  const saved = snapshotProfileTraceFields(params.savedProfile);
  const patch = snapshotPatchTraceFields(params.command.patch);

  if (
    patch.transactionIntent != null &&
    saved.transactionIntent !== patch.transactionIntent
  ) {
    logBuyerProfileSyncLate({
      traceId,
      contactId: params.contactId,
      messageId: params.messageId,
      source: params.source,
      field: "transactionIntent",
      expected: patch.transactionIntent,
      actual: saved.transactionIntent,
      hint: "strong search command persisted with stale transactionIntent",
    });
  }
  if (patch.priceMax != null && saved.priceMax !== patch.priceMax) {
    logBuyerProfileSyncLate({
      traceId,
      contactId: params.contactId,
      messageId: params.messageId,
      source: params.source,
      field: "priceMax",
      expected: patch.priceMax,
      actual: saved.priceMax,
      hint: "strong search command persisted with stale priceMax",
    });
  }
}

function logPersistence(contactId: string, step: string, data: Record<string, unknown>): void {
  debugBuyerPreferenceLog(`persist_${step}`, { contactId, ...data });
}

export function isRealEstateIndustry(industry: string | null | undefined): boolean {
  const s = (industry || "").toLowerCase();
  return (
    s.includes("real estate") ||
    s.includes("realestate") ||
    s.includes("realtor") ||
    s.includes("property")
  );
}

export async function isRgeInstalledForUser(userId: string): Promise<boolean> {
  const install = await storage.getTemplateInstall(userId, RGE_TEMPLATE_ID);
  return !!install && install.installStatus !== "uninstalled";
}

export function contactLeadTypeIsBuyer(contact: Contact): boolean {
  const cf = (contact.customFields || {}) as Record<string, unknown>;
  const lt = String(cf.leadType || "").toLowerCase();
  return lt === "buyer";
}

export async function shouldRunBuyerPreferencePipeline(
  userId: string,
  contact: Contact,
): Promise<{ ok: boolean; reason: string; debug?: Record<string, unknown> }> {
  if (contact.userId !== userId || !(await isInventoryContactEligible(contact, readBuyerPreferenceProfile(contact)))) {
    return { ok: false, reason: "contact_intent_ineligible" };
  }
  const rgeInstalled = await isRgeInstalledForUser(userId);
  if (rgeInstalled) {
    return { ok: true, reason: "rge_installed", debug: { rgeInstalled: true } };
  }
  const bk = await storage.getAiBusinessKnowledge(userId);
  const industry = bk?.industry ?? null;
  if (isRealEstateIndustry(industry)) {
    return {
      ok: true,
      reason: "real_estate_workspace",
      debug: { rgeInstalled: false, industry },
    };
  }
  const isBuyer = contactLeadTypeIsBuyer(contact);
  if (isBuyer) {
    return {
      ok: true,
      reason: "buyer_lead_type",
      debug: { rgeInstalled: false, industry, leadType: "buyer" },
    };
  }
  const cf = (contact.customFields || {}) as Record<string, unknown>;
  return {
    ok: false,
    reason: "not_eligible",
    debug: {
      rgeInstalled: false,
      industry,
      leadType: cf.leadType ?? null,
    },
  };
}

export function readBuyerPreferenceProfile(contact: Contact): BuyerPreferenceProfile {
  const raw = (contact as Contact & { buyerPreferenceProfile?: unknown }).buyerPreferenceProfile;
  return normalizeForDisplay(raw);
}

/** Recover modality from the verified inbound behind an older extracted label.
 * Only search consumers use this projection. Persistence reads the stored profile. */
export async function loadBuyerPreferenceProfileForSearch(contact: Contact, profile = readBuyerPreferenceProfile(contact)): Promise<BuyerPreferenceProfile> {
  const keys = [...buyerAmenityListFields, "additionalRequirements", "pool", "waterfront", "parking"] as const;
  const candidates = keys.flatMap(key => {
    const field = profile[key];
    if (!field?.messageId || field.source !== "explicit" || !isVerifiedAmenityField(field)) return [];
    const labels = Array.isArray(field.value) ? field.value : field.value ? [key] : [];
    const amenities = labels.flatMap(label => buyerAmenityFromLabel(label) ?? []);
    return amenities.some(amenity => !buyerAmenityModeFromEvidence(field.evidence, amenity))
      ? [{ key, field, messageId: field.messageId, amenities }] : [];
  });
  if (!candidates.length) return profile;

  const ids = [...new Set(candidates.map(({ messageId }) => messageId))];
  const messages = await Promise.all(ids.map(id => storage.getMessage(id).catch(() => undefined)));
  const projected = { ...profile };
  for (const { key, field, messageId, amenities } of candidates) {
    const inbound = messages.find(message => message?.id === messageId);
    if (!inbound || inbound.userId !== contact.userId || inbound.contactId !== contact.id ||
        inbound.direction !== "inbound" || inbound.contentType !== "text" ||
        (inbound.generatedBy && inbound.generatedBy !== "human") ||
        (field.conversationId && field.conversationId !== inbound.conversationId)) continue;
    const evidence = customerAuthoredText(inbound.content).slice(0, 200);
    if (amenities.some(amenity => buyerAmenityModeFromEvidence(evidence, amenity))) {
      Object.assign(projected, { [key]: { ...field, evidence, conversationId: inbound.conversationId } });
    }
  }
  return projected;
}

export function readBuyerPreferenceProfileRaw(contact: Contact): unknown {
  return (contact as Contact & { buyerPreferenceProfile?: unknown }).buyerPreferenceProfile ?? {};
}

/** Reload normalized buyer profile from DB — canonical source of truth after persist. */
export async function loadPersistedBuyerPreferenceProfile(
  contactId: string,
): Promise<BuyerPreferenceProfile | null> {
  const contact = await storage.getContact(contactId);
  if (!contact) return null;
  return readBuyerPreferenceProfile(contact);
}

export { formatBuyerPreferenceSummaryForAi };

function parseBudgetToNumber(raw: string): { min?: number; max?: number } {
  const s = raw.replace(/,/g, "").toLowerCase();
  const out: { min?: number; max?: number } = {};
  const upTo = s.match(/(?:up to|under|max|below)\s*\$?\s*([\d.]+)\s*(k|m|million)?/i);
  if (upTo) {
    let n = parseFloat(upTo[1]);
    if (upTo[2] === "k") n *= 1000;
    if (upTo[2] === "m" || upTo[2] === "million") n *= 1_000_000;
    out.max = Math.round(n);
  }
  const from = s.match(/(?:from|at least|over)\s*\$?\s*([\d.]+)\s*(k|m|million)?/i);
  if (from) {
    let n = parseFloat(from[1]);
    if (from[2] === "k") n *= 1000;
    if (from[2] === "m" || from[2] === "million") n *= 1_000_000;
    out.min = Math.round(n);
  }
  const plain = s.match(/\$?\s*([\d.]+)\s*(k|m|million)?/i);
  if (plain && !out.min && !out.max) {
    let n = parseFloat(plain[1]);
    if (plain[2] === "k") n *= 1000;
    if (plain[2] === "m" || plain[2] === "million") n *= 1_000_000;
    out.max = Math.round(n);
  }
  return out;
}

function mapW2Timeline(
  timeline: string,
  now: string,
): NonNullable<BuyerPreferenceExtractionPatch["timeline"]> | undefined {
  const t = timeline.toLowerCase();
  const inf = (confidence: number, value: "asap" | "30d" | "60_90d" | "browsing" | "unknown") => ({
    value,
    source: "inferred" as const,
    confidence,
    updatedAt: now,
  });
  if (t === "asap") return inf(0.72, "asap");
  if (t === "60-90d") return inf(0.7, "60_90d");
  if (t === "browsing") return inf(0.65, "browsing");
  return undefined;
}

/** Bridge W2 custom_fields updates into preference profile (low-friction, no LLM). */
export function buildW2BridgePatch(
  fieldUpdates: Record<string, unknown>,
): BuyerPreferenceExtractionPatch {
  const now = new Date().toISOString();
  const patch: BuyerPreferenceExtractionPatch = {};
  const inf = (confidence: number) =>
    ({ source: "inferred" as const, confidence, updatedAt: now });

  if (typeof fieldUpdates.budgetRange === "string") {
    const { min, max } = parseBudgetToNumber(fieldUpdates.budgetRange);
    if (min != null) patch.priceMin = { value: min, ...inf(0.7) };
    if (max != null) patch.priceMax = { value: max, ...inf(0.75) };
  }
  if (typeof fieldUpdates.timeline === "string") {
    const mapped = mapW2Timeline(fieldUpdates.timeline, now);
    if (mapped) patch.timeline = mapped;
  }
  if (fieldUpdates.financingType === "cash" || fieldUpdates.preApproved === "yes") {
    patch.financingStatus = {
      value: fieldUpdates.financingType === "cash" ? "cash" : "pre_approved",
      ...inf(0.8),
    };
  } else if (fieldUpdates.financingType === "unknown") {
    patch.financingStatus = { value: "exploring", ...inf(0.55) };
  }
  if (fieldUpdates.appointmentIntent === "showing_requested") {
    patch.timeline = { value: "asap", source: "inferred", confidence: 0.68, updatedAt: now };
  }
  return patch;
}

export async function persistBuyerPreferenceProfile(
  contactId: string,
  profile: BuyerPreferenceProfile,
  options?: {
    logActivity?: boolean; userId?: string; conversationId?: string; messageId?: string;
    previous?: { value: unknown }; actor?: "realtor" | "ai" | "customer";
    changedFields?: string[];
    previousSummary?: string;
  },
): Promise<Contact | undefined> {
  logPersistence(contactId, "db_update_payload", {
    profileStatus: profile.profileStatus,
    fieldKeys: Object.keys(profile).filter(
      (k) => !["schemaVersion", "profileStatus", "lastExtractedAt", "lastInboundAt"].includes(k),
    ),
    payloadBytes: JSON.stringify(profile).length,
  });

  const updated = await storage.updateContactBuyerPreferenceProfile(
    contactId,
    profile as Record<string, unknown>,
    {
      skipAutomationHooks: true, expectedWorkspaceUserId: options?.userId,
      expectedBuyerPreferenceProfile: options?.previous,
    },
  );

  if (updated) {
    const saved = readBuyerPreferenceProfileRaw(updated);
    logPersistence(contactId, "db_saved_profile", {
      savedKeys: Object.keys((saved as object) || {}).length,
      savedFieldKeys: Object.keys((saved as object) || {}).filter(
        (k) => !["schemaVersion", "profileStatus", "lastExtractedAt", "lastInboundAt"].includes(k),
      ),
    });
  }
  if (updated && options?.logActivity && options.userId) {
    await channelService.logActivity(
      options.userId,
      contactId,
      options.conversationId,
      "buyer_preference_updated",
      {
        actor: options.actor,
        messageId: options.messageId,
        changedFields: options.changedFields,
        previousSummary: options.previousSummary,
        profileStatus: profile.profileStatus,
        summary: formatBuyerPreferenceSummaryForAi(profile).slice(0, 500),
      },
    );
  }
  return updated;
}

function triggerInventoryMatchRefresh(
  userId: string,
  contactId: string,
  messageId?: string | null,
): void {
  const traceId = resolveBuyerMatchingTraceId(contactId, messageId ?? undefined);
  logBuyerPreferenceFastPath("inventory_refresh_triggered", { contactId, userId, traceId });
  void import("./presence").then(({ notifyUser }) =>
    notifyUser(userId, {
      type: "buyer_preferences_updated",
      contactId,
      buyerMatchingTraceId: traceId,
    }),
  );
}

export function buyerPreferenceEventTime(message: Message): string | undefined {
  const saved = (message.generationMeta as { preferenceEventAt?: string } | null)?.preferenceEventAt;
  return saved && Number.isFinite(Date.parse(saved)) ? saved : message.createdAt?.toISOString();
}

export async function mergeAndPersistBuyerPreferences(
  contact: Contact,
  patch: BuyerPreferenceExtractionPatch,
  meta?: {
    conversationId?: string;
    messageId?: string;
    logActivity?: boolean;
    replaceArrayFields?: PreferenceArrayReplaceKey[];
    clearUnmentionedHardGates?: boolean;
    currentMessagePatch?: BuyerPreferenceExtractionPatch;
    triggerInventoryRefresh?: boolean;
    agentConfirmed?: boolean;
    verifiedInbound?: { id: string; at: string; text?: string };
    clearFields?: (keyof BuyerPreferenceExtractionPatch)[];
    retry?: number;
  },
): Promise<BuyerPreferenceProfile> {
  const patchKeys = patchFieldCount(patch);
  if (patchKeys === 0 && !meta?.agentConfirmed && !meta?.clearFields?.length) {
    debugBuyerPreferenceLog("llm_patch_empty", { contactId: contact.id, skipped: true });
    return (
      (await loadPersistedBuyerPreferenceProfile(contact.id)) ??
      readBuyerPreferenceProfile(contact)
    );
  }

  const freshContact = await storage.getContact(contact.id);
  if (!freshContact || freshContact.userId !== contact.userId) return readBuyerPreferenceProfile(contact);
  const current = readBuyerPreferenceProfile(freshContact);
  const event = meta?.verifiedInbound ?? (meta?.messageId ? await storage.getMessage(meta.messageId) : undefined);
  if (event && "direction" in event && (
    event.userId !== contact.userId || event.contactId !== contact.id || event.direction !== "inbound" ||
    (meta?.conversationId && event.conversationId !== meta.conversationId)
  )) return current;
  const eventAt = event && ("at" in event ? event.at : buyerPreferenceEventTime(event));
  if (eventAt && (event!.id === current.lastMemoryMessageId ||
      (current.lastMemoryAt && eventAt <= current.lastMemoryAt) ||
      (!meta?.verifiedInbound && current.lastInboundAt && eventAt <= current.lastInboundAt) ||
      (meta?.verifiedInbound && current.lastInboundAt && eventAt < current.lastInboundAt) ||
      (current.agentConfirmedAt && eventAt <= current.agentConfirmedAt))) return current;
  if (event && "content" in event && (fairHousingConcern(event.content || "") ||
      (!meta?.agentConfirmed && await isDeliveredShortlistReaction(freshContact, event)))) return current;
  patch = { ...patch };
  if (event && "content" in event && budgetIsConditional(event.content || "")) {
    delete patch.priceMin;
    delete patch.priceMax;
    delete patch.pool;
  }
  const searchText = meta?.verifiedInbound?.text ?? (event && "content" in event ? event.content ?? "" : "");
  const restart = !!searchText && supersedesBuyerSearch(searchText, patch, current);
  if (event && "content" in event && (patch.priceMin || patch.priceMax)) {
    const money = patch.priceMax ?? patch.priceMin!;
    const country = patch.country ?? (!restart ? current.country : undefined);
    const terms = sheetsBudgetTerms([money.evidence], true,
      country?.source !== "inferred" && isVerifiedUsBudgetSearch(country?.value,
        (patch.targetAreas ?? current.targetAreas)?.value[0], searchText));
    if (!restart && (current.priceMin?.source === "realtor" || current.priceMax?.source === "realtor" ||
        current.budgetCurrency?.source === "realtor" || current.budgetPeriod?.source === "realtor")) {
      delete patch.priceMin;
      delete patch.priceMax;
    } else {
      patch.budgetCurrency = { ...money, value: patch.budgetCurrency?.value ?? terms.currency };
      patch.budgetPeriod = { ...money, value: patch.budgetPeriod?.value ?? sheetsBudgetTerms([searchText], true).period };
    }
  }
  if (eventAt) {
    for (const [key, field] of Object.entries(patch)) {
      Object.assign(patch, { [key]: { ...field, updatedAt: eventAt, messageId: event!.id, conversationId: meta?.conversationId } });
    }
  }
  const mergeOptions: BuyerPreferenceMergeOptions | undefined =
    meta?.replaceArrayFields?.length ||
    meta?.clearUnmentionedHardGates ||
    meta?.currentMessagePatch
      ? {
          replaceArrayFields: meta.replaceArrayFields,
          clearUnmentionedHardGates: meta.clearUnmentionedHardGates,
          currentMessagePatch: meta.currentMessagePatch,
        }
      : undefined;
  if (meta?.verifiedInbound && !restart) {
    for (const key of ["mustHaves", "preferredAmenities", "dealBreakers", "additionalRequirements"] as const) {
      const field = patch[key];
      if (field?.value.length && current[key]?.value.length &&
          /\b(?:also|add|too|as well|in addition|también|además)\b|(?:^|\s)(?:גם|בנוסף)\s/iu.test(field.evidence ?? "")) {
        patch[key] = { ...field, value: [...new Set([...current[key]!.value, ...field.value])].slice(0, 30) };
      }
    }
  }
  const base = { ...current };
  if (restart) {
    for (const key of Object.keys(buyerPreferenceExtractionPatchSchema.shape)) {
      delete base[key as keyof BuyerPreferenceExtractionPatch];
    }
  }
  const merged = restart || meta?.verifiedInbound || meta?.agentConfirmed
    ? { ...base, ...patch, lastInboundAt: eventAt ?? base.lastInboundAt,
      ...(restart ? { activeSearchStartedAt: eventAt ?? new Date().toISOString() } : {}) }
    : mergeBuyerPreferenceProfile(
      current,
      patch,
      {
        lastExtractedAt: new Date().toISOString(),
        lastInboundAt: eventAt ?? current.lastInboundAt,
      },
      mergeOptions,
    );

  if (meta?.verifiedInbound) {
    const previousIntent = current.transactionIntent?.value;
    // Confirming the transaction for an existing search is not a buy/rent pivot.
    if (patch.transactionIntent && (previousIntent === "buy" || previousIntent === "rent") &&
        previousIntent !== patch.transactionIntent.value) {
      for (const key of ["priceMin", "priceMax", "budgetCurrency", "budgetPeriod", "conditionalBudgets"] as const) {
        if (!patch[key] && current[key]?.source !== "realtor") delete merged[key];
      }
    }
    merged.lastMemoryAt = meta.verifiedInbound.at;
    merged.lastMemoryMessageId = meta.verifiedInbound.id;
    merged.lastInboundAt = meta.verifiedInbound.at;
  }
  if (patch.priceMax && !patch.priceMin && merged.priceMax?.messageId === patch.priceMax.messageId &&
      (current.budgetCurrency?.value !== merged.budgetCurrency?.value ||
       current.budgetPeriod?.value !== merged.budgetPeriod?.value) &&
      current.priceMin?.source !== "realtor") delete merged.priceMin;
  if (meta?.agentConfirmed) merged.agentConfirmedAt = new Date().toISOString();
  for (const key of meta?.clearFields ?? []) delete merged[key];
  for (const key of ["priceMin", "priceMax", "budgetCurrency", "budgetPeriod"] as const) {
    if (!merged.priceMin && !merged.priceMax) delete merged[key];
  }
  if (merged.budgetCurrency?.value === null && merged.budgetCurrency.source !== "realtor" &&
      !meta?.clearFields?.includes("budgetCurrency")) {
    const currency = resolveHousingBudgetCurrency(merged);
    if (currency) merged.budgetCurrency = { ...merged.budgetCurrency, value: currency };
  }
  merged.profileStatus = deriveProfileStatus(merged);
  const changedFields = Object.keys(buyerPreferenceExtractionPatchSchema.shape).filter(name => {
    const key = name as keyof BuyerPreferenceExtractionPatch;
    return JSON.stringify(current[key]?.value) !== JSON.stringify(merged[key]?.value) ||
      current[key]?.source !== merged[key]?.source;
  });

  const traceId = resolveBuyerMatchingTraceId(contact.id, meta?.messageId, meta?.conversationId);

  if (meta?.clearUnmentionedHardGates) {
    logReplacementSearchTrace("merged_before_save", {
      contactId: contact.id,
      clearUnmentionedHardGates: true,
      previousProfile: snapshotProfileTraceFields(current),
      extractedPatch: snapshotPatchTraceFields(meta.currentMessagePatch ?? patch),
      mergePatch: snapshotPatchTraceFields(patch),
      mergedProfile: snapshotProfileTraceFields(merged),
    });
  }

  logBuyerMatchingTrace({
    step: "merged_profile",
    traceId,
    contactId: contact.id,
    userId: contact.userId,
    messageId: meta?.messageId ?? null,
    conversationId: meta?.conversationId ?? null,
    source: "mergeAndPersistBuyerPreferences",
    layer: "merge",
    previousProfile: snapshotProfileTraceFields(current),
    parsedPatch: snapshotPatchTraceFields(meta?.currentMessagePatch ?? patch),
    mergedProfile: snapshotProfileTraceFields(merged),
  });

  logPersistence(contact.id, "merged_before_save", {
    patchKeys,
    patchFields: Object.keys(patch),
    mergedStatus: merged.profileStatus,
    replaceArrayFields: meta?.replaceArrayFields ?? [],
    mergedFieldKeys: Object.keys(merged).filter(
      (k) => !["schemaVersion", "profileStatus", "lastExtractedAt", "lastInboundAt"].includes(k),
    ),
  });

  const saved = await persistBuyerPreferenceProfile(contact.id, merged, {
    logActivity: (restart || meta?.logActivity) && changedFields.length > 0,
    userId: contact.userId,
    conversationId: meta?.conversationId,
    messageId: meta?.messageId,
    changedFields,
    previousSummary: restart ? formatBuyerPreferenceSummaryForAi(current).slice(0, 500) : undefined,
    actor: meta?.agentConfirmed ? "realtor" : meta?.verifiedInbound ? "customer" : "ai",
    previous: { value: freshContact.buyerPreferenceProfile },
  });
  if (!saved) {
    if ((meta?.retry ?? 0) >= 3) throw new Error("buyer_preference_write_conflict");
    return mergeAndPersistBuyerPreferences(contact, patch, { ...meta, retry: (meta?.retry ?? 0) + 1 });
  }

  if (meta?.triggerInventoryRefresh !== false) {
    triggerInventoryMatchRefresh(contact.userId, contact.id, meta?.messageId);
  }

  const reloaded =
    (await loadPersistedBuyerPreferenceProfile(contact.id)) ?? merged;

  logBuyerMatchingTrace({
    step: "saved_profile",
    traceId,
    contactId: contact.id,
    userId: contact.userId,
    messageId: meta?.messageId ?? null,
    conversationId: meta?.conversationId ?? null,
    source: "mergeAndPersistBuyerPreferences",
    layer: "persist",
    mergedProfile: snapshotProfileTraceFields(merged),
    savedProfile: snapshotProfileTraceFields(reloaded),
  });

  traceBuyerMatchingPipeline({
    traceId,
    contactId: contact.id,
    userId: contact.userId,
    messageId: meta?.messageId ?? null,
    conversationId: meta?.conversationId ?? null,
    source: "mergeAndPersistBuyerPreferences",
    previousProfile: current,
    parsedPatch: meta?.currentMessagePatch ?? patch,
    mergedProfile: merged,
    savedProfile: reloaded,
  });

  if (meta?.clearUnmentionedHardGates) {
    logReplacementSearchTrace("saved_profile_after_db_write", {
      contactId: contact.id,
      savedProfile: snapshotProfileTraceFields(reloaded),
    });
  }

  return reloaded;
}

/**
 * Fast-path extract → persist → reload from DB.
 * Use before AI reply generation so suggest-reply and matching share persisted state.
 */
export async function syncBuyerPreferencesForInboundMessage(input: {
  contact: Contact;
  inboundText: string;
  conversationId?: string;
  messageId?: string;
}): Promise<BuyerPreferenceProfile> {
  const freshContact = (await storage.getContact(input.contact.id)) ?? input.contact;
  const priorProfile = readBuyerPreferenceProfile(freshContact);
  if (looksLikeSystemOrNotificationEmail({ inboundText: input.inboundText })) {
    logBuyerPreferenceFastPath("preference_change_skipped", {
      contactId: input.contact.id,
      reason: "system_or_notification_email",
    });
    return priorProfile;
  }
  if (!hasStrongRealEstateLeadEvidence(input.inboundText) &&
      !(await isInventoryContactEligible(freshContact, priorProfile))) return priorProfile;
  const command = parseBuyerSearchCommand(input.inboundText, priorProfile);
  const fullReplacement = isFullReplacementSearch(
    input.inboundText,
    command.patch,
    priorProfile,
  );
  const traceId = resolveBuyerMatchingTraceId(
    input.contact.id,
    input.messageId,
    input.conversationId,
  );

  logBuyerMatchingTrace({
    step: "message_received",
    traceId,
    contactId: input.contact.id,
    userId: input.contact.userId,
    messageId: input.messageId ?? null,
    conversationId: input.conversationId ?? null,
    source: "syncBuyerPreferencesForInboundMessage",
    layer: "parse",
    message: input.inboundText,
    commandKind: command.kind,
    previousProfile: snapshotProfileTraceFields(priorProfile),
    parsedPatch: snapshotPatchTraceFields(command.patch),
  });

  logReplacementSearchTrace("inbound_received", {
    contactId: input.contact.id,
    inboundText: input.inboundText,
    commandKind: command.kind,
    isFullReplacementSearch: fullReplacement,
    clearUnmentionedHardGates: command.clearUnmentionedHardGates ?? false,
    extractedFields: snapshotPatchTraceFields(command.patch),
    previousProfile: snapshotProfileTraceFields(priorProfile),
  });

  if (command.skipProfileUpdate) {
    debugBuyerPreferenceLog("search_command_followup_skip", {
      contactId: input.contact.id,
      explanation: command.explanation,
    });
    return (
      (await loadPersistedBuyerPreferenceProfile(input.contact.id)) ??
      priorProfile
    );
  }

  let mergedProfile: BuyerPreferenceProfile | null = null;
  const message = input.messageId ? await storage.getMessage(input.messageId) : undefined;
  if (message && await isDeliveredShortlistReaction(freshContact, message)) return priorProfile;
  if (hasInventoryPreferenceSignals(input.inboundText)) {
    mergedProfile = await runFastPathHeuristicPreferenceUpdate(freshContact, input.inboundText, {
      conversationId: input.conversationId,
      messageId: input.messageId,
    });
  }
  const profile =
    (await loadPersistedBuyerPreferenceProfile(input.contact.id)) ??
    readBuyerPreferenceProfile(freshContact);

  if (hasStrongStructuredSearchSignals(input.inboundText)) {
    verifyStrongSearchPersisted({
      contactId: input.contact.id,
      messageId: input.messageId,
      conversationId: input.conversationId,
      source: "syncBuyerPreferencesForInboundMessage",
      command,
      savedProfile: profile,
    });
  }

  traceBuyerMatchingPipeline({
    traceId,
    contactId: input.contact.id,
    userId: input.contact.userId,
    messageId: input.messageId ?? null,
    conversationId: input.conversationId ?? null,
    source: "syncBuyerPreferencesForInboundMessage",
    message: input.inboundText,
    commandKind: command.kind,
    previousProfile: priorProfile,
    parsedPatch: command.patch,
    mergedProfile: mergedProfile ?? profile,
    savedProfile: profile,
  });

  logReplacementSearchTrace("sync_complete", {
    contactId: input.contact.id,
    profileAfterSync: snapshotProfileTraceFields(profile),
  });

  return profile;
}

/** @deprecated Alias — use syncBuyerPreferencesForInboundMessage. */
export async function ensureFastPathBuyerPreferences(
  contact: Contact,
  inboundText: string,
  meta?: { conversationId?: string; messageId?: string },
): Promise<BuyerPreferenceProfile> {
  return syncBuyerPreferencesForInboundMessage({
    contact,
    inboundText,
    conversationId: meta?.conversationId,
    messageId: meta?.messageId,
  });
}

async function runFastPathHeuristicPreferenceUpdate(
  contact: Contact,
  inboundText: string,
  meta?: { conversationId?: string; messageId?: string },
): Promise<BuyerPreferenceProfile | null> {
  if (!hasInventoryPreferenceSignals(inboundText)) return null;

  const freshContact = (await storage.getContact(contact.id)) ?? contact;
  const current = readBuyerPreferenceProfile(freshContact);
  const command = parseBuyerSearchCommand(inboundText, current);

  if (command.skipProfileUpdate) {
    logBuyerPreferenceFastPath("preference_change_skipped", {
      contactId: contact.id,
      userId: contact.userId,
      kind: command.kind,
      explanation: command.explanation,
    });
    return null;
  }

  if (patchFieldCount(command.patch) === 0) return null;

  logBuyerPreferenceFastPath("preference_change_detected", {
    contactId: contact.id,
    userId: contact.userId,
    textLen: inboundText.length,
    commandKind: command.kind,
    signals: command.signals,
    replaceArrayFields: command.replaceArrayFields,
    explanation: formatSearchCommandLog(command),
  });

  const merged = await mergeAndPersistBuyerPreferences(freshContact, command.patch, {
    conversationId: meta?.conversationId,
    messageId: meta?.messageId,
    logActivity: false,
    replaceArrayFields: command.replaceArrayFields,
    clearUnmentionedHardGates: command.clearUnmentionedHardGates,
    currentMessagePatch: command.clearUnmentionedHardGates ? command.patch : undefined,
    triggerInventoryRefresh: true,
  });

  logBuyerPreferenceFastPath("profile_updated", {
    contactId: contact.id,
    userId: contact.userId,
    profileStatus: merged.profileStatus,
    commandKind: command.kind,
    patchFields: Object.keys(command.patch),
    replaceArrayFields: command.replaceArrayFields,
  });

  return merged;
}

/**
 * Inbound entry — strong structured search commands sync before auto-reply/matching;
 * weak/ambiguous messages keep async LLM extraction.
 */
export async function processInboundBuyerPreferencesOnMessage(params: {
  userId: string;
  contact: Contact;
  conversationId?: string;
  messageId?: string;
  inboundText: string;
  triggerSource?: string;
}): Promise<BuyerPreferenceProfile | null> {
  const {
    userId,
    contact,
    conversationId,
    messageId,
    inboundText,
    triggerSource = "channelService",
  } = params;
  const text = (inboundText || "").trim();

  if (looksLikeSystemOrNotificationEmail({ inboundText: text })) {
    logTrigger("extraction_skipped", {
      contactId: contact.id,
      userId,
      triggerSource,
      reason: "system_or_notification_email",
      textLen: text.length,
    });
    return null;
  }

  if (text.length > 0 && detectHighConfidenceBookingIntent(text)) {
    logTrigger("extraction_skipped", {
      contactId: contact.id,
      userId,
      triggerSource,
      reason: "booking_intent_fast_path",
      textLen: text.length,
    });
    return null;
  }

  if (text.length > 0 && text.length < 12 && TRIVIAL_INBOUND_RE.test(text)) {
    logTrigger("extraction_skipped", {
      contactId: contact.id,
      userId,
      triggerSource,
      reason: "trivial_inbound_text",
      textLen: text.length,
    });
    return null;
  }

  const gate = await shouldRunBuyerPreferencePipeline(userId, contact);
  if (!gate.ok) {
    logTrigger("extraction_skipped", {
      contactId: contact.id,
      userId,
      triggerSource,
      reason: gate.reason,
      ...gate.debug,
    });
    return null;
  }

  if (hasStrongStructuredSearchSignals(text)) {
    logTrigger("strong_sync_started", {
      contactId: contact.id,
      userId,
      triggerSource,
      messageId,
      conversationId,
      textLen: text.length,
      traceId: resolveBuyerMatchingTraceId(contact.id, messageId, conversationId),
    });

    const profile = await syncBuyerPreferencesForInboundMessage({
      contact,
      inboundText: text,
      conversationId,
      messageId,
    });

    lastExtractionByContact.set(contact.id, Date.now());
    logTrigger("strong_sync_completed", {
      contactId: contact.id,
      userId,
      triggerSource,
      profileStatus: profile.profileStatus,
      transactionIntent: profile.transactionIntent?.value ?? null,
      priceMax: profile.priceMax?.value ?? null,
    });
    logTrigger("extraction_skipped", {
      contactId: contact.id,
      userId,
      triggerSource,
      reason: "strong_structured_sync_complete",
    });
    return profile;
  }

  scheduleBuyerPreferenceExtraction({
    userId,
    contactId: contact.id,
    conversationId,
    messageId,
    inboundText: text,
    triggerSource,
  });
  return null;
}

async function loadConversationForExtraction(
  contactId: string,
  activeSearchStartedAt?: string,
  limit = 16,
): Promise<{
  history: Array<{ role: string; content: string }>;
  conversationId: string | null;
  channel: string | null;
}> {
  const bundle = await storage.getContactWithConversations(contactId);
  const conversations = bundle?.conversations ?? [];
  const sorted = [...conversations].sort((a, b) => {
    const at = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
    const bt = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
    return bt - at;
  });
  const primary = sorted[0];
  if (!primary) {
    return { history: [], conversationId: null, channel: null };
  }
  const messages = await storage.getMessages(primary.id, limit);
  return {
    history: messages.filter(m => m.direction === "inbound" && (!m.generatedBy || m.generatedBy === "human") &&
      (!activeSearchStartedAt || (buyerPreferenceEventTime(m) ?? "") >= activeSearchStartedAt)).map((m) => ({
      role: "user",
      content: m.content || "",
    })),
    conversationId: primary.id,
    channel: primary.channel ?? null,
  };
}

async function extractPreferencesWithLlm(
  contact: Contact,
  conversation: Array<{ role: string; content: string }>,
): Promise<BuyerPreferenceExtractionPatch> {
  const transcript = buyerPreferenceEvidenceTranscript(conversation);
  if (!transcript) return {};

  const system = `You extract structured home-buyer preferences for a real estate CRM.
Return JSON only matching this shape (omit unknown fields):
{
  "targetAreas": { "value": ["Brickell"], "source": "explicit"|"inferred", "confidence": 0.0-1.0, "updatedAt": "ISO", "evidence": "short quote" },
  "priceMin": { "value": number, ... },
  "priceMax": { "value": number, ... },
  "bedsMin": { "value": number, ... },
  "bathsMin": { "value": number, ... },
  "propertyTypes": { "value": ["condo"|"house"|"townhouse"|"multi_family"|"land"], ... },
  "timeline": { "value": "asap"|"30d"|"60_90d"|"browsing"|"unknown", ... },
  "financingStatus": { "value": "cash"|"pre_approved"|"exploring"|"unknown", ... },
  "pool": { "value": true|false, ... },
  "waterfront": { "value": true|false, ... },
  "modernStyle": { "value": true|false, ... },
  "lowHoa": { "value": true|false, ... },
  "gatedCommunity": { "value": true|false, ... },
  "parking": { "value": true|false, ... },
  "petFriendly": { "value": true|false, ... },
  "investmentIntent": { "value": true|false, ... },
  "mustHaves": { "value": ["string"], ... },
  "dealBreakers": { "value": ["string"], ... }
}
Rules:
- explicit = clearly stated; inferred = weak implication only (confidence <= 0.65).
- Do not invent fields. evidence required when adding a field. In price evidence, quote the original currency code or symbol and rental period when stated.
- Extract only preferences stated by the customer for a property search.
- Dates, invoices, vehicle payments and maintenance are not property criteria.
- Never interpret a calendar date as bed/bath counts.
- Prefer updating only fields supported by the latest messages.`;

  const user = `Customer-authored inbound messages (the only extraction evidence):\n${transcript}`;

  const response = await aiProvider.complete(
    "extraction",
    [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    { jsonMode: true, maxTokens: 900 },
  );

  const rawText =
    typeof response === "string"
      ? response || "{}"
      : (response && typeof response === "object" && "content" in response
          ? String(response.content || "{}")
          : "{}");
  let raw: unknown;
  try {
    raw = JSON.parse(rawText) as unknown;
  } catch {
    debugBuyerPreferenceLog("llm_json_parse_failed", {
      contactId: contact.id,
      rawPreview: rawText.slice(0, 400),
    });
    raw = {};
  }

  logPersistence(contact.id, "llm_raw", {
    rawKeys: raw && typeof raw === "object" ? Object.keys(raw as object) : [],
  });

  let patch = normalizeLlmExtractionPatch(raw);
  logPersistence(contact.id, "normalized_patch", {
    patchKeys: patchFieldCount(patch),
    patchFields: Object.keys(patch),
  });

  if (patchFieldCount(patch) === 0) {
    const heuristic = heuristicPatchFromTranscript(transcript);
    const heuristicKeys = patchFieldCount(heuristic);
    if (heuristicKeys > 0) {
      debugBuyerPreferenceLog("llm_patch_heuristic_fallback", {
        contactId: contact.id,
        heuristicKeys,
        fields: Object.keys(heuristic),
      });
      patch = heuristic;
    } else {
      debugBuyerPreferenceLog("llm_patch_empty_after_normalize", {
        contactId: contact.id,
        transcriptChars: transcript.length,
      });
    }
  }

  return patch;
}

/** A shortlist reaction belongs to the conversation, even if it names a price or amenity. */
async function isDeliveredShortlistReaction(contact: Contact, incoming: Message) {
  if (incoming.userId !== contact.userId || incoming.contactId !== contact.id || incoming.direction !== "inbound" ||
      (incoming.generatedBy && incoming.generatedBy !== "human")) return false;
  const { recoverDeliveredPropertyReaction } = await import("./rgePropertyReaction");
  const reaction = recoverDeliveredPropertyReaction(customerAuthoredText(incoming.content ?? ""));
  if (!reaction) return false;
  const { propertyContinuationAnchor } = await import("./rgePropertyRecommendations");
  const rows = await storage.getMessages(incoming.conversationId, 40);
  const index = rows.findIndex(row => row.id === incoming.id);
  return index >= 0 && !!await propertyContinuationAnchor(rows.slice(0, index + 1), incoming);
}

function groundBuyerExtractionToTurn(patch: BuyerPreferenceExtractionPatch, text: string) {
  const original = customerAuthoredText(text).normalize("NFKC").toLowerCase();
  for (const key of Object.keys(patch) as (keyof BuyerPreferenceExtractionPatch)[]) {
    const quote = patch[key]?.evidence?.normalize("NFKC").toLowerCase().trim();
    if (!quote || !original.includes(quote)) delete patch[key];
  }
  for (const key of ["priceMin", "priceMax"] as const) {
    const field = patch[key];
    if (field && !statedBudgetAmounts(field.evidence ?? "").includes(field.value)) delete patch[key];
  }
  if (budgetIsConditional(original)) {
    // Only verified housing memory can split a conditional budget into separately evidenced amounts.
    for (const key of ["priceMin", "priceMax", "budgetCurrency", "budgetPeriod", "pool", "mustHaves", "preferredAmenities", "dealBreakers"] as const) {
      delete patch[key];
    }
  }
  return patch;
}

export async function runBuyerPreferenceExtraction(
  userId: string,
  contactId: string,
  options?: {
    conversationId?: string;
    messageId?: string;
    inboundText?: string;
    triggerSource?: string;
  },
): Promise<void> {
  const triggerSource = options?.triggerSource ?? "unknown";

  const contact = await storage.getContact(contactId);
  if (!contact || contact.userId !== userId) {
    logTrigger("extraction_skipped", {
      contactId,
      userId,
      triggerSource,
      reason: !contact ? "contact_not_found" : "contact_user_mismatch",
    });
    return;
  }

  const gate = await shouldRunBuyerPreferencePipeline(userId, contact);
  if (!gate.ok) {
    logTrigger("extraction_skipped", {
      contactId,
      userId,
      triggerSource,
      reason: gate.reason,
      ...gate.debug,
    });
    return;
  }

  const event = options?.messageId ? await storage.getMessage(options.messageId) : undefined;
  if (options?.messageId && (!event || event.userId !== userId || event.contactId !== contactId ||
      event.direction !== "inbound" || (event.generatedBy && event.generatedBy !== "human") ||
      (options.conversationId && options.conversationId !== event.conversationId))) return;
  if (event && await isDeliveredShortlistReaction(contact, event)) return;
  const text = (event?.content ?? options?.inboundText ?? "").trim();
  if (text.length > 0) {
    const followupCommand = parseBuyerSearchCommand(text, readBuyerPreferenceProfile(contact));
    if (followupCommand.skipProfileUpdate) {
      logTrigger("extraction_skipped", {
        contactId,
        userId,
        triggerSource,
        reason: "search_command_followup",
        explanation: followupCommand.explanation,
      });
      return;
    }
  }
  if (text.length > 0 && text.length < 12 && TRIVIAL_INBOUND_RE.test(text)) {
    logTrigger("extraction_skipped", {
      contactId,
      userId,
      triggerSource,
      reason: "trivial_inbound_text",
      textLen: text.length,
    });
    return;
  }

  const profile = readBuyerPreferenceProfile(contact);
  const loaded = await loadConversationForExtraction(contactId, profile.activeSearchStartedAt);
  const { conversationId: latestConversationId, channel: latestChannel } = loaded;
  // Historical messages may provide conversational context but must not be
  // reinterpreted as a fresh preference update on a later inbound turn.
  const currentText = text || loaded.history.at(-1)?.content || "";
  const history = currentText ? [{ role: "user", content: currentText }] : [];

  // Limited Use: never auto-send Gmail thread bodies to OpenAI via background extraction.
  if (shouldSkipAutomaticBuyerPreferenceLlmForChannel(latestChannel)) {
    logTrigger("extraction_skipped", {
      contactId,
      userId,
      triggerSource,
      reason: "email_channel_no_automatic_llm",
      channel: "email",
      conversationId: latestConversationId,
      historyMessages: history.length,
      textLen: text.length,
      note: "Skipped OpenAI buyer-preference extraction because the latest conversation is email",
    });
    return;
  }

  if (!history.length && !text) {
    logTrigger("extraction_skipped", {
      contactId,
      userId,
      triggerSource,
      reason: "no_conversation_history",
      textLen: text.length,
    });
    return;
  }

  logTrigger("extraction_started", {
    contactId,
    userId,
    triggerSource,
    gateReason: gate.reason,
    textLen: text.length,
    historyMessages: history.length,
    channel: latestChannel,
    ...gate.debug,
  });

  try {
    const freshForExisting = (await storage.getContact(contactId)) || contact;
    const existing = readBuyerPreferenceProfile(freshForExisting);
    let patch = groundBuyerExtractionToTurn(await extractPreferencesWithLlm(freshForExisting, history), currentText);
    if (text) {
      const command = applyInboundSearchCommandOverrides(patch, text, existing);
      debugBuyerPreferenceLog("search_command_applied", {
        contactId,
        kind: command.kind,
        lockedFields: command.lockedFields,
        explanation: command.explanation,
      });
      if (command.clearUnmentionedHardGates) {
        logReplacementSearchTrace("llm_patch_after_command_override", {
          contactId,
          commandKind: command.kind,
          clearUnmentionedHardGates: true,
          isFullReplacementSearch: isFullReplacementSearch(text, command.patch, existing),
          extractedFields: snapshotPatchTraceFields(command.patch),
          llmPatchAfterStrip: snapshotPatchTraceFields(patch),
          previousProfile: snapshotProfileTraceFields(existing),
        });
      }
    }
    if (patchFieldCount(groundBuyerExtractionToTurn(patch, currentText)) === 0) {
      logTrigger("extraction_completed", {
        contactId,
        userId,
        triggerSource,
        outcome: "empty_patch",
        gateReason: gate.reason,
      });
      return;
    }

    const fresh = (await storage.getContact(contactId)) || contact;
    const searchCommand = text
      ? parseBuyerSearchCommand(text, readBuyerPreferenceProfile(fresh))
      : null;
    const replaceArrayFields = searchCommand?.replaceArrayFields ?? [];
    const merged = await mergeAndPersistBuyerPreferences(fresh, patch, {
      conversationId: options?.conversationId,
      messageId: options?.messageId,
      logActivity: true,
      replaceArrayFields,
      clearUnmentionedHardGates: searchCommand?.clearUnmentionedHardGates,
      currentMessagePatch:
        searchCommand?.clearUnmentionedHardGates ? searchCommand.patch : undefined,
    });
    logTrigger("extraction_completed", {
      contactId,
      userId,
      triggerSource,
      outcome: "persisted",
      gateReason: gate.reason,
      profileStatus: merged.profileStatus,
      patchKeys: patchFieldCount(patch),
    });
  } catch (err) {
    logTrigger("extraction_completed", {
      contactId,
      userId,
      triggerSource,
      outcome: "error",
      error: err instanceof Error ? err.message : String(err),
    });
    debugBuyerPreferenceLog("extract_failed", {
      userId,
      contactId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function scheduleBuyerPreferenceExtraction(params: {
  userId: string;
  contactId: string;
  conversationId?: string;
  messageId?: string;
  inboundText?: string;
  w2FieldUpdates?: Record<string, unknown>;
  /** Where the schedule call originated (channelService, workflowEngine, …). */
  triggerSource?: string;
}): void {
  const {
    userId,
    contactId,
    conversationId,
    messageId,
    inboundText,
    w2FieldUpdates,
    triggerSource = "schedule",
  } = params;
  const text = (inboundText || "").trim();

  if (looksLikeSystemOrNotificationEmail({ inboundText: text })) {
    logTrigger("extraction_skipped", {
      contactId,
      userId,
      triggerSource,
      reason: "system_or_notification_email",
      textLen: text.length,
    });
    return;
  }

  if (text.length > 0 && detectHighConfidenceBookingIntent(text)) {
    logTrigger("extraction_skipped", {
      contactId,
      userId,
      triggerSource,
      reason: "booking_intent_fast_path",
      textLen: text.length,
    });
    return;
  }

  if (text.length > 0 && text.length < 12 && TRIVIAL_INBOUND_RE.test(text)) {
    logTrigger("extraction_skipped", {
      contactId,
      userId,
      triggerSource,
      reason: "trivial_inbound_text",
      textLen: text.length,
    });
    return;
  }

  const inventoryFastPath = hasInventoryPreferenceSignals(text);
  const strongStructured = hasStrongStructuredSearchSignals(text);
  const now = Date.now();
  const last = lastExtractionByContact.get(contactId) || 0;
  const debounceRemainingMs = DEBOUNCE_MS - (now - last);
  if (!inventoryFastPath && now - last < DEBOUNCE_MS) {
    logTrigger("extraction_skipped", {
      contactId,
      userId,
      triggerSource,
      reason: "debounce",
      debounceRemainingMs,
      textLen: text.length,
    });
    return;
  }

  logTrigger("extraction_triggered", {
    contactId,
    userId,
    triggerSource,
    textLen: text.length,
    inventoryFastPath,
    hasW2FieldUpdates: !!(w2FieldUpdates && Object.keys(w2FieldUpdates).length > 0),
    conversationId,
    messageId,
    traceId: resolveBuyerMatchingTraceId(contactId, messageId, conversationId),
  });

  setImmediate(() => {
    void (async () => {
      const contact = await storage.getContact(contactId);
      if (!contact) {
        logTrigger("extraction_skipped", {
          contactId,
          userId,
          triggerSource,
          reason: "contact_not_found",
        });
        return;
      }

      const gate = await shouldRunBuyerPreferencePipeline(userId, contact);
      if (!gate.ok) {
        logTrigger("extraction_skipped", {
          contactId,
          userId,
          triggerSource,
          reason: gate.reason,
          ...gate.debug,
        });
        return;
      }

      if (strongStructured) {
        logTrigger("extraction_skipped", {
          contactId,
          userId,
          triggerSource,
          reason: "strong_structured_deferred_to_sync",
        });
        return;
      }

      // Only arm debounce once we know extraction will run (gate passed).
      lastExtractionByContact.set(contactId, Date.now());

      if (w2FieldUpdates && Object.keys(w2FieldUpdates).length > 0) {
        const bridge = buildW2BridgePatch(w2FieldUpdates);
        if (Object.keys(bridge).length > 0) {
          await mergeAndPersistBuyerPreferences(contact, bridge, {
            conversationId,
            messageId,
            logActivity: false,
          });
        }
      }

      if (inventoryFastPath && text) {
        const fastPathMerged = await runFastPathHeuristicPreferenceUpdate(contact, text, {
          conversationId,
          messageId,
        });
        if (fastPathMerged) {
          const reloaded =
            (await loadPersistedBuyerPreferenceProfile(contactId)) ??
            readBuyerPreferenceProfile(contact);
          const postFastPathCommand = parseBuyerSearchCommand(text, reloaded);
          if (postFastPathCommand.clearUnmentionedHardGates) {
            logTrigger("extraction_skipped", {
              contactId,
              userId,
              triggerSource,
              reason: "full_replacement_fast_path_complete",
              commandKind: postFastPathCommand.kind,
            });
            return;
          }
        }
      }

      await runBuyerPreferenceExtraction(userId, contactId, {
        conversationId,
        messageId,
        inboundText: text,
        triggerSource,
      });
    })().catch((err) => {
      debugBuyerPreferenceLog("schedule_error", {
        contactId,
        triggerSource,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  });
}

/** Light manual edits from Inbox UI (explicit source, confidence 1). */
export function buildExplicitPatchFromSimpleBody(
  body: Record<string, unknown>,
): BuyerPreferenceExtractionPatch {
  const now = new Date().toISOString();
  const explicit = <T>(value: T) => ({
    value,
    source: "explicit" as const,
    confidence: 1,
    updatedAt: now,
  });
  const patch: BuyerPreferenceExtractionPatch = {};

  for (const key of ["budgetCurrency", "budgetPeriod", "moveTimeline", "country", "interiorSize", "lotSize",
    "preferredAmenities", "additionalRequirements", "dealBreakers", "transactionIntent"] as const) {
    if (body[key] === undefined) continue;
    const parsed = buyerPreferenceExtractionPatchSchema.shape[key].safeParse(explicit(body[key]));
    if (parsed.success) Object.assign(patch, { [key]: parsed.data });
  }

  if (Array.isArray(body.targetAreas)) {
    const areas = body.targetAreas.map(String).map((s) => s.trim()).filter(Boolean);
    if (areas.length) patch.targetAreas = explicit(areas);
  }
  if (typeof body.priceMax === "number" && Number.isFinite(body.priceMax)) {
    patch.priceMax = explicit(body.priceMax);
  }
  if (typeof body.priceMin === "number" && Number.isFinite(body.priceMin)) {
    patch.priceMin = explicit(body.priceMin);
  }
  if (typeof body.bedsMin === "number" && Number.isFinite(body.bedsMin)) {
    patch.bedsMin = explicit(body.bedsMin);
  }
  if (typeof body.bathsMin === "number" && Number.isFinite(body.bathsMin)) {
    patch.bathsMin = explicit(body.bathsMin);
  }
  if (Array.isArray(body.propertyTypes) && body.propertyTypes.length) {
    patch.propertyTypes = explicit(
      body.propertyTypes as NonNullable<BuyerPreferenceExtractionPatch["propertyTypes"]>["value"],
    );
  }
  if (typeof body.timeline === "string" && body.timeline) {
    patch.timeline = explicit(body.timeline as NonNullable<BuyerPreferenceExtractionPatch["timeline"]>["value"]);
  }
  if (typeof body.financingStatus === "string" && body.financingStatus) {
    patch.financingStatus = explicit(
      body.financingStatus as NonNullable<BuyerPreferenceExtractionPatch["financingStatus"]>["value"],
    );
  }
  if (Array.isArray(body.mustHaves)) {
    const items = body.mustHaves.map(String).map((s) => s.trim()).filter(Boolean);
    if (items.length) patch.mustHaves = explicit(items);
  }
  return patch;
}

export async function applyManualBuyerPreferencePatch(
  userId: string,
  contactId: string,
  patch: BuyerPreferenceExtractionPatch,
  clearFields?: (keyof BuyerPreferenceExtractionPatch)[],
): Promise<BuyerPreferenceProfile | null> {
  const contact = await storage.getContact(contactId);
  if (!contact || contact.userId !== userId) return null;

  const now = new Date().toISOString();
  const explicitPatch: BuyerPreferenceExtractionPatch = {};
  for (const [key, field] of Object.entries(patch)) {
    if (!field || typeof field !== "object" || !("value" in field)) continue;
    explicitPatch[key as keyof BuyerPreferenceExtractionPatch] = {
      value: field.value,
      source: "realtor",
      confidence: 1,
      updatedAt: now,
    } as never;
  }

  const valid = buyerPreferenceExtractionPatchSchema.parse(explicitPatch);
  return mergeAndPersistBuyerPreferences(contact, valid, { logActivity: true, agentConfirmed: true, clearFields });
}
