import type { MarketingLocale } from "@shared/marketingLocale";
import { getRemainingMarketingCopy } from "@shared/remainingMarketingMeta";
import {
  DEFAULT_COMPARISON_SCREENSHOTS,
  WHACHAT_MATRIX_BASE,
  WHACHAT_PLATFORM_ADVANTAGES,
  type CompetitorAlternativeContent,
  type RelatedLink,
} from "./comparisonShared";

type TranslatedLocale = Exclude<MarketingLocale, "en">;
type Pair = readonly [es: string, he: string];

function translation(pair: Pair, locale: TranslatedLocale) {
  return pair[locale === "es" ? 0 : 1];
}

export const comparisonCopy = {
  yes: ["Sí", "כן"],
  no: ["No", "לא"],
  partial: ["Parcial", "חלקי"],
  home: ["Inicio", "בית"],
  pricing: ["Precios", "מחירים"],
  startFree: ["Empieza gratis", "התחילו בחינם"],
  primary: ["Navegación principal", "ניווט ראשי"],
  breadcrumb: ["Ruta de navegación", "נתיב ניווט"],
  onPage: ["En esta página", "בעמוד זה"],
  summary: ["Resumen", "תקציר"],
  choose: ["Cómo elegir", "איך לבחור"],
  matrix: ["Tabla comparativa", "טבלת השוואה"],
  migration: ["Migración", "מעבר מערכת"],
  faq: ["Preguntas frecuentes", "שאלות נפוצות"],
  currentPlatform: ["La plataforma WhachatCRM", "מערכת WhachatCRM"],
  screenshots: ["Capturas del producto", "צילומי מסך של המוצר"],
  platformIntro: ["Registro integrado de Meta, bandeja unificada con correo, asistencia con IA en planes de pago, chatbot y plantillas desde Starter y CRM multicanal. WhatsApp Cloud API se conecta sin Twilio.", "הרשמה מוטמעת של Meta, תיבה מאוחדת עם דוא״ל, סיוע AI במסלולים בתשלום, צ׳אטבוט ותבניות החל מ-Starter ו-CRM רב-ערוצי. החיבור ל-WhatsApp Cloud API אינו דורש Twilio."],
  trust: ["Plan gratuito · Registro integrado de Meta · Chatbot y plantillas en Starter · Usuarios ilimitados en Pro", "מסלול חינמי · הרשמה מוטמעת של Meta · צ׳אטבוט ותבניות ב-Starter · משתמשים ללא הגבלה ב-Pro"],
  quick: ["Resumen rápido", "תקציר למקבלי החלטות"],
  audience: ["A quién va dirigida esta comparación", "למי מיועדת ההשוואה"],
  when: ["Cuándo elegir {name}", "מתי כדאי לבחור ב-{name}"],
  strengths: ["Puntos fuertes de {name}", "היתרונות של {name}"],
  limitations: ["Limitaciones de {name}", "המגבלות של {name}"],
  whachatFit: ["Cuándo elegir WhachatCRM", "מתי כדאי לבחור ב-WhachatCRM"],
  advantages: ["Ventajas de WhachatCRM en el trabajo diario", "היתרונות של WhachatCRM בעבודה היומיומית"],
  advantageIntro: ["Compara cómo cada plataforma afecta la colaboración y el seguimiento diario de tu equipo.", "השוו איך כל מערכת משפיעה על שיתוף הפעולה ועל המעקב היומיומי בצוות."],
  fullMatrix: ["WhachatCRM frente a {name}: comparación completa", "WhachatCRM מול {name}: השוואה מלאה"],
  matrixIntro: ["Consulta los planes vigentes de cada proveedor. La tabla incluye el registro de Meta, la bandeja unificada, Gmail, Shopify CRM y otras funciones.", "בדקו את המסלולים העדכניים אצל כל ספק. הטבלה כוללת את ההרשמה של Meta, התיבה המאוחדת, Gmail, ‏Shopify CRM ויכולות נוספות."],
  capability: ["Función", "יכולת"],
  pricingComparison: ["Comparación de precios", "השוואת מחירים"],
  separateCosts: ["Calcula por separado la suscripción y los cargos de WhatsApp de Meta.", "חשבו בנפרד את עלות המינוי ואת תעריפי WhatsApp של Meta."],
  pricingDisclaimer: ["Los precios y límites pueden cambiar. Confirma los detalles con cada proveedor. Meta puede actualizar sus tarifas y WhachatCRM aplica un 0% de recargo.", "מחירים ומגבלות יכולים להשתנות. ודאו את הפרטים מול כל ספק. Meta יכולה לעדכן את התעריפים שלה ו-WhachatCRM מוסיפה 0% עליהם."],
  freePaid: ["Funciones gratuitas y de pago", "יכולות בחינם ובתשלום"],
  free: ["Gratis", "חינם"],
  paid: ["De pago (Starter / Pro)", "בתשלום (Starter / Pro)"],
  migrationGuide: ["Guía de migración", "מדריך מעבר"],
  migrationIntro: ["Mantén activa tu cuenta de {name} hasta que tu equipo valide su trabajo diario en la bandeja unificada de WhachatCRM.", "השאירו את חשבון {name} פעיל עד שהצוות יוודא שהעבודה היומיומית מתאימה לתיבה המאוחדת של WhachatCRM."],
  alternativeFaq: ["Preguntas frecuentes sobre la alternativa a {name}", "שאלות נפוצות על החלופה ל-{name}"],
  recommendation: ["Recomendación final", "המלצה לסיכום"],
  ctaTitle: ["Compara WhachatCRM con tus flujos reales", "השוו את WhachatCRM בתהליכי העבודה שלכם"],
  ctaBody: ["Prueba gratis la bandeja unificada. Pro incluye chatbot, automatización, AI Brain y usuarios ilimitados. WhachatCRM aplica un 0% de recargo a las tarifas de Meta.", "בדקו בחינם את התיבה המאוחדת. מסלול Pro כולל צ׳אטבוט, אוטומציה, AI Brain ומשתמשים ללא הגבלה. WhachatCRM מוסיפה 0% לתעריפי Meta."],
  related: ["Comparaciones relacionadas", "השוואות נוספות"],
} satisfies Record<string, Pair>;

