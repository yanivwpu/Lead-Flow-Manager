import twilio from "twilio";

// Only authenticate the configured public origin. Never trust forwarded Host.
export function validTwilioForm(
  origin: string,
  path: string,
  body: Record<string, string>,
  signature: string,
  token: string,
) {
  if (
    !token ||
    !signature ||
    !body ||
    !/^\/api\/webhook\/(?:twilio\/(?:incoming|status)|inbox\/twilio)(?:\?|$)/.test(
      path,
    )
  )
    return false;
  try {
    return twilio.validateRequest(
      token,
      signature,
      origin.replace(/\/$/, "") + path,
      body,
    );
  } catch {
    return false;
  }
}

// Persisted "sent" represents provider acceptance, not recipient delivery.
export function receipt(status: string) {
  switch (status) {
    case "sent":
    case "accepted":
      return { status: "sent", from: ["pending"] };
    case "delivered":
      return { status, from: ["pending", "sent"] };
    case "read":
      return { status, from: ["pending", "sent", "delivered"] };
    case "failed":
    case "undelivered":
    case "canceled":
      return { status: "failed", from: ["pending", "sent"] };
    default:
      return null;
  }
}

export function channelPreference(channel: string, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const body = input as Record<string, unknown>;
  if (
    channel === "tiktok" &&
    body.isConnected === false &&
    body.isEnabled === false &&
    Object.keys(body).length === 2
  )
    return { isConnected: false, isEnabled: false };
  if (
    ![
      "whatsapp",
      "facebook",
      "instagram",
      "sms",
      "telegram",
      "webchat",
      "email",
    ].includes(channel) ||
    Object.keys(body).length !== 1 ||
    typeof body.isEnabled !== "boolean"
  )
    return null;
  return { isEnabled: body.isEnabled };
}
