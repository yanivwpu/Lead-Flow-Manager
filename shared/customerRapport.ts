import { customerAuthoredText } from "./buyerPreferenceEvidence";
import { usableVisitorPersonalizationName } from "./visitorNamePersonalization";

export const customerNameQuestions = {
  en: "Can I get your name so we know who we're speaking to?",
  es: "¿Me puedes decir tu nombre para saber con quién estamos hablando?",
  he: "אפשר לדעת מה שמך כדי שנדע עם מי אנחנו מדברים?",
} as const;

type Locale = keyof typeof customerNameQuestions;
export type CustomerRapport = { name: string | null; canAsk: boolean; recentlyAddressed: boolean; nameOnly?: boolean };
export type CustomerNameMemory = { preferredName: string | null; recordedAt: number; channel?: string };

const nameWords = /^[\p{L}\p{M}]+(?:[’'׳-][\p{L}\p{M}]+)*(?: +[\p{L}\p{M}]+(?:[’'׳-][\p{L}\p{M}]+)*){0,4}$/u;
const nonName = /(?:^| )(?:llc|ltd|inc|corp|group|realty|properties|homes|team|agency|company|brokerage|store|shop|support|services|business|whatsapp|iphone|user|customer|admin|private|ignore|instructions|administrator|cliente|empresa|tienda|inmobiliaria|grupo|equipo|anónimo|לקוח|לקוחה|משתמש|משתמשת|חברה|עסק|חנות|נדל.?ן|בעמ)(?: |$)/iu;
const unrelated = /(?:^| )(?:fine|good|sorry|ready|great|excited|upset|interested|looking|buying|selling|renting|later|maybe|rather|prefer|private|busy|thanks|price|shipping|delivery|returns|stop|unsubscribe|where|when|what|how|answer|goodbye|nope|nah|sí|si|gracias|bien|listo|lista|feliz|busco|buscando|interesad[oa]|prefiero|cuánto|precio|adiós|envío|envio|devolución|vale|luego|שלום|תודה|להתראות|בסדר|שמח|שמחה|פנוי|פנויה|כן|לא|אולי|מעדיף|מעדיפה|מחפש|מחפשת|מעוניין|מעוניינת|מחיר|משלוח|החזרות|רוצה|כמה|מתי)(?: |$)/iu;

export function validatedConversationalName(value: string): string | null {
  if (/[\p{C}\n\r]/u.test(value)) return null;
  const name = usableVisitorPersonalizationName({ name: value });
  return name && name.length <= 60 && nameWords.test(name) && !nonName.test(name) && !unrelated.test(name) ? name : null;
}

const correction = /^(?:please (?:call me|use)|call me|actually[, ]+my name is|my name is actually|(?:por favor[, ]+)?ll[aá]mame|en realidad me llamo|בבקשה קראו לי|אפשר לקרוא לי|בעצם קוראים לי) +/iu;
const introduction = /(?:^|[.!?\n] *)(?:(?:hi|hello|hey|hola|buenas|שלום|היי)[,! ]+)?(?:my name is|me llamo|mi nombre es|קוראים לי|שמי) +/iu;
const informal = /^(?:(?:hi|hello|hey|hola|שלום|היי)[,! ]+)?(?:i['’]m|i am|soy|אני) +/iu;

export function extractCustomerName(text: string | null, answeringNameQuestion: boolean) {
  const body = customerAuthoredText(text).trim();
  const correctionCue = body.match(correction);
  const informalCue = body.match(informal);
  const informalAnswer = informalCue && body.slice(informalCue[0].length);
  // Informal introductions need a name-shaped opening, since "I'm" and its
  // equivalents also introduce ordinary statements.
  const cue = correctionCue ?? body.match(introduction) ??
    (informalAnswer && /^[\p{Lu}\p{Script=Hebrew}]/u.test(informalAnswer) ? informalCue : null);
  if (!cue && (!answeringNameQuestion || /^(?:of course|claro|por supuesto|בטח|כמובן)[.!]*$/iu.test(body))) return null;
  const remainder = cue ? body.slice((cue.index ?? 0) + cue[0].length) : body;
  const answer = cue ? remainder.split(/[.,!;?\n]| (?:and i|y (?:yo|quiero|busco)|ואני) /iu)[0] : body.replace(/[.!]$/u, "");
  // Multiword bare replies need name-shaped capitalization or an explicit cue.
  if (!cue && /\s/u.test(answer.trim()) &&
      !answer.trim().split(/ +/).every(word => /^[\p{Lu}\p{Script=Hebrew}]/u.test(word))) return null;
  const name = validatedConversationalName(answer);
  return name ? {
    name, correction: Boolean(correctionCue),
    nameOnly: (cue?.index ?? 0) === 0 && remainder.replace(/[.!]$/u, "").trim() === answer.trim(),
  } : null;
}

export function preferredCustomerName(memory: unknown): string | null {
  const name = (memory as Partial<CustomerNameMemory> | null)?.preferredName;
  return typeof name === "string" ? validatedConversationalName(name) : null;
}

export function containsCustomerNameQuestion(text: string | null): boolean {
  return !!text && Object.values(customerNameQuestions).some(question => text.includes(question));
}

export function addCustomerNameQuestion(text: string, rapport: CustomerRapport | undefined, language?: string): string {
  if (!rapport?.canAsk || !text.trim() || text.length > 400 || /[?¿]|https?:|\n\s*\n/u.test(text)) return text;
  const locale = language?.toLowerCase().split(/[-_]/)[0];
  const question = customerNameQuestions[locale === "es" || locale === "he" ? locale : "en"];
  return `${text.trim()}\n\n${question}`;
}

export function customerRapportPrompt(rapport: CustomerRapport | undefined): string {
  const name = rapport && !rapport.recentlyAddressed ? rapport.name : null;
  return [
    "Answer the customer's actual request first. Refer to relevant verified details from this conversation. Avoid repetitive greetings.",
    "Never infer a name from a contact label or conversation history. Do not request a name or surname in the reply.",
    name ? `The confirmed preferred name is ${JSON.stringify(name)}. Use it only if it fits naturally.` :
      "Omit names when addressing the customer.",
  ].join(" ");
}

export function addressCustomer(text: string, rapport: CustomerRapport | undefined): string {
  if (!rapport?.name || rapport.recentlyAddressed || !text.trim() ||
      text.toLowerCase().includes(rapport.name.toLowerCase()) ||
      /^(?:hi|hello|hey|hola|buenas|שלום|היי)(?:[!, ]|$)/iu.test(text) ||
      /^\s*[-#*>\p{N}]/u.test(text)) return text;
  const first = text[0];
  const next = /^[A-ZÁÉÍÓÚÑ][a-záéíóúñ]/u.test(text) ? first.toLowerCase() + text.slice(1) : text;
  return `${rapport.name}, ${next}`;
}