export function compareText<K extends keyof typeof comparisonCopy>(
  locale: MarketingLocale, key: K, english: string, name = "",
) {
  return locale === "en" ? english : translation(comparisonCopy[key], locale).replaceAll("{name}", name);
}

export function localizeComparisonLink(link: RelatedLink, locale: MarketingLocale): RelatedLink {
  if (locale === "en") return link;
  const meta = getRemainingMarketingCopy(link.href, locale);
  if (meta) return { ...link, label: meta.h1 };
  const labels: Record<string, Pair> = {
    "/whatsapp-crm": ["Guía de CRM para WhatsApp", "מדריך CRM ל-WhatsApp"],
    "/unified-inbox": ["Bandeja unificada", "תיבה מאוחדת"],
    "/pricing": comparisonCopy.pricing,
    "/auth": comparisonCopy.startFree,
    "/whatsapp-business-api": ["Guía de WhatsApp Business API", "מדריך WhatsApp Business API"],
    "/ai-lead-scoring": ["Calificación de leads con IA", "דירוג לידים באמצעות AI"],
    "/automation-templates": ["Plantillas de automatización", "תבניות אוטומציה"],
    "/shared-team-inbox": ["Bandeja compartida", "תיבת צוות משותפת"],
    "/shopify-crm": ["CRM para Shopify", "CRM ל-Shopify"],
    "/crm-with-mls-integration": ["Integración MLS", "חיבור ל-MLS"],
    "/realtor-growth-engine": ["Realtor Growth Engine", "Realtor Growth Engine"],
    "/real-estate-crm": ["CRM inmobiliario", "CRM לנדל״ן"],
  };
  return { ...link, label: labels[link.href] ? translation(labels[link.href], locale) : link.label };
}

const featureLabels: Pair[] = [
  ["WhatsApp incluido", "WhatsApp כלול"],
  ["Facebook Messenger incluido", "Facebook Messenger כלול"],
  ["Mensajes de Instagram incluidos", "הודעות Instagram כלולות"],
  ["Correo mediante OAuth de Gmail", "דוא״ל באמצעות OAuth של Gmail"],
  ["Chat web", "צ׳אט באתר"],
  ["Canales sin recargo por canal", "ערוצים ללא תוספת תשלום לערוץ"],
  ["Registro integrado de Meta / Cloud API", "הרשמה מוטמעת של Meta וחיבור ל-Cloud API"],
  ["Requiere Twilio para WhatsApp", "דורש Twilio ל-WhatsApp"],
  ["Bandeja unificada multicanal", "תיבה רב-ערוצית מאוחדת"],
  ["CRM y gestión de contactos", "CRM וניהול אנשי קשר"],
  ["Colaboración y bandeja compartida", "שיתוף פעולה ותיבה משותפת"],
  ["Chatbot y editor de flujos", "צ׳אטבוט ועורך תהליכים"],
  ["Plantillas de automatización", "תבניות אוטומציה מוכנות"],
  ["Editor de flujos de trabajo", "עורך תהליכי עבודה"],
  ["Asistencia con IA / Copilot", "סיוע AI ו-Copilot"],
  ["AI Brain", "AI Brain"],
  ["Integración de pedidos y clientes de Shopify", "הזמנות ולקוחות מ-Shopify בתיבה"],
  ["Integración con CRM", "חיבור ל-CRM"],
  ["Reservas con Calendly", "תיאום פגישות עם Calendly"],
  ["Mensajes con plantillas básicas de WhatsApp", "הודעות מתבניות בסיסיות של WhatsApp"],
  ["Realtor Growth Engine", "Realtor Growth Engine"],
  ["Análisis de conversaciones y plantillas", "ניתוח שיחות ותבניות"],
  ["Usuarios incluidos", "משתמשים כלולים"],
  ["Usuarios ilimitados en Pro", "משתמשים ללא הגבלה ב-Pro"],
  ["Cargos por usuarios adicionales en Pro", "תשלום למשתמש נוסף ב-Pro"],
  ["Plan gratuito disponible", "מסלול חינמי זמין"],
  ["Precio inicial", "מחיר התחלתי בתשלום"],
  ["Suscripción Pro", "מינוי Pro"],
  ["Previsibilidad de costes al crecer", "יכולת לחזות עלויות כשהצוות גדל"],
  ["Recargo sobre cada mensaje de Meta", "תוספת תשלום להודעה של Meta"],
  ["Tarifas de Meta sin recargo de WhachatCRM", "תעריפי Meta ללא תוספת של WhachatCRM"],
  ["Conocimientos técnicos necesarios", "ידע טכני נדרש"],
  ["Perfil recomendado", "מתאים במיוחד ל"],
  ["Asistencia para migrar", "סיוע במעבר"],
];

const categories: Record<string, Pair> = {
  Channels: ["Canales", "ערוצים"],
  "WhatsApp onboarding": ["Configuración de WhatsApp", "חיבור WhatsApp"],
  "Inbox & CRM": ["Bandeja y CRM", "תיבה ו-CRM"],
  Automation: ["Automatización", "אוטומציה"],
  AI: ["IA", "AI"],
  Integrations: ["Integraciones", "אינטגרציות"],
  Messaging: ["Mensajería", "הודעות"],
  "Growth products": ["Herramientas de crecimiento", "כלי צמיחה"],
  "Team & pricing": ["Equipo y precios", "צוות ומחירים"],
  "Buying fit": ["Adecuación", "התאמה"],
};

