import { validTwilioForm } from "./deliveryPolicy";
import { getAppOrigin } from "./urlOrigins";
import { runTrackedWork, runtimeDrain } from './runtimeDrain';
import { withGlobalDncPhoneBoundary } from "./marketingCompliance/store";
import twilio from "twilio";
import { encryptCredential, decryptCredential, isEncrypted } from "./channelSecrets";
export { encryptCredential, decryptCredential, isEncrypted };
import { eq, and, sql } from "drizzle-orm";
import { db } from "../drizzle/db";
import { users, registeredPhones, chats, channelSettings } from "@shared/schema";
import { storage } from "./storage";
import type { User, Chat } from "@shared/schema";

// The authentication projection deliberately excludes provider configuration.
export async function readTwilioProvider(userId: string) {
  const [row] = await db.select({
    twilioAccountSid: users.twilioAccountSid,
    twilioAuthToken: users.twilioAuthToken,
    twilioWhatsappNumber: users.twilioWhatsappNumber,
    twilioConnected: users.twilioConnected,
    metaConnected: users.metaConnected,
    whatsappProvider: users.whatsappProvider,
  }).from(users).where(eq(users.id, userId));
  return row;
}

export interface WhatsAppMessage {
  id: string;
  text: string;
  time: string;
  sent: boolean;
  sender?: "me" | "them";
  status?: "sent" | "delivered" | "read" | "failed";
  twilioSid?: string;
}

export async function getUserTwilioClient(userId: string): Promise<ReturnType<typeof twilio> | null> {
  const user = await readTwilioProvider(userId);
  if (!user || !user.twilioAccountSid || !user.twilioAuthToken || !user.twilioConnected) {
    return null;
  }

  const authToken = isEncrypted(user.twilioAuthToken) 
    ? decryptCredential(user.twilioAuthToken)
    : user.twilioAuthToken;

  return twilio(user.twilioAccountSid, authToken);
}

export async function getUserTwilioNumber(userId: string): Promise<string | null> {
  const user = await readTwilioProvider(userId);
  if (!user || !user.twilioWhatsappNumber || !user.twilioConnected) {
    return null;
  }
  return user.twilioWhatsappNumber;
}

export async function verifyUserTwilioConnection(userId: string): Promise<boolean> {
  const client = await getUserTwilioClient(userId);
  if (!client) return false;

  try {
    await client.api.accounts.list({ limit: 1 });
    return true;
  } catch (error) {
    console.error("Twilio verification failed");
    return false;
  }
}

export async function sendUserWhatsAppMessage(
  userId: string,
  toPhone: string,
  message: string,
  fromNumber?: string // optional override — used when conversation.channelAccountId is a secondary number
): Promise<{ sid: string; status: string }> {
 return runTrackedWork("server/userTwilio.ts:sendUserWhatsAppMessage", async () => {
  const client = await getUserTwilioClient(userId);
  const defaultFromNumber = await getUserTwilioNumber(userId);
  const actualFrom = fromNumber || defaultFromNumber;

  if (!client || !actualFrom) {
    throw new Error("Twilio not connected. Please connect your Twilio account first.");
  }

  const result = await withGlobalDncPhoneBoundary(userId, toPhone, () => client.messages.create({
    statusCallback: getAppOrigin() + "/api/webhook/twilio/status",
    from: `whatsapp:${actualFrom}`,
    to: `whatsapp:${toPhone}`,
    body: message,
  }));

  return { sid: result.sid, status: result.status };

 });
}

