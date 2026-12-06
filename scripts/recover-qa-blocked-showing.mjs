const workspace = "2f863f66-7e8f-4bff-80f9-87905ddd97ac";
const contact = "532eccfa-0c0f-47af-901c-d0ec7934ba53";
const conversation = "71294251-bef8-4a79-93d6-abca14ddbc8d";
const flyer = "sheet-e92oqhfxyr1qog04baznoqh0w8m33iag98ywu7vgikg";

/** Runs inside the existing QA bootstrap transaction. Never changes inbound, job, or message state. */
export async function recoverQaBlockedShowing(client) {
  const args = [workspace, contact, conversation, flyer];
  const { rows: jobs } = await client.query(`
    SELECT m.id AS inbound_id, j.id AS job_id, j.status, j.last_error AS outcome,
      a.state AS attempt_state, a.result->>'errorCode' AS attempt_error,
      (SELECT count(*)::int FROM messages o WHERE o.user_id = m.user_id AND o.contact_id = m.contact_id
        AND o.conversation_id = m.conversation_id AND o.direction = 'outbound'
        AND o.generation_meta->>'inboundMessageId' = m.id) AS outbound_rows
    FROM messages m
    LEFT JOIN automation_timer_jobs j ON j.user_id = m.user_id AND j.kind = 'rge_whatsapp_ai_reply'
      AND j.payload->>'messageId' = m.id
    LEFT JOIN inbox_send_attempts a ON a.workspace_id = m.user_id AND a.contact_id = m.contact_id
      AND a.conversation_id = m.conversation_id AND a.id = 'rge_whatsapp_ai_reply:' || m.user_id || ':' || m.id
    WHERE m.user_id = $1 AND m.contact_id = $2 AND m.conversation_id = $3 AND m.direction = 'inbound'
      AND m.created_at >= timestamp '2026-12-06 04:36:00' AND m.created_at < timestamp '2026-12-06 04:37:00'
      AND strpos(m.content, $4) > 0
  `, args);
  const { rows: repaired } = await client.query(`
    UPDATE inbox_send_attempts a SET state = 'failed', updated_at = now(),
      result = jsonb_build_object('success', false, 'error', 'rge_qa_recipient_blocked', 'messageId', o.id)
    FROM messages o, messages m
    WHERE a.workspace_id = $1 AND a.contact_id = $2 AND a.conversation_id = $3 AND a.actor_id IS NULL
      AND a.state = 'unknown' AND a.result->>'errorCode' = 'delivery_unknown'
      AND o.user_id = a.workspace_id AND o.contact_id = a.contact_id AND o.conversation_id = a.conversation_id
      AND o.direction = 'outbound' AND o.status = 'failed' AND o.external_message_id IS NULL
      AND o.error_message = 'rge_qa_recipient_blocked' AND o.generation_meta->>'source' = 'rge_whatsapp_ai_reply'
      AND m.user_id = a.workspace_id AND m.contact_id = a.contact_id AND m.conversation_id = a.conversation_id
      AND m.direction = 'inbound' AND m.id = o.generation_meta->>'inboundMessageId'
      AND a.id = 'rge_whatsapp_ai_reply:' || m.user_id || ':' || m.id AND strpos(m.content, $4) > 0
      AND NOT EXISTS (
        SELECT 1 FROM messages accepted WHERE accepted.user_id = a.workspace_id AND accepted.contact_id = a.contact_id
          AND accepted.conversation_id = a.conversation_id AND accepted.direction = 'outbound'
          AND accepted.generation_meta->>'inboundMessageId' = m.id
          AND (accepted.status IS DISTINCT FROM 'failed' OR accepted.external_message_id IS NOT NULL)
      )
    RETURNING a.id
  `, args);
  return { jobs, definitively_blocked_attempts_reclassified: repaired.length };
}