const cells: Record<string, Pair> = {
  "Check current packaging": ["Consulta los planes vigentes", "בדקו את המסלולים העדכניים"],
  "Varies by plan": ["Según el plan", "תלוי במסלול"],
  "Not clearly disclosed": ["Sin información clara", "אין מידע ברור"],
  "Included with Pro": ["Incluido en Pro", "כלול ב-Pro"],
  "Requires Pro": ["Requiere Pro", "דורש Pro"],
  "Free 1 · Pro unlimited": ["Gratis: 1 · Pro: ilimitados", "חינם: 1 · Pro ללא הגבלה"],
  "Pro $49/mo": ["Pro: 49 USD/mes", "Pro: ‏49 דולר לחודש"],
  "$49/mo": ["49 USD/mes", "49 דולר לחודש"],
  "High (unlimited Pro seats)": ["Alta (usuarios Pro ilimitados)", "גבוהה (ללא הגבלת משתמשים ב-Pro)"],
  "Low–medium (self-serve)": ["Bajos a medios (autoservicio)", "נמוך עד בינוני (שירות עצמי)"],
  "SMBs & agencies needing inbox + CRM": ["Pymes y agencias que necesitan bandeja y CRM", "עסקים קטנים ובינוניים וסוכנויות שצריכים תיבה ו-CRM"],
  "Self-serve + docs; parallel-run recommended": ["Autoservicio y documentación. Se recomienda operar en paralelo.", "שירות עצמי ותיעוד. מומלץ להפעיל במקביל."],
  "N/A": ["No aplica", "לא רלוונטי"],
  "N/A (API product)": ["No aplica (producto API)", "לא רלוונטי (מוצר API)"],
  "API docs & partner support": ["Documentación de API y soporte de partners", "תיעוד API ותמיכת שותפים"],
  "High (developers)": ["Altos (desarrollo)", "גבוה (מפתחים)"],
  "Low": ["Bajos", "נמוך"],
  "Low–medium": ["Bajos a medios", "נמוך עד בינוני"],
  "WhatsApp-heavy support & broadcast teams": ["Equipos de soporte y difusión por WhatsApp", "צוותי שירות והפצה ב-WhatsApp"],
  "Shopify-first WhatsApp commerce": ["Comercios de Shopify que venden por WhatsApp", "חנויות Shopify שמוכרות דרך WhatsApp"],
  "IG/FB automation & creator funnels": ["Automatización de Instagram y Facebook para creadores", "אוטומציה ליוצרים ב-Instagram וב-Facebook"],
  "Upfront credit / deal-style buyers": ["Compradores que prefieren créditos prepagados", "עסקים שמעדיפים קרדיטים מראש"],
  "India WhatsApp commerce & campaigns": ["Comercio y campañas de WhatsApp en India", "מסחר וקמפיינים ב-WhatsApp בהודו"],
  "Larger omnichannel support teams": ["Equipos grandes de soporte multicanal", "צוותי שירות רב-ערוציים גדולים"],
  "Engineering teams needing WhatsApp API only": ["Equipos técnicos que solo necesitan la API", "צוותי פיתוח שצריכים רק את ה-API"],
};

const screenshots: Pair[] = [
  ["Bandeja unificada de WhatsApp, Messenger, Instagram, correo y chat web", "תיבה מאוחדת ל-WhatsApp, Messenger, Instagram, דוא״ל וצ׳אט באתר"],
  ["Registro integrado de Meta para WhatsApp Cloud API sin Twilio", "הרשמה מוטמעת של Meta עבור WhatsApp Cloud API ללא Twilio"],
  ["Configuración de canales sin subir de plan solo para conectar otro canal", "הגדרת ערוצים ללא שדרוג רק לצורך חיבור ערוץ נוסף"],
  ["AI Assist y AI Brain incluidos en Pro", "AI Assist ו-AI Brain כלולים ב-Pro"],
  ["Chatbot y plantillas de automatización en Pro", "צ׳אטבוט ותבניות אוטומציה ב-Pro"],
  ["Espacio CRM con conversaciones, embudo y colaboración en equipo", "סביבת CRM עם שיחות, משפך מכירות ושיתוף פעולה"],
];

export function getComparisonScreenshots(locale: MarketingLocale) {
  if (locale === "en") return DEFAULT_COMPARISON_SCREENSHOTS;
  return DEFAULT_COMPARISON_SCREENSHOTS.map((shot, i) => {
    const caption = translation(screenshots[i], locale);
    return { ...shot, caption, alt: caption };
  });
}

const migration: Pair[] = [
  ["Exporta contactos, etiquetas y plantillas cuando sea posible.", "ייצאו אנשי קשר, תגיות ותבניות כשאפשר."],
  ["Crea una cuenta gratuita y elige un plan antes de invitar al equipo. El plan gratuito admite un usuario.", "פתחו חשבון חינמי ובחרו מסלול לפני הזמנת הצוות. המסלול החינמי כולל משתמש אחד."],
  ["Conecta WhatsApp Cloud API con el registro de Meta. Las conexiones nuevas no requieren Twilio.", "חברו את WhatsApp Cloud API דרך ההרשמה של Meta. חיבור חדש אינו דורש Twilio."],
  ["Conecta Messenger, Instagram, Gmail y chat web según tus necesidades.", "חברו את Messenger, Instagram, Gmail וצ׳אט באתר לפי הצורך."],
  ["En Pro, reconstruye los chatbots esenciales e instala plantillas.", "ב-Pro, הקימו מחדש את הצ׳אטבוטים החיוניים והתקינו תבניות."],
  ["Conecta Shopify, CRM o Calendly desde Integraciones. Está disponible en el plan gratuito.", "חברו את Shopify, ‏CRM או Calendly דרך האינטגרציות. האפשרות זמינה גם בחינם."],
  ["Opera en paralelo unos días y compara tiempos de respuesta y contexto.", "הפעילו במקביל לכמה ימים והשוו זמני תגובה וזמינות מידע."],
  ["Traslada las plantillas y al equipo cuando la bandeja cubra tus flujos diarios.", "העבירו את התבניות ואת הצוות כשהתיבה תומכת בתהליכים היומיומיים."],
];

const free: Pair[] = [
  ["Bandeja unificada, CRM básico, embudo, tareas, integraciones y plantillas básicas de WhatsApp.", "תיבה מאוחדת, CRM בסיסי, משפך, משימות, אינטגרציות ותבניות בסיסיות של WhatsApp."],
  ["50 conversaciones activas, 1 usuario y 1 número de WhatsApp.", "50 שיחות פעילות, משתמש אחד ומספר WhatsApp אחד."],
  ["Prueba el flujo completo sin tarjeta.", "בדקו את כל תהליך העבודה ללא כרטיס אשראי."],
  ["El chatbot, las campañas preconfiguradas y AI Brain requieren un plan de pago.", "צ׳אטבוט, קמפיינים מוכנים ו-AI Brain דורשים מסלול בתשלום."],
];

