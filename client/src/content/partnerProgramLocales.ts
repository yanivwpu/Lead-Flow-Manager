import { getRemainingMarketingCopy } from "@shared/remainingMarketingMeta";
import type { MarketingLocale } from "@shared/marketingLocale";
import { PARTNER_DEFAULT_COMMISSION_RATE } from "@/lib/partnerProgram";
import {
  PARTNER_HERO, PARTNER_MODELS, PARTNER_WHY_BENEFITS, PARTNER_INDUSTRY_SECTION,
  PARTNER_INDUSTRY_SHOWCASES, PARTNER_SOLUTIONS_SECTION, PARTNER_PRODUCT_LINES,
  PARTNER_STEPS, PARTNER_FAQS, PARTNER_RELATED_LINKS,
} from "./partnerProgramContent";

const rate = PARTNER_DEFAULT_COMMISSION_RATE.replace(".00", "");

const es = {
  heroIntro: "WhachatCRM es una plataforma de mensajería con IA para agencias, consultores y distribuidores que incorporan clientes y ganan comisiones mientras sus suscripciones siguen activas.",
  bullets: ["Implementa automatizaciones de WhatsApp, Messenger e Instagram", `Gana una comisión recurrente del ${rate}% de por vida sobre las suscripciones de pago`, "Trabaja con comercios electrónicos, empresas de servicios, equipos de soporte y profesionales inmobiliarios", "0% de recargo sobre las tarifas de mensajería de Meta"],
  sections: ["Soluciones que puedes implementar para tus clientes", "Muestra flujos reales del producto, acelera la puesta en marcha y amplía tu oferta a otros sectores desde una sola plataforma.", "Una plataforma con múltiples oportunidades de ingresos", "Incluye la puesta en marcha, la IA y la automatización en los servicios que ya vendes y genera ingresos mensuales a medida que crecen tus clientes."],
  models: [
    ["Partner de referidos", "Consultores, creadores, profesionales independientes, agentes y asesores.", "Comparte WhachatCRM con tu red", `Gana una comisión recurrente del ${rate}% de por vida`, "Empieza sin configuración técnica", "Sigue tus referidos y conversiones"],
    ["Partner de agencia", "Agencias de marketing y web, consultores de CRM y especialistas en automatización.", "Ofrece automatización con WhatsApp, Messenger, Instagram e IA", "Ayuda a tus clientes a activar y configurar sus flujos", "Gana comisiones recurrentes", "Ofrece servicios de configuración de pago"],
    ["Partner inmobiliario", "Formadores, inmobiliarias, consultores de IDX/MLS y asesores de tecnología inmobiliaria.", "Promueve la calificación de leads con IA", "Encuentra propiedades en el MLS", "Ofrece páginas de agentes", "Ofrece Realtor Growth Engine", "Automatiza el seguimiento"],
    ["Partner de Shopify y comercio electrónico", "Especialistas en Shopify, consultores de comercio electrónico y agencias digitales.", "Usa plantillas gratuitas de recuperación de carritos", "Usa plantillas gratuitas de retención y chatbots con IA", "Centraliza el seguimiento y el soporte por WhatsApp", "Responde preguntas sobre productos y pedidos con AI Copilot", "Instala plantillas para comercios en un clic"],
  ],
  benefits: [`Comisión recurrente del ${rate}% de por vida`, "Mercado de mensajería con IA en expansión", "Bandeja compartida de WhatsApp, Messenger e Instagram", "Plantillas gratuitas para recuperar carritos y retener clientes, chatbot gratuito con IA y secuencias de seguimiento con IA.", "AI Copilot y calificación de leads", "0% de recargo por mensajería de Meta. Tus clientes pagan directamente la tarifa estándar de Meta.", "CRM inmobiliario con integración MLS", "Soporte y recursos para partners"],
  showcases: [
    ["Registro integrado de WhatsApp", "El registro integrado oficial de Meta permite conectar la cuenta de WhatsApp Business del cliente en minutos.", "Verificación comercial guiada dentro de WhachatCRM", "Puesta en marcha estándar sin tokens manuales", "Activación más rápida en Cloud API", "Registro integrado de Meta para empresas", "Conecta la cuenta de WhatsApp Business del cliente a través del registro oficial de Meta."],
    ["Shopify y comercio electrónico", "Activa desde el primer día automatizaciones con plantillas gratuitas que tus clientes pueden personalizar.", "Secuencias gratuitas de recuperación de carritos", "Plantillas de retención y ofertas por tiempo limitado", "Soporte y marketing en la misma conversación", "Plantillas de automatización para comercio electrónico", "Plantillas gratuitas de recuperación de carritos, nutrición de leads y ofertas por tiempo limitado para Shopify."],
    ["Sector inmobiliario", "Ofrece calificación con IA, búsqueda de propiedades en el MLS y seguimiento automatizado.", "La IA califica a compradores y vendedores a partir de sus conversaciones", "Recomendaciones del MLS en la bandeja de entrada", "Páginas de agentes y flujos de Growth Engine incluidos", "Coincidencias de propiedades con el MLS", "La IA explica por qué una propiedad encaja con las preferencias del comprador."],
  ],
  steps: [["Solicita participar", "Cuéntanos sobre tu negocio, tu audiencia o tus clientes."], ["Recibe la aprobación", "Revisamos tu solicitud y asignamos la modalidad que mejor se adapte a tu actividad."], ["Recomienda, incorpora y gana", "Refiere contactos, ayuda a los clientes a empezar y gana comisiones recurrentes sobre las suscripciones de pago."]],
  faqs: [
    ["¿Quién puede ser partner de WhachatCRM?", "Consultores, agencias, creadores, formadores inmobiliarios, expertos en Shopify, especialistas en automatización y asesores que ayudan a mejorar la atención al cliente."],
    ["¿Cuánto ganan los partners?", `Los afiliados aprobados reciben una comisión recurrente del ${rate}% sobre los ingresos elegibles de la suscripción base mientras la cuenta del cliente siga activa.`],
    ["¿La comisión es de por vida?", "Sí. Los afiliados aprobados cobran mientras el cliente conserve una suscripción de pago activa, según el acuerdo de partners."],
    ["¿Hace falta experiencia técnica?", "Los partners de referidos pueden empezar sin configuración. Para agencias e implementadores resulta útil conocer WhatsApp, CRM y automatización. WhachatCRM ofrece puesta en marcha guiada y plantillas."],
    ["¿Pueden las agencias cobrar por la configuración?", "Sí. Además de la comisión, pueden cobrar por la puesta en marcha, los flujos de trabajo, la personalización de plantillas y los servicios gestionados."],
    ["¿WhachatCRM aplica recargos a las tarifas de Meta?", "No. WhachatCRM aplica un 0% de recargo. El cliente paga a Meta directamente a su tarifa estándar."],
    ["¿Pueden participar consultores inmobiliarios?", "Sí. Pueden ofrecer calificación con IA, coincidencias del MLS, páginas de agentes y automatizaciones de Realtor Growth Engine."],
    ["¿Pueden participar expertos en Shopify?", "Sí. Pueden ofrecer recuperación de carritos, seguimiento de pedidos, soporte con IA y la bandeja unificada."],
    ["¿Cómo se siguen los referidos?", "Cada partner aprobado recibe un enlace único y un panel en el portal. La atribución al primer contacto asigna cada registro referido a su partner."],
    ["¿Cuándo se pagan las comisiones?", "El panel registra las nuevas suscripciones y renovaciones. El acuerdo de partners establece cuándo y cómo se pagan."],
    ["¿Hay soporte para partners?", "Sí. Los partners aprobados reciben recursos, orientación sobre el producto y asistencia para incorporar clientes."],
    ["¿Puedo usar WhachatCRM en mi negocio?", "Sí. Puedes gestionar tus propias conversaciones mientras recomiendas la plataforma. Empieza gratis y cambia de plan cuando lo necesites."],
  ],
  links: ["Bandeja unificada", "Configuración de WhatsApp Business API", "AI Copilot", "Plantillas de automatización", "CRM para Shopify", "CRM inmobiliario", "Integración MLS", "Páginas de agentes", "Realtor Growth Engine", "CRM para WhatsApp", "Calificación de leads con IA", "Precios"],
  chrome: {
    program: "Programa de partners",
    home: "Inicio",
    clientCountExample: "P. ej., 25",
    portal: "Portal de partners",
    pricing: "Precios",
    apply: "Solicitar",
    applyToPartner: "Solicitar ser partner",
    bookCall: "Reserva una llamada",
    models: "Modalidades del programa",
    modelsIntro: "Elige la modalidad que mejor se adapte a tu actividad. La confirmaremos al aprobar tu solicitud.",
    why: "Ventajas de asociarte con WhachatCRM",
    whyIntro: "Ofrece una plataforma de mensajería con IA en varios sectores desde una sola infraestructura.",
    how: "Cómo funciona",
    howIntro: "De la solicitud a las comisiones recurrentes.",
    faq: "Preguntas frecuentes del programa",
    explore: "Explora las funciones de WhachatCRM",
    ready: "¿Quieres crecer con WhachatCRM?",
    join: "Únete a las agencias y consultores que generan ingresos recurrentes con un CRM de mensajería con IA.",
    inboxCaption: "Bandeja multicanal con AI Copilot y automatizaciones para distintos sectores.",
    copilotTitle: "AI Copilot disponible desde el primer día",
    channelsTitle: "Todos los canales que tus clientes necesitan",
    channelsCaption: "WhatsApp, Messenger, Instagram y más en una bandeja para todos tus clientes.",
    emailExample: "Nombre@empresa.com",
  },
};

