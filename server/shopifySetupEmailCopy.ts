import { getWelcomeTranslation } from "./welcomeEmailCopy";

const translations = {
  he: {
    thanks: "תודה שחיברתם ערוץ הודעות ל־WhachatCRM.",
    help: "צריכים עזרה? השיבו להודעה הזו וספרו לנו היכן נתקלתם בקושי.",
    activate_engine: {
      subject: "השלימו את הגדרת מנוע הצמיחה של Shopify",
      title: "השלמת הגדרת מנוע הצמיחה של Shopify",
      status: "עדיין צריך להפעיל את מנוע הצמיחה של Shopify כדי שתוכלו להגדיר תהליכי קניות.",
      instructions: "פתחו את הגדרות מנוע הצמיחה של Shopify והפעילו אותו כשתהיו מוכנים.",
      button: "פתיחת הגדרות מנוע הצמיחה",
    },
    sync_products: {
      subject: "מוצרי Shopify שלכם מוכנים לסנכרון",
      title: "סנכרון מוצרי Shopify",
      status: "מנוע הצמיחה של Shopify פעיל, אבל הסנכרון הראשון של קטלוג המוצרים בחנות טרם הושלם.",
      instructions: "פתחו את המוצרים, אשרו גישה למוצרים אם תתבקשו, ובחרו בסנכרון מוצרים. כך AI Shopping יקבל גישה למוצרים, למחירים ולמלאי בפועל של החנות.",
      button: "סנכרון מוצרי Shopify",
    },
  },
  es: {
    thanks: "Gracias por conectar un canal de mensajería a WhachatCRM.",
    help: "¿Necesitas ayuda? Responde a este correo y cuéntanos en qué paso te has quedado.",
    activate_engine: {
      subject: "Termina de configurar tu motor de crecimiento de Shopify",
      title: "Completa la configuración del motor de crecimiento de Shopify",
      status: "Aún tienes que activar el motor de crecimiento de Shopify para configurar los flujos de compras.",
      instructions: "Abre la configuración del motor de crecimiento de Shopify y actívalo cuando estés listo.",
      button: "Abrir la configuración del motor de crecimiento",
    },
    sync_products: {
      subject: "Tus productos de Shopify están listos para sincronizarse",
      title: "Sincroniza tus productos de Shopify",
      status: "El motor de crecimiento de Shopify está activo, pero aún no se ha completado la primera sincronización del catálogo de tu tienda.",
      instructions: "Abre Productos, autoriza el acceso a los productos si se te solicita y elige Sincronizar productos. Así, AI Shopping tendrá los productos, precios e inventario reales de tu tienda.",
      button: "Sincronizar productos de Shopify",
    },
  },
};

export function getShopifySetupTranslation(recipientLanguage: unknown, step: "activate_engine" | "sync_products") {
  const welcome = getWelcomeTranslation(recipientLanguage);
  if (!welcome) return undefined;
  const setup = translations[welcome.language];
  return { ...welcome, ...setup[step], thanks: setup.thanks, help: setup.help };
}