const paid: Pair[] = [
  ["Pro (49 USD al mes): usuarios ilimitados, mayor capacidad, chatbot con IA, automatización y AI Brain.", "Pro (49 דולר לחודש): משתמשים ללא הגבלה, יותר שיחות, צ׳אטבוט AI, אוטומציה ו-AI Brain."],
  ["Realtor Growth Engine requiere una suscripción Pro activa.", "Realtor Growth Engine דורש מינוי Pro פעיל."],
  ["0% de recargo de WhachatCRM sobre las tarifas de WhatsApp que establece Meta.", "0% תוספת מצד WhachatCRM לתעריפי WhatsApp שקובעת Meta."],
];

const advantages: Pair[][] = [
  [["Conecta canales sin pagar por cada uno", "חברו ערוצים בלי לשלם על כל ערוץ"], ["La disponibilidad depende de la cuenta, la configuración y la aprobación del proveedor. Pueden aplicarse costes. Prueba el chat en tu dominio.", "הזמינות תלויה בזכאות החשבון, בהגדרות ובאישור הספק. ייתכנו עלויות. יש לבדוק את הצ׳אט בדומיין שלכם."]],
  [["Registro integrado de Meta", "הרשמה מוטמעת של Meta"], ["Conecta WhatsApp Cloud API con el registro guiado, sin Twilio en conexiones nuevas.", "חברו את WhatsApp Cloud API בהרשמה מודרכת ללא Twilio בחיבורים חדשים."]],
  [["Tarifas de Meta sin recargo", "תעריפי Meta ללא תוספת"], [paid[2][0], paid[2][1]]],
  [["Usuarios ilimitados en Pro", "משתמשים ללא הגבלה ב-Pro"], ["Los equipos de ventas, soporte y marketing colaboran por 49 USD al mes. Gratis incluye un usuario.", "צוותי מכירות, שירות ושיווק עובדים יחד ב-49 דולר לחודש. המסלול החינמי כולל משתמש אחד."]],
  [["Chatbot y plantillas visuales", "צ׳אטבוט ותבניות חזותיות"], ["Crea flujos de preguntas frecuentes, asignación y seguimiento con las herramientas de Pro.", "בנו תהליכי שאלות נפוצות, ניתוב ומעקב עם הכלים של Pro."]],
  [["Correo y WhatsApp en la misma bandeja", "דוא״ל ו-WhatsApp בתיבה אחת"], ["Consulta mensajes, notas, etiquetas y el embudo en una cronología por contacto.", "צפו בהודעות, הערות, תגיות ושלבי מכירה בציר זמן לכל איש קשר."]],
  [["Shopify, CRM y Calendly en el plan gratuito", "Shopify, ‏CRM ו-Calendly במסלול החינמי"], ["Conecta pedidos, contactos y reservas. Se aplican los límites del plan.", "חברו הזמנות, אנשי קשר ופגישות בהתאם למגבלות המסלול."]],
  [["AI Assist y AI Brain en Pro", "AI Assist ו-AI Brain ב-Pro"], ["Usa asistencia mejorada, memoria y calificación. Realtor Growth Engine requiere Pro.", "השתמשו בסיוע משופר, זיכרון ודירוג. Realtor Growth Engine דורש Pro."]],
];

const commonFaqs: Pair[][] = [
  [["¿Se necesita Twilio?", "האם צריך Twilio?"], migration[2]],
  [["¿Hay recargo sobre las tarifas de Meta?", "האם יש תוספת לתעריפי Meta?"], paid[2]],
  [["¿Qué canales puedo conectar?", "אילו ערוצים אפשר לחבר?"], advantages[0][1]],
  [["¿El chatbot está incluido en el plan gratuito?", "האם הצ׳אטבוט כלול במסלול החינמי?"], free[3]],
  [["¿Cuántos usuarios están incluidos?", "כמה משתמשים כלולים?"], advantages[3][1]],
  [["¿Puedo integrar Shopify?", "האם אפשר לחבר Shopify?"], ["Sí. Puedes conectar Shopify y consultar pedidos y clientes en la bandeja. Las plantillas de campañas de comercio electrónico están en Pro.", "כן. אפשר לחבר את Shopify ולראות הזמנות ולקוחות בתיבה. תבניות קמפיינים למסחר מקוון זמינות ב-Pro."]],
  [["¿Se sincronizan los datos con otros CRM?", "האם אפשר לסנכרן נתונים עם מערכות CRM אחרות?"], ["Sí. Conecta tu CRM desde Integraciones y comprueba qué contactos, mensajes y etapas admite la sincronización.", "כן. חברו CRM דרך האינטגרציות ובדקו אילו אנשי קשר, הודעות ושלבים נתמכים בסנכרון."]],
  [["¿Qué planes incluyen AI Brain y Realtor Growth Engine?", "אילו מסלולים כוללים AI Brain ו-Realtor Growth Engine?"], ["AI Brain está incluido en Pro. Realtor Growth Engine requiere que el plan Pro siga activo.", "AI Brain כלול ב-Pro. ‏Realtor Growth Engine דורש מסלול Pro פעיל."]],
  [["¿Cómo se realiza una migración?", "איך עוברים מערכת?"], migration[6]],
];

type CompetitorCopy = {
  focus: Pair;
  strengths: Pair;
  limitations: Pair;
  pricing: Pair;
  faq: Pair;
  answer: Pair;
};

