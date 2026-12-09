import { customerAuthoredText } from "./buyerPreferenceEvidence";
import { hasVehicleContext, looksLikeSystemNotificationContent } from "./aiDomainEligibility";
import { detectConversationLanguage } from "./conversationLanguage";

const PROPERTY = /\b(?:apartment|condo|house|home|neighbou?rhoods?|property|townhouse|listing|homes|apartamento|piso|casa|barrios?|vivienda|inmueble|propiedad)\b|דיר[הות]|נכס|בית|שכונ/u;
const REQUEST = /\b(?:looking (?:to|for)|(?:i am|i.m|we are) selling|want to (?:buy|rent|sell)|need (?:an?|to)|interested in|(?:buy|rent|sell) (?:my|an?|the)|available for (?:rent|sale)|(?:can|could) (?:i|we|you)|busco|buscamos|quiero|necesito|me interesa|quisiera|en (?:venta|alquiler))\b|מחפש|מחפשת|מעוניי[ןנ]|רוצ[היםות]|לקנות|למכור|לשכור|האם/u;
const TRANSACTION = /\b(?:buy|rent|rental|selling|sell|sale|lease|purchase|comprar|vender|comprar[íi]a|alquilar|rentar|alquiler|arrendar|venta)\b|לקנות|לרכוש|לקנייה|למכור|למכירה|לשכור|להשכרה|שכירות/u;
// Implicit purchase intent requires a direct housing search and an objective criterion.
const bedroomWords: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  un: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  אחד: 1, אחת: 1, שני: 2, שתי: 2, שלוש: 3, שלושה: 3, ארבע: 4, ארבעה: 4, חמש: 5, חמישה: 5,
};
export function normalizeHousingBedroomCounts(text: string) {
  return text.replace(
    /(?<![\p{L}\p{N}])([\p{L}]{2,8})(?=[-‐‑ ](?:beds?|bedrooms?|habitaciones?|dormitorios?|חדרים|חדרי שינה)(?![\p{L}\p{N}]))/giu,
    (word) => {
      const key = word.toLowerCase();
      return Object.prototype.hasOwnProperty.call(bedroomWords, key) ? String(bedroomWords[key]) : word;
    },
  );
}
export function normalizeHousingMinimumArea(text: string) {
  return text.replace(/\bat lease(?= +(?:[1-9][0-9]{2,4}|[1-9][0-9]?,[0-9]{3}) +(?:sq\.? ?ft|square feet)\b)/giu, "at least");
}
const IMPLICIT_BUYER_SEARCH = [
  /\b(?:looking|searching) for (?:an? )?[1-9][0-9]?[-‐‑ ]bedrooms? (?:(?:single|multi)[-‐‑ ]family )?(?:house|home|apartment|condo|townhouse)(?![-‐‑\p{L}\p{N}])/u,
  /\b(?:busco|buscamos) (?:un[ao]? )?(?:casa|apartamento|piso|vivienda)(?: unifamiliar)? (?:(?:en [^.!?\r\n]{1,55} )?con|de) [1-9][0-9]? (?:habitaciones?|dormitorios?)\b/u,
  /מחפש(?:ת|ים|ות)? (?:דירה|בית)(?: חד[-־ ]משפחתי)? (?:ב[^.!?\r\n]{1,55} עם )?[1-9][0-9]? חדר/u,
];
const PROTECTED = /\b(?:race|racial|ethnic\w*|religio\w*|nationalit\w*|national origin|immigrants?|foreigners?|citizenship|(?:skin )?colou?r|black|white|asian|muslims?|jews?|christians?|famil(?:y|ies)|child(?:ren)?|kids|pregnan\w*|disab\w*|handicap\w*|sex|gender|gay|lesbians?|transgender|sexual orientation|section 8|vouchers?|razas?|etnia|religi[oó]n|inmigrantes?|extranjeros?|nacionalidad|niñ[oa]s?|familias?|discapacid\w*|embaraz\w*|g[eé]nero|orientaci[oó]n sexual)\b|גזע|לאום|דתיים|דת |מוסלמ|יהודי|ערבי|מהגר|משפחות|ילדים|מוגבלות|נטייה מינית|זהות מגדרית/u;
const EXCLUSION = /\b(?:only|without|no|exclude|avoid|reject|refuse|screen|prefer|don.?t rent|not rent|keep out|filter|none|just|sin|solo|s[oó]lo|exclu\w*|evitar|rechaz\w*|no alquil\w*|no acept\w*|prefer\w*)\b|בלי|ללא|רק |לא (?:משכיר|מקבל|רוצה)|להוציא|לסנן/u;
const STEERING = /\b(?:people like (?:me|us|them)|fit in|right kind of people|neighbou?rhood demographics|safe for (?:people|families)|gente como (?:yo|nosotros)|tipo de gente|perfil demogr[aá]fico|segur[oa] para (?:gente|familias))\b|אנשים כמוני|אנשים כמונו|הרכב דמוגרפי|בטוח ל(?:אנשים|משפחות)/u;
const GROUP_LOCATION = /\b(?:neighbou?rhoods?|areas?|communities|buildings?|barrios?|zonas?|edificios?) (?:with|full of|for|mostly|con|para|lleno de)\b|שכונ[הת] (?:עם|של|ל)/u;
const SCREENING = /\b(?:approve|eligible|accept|admit|qualif\w*|screen|reject|aprob\w*|acept\w*|rechaz\w*)\b|לקבל|לאשר|לפסול/u;
const SENSITIVE = /\b(?:unsubscribe|stop messaging|do not (?:contact|text)|opt out|lawsuit|lawyer|legal advice|negotiate|counteroffer|lease dispute|complaint|approve (?:my|the) application|screen tenants|background check|abogado|demanda|negociar|contraoferta|queja|aprobar solicitud|deja de escribir)\b|הסר אותי|אל תשלח|תפסיק|עורך דין|תביעה|תלונה|משא ומתן|אישור בקשה/u;
const DECLINED = /\b(?:not interested|not (?:looking|searching) for|no longer (?:want|looking|searching)|don.t want to (?:buy|rent|sell)|no me interesa|ya no (?:quiero|busco)|no busco|no quiero que (?:me )?escrib\w*)\b|לא מעוניי[ןנ]|לא רוצ[היםות]|(?:כבר )?לא מחפש/u;
const ACCESSIBILITY = /\b(?:wheelchair.accessible|step.free|accessible bathroom|elevator|accesible|silla de ruedas|ascensor|sin escalones)\b|נגיש|כיסא גלגלים|מעלית|ללא מדרגות/u;