const he: typeof es = {
  heroIntro: "WhachatCRM היא מערכת מסרים מבוססת AI לסוכנויות, ליועצים ולמשווקים שמצרפים לקוחות ומקבלים עמלה כל עוד המינוי שלהם פעיל.",
  bullets: ["הטמיעו אוטומציות של WhatsApp, Messenger ו-Instagram", `קבלו עמלה חוזרת של ${rate}% לכל חיי המינוי בתשלום`, "תנו שירות לחנויות מקוונות, לעסקי שירות, לצוותי תמיכה ולאנשי נדל״ן", "0% תוספת לתעריפי ההודעות של Meta"],
  sections: ["פתרונות שאפשר להטמיע אצל לקוחות", "הציגו ללקוחות תהליכי עבודה אמיתיים, האיצו את ההטמעה והרחיבו את הפעילות לענפים נוספים ממערכת אחת.", "מערכת אחת עם כמה מקורות הכנסה", "שלבו הטמעה, AI ואוטומציה בשירותים שאתם כבר מוכרים ובנו הכנסה חודשית ככל שהלקוחות גדלים."],
  models: [
    ["שותפי הפניה", "יועצים, יוצרים, עצמאים, סוכנים ויועצים עסקיים.", "שתפו את WhachatCRM עם אנשי הקשר שלכם", `קבלו עמלה חוזרת של ${rate}% לכל חיי המינוי`, "התחילו ללא הגדרה טכנית", "עקבו אחר הפניות והמרות"],
    ["שותפי סוכנות", "סוכנויות שיווק ובניית אתרים, יועצי CRM ומומחי אוטומציה.", "הציעו אוטומציה ב-WhatsApp, Messenger ו-Instagram ובאמצעות AI", "עזרו ללקוחות להפעיל ולהגדיר תהליכי עבודה", "קבלו עמלות חוזרות", "הציעו שירותי הטמעה בתשלום"],
    ["שותפי נדל״ן", "מאמנים, משרדי תיווך, יועצי IDX ו-MLS ומומחי טכנולוגיית נדל״ן.", "הציעו סינון לידים באמצעות AI", "התאימו נכסים ממאגר MLS", "הציעו דפי סוכנים", "הציעו את Realtor Growth Engine", "הפכו את המעקב לאוטומטי"],
    ["שותפי Shopify ומסחר מקוון", "מומחי Shopify, יועצי מסחר מקוון וסוכנויות דיגיטל.", "השתמשו בתבניות חינמיות לשחזור עגלות", "השתמשו בתבניות חינמיות לשימור לקוחות ולצ׳אטבוט AI", "נהלו מעקב ושירות ב-WhatsApp מתיבה אחת", "ענו על שאלות על מוצרים והזמנות עם AI Copilot", "התקינו לחנויות תבניות בלחיצה אחת"],
  ],
  benefits: [`עמלה חוזרת של ${rate}% לכל חיי המינוי`, "שוק צומח של מסרים מבוססי AI", "תיבה מאוחדת ל-WhatsApp, Messenger ו-Instagram", "תבניות חינמיות לשחזור עגלות ולשימור לקוחות, צ׳אטבוט חינמי ותהליכי מעקב באמצעות AI.", "AI Copilot ודירוג לידים", "0% תוספת לעמלות של Meta. הלקוחות משלמים ישירות ל-Meta לפי התעריף הרגיל שלה.", "CRM לנדל״ן בחיבור ל-MLS", "תמיכה ומשאבים לשותפים"],
  showcases: [
    ["הרשמה מוטמעת ל-WhatsApp", "ההרשמה הרשמית של Meta מאפשרת לחבר את חשבון WhatsApp Business של הלקוח בתוך דקות.", "אימות עסק מודרך בתוך WhachatCRM", "הטמעה רגילה ללא אסימוני API ידניים", "הפעלה מהירה יותר של Cloud API", "הרשמה מוטמעת של Meta לעסקים", "חברו את חשבון WhatsApp Business של הלקוח באמצעות ההרשמה הרשמית של Meta."],
    ["Shopify ומסחר מקוון", "הפעילו מהיום הראשון אוטומציות באמצעות תבניות חינמיות שהלקוחות יכולים להתאים לעסק שלהם.", "רצפים חינמיים לשחזור עגלות נטושות", "תבניות לשימור לקוחות ולמבצעים מוגבלים בזמן", "שירות ושיווק באותה שיחה", "תבניות אוטומציה למסחר מקוון", "תבניות חינמיות לשחזור עגלות, טיפוח לידים ומבצעים מוגבלים בזמן לחנויות Shopify."],
    ["נדל״ן", "הציעו סינון לידים עם AI, התאמת נכסים ממאגר MLS ומעקב אוטומטי.", "AI מדרג קונים ומוכרים לפי תוכן השיחות", "המלצות ממאגר MLS בתיבת ההודעות", "דפי סוכנים ותהליכים מוכנים של Growth Engine כלולים", "התאמת נכסים ממאגר MLS", "AI מסביר כיצד הנכס מתאים להעדפות הקונה."],
  ],
  steps: [["הגישו בקשה", "ספרו לנו על העסק, הקהל או הלקוחות שלכם."], ["קבלו אישור", "נבדוק את הבקשה ונבחר את מסלול השותפות המתאים לפעילות שלכם."], ["הפנו לקוחות וקבלו עמלה", "הפנו לקוחות, עזרו להם להתחיל וקבלו עמלות חוזרות על מינויים בתשלום."]],
  faqs: [
    ["מי יכול להצטרף לתוכנית?", "יועצים, סוכנויות, יוצרים, מאמני נדל״ן, מומחי Shopify ואנשי אוטומציה שעוזרים לעסקים לשפר את התקשורת עם לקוחות."],
    ["מה שיעור העמלה?", `שותפים מאושרים מקבלים עמלה חוזרת של ${rate}% מההכנסה המזכה ממינוי הבסיס כל עוד חשבון הלקוח פעיל.`],
    ["האם העמלה היא לכל החיים?", "כן. שותפים מאושרים מקבלים עמלה כל עוד המינוי בתשלום של הלקוח פעיל, בכפוף להסכם השותפות."],
    ["האם נדרש ניסיון טכני?", "שותפי הפניה יכולים להתחיל בלי הגדרות טכניות. ניסיון עם WhatsApp, אוטומציה ו-CRM עוזר בהטמעה, ו-WhachatCRM מספקת הדרכה ותבניות מוכנות."],
    ["האם סוכנויות יכולות לגבות תשלום על ההטמעה?", "כן. אפשר לגבות תשלום על הצטרפות, תכנון תהליכים, התאמת תבניות ושירות מנוהל, בנוסף לעמלות."],
    ["האם WhachatCRM מוסיפה תשלום לתעריפי Meta?", "לא. התוספת היא 0%. הלקוחות משלמים ישירות ל-Meta לפי התעריף הרגיל שלה."],
    ["האם יועצי נדל״ן יכולים להצטרף?", "כן. הם יכולים להציע סינון לידים עם AI, התאמת נכסים מ-MLS, דפי סוכנים ואת האוטומציות של Realtor Growth Engine."],
    ["האם מומחי Shopify יכולים להצטרף?", "כן. הם יכולים להציע שחזור עגלות, מעקב אחר הזמנות, תמיכה עם AI ותיבה מאוחדת לשיחות לקוח."],
    ["איך עוקבים אחר הפניות?", "שותף מאושר מקבל קישור הפניה ייחודי ולוח בקרה בפורטל. ההרשמה משויכת לשותף לפי נקודת המגע הראשונה."],
    ["מתי משלמים את העמלות?", "לוח הבקרה מציג עמלות על מינויים וחידושים. מועד התשלום ואופן התשלום מוגדרים בהסכם השותפות."],
    ["האם יש תמיכה לשותפים?", "כן. לשותפים מאושרים יש משאבים, הנחיות מוצר ותמיכה בהטמעת המערכת ללקוחות."],
    ["האם אפשר להשתמש במערכת גם בעסק שלי?", "כן. אפשר לנהל את השיחות שלכם ב-WhachatCRM ולהפנות עסקים אחרים במקביל. התחילו במסלול החינמי ושדרגו לפי הצורך."],
  ],
  links: ["תיבה מאוחדת", "חיבור WhatsApp Business API", "AI Copilot", "תבניות אוטומציה", "CRM ל-Shopify", "CRM לנדל״ן", "חיבור ל-MLS", "דפי סוכנים", "Realtor Growth Engine", "CRM ל-WhatsApp", "דירוג לידים עם AI", "מחירים"],
  chrome: {
    program: "תוכנית שותפים",
    home: "בית",
    clientCountExample: "לדוגמה, 25",
    portal: "פורטל שותפים",
    pricing: "מחירים",
    apply: "הגשת בקשה",
    applyToPartner: "הגישו בקשת הצטרפות",
    bookCall: "קבעו שיחת היכרות",
    models: "מסלולי שותפות",
    modelsIntro: "בחרו במסלול המתאים לפעילות שלכם. נאשר את המסלול בעת אישור הבקשה.",
    why: "למה להצטרף ל-WhachatCRM",
    whyIntro: "הציעו מערכת מסרים עם AI ללקוחות בענפים שונים מתשתית אחת.",
    how: "איך זה עובד",
    howIntro: "מהגשת הבקשה ועד לקבלת עמלות חוזרות.",
    faq: "שאלות נפוצות על התוכנית",
    explore: "מוצרי WhachatCRM",
    ready: "מוכנים לצמוח עם WhachatCRM?",
    join: "הצטרפו לסוכנויות וליועצים שמייצרים הכנסה חוזרת מ-CRM מבוסס AI לניהול שיחות לקוח.",
    inboxCaption: "תיבה רב-ערוצית עם AI Copilot ואוטומציות לענפים שונים.",
    copilotTitle: "AI Copilot זמין כבר מהיום הראשון",
    channelsTitle: "כל ערוצי הלקוחות שלכם",
    channelsCaption: "WhatsApp, Messenger, Instagram וערוצים נוספים בתיבה אחת.",
    emailExample: "name@company.com",
  },
};

