import { mayReconnectMailbox } from "./reconnect";
import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import {
  emailMailboxes,
  emailOauthStates,
  emailMessageDetails,
  type EmailMailbox,
  type InsertEmailMailbox,
  type InsertEmailMessageDetail,
} from "@shared/schema";
import type { EmailSyncStatus, NormalizedEmailAttachmentMeta } from "@shared/emailChannel";
import { db } from "../../drizzle/db";

export async function getPrimaryEmailMailbox(workspaceUserId: string): Promise<EmailMailbox | undefined> {
  const rows = await db
    .select()
    .from(emailMailboxes)
    .where(eq(emailMailboxes.workspaceUserId, workspaceUserId))
    .orderBy(desc(emailMailboxes.isPrimary), desc(emailMailboxes.createdAt))
    .limit(1);
  return rows[0];
}

export async function getEmailMailboxById(id: string): Promise<EmailMailbox | undefined> {
  const rows = await db.select().from(emailMailboxes).where(eq(emailMailboxes.id, id)).limit(1);
  return rows[0];
}

export async function listEmailMailboxes(workspaceUserId: string): Promise<EmailMailbox[]> {
  return db
    .select()
    .from(emailMailboxes)
    .where(eq(emailMailboxes.workspaceUserId, workspaceUserId))
    .orderBy(desc(emailMailboxes.isPrimary), desc(emailMailboxes.createdAt));
}

export async function countEmailMailboxes(workspaceUserId: string): Promise<number> {
  const [row] = await db
    .select({ c: sql<number>`count(*)::int` })
    .from(emailMailboxes)
    .where(eq(emailMailboxes.workspaceUserId, workspaceUserId));
  return Number(row?.c ?? 0);
}

export async function insertEmailMailbox(row: InsertEmailMailbox, expectedId?: string): Promise<EmailMailbox> {
  return db.transaction(async tx=>{
    const email=row.emailAddress.trim().toLowerCase();
    const keys=["owner:"+row.workspaceUserId,"mail:"+email];
    if(row.providerAccountId)keys.push("provider:"+row.providerAccountId);
    for(const key of keys.sort())await tx.execute(sql`select pg_advisory_xact_lock(hashtext('mailbox'),hashtext(${key}))`);
    const matches=await tx.select().from(emailMailboxes).where(or(
      eq(emailMailboxes.workspaceUserId,row.workspaceUserId),
      sql`lower(${emailMailboxes.emailAddress})=${email}`,
      row.providerAccountId?eq(emailMailboxes.providerAccountId,row.providerAccountId):undefined
    )).limit(2).for("update");
    if (expectedId || matches.length) {
      if (!mayReconnectMailbox(expectedId, matches, row)) throw Error("Mailbox already connected");
      const [renewed] = await tx.update(emailMailboxes).set({
        accessTokenEncrypted: row.accessTokenEncrypted,
        refreshTokenEncrypted: row.refreshTokenEncrypted,
        tokenExpiresAt: row.tokenExpiresAt,
        scopes: row.scopes,
        syncStatus: "connected",
        syncError: null,
        gmailWatchExpiration: null,
      }).where(eq(emailMailboxes.id, matches[0].id)).returning();
      return renewed;
    }
    const [created]=await tx.insert(emailMailboxes).values(row).returning();
    return created;
  });
}

export async function updateEmailMailbox(
  id: string,
  patch: Partial<InsertEmailMailbox>,
): Promise<EmailMailbox | undefined> {
  const [updated] = await db
    .update(emailMailboxes)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(emailMailboxes.id, id))
    .returning();
  return updated;
}

export async function deleteEmailMailbox(id: string): Promise<void> {
  await db.delete(emailMailboxes).where(eq(emailMailboxes.id, id));
}

export async function setMailboxSyncStatus(
  id: string,
  status: EmailSyncStatus,
  extra?: { syncError?: string | null; lastSyncAt?: Date; syncCursor?: string | null },
): Promise<void> {
  await updateEmailMailbox(id, {
    syncStatus: status,
    syncError: extra?.syncError ?? null,
    ...(extra?.lastSyncAt ? { lastSyncAt: extra.lastSyncAt } : {}),
    ...(extra?.syncCursor !== undefined ? { syncCursor: extra.syncCursor } : {}),
  });
}

