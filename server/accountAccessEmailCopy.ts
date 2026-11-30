import { normalizeUserLanguage } from "@shared/userLanguage";
import { emailButton, emailHighlightBox, emailInfoBox, emailParagraph, escapeHtml, renderBrandedEmail } from "./emailTemplates";

export const EMAIL_VERIFICATION_REMINDER_SUBJECT =
  "Reminder: verify your email to start your 14-day Pro trial with AI Brain";

const copy = {
  en: {
    subject: "Verify your email to start your 14-day Pro trial with AI Brain",
    reminderSubject: EMAIL_VERIFICATION_REMINDER_SUBJECT,
    greeting: "Hi",
    title: "Verify your email",
    intro: "Please verify your email address to activate your WhachatCRM account and start your 14-day Pro trial with AI Brain.",
    reminder: "You signed up for WhachatCRM, but your email is still unverified. This is a one-time reminder.",
    reminderIntro: "Please verify your email address to activate your account and start your 14-day Pro trial with AI Brain. Your trial does not begin until you verify.",
    button: "Verify email and start my 14-day trial",
    expiry: "This link expires in 24 hours",
    singleUse: "and can only be used once. If you did not create an account, you can ignore this email.",
    fallback: "Having trouble with the button? Copy and paste this link into your browser:",
  },
  he: {
    subject: "אמתו את כתובת הדוא״ל כדי להתחיל 14 ימי ניסיון ב־Pro עם AI Brain",
    reminderSubject: "תזכורת: אמתו את כתובת הדוא״ל כדי להתחיל 14 ימי ניסיון ב־Pro עם AI Brain",
    greeting: "שלום",
    title: "אימות כתובת הדוא״ל",
    intro: "אמתו את כתובת הדוא״ל כדי להפעיל את חשבון WhachatCRM שלכם ולהתחיל 14 ימי ניסיון ב־Pro עם AI Brain.",
    reminder: "נרשמתם ל־WhachatCRM, אך כתובת הדוא״ל שלכם עדיין לא אומתה. זו תזכורת חד־פעמית.",
    reminderIntro: "אמתו את כתובת הדוא״ל כדי להפעיל את החשבון ולהתחיל 14 ימי ניסיון ב־Pro עם AI Brain. תקופת הניסיון תתחיל רק לאחר האימות.",
    button: "אימות הדוא״ל והתחלת 14 ימי ניסיון",
    expiry: "תוקף הקישור יפוג בעוד 24 שעות",
    singleUse: "ואפשר להשתמש בו פעם אחת בלבד. אם לא יצרתם חשבון, אפשר להתעלם מהודעה זו.",
    fallback: "הכפתור לא עובד? העתיקו את הקישור והדביקו אותו בדפדפן:",
  },
  es: {
    subject: "Verifica tu correo para iniciar tu prueba de 14 días de Pro con AI Brain",
    reminderSubject: "Recordatorio: verifica tu correo para iniciar tu prueba de 14 días de Pro con AI Brain",
    greeting: "Hola",
    title: "Verifica tu correo electrónico",
    intro: "Verifica tu correo electrónico para activar tu cuenta de WhachatCRM e iniciar tu prueba de 14 días de Pro con AI Brain.",
    reminder: "Te registraste en WhachatCRM, pero tu correo sigue sin verificar. Este recordatorio se envía una sola vez.",
    reminderIntro: "Verifica tu correo electrónico para activar tu cuenta e iniciar tu prueba de 14 días de Pro con AI Brain. La prueba solo empieza después de verificarlo.",
    button: "Verificar el correo e iniciar mi prueba de 14 días",
    expiry: "Este enlace caduca en 24 horas",
    singleUse: "y solo se puede usar una vez. Si no creaste una cuenta, puedes ignorar este correo.",
    fallback: "¿Tienes problemas con el botón? Copia y pega este enlace en tu navegador:",
  },
};

export function renderVerificationEmail(name: string, verifyUrl: string, recipientLanguage?: unknown, reminder = false) {
  const language = normalizeUserLanguage(recipientLanguage) ?? "en";
  const labels = copy[language];
  const bodyHtml = [
    emailParagraph(`${labels.greeting} ${escapeHtml(name)}!`),
    reminder ? emailParagraph(labels.reminder) : "",
    emailParagraph(reminder ? labels.reminderIntro : labels.intro),
    emailButton(verifyUrl, labels.button),
    emailHighlightBox(`<strong>${labels.expiry}</strong> ${labels.singleUse}`),
    emailParagraph(labels.fallback),
    emailInfoBox(`<span dir="ltr" style="font-family: monospace; font-size: 12px; color: #64748b; word-break: break-all;">${escapeHtml(verifyUrl)}</span>`),
  ].join("");

  return {
    subject: reminder ? labels.reminderSubject : labels.subject,
    html: renderBrandedEmail({ title: labels.title, bodyHtml, language }),
  };
}

const invitationCopy = {
  en: {
    subject: "Your WhachatCRM workspace invitation",
    title: "Join your team",
    body: "You have been invited to a shared WhachatCRM Inbox. Sign in or register with this email address, then accept the invitation. This link expires in 7 days.",
    button: "Review invitation",
  },
  he: {
    subject: "הזמנה לסביבת עבודה ב־WhachatCRM",
    title: "הצטרפו לצוות",
    body: "הוזמנתם לתיבה משותפת ב־WhachatCRM. התחברו או הירשמו באמצעות כתובת דוא״ל זו, ואז אשרו את ההזמנה. תוקף הקישור יפוג בעוד 7 ימים.",
    button: "סקירת ההזמנה",
  },
  es: {
    subject: "Tu invitación a un espacio de trabajo de WhachatCRM",
    title: "Únete a tu equipo",
    body: "Te han invitado a una bandeja compartida de WhachatCRM. Inicia sesión o regístrate con esta dirección de correo y acepta la invitación. El enlace caduca en 7 días.",
    button: "Revisar invitación",
  },
};

export function renderTeamInvitationEmail(href: string, recipientLanguage?: unknown) {
  const language = normalizeUserLanguage(recipientLanguage) ?? "en";
  const { subject, title, body, button } = invitationCopy[language];
  return {
    subject,
    text: `${body.slice(0, -1)}: ${href}`,
    html: renderBrandedEmail({ title, language, bodyHtml: emailParagraph(body) + emailButton(href, button) }),
  };
}