const englishChrome = {
  program: "Partner Program",
  home: "Home",
  clientCountExample: "e.g. 25",
  portal: "Partner Portal",
  pricing: "Pricing",
  apply: "Apply",
  applyToPartner: "Apply to Become a Partner",
  bookCall: "Book a Partner Call",
  models: "Partner models",
  modelsIntro: "Choose the path that matches how you work with clients. We assign the best fit during approval.",
  why: "Why partner with WhachatCRM",
  whyIntro: "A single AI messaging suite you can resell across industries—without building custom infrastructure for every client.",
  how: "How it works",
  howIntro: "A straightforward path from application to recurring commissions.",
  faq: "Partner program FAQs",
  explore: "Explore WhachatCRM product pages",
  ready: "Ready to grow with WhachatCRM?",
  join: "Join agencies and consultants earning recurring revenue from a multi-industry AI messaging CRM.",
  inboxCaption: "Omnichannel inbox with AI Copilot and automations — one platform for every client vertical you serve.",
  copilotTitle: "AI Copilot your clients see on day one",
  channelsTitle: "Every channel your clients need",
  channelsCaption: "WhatsApp, Messenger, Instagram, and more — one inbox across industries.",
  emailExample: "you@company.com",
};

export function getPartnerProgramContent(locale: MarketingLocale) {
  const copy = locale === "en" ? null : { es, he }[locale];
  return {
    chrome: copy?.chrome ?? englishChrome,
    hero: copy ? { headline: getRemainingMarketingCopy("/partner-program", locale)!.h1, subheadline: copy.heroIntro, bullets: copy.bullets } : PARTNER_HERO,
    industry: copy ? { title: copy.sections[0], intro: copy.sections[1] } : PARTNER_INDUSTRY_SECTION,
    solutions: copy ? { title: copy.sections[2], intro: copy.sections[3] } : PARTNER_SOLUTIONS_SECTION,
    benefits: copy?.benefits ?? PARTNER_WHY_BENEFITS,
    models: PARTNER_MODELS.map((model, i) => {
      if (!copy) return model;
      const [title, audience, ...benefits] = copy.models[i];
      return { ...model, title, audience, benefits };
    }),
    showcases: PARTNER_INDUSTRY_SHOWCASES.map((showcase, i) => {
      if (!copy) return showcase;
      const [title, intro, first, second, third, screenshotTitle, caption] = copy.showcases[i];
      return { ...showcase, title, intro, bullets: [first, second, third], screenshotTitle, caption };
    }),
    steps: PARTNER_STEPS.map((step, i) => copy
      ? { ...step, title: copy.steps[i][0], description: copy.steps[i][1] }
      : step),
    faqs: copy?.faqs.map(([question, answer]) => ({ question, answer })) ?? PARTNER_FAQS,
    products: PARTNER_PRODUCT_LINES.map((link, i) => ({ ...link, label: copy?.links[i] ?? link.label })),
    related: PARTNER_RELATED_LINKS.map((link, i) => ({
      ...link,
      label: copy?.links[[9, 1, 0, 4, 5, 6, 3, 10, 11][i]] ?? link.label,
    })),
  };
}
