import type { MarketingLocale } from "@shared/marketingLocale";
import { getRemainingMarketingCopy } from "@shared/remainingMarketingMeta";
import { getPlatformAdvantages, localizeComparisonLink } from "./comparisonLocales";
import {
  BEST_FOR_SEGMENTS, BEST_WHATSAPP_CRM_2026_META, BUYER_CRITERIA, FAQ_ITEMS,
  HERO_CHANNEL_PILLS, PLATFORM_COMPARISON, RELATED_GUIDE_LINKS,
  WHACHAT_DIFFERENTIATORS, WHATSAPP_ONLY_PAIN_POINTS,
} from "./bestWhatsappCrm2026Content";

type Pair = readonly [es: string, he: string];
type Card = readonly [title: Pair, description: Pair];

export const comparisonIndexPath = "/best-whatsapp-crm-2026";

export const indexCopy = {
  badge: ["Comparación de CRM para WhatsApp 2026", "השוואת CRM ל-WhatsApp לשנת 2026"],
  leadApi: ["WhatsApp Business API oficial", "ה-API הרשמי של WhatsApp Business"],
  leadInbox: ["una bandeja omnicanal", "תיבה רב-ערוצית"],
  leadStart: ["En 2026, las empresas buscan plataformas que conecten la", "ב-2026 עסקים מחפשים מערכות שמחברות את"],
  leadMiddle: ["con registro integrado, Messenger, Instagram, correo, SMS, chat web, automatización, IA y colaboración desde", "דרך הרשמה מוטמעת ומשלבות Messenger, ‏Instagram, דוא״ל, SMS, צ׳אט באתר, אוטומציה, AI ועבודת צוות באמצעות"],
  trial: ["Inicia una prueba gratis", "התחילו ניסיון חינם"],
  viewPricing: ["Ver precios", "למחירים"],
  definition: ["¿Qué es un CRM para WhatsApp?", "מהו CRM ל-WhatsApp?"],
  definitionFirst: ["Un CRM para WhatsApp reúne conversaciones, contactos, seguimiento, automatización y el embudo de ventas en un espacio de trabajo compartido.", "CRM ל-WhatsApp מרכז שיחות, אנשי קשר, מעקב, אוטומציה ומשפך מכירות בסביבת עבודה משותפת."],
  definitionSecond: ["La API oficial permite que un equipo comparta un número, asigne conversaciones y vincule notas, etiquetas, recordatorios y etapas comerciales a cada contacto.", "ה-API הרשמי מאפשר לצוות לשתף מספר, להקצות שיחות ולקשר הערות, תגיות, תזכורות ושלבי מכירה לכל איש קשר."],
  why: ["Por qué conviene reunir varios canales", "למה כדאי לרכז כמה ערוצים"],
  whyIntro: ["Evalúa cómo cada opción ayuda al equipo a seguir una conversación cuando el cliente cambia de canal.", "בדקו איך כל אפשרות עוזרת לצוות להמשיך שיחה כשהלקוח עובר ערוץ."],
  criteria: ["Qué buscar en un CRM para WhatsApp", "מה לבדוק כשבוחרים CRM ל-WhatsApp"],
  criteriaIntro: ["Usa estos criterios para comparar plataformas según el trabajo de tu equipo.", "השתמשו בקריטריונים האלה להשוואת מערכות לפי העבודה של הצוות."],
  platformIntro: ["Registro oficial de Meta, bandeja unificada con correo, AI Copilot y plantillas de automatización en WhachatCRM.", "הרשמה רשמית של Meta, תיבה מאוחדת עם דוא״ל, AI Copilot ותבניות אוטומציה ב-WhachatCRM."],
  table: ["Comparación de las plataformas líderes en 2026", "השוואה בין המערכות המובילות ב-2026"],
  platform: ["Plataforma", "מערכת"],
  omnichannel: ["Bandeja omnicanal", "תיבה רב-ערוצית"],
  ai: ["AI Copilot y calificación", "AI Copilot ודירוג לידים"],
  templates: ["Plantillas de automatización", "תבניות אוטומציה"],
  team: ["Bandeja de equipo", "תיבת צוות"],
  shopify: ["Soporte para Shopify", "תמיכה ב-Shopify"],
  realEstate: ["Sector inmobiliario / MLS", "נדל״ן ו-MLS"],
  transparency: ["Transparencia de tarifas de Meta", "שקיפות תעריפי Meta"],
  fit: ["Perfil recomendado", "מתאים במיוחד ל"],
  featured: ["Destacado", "מומלץ"],
  different: ["Cómo funciona WhachatCRM", "איך WhachatCRM עובדת"],
  differentIntro: ["WhachatCRM reúne los canales que usan los equipos de ventas y soporte en un CRM omnicanal.", "WhachatCRM מרכזת את הערוצים של צוותי מכירות ושירות ב-CRM רב-ערוצי."],
  channels: ["Canales en una bandeja", "כל הערוצים בתיבה אחת"],
  channelsBody: ["Consulta el historial y el contexto de CRM de WhatsApp, Messenger, Instagram, SMS, Telegram y chat web.", "עיינו בהיסטוריה ובנתוני ה-CRM של WhatsApp, ‏Messenger, ‏Instagram, ‏SMS, ‏Telegram וצ׳אט באתר."],
  industry: ["Plantillas por sector", "תבניות לפי ענף"],
  industryBody: ["Configura flujos de retención y vincula las conversaciones con pedidos y propiedades.", "הגדירו תהליכי שימור וקשרו בין שיחות להזמנות ולנכסים."],
  property: ["motor de crecimiento inmobiliario", "מנוע צמיחה לנדל״ן"],
  meta: ["Tarifas de Meta sin recargo", "תעריפי Meta ללא תוספת"],
  metaBody: ["WhachatCRM aplica un 0% de recargo sobre la mensajería de Meta. Consulta el coste del plan antes de contratar.", "WhachatCRM מוסיפה 0% לתעריפי ההודעות של Meta. בדקו את מחיר המסלול לפני ההצטרפות."],
  teams: ["Para qué equipos sirve WhachatCRM", "לאילו צוותים WhachatCRM מתאימה"],
  guides: ["Guías y alternativas de CRM para WhatsApp", "מדריכים וחלופות ל-CRM ב-WhatsApp"],
  ctaBody: ["Empieza gratis, conecta WhatsApp mediante el registro de Meta y prueba la bandeja, AI Copilot y las plantillas con tu equipo.", "התחילו בחינם, חברו WhatsApp דרך ההרשמה של Meta ובדקו את התיבה, AI Copilot והתבניות עם הצוות."],
  sales: ["Hablar con ventas", "דברו עם צוות המכירות"],
} satisfies Record<string, Pair>;

