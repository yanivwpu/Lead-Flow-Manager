import { sql } from "drizzle-orm";
import { db } from "../drizzle/db";
import { contactHasDoNotContact } from "./automationSendGuard";
import { storage } from "./storage";
import { persistVerifiedShowingQualification } from "./verifiedShowingQualification";

const workspaceId = "2f863f66-7e8f-4bff-80f9-87905ddd97ac";
const contactId = "532eccfa-0c0f-47af-901c-d0ec7934ba53";
const conversationId = "71294251-bef8-4a79-93d6-abca14ddbc8d";

// Backfill the accepted live QA showing only. No worker jobs or messages are replayed.
export async function backfillQaShowingQualification() {
  const contact = await storage.getContact(contactId);
  if (!contact || contact.userId !== workspaceId || contactHasDoNotContact(contact).blocked) return { outcome: "ineligible" };
  const settings = await storage.getAiSettings(workspaceId);
  return db.transaction(async tx => {
    const { rows } = await tx.execute<{ inbound_id: string }>(sql`
      SELECT e.event_data->>'inboundMessageId' AS inbound_id
      FROM activity_events e JOIN messages o ON o.user_id = e.user_id AND o.contact_id = e.contact_id
        AND o.conversation_id = e.conversation_id AND o.direction = 'outbound'
        AND o.status IN ('sent', 'delivered', 'read') AND o.external_message_id IS NOT NULL
        AND o.generation_meta->>'inboundMessageId' = e.event_data->>'inboundMessageId'
        AND o.generation_meta #>> '{propertyShowing,publicFlyer,id}' = e.event_data->>'selectedPropertyId'
      JOIN contacts c ON c.id = e.contact_id AND c.user_id = e.user_id
      WHERE e.user_id = ${workspaceId} AND e.contact_id = ${contactId} AND e.conversation_id = ${conversationId}
        AND e.event_data->>'kind' = 'rge_property_response' AND e.event_data->>'showingInterest' = 'true'
        AND c.source_details->'verifiedShowingQualification' IS NULL
      ORDER BY e.created_at DESC LIMIT 1
    `);
    if (!rows[0]?.inbound_id) return { outcome: "already_classified_or_no_accepted_showing" };
    await persistVerifiedShowingQualification(tx, workspaceId, contactId, conversationId, rows[0].inbound_id, settings);
    const result = await tx.execute<{ tag: string; pipeline_stage: string; lead_score: number | null }>(sql`
      SELECT tag, pipeline_stage, lead_score FROM contacts WHERE id = ${contactId} AND user_id = ${workspaceId}
    `);
    return { outcome: "checked", ...result.rows[0] };
  });
}