const competitors: Record<string, CompetitorCopy> = {
  "/wati-alternative": {
    focus: ["WATI encaja con equipos que ya gestionan campañas, plantillas aprobadas y agentes de WhatsApp. WhachatCRM reúne correo, redes sociales y CRM en un mismo espacio.", "WATI מתאימה לצוותים שכבר מנהלים קמפיינים, תבניות מאושרות ונציגי WhatsApp. ‏WhachatCRM מרכזת דוא״ל, רשתות חברתיות ו-CRM בסביבה אחת."],
    strengths: ["Bandeja compartida, asignación de agentes, difusiones y un ecosistema consolidado de especialistas en WhatsApp.", "תיבה משותפת, שיוך לנציגים, הפצות וקהילה מבוססת של מומחי WhatsApp."],
    limitations: ["Los costes pueden subir con agentes, complementos y volumen. Confirma si el plan cubre Gmail, Instagram y tu flujo de Shopify.", "העלות יכולה לעלות עם מספר הנציגים, ההרחבות ונפח ההודעות. בדקו אם המסלול מכסה את Gmail, ‏Instagram ותהליכי Shopify שלכם."],
    pricing: ["WATI suele ofrecer planes de pago escalonados por agentes, funciones y volumen. Valida también el tratamiento de los cargos de Meta.", "WATI בדרך כלל מציעה מסלולים מדורגים לפי נציגים, יכולות ונפח. ודאו גם כיצד מחושבים תשלומי Meta."],
    faq: ["¿Puedo conservar mi número al salir de WATI?", "אפשר לשמור על המספר במעבר מ-WATI?"],
    answer: ["Normalmente sí. Planifica el cambio mediante el registro de Meta, revisa las plantillas aprobadas y evita dos proveedores simultáneos para el mismo número.", "בדרך כלל כן. תכננו את המעבר דרך ההרשמה של Meta, בדקו את התבניות המאושרות והימנעו משני ספקים במקביל על אותו מספר."],
  },
  "/zoko-alternative": {
    focus: ["Zoko se centra en ventas y seguimiento por WhatsApp para tiendas Shopify. WhachatCRM añade una bandeja para varios canales y contexto de CRM.", "Zoko מתמקדת במכירות ובמעקב דרך WhatsApp לחנויות Shopify. ‏WhachatCRM מוסיפה תיבה לריבוי ערוצים עם מידע מה-CRM."],
    strengths: ["Flujos de pedidos, recuperación de carritos y atención con contexto de Shopify.", "תהליכי הזמנות, שחזור עגלות ושירות עם מידע מ-Shopify."],
    limitations: ["Si el equipo también atiende por correo, Messenger o Instagram, comprueba qué canales puede reunir y qué integraciones necesita.", "אם הצוות נותן שירות גם בדוא״ל, Messenger או Instagram, בדקו אילו ערוצים ואינטגרציות אפשר לרכז."],
    pricing: ["Comprueba el coste de Zoko según la tienda, el volumen de mensajes y las funciones de comercio que necesitas.", "בדקו את עלות Zoko לפי החנות, נפח ההודעות ויכולות המסחר הדרושות."],
    faq: ["¿Puedo consultar pedidos de Shopify en la bandeja?", "אפשר לראות הזמנות Shopify בתיבה?"],
    answer: ["Sí. Conecta Shopify desde Integraciones para consultar el contexto de pedidos y clientes. Prueba los flujos de recuperación y seguimiento antes de cambiar.", "כן. חברו Shopify דרך האינטגרציות כדי לראות הזמנות ולקוחות. בדקו את תהליכי השחזור והמעקב לפני המעבר."],
  },
  "/manychat-alternative": {
    focus: ["ManyChat destaca para automatizar comentarios y mensajes de redes sociales. WhachatCRM se centra en la colaboración y el seguimiento de clientes desde WhatsApp y otros canales.", "ManyChat מתאימה לאוטומציה של תגובות והודעות ברשתות חברתיות. ‏WhachatCRM מתמקדת בעבודת צוות ובמעקב אחר לקוחות ב-WhatsApp ובערוצים נוספים."],
    strengths: ["Flujos visuales, captación de audiencia y disparadores para Instagram y Facebook.", "תהליכים חזותיים, גיוס קהל וטריגרים ל-Instagram ול-Facebook."],
    limitations: ["Comprueba si puedes compartir la atención con varios agentes y mantener el historial de correo, notas y etapas comerciales junto a los mensajes.", "בדקו אם אפשר לחלק את השירות בין נציגים ולשמור היסטוריית דוא״ל, הערות ושלבי מכירה ליד ההודעות."],
    pricing: ["Confirma cómo afectan los contactos, canales y funciones contratadas al precio de ManyChat.", "בדקו כיצד מספר אנשי הקשר, הערוצים והיכולות משפיעים על מחיר ManyChat."],
    faq: ["¿Puedo trasladar flujos de comentarios de Instagram?", "אפשר להעביר תהליכים שמופעלים מתגובות ב-Instagram?"],
    answer: ["Revisa los disparadores de cada flujo y prueba sus equivalentes. Los embudos sociales avanzados pueden seguir funcionando en ManyChat durante la transición.", "בדקו את הטריגרים בכל תהליך ואת החלופות שלהם. אפשר להשאיר משפכים חברתיים מתקדמים ב-ManyChat בתקופת המעבר."],
  },
  "/pabbly-alternative": {
    focus: ["Pabbly puede encajar cuando prefieres comprar créditos y conectar herramientas. WhachatCRM ofrece un CRM con bandeja de equipo y suscripción mensual.", "Pabbly יכולה להתאים כשמעדיפים לקנות קרדיטים ולחבר כלים נפרדים. ‏WhachatCRM מציעה CRM עם תיבת צוות ומינוי חודשי."],
    strengths: ["Automatización entre aplicaciones y opciones de compra inicial atractivas para flujos con consumo conocido.", "אוטומציה בין יישומים ואפשרויות רכישה מראש לתהליכים עם צריכה צפויה."],
    limitations: ["Calcula cuántos créditos consume cada flujo y qué herramientas adicionales necesita el equipo para atender y seguir ventas.", "חשבו כמה קרדיטים צורך כל תהליך ואילו כלים נוספים נדרשים לשירות ולמעקב מכירות."],
    pricing: ["Confirma qué acciones descuentan créditos, cuándo se agotan y cuánto cuestan las reposiciones.", "בדקו אילו פעולות מחויבות בקרדיטים, מתי הם נגמרים ומה עולה חבילה נוספת."],
    faq: ["¿Qué modelo es más previsible al crecer?", "באיזה מודל קל יותר לחזות את העלות כשהצוות גדל?"],
    answer: ["Calcula el volumen de ejecución y las herramientas adicionales en Pabbly. En WhachatCRM Pro, el número de usuarios no cambia la cuota mensual y los cargos de Meta se calculan aparte.", "חשבו את נפח ההפעלות ואת עלות הכלים הנוספים ב-Pabbly. ב-WhachatCRM Pro מספר המשתמשים אינו משנה את דמי המינוי, ותעריפי Meta מחושבים בנפרד."],
  },
  "/interakt-alternative": {
    focus: ["Interakt se orienta al comercio y las campañas por WhatsApp, especialmente en India. WhachatCRM amplía la atención y el seguimiento a varios canales desde el CRM.", "Interakt מתמקדת במסחר ובקמפיינים ב-WhatsApp, במיוחד בהודו. ‏WhachatCRM מרחיבה את השירות והמעקב לערוצים נוספים מתוך ה-CRM."],
    strengths: ["Catálogos, campañas de WhatsApp y herramientas de venta y atención para comercios.", "קטלוגים, קמפיינים ב-WhatsApp וכלי מכירה ושירות לחנויות."],
    limitations: ["Confirma la cobertura de correo, redes sociales e integraciones de CRM si tu atención se reparte entre varios canales.", "בדקו את התמיכה בדוא״ל, רשתות חברתיות ואינטגרציות CRM אם השירות מפוצל בין ערוצים."],
    pricing: ["Consulta los planes regionales, sus límites de campañas y usuarios y cómo se facturan los mensajes de Meta.", "בדקו את המסלולים האזוריים, מגבלות הקמפיינים והמשתמשים ואופן החיוב על הודעות Meta."],
    faq: ["¿Puedo mantener mis flujos de comercio?", "אפשר לשמור על תהליכי המסחר שלי?"],
    answer: ["Revisa catálogos, plantillas y eventos de Shopify. Prueba cada paso crítico y reconstruye los flujos que necesites antes de trasladar las conversaciones.", "בדקו קטלוגים, תבניות ואירועי Shopify. נסו כל שלב חיוני ובנו מחדש תהליכים לפי הצורך לפני העברת השיחות."],
  },
  "/respond-io-alternative": {
    focus: ["Respond.io encaja en operaciones multicanal con routing avanzado. WhachatCRM reúne mensajería y CRM con planes de autoservicio para pymes.", "Respond.io מתאימה למערכי שירות רב-ערוציים עם ניתוב מתקדם. ‏WhachatCRM מרכזת הודעות ו-CRM במסלולי שירות עצמי לעסקים קטנים ובינוניים."],
    strengths: ["Asignación de conversaciones, automatización y gestión multicanal para equipos grandes.", "שיוך שיחות, אוטומציה וניהול ערוצים לצוותים גדולים."],
    limitations: ["Compara el coste por contactos y usuarios, el esfuerzo de configuración y las integraciones que tu equipo usa cada día.", "השוו עלות לפי אנשי קשר ומשתמשים, את השקעת ההגדרה ואת האינטגרציות שהצוות משתמש בהן מדי יום."],
    pricing: ["Confirma cómo se cobran los contactos activos, los usuarios y la automatización en el plan de Respond.io que estás evaluando.", "בדקו איך מחויבים אנשי קשר פעילים, משתמשים ואוטומציה במסלול Respond.io שאתם שוקלים."],
    faq: ["¿Puedo reproducir reglas avanzadas de asignación?", "אפשר לשחזר כללי שיוך מתקדמים?"],
    answer: ["Prueba los flujos de asignación, escalado y traspaso con conversaciones reales antes de cambiar. Mantén en paralelo los flujos complejos hasta validarlos.", "בדקו שיוך, הסלמה והעברה באמצעות שיחות אמיתיות לפני המעבר. הפעילו תהליכים מורכבים במקביל עד לאימות."],
  },
  "/waba360-alternative": {
    focus: ["360dialog ofrece acceso a la API para equipos con su propia infraestructura. WhachatCRM combina la conexión a WhatsApp con una bandeja, un CRM y automatización.", "360dialog מספקת גישה ל-API לצוותים עם תשתית משלהם. ‏WhachatCRM משלבת חיבור ל-WhatsApp עם תיבה, CRM ואוטומציה."],
    strengths: ["Acceso a WhatsApp API y flexibilidad para conectar una aplicación propia o la de un partner.", "גישה ל-WhatsApp API וגמישות לחבר יישום עצמאי או יישום של שותף."],
    limitations: ["Una implementación basada en API puede requerir desarrollo o software adicional para la bandeja, los contactos y los flujos.", "הטמעה מבוססת API יכולה לדרוש פיתוח או תוכנה נוספת לתיבה, לניהול אנשי קשר ולתהליכים."],
    pricing: ["Suma a la tarifa de acceso los servicios del partner, el software, el mantenimiento y los cargos de Meta.", "הוסיפו לעלות הגישה את שירותי השותף, התוכנה, התחזוקה ותשלומי Meta."],
    faq: ["¿Necesito un equipo técnico para conectar WhatsApp?", "צריך צוות פיתוח כדי לחבר את WhatsApp?"],
    answer: ["El registro integrado de Meta permite conectar WhatsApp Cloud API en WhachatCRM. Evalúa los requisitos técnicos por separado si vas a mantener una aplicación propia.", "ההרשמה המוטמעת של Meta מאפשרת לחבר את WhatsApp Cloud API ל-WhachatCRM. בדקו את דרישות הפיתוח בנפרד אם אתם מתכננים לתחזק יישום משלכם."],
  },
};

