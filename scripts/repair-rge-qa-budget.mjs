// One contact in the dedicated QA database. Invoked only after the existing QA bootstrap guard.
const workspace = "2f863f66-7e8f-4bff-80f9-87905ddd97ac";
const contact = "fdba0aa7-4774-4668-8817-545765a55407";
const conversation = "dad602ba-ffdc-4114-9464-2e912063c7fa";
const evidenceMessage = "28a28193-b0fb-4bde-8ca3-3799b5bc2c6e";
const deliveryMessage = "e3d316bd-3929-447a-93a1-1b3d4e2d951c";
const firstReaction = "4baa2315-5abb-4a25-a6f5-1c2a95860b91";
const retry = "c444b047-9b14-4504-bda3-9a28e29dd542";
const marker = "rge-qa-446-budget-repair:" + contact;

export async function repairRgeQaBudget(client) {
  const { rows: seen } = await client.query("SELECT 1 FROM activity_events WHERE id = $1 AND user_id = $2", [marker, workspace]);
  if (seen.length) return { outcome: "already_applied" };
  const { rows: [record] } = await client.query(
    `SELECT c.buyer_preference_profile AS profile, v.ai_control, e.content, e.created_at
       FROM contacts c
       JOIN conversations v ON v.id = $3 AND v.contact_id = c.id AND v.user_id = c.user_id AND v.channel = 'whatsapp'
       JOIN messages e ON e.id = $4 AND e.conversation_id = v.id AND e.contact_id = c.id AND e.user_id = c.user_id
        AND e.direction = 'inbound' AND (e.generated_by IS NULL OR e.generated_by = 'human')
      WHERE c.id = $2 AND c.user_id = $1 FOR UPDATE OF c`,
    [workspace, contact, conversation, evidenceMessage]);
  if (!record) return { outcome: "evidence_missing" };
  const evidence = /budget is (\$850,000 US),? or up to (\$900,000 US) (if the house has a pool)\b/i.exec(record.content ?? "");
  const p = record.profile;
  const conditional = p?.conditionalBudgets?.value?.find(b => b.maximum === 900000 &&
    b.condition?.toLowerCase() === "if the house has a pool" && (!b.currency || b.currency === "USD"));
  const { rows: [sheet] } = await client.query(
    `SELECT count(*)::int AS stored,
      count(*) FILTER (WHERE status = 'active' AND listing_details->'sheets'->>'publicShare' = 'true')::int AS shareable
      FROM inventory_listings WHERE user_id = $1 AND provider = 'google_sheets'`, [workspace]);
  const { rows: [sequence] } = await client.query(
    `SELECT count(*) FILTER (WHERE m.id = $5 AND m.status IN ('delivered','read')
               AND CASE WHEN jsonb_typeof(m.generation_meta->'listingIds') = 'array'
                 THEN jsonb_array_length(m.generation_meta->'listingIds') END = 3)::int AS delivered,
            max(m.generation_meta->>'propertyEpoch') FILTER (WHERE m.id = $5) AS batch_epoch,
            count(*) FILTER (WHERE m.generation_meta->>'source' = 'rge_property_follow_up'
               AND m.generation_meta->>'deliveredMessageId' = $5 AND m.status IN ('sent','delivered','read'))::int AS follow_up,
            round(extract(epoch FROM (max(m.created_at) FILTER (WHERE m.id = $7)
               - max(m.created_at) FILTER (WHERE m.id = $5))) / 60)::int AS batch_age_minutes,
            max(j.last_error) FILTER (WHERE m.id = $6) AS first_reason,
            max(j.last_error) FILTER (WHERE m.id = $7) AS retry_reason
       FROM messages m LEFT JOIN automation_timer_jobs j ON j.user_id = m.user_id
        AND j.dedup_key = 'rge_whatsapp_ai_reply:' || m.user_id || ':' || m.id
      WHERE m.user_id = $1 AND m.contact_id = $2 AND m.conversation_id = $3
        AND (m.id IN ($4,$5,$6,$7) OR m.generation_meta->>'deliveredMessageId' = $5)`,
    [workspace, contact, conversation, evidenceMessage, deliveryMessage, firstReaction, retry]);
  const observed = { base: p?.priceMax?.value, pool: p?.pool?.value, sheets: sheet.stored,
    shareable: sheet.shareable, ...sequence, currentEpoch: record.ai_control?.generationEpoch ?? 0 };
  if (!evidence || !conditional || p?.transactionIntent?.value !== "buy" || sequence.delivered !== 1 ||
      sequence.follow_up !== 1 || sequence.first_reason !== "action_invalid_output" || sequence.retry_reason !== "unverified_intent") {
    return { outcome: "evidence_changed", ...observed };
  }
  if (p.priceMax?.value !== 900000 || p.pool?.value !== true ||
      [p.priceMax, p.budgetCurrency, p.pool].some(field => field?.source === "realtor")) {
    return { outcome: "profile_changed", ...observed };
  }
  const field = { ...p.priceMax, source: "explicit", confidence: 1,
    evidence: evidence[1], messageId: evidenceMessage, conversationId: conversation,
    updatedAt: new Date(record.created_at).toISOString() };
  const next = { ...p, priceMax: { ...field, value: 850000 }, budgetCurrency: { ...field, value: "USD" } };
  delete next.pool;
  if (next.mustHaves?.source !== "realtor" && Array.isArray(next.mustHaves?.value)) {
    const remaining = next.mustHaves.value.filter(value => !/^(?:(?:a |private |swimming )?pool|piscina|בריכה)$/iu.test(value.trim()));
    if (remaining.length) next.mustHaves = { ...next.mustHaves, value: remaining };
    else delete next.mustHaves;
  }
  if (!conditional.currency && next.conditionalBudgets.source !== "realtor") {
    next.conditionalBudgets = {
      ...next.conditionalBudgets,
      value: next.conditionalBudgets.value.map(value => value === conditional ? { ...value, currency: "USD", period: null } : value),
    };
  }
  await client.query("UPDATE contacts SET buyer_preference_profile = $3::jsonb WHERE user_id = $1 AND id = $2",
    [workspace, contact, JSON.stringify(next)]);
  await client.query(
    `INSERT INTO activity_events (id, user_id, contact_id, conversation_id, actor_type, event_type, event_data)
     VALUES ($1, $2, $3, $4, 'system', 'note', $5::jsonb) ON CONFLICT (id) DO NOTHING`,
    [marker, workspace, contact, conversation, JSON.stringify({
      kind: "rge_qa_budget_repair", content: "QA buyer budget restored from the original customer message.",
      evidenceMessageId: evidenceMessage, base: 850000, currency: "USD", conditional: 900000,
    })]);
  return { outcome: "repaired", ...observed, restoredBase: 850000, retainedConditional: 900000 };
}

