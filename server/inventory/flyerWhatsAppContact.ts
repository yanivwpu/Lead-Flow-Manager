import { storage } from "../storage";
import { deriveWhatsappConnectedReason } from "../whatsappService";
import { publicRealEstateLanguage } from "@shared/agent/publicRealEstateLocale";

export async function flyerWhatsAppContact(userId: string, publishedPhone: string | null, shareUrl: string, language?: string) {
  const validNumber = (value?: string | null) => {
    const normalized = value?.replace(/[\s().-]/gu, "");
    return normalized && /^\+[1-9]\d{7,14}$/u.test(normalized) ? normalized.slice(1) : undefined;
  };
  const publicNumber = validNumber(publishedPhone);
  if (!publicNumber) return;
  const user = await storage.getUserForSession(userId).catch(() => undefined);
  if (!user || deriveWhatsappConnectedReason(user) !== "meta" || publicNumber !== validNumber(user.metaDisplayPhoneNumber)) return;
  const message = {
    en: "I’d like to request a showing for this property:",
    es: "Me gustaría solicitar una visita para esta propiedad:",
    he: "אשמח לבקש ביקור בנכס הזה:",
  }[publicRealEstateLanguage(language)];
  return `https://wa.me/${publicNumber}?text=${encodeURIComponent(`${message} ${shareUrl}`)}`;
}
