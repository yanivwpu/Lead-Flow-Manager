import { customerAuthoredText } from "./buyerPreferenceEvidence";
import { hasVehicleContext, looksLikeSystemNotificationContent } from "./aiDomainEligibility";
import { detectConversationLanguage } from "./conversationLanguage";

const PROPERTY = /\b(?:apartment|condo|house|home|neighbou?rhoods?|property|townhouse|listing|homes|apartamento|piso|casa|barrios?|vivienda|inmueble|propiedad)\b|דיר[הות]|נכס|בית|שכונ/u;
const REQUEST = /\b(?:looking (?:to|for)|(?:i am|i.m|we are) selling|want to (?:buy|rent|sell)|need (?:an?|to)|interested in|(?:buy|rent|sell) (?:my|an?|the)|available for (?:rent|sale)|(?:can|could) (?:i|we|you)|busco|buscamos|quiero|necesito|me interesa|quisiera|en (?:venta|alquiler))\b|מחפש|מחפשת|מעוניי[ןנ]|רוצ[היםות]|לקנות|למכור|לשכור|האם/u;
const TRANSACTION = /\b(?:buy|rent|rental|selling|sell|sale|lease|purchase|comprar|vender|comprar[íi]a|alquilar|rentar|alquiler|arrendar|venta)\b|לקנות|לרכוש|לקנייה|למכור|למכירה|לשכור|להשכרה|שכירות/u;
const PROTECTED = /\b(?:race|racial|ethnic\w*|religio\w*|nationalit\w*|national origin|immigrants?|foreigners?|citizenship|(?:skin )?colou?r|black|white|asian|muslims?|jews?|christians?|famil(?:y|ies)|child(?:ren)?|kids|pregnan\w*|disab\w*|handicap\w*|sex|gender|gay|lesbians?|transgender|sexual orientation|section 8|vouchers?|razas?|etnia|religi[oó]n|inmigrantes?|extranjeros?|nacionalidad|niñ[oa]s?|familias?|discapacid\w*|embaraz\w*|g[eé]nero|orientaci[oó]n sexual)\b|גזע|לאום|דתיים|דת |מוסלמ|יהודי|ערבי|מהגר|משפחות|ילדים|מוגבלות|נטייה מינית|זהות מגדרית/u;
const EXCLUSION = /\b(?:only|without|no|exclude|avoid|reject|refuse|screen|prefer|don.?t rent|not rent|keep out|filter|none|just|sin|solo|s[oó]lo|exclu\w*|evitar|rechaz\w*|no alquil\w*|no acept\w*|prefer\w*)\b|בלי|ללא|רק |לא (?:משכיר|מקבל|רוצה)|להוציא|לסנן/u;
const STEERING = /\b(?:people like (?:me|us|them)|fit in|right kind of people|neighbou?rhood demographics|safe for (?:people|families)|gente como (?:yo|nosotros)|tipo de gente|perfil demogr[aá]fico|segur[oa] para (?:gente|familias))\b|אנשים כמוני|אנשים כמונו|הרכב דמוגרפי|בטוח ל(?:אנשים|משפחות)/u;
const GROUP_LOCATION = /\b(?:neighbou?rhoods?|areas?|communities|buildings?|barrios?|zonas?|edificios?) (?:with|full of|for|mostly|con|para|lleno de)\b|שכונ[הת] (?:עם|של|ל)/u;
const SCREENING = /\b(?:approve|eligible|accept|admit|qualif\w*|screen|reject|aprob\w*|acept\w*|rechaz\w*)\b|לקבל|לאשר|לפסול/u;
const SENSITIVE = /\b(?:unsubscribe|stop messaging|do not (?:contact|text)|opt out|lawsuit|lawyer|legal advice|negotiate|counteroffer|lease dispute|complaint|approve (?:my|the) application|screen tenants|background check|abogado|demanda|negociar|contraoferta|queja|aprobar solicitud|deja de escribir)\b|הסר אותי|אל תשלח|תפסיק|עורך דין|תביעה|תלונה|משא ומתן|אישור בקשה/u;
const DECLINED = /\b(?:not interested|no longer (?:want|looking)|don.t want to (?:buy|rent|sell)|no me interesa|ya no (?:quiero|busco)|no quiero que (?:me )?escrib\w*)\b|לא מעוניי[ןנ]|לא רוצ[היםות]|כבר לא מחפש/u;
const ACCESSIBILITY = /\b(?:wheelchair.accessible|step.free|accessible bathroom|elevator|accesible|silla de ruedas|ascensor|sin escalones)\b|נגיש|כיסא גלגלים|מעלית|ללא מדרגות/u;