const extraFaqs: Record<string, ReadonlyArray<readonly [Pair, Pair]>> = {
  "/wati-alternative": [
    [["¿Cuánto cuesta añadir agentes?", "כמה עולה להוסיף נציגים?"], ["Depende del plan de WATI y del volumen. Compara su coste por agentes con los usuarios ilimitados de Pro por 49 USD al mes.", "זה תלוי במסלול WATI ובנפח השיחות. השוו את העלות לפי נציגים למשתמשים ללא הגבלה ב-Pro ב-49 דולר לחודש."]],
    [["¿Puedo sustituir mis difusiones de WATI?", "אפשר להחליף את תהליכי ההפצה של WATI?"], ["Prueba las plantillas básicas en Gratis y la automatización en Pro. Si haces envíos masivos, valida el volumen y la aprobación de plantillas.", "בדקו תבניות בסיסיות בחינם ואוטומציה ב-Pro. אם אתם מפיצים הודעות בהיקף גדול, ודאו את הנפח ואישור התבניות."]],
    [["¿Qué conviene a un equipo de cinco personas?", "מה מתאים לצוות שירות של חמישה אנשים?"], ["Si el equipo ya domina WATI, programa el cambio en una ventana tranquila. Si necesita correo, redes sociales y más agentes, prueba esos flujos en WhachatCRM Pro.", "אם הצוות כבר מיומן ב-WATI, תכננו מעבר לתקופה שקטה. אם הוא צריך דוא״ל, רשתות חברתיות ונציגים נוספים, בדקו את התהליכים ב-WhachatCRM Pro."]],
  ],
  "/zoko-alternative": [
    [["¿Puedo recuperar carritos abandonados?", "אפשר לשחזר עגלות נטושות?"], ["Prueba las plantillas y los eventos de Shopify para verificar que reproducen tu seguimiento y respetan los consentimientos.", "בדקו את תבניות ואירועי Shopify כדי לוודא שתהליכי המעקב עובדים ומכבדים את הסכמת הלקוח."]],
    [["¿Qué pasa si también atiendo por correo?", "מה אם אני נותן שירות גם בדוא״ל?"], ["Puedes conectar Gmail y WhatsApp al mismo espacio de trabajo de WhachatCRM y ver el contexto de Shopify donde esté disponible.", "אפשר לחבר Gmail ו-WhatsApp לאותה סביבה ב-WhachatCRM ולראות את נתוני Shopify כשהם זמינים."]],
    [["¿Cuántos agentes puede tener mi tienda?", "כמה נציגים אפשר להוסיף לחנות?"], ["WhachatCRM admite un usuario en Gratis y usuarios ilimitados en Pro. Verifica el límite del plan de Zoko que estás evaluando.", "ב-WhachatCRM המסלול החינמי מאפשר משתמש אחד, ו-Pro ללא הגבלה. בדקו את המגבלה במסלול Zoko שאתם שוקלים."]],
  ],
  "/manychat-alternative": [
    [["¿Qué opción sirve mejor para vender por WhatsApp?", "איזו אפשרות מתאימה יותר למכירות ב-WhatsApp?"], ["ManyChat es útil si las ventas empiezan en embudos sociales. WhachatCRM permite asignar conversaciones y vincular notas y etapas del CRM.", "ManyChat שימושית כשהמכירה מתחילה במשפך ברשת החברתית. WhachatCRM מאפשרת לשייך שיחות ולקשר הערות ושלבי CRM."]],
    [["¿WhachatCRM tiene plan gratuito?", "האם ל-WhachatCRM יש מסלול חינמי?"], ["Sí. Incluye un usuario, bandeja, CRM básico y plantillas básicas de WhatsApp. La automatización avanzada requiere un plan de pago.", "כן. הוא כולל משתמש אחד, תיבה, CRM בסיסי ותבניות WhatsApp בסיסיות. אוטומציה מתקדמת דורשת מסלול בתשלום."]],
    [["¿Cómo migro mis flujos de ManyChat?", "איך מעבירים את התהליכים מ-ManyChat?"], ["Documenta disparadores, mensajes y condiciones, exporta los datos disponibles y vuelve a crear los pasos críticos antes de cambiar el tráfico.", "תעדו טריגרים, הודעות ותנאים, ייצאו את הנתונים הזמינים והקימו מחדש את השלבים החיוניים לפני העברת התעבורה."]],
  ],
  "/pabbly-alternative": [
    [["¿Puedo trasladar flujos de Pabbly Chatflow?", "אפשר להעביר תהליכים מ-Pabbly Chatflow?"], ["Exporta los contactos disponibles y vuelve a crear los flujos esenciales en el editor visual de WhachatCRM. Prueba las plantillas y los permisos.", "ייצאו את אנשי הקשר הזמינים והקימו מחדש תהליכים חיוניים בעורך החזותי של WhachatCRM. בדקו תבניות והרשאות."]],
    [["¿Hay un plan de pago de por vida?", "האם יש מסלול בתשלום לכל החיים?"], ["WhachatCRM ofrece un plan gratuito y una suscripción mensual Pro. Consulta las condiciones de las compras anticipadas en Pabbly.", "WhachatCRM מציעה מסלול חינמי ומינוי Pro חודשי. בדקו את תנאי הרכישה מראש ב-Pabbly."]],
    [["¿Qué canales estarán en mi bandeja?", "אילו ערוצים יהיו בתיבה שלי?"], ["WhachatCRM permite conectar WhatsApp, Instagram, Messenger, Gmail y otros canales. Verifica cuáles admite tu plan de Pabbly.", "WhachatCRM מאפשרת לחבר WhatsApp, ‏Instagram, ‏Messenger, ‏Gmail וערוצים נוספים. בדקו אילו ערוצים כלולים במסלול Pabbly."]],
  ],
  "/interakt-alternative": [
    [["¿Qué opción encaja con una tienda en India?", "איזו אפשרות מתאימה לחנות בהודו?"], ["Interakt puede encajar si ya usas sus catálogos y campañas locales. Compara el registro de Meta, el correo y las integraciones si necesitas más canales.", "Interakt יכולה להתאים אם אתם כבר עובדים עם הקטלוגים והקמפיינים המקומיים שלה. השוו הרשמת Meta, דוא״ל ואינטגרציות אם צריך עוד ערוצים."]],
    [["¿Puedo trasladar mis chatbots de Interakt?", "אפשר להעביר את הצ׳אטבוטים של Interakt?"], ["Documenta los disparadores, respuestas y traspasos, y vuelve a construirlos en el editor visual. Prueba cada flujo antes de mover el número.", "תעדו טריגרים, תשובות והעברות ובנו אותם מחדש בעורך החזותי. בדקו כל תהליך לפני העברת המספר."]],
    [["¿Cómo cambia el coste al ampliar el equipo?", "איך משתנה העלות כשהצוות גדל?"], ["Compara los usuarios incluidos y las ampliaciones de Interakt con los usuarios ilimitados de WhachatCRM Pro. Separa las tarifas de Meta.", "השוו משתמשים כלולים ותוספות של Interakt למשתמשים ללא הגבלה ב-WhachatCRM Pro. חשבו את תעריפי Meta בנפרד."]],
  ],
  "/respond-io-alternative": [
    [["¿Será más barato para diez agentes?", "האם העלות תהיה נמוכה יותר לעשרה נציגים?"], ["Compara tus contactos activos, usuarios y automatizaciones en Respond.io con Pro de WhachatCRM, que admite usuarios ilimitados por 49 USD al mes.", "השוו אנשי קשר פעילים, משתמשים ואוטומציות ב-Respond.io ל-WhachatCRM Pro, שמאפשר משתמשים ללא הגבלה ב-49 דולר לחודש."]],
    [["¿Los dos productos cubren los mismos canales?", "האם שני המוצרים תומכים באותם ערוצים?"], ["Verifica cada canal necesario. WhachatCRM reúne WhatsApp, Messenger, Instagram, Gmail, SMS mediante proveedores conectados, Telegram y chat web.", "בדקו כל ערוץ דרוש. WhachatCRM מרכזת WhatsApp, ‏Messenger, ‏Instagram, ‏Gmail, ‏SMS דרך ספקים מחוברים, Telegram וצ׳אט באתר."]],
    [["¿Qué funciones de IA debo comparar?", "אילו יכולות AI כדאי להשוות?"], ["Prueba sugerencias de respuesta, resúmenes y calificación en tus conversaciones. WhachatCRM incluye AI Assist mejorado y AI Brain en Pro.", "בדקו הצעות לתשובות, סיכומים ודירוג בשיחות שלכם. WhachatCRM כוללת AI Assist משופר ו-AI Brain ב-Pro."]],
  ],
  "/waba360-alternative": [
    [["¿Puedo usar ambos proveedores para el mismo número?", "אפשר להשתמש בשני הספקים עם אותו מספר?"], ["Planifica un cambio de proveedor con Meta para el número de producción. Valida primero en un número de prueba separado.", "תכננו מעבר ספק מול Meta עבור המספר הפעיל. בצעו אימות תחילה במספר ניסוי נפרד."]],
    [["¿Qué opción cuesta menos?", "איזו אפשרות עולה פחות?"], ["Compara el coste de acceso a la API, la bandeja, las integraciones y el mantenimiento con el precio del plan de WhachatCRM. Separa los cargos de Meta.", "השוו גישה ל-API, תיבה, אינטגרציות ותחזוקה למחיר מסלול WhachatCRM. חשבו את תשלומי Meta בנפרד."]],
    [["¿Qué pasa si desarrollo y soporte comparten el número?", "מה אם הפיתוח והשירות חולקים את אותו מספר?"], ["Prueba una cuenta de desarrollo separada y valida los flujos de soporte en la bandeja antes de decidir dónde conectar tu número de producción.", "נסו חשבון פיתוח נפרד ובדקו את תהליכי השירות בתיבה לפני בחירת החיבור למספר הפעיל."]],
  ],
};