export async function readRgeQaShowingAcceptance(client) {
  const { rows } = await client.query(
    `SELECT a.event_data->>'selectedPropertyId' AS listing_id,
       a.event_data->>'showingInterest' = 'true' AS showing_interest,
       l.listing_details->'sheets'->>'originalPropertyId' AS inventory_id,
       l.listing_details->'sheets'->>'title' AS title,
       l.listing_details->'sheets'->'originalPrice'->>'amount' AS price,
       l.listing_details->'sheets'->'originalPrice'->>'currency' AS currency,
       c.buyer_preference_profile #>> '{transactionIntent,value}' AS transaction,
       c.buyer_preference_profile #> '{targetAreas,value}' AS areas,
       c.buyer_preference_profile #>> '{country,value}' AS country,
       c.buyer_preference_profile #>> '{bedsMin,value}' AS bedrooms,
       c.buyer_preference_profile #> '{propertyTypes,value}' AS property_types,
       c.buyer_preference_profile #>> '{priceMax,value}' AS base,
       c.buyer_preference_profile #>> '{budgetCurrency,value}' AS budget_currency,
       c.buyer_preference_profile #>> '{pool,value}' AS pool,
       c.buyer_preference_profile #>> '{moveTimeline,value}' AS move_timeline
      FROM activity_events a
      JOIN contacts c ON c.id = a.contact_id AND c.user_id = a.user_id
      JOIN inventory_listings l ON l.id = a.event_data->>'selectedPropertyId' AND l.user_id = a.user_id
      WHERE a.user_id = $1 AND a.contact_id = $2 AND a.conversation_id = $3
        AND a.event_data->>'kind' = 'rge_property_response'
        AND a.event_data->>'inboundMessageId' = '953828af-51ae-436d-a1e5-35410c1a4d68'
      LIMIT 1`, [workspace, contact, conversation]);
  return rows[0];
}

export async function readRgeQaFlyerAcceptance(client) {
  const slug = "sheet-e92oqhfxyr1qog04baznoqh0w8m33iag98ywu7vgikg";
  const { rows: [record] } = await client.query(`
    SELECT (SELECT count(*)::int FROM inventory_listings i WHERE i.user_id = l.user_id AND i.source_id = l.source_id) AS stored_rows,
      l.listing_details #>> '{sheets,title}' = 'Rio Vista House' AS title_matches,
      l.listing_details #>> '{sheets,originalPrice,amount}' = '749000' AS price_matches,
      coalesce(l.listing_details #>> '{sheets,publicShare}' = 'true', false) AS public_share,
      coalesce(l.listing_details #>> '{sheets,publicDetails}' = 'true', false) AS public_details,
      coalesce(l.listing_details #>> '{sheets,publicPhotos}' = 'true', false) AS public_photos,
      nullif(trim(l.address_line1), '') IS NOT NULL AS has_address,
      nullif(trim(l.description), '') IS NOT NULL AS has_description,
      l.features <> '[]'::jsonb AS has_amenities,
      l.photos <> '[]'::jsonb AS has_photos,
      nullif(trim(a.display_name), '') IS NOT NULL AS has_public_name,
      nullif(trim(a.business_name), '') IS NOT NULL AS has_brokerage,
      nullif(trim(a.company_logo), '') IS NOT NULL AS has_logo,
      nullif(trim(u.avatar_url), '') IS NOT NULL AS has_avatar,
      nullif(trim(a.public_phone), '') IS NOT NULL AS has_published_phone,
      coalesce(u.meta_connected, false) AND coalesce(regexp_replace(u.meta_display_phone_number,'[^0-9]','','g') =
        nullif(regexp_replace(a.public_phone,'[^0-9]','','g'), ''), false) AS published_phone_matches_meta,
      (
        SELECT count(*)::int FROM messages m WHERE m.user_id = l.user_id AND m.direction = 'outbound'
          AND m.status IN ('delivered', 'read')
          AND m.generation_meta->>'propertyDeliveryMode' = 'approved'
          AND m.generation_meta->'listingIds' ? l.id
          AND m.content LIKE '%' || l.public_slug || '%'
          AND m.created_at >= timestamp '2026-12-05 18:47:00'
          AND m.created_at < timestamp '2026-12-05 18:50:00'
      ) AS matching_deliveries
    FROM inventory_listings l JOIN users u ON u.id = l.user_id
    LEFT JOIN ai_business_knowledge a ON a.user_id = l.user_id
    WHERE l.user_id = $1 AND l.provider = 'google_sheets' AND l.public_slug = $2
  `, [workspace, slug]);
  return record;
}