export const fairHousingReplies = {
  en: "Housing inquiries are handled using objective criteria. I can help with location, budget, size, amenities, or accessibility requirements.",
  es: "Las consultas de vivienda se atienden con criterios objetivos. Puedo ayudarte con la ubicación, el presupuesto, el tamaño, las comodidades o la accesibilidad.",
  he: "פניות בנושא דיור נבדקות לפי קריטריונים ענייניים. אפשר לעזור לפי מיקום, תקציב, גודל, מאפייני הנכס או דרישות נגישות.",
} as const;

export function housingLanguage(text: string): "en" | "es" | "he" {
  const { code } = detectConversationLanguage(text);
  return code === "he" ? "he" : code === "es" || /\b(?:alquilar|vender|comprar|inmueble|apartamento|alquiler)\b/i.test(text) ? "es" : "en";
}

export function fairHousingConcern(raw: string): boolean {
  const text = raw.normalize("NFKC").replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/gu, "")
    .toLowerCase();
  // A term without context can be a legitimate accessibility request or property description.
  const folded = text.replace(/[013457]/g, (digit) => ({ "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t" })[digit] ?? digit);
  const propertyTermsRemoved = (value: string) => value.replace(
    /\b(?:single|multi)[-‐‑ ]family(?= (?:homes?|houses?|properties|property|residen(?:ce|ces|tial)))/gu,
    " ",
  );
  const protectedTerm = PROTECTED.test(propertyTermsRemoved(text)) || PROTECTED.test(propertyTermsRemoved(folded));
  const exclusionText = text.replace(/\bjust (?:starting|beginning)(?: (?:my|our|the) search\b|(?=[.!?]|$))/gu, " ");
  const labelledLocation = /^(?:location|area|ubicaci[oó]n|zona|מיקום|אזור)[ ]*:/u.test(text);
  return STEERING.test(text) ||
    (protectedTerm && (labelledLocation || EXCLUSION.test(exclusionText) || GROUP_LOCATION.test(text) || SCREENING.test(text)));
}

