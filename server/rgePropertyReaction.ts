import { canInterpretHousingContinuation, fairHousingConcern } from "@shared/rgeWhatsAppReplyPolicy";
import { sheetsBudgetTerms, statedBudgetAmounts } from "@shared/inventory/sheetsMatchPrice";
import type { InventoryMatchResult } from "@shared/inventory/inventoryMatchTypes";

const clean = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[’‘]/gu, "'")
  .trim().replace(/^[¿¡]+|[.!?？]+$/gu, "").trim();

const acknowledgments = /^(?:yes|sure|of course|sí|si|claro|כן|בטח)(?:[, ]+|$)/iu;
const noReference = /^(?:please|por favor|בבקשה|it|one|this one|that one|the property|la propiedad|una|esa|esta|אותו|אותה|הנכס)$/iu;
const showing = /^(?:(?:i(?:'d| would) (?:love|like)|i (?:want|would love|would like)) to (?:see|visit|tour)|(?:can|could|may) (?:i|we) (?:see|visit|tour)|i (?:like|prefer)|(?:me gustaría|quiero|puedo|podemos) (?:ver|visitar)|me gusta|(?:אני רוצה|אשמח|אפשר) (?:לראות|לבקר ב)|אהבתי)(?:\s+(.+))?$/iu;
const interested = /^(?:i(?:'m| am) interested|me interesa|estoy interesad[oa]|אני מעוניי(?:ן|נת))(?:\s+(?:in|en|ב)\s*(.+))?$/iu;
const reference = /^(?:(?:the |la |el )?(?:first|second|third|primer[oa]|segund[oa]|tercer[oa])(?: one)?|(?:number |número |מספר )?\d|הראשונ[הן]|השני(?:יה)?|השלישי(?:ת)?|both(?: of them)?|amb[ao]s|los dos|las dos|שניהם|שתיהן|(?:the one with (?:a |the )?pool|(?:la|el) (?:que tiene|con) piscina|ז[וה] עם הבריכה))$/iu;
const priceReference = /^(?:(?:the one (?:at|for)|la de|זה ב)\s+)?(?:[$€₪£]|[a-z]{3}\s+)?\d[\d.,\s]*(?:[km]|\s+[a-z]{3})?$/iu;

const poolQuestion = /^(?:which(?: one| (?:property|listing|house))? (?:has|have) (?:a |the )?pool|cu[aá]l(?: de (?:ell[oa]s|las propiedades))? tiene piscina|ל(?:איזה|איזו) (?:מהנכסים |מהדירות )?יש בריכה)$/iu;

const alternatives = /^(?:(?:do you have|is there|are there) (?:anything else|any(?:thing)? (?:other|similar)(?: (?:options|properties|available))?|something similar)|(?:can|could|would) you (?:show|send) me (?:more|(?:some )?(?:other|similar) (?:options|properties|listings))|what else(?: is available)?|any other options|none of (?:these|them)|i (?:don't|do not) like (?:this one|these)|(?:tienes|hay|me puedes (?:mostrar|enseñar)) (?:algo parecido|más|otras opciones)|ningun[ao] de (?:est[oa]s|ell[oa]s)|(?:אפשר (?:לראות|לקבל)|יש(?: לכם)?) (?:עוד(?: אפשרויות)?|משהו דומה)|אף אחד מאלה)$/iu;

const flyerReference = /https:\/\/[^\s<>]+\/share\/listings\/[a-z0-9_-]+/iu;
const showingLink = /^(?:i['’]d like to request a showing for this property|me gustaría solicitar una visita para esta propiedad|אשמח לבקש ביקור בנכס הזה):\s*/iu;
const numberedPoolReference = /^(?:(?:property|propiedad)\s+)?(?:(?:number|número|מספר|נכס)\s+)?([1-3])\s*,\s*(?:the one with (?:a |the )?pool|(?:la|el) (?:que tiene|con) piscina|ז[וה] עם הבריכה)$/iu;

export function deliveredPropertyCard(deliveredText: string, index: number) {
  if (index < 0) return "";
  const numbered = deliveredText.split(/\n\n(?=\d+\. )/u).slice(1);
  if (numbered.length) return numbered[index] ?? "";
  // Single-property messages omit the number. The authorized URL is on its own line.
  if (index === 0) return deliveredText.split(/\n\n/u).reverse().find(block =>
    block.split("\n").some(line => line.match(flyerReference)?.[0] === line)) ?? "";
  return "";
}
export function flyerShowingReference(inquiry: string) {
  const original = inquiry.trim();
  const link = original.match(flyerReference)?.[0];
  return link && showingLink.test(original) && original.replace(showingLink, "") === link ? link : undefined;
}

export function recoverDeliveredPropertyReaction(inquiry: string):
  { kind: "more_options" | "pool" } | { kind: "showing"; reference?: string } | undefined {
  if (!canInterpretHousingContinuation(inquiry) || fairHousingConcern(inquiry)) return;
  const link = flyerShowingReference(inquiry);
  if (link) {
    return { kind: "showing", reference: link };
  }
  const text = clean(inquiry);
  const remaining = text.replace(acknowledgments, "").trim();
  if (poolQuestion.test(remaining)) return { kind: "pool" };
  if (alternatives.test(remaining)) return { kind: "more_options" };
  if ((!remaining || noReference.test(remaining)) && acknowledgments.test(text)) return { kind: "showing" };
  const match = showing.exec(remaining) ?? interested.exec(remaining);
  if (match) {
    const target = match[1]?.replace(/(?:,? please|,? por favor| בבקשה)$/iu, "").trim();
    if (!target || noReference.test(target)) return { kind: "showing" };
    return { kind: "showing", reference: target };
  }
  if (reference.test(remaining) || priceReference.test(remaining)) {
    return { kind: "showing", reference: remaining };
  }
}

export const isStructuredPropertyReference = (value: string) => reference.test(clean(value).replace(/^את /u, "")) || priceReference.test(clean(value)) || numberedPoolReference.test(clean(value)) || value.match(flyerReference)?.[0] === value;

export function resolveDeliveredPropertyReference(
  referenceText: string | undefined, listingIds: string[], matches: InventoryMatchResult[], deliveredText: string,
): string[] {
  if (!referenceText || noReference.test(clean(referenceText))) return listingIds.length === 1 ? [...listingIds] : [];
  const exactLink = referenceText.trim();
  if (exactLink.match(flyerReference)?.[0] === exactLink) {
    return listingIds.filter((_id, index) => deliveredPropertyCard(deliveredText, index).split("\n").includes(exactLink));
  }
  const value = clean(referenceText).replace(/^את /u, "");
  if (/^(?:both(?: of them)?|amb[ao]s|los dos|las dos|שניהם|שתיהן)$/iu.test(value)) {
    return listingIds.length === 2 ? [...listingIds] : [];
  }
  const ordinal = [
    /^(?:the |la |el )?(?:first(?: one)?|primer[oa]|הראשונ[הן])$/iu,
    /^(?:the |la |el )?(?:second(?: one)?|segund[oa]|השני(?:יה)?)$/iu,
    /^(?:the |la |el )?(?:third(?: one)?|tercer[oa]|השלישי(?:ת)?)$/iu,
  ].findIndex(pattern => pattern.test(value));
  const numberedPool = numberedPoolReference.exec(value);
  const number = numberedPool ?? /^(?:(?:property|propiedad)\s+)?(?:(?:number|número|מספר)\s+)?([1-3])$/iu.exec(value);
  const index = number ? Number(number[1]) - 1 : ordinal;
  if (index >= 0) {
    const id = listingIds[index];
    return id && (!numberedPool || matches.some(match => match.listingId === id && match.verifiedPool)) ? [id] : [];
  }
  const pool = /^(?:the one with (?:a |the )?pool|(?:la|el) (?:que tiene|con) piscina|ז[וה] עם הבריכה)$/iu.test(value);
  const amount = priceReference.test(value)
    ? statedBudgetAmounts(value)[0] : undefined;
  const name = value.replace(/^(?:the |la |el )/iu, "");
  const cards = listingIds.map((_id, index) => deliveredPropertyCard(deliveredText, index));
  if (amount) {
    const currency = sheetsBudgetTerms([value], true).currency;
    const selected = listingIds.filter((_id, i) => {
      const price = cards[i]?.split("\n")[0].replace(/^\d+\. /u, "").split(" · ")
        .find(part => /\b[A-Z]{3}\b/u.test(part));
      return price && (!currency || price.includes(currency)) && statedBudgetAmounts(price).includes(amount);
    });
    // Price is a reference to the message the customer actually received.
    return selected.length === 1 ? selected : [];
  }
  const candidates = matches.filter(match => {
    if (!listingIds.includes(match.listingId)) return false;
    if (pool) return match.verifiedPool === true;
    // Resolve an exact customer-supplied name internally. Acknowledgments never echo inventory names.
    if (match.listing.sheets?.title && clean(match.listing.sheets.title) === name) return true;
    const names = [match.listing.city, match.listing.addressLine1];
    const card = cards[listingIds.indexOf(match.listingId)] ?? "";
    return names.some(candidate => candidate && clean(candidate) === name && clean(card.split("\n")[0]).includes(name));
  });
  return candidates.length === 1 ? [candidates[0].listingId] : [];
}
