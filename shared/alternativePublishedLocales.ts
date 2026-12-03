import type { MarketingLocale } from "./marketingLocale";

const copy: Record<string, Record<"es" | "he", string>> = {
  "/respond-io-alternative": {
    es: `### Cómo elegir un CRM para tu equipo

Respond.io cubre operaciones empresariales con necesidades multicanal complejas. WhachatCRM ofrece a las pymes una bandeja con WhatsApp y otros canales compatibles para gestionar el contexto de CRM, las tareas y el seguimiento en un espacio compartido. La automatización y los chatbots ayudan a los equipos a medida que aumenta el volumen de conversaciones. Prueba los flujos de tu equipo para decidir qué profundidad de configuración necesitas.`,
    he: `### איך לבחור CRM שמתאים לצוות

Respond.io מכסה מערכי שירות עם צרכים רב-ערוציים מורכבים. WhachatCRM מציעה לעסקים קטנים ובינוניים תיבה עם WhatsApp וערוצים נתמכים נוספים, שבה אפשר לנהל מידע מה-CRM, משימות ומעקב אחר לקוחות בסביבת עבודה משותפת. אוטומציה וצ׳אטבוטים עוזרים לצוות להתמודד עם גידול במספר השיחות. בדקו את התהליכים של הצוות כדי להחליט איזו רמת התאמה נדרשת.`,
  },
  "/zoko-alternative": {
    es: `### CRM multicanal para comercios de Shopify

Zoko se especializa en Shopify y WhatsApp. WhachatCRM añade otros canales de mensajería para que el equipo pueda consultar las interacciones con cada cliente en un solo lugar.

La bandeja compartida y las notas internas facilitan los traspasos entre agentes. Los datos del pedido ayudan a responder a tiempo y a adaptar cada seguimiento al contexto del cliente.

Los equipos de Shopify pueden usar el mismo espacio para conversaciones de ventas y soporte a medida que incorporan canales.`,
    he: `### CRM רב-ערוצי לחנויות Shopify

Zoko מתמחה ב-Shopify וב-WhatsApp. ‏WhachatCRM מוסיפה ערוצי הודעות נוספים כדי שהצוות יוכל לראות את השיחות עם כל לקוח במקום אחד.

התיבה המשותפת וההערות הפנימיות מקלות על העברת שיחה בין נציגים. פרטי ההזמנה עוזרים לענות בזמן ולהתאים את המעקב לשיחה וללקוח.

צוותי Shopify יכולים לנהל שיחות מכירה ושירות באותה סביבת עבודה גם כשמוסיפים ערוצים.`,
  },
};

export function getAlternativePublishedLocale(path: string, locale: MarketingLocale): string | undefined {
  return locale === "en" ? undefined : copy[path]?.[locale];
}