const pain: Card[] = [
  [["Los clientes escriben en varios canales", "לקוחות שולחים הודעות בכמה ערוצים"], ["Un equipo que solo atiende WhatsApp puede perder mensajes de Instagram, Messenger, SMS y el sitio web.", "צוות שעובד רק ב-WhatsApp עלול להחמיץ הודעות ב-Instagram, ‏Messenger, ‏SMS ובאתר."]],
  [["Una bandeja compartida", "תיבה משותפת"], ["Asignar cada conversación evita respuestas duplicadas y facilita los traspasos entre agentes.", "שיוך כל שיחה לנציג מונע תשובות כפולות ומקל על העברה בין נציגים."]],
  [["Seguimiento de ventas", "מעקב מכירות"], ["Los recordatorios y el embudo muestran qué clientes necesitan una respuesta.", "תזכורות ומשפך מכירות מראים אילו לקוחות מחכים למענה."]],
  [["Prioridad con automatización e IA", "תעדוף באמצעות אוטומציה ו-AI"], ["Califica contactos, sugiere respuestas y dirige primero las consultas urgentes.", "דרגו אנשי קשר, קבלו הצעות לתשובות ונתבו קודם פניות דחופות."]],
  [["Agencias con varias cuentas", "סוכנויות שמנהלות כמה לקוחות"], ["Reutiliza plantillas y procesos de incorporación para distintas marcas.", "השתמשו שוב בתבניות ובתהליכי הצטרפות עבור מותגים שונים."]],
];

