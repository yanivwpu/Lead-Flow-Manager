import { addressCustomer, containsCustomerNameQuestion, extractCustomerName, type CustomerRapport } from "@shared/customerRapport";
import { buyerAmenityLabels, type BuyerAmenity, type resolveBuyerAmenities } from "@shared/buyerAmenities";
import { readExplicitPoolBudget } from "@shared/inventory/sheetsMatchPrice";
import { customerAuthoredText, matchPropertyBedBath } from "@shared/buyerPreferenceEvidence";
import { findExplicitBudgetAmount } from "@shared/inventory/sheetsMatchPrice";
import { budgetIsConditional, heuristicPatchFromInboundText } from "@shared/buyerPreferenceExtractionNormalize";
import { canInterpretHousingContinuation, classifyRgeWhatsAppTurn, fairHousingConcern, housingLanguage, isContextualHousingCandidate, normalizeHousingBedroomCounts, normalizeHousingMinimumArea, renewedHousingSearchArea, statedPoolPreference } from "@shared/rgeWhatsAppReplyPolicy";
import type { Message } from "@shared/schema";
import { findW2BudgetAmount, getW2QualificationLanguage } from "./w2QualificationLanguage";
import { RGE_WHATSAPP_REPLY_JOB } from "./rgeWhatsAppOutbox";

const fields = ["geography", "budget", "size", "timing"] as const;
type ObjectiveField = typeof fields[number];
export type HousingQuestion = ObjectiveField | "transaction";
type Kind = ContextualHousingKind | "accessibility";
type Locale = "en" | "es" | "he";
type Criteria = Partial<Record<ObjectiveField, string>> & {
  pool?: "required" | "preferred" | "excluded";
  amenities?: ReturnType<typeof resolveBuyerAmenities>;
  amenityBudgets?: { amenity: BuyerAmenity; amount: string }[];
  bathrooms?: string;
  squareFeet?: string;
  squareFeetMinimum?: boolean;
  propertyType?: string;
  conditionalBudget?: string;
  budgetCondition?: string;
};
export type HousingContext = {
  kind: Kind; locale: Locale; criteria: Criteria; ask: HousingQuestion | null; epoch: number;
  scope?: "search_summary";
};
export type CriteriaFollowUp = { field: ObjectiveField; value: string; alreadyKnown: boolean };

/** A summary establishes the search topic without reserving an answer or identifying a listing. */
export function housingSearchSummaryContext(context: HousingContext): HousingContext {
  return { ...context, ask: null, scope: "search_summary" };
}

