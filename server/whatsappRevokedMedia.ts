import { and, eq, sql } from "drizzle-orm";
import { db } from "../drizzle/db";
import { automationTimerJobs, messages, type AutomationTimerJob, type Message } from "@shared/schema";
import { WHATSAPP_REVOKED } from "@shared/whatsappRevocation";
import { deleteOwnedStoredMedia } from "./mediaStorageService";

export const WHATSAPP_MEDIA_PURGE_JOB = "whatsapp_revoked_media_purge";

function isOwnedWhatsAppUploadKey(userId: string, key: string): boolean {
  const tenantPrefix = `media/${userId}/`;
  return key.startsWith(tenantPrefix) &&
    /^(?:web-upload|whatsapp)\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.[a-z0-9]+$/i.test(key.slice(tenantPrefix.length));
}

export function whatsAppRevokedMediaKeys(original: Message): string[] {
  const publicBase = process.env.CLOUDFLARE_R2_PUBLIC_URL?.replace(/\/$/, "");
  const keys = [original.mediaStorageKey];
  if (publicBase) {
    for (const url of [original.mediaUrl, original.mediaThumbnail]) {
      if (url?.startsWith(`${publicBase}/`)) keys.push(url.slice(publicBase.length + 1).split(/[?#]/, 1)[0]);
    }
  }
  // Legacy/global paths and provider URLs lack reliable ownership metadata.
  return [...new Set(keys.filter((key): key is string => !!key && isOwnedWhatsAppUploadKey(original.userId, key)))];
}

export async function purgeWhatsAppUploadKeys(
  userId: string,
  keys: readonly string[],
  deleteObject = deleteOwnedStoredMedia,
): Promise<void> {
  for (const key of keys) {
    if (!isOwnedWhatsAppUploadKey(userId, key)) throw new Error("invalid_owned_media_key");
    // Check globally so a legacy cross-workspace reference also preserves the asset.
    // Compare paths without origins or queries so CDN aliases do not hide reuse.
    const result = await db.execute(sql`
      SELECT 1 WHERE EXISTS (
        SELECT 1 FROM messages
        WHERE error_code IS DISTINCT FROM 'revoked' AND (
          media_storage_key = ${key}
          OR right(split_part(split_part(media_url, '?', 1), '#', 1), length(${key}) + 1) = '/' || ${key}
          OR right(split_part(split_part(media_thumbnail, '?', 1), '#', 1), length(${key}) + 1) = '/' || ${key}
          OR strpos(template_variables::text, ${key}) > 0
        )
      ) OR EXISTS (
        SELECT 1 FROM workspace_marketing_assets
        WHERE media_storage_key = ${key} OR strpos(media_url, ${key}) > 0
      ) OR EXISTS (
        SELECT 1 FROM template_carousel_media_defaults WHERE strpos(card_media::text, ${key}) > 0
      ) OR EXISTS (
        SELECT 1 FROM catalog_media WHERE strpos(url, ${key}) > 0
      )
    `);
    if (result.rows.length > 0) continue;
    if (!await deleteObject({ userId, mediaStorageKey: key })) throw new Error("owned_media_purge_failed");
  }
}

export async function processWhatsAppRevokedMediaJob(job: AutomationTimerJob): Promise<void> {
  const payload = job.payload as { messageId?: string; keys?: string[] };
  const [message] = payload.messageId ? await db.select({ id: messages.id })
    .from(messages).where(and(eq(messages.id, payload.messageId),
      eq(messages.userId, job.userId), eq(messages.errorCode, WHATSAPP_REVOKED))) : [];
  if (message && payload.keys?.length) {
    try {
      await purgeWhatsAppUploadKeys(job.userId, payload.keys);
    } catch {
      // The timer worker records its exception text. Keep storage keys out of it.
      throw new Error("owned_media_purge_failed");
    }
  }

  await db.update(automationTimerJobs)
    .set({ status: "completed", lockedAt: null, lastError: null, payload: {} })
    .where(and(eq(automationTimerJobs.id, job.id), eq(automationTimerJobs.userId, job.userId)));
}
