import { normalizeUserLanguage } from "@shared/userLanguage";
import { emailButton, emailHighlightBox, emailInfoBox, emailParagraph, escapeHtml, renderBrandedEmail } from "./emailTemplates";

const copy = {
  en: {
    subject: "Reset Your Password - WhaChatCRM",
    title: "Reset your password",
    intro: "We received a request to reset the password for your WhaChatCRM account. Click the button below to create a new password:",
    button: "Reset My Password",
    security: "Security note:",
    notice: "This link expires in 1 hour. If you didn't request a password reset, you can safely ignore this email — your account is secure.",
    fallback: "Having trouble with the button? Copy and paste this link into your browser:",
    support: "Need help?",
    rights: "All rights reserved.",
  },
  he: {
    subject: "איפוס הסיסמה שלכם - WhaChatCRM",
    title: "איפוס הסיסמה",
    intro: "קיבלנו בקשה לאיפוס הסיסמה של חשבון WhaChatCRM שלכם. לחצו על הכפתור למטה כדי ליצור סיסמה חדשה:",
    button: "איפוס הסיסמה שלי",
    security: "הערת אבטחה:",
    notice: "תוקף הקישור יפוג בעוד שעה. אם לא ביקשתם לאפס את הסיסמה, אפשר להתעלם מההודעה. החשבון שלכם מאובטח.",
    fallback: "הכפתור לא עובד? העתיקו את הקישור והדביקו אותו בדפדפן:",
    support: "זקוקים לעזרה?",
    rights: "כל הזכויות שמורות.",
  },
  es: {
    subject: "Restablece tu contraseña - WhaChatCRM",
    title: "Restablece tu contraseña",
    intro: "Recibimos una solicitud para restablecer la contraseña de tu cuenta de WhaChatCRM. Pulsa el botón para crear una contraseña nueva:",
    button: "Restablecer mi contraseña",
    security: "Nota de seguridad:",
    notice: "Este enlace caduca en una hora. Si no solicitaste restablecer tu contraseña, puedes ignorar este correo. Tu cuenta está segura.",
    fallback: "¿Tienes problemas con el botón? Copia y pega este enlace en tu navegador:",
    support: "¿Necesitas ayuda?",
    rights: "Todos los derechos reservados.",
  },
} as const;

export function renderPasswordResetEmail(resetUrl: string, recipientLanguage: unknown) {
  const language = normalizeUserLanguage(recipientLanguage) ?? "en";
  const labels = copy[language];
  const bodyHtml = [
    emailParagraph(labels.intro),
    emailButton(resetUrl, labels.button),
    emailHighlightBox(`<strong>${labels.security}</strong> ${labels.notice}`),
    emailParagraph(labels.fallback),
    emailInfoBox(`<span dir="ltr" style="font-family: monospace; font-size: 12px; color: #64748b; word-break: break-all;">${escapeHtml(resetUrl)}</span>`),
  ].join("");
  const footerHtml = `<p style="margin: 0 0 8px; color: #94a3b8; font-size: 12px;">${labels.support} <a dir="ltr" href="mailto:support@whachatcrm.com" style="color: #059669; text-decoration: none;">support@whachatcrm.com</a></p>
    <p style="margin: 0; color: #94a3b8; font-size: 12px;">&copy; ${new Date().getFullYear()} WhaChatCRM. ${labels.rights}</p>`;

  return {
    subject: labels.subject,
    html: renderBrandedEmail({ title: labels.title, bodyHtml, footerHtml, language }),
  };
}