function excludedHousingText(text: string) {
  return !text || text.length > 2000 || hasVehicleContext(text) || looksLikeSystemNotificationContent(text) ||
      /\b(?:birthday party|come (?:over|to my house)|pick up the kids|family dinner|fiesta de cumplea[nñ]os|cena familiar)\b|יום הולדת|ארוחת משפחה/u.test(text);
}

export function renewedHousingSearchArea(raw: string) {
  const text = customerAuthoredText(raw).trim();
  return /^(?:(?:hi|hello|hey)[,!]? +)?(?:i['’]m|i am|we['’]re|we are) still interested in finding (?:an? )?(?:property|properties|house|home|apartment|condo|townhouse) in ([\p{L}][\p{L}'-]{1,22}(?: +[\p{L}][\p{L}'-]{0,22}){0,3})[.!?]?$/iu.exec(text)?.[1];
}

export function isContextualHousingCandidate(raw: string) {
  const text = customerAuthoredText(raw).trim().toLowerCase();
  if (excludedHousingText(text) || fairHousingConcern(text) || SENSITIVE.test(text) || DECLINED.test(text)) return false;
  // Require an outward-facing housing search before consulting the model.
  return !!renewedHousingSearchArea(text) || /\b(?:looking for|searching for|busco|buscamos) (?:[\p{L}0-9-]{1,24} ){0,5}(?:houses?|homes?|apartments?|condos?|townhouses?|casas?|apartamentos?|pisos?)(?=$|[,.!?]| (?:in|near|with|under|for sale|for rent|en|de|con) | [1-9][0-9]?[-‐‑ ]+(?:beds?|bedrooms?|habitaciones?|dormitorios?)\b)|מחפש(?:ת|ים|ות)? (?:דירה|בית)(?=$|[,.!?]| [בעם])/u.test(normalizeHousingBedroomCounts(text));
}

export function canInterpretHousingContinuation(raw: string) {
  const text = customerAuthoredText(raw).trim().toLowerCase();
  return !excludedHousingText(text) && !SENSITIVE.test(text) && !DECLINED.test(text);
}

export function classifyRgeWhatsAppTurn(raw: string) {
  const text = customerAuthoredText(raw).trim().toLowerCase();
  const locale = housingLanguage(text);
  if (excludedHousingText(text)) {
    return { locale, kind: "unverified_intent" } as const;
  }
  if (SENSITIVE.test(text) || DECLINED.test(text) || /^(?:stop|baja|הסר)[.! ]*$/u.test(text)) return { locale, kind: "human_review" } as const;
  if ((PROPERTY.test(text) || TRANSACTION.test(text)) && fairHousingConcern(text)) return { locale, kind: "fair_housing" } as const;
  // In a numeric floor-area constraint, "at lease" is a typo for "at least".
  const transactionText = normalizeHousingMinimumArea(text);
  const hasTransaction = TRANSACTION.test(transactionText);
  const implicitBuyer = !hasTransaction && IMPLICIT_BUYER_SEARCH.some(pattern => pattern.test(text));
  if (!PROPERTY.test(text) || (!REQUEST.test(text) && !implicitBuyer)) return { locale, kind: "unverified_intent" } as const;
  if (ACCESSIBILITY.test(text)) return { locale, kind: "accessibility" } as const;
  if (!hasTransaction && !implicitBuyer) return { locale, kind: "unverified_intent" } as const;
  if (/\b(?:sell|selling|vender)\b|למכור/u.test(text)) return { locale, kind: "seller" } as const;
  if (/\b(?:rent|rental|lease|alquilar|rentar|alquiler|arrendar)\b|לשכור|להשכרה|שכירות/u.test(transactionText)) return { locale, kind: "rental" } as const;
  return { locale, kind: "buyer" } as const;
}

// A literal preference is not the same as requiring every recommendation to have a pool.
export function statedPoolPreference(text: string) {
  return /^(?:i|we)(?:['’]d| would)? +(?:also +)?prefer +(?:(?:a|an|the) +)?(?:(?:single[- ]family|detached) +)?(?:(?:house|home|property|condo|apartment|townhouse)s? +)?with (?:a )?(?:swimming )?pool\b(?! table)/iu.exec(text)?.[0];
}