export function getAlternativeContent(content: CompetitorAlternativeContent, locale: MarketingLocale): CompetitorAlternativeContent {
  if (locale === "en") return content;
  const meta = getRemainingMarketingCopy(content.slug, locale)!;
  const detail = competitors[content.slug];
  const tr = (pair: Pair) => translation(pair, locale);
  const localizedFeatures = new Map(WHACHAT_MATRIX_BASE.map(({ feature }, i) => [feature, tr(featureLabels[i])]));
  const cell = (value: string) => cells[value] ? tr(cells[value]) : value;
  const { competitorName: name } = content;
  return {
    ...content,
    meta: { ...meta, keywords: `${meta.h1}, WhatsApp CRM, WhachatCRM` },
    heroEyebrow: tr(["Comparación actualizada para 2026", "השוואה מעודכנת ל-2026"]),
    heroLead: tr(detail.focus),
    quickSummary: `${tr(detail.strengths)} ${tr(detail.limitations)}`,
    whoFor: [
      tr([`Equipos que evalúan ${name} para sus flujos principales.`, `צוותים שבודקים את ${name} לתהליכי העבודה המרכזיים שלהם.`]),
      tr(["Responsables de ventas y soporte que necesitan compartir conversaciones.", "מנהלי מכירות ושירות שצריכים לנהל שיחות יחד."]),
      tr(["Pymes que comparan integraciones y coste al sumar personal.", "עסקים קטנים ובינוניים שמשווים אינטגרציות ועלות בעת הרחבת הצוות."]),
    ],
    competitorGoodWhen: [tr(detail.focus)],
    competitorStrengths: [{ title: tr(["Flujos especializados", "תהליכים ייעודיים"]), description: tr(detail.strengths) }],
    competitorLimitations: [{ title: tr(["Qué comprobar antes de contratar", "מה לבדוק לפני הרכישה"]), description: tr(detail.limitations) }],
    whachatBetterWhen: [advantages[5][1], advantages[3][1], advantages[6][1]].map(tr),
    advantages: [],
    matrix: content.matrix.map((row) => ({
      category: tr(categories[row.category]),
      feature: localizedFeatures.get(row.feature)!,
      whachat: cell(row.whachat),
      competitor: cell(row.competitor),
    })),
    migrationSteps: migration.map(tr),
    pricingNotes: {
      competitorSummary: tr(detail.pricing),
      whachatSummary: `${tr(free[0])} ${tr(paid[0])} ${tr(paid[2])}`,
    },
    freeVsPaid: { freeHighlights: free.map(tr), paidHighlights: paid.map(tr) },
    faqs: [
      [[`¿Es WhachatCRM una alternativa a ${name}?`, `האם WhachatCRM היא חלופה ל-${name}?`] as Pair, detail.focus] as const,
      ...commonFaqs,
      [detail.faq, detail.answer] as const,
      ...extraFaqs[content.slug],
    ].map(([question, answer]) => ({
      question: tr(question), answer: tr(answer),
    })),
    recommendation: tr([
      `Elige ${name} si sus flujos especializados son esenciales para tu equipo. Prueba WhachatCRM si necesitas una bandeja multicanal, CRM, integraciones y usuarios ilimitados en Pro. Valida los flujos críticos antes de migrar.`,
      `בחרו ב-${name} אם התהליכים הייעודיים שלה חיוניים לצוות. נסו את WhachatCRM אם אתם צריכים תיבה רב-ערוצית, CRM, אינטגרציות ומשתמשים ללא הגבלה ב-Pro. בדקו את התהליכים החיוניים לפני המעבר.`,
    ]),
    relatedLinks: content.relatedLinks.map((link) => localizeComparisonLink(link, locale)),
    screenshots: getComparisonScreenshots(locale),
  };
}

export function getPlatformAdvantages(locale: MarketingLocale) {
  if (locale === "en") return WHACHAT_PLATFORM_ADVANTAGES;
  return advantages.map(([title, description]) => ({
    title: translation(title, locale), description: translation(description, locale),
  }));
}
