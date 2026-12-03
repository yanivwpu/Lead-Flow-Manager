import { normalizeUserLanguage } from "@shared/userLanguage";
import { emailButton, emailHighlightBox, emailParagraph, escapeHtml, renderBrandedEmail } from "./emailTemplates";

const translations = {
  he: {
    subject: (plan: string) => `ברוכים הבאים ל־WhachatCRM ${plan}!`,
    title: (plan: string) => `אתם בתוכנית ${plan}!`,
    greeting: "שלום",
    active: (plan: string) => `תודה ששדרגתם ל־WhachatCRM <strong>${plan}</strong>. המינוי שלכם פעיל!`,
    details: "פרטי המינוי",
    plan: "תוכנית",
    amount: "סכום",
    month: "לחודש",
    access: (plan: string) => `כעת יש לכם גישה לכל התכונות של ${plan}. אפשר להתחיל להשתמש בתוכנית המשודרגת!`,
    dashboard: "מעבר ללוח הבקרה",
    support: "צריכים עזרה?",
    rights: "כל הזכויות שמורות.",
  },
  es: {
    subject: (plan: string) => `¡Te damos la bienvenida a WhachatCRM ${plan}!`,
    title: (plan: string) => `¡Ya tienes el plan ${plan}!`,
    greeting: "Hola",
    active: (plan: string) => `Gracias por cambiar a WhachatCRM <strong>${plan}</strong>. ¡Tu suscripción ya está activa!`,
    details: "Detalles de la suscripción",
    plan: "Plan",
    amount: "Importe",
    month: "al mes",
    access: (plan: string) => `Ya tienes acceso a todas las funciones de ${plan}. ¡Empieza a aprovechar tu nuevo plan!`,
    dashboard: "Ir al panel",
    support: "¿Necesitas ayuda?",
    rights: "Todos los derechos reservados.",
  },
};

export function renderLocalizedSubscriptionConfirmation(
  name: string,
  plan: string,
  amount: string,
  dashboardUrl: string,
  recipientLanguage: unknown,
) {
  const language = normalizeUserLanguage(recipientLanguage);
  if (language !== "he" && language !== "es") return undefined;

  const copy = translations[language];
  const safePlan = escapeHtml(plan);
  const bodyHtml = [
    emailParagraph(`${copy.greeting} ${escapeHtml(name)}!`),
    emailParagraph(copy.active(safePlan)),
    emailHighlightBox(`<strong>${copy.details}</strong><br/>${copy.plan}: ${safePlan}<br/>${copy.amount}: <bdi dir="ltr">${escapeHtml(amount)}</bdi> ${copy.month}`),
    emailParagraph(copy.access(safePlan)),
    emailButton(dashboardUrl, copy.dashboard),
  ].join("");
  const footerHtml = `<p style="color: #94a3b8; font-size: 12px;">${copy.support} <a dir="ltr" href="mailto:support@whachatcrm.com">support@whachatcrm.com</a></p>
    <p style="color: #94a3b8; font-size: 12px;">&copy; ${new Date().getFullYear()} WhachatCRM. ${copy.rights}</p>`;
  return {
    subject: copy.subject(plan),
    html: renderBrandedEmail({ title: copy.title(plan), language, bodyHtml, footerHtml }),
  };
}
