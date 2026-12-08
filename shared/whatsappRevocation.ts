export const WHATSAPP_REVOKED = "revoked";
export const WHATSAPP_DELETED_PREVIEW = "[Message deleted]";

export const revokedWhatsAppContent = {
  content: null,
  contentType: "text",
  mediaUrl: null,
  mediaType: null,
  mediaThumbnail: null,
  mediaFilename: null,
  platformMediaId: null,
  providerMediaUrl: null,
  providerMediaId: null,
  mediaMimeType: null,
  mediaSize: null,
  mediaStorageKey: null,
  mediaStoredAt: null,
  templateId: null,
  templateVariables: null,
  errorMessage: null,
  errorCode: WHATSAPP_REVOKED,
} as const;