export function isUnpromptedHousingFragment(text: string, context: HousingContext) {
  const normalized = text.normalize("NFKC").trim().toLowerCase().replace(/[.!?。！？]+$/u, "").trim();
  if (/^(?:yes|no|yeah|yep|ok(?:ay)?|sure|right|correct|that['’]s (?:right|correct)|thanks|thank you|exacto|correcto|s[ií]|claro|vale|gracias|כן|לא|בסדר|נכון|בדיוק|תודה|buy|rent|comprar|alquilar|לקנות|לשכור)$/u.test(normalized)) return true;
  const criteria = criteriaIn(normalized, "budget", context.locale);
  return Boolean(criteria.size || criteria.timing && criteria.timing === normalized ||
    criteria.budget && (criteria.budget.toLowerCase() === normalized || numericBudget(normalized)));
}

function mergeHousingCriteria(previous: Criteria | undefined, captured: Criteria): Criteria {
  // A different property type starts a new set of property requirements.
  const base = captured.propertyType && previous?.propertyType && captured.propertyType !== previous.propertyType
    ? { geography: previous.geography, budget: previous.budget, timing: previous.timing }
    : previous;
  const criteria = { ...base, ...captured };
  if (captured.budget && !captured.conditionalBudget) {
    delete criteria.conditionalBudget;
    delete criteria.budgetCondition;
  }
  return criteria;
}

const placeLabel = /^(?:location|area|ubicaci[oó]n|zona|מיקום|אזור)[ ]*:[ ]*(.{1,55})$/iu;
const placeName = /^(?:[\p{Lu}][\p{L}'-]{1,22})(?: (?:[\p{Lu}][\p{L}'-]{1,22}|de|del|la)){0,3}$/u;

const budgetPrefix = /(?:\b(?:budget|presupuesto)\b|תקציב)(?: {1,4}(?:is|of|es(?: de)?|de|של))?[ :]{0,4}(?:(?:around|about|approximately|aproximadamente|unos|כ-?) {1,4})?/iu;
const bareBudgetCue = new RegExp(budgetPrefix.source + String.raw`([0-9][0-9.,]{0,15})(?![\p{L}\p{N}.,-]| {1,4}(?:bedrooms?|rooms?|sq|habitaciones?|dormitorios?|חדרים)\b)`, "iu");
const standaloneBudgetPrefix = new RegExp(String.raw`^(?:actually, )?(?:my |mi )?` + budgetPrefix.source, "iu");
const bareBudget = /^(?:[0-9]{1,9}|[0-9]{1,3}(?:,[0-9]{3}){1,2}|[0-9]{1,3}(?:\.[0-9]{3}){1,2})$/u;

function numericBudget(value?: string) {
  const token = value?.replace(/[.]$/, "");
  return token && bareBudget.test(token) ? token : undefined;
}

function geographicAnswer(text: string, expected?: HousingQuestion | null, knownGeography?: string) {
  const explicit = placeLabel.exec(text)?.[1] ||
    /^(?:actually, )?(?:change|switch) (?:the |my )?(?:location|area) to (.{1,55}?)[.!?]?$/iu.exec(text)?.[1];
  if (explicit) return explicit.replace(/[.!?]$/u, "");
  const named = /^(?:[Ii]n|[Ee]n) (.{1,55}?)[.!?]?$/u.exec(text)?.[1];
  if (named && placeName.test(named) &&
      (expected === "geography" || named.toLowerCase() === knownGeography?.toLowerCase())) return named;
  const bare = text.replace(/[.!?]$/u, "");
  return expected === "geography" && placeName.test(bare) ? bare : undefined;
}

function isProtectedGeographicCriterion(place: string) {
  return fairHousingConcern("Only " + place) || /\b(?:adults? only|child.free|sin niñ[oa]s?)\b|למבוגרים בלבד/iu.test(place);
}

function criteriaIn(text: string, expected?: HousingQuestion | null, locale?: Locale, knownGeography?: string): Criteria {
  const raw = text.trim().normalize("NFKC");
  if (!raw || raw.length > 180 || fairHousingConcern(raw)) return {};
  const budget = raw.replace(standaloneBudgetPrefix, "");
  const amount = findW2BudgetAmount(budget, getW2QualificationLanguage(raw) ?? getW2QualificationLanguage(locale === "he" ? "תקציב" : locale === "es" ? "presupuesto" : ""));
  if (amount && [amount, amount + ".", amount + ","].includes(budget)) return { budget: amount };
  const bare = (budget !== raw || expected === "budget") ? numericBudget(budget) : undefined;
  if (bare) return { budget: bare };
  const size = /^([1-9][0-9]?)[ ]*(?:beds?|bedrooms?|habitaciones?|dormitorios?|חדר(?:ים|י שינה)?)[.!]?$/iu.exec(normalizeHousingBedroomCounts(raw))?.[1];
  if (size) return { size };
  const timing = /^(?:(?:move.in|moving|available|mudanza|entrada|כניסה|מעבר)[ :]{1,4})?((?:in |en |בעוד )?[1-9][0-9]?[ ]*(?:days?|weeks?|months?|d[ií]as?|semanas?|mes(?:es)?|ימים|שבועות|חודשים)|(?:next|this) (?:month|week)|(?:este|el pr[oó]ximo) mes|חודש הבא|החודש|\d{4}-\d{2}-\d{2}|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[ ]+[0-3]?\d)[.!]?$/iu.exec(raw)?.[1];
  if (timing) return { timing };
  const geography = geographicAnswer(raw, expected, knownGeography);
  if (geography && !isProtectedGeographicCriterion(geography) && /^\p{L}{2,24}(?:[ '-]\p{L}{1,24}){0,3}$/u.test(geography) &&
      !/\b(?:call|text|meet|dinner|birthday|thanks|hello|happy|friday|weekend|good|are|you|my|kids|school|family|people|llama|hola|gracias|familia|gente|white|black|christian|muslim|jewish)\b|תתקשר|תשלח|תודה|שלום|משפחה|ילדים|יהודי|מוסלמי|ערבי/iu.test(geography)) return { geography };
  return {};
}

function priorContext(message: Message | undefined, inbound: Message, epoch: number): HousingContext | undefined {
  if (message?.direction !== "outbound" || message.userId !== inbound.userId ||
      message.conversationId !== inbound.conversationId || message.contactId !== inbound.contactId ||
      message.generatedBy !== "ai_brain" || !["sent", "delivered", "read"].includes(message.status) ||
      !message.createdAt || !inbound.createdAt || inbound.createdAt.getTime() < message.createdAt.getTime() ||
      inbound.createdAt.getTime() - message.createdAt.getTime() > 86_400_000) return;
  const meta = message.generationMeta as { source?: string; housingContext?: HousingContext } | null;
  const context = meta?.housingContext;
  if (meta?.source === RGE_WHATSAPP_REPLY_JOB && context?.epoch === epoch &&
      ["buyer", "seller", "rental", "housing_search", "accessibility"].includes(context.kind) &&
      ["en", "es", "he"].includes(context.locale)) return context;
}

export const HOUSING_CONTINUATION_HISTORY_LIMIT = 40;
const INTERVENING_CUSTOMER_HISTORY_LIMIT = 6;

export function housingContinuationAnchor(rows: Message[], epoch: number,
  onRejection?: (reason: string, row?: Message) => void) {
  const reject = (reason: string, row?: Message) => {
    onRejection?.(reason, row);
    return undefined;
  };
  const inbound = rows.at(-1);
  if (!inbound?.createdAt || !canInterpretHousingContinuation(inbound.content ?? "")) return reject("inbound_ineligible", inbound);

  const unanswered: Array<{ id: string; content: string }> = [];
  for (let index = rows.length - 2; index >= Math.max(0, rows.length - HOUSING_CONTINUATION_HISTORY_LIMIT); index--) {
    const row = rows[index];
    if (row.userId !== inbound.userId || row.contactId !== inbound.contactId || row.conversationId !== inbound.conversationId ||
        !row.createdAt || row.createdAt > inbound.createdAt) return reject("scope_or_order", row);
    if (inbound.createdAt.getTime() - row.createdAt.getTime() > 86_400_000) return reject("outside_anchor_window", row);

    if (row.direction === "outbound") {
      const meta = row.generationMeta as { source?: string } | null;
      // A failed reply was never part of the customer's conversation.
      if (row.status === "failed" && row.generatedBy === "ai_brain" && meta?.source === RGE_WHATSAPP_REPLY_JOB) continue;
      // Stop at the latest other outbound. In particular, never cross a human
      // reply or inherit state from before an AI pause/resume.
      const context = priorContext(row, inbound, epoch);
      if (!context || !row.content) {
        const housing = (row.generationMeta as { housingContext?: HousingContext } | null)?.housingContext;
        return reject(row.generatedBy !== "ai_brain" ? "non_ai_outbound" :
          !["sent", "delivered", "read"].includes(row.status) ? "outbound_not_delivered" :
          meta?.source !== RGE_WHATSAPP_REPLY_JOB ? "different_ai_source" :
          !housing ? "missing_housing_context" : housing.epoch !== epoch ? "different_generation_epoch" :
          !row.content ? "empty_outbound" : "invalid_housing_context", row);
      }
      const history = verifiedHousingHistory([...rows.slice(0, index + 1), inbound], context);
      return {
        reply: row, context, history, unanswered: unanswered.slice(0, INTERVENING_CUSTOMER_HISTORY_LIMIT).reverse(),
        unansweredCount: unanswered.length,
      };
    }

    if (row.direction !== "inbound" || row.contentType !== "text" || (row.generatedBy && row.generatedBy !== "human") ||
        !canInterpretHousingContinuation(row.content ?? "") || fairHousingConcern(row.content ?? "")) return reject("intervening_inbound_ineligible", row);
    unanswered.push({ id: row.id, content: customerAuthoredText(row.content).slice(0, 600) });
  }
  return reject("history_exhausted");
}

/** Identity answers may continue a verified search only in response to our own prompt. */
export function housingNameAcknowledgment(
  anchor: ReturnType<typeof housingContinuationAnchor>,
  inquiry: string,
  savedName: string | null | undefined,
) {
  if (!savedName || !anchor || anchor.unansweredCount || anchor.reply.contentType !== "text" ||
      !containsCustomerNameQuestion(anchor.reply.content) || fairHousingConcern(inquiry) ||
      !["buyer", "rental", "housing_search"].includes(anchor.context.kind)) return;
  const candidate = extractCustomerName(inquiry, true);
  if (!candidate?.nameOnly || candidate.name !== savedName) return;
  return {
    en: `Thanks, ${savedName}. If there’s a feature you’d like me to prioritize in your property search, let me know.`,
    es: `Gracias, ${savedName}. Si hay alguna característica que quieras priorizar en tu búsqueda, dímelo.`,
    he: `תודה, ${savedName}. אם יש משהו שחשוב לך במיוחד בחיפוש הנכס, אפשר לעדכן אותי.`,
  }[anchor.context.locale];
}

export type HousingRecallTopic = "name" | "search" | "name_and_search";

function housingRecallClauses(inquiry: string) {
  const text = inquiry.normalize("NFKC").trim().toLowerCase();
  const separators = {
    en: /(?:[,:;!?\n]|\.(?=\s)|\band\b)/u,
    es: /(?:[,:;!?¿¡\n]|\.(?=\s)|\by\b)/u,
    he: /(?:[,:;!?\n]|\.(?=\s)|\s+ו(?=\p{Script=Hebrew}))/u,
  };
  const locale = housingLanguage(text);
  const clauses = text.split(separators[locale])
    .map(clause => clause.trim().replace(/[.!?]+$/u, ""))
    .filter(clause => clause && !/^(?:hi|hey|hello|please|hola|por favor|שלום|היי|בבקשה)$/u.test(clause));
  return { locale, clauses };
}

export function isCompoundHousingRecall(inquiry: string) {
  return housingRecallClauses(inquiry).clauses.length > 1;
}

/** Every clause must ask for supported data. Outside a recent exchange, the
 * search itself also needs an explicit housing subject. */
export function recoverHousingRecall(inquiry: string, scope: "recent_exchange" | "saved_search" = "recent_exchange"): HousingRecallTopic | undefined {
  const { locale, clauses } = housingRecallClauses(inquiry);
  const grammar = {
    en: {
      prefix: /^(?:(?:can|could|would|will|do) you )?(?:please )?/u,
      name: /^(?:(?:remind me(?: of)?|tell me|recall|remember|repeat) my (?:preferred |first |full )?name|what(?:['’]s| is) my (?:preferred |first |full )?name|(?:(?:tell me|remind me) )?what name (?:do you |did you |you )(?:have|save|use)(?: on file)? for me)$/u,
      search: /^(?:where did we (?:leave off|stop)|what (?:(?:property|housing|search) )?(?:preferences|criteria|requirements) (?:did i (?:give|tell|send) you|(?:did|have) i share(?:d)? with you|do you have (?:saved|on file) for me)|what (?:kind|type|sort) of (?:property|home|house|place) (?:am i|i am|i['’]m) looking for|what do you have (?:saved|on file) for my (?:home|house|property|housing|real estate) search|(?:summari[sz]e|recap|restate|remind me(?: (?:of|about))?|tell me about) (?:(?:what we (?:discussed|covered|agreed on) (?:about|for) )?(?:my|our|the) (?:(?:home|house|property|housing|real estate) )?search(?: (?:criteria|preferences|details|requirements))?|(?:my|our|the) (?:property|housing|search) (?:criteria|preferences)))$/u,
      housingSubject: /\b(?:property|housing|home|house|real estate)\b/u,
    },
    es: {
      prefix: /^(?:(?:por favor )?(?:puedes |podr[ií]as )?)/u,
      name: /^(?:(?:me )?(?:recordar|recuerdas|dices|decir|rec[uú]erdame|dime)(?: me)? mi nombre|cu[aá]l es mi nombre|c[oó]mo me llamo)$/u,
      search: /^(?:(?:en )?qu[eé] quedamos|qu[eé] (?:tipo|clase) de (?:casa|vivienda|propiedad|inmueble) (?:busco|estoy buscando)|(?:me )?(?:resume|resumes|resumir|recuerda|recuerdas|recordar|rec[uú]erdame|repasa|repasar)(?: me)? (?:(?:los criterios de |las preferencias de |lo que hablamos (?:sobre|de) )?(?:mi|nuestra|la) b[uú]squeda(?: de (?:casa|vivienda|propiedad))?|mis preferencias (?:de vivienda|inmobiliarias)))$/u,
      housingSubject: /\b(?:casa|vivienda|propiedad|inmueble|inmobiliarias)\b/u,
    },
    he: {
      prefix: /^(?:בבקשה )?(?:אפשר |תוכל(?:י)? )?/u,
      name: /^(?:(?:להזכיר|תזכיר(?:י)?|לומר|תגיד(?:י)?) לי (?:את )?(?:שמי|השם שלי)|איך קוראים לי)$/u,
      search: /^(?:איפה עצרנו|(?:לסכם|תסכם(?:י)?|להזכיר|תזכיר(?:י)?) (?:לי )?(?:את )?(?:(?:מה (?:ש?סיכמנו|שדיברנו עליו) )?בחיפוש(?: הנכס| שלי)?|(?:פרטי |העדפות )?חיפוש הנכס(?: שלי)?|ההעדפות שלי בחיפוש))$/u,
      housingSubject: /(?:^| )הנכס(?: |$)/u,
    },
  }[locale];
  const topics = new Set<"name" | "search">();
  for (const clause of clauses) {
    const request = clause.replace(grammar.prefix, "");
    if (grammar.name.test(request)) {
      topics.add("name");
    } else if (grammar.search.test(request) && (scope === "recent_exchange" || grammar.housingSubject.test(request))) {
      topics.add("search");
    } else {
      return;
    }
  }
  if (!topics.size) return;
  return topics.has("name") && topics.has("search") ? "name_and_search" : topics.has("name") ? "name" : "search";
}

/** A renewed search has a stated action and housing subject, with no implied listing or old question. */
export function requestsSavedHousingSearch(inquiry: string) {
  const { locale, clauses } = housingRecallClauses(inquiry);
  if (clauses.length !== 1) return false;
  return {
    en: /^(?:(?:can|could|would|shall) (?:we|you)(?: please)? |(?:i['’]d like|i want) to )?(?:help me )?(?:(?:resume|restart|continue|pick up|get back to) (?:my|our|the) (?:(?:home|house|property|housing|real estate|apartment) (?:search|hunt)|search for (?:a |an )?(?:home|house|property|apartment))|(?:keep|continue) (?:looking|searching) for (?:a |an )?(?:home|house|property|apartment|homes|properties|apartments) (?:that (?:fit|match)(?:s)? (?:my|our) (?:criteria|preferences)|using (?:my|our) saved preferences))(?: again)?$/u,
    es: /^(?:(?:podemos|puedes|podr[ií]amos|podr[ií]as|quiero|quisiera) )?(?:retomar|reanudar|continuar|seguir con) (?:mi|nuestra|la) (?:b[uú]squeda (?:de |para comprar |para alquilar )(?:una? )?(?:casa|vivienda|propiedad|apartamento|piso)|b[uú]squeda inmobiliaria)(?: de nuevo)?$/u,
    he: /^(?:(?:אפשר|אני רוצה|נוכל) )?(?:להמשיך(?: את| עם)? |לחזור ל|לחדש את )(?:ה?חיפוש (?:אחר |של )?(?:ה?נכס|ה?דירה|ה?בית)|לחפש (?:נכס|דירה|בית))(?: שלי)?(?: שוב)?$/u,
  }[locale].test(clauses[0]);
}

function isRepeatedReadBack(anchor: NonNullable<ReturnType<typeof housingContinuationAnchor>>, inquiry: string) {
  const normalized = (value: string) => value.normalize("NFKC").toLowerCase()
    .replace(/[’‘]/gu, "'").trim().replace(/[.!?]+$/u, "").replace(/\s+/gu, " ");
  return anchor.unansweredCount === anchor.unanswered.length &&
    anchor.unanswered.every(turn => normalized(turn.content) === normalized(inquiry));
}

export function housingRecallContext(
  anchor: ReturnType<typeof housingContinuationAnchor>,
  inquiry: string,
  request: HousingRecallTopic,
) {
  const meta = anchor?.reply.generationMeta as { pendingRealtorRequestId?: string; realtorHandoff?: unknown } | null;
  if (!anchor || (anchor.unansweredCount && !isRepeatedReadBack(anchor, inquiry)) || meta?.pendingRealtorRequestId || meta?.realtorHandoff ||
      !["buyer", "rental", "housing_search"].includes(anchor.context.kind) ||
      !canInterpretHousingContinuation(inquiry) || fairHousingConcern(inquiry)) return;
  if (isCompoundHousingRecall(inquiry) && recoverHousingRecall(inquiry) !== request) return;
  // Read-back is scoped to the current verified conversation. For identity,
  // also require a literal indication of the customer's own name in this turn.
  if (request !== "search" &&
      !/\b(?:my (?:preferred |first |full )?name|what (?:do|did|would|should) you call me|what name (?:do|did) you (?:have|save|use) for me|mi nombre|c[oó]mo me llamo)\b|(?:את )?שמי|השם שלי|איך קוראים לי/iu.test(inquiry.normalize("NFKC"))) return;
  return {
    request,
    context: { ...anchor.context, locale: housingLanguage(inquiry) },
  };
}

function formatRecallTiming(timing: string | undefined, locale: Locale) {
  if (!timing || locale === "en") return timing;
  const duration = /^(?:(?:within|in) (?:the next )?)?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten) (day|week|month)s?[.!]?$/iu.exec(timing.trim());
  if (!duration) return timing;
  const numbers = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
  const count = Number(duration[1]) || numbers.indexOf(duration[1].toLowerCase()) + 1;
  return count > 0 ? new Intl.NumberFormat(locale, {
    style: "unit", unit: duration[2].toLowerCase(), unitDisplay: "long",
  }).format(count) : timing;
}

export function renderHousingRecall(request: HousingRecallTopic,
  { locale, kind, criteria }: HousingContext, name: string | null, saved = false) {
  const identity = request === "search" ? "" : name ? {
    en: `Yes, I have your name as ${name}.`, es: `Sí, tengo tu nombre como ${name}.`, he: `כן, השם ששמור אצלי הוא ${name}.`,
  }[locale] : {
    en: "I don’t have a confirmed preferred name for you yet.",
    es: "Aún no tengo un nombre preferido confirmado para ti.",
    he: "עדיין אין לי שם מועדף שאישרת.",
  }[locale];
  if (request === "name") return identity;
  const typeNames = {
    house: { en: "house", es: "casa", he: "בית" },
    condo: { en: "condo", es: "apartamento", he: "דירה" },
    townhouse: { en: "townhouse", es: "casa adosada", he: "בית טורי" },
    multi_family: { en: "multifamily property", es: "inmueble multifamiliar", he: "נכס רב־משפחתי" },
    land: { en: "land", es: "terreno", he: "מגרש" },
  } as const;
  const propertyType = typeNames[criteria.propertyType as keyof typeof typeNames]?.[locale];
  const { geography, size, bathrooms, budget, pool } = criteria;
  const timing = formatRecallTiming(criteria.timing, locale);
  const amenities = [...(criteria.amenities ?? []).filter(item => item.amenity !== "pool"),
    ...(pool ? [{ amenity: "pool" as const, mode: pool }] : [])];
  const amenityDetails = (["required", "preferred", "excluded"] as const).flatMap(mode => {
    const labels = amenities.filter(item => item.mode === mode).map(item => buyerAmenityLabels[item.amenity][locale]);
    if (!labels.length) return [];
    const list = new Intl.ListFormat(locale).format(labels);
    return [{
      en: { required: `${list} as a requirement`, preferred: `${list} as a preference`, excluded: `without ${list}` },
      es: { required: `${list} como requisito`, preferred: `${list} como preferencia`, excluded: `sin ${list}` },
      he: { required: `${list} כדרישת חובה`, preferred: `עדיפות ל${list}`, excluded: `בלי ${list}` },
    }[locale][mode]];
  });
  const englishPropertyAmenity = {
    pool: "with a pool", garage: "with a garage", waterfront: "on the waterfront",
    parking: "with parking", outdoorSpace: "with outdoor space",
  };
  const conditional = (criteria.amenityBudgets ?? []).map(({ amenity, amount }) => ({
    en: `Up to ${amount} for a property ${englishPropertyAmenity[amenity]}.`,
    es: `Hasta ${amount} para un inmueble con ${buyerAmenityLabels[amenity].es}.`,
    he: `עד ${amount} לנכס עם ${buyerAmenityLabels[amenity].he}.`,
  }[locale]));
  const details = {
    en: [[propertyType, geography && `in ${geography}`].filter(Boolean).join(" "), size && `${size} bedrooms`, bathrooms && `${bathrooms} bathrooms`,
      ...amenityDetails, budget && `a budget of ${budget}`, timing && `timing: ${timing}`],
    es: [[propertyType, geography && `en ${geography}`].filter(Boolean).join(" "), size && `${size} dormitorios`, bathrooms && `${bathrooms} baños`,
      ...amenityDetails, budget && `un presupuesto de ${budget}`, timing && `plazo: ${timing}`],
    he: [[propertyType, geography && `באזור ${geography}`].filter(Boolean).join(" "), size && `${size} חדרי שינה`, bathrooms && `${bathrooms} חדרי רחצה`,
      ...amenityDetails, budget && `תקציב של ${budget}`, timing && `מועד: ${timing}`],
  }[locale].filter((value): value is string => Boolean(value));
  const prefix = identity ? identity + " " : "";
  if (!details.length) return prefix + {
    en: "I don’t have specific property criteria confirmed yet.",
    es: "Aún no tengo criterios específicos confirmados para la búsqueda.",
    he: "עדיין אין לי פרטים מאומתים על הנכס הרצוי.",
  }[locale];
  const summary = new Intl.ListFormat(locale).format(details);
  const search = {
    en: kind === "buyer" ? "home purchase" : kind === "rental" ? "rental" : "property",
    es: kind === "buyer" ? " de compra" : kind === "rental" ? " de alquiler" : "",
    he: kind === "buyer" ? " לקנייה" : kind === "rental" ? " להשכרה" : "",
  }[locale];
  return prefix + (saved ? {
    en: `For your ${search} search, I have these saved preferences: ${summary}.`,
    es: `Estas son las preferencias que tengo guardadas para tu búsqueda${search}: ${summary}.`,
    he: `אלה ההעדפות ששמורות אצלי לחיפוש${search}: ${summary}.`,
  } : {
    en: `Here’s what I have for your ${search} search: ${summary}.`,
    es: `Estos son los criterios de tu búsqueda${search}: ${summary}.`,
    he: `אלה הפרטים ששמורים לחיפוש${search}: ${summary}.`,
  })[locale] + (conditional.length ? " " + conditional.join(" ") : "");
}

export function renderHousingApprovalReply(
  context: HousingContext,
  inquiry: string,
  hasMatches: boolean,
  rapport?: CustomerRapport,
  followUp?: CriteriaFollowUp,
  usingSavedCriteria = false,
) {
  const { locale, criteria } = context;
  const pending = {
    en: "I found a few options for your search. They’re awaiting your Realtor’s review before I can share them.",
    es: "Encontré algunas opciones para tu búsqueda. Tu agente inmobiliario las tiene pendientes de revisión antes de que pueda compartirlas.",
    he: "מצאתי כמה אפשרויות שמתאימות לחיפוש שלך. הן ממתינות לבדיקת המתווך לפני שאוכל לשתף אותן.",
  }[locale];
  const status = hasMatches ? usingSavedCriteria ? pending : {
    en: "I found some potential matches and flagged them for your Realtor to review.",
    es: "Encontré algunas opciones que podrían encajar y las marqué para que tu agente inmobiliario las revise.",
    he: "מצאתי כמה נכסים שעשויים להתאים והעברתי אותם לבדיקת המתווך.",
  }[locale] : {
    en: "I couldn’t verify any matches in the connected inventory. I’ve flagged your search for your Realtor to check.",
    es: "No pude verificar opciones que coincidan en el inventario conectado. He marcado tu búsqueda para que tu agente inmobiliario la revise.",
    he: "לא הצלחתי לאמת נכסים מתאימים במלאי המחובר. העברתי את החיפוש לבדיקה של המתווך.",
  }[locale];
  const poolPreference = !budgetIsConditional(inquiry) && statedPoolPreference(inquiry);
  const acknowledgeTimeline = {
    en: "I’ll keep your timeline in mind.",
    es: "Tendré en cuenta tu plazo.",
    he: "אקח בחשבון את המועד שמתאים לך.",
  }[locale];
  const detail = poolPreference && criteria.pool !== "excluded" ? {
    en: "I’ll prioritize properties with a pool.",
    es: "Daré prioridad a las propiedades con piscina.",
    he: "אתן עדיפות לנכסים עם בריכה.",
  }[locale] : followUp && !followUp.alreadyKnown
    ? followUp.field === "timing" ? acknowledgeTimeline : housingFallback(context, followUp, [], inquiry).draft
    : undefined;
  return detail ? `${addressCustomer(detail, rapport)} ${status}` : status;
}

export type HousingContinuationUpdate = {
  transaction?: string;
  geography?: string; budget?: string; size?: string; timing?: string;
  propertyType?: string; pool?: { evidence: string; preference: "required" | "preferred" | "excluded" };
  budgetCondition?: string;
};

/** The interpreter supplies literal evidence. The server owns what becomes search state. */
export function applyHousingContinuation(context: HousingContext, inquiry: string, updates: HousingContinuationUpdate, answersQuestion: boolean) {
  const source = inquiry.normalize("NFKC").toLowerCase();
  const quoted = (value?: string) => value && source.includes(value.normalize("NFKC").toLowerCase()) &&
    !fairHousingConcern(value) ? value : undefined;
  const supportsTransaction = ["buyer", "rental", "housing_search"].includes(context.kind);
  // The continuation classifier has accepted the topic. Read a positive,
  // first-person commitment even if it omitted the transaction field.
  const commitments = supportsTransaction ? [...source.matchAll(
    /(?:^|[.!?] +)(?:(?:i|we)(?:['’]m|['’]re| am| are| have)? +)(?:ready|planning|looking|hoping|want|intend|decided) to (buy|purchase|rent|lease)\b/gu,
  )].map(match => /^(?:buy|purchase)$/u.test(match[1]) ? "buy" : "rent") : [];
  const explicitTransaction = new Set(commitments);
  const transactionEvidence = quoted(updates.transaction);
  const transaction = explicitTransaction.size === 1 ? commitments[0] : transactionEvidence;
  const purchase = transaction && /^(?:buy(?:ing)?|purchase|comprar|compra|לקנות|לרכוש)$/iu.test(transaction);
  const rent = transaction && /^(?:rent(?:ing)?|lease|alquilar|rentar|alquiler|לשכור|שכירות)$/iu.test(transaction);
  if (updates.transaction && (!transactionEvidence || (!purchase && !rent) || !supportsTransaction)) return;
  const kind = purchase ? "buyer" : rent ? "rental" : context.kind;
  const place = quoted(updates.geography);
  const geography = place && criteriaIn("Location: " + place, null, context.locale).geography;
  const amount = quoted(updates.budget);
  const budget = amount && (
    findW2BudgetAmount(amount, getW2QualificationLanguage(amount) ??
      getW2QualificationLanguage(context.locale === "es" ? "presupuesto" : context.locale === "he" ? "תקציב" : "budget")) ??
    findExplicitBudgetAmount(amount) ?? numericBudget(amount)
  );
  const timing = quoted(updates.timing);
  const sizeText = quoted(updates.size);
  const size = sizeText && (criteriaIn(sizeText, "size", context.locale).size ??
    (/^[1-9][0-9]?$/u.test(sizeText) ? sizeText : undefined));
  const preferredPool = !budgetIsConditional(inquiry) && !updates.budgetCondition && statedPoolPreference(inquiry);
  const propertyText = quoted(updates.propertyType) ?? (preferredPool || undefined);
  const propertyTypes = propertyText && heuristicPatchFromInboundText(propertyText).propertyTypes?.value;
  const propertyType = propertyTypes && propertyTypes.length === 1 ? propertyTypes[0] : undefined;
  const condition = quoted(updates.budgetCondition);
  const poolEvidence = quoted(updates.pool?.evidence) ??
    (updates.pool && !updates.budgetCondition && inboundCriteria(inquiry, context.locale).pool === updates.pool.preference ? inquiry : undefined);
  const poolIsConditional = poolEvidence && (condition
    ? condition.toLowerCase().includes(poolEvidence.toLowerCase()) ||
      poolEvidence.toLowerCase().includes(condition.toLowerCase())
    : budgetIsConditional(inquiry));
  const pool = preferredPool ? (context.criteria.pool === "required" ? "required" : "preferred") :
    poolEvidence && !poolIsConditional && (!updates.budgetCondition || condition) ? updates.pool?.preference : undefined;
  if (condition && fairHousingConcern("Only " + condition)) return;
  const captured: Criteria = {
    ...(geography ? { geography } : {}), ...(size ? { size } : {}), ...(timing ? { timing } : {}),
    ...(propertyType ? { propertyType } : {}), ...(pool ? { pool } : {}),
    ...(budget && condition ? { conditionalBudget: budget, budgetCondition: condition } :
      budget && !updates.budgetCondition && !budgetIsConditional(inquiry) ? { budget } : {}),
  };
  if (Object.keys(updates).length && !transaction && !Object.keys(captured).length) return;
  const previous = kind === context.kind || context.kind === "housing_search"
    ? context.criteria : { geography: context.criteria.geography };
  return { ...context, kind, criteria: mergeHousingCriteria(previous, captured),
    ask: answersQuestion || kind !== context.kind ? null : context.ask };
}

function inboundCriteria(raw: string, locale: Locale): Criteria {
  const text = customerAuthoredText(raw);
  if (!text || fairHousingConcern(text)) return {};
  const propertyFacts = heuristicPatchFromInboundText(text);
  const normalized = normalizeHousingBedroomCounts(text);
  const rooms = /\b([1-9][0-9]?)[-‐‑ ]+(?:beds?|bedrooms?)(?: *, *| +(?:and +)?)([1-9][0-9]?)[-‐‑ ]+(?:baths?|bathrooms?)\b/iu.exec(normalized)
    ?? matchPropertyBedBath(text);
  const shortBeds = rooms && Number(rooms[1]) >= 1 && Number(rooms[1]) <= 20 ? String(Number(rooms[1])) : undefined;
  const bathrooms = shortBeds && rooms && Number(rooms[2]) >= 1 && Number(rooms[2]) <= 20 ? String(Number(rooms[2])) : undefined;
  const propertyType = propertyFacts.propertyTypes?.value.length === 1
    ? propertyFacts.propertyTypes.value[0] : undefined;
  const floorArea = bathrooms
    ? /\b(at least|around|about|approximately) ([1-9][0-9]{2,4}|[1-9][0-9]?,[0-9]{3}) (?:sq\.? ?ft\b|ft\.?[²2]|square feet\b)/iu.exec(normalizeHousingMinimumArea(text))
    : undefined;
  const internationalAmount = propertyFacts.priceMax && findExplicitBudgetAmount(text);
  const amount = findW2BudgetAmount(text, getW2QualificationLanguage(text)) || internationalAmount ||
    numericBudget(bareBudgetCue.exec(text)?.[1]);
  const timing = /(?:\b(?:mov(?:e|ing)(?: in)?|relocat(?:e|ing)|mud(?:arme|arnos|anza))\b|לעבור|מעבר)[ \t]{0,4}(?:(?:in|within|in about|en|dentro de|בעוד|תוך)[ \t]{1,4})?(?:the next[ \t]{1,4})?((?:[1-9][0-9]?|one|two|three|four|five|six|un|dos|tres|cuatro|cinco|seis|אחד|שני|שלושה|שלוש)[ \t-]{1,4}(?:days?|weeks?|months?|días?|semanas?|mes(?:es)?|ימים|שבועות|חודשים))(?![\p{L}\p{N}])/iu.exec(text)?.[1];
  const bedrooms = /\b([1-9][0-9]?)[-‐‑ ]+(?:beds?|bedrooms?|habitaciones?|dormitorios?|חדרים)(?![\p{L}\p{N}])/iu.exec(normalized)?.[1];
  // Only echo a literal place following a housing term, with a clear end to the name.
  const latinPlace = /\b(?:house|home|apartment|condo|townhouse|casa|apartamento|piso|vivienda)(?: unifamiliar| (?:with|without) (?:a )?pool| [1-9][0-9]?[-‐‑ ]+bedrooms?(?: (?:[1-9][0-9]?|one|two|three|four|five) baths?)?(?: [0-9]{3,5} (?:sq[ .]?ft\.?|ft\.?[²2]|square feet))?)? (?:in|en) ([\p{Lu}][\p{L}'-]{1,22}(?: (?:[\p{Lu}][\p{L}'-]{1,22}|de|del|la)){0,3})(?=$|[,;.!?]| (?:with|under|within|up to|for|con) | [1-9][0-9]?[-‐‑ ]+(?:beds?|bedrooms?|habitaciones?|dormitorios?)\b)/u.exec(normalized)?.[1];
  const hebrewPlace = /(?:דירה|בית)(?: חד[-־ ]משפחתי)? ב([א-ת]{2,24}(?:[-־ ][א-ת]{2,24}){0,2}?)(?=$|[,;.!?]| (?:עם|בתקציב|עד) )/u.exec(text)?.[1];
  const locationStarts = [...text.toLowerCase().matchAll(/\b(?:in|en) +/gu)];
  const explicitAreas = (propertyFacts.targetAreas?.value ?? []).filter(area => locationStarts.some(match => {
    const tail = text.slice(match.index + match[0].length).toLowerCase();
    return tail.startsWith(area.toLowerCase()) && !/^[\p{L}\p{N}-]/u.test(tail.slice(area.length));
  }));
  const place = renewedHousingSearchArea(text) ?? latinPlace ?? hebrewPlace ?? (explicitAreas.length === 1 ? explicitAreas[0] : undefined);
  const geography = place && criteriaIn("Location: " + place).geography;
  const pool = /\b(?:without (?:a )?pool|no pool)\b/iu.test(text) ? "excluded" :
    statedPoolPreference(text) ? "preferred" : /\bwith (?:a )?pool\b(?! table)/iu.test(text) ? "required" : undefined;
  return {
    ...criteriaIn(text, null, locale),
    ...(amount && !budgetIsConditional(text) ? { budget: amount } : {}),
    ...(timing ? { timing } : {}),
    ...(bedrooms || shortBeds ? { size: bedrooms || shortBeds } : {}),
    ...(bathrooms ? { bathrooms } : {}),
    ...(floorArea ? { squareFeet: floorArea[2], squareFeetMinimum: floorArea[1].toLowerCase() === "at least" } : {}),
    ...(propertyType ? { propertyType } : {}),
    ...(geography ? { geography } : {}),
    ...(pool && !budgetIsConditional(text) ? { pool } : {}),
  };
}

/** Only a contiguous, short burst may span the gap before the next accepted reply. */
function recentHousingContext(rows: Message[], inbound: Message, epoch: number) {
  const earlier = rows.slice(-7, -1);
  const fragments: Message[] = [];
  for (let i = earlier.length - 1; i >= 0; i--) {
    const candidate = earlier[i];
    if (candidate.userId !== inbound.userId || candidate.conversationId !== inbound.conversationId ||
        candidate.contactId !== inbound.contactId || !candidate.createdAt || !inbound.createdAt) return;
    let anchor: HousingContext | undefined;
    if (candidate.direction === "outbound") {
      const meta = candidate.generationMeta as { source?: string } | null;
      // Failed RGE attempts do not establish context or break a recent verified thread.
      if (candidate.status === "failed" && candidate.generatedBy === "ai_brain" &&
          meta?.source === RGE_WHATSAPP_REPLY_JOB) continue;
      anchor = priorContext(candidate, inbound, epoch);
      if (!anchor) return;
    } else {
      const elapsed = inbound.createdAt.getTime() - candidate.createdAt.getTime();
      if (candidate.contentType !== "text" || (candidate.generatedBy && candidate.generatedBy !== "human") ||
          elapsed < 0 || elapsed > 120_000) return;
      const text = candidate.content || "";
      const result = classifyRgeWhatsAppTurn(text);
      if (result.kind === "fair_housing" || result.kind === "human_review") return;
      if (result.kind !== "unverified_intent") {
        anchor = { ...result, epoch, ask: null, criteria: inboundCriteria(text, result.locale) };
      }
    }
    if (!anchor) {
      fragments.unshift(candidate);
      continue;
    }
    let captured: Criteria = {};
    for (const fragment of fragments) {
      const answer = criteriaIn(fragment.content || "", anchor.ask, anchor.locale, anchor.criteria.geography);
      if (!Object.keys(answer).length) return;
      captured = { ...captured, ...answer };
    }
    return { context: { ...anchor, criteria: { ...anchor.criteria, ...captured } }, captured, acceptedReply: candidate.direction === "outbound" };
  }
}

export type ContextualHousingKind = "buyer" | "seller" | "rental" | "housing_search";

const standaloneAvailabilityQuestion = /^(?:do you have any(?: available)?|any (?:available|matches|listings)|can you show me (?:some|any)|what(?:'s| is) available|¿(?:tienen algun[oa]s?|hay (?:alg[oú]n|alguna|algo)(?: disponible)?)|יש לכם משהו פנוי|יש לכם נכסים זמינים|יש משהו זמין)\??$/iu;
export function isHousingAvailabilityFollowUp(text: string) {
  const inquiry = text.trim();
  return standaloneAvailabilityQuestion.test(inquiry) ||
    /^(?:do you have (?:anything|any (?:matching )?(?:properties|listings|homes|apartments))(?: available| that (?:match|fit)(?: my criteria)?)?|¿(?:tienen|hay) (?:propiedades|inmuebles|pisos) (?:disponibles|que encajen)|(?:האם )?יש(?: לכם)? נכסים (?:שמתאימים|מתאימים|זמינים))[?？]?$/iu.test(inquiry);
}

export function requestsHousingOptions(text: string) {
  return /(?:^|[.!?] +)(?:(?:yes|sure)[,! ]+)?(?:please +)?(?:can|could|would) you (?:help (?:me|us) )?(?:find|suggest|recommend|show|send) (?:me |us )?(?:(?:some|a few|matching|suitable) )*(?:options|listings|properties|homes|apartments|something suitable)\b/iu.test(text);
}

export function recoverHousingContinuation(context: HousingContext, inquiry: string) {
  const text = inquiry.trim();
  if (!canInterpretHousingContinuation(text) || fairHousingConcern(text)) return;
  const budget = context.kind === "buyer" ? readExplicitPoolBudget(text) : undefined;
  const propertyRequest = /^[,.]?[ \t]*(?:(?:can|could) you (?:show|send) me (?:some )?(?:matching properties|matching listings|available homes)|(?:please )?send (?:some )?matching (?:homes|listings))[?!.]?$/iu;
  if (budget && propertyRequest.test(budget.remainder)) {
    return { availabilityRequest: true, updates: { budget: budget.stretchQuote, budgetCondition: budget.condition } };
  }
  if ((context.kind === "buyer" || context.kind === "rental") &&
      (isHousingAvailabilityFollowUp(text) || propertyRequest.test(text))) {
    return { availabilityRequest: true, updates: {} };
  }
  if (/^(?:(?:can|could|would) (?:you (?:have|ask) )?(?:the|my) realtor (?:to )?call me|please ask (?:the|my) realtor to call me|¿(?:puede|podría) llamarme el agente|אפשר שהמתווך יתקשר אליי)[.?!]?$/iu.test(text)) {
    return { availabilityRequest: false, updates: {}, handoffEvidence: text };
  }
  if (/^(?:how (?:do|would) (?:i|we) (?:arrange|schedule|book) a (?:showing|tour|visit)|(?:can|could) i (?:see|visit|tour) (?:the |this |that )?(?:property|house|condo|apartment)|¿cómo puedo (?:coordinar|programar) una visita|איך אפשר לתאם ביקור)[.?!]?$/iu.test(text)) {
    return { availabilityRequest: false, updates: {}, journey: "showing" as const };
  }
  // A current, independently recognizable housing search permits a clarification
  // even if the interpreter fails. Earlier housing turns alone are insufficient.
  if (contextualHousingEvidence(text)) {
    return { availabilityRequest: false, updates: {} };
  }
}

const availabilityQuestion = /(?:^(?:do you have any(?: available)?|any (?:available|matches|listings)|can you show me (?:some|any))\??$|\b(?:do you have any\?|can you show me (?:some|any)\??|what(?:'s| is) available\??)$|(?:¿tienen algun[oa]s?\?|¿hay (?:alg[oú]n|alguna|algo)(?: disponible)?\?)$|(?:יש לכם משהו פנוי|יש לכם נכסים זמינים|יש משהו זמין)\??$)/iu;

export function contextualHousingEvidence(text: string) {
  if (!isContextualHousingCandidate(text)) return false;
  return Object.keys(inboundCriteria(text, classifyRgeWhatsAppTurn(text).locale)).length > 0;
}

function isPurchaseBudget(text: string, budget?: string) {
  // Only use a six-figure dollar budget to resolve an already verified housing search. Rental terms win.
  if (!budget || /\b(?:rent(?:al|ing)?|lease|monthly|annually|yearly|weekly|per\s+(?:month|week|year)|a\s+(?:month|week|year)|p\.?m\.?)\b|\/\s*(?:mo(?:nth)?|wk|yr)\b/iu.test(text)) return false;
  const amount = /^\$\s*([0-9]{1,9}(?:\.[0-9]{1,2})?)(?:\s*(k|million))?$/iu.exec(budget.replace(/,/g, ""));
  if (!amount) return false;
  const unit = amount[2]?.toLowerCase();
  return Number(amount[1]) * (unit === "k" ? 1000 : unit === "million" ? 1_000_000 : 1) >= 100_000;
}

export function resolveHousingConversation(rows: Message[], epoch: number, contextualKind?: ContextualHousingKind) {
  const inbound = rows.at(-1);
  const text = inbound?.content || "";
  const direct = classifyRgeWhatsAppTurn(text);
  const contextualCriteria = direct.kind === "unverified_intent" && isContextualHousingCandidate(text)
    ? inboundCriteria(text, direct.locale) : undefined;
  const contextualIntent = direct.locale === "en" && contextualCriteria && isPurchaseBudget(customerAuthoredText(text), contextualCriteria.budget)
    ? "buyer" : contextualKind;
  const classification = contextualIntent && contextualCriteria && Object.keys(contextualCriteria).length
    ? { ...direct, kind: contextualIntent } : direct;
  const prior = inbound ? recentHousingContext(rows, inbound, epoch) : undefined;
  const previous = prior?.context;
  if (classification.kind === "human_review" || classification.kind === "fair_housing") return { classification };
  const geographic = geographicAnswer(text.trim(), previous?.ask, previous?.criteria.geography);
  if (previous && (fairHousingConcern(text) || (geographic && isProtectedGeographicCriterion(geographic)))) return { classification: { kind: "fair_housing", locale: previous.locale } as const };
  if (classification.kind === "unverified_intent" && previous && previous.scope !== "search_summary" &&
      ["housing_search", "buyer", "rental"].includes(previous.kind)) {
    const answer = text.trim().toLowerCase().replace(/[.!?]$/u, "");
    const rental = /^(?:rent|to rent|renting|alquilar|alquiler|לשכור|שכירות)$/u.test(answer);
    const buyer = /^(?:buy|to buy|buying|comprar|compra|לקנות|רכישה)$/u.test(answer);
    if ((rental && previous.kind !== "buyer") || (buyer && previous.kind !== "rental")) {
      const kind = rental ? "rental" : "buyer";
      const context = { ...previous, kind, ask: null } as const;
      return { classification: { kind, locale: context.locale }, context, captured: context.criteria };
    }
  }
  if (classification.kind === "unverified_intent") {
    if (prior?.acceptedReply && previous && (previous.kind === "buyer" || previous.kind === "rental") &&
        isHousingAvailabilityFollowUp(text)) {
      return { classification: { kind: previous.kind, locale: previous.locale }, context: previous, captured: {} };
    }
    if (previous?.scope === "search_summary") return { classification, verifiedContext: previous };
    const answer = criteriaIn(text, previous?.ask, previous?.locale, previous?.criteria.geography);
    const field = fields.find(key => answer[key] !== undefined);
    const value = field && answer[field];
    if (!previous || !field || !value) return { classification, verifiedContext: previous };
    const context = { ...previous, criteria: mergeHousingCriteria(previous.criteria, answer) };
    const followUp: CriteriaFollowUp = { field, value, alreadyKnown: previous.criteria[field]?.toLowerCase() === value.toLowerCase() };
    return {
      classification: { kind: context.kind, locale: context.locale },
      context,
      captured: { ...prior?.captured, ...answer },
      followUp,
    };
  }
  const captured = contextualCriteria ?? inboundCriteria(text, classification.locale);
  const sameTopic = previous?.kind === classification.kind ? previous : undefined;
  const context: HousingContext = {
    ...classification, epoch, ask: null, criteria: mergeHousingCriteria(sameTopic?.criteria, captured),
  };
  const followUp: CriteriaFollowUp | undefined = sameTopic && captured.geography &&
    sameTopic.criteria.geography && captured.geography.toLowerCase() !== sameTopic.criteria.geography.toLowerCase()
    ? { field: "geography", value: captured.geography, alreadyKnown: false } : undefined;
  return { classification, context, captured, followUp };
}

/** Limit model history to the current, contiguous verified housing conversation. */
export function verifiedHousingHistory(rows: Message[], context: HousingContext) {
  const inbound = rows.at(-1);
  const history: Array<{ role: "assistant" | "user"; content: string }> = [];
  if (!inbound?.createdAt) return history;
  for (let i = rows.length - 2; i >= Math.max(0, rows.length - 7); i--) {
    const row = rows[i];
    if (row.userId !== inbound.userId || row.contactId !== inbound.contactId || row.conversationId !== inbound.conversationId ||
        !row.createdAt || row.createdAt > inbound.createdAt || inbound.createdAt.getTime() - row.createdAt.getTime() > 86_400_000) break;
    if (row.direction === "outbound") {
      const meta = row.generationMeta as { source?: string } | null;
      if (row.status === "failed" && row.generatedBy === "ai_brain" && meta?.source === RGE_WHATSAPP_REPLY_JOB) continue;
      if (priorContext(row, inbound, context.epoch)?.kind !== context.kind) break;
      if (row.content) history.unshift({ role: "assistant", content: row.content.slice(0, 600) });
    } else {
      const next = rows[i + 1];
      const interpreted = priorContext(next, inbound, context.epoch)?.kind === context.kind &&
        (next.generationMeta as { inboundMessageId?: string } | null)?.inboundMessageId === row.id;
      if (row.contentType !== "text" || (row.generatedBy && row.generatedBy !== "human") ||
          (!interpreted && resolveHousingConversation(rows.slice(0, i + 1), context.epoch).context?.kind !== context.kind)) break;
      const content = customerAuthoredText(row.content).slice(0, 1200);
      if (content) history.unshift({ role: "user", content });
    }
  }
  return history;
}

const prompts = {
  en: { transaction: "Are you looking to rent or buy?", geography: "Which area should the Realtor focus on?", budget: "What budget range works for you?",
    size: "How many bedrooms are you looking for?", timing: "When are you hoping to move?", sellerTiming: "When are you hoping to sell?",
    captured: "Thanks, I have those details.", complete: "The Realtor can review these details and confirm next steps.",
    availability: "The Realtor can check what’s currently available.",
    labels: { geography: "area", budget: "budget", size: "bedrooms", timing: "timing" } },
  es: { transaction: "¿Buscas alquilar o comprar?", geography: "¿En qué zona quieres que se enfoque el agente?", budget: "¿Qué rango de presupuesto te conviene?",
    size: "¿Cuántos dormitorios buscas?", timing: "¿Cuándo esperas mudarte?", sellerTiming: "¿Cuándo esperas vender?",
    captured: "Gracias, ya tengo esos datos.", complete: "El agente puede revisar estos datos y confirmar los próximos pasos.",
    availability: "El agente puede comprobar qué propiedades están disponibles en este momento.",
    labels: { geography: "zona", budget: "presupuesto", size: "dormitorios", timing: "fecha" } },
  he: { transaction: "האם ברצונך לשכור או לקנות?", geography: "באיזה אזור כדאי למתווך להתמקד?", budget: "איזה טווח תקציב מתאים לך?",
    size: "כמה חדרי שינה דרושים לך?", timing: "מתי מתאים לך לעבור?", sellerTiming: "מתי מתאים לך למכור?",
    captured: "תודה, הפרטים נקלטו.", complete: "המתווך יכול לבדוק את הפרטים ולאשר את הצעדים הבאים.",
    availability: "המתווך יכול לבדוק אילו נכסים זמינים כרגע.",
    labels: { geography: "אזור", budget: "תקציב", size: "חדרי שינה", timing: "מועד" } },
} as const;

function housingQuestion(context: HousingContext, ask: HousingQuestion) {
  const language = prompts[context.locale];
  return ask === "timing" && context.kind === "seller" ? language.sellerTiming : language[ask];
}

export function availableHousingQuestions(context: HousingContext): HousingQuestion[] {
  if (context.kind === "housing_search") return ["transaction"];
  const applicable = context.kind === "seller" ? ["geography", "timing"] : fields;
  return fields.filter((field) => applicable.includes(field) && !context.criteria[field]);
}

/** Acknowledgment derived entirely from the verified turn and search. */
export function housingFallback(context: HousingContext, followUp: CriteriaFollowUp | undefined,
  questions: HousingQuestion[], inquiry: string, previousReply?: string, availabilityRequest?: boolean) {
  const language = prompts[context.locale];
  const question = questions.find(topic => !previousReply?.includes(housingQuestion(context, topic))) ?? null;
  if (followUp) {
    const label = language.labels[followUp.field];
    const draft = {
      en: {
        geography: `Got it. I’ll focus on ${followUp.value}.`,
        budget: `Got it. I’ll use ${followUp.value} as the budget.`,
        size: `Got it, ${followUp.value} bedrooms.`,
        timing: `Thanks. I’ll keep your timing in mind (${followUp.value}).`,
      }[followUp.field],
      es: `De acuerdo. Tendré en cuenta ${followUp.value} como ${label}.`,
      he: `הבנתי. אקח בחשבון את הפרט שציינת לגבי ${label} (${followUp.value}).`,
    }[context.locale];
    return { draft, question: null };
  }
  const inventory = (context.kind === "buyer" || context.kind === "rental") && (availabilityRequest || availabilityQuestion.test(inquiry.trim()));
  if (inventory && !question) {
    const alternative = {
      en: "I don’t have a verified shortlist to share yet.",
      es: "Todavía no tengo una selección verificada para compartir.",
      he: "עדיין אין לי רשימת נכסים מאומתת לשיתוף.",
    }[context.locale];
    return { draft: alternative, question: null };
  }
  const { conditionalBudget, budgetCondition, timing } = context.criteria;
  if (conditionalBudget && budgetCondition) {
    const draft = {
      en: `Got it. Your budget can go up to ${conditionalBudget} under that condition (${budgetCondition})${timing ? `, and your timing is ${timing}` : ""}.`,
      es: `Entendido. Tu presupuesto puede llegar a ${conditionalBudget} con la condición indicada (${budgetCondition})${timing ? ` y tu plazo es ${timing}` : ""}.`,
      he: `הבנתי. התקציב יכול להגיע ל־${conditionalBudget} בתנאי שציינת (${budgetCondition})${timing ? `, והמועד הוא ${timing}` : ""}.`,
    }[context.locale];
    return { draft, question: null };
  }
  if (question) return { draft: housingQuestion(context, question), question };
  const grounded = renderHousingPlan(context, context.criteria, null);
  return { draft: grounded === previousReply ? language.complete : grounded, question: null };
}

/** Render the grounded Inbox suggestion. */
export function renderHousingPlan(context: HousingContext, captured: Criteria, action: HousingQuestion | "availability" | null) {
  const language = prompts[context.locale];
  const ending = action === "availability" ? language.availability : action ? housingQuestion(context, action) : language.complete;
  const facts = action === "availability" ? context.criteria : captured;
  if (context.kind === "buyer" && context.locale === "en" && context.criteria.bathrooms &&
      context.criteria.size && context.criteria.geography) {
    const { geography, size, bathrooms, squareFeet, squareFeetMinimum, budget, propertyType } = context.criteria;
    const type = propertyType === "condo" ? "condo" : propertyType === "townhouse" ? "townhouse" : "property";
    const area = squareFeet ? ` ${squareFeetMinimum ? "with at least" : "around"} ${Number(squareFeet.replace(/,/g, "")).toLocaleString("en-US")} sq ft` : "";
    return `Got it. You're looking to buy a ${size}-bedroom, ${bathrooms}-bath ${type}${area} in ${geography}` +
      (budget ? ` within a ${budget} budget. ` : ". ") + ending;
  }
  if (context.kind === "buyer" && context.locale === "en" && facts.geography && facts.size && facts.pool) {
    const pool = facts.pool === "excluded" ? "without a pool" : facts.pool === "preferred" ? "preferably with a pool" : "with a pool";
    const budget = facts.budget ? `, with a budget of ${facts.budget}` : "";
    return `I'll focus on ${facts.size}-bedroom homes ${pool} in ${facts.geography}${budget}. ` + ending;
  }
  const values = fields.filter((field) => facts[field]).map((field) => `${language.labels[field]}: ${facts[field]}`);
  const acknowledgment = values.length ? `${language.captured} ${values.join(", ")}. ` : "";
  return acknowledgment + ending;
}

/** A draft for a buyer inquiry with explicit facts; it never claims inventory or sends. */
export function groundedBuyerSuggestion(text: string) {
  const classification = classifyRgeWhatsAppTurn(text);
  if (classification.kind !== "buyer") return null;
  const criteria = inboundCriteria(text, classification.locale);
  if (!criteria.geography) return null;
  const context: HousingContext = { ...classification, criteria, epoch: 0, ask: null };
  return renderHousingPlan(context, criteria, availableHousingQuestions(context)[0] ?? null);
}
