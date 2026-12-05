import { sql } from "drizzle-orm";
import type { parseInboxRowCursor } from "@shared/inboxConversationRows";

type Cursor = ReturnType<typeof parseInboxRowCursor>;

/**
 * Seek over the same recent contact window as the legacy Inbox. The caller
 * checks candidates with the canonical row builder, which owns outreach
 * visibility and row enrichment. Select identifiers and order keys only.
 */
export function inboxRecentRowKeysSql(workspaceId: string, assignedTo: string | undefined, after: Cursor, limit: number) {
  const seek = after ? sql`WHERE sort_ms < ${after.time} OR (sort_ms = ${after.time} AND row_id COLLATE "C" > ${after.id})` : sql``;
  return sql`
    WITH recent_contacts AS (
      SELECT id FROM contacts
      WHERE user_id = ${workspaceId}
        ${assignedTo ? sql`AND assigned_to = ${assignedTo}` : sql``}
      ORDER BY updated_at DESC, id COLLATE "C" DESC
      LIMIT 100
    ), thread_keys AS (
      SELECT v.id AS row_id, c.id AS contact_id, lower(v.channel) AS channel,
        coalesce(floor(extract(epoch FROM v.last_message_at) * 1000)::bigint, 0) AS sort_ms
      FROM recent_contacts c
      JOIN conversations v ON v.contact_id = c.id AND v.user_id = ${workspaceId}
    ), newest_chat AS (
      SELECT DISTINCT ON (contact_id) row_id, contact_id, sort_ms
      FROM thread_keys WHERE channel <> 'email'
      ORDER BY contact_id, sort_ms DESC, row_id COLLATE "C" DESC
    ), candidates AS (
      SELECT row_id, contact_id, sort_ms FROM thread_keys WHERE channel = 'email'
      UNION ALL SELECT row_id, contact_id, sort_ms FROM newest_chat
      UNION ALL SELECT c.id, c.id, 0
        FROM recent_contacts c WHERE NOT EXISTS (
          SELECT 1 FROM thread_keys v WHERE v.contact_id = c.id
        )
    )
    SELECT row_id AS "id", contact_id AS "contactId", sort_ms AS "time" FROM candidates
    ${seek}
    ORDER BY sort_ms DESC, row_id COLLATE "C" ASC
    LIMIT ${limit}
  `;
}
