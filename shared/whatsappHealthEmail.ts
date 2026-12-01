const supportUrl = "https://business.facebook.com/business-support-home/";
const copy = {
  en: {
    greeting: "Hello,",
    issue: ["Action required: Your WhatsApp Business account", "Meta has reported a restriction affecting your WhatsApp Business account. WhatsApp messaging through WhachatCRM is temporarily unavailable.", "Visit Meta Business Support Home to review your account status and request a review if available."],
    reconnect: ["Action required: Reconnect WhatsApp", "WhachatCRM needs renewed access to your WhatsApp Business account. Open your WhachatCRM channel settings and reconnect WhatsApp to restore messaging.", ""],
    restored: ["Your WhatsApp Business messaging is restored", "Meta has confirmed that your WhatsApp Business account can send messages again through WhachatCRM.", ""],
    other: "Your other WhachatCRM features and connected integrations remain available.",
    help: "If you need assistance, reply to this email.",
    signature: "WhachatCRM Support Team",
  },
  es: {
    greeting: "Hola:",
    issue: ["Acción requerida: Tu cuenta de WhatsApp Business", "Meta ha informado de una restricción que afecta a tu cuenta de WhatsApp Business. La mensajería de WhatsApp en WhachatCRM no está disponible temporalmente.", "Visita el Centro de ayuda para empresas de Meta para revisar el estado de tu cuenta y solicitar una revisión si está disponible."],
    reconnect: ["Acción requerida: Vuelve a conectar WhatsApp", "WhachatCRM necesita renovar el acceso a tu cuenta de WhatsApp Business. Abre la configuración de canales de WhachatCRM y vuelve a conectar WhatsApp para recuperar la mensajería.", ""],
    restored: ["Tu mensajería de WhatsApp Business se ha restablecido", "Meta ha confirmado que tu cuenta de WhatsApp Business puede volver a enviar mensajes mediante WhachatCRM.", ""],
    other: "Las demás funciones e integraciones conectadas de WhachatCRM siguen disponibles.",
    help: "Si necesitas ayuda, responde a este correo.",
    signature: "Equipo de soporte de WhachatCRM",
  },
  he: {
    greeting: "שלום,",
    issue: ["נדרשת פעולה בחשבון WhatsApp Business שלך", "Meta דיווחה על הגבלה בחשבון WhatsApp Business שלך. שליחת הודעות WhatsApp דרך WhachatCRM אינה זמינה כעת.", "אפשר לבדוק את סטטוס החשבון במרכז התמיכה העסקי של Meta ולבקש בדיקה חוזרת אם האפשרות זמינה."],
    reconnect: ["נדרש חיבור מחדש של WhatsApp", "כדי לשחזר את שליחת ההודעות, יש לחדש את הגישה של WhachatCRM לחשבון WhatsApp Business דרך הגדרות הערוצים ב-WhachatCRM.", ""],
    restored: ["שליחת הודעות WhatsApp Business חזרה לפעול", "Meta אישרה שחשבון WhatsApp Business שלך יכול שוב לשלוח הודעות דרך WhachatCRM.", ""],
    other: "שאר התכונות והחיבורים של WhachatCRM ממשיכים לפעול.",
    help: "אם דרושה עזרה, אפשר להשיב להודעה זו.",
    signature: "צוות התמיכה של WhachatCRM",
  },
};

export function renderWhatsAppHealthEmail(language: string | null, kind: string) {
  const lang = language === "he" || language === "es" ? language : "en";
  const locale = copy[lang];
  const [subject, body, action] = kind === "restored" ? locale.restored :
    kind === "reconnection_required" ? locale.reconnect : locale.issue;
  const paragraphs = [locale.greeting, body, locale.other, action, locale.help, locale.signature].filter(Boolean);
  const html = `<div lang="${lang}" dir="${lang === "he" ? "rtl" : "ltr"}">` +
    paragraphs.map((p) => p === action ? `<p><a href="${supportUrl}">${p}</a></p>` : `<p>${p}</p>`).join("") + "</div>";
  const text = paragraphs.map((p) => p === action ? `${p}\n${supportUrl}` : p).join("\n\n");
  return { subject, html, text };
}
