import type { MarketingLocale } from "./marketingLocale";

type ShopifyDescriptions = { recovery: string; shopping: string };

export const shopifySeoDescriptions: Record<MarketingLocale, ShopifyDescriptions> = {
  en: {
    recovery: "Check Shopify approval, a valid recovery link and WhatsApp consent before planning delivery.",
    shopping: "Order context and catalog-based AI Shopping for eligible stores.",
  },
  es: {
    recovery: "Antes de planificar el envío, verifica la aprobación de Shopify, la validez del enlace de recuperación y el consentimiento para WhatsApp.",
    shopping: "Datos de pedidos y compras con IA basadas en el catálogo para tiendas que cumplan los requisitos.",
  },
  he: {
    recovery: "לפני תכנון השליחה, ודאו שיש אישור מ-Shopify, קישור שחזור תקף והסכמה לקבלת הודעות בוואטסאפ.",
    shopping: "פרטי הזמנות וסיוע בקניות באמצעות בינה מלאכותית המבוססת על הקטלוג בחנויות שעומדות בתנאים.",
  },
};