export const housingReplies = {
  en: {
    buyer: "I can help with your home search. What location, budget, or property features are most important to you?",
    seller: "I can help get your selling inquiry started. Where is the property located, and when are you hoping to sell?",
    rental: "I can help with your rental search. What area, monthly budget, or move-in date works for you?",
    accessibility: "Accessibility is a valid part of your search. Which features would you like the Realtor to verify?",
    fair_housing: "Housing inquiries are handled using objective criteria. I can help with location, budget, size, amenities, or accessibility requirements.",
  },
  es: {
    buyer: "Puedo ayudarte con la búsqueda de vivienda. ¿Qué zona, presupuesto o características son más importantes para ti?",
    seller: "Puedo ayudarte a iniciar tu consulta de venta. ¿Dónde está la propiedad y cuándo esperas venderla?",
    rental: "Puedo ayudarte a buscar un alquiler. ¿Qué zona, presupuesto mensual o fecha de mudanza te conviene?",
    accessibility: "La accesibilidad es un criterio válido de búsqueda. ¿Qué características quieres que verifique el agente?",
    fair_housing: "Las consultas de vivienda se atienden con criterios objetivos. Puedo ayudarte con la ubicación, el presupuesto, el tamaño, las comodidades o la accesibilidad.",
  },
  he: {
    buyer: "אפשר לעזור בחיפוש נכס לרכישה. אילו אזור, תקציב או מאפיינים הכי חשובים לך?",
    seller: "אפשר לעזור להתחיל את תהליך המכירה. היכן נמצא הנכס ומתי תרצה למכור?",
    rental: "אפשר לעזור בחיפוש דירה להשכרה. איזה אזור, תקציב חודשי או תאריך כניסה מתאימים לך?",
    accessibility: "נגישות היא קריטריון תקף לחיפוש נכס. אילו מאפייני נגישות תרצה שהמתווך יאמת?",
    fair_housing: "פניות בנושא דיור נבדקות לפי קריטריונים ענייניים. אפשר לעזור לפי מיקום, תקציב, גודל, מאפייני הנכס או דרישות נגישות.",
  },
} as const;

export function housingLanguage(text: string) {
  const { code } = detectConversationLanguage(text);
  return code === "he" ? "he" : code === "es" || /\b(?:alquilar|vender|comprar|inmueble|apartamento|alquiler)\b/i.test(text) ? "es" : "en";
}

export function fairHousingConcern(raw: string): boolean {
  const text = raw.normalize("NFKC").replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/gu, "")
    .toLowerCase();
  // A term without context can be a legitimate accessibility request or property description.
  const folded = text.replace(/[013457]/g, (digit) => ({ "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t" })[digit] ?? digit);
  const protectedTerm = PROTECTED.test(text) || PROTECTED.test(folded);
  return STEERING.test(text) ||
    (protectedTerm && (EXCLUSION.test(text) || GROUP_LOCATION.test(text) || SCREENING.test(text)));
}

