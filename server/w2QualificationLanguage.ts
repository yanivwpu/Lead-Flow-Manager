import { detectConversationLanguage } from "@shared/conversationLanguage";

const hebrew = {
  buyer: /(?:לקנות|לרכוש|מחפש(?:ת)?|מחפש(?:ים|ות))[^.!?]{0,50}(?:דיר[הות]+|בית|נכס)|(?:דיר[הות]+|בית|נכס) למכירה/u,
  preApproved: /(?:יש לי|יש לנו|קיבלתי|קיבלנו) אישור עקרוני/u,
  cash: /(?:אשלם|נשלם|משלם|משלמת|קונה|קונים|רוכש|רוכשת) במזומן/u,
  lender: /(?:עובד(?:ת|ים|ות)? עם|דיברתי עם|דיברנו עם) (?:ה?בנק|יוע[ץצ] משכנתאות)/u,
  financing: /משכנתא|מימון|הון עצמי/u,
  budget: /תקציב|טווח מחירים/u,
  amount: /(?:₪\s*[\d,.]+|[\d,.]+\s*(?:₪|ש["״׳']?ח|אלף|מיליון))/u,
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
  amount: /(?:[$€]\s*[\d,.]+|[\d,.]+\s*(?:€|euros?\b|d[oó]lares?\b|pesos?\b|mil\b|mill[oó]n(?:es)?\b))/i,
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
