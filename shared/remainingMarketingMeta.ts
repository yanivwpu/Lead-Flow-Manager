import type { MarketingLocale } from "./marketingLocale";

const pages = {
  "/best-whatsapp-crm-2026": ["Mejores CRM para WhatsApp en 2026", "מערכות ה-CRM המובילות ל-WhatsApp ב-2026", "Compara bandejas compartidas, automatizaciones, integraciones y precios de siete alternativas para tu equipo.", "השוו תיבות משותפות, אוטומציות, אינטגרציות ועלויות בשבע חלופות לצוות שלכם."],
  "/partner-program": ["Programa de partners de WhachatCRM", "תוכנית השותפים של WhachatCRM", "Gana comisiones recurrentes ayudando a tus clientes a usar WhatsApp, IA y automatizaciones con WhachatCRM.", "קבלו עמלות חוזרות על חיבור לקוחות ל-WhatsApp, לכלי AI ולאוטומציות של WhachatCRM."],
  "/wati-alternative": ["Alternativa a WATI para equipos en crecimiento", "חלופה ל-WATI לצוותים בצמיחה", "Compara la gestión de WhatsApp de WATI con la bandeja multicanal y el CRM de WhachatCRM.", "השוו בין ניהול WhatsApp ב-WATI לבין תיבת ההודעות הרב-ערוצית וה-CRM של WhachatCRM."],
  "/zoko-alternative": ["Alternativa a Zoko para equipos de Shopify", "חלופה ל-Zoko לצוותי Shopify", "Compara los flujos de WhatsApp para Shopify con una bandeja CRM que reúne varios canales.", "השוו בין תהליכי WhatsApp ל-Shopify לבין תיבת CRM שמרכזת מספר ערוצי תקשורת."],
  "/manychat-alternative": ["Alternativa a ManyChat para equipos de atención", "חלופה ל-ManyChat לצוותי שירות", "Compara la automatización de redes sociales con una bandeja de equipo y CRM para WhatsApp.", "השוו בין אוטומציה ברשתות חברתיות לבין תיבת צוות ו-CRM המבוססים על WhatsApp."],
  "/pabbly-alternative": ["Alternativa a Pabbly para CRM y automatización", "חלופה ל-Pabbly לניהול לקוחות ואוטומציה", "Compara los créditos de automatización con una suscripción mensual de CRM y bandeja compartida.", "השוו בין חבילות קרדיטים לאוטומציה לבין מנוי CRM חודשי עם תיבה משותפת."],
  "/interakt-alternative": ["Alternativa a Interakt para equipos multicanal", "חלופה ל-Interakt לצוותים רב-ערוציים", "Compara las herramientas de comercio en WhatsApp con un CRM multicanal para atención y seguimiento.", "השוו בין כלי מסחר ב-WhatsApp לבין CRM רב-ערוצי לשירות ולמעקב אחר לקוחות."],
  "/respond-io-alternative": ["Alternativa a Respond.io para equipos pequeños", "חלופה ל-Respond.io לצוותים קטנים", "Compara la gestión de conversaciones a gran escala con una bandeja multicanal para pymes.", "השוו בין ניהול שיחות בקנה מידה גדול לבין תיבה רב-ערוצית לעסקים קטנים ובינוניים."],
  "/waba360-alternative": ["Alternativa a 360dialog para CRM de WhatsApp", "חלופה ל-360dialog לניהול לקוחות ב-WhatsApp", "Compara el acceso a la API de WhatsApp con una plataforma que incluye bandeja, CRM y automatización.", "השוו בין גישה ל-API של WhatsApp לבין מערכת הכוללת תיבה, CRM ואוטומציה."],
} as const;

export function getRemainingMarketingCopy(path: string, locale: MarketingLocale) {
  if (locale === "en" || !Object.prototype.hasOwnProperty.call(pages, path)) return null;
  const [esHeading, heHeading, esDescription, heDescription] = pages[path as keyof typeof pages];
  const heading = locale === "he" ? heHeading : esHeading;
  const description = locale === "he" ? heDescription : esDescription;
  if (path === "/partner-program") {
    const h1 = locale === "he"
      ? "עזרו ללקוחות להפוך שיחות לאוטומטיות ולייצר הכנסה חוזרת"
      : "Ayuda a tus clientes a automatizar conversaciones y genera ingresos recurrentes";
    return { h1, title: heading, description };
  }
  return { h1: heading, title: `${heading} | WhachatCRM`, description };
}