/**
 * Monotonic syncCursor advance — never moves the live history baseline backward.
 * Bootstrap must use this (or omit cursor writes) so it cannot rewind incremental sync.
 */
export async function advanceMailboxSyncCursor(params: {
  mailboxId: string;
  candidateHistoryId: string | null | undefined;
  source: string;
}): Promise<{
  previous: string | null;
  next: string | null;
  advanced: boolean;
  regressionPrevented: boolean;
}> {
  const { preferNewerHistoryId, logGmailSyncTriggerEvent } = await import("./gmailPushConfig");
  const candidate = params.candidateHistoryId ? String(params.candidateHistoryId).trim() : "";
  if (!candidate) {
    const row = await getEmailMailboxById(params.mailboxId);
    return {
      previous: row?.syncCursor ?? null,
      next: row?.syncCursor ?? null,
      advanced: false,
      regressionPrevented: false,
    };
  }

  const before = await getEmailMailboxById(params.mailboxId);
  const previous = before?.syncCursor ?? null;
  const preferred = preferNewerHistoryId(previous, candidate);
  const regressionPrevented = Boolean(
    previous && preferred === previous && candidate !== previous,
  );

  if (preferred == null || preferred === previous) {
    if (regressionPrevented) {
      logGmailSyncTriggerEvent("cursor_regression_prevented", {
        mailboxId: params.mailboxId,
        source: params.source,
        previousCursor: previous,
        candidateHistoryId: candidate,
      });
      console.log(
        JSON.stringify({
          tag: "[EmailSync]",
          event: "cursor_regression_prevented",
          mailboxId: params.mailboxId,
          source: params.source,
          previousCursor: previous,
          candidateHistoryId: candidate,
        }),
      );
    }
    return { previous, next: previous, advanced: false, regressionPrevented };
  }

  // Atomic numeric advance — concurrent writers cannot rewind.
  await db.execute(sql`
    UPDATE email_mailboxes
    SET
      sync_cursor = CASE
        WHEN sync_cursor IS NULL THEN ${preferred}
        WHEN ${preferred} ~ '^[0-9]+$' AND sync_cursor ~ '^[0-9]+$'
          AND (${preferred})::numeric > (sync_cursor)::numeric
          THEN ${preferred}
        WHEN sync_cursor !~ '^[0-9]+$' THEN ${preferred}
        ELSE sync_cursor
      END,
      updated_at = now()
    WHERE id = ${params.mailboxId}
  `);

  const after = await getEmailMailboxById(params.mailboxId);
  const next = after?.syncCursor ?? null;
  const advanced = next != null && next !== previous;
  if (advanced) {
    console.log(
      JSON.stringify({
        tag: "[EmailSync]",
        event: "cursor_advanced",
        mailboxId: params.mailboxId,
        source: params.source,
        previousCursor: previous,
        nextCursor: next,
      }),
    );
  } else if (previous && candidate !== previous) {
    logGmailSyncTriggerEvent("cursor_regression_prevented", {
      mailboxId: params.mailboxId,
      source: params.source,
      previousCursor: previous,
      candidateHistoryId: candidate,
    });
  }
  return {
    previous,
    next,
    advanced,
    regressionPrevented: !advanced && Boolean(previous && candidate !== previous),
  };
}

export async function saveOauthState(params: {
  state: string;
  workspaceUserId: string;
  connectedByUserId: string;
  codeVerifier?: string | null;
  redirectUri: string;
  expiresAt: Date;
}): Promise<void> {
  await db.insert(emailOauthStates).values({
    state: params.state,
    workspaceUserId: params.workspaceUserId,
    connectedByUserId: params.connectedByUserId,
    codeVerifier: params.codeVerifier ?? null,
    redirectUri: params.redirectUri,
    expiresAt: params.expiresAt,
  });
}

export async function consumeOauthState(state: string) {
  if (state.includes(":")) return null;
  const [row] = await db.delete(emailOauthStates).where(eq(emailOauthStates.state, state)).returning();
  if (!row) return null;
  if (row.expiresAt.getTime() < Date.now()) return null;
  return row;
}

export async function purgeExpiredOauthStates(): Promise<void> {
  await db.delete(emailOauthStates).where(lt(emailOauthStates.expiresAt, new Date()));
}

export async function insertEmailMessageDetail(row: InsertEmailMessageDetail): Promise<void> {
  await db.insert(emailMessageDetails).values(row).onConflictDoNothing();
}

