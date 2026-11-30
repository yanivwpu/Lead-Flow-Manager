import { getWelcomeTranslation } from "./welcomeEmailCopy";

const translations = {
  he: {
    welcome: {
      subject: "ברוכים הבאים ל־WhachatCRM — חברו את השיחות של החנות",
      title: "חיבור שיחות החנות",
      intro: "חנות Shopify שלכם מחוברת עכשיו ל־WhachatCRM.",
      next: "השלב הבא הוא לחבר את הערוצים שבהם הלקוחות משוחחים איתכם.",
      connect: ["חיבור WhatsApp", "העבירו שיחות WhatsApp לתיבת ההודעות המאוחדת כדי לנהל שיחות עם לקוחות לצד הפעילות ב־Shopify.", "הגדרות ← ערוצים ← WhatsApp"],
      features: [
        ["תיבת הודעות מאוחדת", "נהלו שיחות מ־WhatsApp, Instagram, Facebook Messenger, דוא״ל וערוצים נתמכים אחרים במקום אחד.", "תיבת הודעות"],
        ["Prospect AI", "אתרו והעריכו לקוחות פוטנציאליים ישירות ב־WhachatCRM.", "Prospect AI"],
        ["תבניות WhatsApp", "נהלו תבניות WhatsApp מאושרות והשתמשו בתבניות הנתמכות בשיחות אישיות.", "תבניות"],
        ["אינטגרציות", "Shopify כבר מחובר. אפשר לחבר כלים נוספים שהעסק שלכם משתמש בהם.", "אינטגרציות"],
      ],
      trial: "החשבון שלכם כולל גם 14 ימי ניסיון ב־Pro עם AI Brain, כדי שתוכלו לנסות תכונות אוטומציה ובינה מלאכותית מתקדמות.",
    },
    day5: {
      subject: "חברו את WhatsApp לשיחות של חנות Shopify",
      title: "חיבור WhatsApp לחנות",
      intro: "Shopify כבר מחובר.",
      next: "כעת חברו את WhatsApp כדי ששיחות עם לקוחות יגיעו ל־WhachatCRM.",
      more: "אפשר לחבר גם Instagram, Facebook Messenger, Gmail או דוא״ל וערוצים נתמכים נוספים דרך הגדרות ← ערוצים.",
      button: "חיבור ערוץ",
    },
    day10: {
      subject: "זקוקים לעזרה בחיבור WhachatCRM לחנות?",
      title: "זקוקים לעזרה בחיבור החנות?",
      intro: "נשמח לעזור לכם להתחיל.",
      next: "נוכל לעזור לכם:",
      items: ["לחבר WhatsApp או ערוץ הודעות אחר", "להתחיל להשתמש בתיבת ההודעות המאוחדת", "להגדיר אוטומציה או תהליך עבודה עבור העסק", "ללא תשלום"],
      closing: "פשוט השיבו להודעה הזו וספרו לנו מה אתם רוצים להשיג.",
      button: "קבלת עזרה בהגדרה",
    },
    coexistence: "עם שימוש מקביל ב־WhatsApp תוכלו להמשיך להשתמש באפליקציית WhatsApp Business עם המספר הקיים ולחבר את אותו מספר ל־WhachatCRM.",
  },
  es: {
    welcome: {
      subject: "Te damos la bienvenida a WhachatCRM. Conecta las conversaciones de tu tienda",
      title: "Conecta las conversaciones de tu tienda",
      intro: "Tu tienda Shopify ya está conectada a WhachatCRM.",
      next: "El siguiente paso es conectar los canales en los que te escriben tus clientes.",
      connect: ["Conectar WhatsApp", "Lleva las conversaciones de WhatsApp a tu bandeja de entrada unificada para gestionar las conversaciones con clientes junto a tu actividad en Shopify.", "Configuración → Canales → WhatsApp"],
      features: [
        ["Bandeja de entrada unificada", "Gestiona conversaciones de WhatsApp, Instagram, Facebook Messenger, correo electrónico y otros canales compatibles en un solo lugar.", "Bandeja de entrada"],
        ["Prospect AI", "Encuentra y califica clientes potenciales directamente en WhachatCRM.", "Prospect AI"],
        ["Plantillas de WhatsApp", "Gestiona plantillas de WhatsApp aprobadas y usa las plantillas admitidas para conversaciones individuales.", "Plantillas"],
        ["Integraciones", "Shopify ya está conectado. Puedes conectar otras herramientas que usa tu empresa.", "Integraciones"],
      ],
      trial: "Tu cuenta también incluye una prueba de 14 días de Pro con AI Brain para que puedas probar las funciones avanzadas de automatización e IA.",
    },
    day5: {
      subject: "Conecta WhatsApp a las conversaciones de tu tienda Shopify",
      title: "Conecta WhatsApp a tu tienda",
      intro: "Shopify ya está conectado.",
      next: "Conecta ahora WhatsApp para que las conversaciones con tus clientes lleguen a WhachatCRM.",
      more: "También puedes conectar Instagram, Facebook Messenger, Gmail o correo electrónico y otros canales compatibles en Configuración → Canales.",
      button: "Conectar un canal",
    },
    day10: {
      subject: "¿Necesitas ayuda para conectar WhachatCRM a tu tienda?",
      title: "¿Necesitas ayuda para conectar tu tienda?",
      intro: "Podemos ayudarte a comenzar.",
      next: "Podemos ayudarte a:",
      items: ["conectar WhatsApp u otro canal de mensajería", "poner en marcha la bandeja de entrada unificada", "configurar una automatización o un flujo de trabajo para tu negocio", "sin costo"],
      closing: "Solo tienes que responder a este correo y contarnos lo que quieres lograr.",
      button: "Obtener ayuda con la configuración",
    },
    coexistence: "Con la coexistencia de WhatsApp puedes seguir usando la misma aplicación y número de WhatsApp Business y conectarlos a WhachatCRM.",
  },
};

export function getShopifyOnboardingTranslation(recipientLanguage: unknown) {
  const welcome = getWelcomeTranslation(recipientLanguage);
  return welcome ? { ...welcome, shopify: translations[welcome.language] } : undefined;
}
