import { normalizeUserLanguage } from "@shared/userLanguage";
import {
  emailButton, emailInfoBox, emailOrderedList, emailParagraph, emailSectionHeading,
  emailSubheading, escapeHtml, renderBrandedEmail,
} from "./emailTemplates";

const translations = {
  he: {
    subject: "ברוכים הבאים לתוכנית השותפים של WhachatCRM!",
    title: "ברוכים הבאים לתוכנית השותפים",
    greeting: "שלום",
    intro: "אנו שמחים שהצטרפתם כשותפים! עכשיו יש לכם כל מה שצריך כדי להפנות לקוחות ולהרוויח עמלות.",
    credentials: "פרטי הגישה שלכם כשותפים",
    url: "כתובת הפורטל",
    email: "כתובת דוא״ל",
    password: "סיסמה",
    refCode: "קוד ההפניה שלכם",
    button: "כניסה ללוח הבקרה לשותפים",
    start: "צעדים ראשונים",
    steps: [
      "התחברו ללוח הבקרה עם פרטי הגישה שלמעלה.",
      "קראו ואשרו את הסכם השותפים.",
      "העתיקו את קישור ההפניה הייחודי שלכם והתחילו לשתף.",
    ],
    help: "צריכים עזרה?",
    rights: "כל הזכויות שמורות.",
  },
  es: {
    subject: "¡Te damos la bienvenida al Programa de socios de WhachatCRM!",
    title: "Te damos la bienvenida al programa de socios",
    greeting: "Hola",
    intro: "¡Nos alegra que te hayas unido como socio! Ya tienes todo lo necesario para empezar a referir clientes y ganar comisiones.",
    credentials: "Tus credenciales de socio",
    url: "URL del portal",
    email: "Correo electrónico",
    password: "Contraseña",
    refCode: "Tu código de referido",
    button: "Acceder al panel de socios",
    start: "Primeros pasos",
    steps: [
      "Inicia sesión en tu panel con las credenciales de arriba.",
      "Revisa y acepta el Acuerdo de socios.",
      "Copia tu enlace de referido único y empieza a compartirlo.",
    ],
    help: "¿Necesitas ayuda?",
    rights: "Todos los derechos reservados.",
  },
};

export function renderLocalizedPartnerWelcome(
  name: string,
  email: string,
  refCode: string,
  portalUrl: string,
  password: string | undefined,
  recipientLanguage: unknown,
) {
  const language = normalizeUserLanguage(recipientLanguage);
  if (language !== "he" && language !== "es") return undefined;
  const copy = translations[language];
  const credential = (label: string, value: string) =>
    `<p style="margin: 0 0 12px; color: #475569; font-size: 14px;"><strong>${label}</strong><br/><bdi dir="ltr">${escapeHtml(value)}</bdi></p>`;
  const credentials = [
    credential(copy.url, portalUrl),
    credential(copy.email, email),
    password ? credential(copy.password, password) : "",
    credential(copy.refCode, refCode),
  ].join("");
  const bodyHtml = [
    emailParagraph(`${copy.greeting} ${escapeHtml(name)},`),
    emailParagraph(copy.intro),
    emailSubheading(copy.credentials),
    emailInfoBox(credentials),
    emailButton(portalUrl, copy.button),
    emailSectionHeading(copy.start),
    emailOrderedList(copy.steps),
  ].join("");
  const footerHtml = `<p style="color: #94a3b8; font-size: 12px;">${copy.help} <a dir="ltr" href="mailto:support@whachatcrm.com">support@whachatcrm.com</a></p>
    <p style="color: #94a3b8; font-size: 12px;">&copy; ${new Date().getFullYear()} WhachatCRM. ${copy.rights}</p>`;
  return {
    subject: copy.subject,
    html: renderBrandedEmail({ title: copy.title, bodyHtml, language, footerHtml }),
  };
}