export async function updateEmailAttachmentMetadata(
  messageId: string,
  attachments: NormalizedEmailAttachmentMeta[],
  headers: Record<string, string>,
): Promise<void> {
  await db.update(emailMessageDetails).set({
    hasAttachments: attachments.length > 0,
    attachmentMetadata: attachments,
    selectedHeaders: sql`coalesce(${emailMessageDetails.selectedHeaders}, '{}'::jsonb) || ${JSON.stringify(headers)}::jsonb`,
  }).where(eq(emailMessageDetails.messageId, messageId));
}

/** Atomic counter update so a manual completion cannot overwrite a marketing reservation. */
export async function incrementEmailSendCounters(mailboxId: string, day: string, hour: string): Promise<void> {
  await db.update(emailMailboxes).set({
    messagesSentToday: sql`CASE WHEN ${emailMailboxes.sendCountDayKey}=${day} THEN COALESCE(${emailMailboxes.messagesSentToday},0)+1 ELSE 1 END`,
    messagesSentHour: sql`CASE WHEN ${emailMailboxes.sendCountHourKey}=${hour} THEN COALESCE(${emailMailboxes.messagesSentHour},0)+1 ELSE 1 END`,
    sendCountDayKey: day, sendCountHourKey: hour,
  }).where(eq(emailMailboxes.id, mailboxId));
}

/** Persist the exact server-generated marketing bodies used at provider dispatch. */
export async function updateEmailMessageBodies(messageId: string, textBody: string, htmlBody: string | null): Promise<void> {
  await db.update(emailMessageDetails).set({ textBody, htmlBody }).where(eq(emailMessageDetails.messageId, messageId));
}

export async function getEmailMessageDetail(messageId: string) {
  const rows = await db
    .select()
    .from(emailMessageDetails)
    .where(eq(emailMessageDetails.messageId, messageId))
    .limit(1);
  return rows[0];
}

export async function getEmailFromAddressesByMessageIds(
  messageIds: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(messageIds.filter(Boolean))];
  if (ids.length === 0) return out;
  const rows = await db
    .select({
      messageId: emailMessageDetails.messageId,
      fromAddress: emailMessageDetails.fromAddress,
    })
    .from(emailMessageDetails)
    .where(inArray(emailMessageDetails.messageId, ids));
  for (const row of rows) {
    if (row.fromAddress) out.set(row.messageId, row.fromAddress);
  }
  return out;
}

/** Idempotent patch for on-read website-form classification (no body rewrite). */
export async function patchEmailMessageDetailSource(
  messageId: string,
  patch: {
    sourceType: string;
    sourceMetadata: Record<string, unknown>;
    replyToName?: string | null;
  },
): Promise<void> {
  await db
    .update(emailMessageDetails)
    .set({
      sourceType: patch.sourceType,
      sourceMetadata: patch.sourceMetadata,
      ...(patch.replyToName !== undefined ? { replyToName: patch.replyToName } : {}),
    })
    .where(eq(emailMessageDetails.messageId, messageId));
}

export async function listConnectedMailboxesForPoll(limit = 50): Promise<EmailMailbox[]> {
  return db
    .select()
    .from(emailMailboxes)
    .where(
      and(
        eq(emailMailboxes.provider, "gmail"),
        sql`${emailMailboxes.syncStatus} IN ('connected', 'syncing', 'error')`,
      ),
    )
    .orderBy(emailMailboxes.lastSyncAt)
    .limit(limit);
}

/** Resolve Gmail mailbox by normalized email address (push notifications). */
export async function findActiveGmailMailboxByEmail(
  emailAddress: string,
): Promise<EmailMailbox | undefined> {
  const norm = String(emailAddress || "")
    .trim()
    .toLowerCase();
  if (!norm || !norm.includes("@")) return undefined;
  const rows = await db
    .select()
    .from(emailMailboxes)
    .where(
      and(
        eq(emailMailboxes.provider, "gmail"),
        sql`lower(${emailMailboxes.emailAddress}) = ${norm}`,
        sql`${emailMailboxes.syncStatus} IN ('connected', 'syncing', 'error')`,
      ),
    )
    .orderBy(desc(emailMailboxes.isPrimary), desc(emailMailboxes.updatedAt))
    .limit(2);
  return rows.length===1 ? rows[0] : undefined;
}

