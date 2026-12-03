import { normalizeUserLanguage } from "@shared/userLanguage";

const translations = {
  he: {
    subject: "תקופת הניסיון ב־Pro הסתיימה — חשבון ה־Free שלכם עדיין פעיל",
    greeting: "שלום",
    ended: "14 ימי הניסיון ב־Pro עם AI Brain הסתיימו.",
    active: "חשבון WhachatCRM שלכם עדיין פעיל, ואפשר להמשיך להשתמש בתכונות הכלולות ב־Free.",
    remaining: "עדיין תוכלו:",
    features: (quota: number) => [
      `לאתר ולהעריך לידים עם Prospect AI, במסגרת מגבלות Free (${quota} גילויים בחודש)`,
      "לנהל שיחות בתיבת ההודעות המאוחדת",
      "לחבר ערוצי הודעות נתמכים",
      "להשתמש באינטגרציות הזמינות לכם",
      "לנהל ולשלוח תבניות WhatsApp נתמכות בשיחות אישיות",
    ],
    change: "מה השתנה",
    free: "תכונות הניסיון הזמניות של Pro הסתיימו. לאחר תקופת הניסיון, AI Brain אינו כלול ב־Free.",
    brain: "AI Brain הוא שכבת הבינה שמאחורי צוות המכירות מבוסס הבינה המלאכותית. הוא יכול לספק ניתוח לידים מעמיק יותר, התאמה אישית משופרת, תובנות על הזדמנויות, המלצות ואוטומציה חכמה יותר. AI Brain כלול ב־Pro.",
    upgrade: "כדי להמשיך להשתמש באוטומציה המתקדמת, במגבלות השימוש הגבוהות יותר, בתכונות הצוות וביכולות AI Brain שהכרתם בתקופת הניסיון, תוכלו לשדרג ל־Pro.",
    plans: "הצגת תוכניות",
    continueFree: "המשך ב־Free",
    title: "חשבון ה־Free שלכם עדיין פעיל",
    help: "יש שאלות?",
    service: "זו הודעת שירות על הזכאות לתכונות בחשבון WhachatCRM שלכם.",
    privacy: "מדיניות פרטיות",
    rights: "כל הזכויות שמורות.",
  },
  es: {
    subject: "Tu prueba de Pro terminó. Tu cuenta Free sigue activa",
    greeting: "Hola",
    ended: "Tu prueba de 14 días de Pro con AI Brain terminó.",
    active: "Tu cuenta de WhachatCRM sigue activa y puedes seguir usando las funciones incluidas en Free.",
    remaining: "Aún puedes:",
    features: (quota: number) => [
      `Buscar y calificar prospectos con Prospect AI dentro de los límites de Free (${quota} descubrimientos al mes)`,
      "Gestionar conversaciones en tu bandeja de entrada unificada",
      "Conectar canales de mensajería compatibles",
      "Usar las integraciones disponibles",
      "Gestionar y enviar plantillas de WhatsApp admitidas en conversaciones individuales",
    ],
    change: "Qué cambió",
    free: "Las funciones temporales de tu prueba de Pro ya no están disponibles. AI Brain no está incluido en Free después de la prueba.",
    brain: "AI Brain es la capa de inteligencia del equipo de ventas con IA. Puede ofrecer análisis más detallados de prospectos, una personalización más precisa, información sobre oportunidades, recomendaciones y automatizaciones más inteligentes. AI Brain está incluido en Pro.",
    upgrade: "Si quieres seguir usando la automatización avanzada, los límites de uso más altos, las funciones de equipo y las capacidades de AI Brain que probaste, puedes cambiar a Pro.",
    plans: "Ver planes",
    continueFree: "Continuar con Free",
    title: "Tu cuenta Free sigue activa",
    help: "¿Tienes preguntas?",
    service: "Este es un mensaje de servicio sobre las funciones a las que tienes acceso con tu cuenta de WhachatCRM.",
    privacy: "Política de privacidad",
    rights: "Todos los derechos reservados.",
  },
};

export function getTrialExpirationTranslation(recipientLanguage: unknown) {
  const language = normalizeUserLanguage(recipientLanguage);
  return language === "he" || language === "es" ? { language, copy: translations[language] } : undefined;
}
