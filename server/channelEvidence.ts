import { sql } from "drizzle-orm";
import { db } from "../drizzle/db";
// Historical activity belongs to a workspace/channel, not necessarily its current account.
// Never use activity alone as authorization or connection proof.
export async function channelActivity(owner: string) {
  const result = await db.execute(sql`
 SELECT c.channel,
 max(m.created_at) FILTER (WHERE m.direction='inbound') AS "lastIncomingAt",
 max(m.sent_at) FILTER (WHERE m.direction='outbound' AND m.external_message_id IS NOT NULL AND m.external_message_id NOT LIKE 'sim!_%' ESCAPE '!' AND c.channel IN ('facebook','instagram','whatsapp','telegram','sms','email')) AS "lastAcceptedAt",
 max(m.delivered_at) FILTER (WHERE m.direction='outbound' AND m.status IN ('delivered','read')) AS "lastDeliveredAt"
 FROM messages m JOIN conversations c ON c.id=m.conversation_id AND c.user_id=m.user_id
 WHERE m.user_id=${owner} GROUP BY c.channel`);
  return new Map(
    result.rows.map(({ channel, ...times }) => [String(channel), times]),
  );
}