const criteria: Card[] = [
  [["WhatsApp Business API oficial", "WhatsApp Business API הרשמי"], ["Busca una conexión oficial de Meta para proteger el número y mantener una entrega estable.", "חפשו חיבור רשמי של Meta כדי להגן על המספר ולשמור על מסירה יציבה."]],
  [["Registro integrado", "הרשמה מוטמעת"], ["El registro guiado de Meta simplifica la conexión de un número comercial.", "ההרשמה המודרכת של Meta מקלה על חיבור מספר עסקי."]],
  [["Bandeja unificada", "תיבה מאוחדת"], ["Busca una cronología por contacto para WhatsApp, Messenger, Instagram, correo, SMS y chat web.", "חפשו ציר זמן לכל איש קשר עבור WhatsApp, ‏Messenger, ‏Instagram, דוא״ל, SMS וצ׳אט באתר."]],
  [["Asistencia con IA y calificación", "סיוע AI ודירוג לידים"], ["Confirma qué planes incluyen borradores, resúmenes y calificación de leads.", "ודאו אילו מסלולים כוללים טיוטות, סיכומי שיחות ודירוג לידים."]],
  [["Plantillas de automatización", "תבניות אוטומציה"], ["Reutiliza flujos de seguimiento, calificación y asignación. En WhachatCRM se incluyen en Pro.", "השתמשו בתהליכי מעקב, סינון ושיוך מוכנים. ב-WhachatCRM הם כלולים ב-Pro."]],
  [["Bandeja compartida", "תיבת צוות משותפת"], ["Busca asignación, notas internas y controles para evitar respuestas duplicadas.", "חפשו שיוך שיחות, הערות פנימיות ומנגנונים למניעת תשובות כפולות."]],
  [["Notas, etiquetas y embudo", "הערות, תגיות ומשפך"], ["Vincula conversaciones con contactos, etapas y recordatorios.", "קשרו בין שיחות, אנשי קשר, שלבים ותזכורות."]],
  [["Correo y Gmail", "דוא״ל ו-Gmail"], ["Gmail con OAuth mantiene el seguimiento por correo junto a WhatsApp y los canales de Meta.", "Gmail דרך OAuth מרכז את מעקב הדוא״ל עם WhatsApp וערוצי Meta."]],
  [["Integración con CRM", "אינטגרציה עם CRM"], ["Comprueba la autorización y qué datos de contactos y embudo se sincronizan.", "בדקו את ההרשאות ואילו נתוני אנשי קשר ושלבי מכירה מסתנכרנים."]],
  [["Shopify", "Shopify"], ["Consulta pedidos y clientes durante el chat y revisa las plantillas de retención disponibles.", "צפו בהזמנות ולקוחות במהלך השיחה ובדקו אילו תבניות שימור זמינות."]],
  [["Sector inmobiliario y búsqueda de propiedades", "נדל״ן והתאמת נכסים"], ["Las recomendaciones que aparecen en el chat ayudan a concertar visitas.", "המלצות נכסים בשיחה עוזרות לתאם ביקורים."]],
  [["Usuarios ilimitados en Pro", "משתמשים ללא הגבלה ב-Pro"], ["Calcula cuánto costará sumar agentes y colaboradores.", "חשבו מה תעלה הוספת נציגים ואנשי צוות."]],
  [["Transparencia de tarifas de Meta", "שקיפות תעריפי Meta"], ["Comprueba si el proveedor cobra algún recargo y separa los costes de Meta de la suscripción.", "בדקו אם הספק מוסיף תשלום והפרידו בין עלויות Meta לבין המינוי."]],
];

const fits: Record<string, Pair> = {
  WATI: ["Equipos centrados en WhatsApp con bandeja y automatización", "צוותי WhatsApp שצריכים תיבה ואוטומציה"],
  "Respond.io": ["Equipos medianos que necesitan varios canales y reglas de asignación", "צוותים בינוניים עם כמה ערוצים וכללי שיוך"],
  Interakt: ["Ventas, soporte y campañas por WhatsApp", "מכירות, שירות וקמפיינים ב-WhatsApp"],
  Zoko: ["Comercios que conectan WhatsApp con flujos de Shopify", "חנויות המחברות WhatsApp לתהליכי Shopify"],
  ManyChat: ["Automatización de marketing y chatbots para redes sociales", "אוטומציית שיווק וצ׳אטבוטים לרשתות חברתיות"],
  WhachatCRM: ["Pymes y agencias que necesitan bandeja multicanal, IA, Shopify y flujos inmobiliarios", "עסקים וסוכנויות שצריכים תיבה רב-ערוצית, AI, ‏Shopify ותהליכי נדל״ן"],
};