export async function listGmailMailboxesForWatchRenewal(limit = 100): Promise<EmailMailbox[]> {
  return db
    .select()
    .from(emailMailboxes)
    .where(
      and(
        eq(emailMailboxes.provider, "gmail"),
        sql`${emailMailboxes.syncStatus} IN ('connected', 'syncing', 'error')`,
      ),
    )
    .orderBy(emailMailboxes.gmailWatchExpiration)
    .limit(limit);
}

/**
 * Mark mailbox dirty for coalesced sync. Optionally records observed remote historyId
 * without moving syncCursor (never moves cursor backward).
 */
export async function markMailboxSyncPending(params: {
  mailboxId: string;
  observedHistoryId?: string | null;
  notificationAt?: Date;
}): Promise<void> {
  const observed = params.observedHistoryId ? String(params.observedHistoryId) : null;
  if (observed) {
    await db.execute(sql`
      UPDATE email_mailboxes
      SET
        sync_pending = true,
        gmail_watch_last_notification_at = ${params.notificationAt ?? new Date()},
        observed_remote_history_id = CASE
          WHEN observed_remote_history_id IS NULL THEN ${observed}
          WHEN ${observed} ~ '^[0-9]+$' AND observed_remote_history_id ~ '^[0-9]+$'
            AND (${observed})::numeric > (observed_remote_history_id)::numeric
            THEN ${observed}
          WHEN observed_remote_history_id !~ '^[0-9]+$' THEN ${observed}
          ELSE observed_remote_history_id
        END,
        updated_at = now()
      WHERE id = ${params.mailboxId}
    `);
  } else {
    await updateEmailMailbox(params.mailboxId, {
      syncPending: true,
      ...(params.notificationAt
        ? { gmailWatchLastNotificationAt: params.notificationAt }
        : {}),
    });
  }
}

/** Extend an existing lock lease for the same owner. */
export async function extendMailboxSyncLock(params: {
  mailboxId: string;
  owner: string;
  leaseMs: number;
}): Promise<boolean> {
  const until = new Date(Date.now() + params.leaseMs);
  const rows = await db
    .update(emailMailboxes)
    .set({
      syncLockUntil: until,
      syncLockOwner: params.owner,
      updatedAt: new Date(),
    })
    .where(
      and(eq(emailMailboxes.id, params.mailboxId), eq(emailMailboxes.syncLockOwner, params.owner)),
    )
    .returning({ id: emailMailboxes.id });
  return rows.length > 0;
}

export async function tryAcquireMailboxSyncLock(params: {
  mailboxId: string;
  owner: string;
  leaseMs: number;
}): Promise<boolean> {
  const until = new Date(Date.now() + params.leaseMs);
  const now = new Date();
  const rows = await db
    .update(emailMailboxes)
    .set({
      syncLockUntil: until,
      syncLockOwner: params.owner,
      updatedAt: now,
    })
    .where(
      and(
        eq(emailMailboxes.id, params.mailboxId),
        or(isNull(emailMailboxes.syncLockUntil), lt(emailMailboxes.syncLockUntil, now)),
      ),
    )
    .returning({ id: emailMailboxes.id });
  return rows.length > 0;
}

export async function releaseMailboxSyncLock(params: {
  mailboxId: string;
  owner: string;
  clearPending?: boolean;
}): Promise<boolean> {
  const patch: Partial<InsertEmailMailbox> = {
    syncLockUntil: null,
    syncLockOwner: null,
  };
  if (params.clearPending) patch.syncPending = false;
  const rows = await db
    .update(emailMailboxes)
    .set({ ...patch, updatedAt: new Date() })
    .where(
      and(eq(emailMailboxes.id, params.mailboxId), eq(emailMailboxes.syncLockOwner, params.owner)),
    )
    .returning({ id: emailMailboxes.id });
  return rows.length > 0;
}

export async function clearMailboxSyncPendingIfOwner(params: {
  mailboxId: string;
  owner: string;
}): Promise<void> {
  await db
    .update(emailMailboxes)
    .set({ syncPending: false, updatedAt: new Date() })
    .where(
      and(eq(emailMailboxes.id, params.mailboxId), eq(emailMailboxes.syncLockOwner, params.owner)),
    );
}

export async function isMailboxSyncPending(mailboxId: string): Promise<boolean> {
  const m = await getEmailMailboxById(mailboxId);
  return Boolean(m?.syncPending);
}