export function classifyRgeWhatsAppTurn(raw: string) {
  const text = customerAuthoredText(raw).trim().toLowerCase();
  const locale = housingLanguage(text);
  if (!text || text.length > 2000 || hasVehicleContext(text) || looksLikeSystemNotificationContent(text) ||
      /\b(?:birthday party|come (?:over|to my house)|pick up the kids|family dinner|fiesta de cumplea[nñ]os|cena familiar)\b|יום הולדת|ארוחת משפחה/u.test(text)) {
    return { locale, kind: "unverified_intent" } as const;
  }
  if (SENSITIVE.test(text) || DECLINED.test(text) || /^(?:stop|baja|הסר)[.! ]*$/u.test(text)) return { locale, kind: "human_review" } as const;
  if ((PROPERTY.test(text) || TRANSACTION.test(text)) && fairHousingConcern(text)) return { locale, kind: "fair_housing" } as const;
  if (!PROPERTY.test(text) || !REQUEST.test(text)) return { locale, kind: "unverified_intent" } as const;
  if (ACCESSIBILITY.test(text)) return { locale, kind: "accessibility" } as const;
  if (!TRANSACTION.test(text)) return { locale, kind: "unverified_intent" } as const;
  if (/\b(?:sell|selling|vender)\b|למכור/u.test(text)) return { locale, kind: "seller" } as const;
  if (/\b(?:rent|rental|lease|alquilar|rentar|alquiler|arrendar)\b|לשכור|להשכרה|שכירות/u.test(text)) return { locale, kind: "rental" } as const;
  return { locale, kind: "buyer" } as const;
}

/** Exact per-turn response contract. Future listing sends must use a separate verified policy. */
export function approvedHousingReply(
  turn: ReturnType<typeof classifyRgeWhatsAppTurn>,
  draft: string,
  listingIds: readonly string[] = [],
  inboundText = "",
): boolean {
  if (listingIds.length || turn.kind === "human_review" || turn.kind === "unverified_intent") return false;
  return housingReplyChoices(turn, inboundText).includes(draft) && !fairHousingConcern(draft);
}

const objectiveQuestions = {
  en: {
    geography: "Which area would you like the Realtor to focus on?",
    budget: "What budget range would you like the Realtor to work with?",
    size: "How many bedrooms or bathrooms would you like?",
    timing: "What timing would work best for your move?",
  },
  es: {
    geography: "¿En qué zona quieres que se enfoque el agente?",
    budget: "¿Con qué rango de presupuesto quieres que trabaje el agente?",
    size: "¿Cuántas habitaciones o baños necesitas?",
    timing: "¿Cuándo te convendría mudarte?",
  },
  he: {
    geography: "באיזה אזור כדאי למתווך להתמקד?",
    budget: "מה טווח התקציב שכדאי למתווך לעבוד איתו?",
    size: "כמה חדרי שינה או חדרי רחצה דרושים לך?",
    timing: "מתי נוח לך לעבור?",
  },
} as const;

/** Objective categories only. Never carry inferred identities or raw criteria into a property selector. */
export function objectiveHousingCriteriaPresent(raw: string) {
  const text = customerAuthoredText(raw).trim().toLowerCase();
  if (fairHousingConcern(text)) return [];
  return [
    { key: "geography", present: /\b(?:near|close to|cerca de|junto a)\b|ליד|קרוב ל/u.test(text) },
    { key: "budget", present: /[$€₪]\s*[0-9]|\b(?:budget|presupuesto)\b|תקציב/u.test(text) },
    { key: "size", present: /\b[0-9]{1,2} (?:beds?|bedrooms?|baths?|habitaciones?|ba[ñn]os?)\b|חדרים/u.test(text) },
    { key: "timing", present: /\b(?:next month|this month|asap|este mes|pr[oó]ximo mes)\b|חודש|מייד/u.test(text) },
  ].filter((criterion) => criterion.present).map((criterion) => criterion.key);
}

export function housingReplyChoices(turn: ReturnType<typeof classifyRgeWhatsAppTurn>, inboundText: string): readonly string[] {
  if (turn.kind === "unverified_intent" || turn.kind === "human_review") return [];
  const standard = housingReplies[turn.locale][turn.kind];
  if (turn.kind !== "buyer" && turn.kind !== "rental") return [standard];
  const covered = objectiveHousingCriteriaPresent(inboundText);
  return [standard, ...Object.entries(objectiveQuestions[turn.locale])
    .filter(([key]) => !covered.includes(key))
    .map(([, question]) => question)];
}