export async function sendUserWhatsAppMedia(
  userId: string,
  toPhone: string,
  mediaUrl: string,
  caption?: string,
  fromNumber?: string // optional override — used when conversation.channelAccountId is a secondary number
): Promise<{ sid: string; status: string }> {
 return runTrackedWork("server/userTwilio.ts:sendUserWhatsAppMedia", async () => {
  const client = await getUserTwilioClient(userId);
  const defaultFromNumber = await getUserTwilioNumber(userId);
  const actualFrom = fromNumber || defaultFromNumber;

  if (!client || !actualFrom) {
    throw new Error("Twilio not connected. Please connect your Twilio account first.");
  }

  const messageOptions: any = {
    statusCallback: getAppOrigin() + "/api/webhook/twilio/status",
    from: `whatsapp:${actualFrom}`,
    to: `whatsapp:${toPhone}`,
    mediaUrl: [mediaUrl],
  };

  if (caption) {
    messageOptions.body = caption;
  }

  const result = await withGlobalDncPhoneBoundary(userId, toPhone, () => client.messages.create(messageOptions));

  return { sid: result.sid, status: result.status };

 });
}

export interface TwilioCredentials {
  accountSid: string;
  authToken: string;
  whatsappNumber: string;
}

export async function validateTwilioCredentials(credentials: TwilioCredentials): Promise<{ valid: boolean; error?: string }> {
  try {
    const phone = credentials.whatsappNumber.replace(/[^\d+]/g, "");
    if (!/^\+[1-9]\d{6,14}$/.test(phone) || !/^AC[0-9a-f]{32}$/i.test(credentials.accountSid)) {
      return {valid:false, error:"Check the Account SID and international number."};
    }
    const client = twilio(credentials.accountSid, credentials.authToken, {timeout:8000});
    const senders = await client.messaging.v2.channelsSenders.list({channel:"whatsapp"});
    if (!senders.some(s => s.senderId === "whatsapp:" + phone && s.status === "ONLINE")) {
      return {valid:false, error:"Select an online WhatsApp sender owned by this Twilio account."};
    }
    return { valid: true };
  } catch (error: any) {
    if (error.code === 20003) {
      return { valid: false, error: "Invalid Account SID or Auth Token" };
    }
    return { valid: false, error: "Could not verify the WhatsApp sender. Check account permissions." };
  }
}

export async function configureWebhooks(
  client: ReturnType<typeof twilio>,
  phoneNumber: string,
  webhookBaseUrl: string
): Promise<{ configured: boolean; method: string; error?: string }> {
  const incomingUrl = `${webhookBaseUrl}/api/webhook/twilio/incoming`;
  const statusUrl = `${webhookBaseUrl}/api/webhook/twilio/status`;

  // WhatsApp webhooks in Twilio are configured SEPARATELY from SMS webhooks.
  // The Twilio REST API does not expose a way to set WhatsApp inbound URLs
  // programmatically via incomingPhoneNumbers or messaging services — those
  // endpoints update the SMS (smsUrl) webhook only, which does NOT apply to
  // WhatsApp messages. WhatsApp webhook configuration must be done manually:
  //   • Sandbox:          console.twilio.com → Messaging → Try it out → Send a WhatsApp message
  //   • Approved Senders: console.twilio.com → Messaging → Senders → WhatsApp Senders → [select sender] → Webhooks
  //
  // We intentionally do NOT attempt an auto-config so we never falsely report
  // success to the user (which led to the "webhooks configured automatically!"
  // message appearing even though WhatsApp webhooks remained unconfigured).
  console.log(`[Twilio Webhook Config] Auto-configuration skipped for WhatsApp.`);
  console.log(`[Twilio Webhook Config] Incoming URL the user must set manually: ${incomingUrl}`);
  console.log(`[Twilio Webhook Config] Status Callback URL the user must set manually: ${statusUrl}`);
  console.log(`[Twilio Webhook Config] Manual setup: Twilio Console → Messaging → Senders → WhatsApp Senders → Webhooks`);

  return {
    configured: false,
    method: 'manual',
    error: 'WhatsApp webhooks require manual configuration in the Twilio Console',
  };
}

