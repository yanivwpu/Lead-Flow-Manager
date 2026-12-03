import { getWelcomeTranslation } from "./welcomeEmailCopy";

const translations = {
  he: {
    day5: {
      subject: "חברו את ערוצי ההודעות שלכם — זה פשוט משנדמה",
      title: "חיבור ערוצי ההודעות שלכם",
      paragraphs: [
        "כדי להתחיל להשתמש בתיבת ההודעות המאוחדת, חברו לפחות ערוץ הודעות אחד. זה פשוט משנדמה.",
        "דרך הגדרות ← ערוצים ניתן לחבר WhatsApp, Instagram, Facebook Messenger, Gmail או דוא״ל וערוצים נתמכים אחרים כגון SMS, Telegram וצ׳אט באתר.",
      ],
      heading: "כבר משתמשים באפליקציית WhatsApp Business?",
      highlight: "אין צורך להפסיק להשתמש בה או להתחיל מחדש.<br/><br/>עם שימוש מקביל ב־WhatsApp, תוכלו להמשיך להשתמש באפליקציית WhatsApp Business עם המספר הקיים ובמקביל לחבר אותו ל־WhachatCRM. אפליקציית WhatsApp Business נשארת האפליקציה בנייד, ו־WhachatCRM מוסיפה תיבת הודעות משותפת לצוות עבור אותו מספר.",
      closing: "חברו ערוץ והשיחות יתחילו להופיע בתיבת ההודעות.",
      button: "חיבור ערוץ",
    },
    day10: {
      subject: "זקוקים לעזרה בהגדרת WhachatCRM?",
      title: "זקוקים לעזרה בהגדרה?",
      paragraphs: ["אם עדיין לא חיברתם את הערוצים שלכם, נשמח לעזור.", "נוכל לעזור לכם:"],
      items: ["לחבר את ערוצי ההודעות", "להתחיל להשתמש בתיבת ההודעות המאוחדת", "להגדיר אוטומציה או תהליך עבודה עבור העסק", "ללא תשלום"],
      closing: "פשוט השיבו להודעה הזו וספרו לנו מה אתם רוצים להשיג.",
      button: "קבלת עזרה בהגדרה",
    },
  },
  es: {
    day5: {
      subject: "Conecta tus canales: es más fácil de lo que crees",
      title: "Conecta tus canales",
      paragraphs: [
        "Para empezar a usar tu bandeja de entrada unificada, conecta al menos un canal de mensajería. Es más fácil de lo que crees.",
        "En Configuración → Canales puedes conectar WhatsApp, Instagram, Facebook Messenger, Gmail o correo electrónico y otros canales compatibles, como SMS, Telegram y chat web.",
      ],
      heading: "¿Ya usas la aplicación WhatsApp Business?",
      highlight: "No tienes que dejar de usarla ni empezar de nuevo.<br/><br/>Con la coexistencia de WhatsApp puedes seguir usando la aplicación WhatsApp Business con tu número actual y también conectar ese número a WhachatCRM. WhatsApp Business sigue siendo tu aplicación móvil y WhachatCRM añade una bandeja compartida para el equipo con el mismo número.",
      closing: "Conecta un canal y tus conversaciones empezarán a llegar a la bandeja de entrada.",
      button: "Conectar un canal",
    },
    day10: {
      subject: "¿Necesitas ayuda para configurar WhachatCRM?",
      title: "¿Necesitas ayuda con la configuración?",
      paragraphs: ["Si todavía no has conectado tus canales, podemos ayudarte.", "Podemos ayudarte a:"],
      items: ["conectar tus canales de mensajería", "poner en marcha tu bandeja de entrada unificada", "configurar una automatización o un flujo de trabajo para tu empresa", "sin costo"],
      closing: "Solo tienes que responder a este correo y contarnos lo que quieres lograr.",
      button: "Obtener ayuda con la configuración",
    },
  },
};

export function getActivationEmailTranslation(recipientLanguage: unknown) {
  const welcome = getWelcomeTranslation(recipientLanguage);
  return welcome ? { ...welcome, activation: translations[welcome.language] } : undefined;
}