const segments: Card[] = [
  [["Agencias", "סוכנויות"], ["Reutiliza bandejas, plantillas y flujos con IA entre clientes.", "השתמשו בתיבות, תבניות ותהליכי AI אצל כמה לקוחות."]],
  [["Shopify y comercio electrónico", "Shopify ומסחר מקוון"], ["Vincula pedidos con WhatsApp y recupera carritos.", "קשרו הזמנות ל-WhatsApp ושחזרו עגלות."]],
  [["Equipos inmobiliarios", "צוותי נדל״ן"], ["Califica compradores, recomienda propiedades y asigna leads.", "סננו קונים, המליצו על נכסים והקצו לידים."]],
  [["Empresas de servicios", "עסקי שירות"], ["Reserva citas, responde preguntas y asigna conversaciones.", "תאמו פגישות, ענו על שאלות והקצו שיחות."]],
  [["Equipos de ventas", "צוותי מכירות"], ["Registra seguimientos, notas y etapas junto a cada chat.", "תעדו מעקב, הערות ושלבים ליד כל שיחה."]],
  [["Equipos de soporte", "צוותי שירות"], ["Resuelve consultas con bandeja compartida, etiquetas y asistencia con IA.", "פתרו פניות עם תיבה משותפת, תגיות וסיוע AI."]],
];

const faqs: Card[] = [
  [["¿Cuál es el mejor CRM para WhatsApp en 2026?", "מהו ה-CRM הטוב ביותר ל-WhatsApp ב-2026?"], ["Depende del equipo. Compara acceso oficial a la API, canales, automatización, IA y transparencia de tarifas.", "זה תלוי בצוות. השוו גישה רשמית ל-API, ערוצים, אוטומציה, AI ושקיפות תעריפים."]],
  [["¿Necesito WhatsApp Business API?", "האם צריך WhatsApp Business API?"], ["Es útil cuando varios empleados comparten un número, cuando necesitas integraciones o cuando el volumen supera lo que permite la aplicación.", "ה-API שימושי כשכמה עובדים חולקים מספר, כשצריך אינטגרציות או כשנפח השיחות גדול ממה שהיישום מאפשר."]],
  [["¿Qué diferencia hay entre la aplicación y un CRM?", "מה ההבדל בין היישום לבין CRM?"], ["Un CRM añade bandeja compartida, asignación, notas, automatización e integraciones a través de la API oficial.", "CRM מוסיף תיבה משותפת, שיוך, הערות, אוטומציה ואינטגרציות דרך ה-API הרשמי."]],
  [["¿Por qué importa una bandeja omnicanal?", "למה חשובה תיבה רב-ערוצית?"], ["Una cronología por contacto conserva el contexto, evita respuestas dobles y ayuda a dar continuidad a los leads.", "ציר זמן לכל איש קשר שומר על ההקשר, מונע תשובות כפולות ועוזר להמשיך טיפול בלידים."]],
  [["¿Puedo usar Instagram y Messenger?", "אפשר להשתמש ב-Instagram וב-Messenger?"], ["Sí. WhachatCRM reúne esos canales con WhatsApp en el mismo espacio de trabajo.", "כן. WhachatCRM מרכזת את שני הערוצים עם WhatsApp בסביבת עבודה אחת."]],
  [["¿Pueden usarlo las agencias?", "האם המערכת מתאימה לסוכנויות?"], ["Sí. Las agencias pueden reutilizar estructuras de bandeja y flujos con IA. El programa de partners apoya la implementación y la reventa.", "כן. סוכנויות יכולות להשתמש שוב במבנה התיבה ובתהליכי AI. תוכנית השותפים תומכת בהטמעה ובמכירה."]],
  [["¿WhachatCRM aplica recargos a Meta?", "האם WhachatCRM מוסיפה תשלום לתעריפי Meta?"], ["No. La suscripción se cobra por separado y los cargos de WhatsApp siguen las tarifas de Meta.", "לא. המינוי מחויב בנפרד ותשלומי WhatsApp מחושבים לפי תעריפי Meta."]],
  [["¿Hay integración con Shopify?", "האם יש חיבור ל-Shopify?"], ["Sí. Puedes ver pedidos y clientes en las conversaciones y usar flujos de recuperación y retención.", "כן. אפשר לראות הזמנות ולקוחות בשיחות ולהשתמש בתהליכי שחזור עגלות ושימור."]],
  [["¿Sirve para inmobiliarias?", "האם המערכת מתאימה לנדל״ן?"], ["Sí. Ofrece calificación, seguimiento, páginas de agentes y coincidencias con el MLS cuando está configurado.", "כן. המערכת מציעה סינון, מעקב, דפי סוכנים והתאמת נכסים כשחיבור MLS מוגדר."]],
  [["¿Puede la IA calificar leads de WhatsApp?", "האם AI יכול לדרג לידים ב-WhatsApp?"], ["Sí. AI Copilot resume, sugiere respuestas y destaca leads con mayor intención para que el equipo priorice.", "כן. AI Copilot מסכם, מציע תשובות ומבליט לידים עם כוונת רכישה גבוהה כדי שהצוות יוכל לתעדף."]],
  [["¿Incluye correo y Gmail?", "האם דוא״ל ו-Gmail כלולים?"], ["Sí. Conecta Gmail mediante OAuth y atiende el correo junto a los canales de Meta.", "כן. חברו Gmail באמצעות OAuth וטפלו בדוא״ל לצד ערוצי Meta."]],
  [["¿El plan gratuito incluye chatbot?", "האם המסלול החינמי כולל צ׳אטבוט?"], ["El chatbot visual y las plantillas preconfiguradas están incluidos en Pro. Puedes probar la bandeja y el CRM en Gratis.", "הצ׳אטבוט החזותי והתבניות המוכנות כלולים ב-Pro. אפשר לבדוק את התיבה ואת ה-CRM בחינם."]],
  [["¿Cuánto cuesta WhachatCRM?", "כמה WhachatCRM עולה?"], ["Hay un plan gratuito y Pro por 49 USD al mes con usuarios ilimitados y AI Brain. Meta cobra sus tarifas aparte.", "יש מסלול חינמי ו-Pro ב-49 דולר לחודש עם משתמשים ללא הגבלה ו-AI Brain. ‏Meta גובה את התעריפים שלה בנפרד."]],
  [["¿Qué diferencia a WhachatCRM de Respond.io o WATI?", "במה WhachatCRM שונה מ-Respond.io או WATI?"], ["Compara el registro de Meta, Gmail en la bandeja, las integraciones y plantillas básicas en Gratis, y los usuarios ilimitados en Pro.", "השוו את ההרשמה של Meta, ‏Gmail בתיבה, אינטגרציות ותבניות בסיסיות בחינם ומשתמשים ללא הגבלה ב-Pro."]],
  [["¿Qué conviene probar antes de elegir?", "מה כדאי לבדוק לפני שבוחרים?"], ["Prueba el registro, los canales, la automatización, la IA, la asignación, las integraciones y el coste total con flujos reales.", "בדקו הרשמה, ערוצים, אוטומציה, AI, שיוך, אינטגרציות ועלות כוללת בתהליכי עבודה אמיתיים."]],
];