export async function connectUserTwilio(
  userId: string,
  credentials: TwilioCredentials,
  webhookBaseUrl?: string
): Promise<{ success: boolean; error?: string; webhooksConfigured?: boolean }> {
  const validation = await validateTwilioCredentials(credentials);
  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  const encryptedAuthToken = encryptCredential(credentials.authToken);

  const phoneNumber = credentials.whatsappNumber.replace(/[^\d+]/g, "");
  const linked = await db.transaction(async tx => {
    // Same lock order and namespace as dedicated SMS setup.
    for (const key of ["owner:"+userId, "sender:"+phoneNumber]) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('sms'),hashtext(${key}))`);
    }
    const [other] = await tx.select({id:users.id}).from(users).where(and(
      eq(users.twilioConnected,true),eq(users.twilioWhatsappNumber,phoneNumber),sql`${users.id}<>${userId}`));
    const [secondary] = await tx.select({id:registeredPhones.id}).from(registeredPhones).where(and(
      eq(registeredPhones.phoneNumber,phoneNumber),sql`${registeredPhones.userId}<>${userId}`));
    const [sms] = await tx.select({id:channelSettings.id}).from(channelSettings).where(and(
      eq(channelSettings.channel,"sms"),eq(channelSettings.isConnected,true),
      sql`${channelSettings.userId}<>${userId} AND ${channelSettings.config}->>'sender'=${phoneNumber}`));
    if (other || secondary || sms) return false;
    const [updated] = await tx.update(users).set({
      twilioAccountSid: credentials.accountSid, twilioAuthToken: encryptedAuthToken,
      twilioWhatsappNumber: phoneNumber, twilioConnected: true,
    }).where(eq(users.id,userId)).returning({id:users.id});
    return Boolean(updated);
  });
  if (!linked) return {success:false,error:"Check the sender's workspace ownership."};

  // Try to auto-configure webhooks
  let webhooksConfigured = false;
  if (webhookBaseUrl) {
    try {
      const client = twilio(credentials.accountSid, credentials.authToken);
      const result = await configureWebhooks(client, phoneNumber, webhookBaseUrl);
      webhooksConfigured = result.configured;
    } catch (e) {
      console.warn('Configure WhatsApp webhooks manually in Twilio.');
    }
  }

  return { success: true, webhooksConfigured };
}

export async function disconnectUserTwilio(userId: string): Promise<void> {
  const user = await readTwilioProvider(userId);
  
  console.log('[disconnectUserTwilio] Starting disconnect for user:', userId, {
    currentProvider: user?.whatsappProvider,
    metaConnected: user?.metaConnected,
    twilioConnected: user?.twilioConnected,
  });
  
  // Determine the provider after disconnect:
  // - If Meta is connected, switch to it
  // - Otherwise, keep "twilio" as the default (but it won't be available)
  const newProvider = user?.metaConnected ? "meta" : "twilio";
  
  await storage.updateUser(userId, {
    twilioAccountSid: null,
    twilioAuthToken: null,
    twilioWhatsappNumber: null,
    twilioConnected: false,
    whatsappProvider: newProvider,
  });
  
  // Update channel settings to reflect connection state
  // WhatsApp is "connected" only if Meta is still connected after Twilio disconnect
  try {
    await storage.upsertChannelSetting(userId, 'whatsapp', {
      isConnected: user?.metaConnected || false,
    });
    console.log('[disconnectUserTwilio] Channel settings updated, isConnected:', user?.metaConnected || false);
  } catch (error) {
    console.error('[disconnectUserTwilio] Failed to update channel settings:', error);
  }
  
  console.log('[disconnectUserTwilio] Twilio disconnected successfully, new state:', {
    whatsappProvider: newProvider,
    metaConnected: user?.metaConnected || false,
    twilioConnected: false,
    whatsappIsConnected: user?.metaConnected || false,
  });
}

export function parseIncomingWebhook(body: any) {
  const numMedia = parseInt(body.NumMedia || "0", 10);
  let mediaUrl: string | undefined;
  let mediaContentType: string | undefined;
  if (numMedia > 0) {
    mediaUrl = body.MediaUrl0 || body["MediaUrl0"];
    mediaContentType = body.MediaContentType0 || body["MediaContentType0"];
  }
  return {
    from: body.From?.replace("whatsapp:", "") || "",
    to: body.To?.replace("whatsapp:", "") || "",
    body: body.Body || "",
    messageSid: body.MessageSid || "",
    accountSid: body.AccountSid || "",
    numMedia,
    mediaUrl,
    mediaContentType,
    profileName: body.ProfileName || "",
  };
}

export function parseStatusWebhook(body: any) {
  return {
    messageSid: body.MessageSid || "",
    status: body.MessageStatus as "sent" | "delivered" | "read" | "failed",
    to: body.To?.replace("whatsapp:", "") || "",
    accountSid: body.AccountSid || "",
  };
}

export async function findUserByTwilioCredentials(
  accountSid: string,
  twilioPhone: string, sms = false
): Promise<{ user: User; matchedPhone: string } | undefined> {
  const normalizedPhone = twilioPhone.replace(/[^\d+]/g, "");

  if (!accountSid || !normalizedPhone) return undefined;
  const candidates = await db.select().from(users).where(and(eq(users.twilioConnected, true), eq(users.twilioAccountSid, accountSid)));
  const secondary = await db.select().from(registeredPhones).where(eq(registeredPhones.phoneNumber, normalizedPhone));
  const owners = candidates.filter(u => u.twilioWhatsappNumber === normalizedPhone || secondary.some(p => p.userId === u.id));
  if(sms)return (await import("./smsRouting")).smsRoute(accountSid,normalizedPhone,owners);
  return owners.length === 1 ? {user: owners[0], matchedPhone: normalizedPhone} : undefined;
}

export function authenticatedTwilio(req: import("express").Request, user: User) {
  if (!user.twilioAuthToken || !user.twilioConnected || !req.body.MessageSid || req.body.AccountSid !== user.twilioAccountSid) return false;
  const token = decryptCredential(user.twilioAuthToken);
  return validTwilioForm(getAppOrigin(), req.originalUrl, req.body, req.get("x-twilio-signature") || "", token);
}

/**
 * Non–phone values stored in `chats.whatsapp_phone` for legacy workflow dual-write
 * (e.g. Calendly). Prefix is never digits-only, so it cannot collide with Twilio’s
 * normalized numeric `whatsappPhone` keys.
 */
export const LEGACY_CHAT_CALENDLY_PREFIX = "calendly:" as const;

export function isLegacyCalendlyWorkflowChat(whatsappPhone: string | null | undefined): boolean {
  return !!whatsappPhone && whatsappPhone.startsWith(LEGACY_CHAT_CALENDLY_PREFIX);
}

/** Storage key for `chats.whatsapp_phone` — pass already-normalized email. */
export function legacyCalendlyChatStorageKey(normalizedEmail: string): string {
  return `${LEGACY_CHAT_CALENDLY_PREFIX}${normalizedEmail.trim().toLowerCase()}`;
}

/** Legacy `chats` row for workflow triggers — same table as WhatsApp, distinct key namespace. */
export async function findOrCreateLegacyCalendlyWorkflowChat(
  userId: string,
  normalizedEmail: string,
  name: string
): Promise<Chat> {
  return findOrCreateChatByPhone(userId, legacyCalendlyChatStorageKey(normalizedEmail), name);
}

export async function findOrCreateChatByPhone(
  userId: string,
  phone: string,
  name: string
): Promise<Chat> {
  const existing = await db.select().from(chats).where(
    and(eq(chats.userId, userId), eq(chats.whatsappPhone, phone))
  );

  if (existing[0]) {
    return existing[0];
  }

  const initials = name.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2);
  const colors = ["#22c55e", "#3b82f6", "#8b5cf6", "#f59e0b", "#ef4444"];
  const color = colors[Math.floor(Math.random() * colors.length)];

  const result = await db.insert(chats).values({
    userId,
    name: name || phone,
    avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(name || phone)}&background=${color.slice(1)}&color=fff`,
    whatsappPhone: phone,
    lastMessage: "",
    time: new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
    messages: [],
  }).returning();

  return result[0];
}
