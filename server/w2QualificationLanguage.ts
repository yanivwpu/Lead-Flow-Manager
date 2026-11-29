import { detectConversationLanguage } from "@shared/conversationLanguage";

const hebrew = {
  buyer: /(?:לקנות|לרכוש|מחפש(?:ת)?|מחפש(?:ים|ות))[^.!?]{0,50}(?:דיר[הות]+|בית|נכס)|(?:דיר[הות]+|בית|נכס) למכירה/u,
  preApproved: /(?:יש לי|יש לנו|קיבלתי|קיבלנו) אישור עקרוני/u,
  cash: /(?:אשלם|נשלם|משלם|משלמת|קונה|קונים|רוכש|רוכשת) במזומן/u,
  lender: /(?:עובד(?:ת|ים|ות)? עם|דיברתי עם|דיברנו עם) (?:ה?בנק|יוע[ץצ] משכנתאות)/u,
  financing: /משכנתא|מימון|הון עצמי/u,
  budget: /תקציב|טווח מחירים/u,
  soon: /מייד|מיד|החודש|חודש הבא|תוך חודש|30 יום/u,
  later: /(?:60|90) יום|שלושה חודשים|3 חודשים/u,
  browsing: /רק (?:בודק(?:ת|ים|ות)?|מסתכל(?:ת|ים|ות)?)|עדיין בודק/u,
  showing: /(?:לראות|לבקר ב|סיור ב)[^.!?]{0,30}(?:דירה|בית|נכס)/u,
  questions: {
    financingQuestion: "האם כבר יש לך מימון, או שתרצה שאחבר אותך ליועץ משכנתאות?",
    budgetQuestion: "מה התקציב או טווח המחירים שמתאים לך?",
    timelineQuestion: "האם המעבר מתוכנן בקרוב, או שעדיין בודקים אפשרויות?",
  },
};

const spanish = {
  buyer: /\b(?:comprar|busco|buscamos)\b[^.!?]{0,50}\b(?:casa|apartamento|departamento|piso|vivienda|inmueble|propiedad)\b|\b(?:casa|apartamento|departamento|piso|vivienda|inmueble|propiedad) en venta\b/i,
  preApproved: /\b(?:tengo|tenemos|ya recib[ií]|nos dieron) (?:una? )?pre[- ]?aprobaci[oó]n\b/i,
  cash: /\b(?:pagar[eé]|pagaremos|pago|comprar[eé]|compraremos) (?:en efectivo|al contado)\b/i,
  lender: /\b(?:trabajo con|habl[eé] con|ya tengo) (?:un |mi )?(?:prestamista|banco)\b/i,
  financing: /\b(?:hipoteca|financia(?:ci[oó]n|miento)|pr[eé]stamo|cuota inicial)\b/i,
  budget: /\b(?:presupuesto|rango de precios)\b/i,
  soon: /\b(?:cuanto antes|este mes|el pr[oó]ximo mes|en un mes|30 d[ií]as)\b/i,
  later: /\b(?:[69]0 d[ií]as|(?:tres|3) meses)\b/i,
  browsing: /\b(?:solo estoy mirando|todav[ií]a estoy buscando opciones|a[uú]n no estoy list[oa])\b/i,
  showing: /\b(?:ver|visitar|recorrer)\b[^.!?]{0,30}\b(?:casa|apartamento|departamento|piso|vivienda|inmueble|propiedad)\b/i,
  questions: {
    financingQuestion: "¿Ya cuentas con financiamiento o te gustaría que te pusiera en contacto con un prestamista?",
    budgetQuestion: "¿Tienes un presupuesto o rango de precios en mente?",
    timelineQuestion: "¿Planeas mudarte pronto o todavía estás explorando opciones?",
  },
};

export function getW2QualificationLanguage(message: string) {
  const { code } = detectConversationLanguage(message);
  if (code === "he") return hebrew;
  if (code === "es" || [spanish.buyer, spanish.preApproved, spanish.lender, spanish.financing, spanish.budget, spanish.soon, spanish.later, spanish.cash, spanish.showing]
    .some((pattern) => pattern.test(message))) return spanish;
}


// Validate only short, complete tokens. Accept either grouping convention and up
// to two decimal places. Bound the stored value independently of inbound length.
const BUDGET_NUMBER = /^(?:[0-9]{1,24}(?:[.,][0-9]{1,2})?|[0-9]{1,3}(?:,[0-9]{3}){1,7}(?:\.[0-9]{1,2})?|[0-9]{1,3}(?:\.[0-9]{3}){1,7}(?:,[0-9]{1,2})?)$/;
const MAX_BUDGET_NUMBER_LENGTH = 24;
const ENGLISH_UNIT = /^(?:k|million)\b/i;
const SPANISH_UNIT = /^(?:€|euros?\b|d[oó]lares?\b|pesos?\b|mil\b|mill[oó]n(?:es)?\b)/i;
const HEBREW_UNIT = /^(?:₪|(?:ש["״׳']?ח|אלף|מיליון)(?![\p{L}\p{N}]))/u;

export function findW2BudgetAmount(message: string, language: ReturnType<typeof getW2QualificationLanguage>): string | undefined {
  let cursor = 0;
  while (cursor < message.length) {
    const start = cursor;
    const char = message[cursor++];
    const currencyPrefix = char === "$" || (language === spanish && char === "€") || (language === hebrew && char === "₪");
    if (currencyPrefix) {
      while (cursor < message.length && /\s/.test(message[cursor])) cursor++;
    } else {
      if (!/[0-9.,]/.test(char)) continue;
      cursor = start;
    }

    const numberStart = cursor;
    while (cursor < message.length && /[0-9.,]/.test(message[cursor])) cursor++;
    // Reject an entire malformed/oversized token instead of matching a suffix
    // of it. A sentence separator after a valid number is ordinary punctuation.
    if (cursor === numberStart) continue;
    const rawEnd = cursor;
    const trailingPunctuation = /[.,]/.test(message[rawEnd - 1]);
    const numberEnd = trailingPunctuation ? rawEnd - 1 : rawEnd;
    if (numberEnd - numberStart > MAX_BUDGET_NUMBER_LENGTH ||
        !BUDGET_NUMBER.test(message.slice(numberStart, numberEnd)) ||
        (!currencyPrefix && start > 0 && /[\p{L}\p{N}_]/u.test(message[start - 1]))) continue;

    while (cursor < message.length && /\s/.test(message[cursor])) cursor++;
    const tail = message.slice(cursor, cursor + 24);
    const unit = (language === hebrew ? HEBREW_UNIT : language === spanish ? SPANISH_UNIT : ENGLISH_UNIT).exec(tail) ??
      ENGLISH_UNIT.exec(tail);
    if (!trailingPunctuation && unit && cursor - rawEnd <= MAX_BUDGET_NUMBER_LENGTH &&
        (!currencyPrefix || numberStart - start <= MAX_BUDGET_NUMBER_LENGTH)) {
      return message.slice(start, cursor + unit[0].length);
    }
    if (currencyPrefix && numberStart - start <= MAX_BUDGET_NUMBER_LENGTH &&
        (trailingPunctuation || !/[\p{L}\p{N}_]/u.test(message[rawEnd] ?? ""))) {
      return message.slice(start, numberEnd);
    }
  }
}