const pills: Pair[] = [
  ["WhatsApp", "WhatsApp"], ["Messenger", "Messenger"], ["Instagram", "Instagram"],
  ["Correo / Gmail", "דוא״ל ו-Gmail"], ["SMS", "SMS"], ["Chat web", "צ׳אט באתר"],
  ["Automatización", "אוטומציה"], ["Asistencia con IA", "סיוע AI"], ["Bandeja de equipo", "תיבת צוות"],
];

export function getComparisonIndexContent(locale: MarketingLocale) {
  if (locale === "en") return {
    meta: BEST_WHATSAPP_CRM_2026_META, pills: HERO_CHANNEL_PILLS, pain: WHATSAPP_ONLY_PAIN_POINTS,
    criteria: BUYER_CRITERIA, platforms: PLATFORM_COMPARISON, segments: BEST_FOR_SEGMENTS,
    differentiators: WHACHAT_DIFFERENTIATORS, faqs: FAQ_ITEMS, guides: RELATED_GUIDE_LINKS,
  };
  const tr = (pair: Pair) => pair[locale === "es" ? 0 : 1];
  const card = ([title, description]: Card) => ({ title: tr(title), description: tr(description) });
  const meta = getRemainingMarketingCopy(comparisonIndexPath, locale)!;
  return {
    meta: { ...meta, keywords: `${meta.h1}, WhatsApp CRM, WhachatCRM` },
    pills: pills.map(tr),
    pain: pain.map(card),
    criteria: criteria.map((item, i) => ({ ...card(item), link: localizeComparisonLink(BUYER_CRITERIA[i].link, locale) })),
    platforms: PLATFORM_COMPARISON.map((row) => ({ ...row, bestFit: tr(fits[row.platform]) })),
    segments: segments.map(card),
    differentiators: getPlatformAdvantages(locale).map(({ description }) => description),
    faqs: faqs.map(([question, answer]) => ({ question: tr(question), answer: tr(answer) })),
    guides: RELATED_GUIDE_LINKS.map((item) => localizeComparisonLink(item, locale)),
  };
}
