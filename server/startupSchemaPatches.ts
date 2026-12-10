import { WHATSAPP_ACCOUNT_HEALTH_SCHEMA } from "./whatsappHealthSchema";
import { RGE_PROVIDER_HEALTH_SCHEMA } from "./rgeProviderHealth";
import { INBOUND_DEDUP_SCHEMA_SQL } from "./inboundDedupSchema";
import { AI_TEST_CHAT_SCHEMA_SQL } from "./aiTestChat/schemaSql";
import { SEO_SOCIAL_DRAFT_SCHEMA } from "./seo/socialDraftSchema";
import { SEO_DAILY_SHIPPING_SCHEMA } from "./seo/dailyShipping";
import { SHOPPING_SCHEMA_SQL } from "./shopping/schemaSql";
import { COMMERCE_CATALOG_SCHEMA_SQL } from "./salesCatalog/schemaSql";
import { sql } from "drizzle-orm";
import { db } from "../drizzle/db";
import {
  REQUIRED_PUBLIC_LISTING_PATCH_TAGS,
  setPublicListingSchemaReady,
} from "./publicListingSchemaReady";
import { setShopifyShopTrialLedgerReady } from "./shopifyShopTrialLedgerReady";
import {
  ensureUsersShopifyShopUniqueIndex,
  logShopifyShopTrialLedgerCounts,
} from "./shopifyShopTrialService";
import { safeDatabaseErrorDiagnostic } from "./startupSchemaDiagnostics";

/**
 * Idempotent ADD COLUMN patches for production DBs that lag behind shared/schema.
 * Safe to run on every startup (IF NOT EXISTS). Does not replace full migration history.
 */
type StartupPatchStep = { step: string; sql: string };
type StartupPatch = { tag: string; sql: string | StartupPatchStep[] };

const BACKLINK_SCHEMA = `CREATE TABLE IF NOT EXISTS seo_backlink_opportunities (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), source_url text NOT NULL, target_url text NOT NULL, source_host text NOT NULL, topic text NOT NULL, evidence text NOT NULL, source_kind text NOT NULL, source_reference text NOT NULL, placement text NOT NULL, intent text NOT NULL, score integer NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'needs_review', notes text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(source_url,target_url)); CREATE INDEX IF NOT EXISTS seo_backlink_status_priority ON seo_backlink_opportunities(status,score DESC);`;

const STARTUP_COLUMN_PATCHES: StartupPatch[] = [
  { tag: "rge_property_follow_up_delay", sql: "ALTER TABLE ai_settings ADD COLUMN IF NOT EXISTS rge_property_follow_up_minutes integer NOT NULL DEFAULT 5" },
  { tag: "rge_property_auto_send", sql: "ALTER TABLE ai_settings ADD COLUMN IF NOT EXISTS rge_property_auto_send boolean NOT NULL DEFAULT false" },
  { tag: "rge_whatsapp_auto_opt_in", sql: "ALTER TABLE ai_settings ADD COLUMN IF NOT EXISTS rge_whatsapp_auto_enabled boolean NOT NULL DEFAULT false" },
  { tag: "rge_provider_health", sql: RGE_PROVIDER_HEALTH_SCHEMA },
  { tag: "whatsapp_account_health", sql: WHATSAPP_ACCOUNT_HEALTH_SCHEMA },
  { tag: "0113_inbound_receipt_keys", sql: INBOUND_DEDUP_SCHEMA_SQL },
  { tag: "0110_seo_backlink_opportunities", sql: BACKLINK_SCHEMA },
  { tag: "0111_seo_social_draft_review", sql: SEO_SOCIAL_DRAFT_SCHEMA },
  { tag: "0112_seo_daily_shipping", sql: SEO_DAILY_SHIPPING_SCHEMA },
  {
    tag: "0056_salesperson_calendly_connections",
    sql: "CREATE TABLE IF NOT EXISTS salesperson_calendly_connections (salesperson_id varchar PRIMARY KEY REFERENCES salespeople(id) ON DELETE CASCADE, encrypted_access_token text NOT NULL, calendly_user_uri text, calendly_scheduling_url text, enabled boolean NOT NULL DEFAULT true, last_poll_at timestamp, last_error text, updated_at timestamp NOT NULL DEFAULT NOW());",
  },
  { tag: "0109_private_ai_test_chat", sql: AI_TEST_CHAT_SCHEMA_SQL },
  { tag: "0107_shared_commerce_catalog", sql: COMMERCE_CATALOG_SCHEMA_SQL },
  { tag: "0108_conversation_shopping", sql: SHOPPING_SCHEMA_SQL },
  {
    tag: "0104_shopify_contact_privacy",
    sql: "CREATE TABLE IF NOT EXISTS shopify_merchant_contacts (\n  user_id varchar PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,\n  canonical_shop text NOT NULL,\n  capture_status text,\n  capture_source text,\n  capture_at timestamp,\n  support_email text,\n  support_source text,\n  support_confirmed_at timestamp,\n  support_dismissed_at timestamp\n);\nCREATE INDEX IF NOT EXISTS shopify_merchant_contacts_shop_idx ON shopify_merchant_contacts(canonical_shop);\n-- No contact addresses, tokens, shop domains, or user IDs in external-erasure tasks.\n-- Retain only until the governed-processor purge is verified; see the privacy runbook.\nCREATE TABLE IF NOT EXISTS shopify_privacy_erasure_tasks (\n  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),\n  requested_at timestamp NOT NULL DEFAULT NOW(),\n  scope_from timestamp,\n  scope_to timestamp NOT NULL DEFAULT NOW(),\n  status text NOT NULL DEFAULT 'pending_external',\n  completed_at timestamp\n);\n",
  },
  { tag: "0105_shopify_privacy_automation", sql: "-- Additive, repeat-safe; legacy tasks remain pending until evidence covers all checks.\nALTER TABLE shopify_privacy_erasure_tasks ADD COLUMN IF NOT EXISTS request_kind text NOT NULL DEFAULT 'store_erasure';\nALTER TABLE shopify_privacy_erasure_tasks ADD COLUMN IF NOT EXISTS dedupe_key text;\nALTER TABLE shopify_privacy_erasure_tasks ADD COLUMN IF NOT EXISTS deadline_at timestamp;\nUPDATE shopify_privacy_erasure_tasks SET deadline_at = requested_at + interval '30 days' WHERE deadline_at IS NULL;\nALTER TABLE shopify_privacy_erasure_tasks ALTER COLUMN deadline_at SET DEFAULT (NOW() + interval '30 days');\nALTER TABLE shopify_privacy_erasure_tasks ALTER COLUMN deadline_at SET NOT NULL;\nALTER TABLE shopify_privacy_erasure_tasks ADD COLUMN IF NOT EXISTS next_attempt_at timestamp NOT NULL DEFAULT NOW();\nALTER TABLE shopify_privacy_erasure_tasks ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;\nALTER TABLE shopify_privacy_erasure_tasks ADD COLUMN IF NOT EXISTS lease_token text;\nALTER TABLE shopify_privacy_erasure_tasks ADD COLUMN IF NOT EXISTS lease_expires_at timestamp;\nALTER TABLE shopify_privacy_erasure_tasks ADD COLUMN IF NOT EXISTS error_code text;\nALTER TABLE shopify_privacy_erasure_tasks ADD COLUMN IF NOT EXISTS checks jsonb NOT NULL DEFAULT '{}'::jsonb;\nALTER TABLE shopify_privacy_erasure_tasks ADD COLUMN IF NOT EXISTS required_checks jsonb NOT NULL DEFAULT '[\"railway_logs\",\"mail_processor\",\"archives\",\"backups\",\"exports\",\"local_review\"]'::jsonb;\nCREATE UNIQUE INDEX IF NOT EXISTS shopify_privacy_erasure_dedupe ON shopify_privacy_erasure_tasks(dedupe_key) WHERE dedupe_key IS NOT NULL;\nCREATE INDEX IF NOT EXISTS shopify_privacy_erasure_due ON shopify_privacy_erasure_tasks(next_attempt_at) WHERE completed_at IS NULL;\nCREATE TABLE IF NOT EXISTS shopify_privacy_alerts (\n id varchar PRIMARY KEY DEFAULT gen_random_uuid(),\n task_id varchar NOT NULL REFERENCES shopify_privacy_erasure_tasks(id) ON DELETE CASCADE,\n reason text NOT NULL, status text NOT NULL, action_code text NOT NULL,\n created_at timestamp NOT NULL DEFAULT NOW(), delivered_at timestamp,\n attempts integer NOT NULL DEFAULT 0, next_attempt_at timestamp NOT NULL DEFAULT NOW(),\n lease_token text, lease_expires_at timestamp,\n UNIQUE(task_id, reason)\n);\n-- Suppression hashes are scoped to the shop and retained separately from operation status.\nCREATE TABLE IF NOT EXISTS shopify_privacy_customer_locks (\n identity_hash text PRIMARY KEY, created_at timestamp NOT NULL DEFAULT NOW()\n);\n-- Restricted support payloads only for access/ambiguous requests. Never exposed by Admin status.\nCREATE TABLE IF NOT EXISTS shopify_privacy_request_payloads (\n task_id varchar PRIMARY KEY REFERENCES shopify_privacy_erasure_tasks(id) ON DELETE CASCADE,\n encrypted_payload text NOT NULL\n);\n\nCREATE UNIQUE INDEX IF NOT EXISTS shopify_privacy_alert_dedupe ON shopify_privacy_alerts(task_id, reason);\n" },
  { tag: "0106_shopify_privacy_alert_email", sql: "BEGIN;\nSELECT pg_advisory_xact_lock(1060107);\n-- One active occurrence per issue; resolved occurrences and acceptance records are retained.\nALTER TABLE shopify_privacy_alerts ADD COLUMN IF NOT EXISTS resolved_at timestamp;\nALTER TABLE shopify_privacy_alerts ADD COLUMN IF NOT EXISTS email_payload jsonb;\nALTER TABLE shopify_privacy_alerts ADD COLUMN IF NOT EXISTS email_started_at timestamp;\nALTER TABLE shopify_privacy_alerts ADD COLUMN IF NOT EXISTS email_uncertain boolean NOT NULL DEFAULT false;\nALTER TABLE shopify_privacy_alerts ADD COLUMN IF NOT EXISTS email_accepted_at timestamp;\nALTER TABLE shopify_privacy_alerts ADD COLUMN IF NOT EXISTS provider_message_id text;\nALTER TABLE shopify_privacy_alerts ADD COLUMN IF NOT EXISTS email_reconciliation_required boolean NOT NULL DEFAULT false;\nALTER TABLE shopify_privacy_alerts DROP CONSTRAINT IF EXISTS shopify_privacy_alerts_task_id_reason_key;\nDO $$ BEGIN\n IF EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname=current_schema() AND indexname='shopify_privacy_alert_dedupe'\n   AND indexdef NOT LIKE '%WHERE (resolved_at IS NULL)%') THEN\n   DROP INDEX shopify_privacy_alert_dedupe;\n END IF;\nEND $$;\nCREATE UNIQUE INDEX IF NOT EXISTS shopify_privacy_alert_dedupe ON shopify_privacy_alerts(task_id, reason) WHERE resolved_at IS NULL;\nCREATE OR REPLACE VIEW shopify_privacy_current_issues AS\n SELECT t.id task_id, reason, t.status, action_code FROM shopify_privacy_erasure_tasks t CROSS JOIN LATERAL (\n   SELECT 'permanent_failure' reason, COALESCE(error_code,'provider_permanent') action_code WHERE status='permanent_failure'\n   UNION ALL SELECT 'configuration', COALESCE(error_code,'missing_configuration') WHERE status='blocked' AND request_kind<>'access_request'\n   UNION ALL SELECT 'access_request','access_request' WHERE request_kind='access_request'\n   UNION ALL SELECT 'approaching_deadline','approaching_deadline' WHERE deadline_at>NOW() AND deadline_at<=NOW()+interval '3 days'\n   UNION ALL SELECT 'overdue','overdue' WHERE deadline_at<=NOW()\n ) exceptions WHERE t.completed_at IS NULL;\n\nCOMMIT;\n" },
  {
    tag: "0030_contacts_buyer_preference_profile",
    sql: `ALTER TABLE contacts ADD COLUMN IF NOT EXISTS buyer_preference_profile jsonb NOT NULL DEFAULT '{}'::jsonb`,
  },
  {
    tag: "0042_contacts_seller_preference_profile",
    sql: `ALTER TABLE contacts ADD COLUMN IF NOT EXISTS seller_preference_profile jsonb NOT NULL DEFAULT '{}'::jsonb`,
  },
  {
    tag: "0038_inventory_listing_flyer_fields",
    sql: [
      `ALTER TABLE inventory_listings ADD COLUMN IF NOT EXISTS square_feet integer`,
      `ALTER TABLE inventory_listings ADD COLUMN IF NOT EXISTS year_built integer`,
      `ALTER TABLE inventory_listings ADD COLUMN IF NOT EXISTS hoa_fee_cents integer`,
      `ALTER TABLE inventory_listings ADD COLUMN IF NOT EXISTS property_subtype text`,
      `ALTER TABLE inventory_listings ADD COLUMN IF NOT EXISTS listing_details jsonb NOT NULL DEFAULT '{}'::jsonb`,
    ].join(";\n"),
  },
  {
    tag: "0039_ai_business_profile_fields",
    sql: [
      `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS display_name text`,
      `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS company_logo text`,
      `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS public_phone text`,
      `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS public_email text`,
      `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS public_website text`,
      `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS about_text text`,
    ].join(";\n"),
  },
  {
    tag: "0036_demo_bookings_sales_portal_assignment",
    sql: [
      `ALTER TABLE demo_bookings ADD COLUMN IF NOT EXISTS assigned_at timestamp`,
      `ALTER TABLE demo_bookings ADD COLUMN IF NOT EXISTS accepted_at timestamp`,
      `ALTER TABLE demo_bookings ADD COLUMN IF NOT EXISTS decline_reason text`,
      `ALTER TABLE demo_bookings ADD COLUMN IF NOT EXISTS declined_by_salesperson_id varchar`,
      `ALTER TABLE demo_bookings ADD COLUMN IF NOT EXISTS declined_at timestamp`,
      `ALTER TABLE demo_bookings ADD COLUMN IF NOT EXISTS source text DEFAULT 'web'`,
      `ALTER TABLE demo_bookings ALTER COLUMN salesperson_id DROP NOT NULL`,
      `UPDATE demo_bookings SET status = 'pending_acceptance' WHERE status = 'pending'`,
      `UPDATE demo_bookings SET assigned_at = COALESCE(assigned_at, created_at) WHERE status IN ('pending_acceptance', 'accepted') AND assigned_at IS NULL`,
    ].join(";\n"),
  },
  {
    tag: "0043_calendly_canceled_event_tombstones",
    sql: [
      `CREATE TABLE IF NOT EXISTS calendly_canceled_event_tombstones (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        scheduled_event_uri text NOT NULL,
        invitee_uri text,
        contact_id varchar,
        canceled_at timestamp DEFAULT NOW(),
        cancel_reason text,
        source text NOT NULL DEFAULT 'unknown'
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS calendly_canceled_tombstones_user_event_uri
        ON calendly_canceled_event_tombstones (user_id, scheduled_event_uri)`,
      `CREATE INDEX IF NOT EXISTS calendly_canceled_tombstones_user_invitee_uri
        ON calendly_canceled_event_tombstones (user_id, invitee_uri)
        WHERE invitee_uri IS NOT NULL`,
      `INSERT INTO calendly_canceled_event_tombstones (user_id, scheduled_event_uri, invitee_uri, contact_id, cancel_reason, source)
        SELECT user_id, calendly_scheduled_event_uri, calendly_invitee_uri, contact_id, 'backfill_cancelled_appointment', 'startup_backfill'
        FROM appointments
        WHERE status IN ('cancelled', 'rescheduled')
          AND calendly_scheduled_event_uri IS NOT NULL
          AND TRIM(calendly_scheduled_event_uri) <> ''
        ON CONFLICT DO NOTHING`,
    ].join(";\n"),
  },
  {
    tag: "0041_inventory_listing_public_slug",
    sql: `ALTER TABLE inventory_listings ADD COLUMN IF NOT EXISTS public_slug text`,
  },
  {
    tag: "0045_inventory_listing_compliance",
    sql: `ALTER TABLE inventory_listings ADD COLUMN IF NOT EXISTS listing_compliance jsonb NOT NULL DEFAULT '{}'::jsonb`,
  },
  {
    tag: "0046_inventory_publication_controls",
    sql: [
      `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS publish_listings_publicly boolean NOT NULL DEFAULT false`,
      `ALTER TABLE inventory_listings ADD COLUMN IF NOT EXISTS publish_publicly boolean NOT NULL DEFAULT false`,
      `ALTER TABLE inventory_listings ADD COLUMN IF NOT EXISTS published_at timestamptz`,
    ].join(";\n"),
  },
  {
    tag: "0047_agent_page",
    sql: [
      `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS agent_page_enabled boolean NOT NULL DEFAULT false`,
      `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS agent_page_slug text`,
      `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS agent_page_display_name text`,
      `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS agent_page_bio text`,
      `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS agent_page_market_area text`,
      `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS agent_page_preferred_lead_capture text NOT NULL DEFAULT 'webchat'`,
      `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS agent_page_show_home_value_cta boolean NOT NULL DEFAULT true`,
      `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS agent_page_analytics jsonb NOT NULL DEFAULT '{}'::jsonb`,
      `CREATE UNIQUE INDEX IF NOT EXISTS ai_business_knowledge_agent_page_slug_lower ON ai_business_knowledge (lower(agent_page_slug)) WHERE agent_page_slug IS NOT NULL`,
    ].join(";\n"),
  },
  {
    tag: "20261120_agent_neighborhood_pages",
    sql: `CREATE TABLE IF NOT EXISTS agent_neighborhood_pages (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug text NOT NULL,
  name text NOT NULL,
  city text NOT NULL,
  state text NOT NULL,
  content text NOT NULL,
  published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_neighborhood_pages_owner_slug_unique UNIQUE (user_id, slug)
);
CREATE INDEX IF NOT EXISTS agent_neighborhood_pages_published_idx ON agent_neighborhood_pages (id) WHERE published;`,
  },
  {
    tag: "20261122_neighborhood_guide_photos",
    sql: "ALTER TABLE agent_neighborhood_pages ADD COLUMN IF NOT EXISTS photos jsonb NOT NULL DEFAULT '[]'::jsonb",
  },
  {
    tag: "20261124_agent_neighborhood_country",
    sql: "ALTER TABLE agent_neighborhood_pages ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT 'US'",
  },
  {
    tag: "20261124_agent_neighborhood_custom_boundary",
    sql: "ALTER TABLE agent_neighborhood_pages ADD COLUMN IF NOT EXISTS custom_boundary jsonb",
  },
  {
    tag: "20261128_public_real_estate_languages",
    sql: `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS agent_page_language text NOT NULL DEFAULT 'en';
      ALTER TABLE agent_neighborhood_pages ADD COLUMN IF NOT EXISTS public_language text NOT NULL DEFAULT 'en';`,
  },
  {
    tag: "20261119_agent_page_profile_publication",
    sql: `-- Preserve old live profiles and leave previously non-public profiles private.
DO $$
BEGIN
  ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS agent_page_profile_enabled boolean;
  UPDATE ai_business_knowledge
    SET agent_page_profile_enabled = agent_page_enabled
      AND publish_listings_publicly
      AND COALESCE(trim(agent_page_slug), '') <> ''
    WHERE agent_page_profile_enabled IS NULL;
  ALTER TABLE ai_business_knowledge
    ALTER COLUMN agent_page_profile_enabled SET DEFAULT false,
    ALTER COLUMN agent_page_profile_enabled SET NOT NULL;
END $$;`,
  },
  {
    tag: "0048_agent_page_custom_bio",
    sql: [
      `ALTER TABLE ai_business_knowledge ADD COLUMN IF NOT EXISTS agent_page_use_custom_bio boolean NOT NULL DEFAULT false`,
      `UPDATE ai_business_knowledge SET agent_page_use_custom_bio = true WHERE agent_page_bio IS NOT NULL AND trim(agent_page_bio) <> ''`,
    ].join(";\n"),
  },
  {
    tag: "0055_demo_bookings_calendly",
    sql: [
      `ALTER TABLE demo_bookings ALTER COLUMN scheduled_date DROP NOT NULL`,
      `ALTER TABLE demo_bookings ADD COLUMN IF NOT EXISTS calendly_scheduled_event_uri text`,
      `ALTER TABLE demo_bookings ADD COLUMN IF NOT EXISTS calendly_invitee_uri text`,
      `ALTER TABLE demo_bookings ADD COLUMN IF NOT EXISTS meeting_link text`,
      `ALTER TABLE demo_bookings ADD COLUMN IF NOT EXISTS calendly_payload jsonb`,
      `ALTER TABLE demo_bookings ADD COLUMN IF NOT EXISTS calendly_confirmed_at timestamp`,
    ].join(";\n"),
  },
  {
    tag: "0056_prospect_import_jobs",
    sql: `CREATE TABLE IF NOT EXISTS prospect_import_jobs (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      destination_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      initiated_by_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider text NOT NULL DEFAULT 'gohighlevel',
      source_location_id text,
      source_integration_id varchar,
      status text NOT NULL DEFAULT 'pending',
      filters jsonb NOT NULL DEFAULT '{}'::jsonb,
      import_options jsonb NOT NULL DEFAULT '{}'::jsonb,
      selected_external_ids jsonb,
      preview_total integer DEFAULT 0,
      progress_current integer DEFAULT 0,
      progress_total integer DEFAULT 0,
      result_imported integer DEFAULT 0,
      result_skipped integer DEFAULT 0,
      result_duplicates integer DEFAULT 0,
      result_errors integer DEFAULT 0,
      result_details jsonb DEFAULT '{}'::jsonb,
      error_message text,
      created_at timestamp DEFAULT now(),
      started_at timestamp,
      completed_at timestamp
    )`,
  },
  {
    tag: "0057_prospect_import_phase15",
    sql: [
      `ALTER TABLE prospect_import_jobs ADD COLUMN IF NOT EXISTS batch_name text`,
      `ALTER TABLE prospect_import_jobs ADD COLUMN IF NOT EXISTS import_reason text`,
      `ALTER TABLE prospect_import_jobs ADD COLUMN IF NOT EXISTS undo_status text NOT NULL DEFAULT 'none'`,
      `ALTER TABLE prospect_import_jobs ADD COLUMN IF NOT EXISTS undone_at timestamp`,
      `ALTER TABLE prospect_import_jobs ADD COLUMN IF NOT EXISTS undone_by_user_id varchar REFERENCES users(id) ON DELETE SET NULL`,
      `CREATE TABLE IF NOT EXISTS prospect_import_templates (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        created_by_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        template_name text NOT NULL,
        provider text NOT NULL DEFAULT 'gohighlevel',
        filters jsonb NOT NULL DEFAULT '{}'::jsonb,
        default_internal_tag text,
        default_import_reason text,
        default_import_limit integer DEFAULT 100,
        created_at timestamp DEFAULT now(),
        updated_at timestamp DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS prospect_import_templates_user_idx ON prospect_import_templates (created_by_user_id, updated_at DESC)`,
    ].join(";\n"),
  },
  {
    tag: "0058_prospect_intelligence",
    sql: [
      `CREATE TABLE IF NOT EXISTS prospect_intelligence (
        contact_id varchar PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
        import_job_id varchar REFERENCES prospect_import_jobs(id) ON DELETE SET NULL,
        analysis_status text NOT NULL DEFAULT 'pending',
        review_status text NOT NULL DEFAULT 'pending',
        industry text,
        business_type text,
        company_name text,
        job_title text,
        agency_likelihood integer,
        shopify_merchant_likelihood integer,
        real_estate_likelihood integer,
        local_business_likelihood integer,
        saas_likelihood integer,
        potential_fit text,
        lead_score integer,
        priority text,
        recommended_offer text,
        suggested_outreach_angle text,
        suggested_first_message text,
        reasoning_summary text,
        needs_review boolean NOT NULL DEFAULT false,
        confidence integer,
        ai_model text,
        ai_version text,
        prompt_tokens integer,
        completion_tokens integer,
        raw_result jsonb DEFAULT '{}'::jsonb,
        error_message text,
        approved_at timestamp,
        approved_by_user_id varchar REFERENCES users(id) ON DELETE SET NULL,
        analyzed_at timestamp,
        created_at timestamp DEFAULT now(),
        updated_at timestamp DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS prospect_intelligence_priority_idx ON prospect_intelligence (priority)`,
      `CREATE INDEX IF NOT EXISTS prospect_intelligence_lead_score_idx ON prospect_intelligence (lead_score DESC)`,
      `CREATE INDEX IF NOT EXISTS prospect_intelligence_import_job_idx ON prospect_intelligence (import_job_id)`,
      `CREATE INDEX IF NOT EXISTS prospect_intelligence_status_idx ON prospect_intelligence (analysis_status)`,
      `CREATE TABLE IF NOT EXISTS prospect_intelligence_jobs (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        import_job_id varchar NOT NULL REFERENCES prospect_import_jobs(id) ON DELETE CASCADE,
        initiated_by_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status text NOT NULL DEFAULT 'pending',
        contact_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
        progress_current integer DEFAULT 0,
        progress_total integer DEFAULT 0,
        result_analyzed integer DEFAULT 0,
        result_high_priority integer DEFAULT 0,
        result_medium_priority integer DEFAULT 0,
        result_low_priority integer DEFAULT 0,
        result_needs_review integer DEFAULT 0,
        result_errors integer DEFAULT 0,
        ai_model text,
        prompt_tokens_total integer DEFAULT 0,
        completion_tokens_total integer DEFAULT 0,
        error_message text,
        created_at timestamp DEFAULT now(),
        started_at timestamp,
        completed_at timestamp
      )`,
      `CREATE INDEX IF NOT EXISTS prospect_intelligence_jobs_import_idx ON prospect_intelligence_jobs (import_job_id, created_at DESC)`,
    ].join(";\n"),
  },
  {
    tag: "0059_prospect_import_preview_jobs",
    sql: [
      `CREATE TABLE IF NOT EXISTS prospect_import_preview_jobs (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        integration_id varchar NOT NULL,
        location_id text NOT NULL,
        destination_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        initiated_by_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        filters jsonb NOT NULL DEFAULT '{}'::jsonb,
        filter_fingerprint text NOT NULL,
        scan_scope text NOT NULL DEFAULT '1000',
        import_limit integer NOT NULL DEFAULT 100,
        applied_template_hint text,
        status text NOT NULL DEFAULT 'pending',
        progress_scanned integer DEFAULT 0,
        progress_target integer DEFAULT 0,
        progress_matches integer DEFAULT 0,
        ghl_reported_total integer,
        last_page integer DEFAULT 1,
        scan_stopped_early boolean DEFAULT false,
        scan_complete boolean DEFAULT false,
        skipped_by_filters integer DEFAULT 0,
        matched_snapshots jsonb DEFAULT '[]'::jsonb,
        all_matched_external_ids jsonb DEFAULT '[]'::jsonb,
        skipped_diagnostics jsonb DEFAULT '[]'::jsonb,
        preview_result jsonb,
        error_message text,
        scanned_at timestamp,
        created_at timestamp DEFAULT now(),
        started_at timestamp,
        completed_at timestamp
      )`,
      `CREATE INDEX IF NOT EXISTS prospect_import_preview_jobs_fingerprint_idx ON prospect_import_preview_jobs (filter_fingerprint, status)`,
      `CREATE INDEX IF NOT EXISTS prospect_import_preview_jobs_integration_idx ON prospect_import_preview_jobs (integration_id, location_id, created_at DESC)`,
      `ALTER TABLE prospect_import_jobs ADD COLUMN IF NOT EXISTS preview_job_id varchar`,
    ].join(";\n"),
  },
  {
    tag: "0060_native_email_channel",
    sql: [
      `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS subject text`,
      `ALTER TABLE messages ADD COLUMN IF NOT EXISTS sent_by_user_id varchar REFERENCES users(id) ON DELETE SET NULL`,
      `CREATE TABLE IF NOT EXISTS email_mailboxes (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        connected_by_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        provider text NOT NULL DEFAULT 'gmail',
        email_address text NOT NULL,
        display_name text,
        provider_account_id text,
        access_token_encrypted text NOT NULL,
        refresh_token_encrypted text,
        token_expires_at timestamp,
        scopes text,
        sync_cursor text,
        last_sync_at timestamp,
        sync_status text NOT NULL DEFAULT 'disconnected',
        sync_error text,
        sync_progress_current integer DEFAULT 0,
        sync_progress_total integer DEFAULT 0,
        webhook_subscription_id text,
        webhook_expires_at timestamp,
        is_primary boolean NOT NULL DEFAULT true,
        visibility text NOT NULL DEFAULT 'workspace',
        signature_html text,
        sync_from_date timestamp,
        initial_sync_mode text NOT NULL DEFAULT 'last_7_days',
        messages_sent_today integer DEFAULT 0,
        messages_sent_hour integer DEFAULT 0,
        send_count_day_key text,
        send_count_hour_key text,
        created_at timestamp DEFAULT now(),
        updated_at timestamp DEFAULT now()
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS email_mailboxes_workspace_provider_email_uq
        ON email_mailboxes (workspace_user_id, provider, lower(email_address))`,
      `CREATE INDEX IF NOT EXISTS email_mailboxes_workspace_status_idx
        ON email_mailboxes (workspace_user_id, sync_status)`,
      `CREATE TABLE IF NOT EXISTS email_message_details (
        message_id varchar PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        subject text,
        html_body text,
        text_body text,
        from_address text,
        to_addresses jsonb NOT NULL DEFAULT '[]'::jsonb,
        cc_addresses jsonb NOT NULL DEFAULT '[]'::jsonb,
        bcc_addresses jsonb NOT NULL DEFAULT '[]'::jsonb,
        reply_to_address text,
        rfc_message_id text,
        in_reply_to text,
        references_header jsonb NOT NULL DEFAULT '[]'::jsonb,
        provider_thread_id text,
        snippet text,
        has_attachments boolean NOT NULL DEFAULT false,
        attachment_metadata jsonb NOT NULL DEFAULT '[]'::jsonb,
        selected_headers jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamp DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS email_message_details_thread_idx
        ON email_message_details (provider_thread_id)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS email_message_details_rfc_message_id_uq
        ON email_message_details (rfc_message_id)
        WHERE rfc_message_id IS NOT NULL AND trim(rfc_message_id) <> ''`,
      `CREATE UNIQUE INDEX IF NOT EXISTS conversations_email_mailbox_thread_uq
        ON conversations (user_id, channel_account_id, external_thread_id)
        WHERE channel = 'email'
          AND channel_account_id IS NOT NULL
          AND external_thread_id IS NOT NULL`,
      `CREATE TABLE IF NOT EXISTS email_oauth_states (
        state text PRIMARY KEY,
        workspace_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        connected_by_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        code_verifier text,
        redirect_uri text,
        created_at timestamp DEFAULT now(),
        expires_at timestamp NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS email_oauth_states_expires_idx ON email_oauth_states (expires_at)`,
    ].join(";\n"),
  },
  {
    tag: "0061_gmail_push_watch",
    sql: [
      `ALTER TABLE email_mailboxes ADD COLUMN IF NOT EXISTS gmail_watch_history_id text`,
      `ALTER TABLE email_mailboxes ADD COLUMN IF NOT EXISTS gmail_watch_expiration timestamp`,
      `ALTER TABLE email_mailboxes ADD COLUMN IF NOT EXISTS gmail_watch_status text NOT NULL DEFAULT 'not_configured'`,
      `ALTER TABLE email_mailboxes ADD COLUMN IF NOT EXISTS gmail_watch_last_registered_at timestamp`,
      `ALTER TABLE email_mailboxes ADD COLUMN IF NOT EXISTS gmail_watch_last_notification_at timestamp`,
      `ALTER TABLE email_mailboxes ADD COLUMN IF NOT EXISTS gmail_watch_last_error text`,
      `ALTER TABLE email_mailboxes ADD COLUMN IF NOT EXISTS sync_pending boolean NOT NULL DEFAULT false`,
      `ALTER TABLE email_mailboxes ADD COLUMN IF NOT EXISTS sync_lock_until timestamp`,
      `ALTER TABLE email_mailboxes ADD COLUMN IF NOT EXISTS sync_lock_owner text`,
      `ALTER TABLE email_mailboxes ADD COLUMN IF NOT EXISTS observed_remote_history_id text`,
      `CREATE INDEX IF NOT EXISTS email_mailboxes_gmail_watch_expiration_idx
        ON email_mailboxes (gmail_watch_expiration)
        WHERE provider = 'gmail'`,
      `CREATE INDEX IF NOT EXISTS email_mailboxes_gmail_email_norm_idx
        ON email_mailboxes (provider, lower(email_address))`,
    ].join(";\n"),
  },
  {
    tag: "0062_prospect_intelligence_outreach_lifecycle",
    sql: [
      `ALTER TABLE prospect_intelligence ADD COLUMN IF NOT EXISTS outreach_status text NOT NULL DEFAULT 'not_sent'`,
      `ALTER TABLE prospect_intelligence ADD COLUMN IF NOT EXISTS outreach_sent_at timestamp`,
      `ALTER TABLE prospect_intelligence ADD COLUMN IF NOT EXISTS outreach_conversation_id varchar`,
      `ALTER TABLE prospect_intelligence ADD COLUMN IF NOT EXISTS outreach_message_id varchar`,
      `ALTER TABLE prospect_intelligence ADD COLUMN IF NOT EXISTS replied_at timestamp`,
      `CREATE INDEX IF NOT EXISTS prospect_intelligence_outreach_conversation_idx
        ON prospect_intelligence (outreach_conversation_id)
        WHERE outreach_conversation_id IS NOT NULL`,
      `CREATE INDEX IF NOT EXISTS prospect_intelligence_outreach_status_idx
        ON prospect_intelligence (outreach_status)`,
      `CREATE INDEX IF NOT EXISTS prospect_intelligence_review_status_idx
        ON prospect_intelligence (review_status)`,
    ].join(";\n"),
  },
  {
    tag: "0063_prospect_bulk_outreach",
    sql: [
      `CREATE TABLE IF NOT EXISTS prospect_outreach_settings (
        workspace_user_id varchar PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        preferred_channel text NOT NULL DEFAULT 'auto',
        daily_send_limit integer NOT NULL DEFAULT 40,
        hourly_send_limit integer NOT NULL DEFAULT 12,
        min_delay_seconds integer NOT NULL DEFAULT 90,
        max_delay_seconds integer NOT NULL DEFAULT 180,
        queue_running boolean NOT NULL DEFAULT false,
        paused boolean NOT NULL DEFAULT false,
        updated_at timestamp DEFAULT now(),
        created_at timestamp DEFAULT now()
      )`,
      `CREATE TABLE IF NOT EXISTS prospect_bulk_analysis_jobs (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        initiated_by_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status text NOT NULL DEFAULT 'pending',
        contact_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
        selection_mode text NOT NULL DEFAULT 'selected',
        force_reanalyze boolean NOT NULL DEFAULT false,
        progress_current integer DEFAULT 0,
        progress_total integer DEFAULT 0,
        result_completed integer DEFAULT 0,
        result_needs_review integer DEFAULT 0,
        result_failed integer DEFAULT 0,
        result_skipped integer DEFAULT 0,
        error_message text,
        created_at timestamp DEFAULT now(),
        started_at timestamp,
        completed_at timestamp
      )`,
      `CREATE INDEX IF NOT EXISTS prospect_bulk_analysis_jobs_workspace_idx
        ON prospect_bulk_analysis_jobs (workspace_user_id, created_at DESC)`,
      `CREATE TABLE IF NOT EXISTS prospect_outreach_batches (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_by_user_id varchar REFERENCES users(id) ON DELETE SET NULL,
        status text NOT NULL DEFAULT 'queued',
        preferred_channel text NOT NULL DEFAULT 'auto',
        selected_count integer NOT NULL DEFAULT 0,
        queued_count integer NOT NULL DEFAULT 0,
        skipped_count integer NOT NULL DEFAULT 0,
        sent_count integer NOT NULL DEFAULT 0,
        failed_count integer NOT NULL DEFAULT 0,
        skip_summary jsonb DEFAULT '{}'::jsonb,
        created_at timestamp DEFAULT now(),
        started_at timestamp,
        completed_at timestamp
      )`,
      `CREATE INDEX IF NOT EXISTS prospect_outreach_batches_workspace_idx
        ON prospect_outreach_batches (workspace_user_id, created_at DESC)`,
      `CREATE TABLE IF NOT EXISTS prospect_outreach_queue_items (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        batch_id varchar NOT NULL REFERENCES prospect_outreach_batches(id) ON DELETE CASCADE,
        workspace_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        contact_id varchar NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
        selected_channel text NOT NULL,
        sender_mailbox_id varchar,
        recipient_identity text NOT NULL,
        recipient_identity_normalized text NOT NULL,
        subject_snapshot text,
        message_snapshot text NOT NULL,
        recommended_offer text,
        outreach_angle text,
        queue_status text NOT NULL DEFAULT 'queued',
        attempts integer NOT NULL DEFAULT 0,
        max_attempts integer NOT NULL DEFAULT 3,
        last_error text,
        dedup_key text NOT NULL,
        sequence_step integer NOT NULL DEFAULT 1,
        scheduled_at timestamp,
        started_at timestamp,
        sent_at timestamp,
        conversation_id varchar,
        message_id varchar,
        created_at timestamp DEFAULT now(),
        updated_at timestamp DEFAULT now()
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS prospect_outreach_queue_active_dedup_uidx
        ON prospect_outreach_queue_items (workspace_user_id, dedup_key)
        WHERE queue_status IN ('queued', 'sending', 'paused', 'failed')`,
      `CREATE INDEX IF NOT EXISTS prospect_outreach_queue_due_idx
        ON prospect_outreach_queue_items (queue_status, scheduled_at)
        WHERE queue_status = 'queued'`,
      `CREATE INDEX IF NOT EXISTS prospect_outreach_queue_workspace_status_idx
        ON prospect_outreach_queue_items (workspace_user_id, queue_status)`,
      `CREATE INDEX IF NOT EXISTS prospect_outreach_queue_contact_idx
        ON prospect_outreach_queue_items (contact_id)`,
      `CREATE INDEX IF NOT EXISTS prospect_outreach_queue_batch_idx
        ON prospect_outreach_queue_items (batch_id)`,
    ].join(";\n"),
  },
  {
    tag: "0064_prospect_outreach_queue_running",
    sql: [
      `ALTER TABLE prospect_outreach_settings
        ADD COLUMN IF NOT EXISTS queue_running boolean NOT NULL DEFAULT false`,
    ].join(";\n"),
  },
  {
    tag: "0065_prospect_bulk_analysis_durable",
    sql: [
      `ALTER TABLE prospect_bulk_analysis_jobs
        ADD COLUMN IF NOT EXISTS item_results jsonb NOT NULL DEFAULT '{}'::jsonb`,
      `ALTER TABLE prospect_bulk_analysis_jobs
        ADD COLUMN IF NOT EXISTS filters_snapshot jsonb`,
      `ALTER TABLE prospect_bulk_analysis_jobs
        ADD COLUMN IF NOT EXISTS lease_owner text`,
      `ALTER TABLE prospect_bulk_analysis_jobs
        ADD COLUMN IF NOT EXISTS lease_expires_at timestamp`,
      `ALTER TABLE prospect_bulk_analysis_jobs
        ADD COLUMN IF NOT EXISTS updated_at timestamp DEFAULT now()`,
      `ALTER TABLE prospect_bulk_analysis_jobs
        ADD COLUMN IF NOT EXISTS parent_job_id varchar`,
      `CREATE INDEX IF NOT EXISTS prospect_bulk_analysis_jobs_claim_idx
        ON prospect_bulk_analysis_jobs (status, lease_expires_at, created_at)`,
    ].join(";\n"),
  },
  {
    tag: "0068_prospect_enrichment",
    sql: [
      `ALTER TABLE prospect_intelligence
        ADD COLUMN IF NOT EXISTS enrichment_status text NOT NULL DEFAULT 'none'`,
      `ALTER TABLE prospect_intelligence
        ADD COLUMN IF NOT EXISTS enrichment_provider text`,
      `ALTER TABLE prospect_intelligence
        ADD COLUMN IF NOT EXISTS enrichment_triggered_by text`,
      `ALTER TABLE prospect_intelligence
        ADD COLUMN IF NOT EXISTS website_analyzed_at timestamp`,
      `ALTER TABLE prospect_intelligence
        ADD COLUMN IF NOT EXISTS website_url_used text`,
      `ALTER TABLE prospect_intelligence
        ADD COLUMN IF NOT EXISTS enrichment_email_found boolean NOT NULL DEFAULT false`,
      `ALTER TABLE prospect_intelligence
        ADD COLUMN IF NOT EXISTS enrichment_phone_found boolean NOT NULL DEFAULT false`,
      `ALTER TABLE prospect_intelligence
        ADD COLUMN IF NOT EXISTS enrichment_result jsonb NOT NULL DEFAULT '{}'::jsonb`,
      `ALTER TABLE prospect_intelligence
        ADD COLUMN IF NOT EXISTS enrichment_error_message text`,
      `ALTER TABLE prospect_intelligence
        ADD COLUMN IF NOT EXISTS enrichment_job_id varchar`,
      `CREATE INDEX IF NOT EXISTS prospect_intelligence_enrichment_status_idx
        ON prospect_intelligence (enrichment_status)`,
      `CREATE TABLE IF NOT EXISTS prospect_enrichment_jobs (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        contact_id varchar NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
        initiated_by_user_id varchar REFERENCES users(id) ON DELETE SET NULL,
        status text NOT NULL DEFAULT 'pending',
        provider text NOT NULL DEFAULT 'website_public',
        trigger_source text NOT NULL DEFAULT 'approve',
        progress_current integer NOT NULL DEFAULT 0,
        progress_total integer NOT NULL DEFAULT 4,
        lease_owner text,
        lease_expires_at timestamp,
        result jsonb NOT NULL DEFAULT '{}'::jsonb,
        error_message text,
        created_at timestamp DEFAULT now(),
        started_at timestamp,
        completed_at timestamp,
        cancelled_at timestamp,
        updated_at timestamp DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS prospect_enrichment_jobs_claim_idx
        ON prospect_enrichment_jobs (status, lease_expires_at, created_at)`,
      `CREATE INDEX IF NOT EXISTS prospect_enrichment_jobs_workspace_contact_idx
        ON prospect_enrichment_jobs (workspace_user_id, contact_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS prospect_enrichment_jobs_contact_status_idx
        ON prospect_enrichment_jobs (contact_id, status)`,
    ].join(";\n"),
  },
  {
    tag: "0069_prospect_outreach_instructions",
    sql: [
      `ALTER TABLE prospect_outreach_settings
        ADD COLUMN IF NOT EXISTS outreach_instructions jsonb NOT NULL DEFAULT '{}'::jsonb`,
      `ALTER TABLE prospect_intelligence
        ADD COLUMN IF NOT EXISTS suggested_outreach_subject text`,
    ].join(";\n"),
  },
  {
    tag: "0072_ai_website_knowledge_sources",
    sql: `ALTER TABLE ai_business_knowledge
      ADD COLUMN IF NOT EXISTS website_knowledge_sources jsonb NOT NULL DEFAULT '[]'::jsonb`,
  },
  {
    tag: "0074_auth_signup_hardening",
    sql: [
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at timestamp`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS welcome_email_sent_at timestamp`,
      // Safe backfill: never mark pending public signups (no trial yet) as verified.
      // Existing users typically have trial_started_at, paid plan, Shopify, or completed onboarding.
      `UPDATE users SET email_verified_at = COALESCE(created_at, NOW())
        WHERE email_verified_at IS NULL
          AND (
            trial_started_at IS NOT NULL
            OR COALESCE(billing_plan, 'free') NOT IN ('free')
            OR COALESCE(subscription_plan, 'free') NOT IN ('free')
            OR shopify_shop IS NOT NULL
            OR onboarding_completed = true
          )`,
      `UPDATE users SET welcome_email_sent_at = COALESCE(created_at, NOW())
        WHERE welcome_email_sent_at IS NULL
          AND email_verified_at IS NOT NULL`,
      `CREATE TABLE IF NOT EXISTS email_verification_tokens (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash text NOT NULL,
        expires_at timestamp NOT NULL,
        used_at timestamp,
        created_at timestamp DEFAULT now()
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS email_verification_tokens_token_hash_uidx ON email_verification_tokens (token_hash)`,
      `CREATE INDEX IF NOT EXISTS email_verification_tokens_user_idx ON email_verification_tokens (user_id)`,
      `CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash text NOT NULL,
        expires_at timestamp NOT NULL,
        used_at timestamp,
        created_at timestamp DEFAULT now()
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS password_reset_tokens_token_hash_uidx ON password_reset_tokens (token_hash)`,
      `CREATE INDEX IF NOT EXISTS password_reset_tokens_user_idx ON password_reset_tokens (user_id)`,
      `CREATE TABLE IF NOT EXISTS auth_security_events (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        event_type text NOT NULL,
        user_id varchar,
        normalized_email text,
        ip_address text,
        user_agent text,
        outcome text NOT NULL,
        reason_code text,
        request_id text,
        created_at timestamp DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS auth_security_events_created_idx ON auth_security_events (created_at)`,
      `CREATE INDEX IF NOT EXISTS auth_security_events_type_idx ON auth_security_events (event_type)`,
    ].join(";\n"),
  },
  {
    tag: "0073_ai_brain_structured_facts",
    sql: [
      `ALTER TABLE ai_business_knowledge
        ADD COLUMN IF NOT EXISTS knowledge_v2_enabled boolean NOT NULL DEFAULT false`,
      `ALTER TABLE ai_business_knowledge
        ADD COLUMN IF NOT EXISTS knowledge_freshness_policy jsonb NOT NULL DEFAULT '{}'::jsonb`,
      `CREATE TABLE IF NOT EXISTS ai_website_knowledge_sources (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        url text NOT NULL,
        normalized_url text NOT NULL,
        slot_key text,
        title text,
        custom_label text,
        detected_type text NOT NULL DEFAULT 'other',
        status text NOT NULL DEFAULT 'pending',
        is_enabled boolean NOT NULL DEFAULT true,
        content_hash text,
        char_count integer NOT NULL DEFAULT 0,
        scan_version integer NOT NULL DEFAULT 0,
        error_code text,
        error_message text,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        first_added_at timestamp DEFAULT now(),
        last_scanned_at timestamp,
        last_successful_scan_at timestamp,
        created_at timestamp DEFAULT now(),
        updated_at timestamp DEFAULT now()
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS ai_website_knowledge_sources_user_url_idx
        ON ai_website_knowledge_sources (user_id, normalized_url)`,
      `CREATE INDEX IF NOT EXISTS ai_website_knowledge_sources_user_enabled_idx
        ON ai_website_knowledge_sources (user_id, is_enabled)`,
      `CREATE TABLE IF NOT EXISTS business_knowledge_facts (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        source_id varchar REFERENCES ai_website_knowledge_sources(id) ON DELETE SET NULL,
        fact_type text NOT NULL,
        fact_key text NOT NULL,
        data jsonb NOT NULL DEFAULT '{}'::jsonb,
        state text NOT NULL DEFAULT 'draft',
        proposed_action text,
        origin text NOT NULL DEFAULT 'ai_extracted',
        confidence double precision NOT NULL DEFAULT 0.5,
        is_pinned boolean NOT NULL DEFAULT false,
        user_edited boolean NOT NULL DEFAULT false,
        conflict_group text,
        conflict_resolution text,
        superseded_by_fact_id varchar,
        source_url text,
        source_title text,
        excerpt text,
        provenance jsonb NOT NULL DEFAULT '[]'::jsonb,
        first_seen_at timestamp DEFAULT now(),
        last_verified_at timestamp DEFAULT now(),
        published_at timestamp,
        retired_at timestamp,
        created_at timestamp DEFAULT now(),
        updated_at timestamp DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS business_knowledge_facts_user_state_type_idx
        ON business_knowledge_facts (user_id, state, fact_type)`,
      `CREATE INDEX IF NOT EXISTS business_knowledge_facts_user_fact_key_idx
        ON business_knowledge_facts (user_id, fact_key)`,
      `CREATE INDEX IF NOT EXISTS business_knowledge_facts_user_source_idx
        ON business_knowledge_facts (user_id, source_id)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS business_knowledge_facts_user_key_state_live_idx
        ON business_knowledge_facts (user_id, fact_key, state)
        WHERE state IN ('draft', 'published')`,
      `CREATE TABLE IF NOT EXISTS ai_knowledge_scan_jobs (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status text NOT NULL DEFAULT 'pending',
        source_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
        item_results jsonb NOT NULL DEFAULT '{}'::jsonb,
        lease_owner text,
        lease_expires_at timestamp,
        progress_current integer NOT NULL DEFAULT 0,
        progress_total integer NOT NULL DEFAULT 0,
        facts_proposed integer NOT NULL DEFAULT 0,
        error_message text,
        created_at timestamp DEFAULT now(),
        started_at timestamp,
        completed_at timestamp,
        updated_at timestamp DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS ai_knowledge_scan_jobs_claim_idx
        ON ai_knowledge_scan_jobs (status, lease_expires_at, created_at)`,
      `CREATE INDEX IF NOT EXISTS ai_knowledge_scan_jobs_user_created_idx
        ON ai_knowledge_scan_jobs (user_id, created_at)`,
    ].join(";\n"),
  },
  {
    tag: "0071_prospect_ai_discovery_usage_ledger",
    sql: [
      `CREATE TABLE IF NOT EXISTS prospect_ai_discovery_usage_events (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        search_id varchar REFERENCES prospect_ai_discovery_searches(id) ON DELETE SET NULL,
        result_id varchar REFERENCES prospect_ai_discovery_results(id) ON DELETE SET NULL,
        units integer NOT NULL DEFAULT 1,
        reason text NOT NULL DEFAULT 'discover',
        note text,
        created_at timestamp DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS prospect_ai_discovery_usage_events_workspace_created_idx
        ON prospect_ai_discovery_usage_events (workspace_user_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS prospect_ai_discovery_usage_events_workspace_reason_idx
        ON prospect_ai_discovery_usage_events (workspace_user_id, reason)`,
      // One aggregated backfill row per search; skip searches that already have discover/backfill events.
      `INSERT INTO prospect_ai_discovery_usage_events (
        workspace_user_id, search_id, units, reason, created_at
      )
      SELECT
        r.workspace_user_id,
        r.search_id,
        COUNT(*)::integer,
        'backfill',
        MIN(r.created_at)
      FROM prospect_ai_discovery_results r
      WHERE NOT EXISTS (
        SELECT 1
        FROM prospect_ai_discovery_usage_events e
        WHERE e.search_id = r.search_id
          AND e.reason IN ('discover', 'backfill')
      )
      GROUP BY r.workspace_user_id, r.search_id`,
    ].join(";\n"),
  },
  {
    tag: "0075_workspace_offers",
    sql: [
      `CREATE TABLE IF NOT EXISTS workspace_offers (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        internal_name text NOT NULL,
        display_name text NOT NULL,
        description text,
        benefits jsonb NOT NULL DEFAULT '[]'::jsonb,
        price_display text,
        billing_cadence text NOT NULL DEFAULT 'once',
        checkout_url text,
        follow_up_url text,
        availability text NOT NULL DEFAULT 'available',
        active boolean NOT NULL DEFAULT true,
        sort_order integer NOT NULL DEFAULT 0,
        category text,
        tags jsonb NOT NULL DEFAULT '[]'::jsonb,
        ai_guidance text,
        archived_at timestamp,
        created_at timestamp DEFAULT now(),
        updated_at timestamp DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS workspace_offers_user_active_sort_idx
        ON workspace_offers (user_id, active, sort_order)`,
      `CREATE INDEX IF NOT EXISTS workspace_offers_user_archived_idx
        ON workspace_offers (user_id, archived_at)`,
    ].join(";\n"),
  },
  {
    tag: "0076_email_form_source_metadata",
    sql: [
      `ALTER TABLE email_message_details ADD COLUMN IF NOT EXISTS reply_to_name text`,
      `ALTER TABLE email_message_details ADD COLUMN IF NOT EXISTS source_type text`,
      `ALTER TABLE email_message_details ADD COLUMN IF NOT EXISTS source_metadata jsonb NOT NULL DEFAULT '{}'::jsonb`,
      `CREATE INDEX IF NOT EXISTS email_message_details_source_type_idx
        ON email_message_details (source_type)
        WHERE source_type IS NOT NULL`,
    ].join(";\n"),
  },
  {
    tag: "0077_prospect_intelligence_lifecycle",
    sql: [
      `ALTER TABLE prospect_intelligence ADD COLUMN IF NOT EXISTS lifecycle_status text NOT NULL DEFAULT 'active'`,
      `ALTER TABLE prospect_intelligence ADD COLUMN IF NOT EXISTS archived_at timestamp`,
      `ALTER TABLE prospect_intelligence ADD COLUMN IF NOT EXISTS archived_by_user_id varchar REFERENCES users(id) ON DELETE SET NULL`,
      `ALTER TABLE prospect_intelligence ADD COLUMN IF NOT EXISTS archive_reason text`,
      `ALTER TABLE prospect_intelligence ADD COLUMN IF NOT EXISTS archive_note text`,
      `ALTER TABLE prospect_intelligence ADD COLUMN IF NOT EXISTS trashed_at timestamp`,
      `ALTER TABLE prospect_intelligence ADD COLUMN IF NOT EXISTS trashed_by_user_id varchar REFERENCES users(id) ON DELETE SET NULL`,
      `ALTER TABLE prospect_intelligence ADD COLUMN IF NOT EXISTS deleted_at timestamp`,
      `ALTER TABLE prospect_intelligence ADD COLUMN IF NOT EXISTS deleted_by_user_id varchar REFERENCES users(id) ON DELETE SET NULL`,
      `ALTER TABLE prospect_intelligence ADD COLUMN IF NOT EXISTS restored_at timestamp`,
      `CREATE INDEX IF NOT EXISTS prospect_intelligence_lifecycle_status_idx
        ON prospect_intelligence (lifecycle_status)`,
      `CREATE INDEX IF NOT EXISTS prospect_intelligence_archived_at_idx
        ON prospect_intelligence (archived_at)
        WHERE archived_at IS NOT NULL`,
    ].join(";\n"),
  },
  {
    tag: "0078_whatsapp_oauth_architecture_version",
    sql: `ALTER TABLE whatsapp_oauth_states ADD COLUMN IF NOT EXISTS architecture_version text NOT NULL DEFAULT 'v2'`,
  },
  {
    tag: "0079_users_inbox_new_activity",
    sql: [
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS inbox_new_activity_count integer NOT NULL DEFAULT 0`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS last_inbox_checked_at timestamp`,
    ].join(";\n"),
  },
  {
    tag: "0080_trial_expiration_email",
    sql: [
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS trial_expiration_email_sent_at timestamp`,
      `UPDATE users
        SET trial_expiration_email_sent_at = COALESCE(trial_ends_at, NOW())
        WHERE trial_expiration_email_sent_at IS NULL
          AND trial_ends_at IS NOT NULL
          AND trial_ends_at <= NOW()`,
    ].join(";\n"),
  },
  {
    tag: "0081_conversation_usage_period",
    sql: `ALTER TABLE users ADD COLUMN IF NOT EXISTS conversation_usage_period_start timestamp`,
  },
  {
    tag: "0082_shopify_onboarding_emails",
    sql: `
DO $patch$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'users'
      AND column_name = 'shopify_welcome_email_sent_at'
  ) THEN
    ALTER TABLE users ADD COLUMN IF NOT EXISTS shopify_owner_email text;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS shopify_welcome_email_sent_at timestamp;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS shopify_activation_email_day5_sent_at timestamp;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS shopify_activation_email_day10_sent_at timestamp;

    UPDATE users
    SET
      shopify_welcome_email_sent_at = COALESCE(shopify_welcome_email_sent_at, shopify_installed_at, NOW()),
      shopify_activation_email_day5_sent_at = COALESCE(shopify_activation_email_day5_sent_at, shopify_installed_at, NOW()),
      shopify_activation_email_day10_sent_at = COALESCE(shopify_activation_email_day10_sent_at, shopify_installed_at, NOW())
    WHERE shopify_installed_at IS NOT NULL;
  ELSE
    ALTER TABLE users ADD COLUMN IF NOT EXISTS shopify_owner_email text;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS shopify_welcome_email_sent_at timestamp;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS shopify_activation_email_day5_sent_at timestamp;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS shopify_activation_email_day10_sent_at timestamp;
  END IF;
END
$patch$;
`.trim(),
  },
  {
    tag: "0083_contacts_automations_paused",
    sql: `
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS automations_paused boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS automations_paused_at timestamp,
  ADD COLUMN IF NOT EXISTS automations_paused_by_user_id varchar;
DO $patch$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'contacts_automations_paused_by_user_id_users_id_fk'
  ) THEN
    ALTER TABLE contacts
      ADD CONSTRAINT contacts_automations_paused_by_user_id_users_id_fk
      FOREIGN KEY (automations_paused_by_user_id)
      REFERENCES users(id)
      ON DELETE SET NULL;
  END IF;
END
$patch$;
`.trim(),
  },
  {
    tag: "0084_shopify_shop_trials",
    sql: String.raw`
CREATE TABLE IF NOT EXISTS shopify_shop_trials (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_shop text NOT NULL,
  status text NOT NULL DEFAULT 'granted',
  block_reason text,
  trial_started_at timestamp,
  trial_ends_at timestamp,
  trial_plan text NOT NULL DEFAULT 'pro_ai',
  trial_consumed_at timestamp NOT NULL DEFAULT NOW(),
  original_user_id varchar REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamp DEFAULT NOW(),
  updated_at timestamp DEFAULT NOW()
);
ALTER TABLE shopify_shop_trials ADD COLUMN IF NOT EXISTS status text;
ALTER TABLE shopify_shop_trials ADD COLUMN IF NOT EXISTS block_reason text;
ALTER TABLE shopify_shop_trials ALTER COLUMN trial_started_at DROP NOT NULL;
ALTER TABLE shopify_shop_trials ALTER COLUMN trial_ends_at DROP NOT NULL;
UPDATE shopify_shop_trials SET status = 'backfilled' WHERE status IS NULL;
ALTER TABLE shopify_shop_trials ALTER COLUMN status SET DEFAULT 'granted';
UPDATE shopify_shop_trials SET status = 'granted' WHERE status IS NULL;
ALTER TABLE shopify_shop_trials ALTER COLUMN status SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS shopify_shop_trials_canonical_shop_uidx
  ON shopify_shop_trials (canonical_shop);
DO $status$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'shopify_shop_trials_status_check'
  ) THEN
    ALTER TABLE shopify_shop_trials
      ADD CONSTRAINT shopify_shop_trials_status_check
      CHECK (status IN ('granted', 'backfilled', 'blocked_conflict', 'blocked_unknown_history'));
  END IF;
END
$status$;
WITH source AS (
  SELECT
    u.id AS user_id,
    CASE
      WHEN u.shopify_shop IS NOT NULL AND trim(u.shopify_shop) <> '' THEN lower(trim(u.shopify_shop))
      WHEN lower(u.email) LIKE '%@shopify.whachatcrm.com'
        THEN lower(split_part(u.email, '@', 1)) || '.myshopify.com'
      ELSE NULL
    END AS canonical_shop,
    u.trial_started_at,
    u.trial_ends_at,
    COALESCE(NULLIF(trim(u.trial_plan), ''), 'pro_ai') AS trial_plan
  FROM users u
), dated AS (
  SELECT *
  FROM source
  WHERE canonical_shop ~ '^[a-z0-9][a-z0-9-]*\.myshopify\.com$'
    AND trial_started_at IS NOT NULL
    AND trial_ends_at IS NOT NULL
), chosen AS (
  SELECT DISTINCT ON (n.canonical_shop)
    n.canonical_shop, n.user_id, n.trial_started_at, n.trial_ends_at, n.trial_plan
  FROM dated n
  INNER JOIN (
    SELECT canonical_shop
    FROM dated
    GROUP BY canonical_shop
    HAVING count(DISTINCT (trial_started_at, trial_ends_at, trial_plan)) = 1
  ) ok ON ok.canonical_shop = n.canonical_shop
  ORDER BY n.canonical_shop, n.trial_started_at ASC, n.user_id ASC
)
INSERT INTO shopify_shop_trials (
  canonical_shop, status, block_reason, trial_started_at, trial_ends_at, trial_plan,
  trial_consumed_at, original_user_id, created_at, updated_at
)
SELECT canonical_shop, 'backfilled', NULL, trial_started_at, trial_ends_at, trial_plan,
       trial_started_at, user_id, NOW(), NOW()
FROM chosen
ON CONFLICT (canonical_shop) DO NOTHING;
INSERT INTO shopify_shop_trials (
  canonical_shop, status, block_reason, trial_started_at, trial_ends_at, trial_plan,
  trial_consumed_at, original_user_id, created_at, updated_at
)
SELECT d.canonical_shop, 'blocked_conflict', 'conflicting_trial_dates', NULL, NULL, 'pro_ai',
       NOW(), NULL, NOW(), NOW()
FROM (
  SELECT canonical_shop
  FROM (
    SELECT
      CASE
        WHEN shopify_shop IS NOT NULL AND trim(shopify_shop) <> '' THEN lower(trim(shopify_shop))
        WHEN lower(email) LIKE '%@shopify.whachatcrm.com'
          THEN lower(split_part(email, '@', 1)) || '.myshopify.com'
        ELSE NULL
      END AS canonical_shop,
      trial_started_at,
      trial_ends_at,
      COALESCE(NULLIF(trim(trial_plan), ''), 'pro_ai') AS trial_plan
    FROM users
  ) raw
  WHERE canonical_shop ~ '^[a-z0-9][a-z0-9-]*\.myshopify\.com$'
    AND trial_started_at IS NOT NULL
    AND trial_ends_at IS NOT NULL
  GROUP BY canonical_shop
  HAVING count(DISTINCT (trial_started_at, trial_ends_at, trial_plan)) > 1
) d
ON CONFLICT (canonical_shop) DO NOTHING;
INSERT INTO shopify_shop_trials (
  canonical_shop, status, block_reason, trial_started_at, trial_ends_at, trial_plan,
  trial_consumed_at, original_user_id, created_at, updated_at
)
SELECT v.canonical_shop, 'blocked_unknown_history', 'no_original_trial_dates', NULL, NULL, 'pro_ai',
       NOW(), NULL, NOW(), NOW()
FROM (
  SELECT DISTINCT canonical_shop
  FROM (
    SELECT
      CASE
        WHEN shopify_shop IS NOT NULL AND trim(shopify_shop) <> '' THEN lower(trim(shopify_shop))
        WHEN lower(email) LIKE '%@shopify.whachatcrm.com'
          THEN lower(split_part(email, '@', 1)) || '.myshopify.com'
        ELSE NULL
      END AS canonical_shop,
      trial_started_at,
      trial_ends_at
    FROM users
  ) raw
  WHERE canonical_shop ~ '^[a-z0-9][a-z0-9-]*\.myshopify\.com$'
) v
WHERE NOT EXISTS (
  SELECT 1
  FROM (
    SELECT
      CASE
        WHEN shopify_shop IS NOT NULL AND trim(shopify_shop) <> '' THEN lower(trim(shopify_shop))
        WHEN lower(email) LIKE '%@shopify.whachatcrm.com'
          THEN lower(split_part(email, '@', 1)) || '.myshopify.com'
        ELSE NULL
      END AS canonical_shop,
      trial_started_at,
      trial_ends_at
    FROM users
  ) dated
  WHERE dated.canonical_shop = v.canonical_shop
    AND dated.trial_started_at IS NOT NULL
    AND dated.trial_ends_at IS NOT NULL
)
ON CONFLICT (canonical_shop) DO NOTHING;
`.trim(),
  },
  {
    tag: "0085_verification_reminder",
    sql: `ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_reminder_sent_at timestamp`,
  },
  {
    tag: "0086_verification_reminder_last_sent_and_rollout",
    sql: `
ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_email_last_sent_at timestamp;
CREATE TABLE IF NOT EXISTS app_feature_rollouts (
  feature_key text PRIMARY KEY,
  active_after timestamp NOT NULL,
  created_at timestamp DEFAULT NOW()
);
INSERT INTO app_feature_rollouts (feature_key, active_after)
VALUES ('verification_reminder', NOW())
ON CONFLICT (feature_key) DO NOTHING;
`.trim(),
  },
  {
    tag: "0087_ghl_marketplace_billing",
    sql: `
ALTER TABLE ghl_marketplace_installs ADD COLUMN IF NOT EXISTS app_id text;
ALTER TABLE ghl_marketplace_installs ADD COLUMN IF NOT EXISTS marketplace_plan_id text;
ALTER TABLE ghl_marketplace_installs ADD COLUMN IF NOT EXISTS payment_status text;
ALTER TABLE ghl_marketplace_installs ADD COLUMN IF NOT EXISTS ghl_user_id text;
ALTER TABLE ghl_marketplace_installs ADD COLUMN IF NOT EXISTS previous_version_id text;
ALTER TABLE ghl_marketplace_installs ADD COLUMN IF NOT EXISTS version_id text;
ALTER TABLE ghl_marketplace_installs ADD COLUMN IF NOT EXISTS ghl_trial_on_trial boolean;
ALTER TABLE ghl_marketplace_installs ADD COLUMN IF NOT EXISTS ghl_trial_duration integer;
ALTER TABLE ghl_marketplace_installs ADD COLUMN IF NOT EXISTS ghl_trial_start_date timestamp;
ALTER TABLE ghl_marketplace_installs ADD COLUMN IF NOT EXISTS last_webhook_id text;
ALTER TABLE ghl_marketplace_installs ADD COLUMN IF NOT EXISTS last_event_occurred_at timestamp;
ALTER TABLE ghl_marketplace_installs ADD COLUMN IF NOT EXISTS last_event_type text;
ALTER TABLE ghl_marketplace_installs ADD COLUMN IF NOT EXISTS unknown_plan_warning text;
CREATE TABLE IF NOT EXISTS ghl_marketplace_webhook_dedup (
  webhook_id text PRIMARY KEY,
  event_type text NOT NULL,
  company_id text,
  location_id text,
  occurred_at timestamp,
  processed_at timestamp DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ghl_marketplace_installs_marketplace_plan_id_idx
  ON ghl_marketplace_installs (marketplace_plan_id);
CREATE INDEX IF NOT EXISTS ghl_marketplace_installs_last_webhook_id_idx
  ON ghl_marketplace_installs (last_webhook_id);
`.trim(),
  },
  {
    tag: "0088_ghl_oauth_pending_handoffs",
    sql: `
CREATE TABLE IF NOT EXISTS ghl_oauth_pending_handoffs (
  id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_token_hash TEXT NOT NULL,
  access_token_encrypted TEXT NOT NULL,
  refresh_token_encrypted TEXT,
  token_expires_at TIMESTAMP,
  scope TEXT,
  user_type TEXT,
  company_id TEXT NOT NULL,
  location_id TEXT,
  app_id TEXT,
  version_id TEXT,
  ghl_user_id TEXT,
  marketplace_install_id VARCHAR REFERENCES ghl_marketplace_installs(id) ON DELETE SET NULL,
  expires_at TIMESTAMP NOT NULL,
  consumed_at TIMESTAMP,
  consumed_by_user_id VARCHAR REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS ghl_oauth_pending_handoffs_claim_token_hash_uidx
  ON ghl_oauth_pending_handoffs (claim_token_hash);
CREATE INDEX IF NOT EXISTS ghl_oauth_pending_handoffs_expires_idx
  ON ghl_oauth_pending_handoffs (expires_at);
CREATE INDEX IF NOT EXISTS ghl_oauth_pending_handoffs_company_location_idx
  ON ghl_oauth_pending_handoffs (company_id, location_id);
`.trim(),
  },
  {
    tag: "0089_webchat_tenant_isolation",
    sql: `
ALTER TABLE users ADD COLUMN IF NOT EXISTS widget_public_id varchar;
ALTER TABLE users ADD COLUMN IF NOT EXISTS widget_public_id_rotated_at timestamp;
ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_webhook_public_id varchar;
ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_webhook_secret text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS tiktok_lead_public_id varchar;
UPDATE users
SET widget_public_id = 'wgt_' || replace(gen_random_uuid()::text, '-', '') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)
WHERE widget_public_id IS NULL OR widget_public_id = '';
UPDATE users
SET telegram_webhook_public_id = 'tgk_' || replace(gen_random_uuid()::text, '-', '') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)
WHERE telegram_webhook_public_id IS NULL OR telegram_webhook_public_id = '';
UPDATE users
SET telegram_webhook_secret = replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
WHERE telegram_webhook_secret IS NULL OR telegram_webhook_secret = '';
UPDATE users
SET tiktok_lead_public_id = 'ttk_' || replace(gen_random_uuid()::text, '-', '') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)
WHERE tiktok_lead_public_id IS NULL OR tiktok_lead_public_id = '';
CREATE UNIQUE INDEX IF NOT EXISTS users_widget_public_id_uidx ON users (widget_public_id) WHERE widget_public_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_telegram_webhook_public_id_uidx ON users (telegram_webhook_public_id) WHERE telegram_webhook_public_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_tiktok_lead_public_id_uidx ON users (tiktok_lead_public_id) WHERE tiktok_lead_public_id IS NOT NULL;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS webchat_context jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS ai_control jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS generated_by text;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS generation_meta jsonb;
ALTER TABLE flow_jobs ADD COLUMN IF NOT EXISTS user_id varchar REFERENCES users(id) ON DELETE CASCADE;
UPDATE flow_jobs
SET user_id = COALESCE(user_id, NULLIF(payload->>'userId', ''), (SELECT cf.user_id FROM chatbot_flows cf WHERE cf.id = flow_jobs.flow_id LIMIT 1))
WHERE user_id IS NULL;
CREATE INDEX IF NOT EXISTS flow_jobs_user_id_idx ON flow_jobs (user_id);
`.trim(),
  },
  {
    tag: "0090_widget_settings_neutral_default",
    sql: `ALTER TABLE users ALTER COLUMN widget_settings SET DEFAULT '{"enabled":false,"color":"#10b981","welcomeMessage":"Hi! How can we help you today?","position":"right","showOnMobile":true,"showOnDesktop":true,"triggerType":"always","triggerDelaySeconds":5,"triggerScrollPercent":50,"pageRules":[],"allowedOrigins":[],"allowAnyOrigin":false}'::jsonb`,
  },
  {
    tag: "0091_contacts_webchat_id",
    sql: `
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS webchat_id text;
UPDATE contacts
SET webchat_id = NULLIF(custom_fields->>'webchatVisitorId', '')
WHERE (webchat_id IS NULL OR webchat_id = '')
  AND custom_fields->>'webchatVisitorId' IS NOT NULL
  AND custom_fields->>'webchatVisitorId' <> '';
UPDATE contacts
SET webchat_id = phone
WHERE (webchat_id IS NULL OR webchat_id = '')
  AND source = 'webchat'
  AND phone IS NOT NULL
  AND phone <> ''
  AND (
    phone ~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    OR phone LIKE 'visitor_%'
    OR phone LIKE 'wchat_%'
    OR phone LIKE 'agent_page_%'
  );
UPDATE contacts
SET custom_fields = jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{webchatVisitorId}', to_jsonb(webchat_id), true)
WHERE webchat_id IS NOT NULL
  AND webchat_id <> ''
  AND COALESCE(custom_fields->>'webchatVisitorId', '') = '';
CREATE INDEX IF NOT EXISTS contacts_user_id_webchat_id_idx
  ON contacts (user_id, webchat_id)
  WHERE webchat_id IS NOT NULL AND webchat_id <> '';
CREATE INDEX IF NOT EXISTS contacts_user_id_webchat_visitor_jsonb_idx
  ON contacts (user_id, (custom_fields->>'webchatVisitorId'))
  WHERE custom_fields->>'webchatVisitorId' IS NOT NULL
    AND custom_fields->>'webchatVisitorId' <> '';
CREATE INDEX IF NOT EXISTS contacts_user_id_webchat_visitor_source_idx
  ON contacts (user_id, (source_details->>'webchatVisitorId'))
  WHERE source_details->>'webchatVisitorId' IS NOT NULL
    AND source_details->>'webchatVisitorId' <> '';
`.trim(),
  },
  {
    tag: "0091b_contacts_webchat_id_unique",
    sql: `
CREATE UNIQUE INDEX IF NOT EXISTS contacts_user_id_webchat_id_uidx
  ON contacts (user_id, webchat_id)
  WHERE webchat_id IS NOT NULL AND webchat_id <> '';
`.trim(),
  },
  // 0092 matches migrations/0092_workspace_marketing_assets.sql (CREATE IF NOT EXISTS).
  // Rollback: do not DROP in production. Soft-delete/disable is the operational rollback.
  // DROP TABLE would lose library metadata only; historical messages keep their own media keys.
  {
    tag: "0092_workspace_marketing_assets",
    sql: [
      `CREATE TABLE IF NOT EXISTS workspace_marketing_assets (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        display_name text NOT NULL,
        description text,
        language text NOT NULL DEFAULT 'all',
        topics jsonb NOT NULL DEFAULT '[]'::jsonb,
        enabled boolean NOT NULL DEFAULT true,
        kind text NOT NULL,
        mime_type text NOT NULL,
        original_filename text NOT NULL,
        media_url text NOT NULL,
        media_storage_key text NOT NULL,
        media_size integer NOT NULL DEFAULT 0,
        deleted_at timestamp,
        created_at timestamp DEFAULT now(),
        updated_at timestamp DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS workspace_marketing_assets_user_enabled_idx
        ON workspace_marketing_assets (user_id, enabled, deleted_at)`,
      `CREATE INDEX IF NOT EXISTS workspace_marketing_assets_user_created_idx
        ON workspace_marketing_assets (user_id, created_at)`,
    ].join(";\n"),
  },
  // 0093 matches migrations/0093_seo_intelligence.sql. These tables must exist
  // before admin routes are served or the scheduled read-only import can run.
  {
    tag: "0093_seo_intelligence",
    sql: [
      `CREATE TABLE IF NOT EXISTS seo_search_snapshots (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(), property_id text NOT NULL DEFAULT '__legacy_unscoped__', reporting_date date NOT NULL,
        query text NOT NULL, page text NOT NULL, clicks double precision NOT NULL DEFAULT 0,
        impressions double precision NOT NULL DEFAULT 0, ctr double precision NOT NULL DEFAULT 0,
        position double precision NOT NULL DEFAULT 0, imported_at timestamp NOT NULL DEFAULT now()
      )`,
      `ALTER TABLE seo_search_snapshots ADD COLUMN IF NOT EXISTS property_id text NOT NULL DEFAULT '__legacy_unscoped__'`,
      `DROP INDEX IF EXISTS seo_search_snapshots_date_query_page_uidx`,
      `CREATE INDEX IF NOT EXISTS seo_search_snapshots_property_date_idx ON seo_search_snapshots(property_id, reporting_date)`,
      `CREATE TABLE IF NOT EXISTS seo_search_daily_totals (
        property_id text NOT NULL DEFAULT '__legacy_unscoped__', reporting_date date NOT NULL, clicks double precision NOT NULL DEFAULT 0,
        impressions double precision NOT NULL DEFAULT 0, ctr double precision NOT NULL DEFAULT 0,
        position double precision NOT NULL DEFAULT 0, imported_at timestamp NOT NULL DEFAULT now()
      )`,
      `ALTER TABLE seo_search_daily_totals ADD COLUMN IF NOT EXISTS property_id text NOT NULL DEFAULT '__legacy_unscoped__'`,
      `ALTER TABLE seo_search_daily_totals DROP CONSTRAINT IF EXISTS seo_search_daily_totals_pkey`,
      `DROP INDEX IF EXISTS seo_search_daily_totals_date_idx`,
      `CREATE UNIQUE INDEX IF NOT EXISTS seo_search_daily_totals_property_date_uidx ON seo_search_daily_totals(property_id, reporting_date)`,
      `CREATE INDEX IF NOT EXISTS seo_search_daily_totals_property_date_idx ON seo_search_daily_totals(property_id, reporting_date)`,
      `CREATE TABLE IF NOT EXISTS seo_sync_runs (
        id varchar PRIMARY KEY DEFAULT gen_random_uuid(), property_id text NOT NULL DEFAULT '__legacy_unscoped__', status text NOT NULL DEFAULT 'running',
        trigger text NOT NULL DEFAULT 'scheduled', start_date date NOT NULL, end_date date NOT NULL,
        rows_imported integer NOT NULL DEFAULT 0, pages_completed integer NOT NULL DEFAULT 0,
        error_code text, error_message text, started_at timestamp NOT NULL DEFAULT now(), completed_at timestamp
      )`,
      `ALTER TABLE seo_sync_runs ADD COLUMN IF NOT EXISTS property_id text NOT NULL DEFAULT '__legacy_unscoped__'`,
      `DROP INDEX IF EXISTS seo_sync_runs_started_idx`,
      `CREATE INDEX IF NOT EXISTS seo_sync_runs_property_started_idx ON seo_sync_runs(property_id, started_at)`,
      `CREATE TABLE IF NOT EXISTS seo_scheduled_sync_claims (
        property_id text NOT NULL, reporting_day date NOT NULL, status text NOT NULL DEFAULT 'running',
        lease_token text NOT NULL, lease_expires_at timestamp NOT NULL, attempts integer NOT NULL DEFAULT 1,
        last_error text, created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now()
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS seo_scheduled_sync_claims_property_day_uidx ON seo_scheduled_sync_claims(property_id, reporting_day)`,
      `CREATE INDEX IF NOT EXISTS seo_scheduled_sync_claims_lease_idx ON seo_scheduled_sync_claims(status, lease_expires_at)`,
      `CREATE TABLE IF NOT EXISTS seo_sync_execution_leases (
        property_id text PRIMARY KEY, lease_token text NOT NULL, trigger text NOT NULL,
        lease_expires_at timestamp NOT NULL, run_id varchar, created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now()
      )`,
      `ALTER TABLE seo_sync_execution_leases ADD COLUMN IF NOT EXISTS run_id varchar`,
      `CREATE INDEX IF NOT EXISTS seo_sync_execution_leases_expiry_idx ON seo_sync_execution_leases(lease_expires_at)`,
    ].join(";\n"),
  },
  // 0094 replaces every B-tree containing unbounded query/page text. The old
  // unique index remains in place until backfill, collision validation, and the
  // bounded unique index have all succeeded.
  {
    tag: "0094_seo_snapshot_bounded_key",
    sql: [
      `CREATE EXTENSION IF NOT EXISTS pgcrypto`,
      `ALTER TABLE seo_search_snapshots ADD COLUMN IF NOT EXISTS natural_key_hash text`,
      `UPDATE seo_search_snapshots
        SET natural_key_hash = encode(digest(convert_to(query, 'UTF8') || decode('00', 'hex') || convert_to(page, 'UTF8'), 'sha256'), 'hex')
        WHERE natural_key_hash IS NULL`,
      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM seo_search_snapshots
          GROUP BY property_id, reporting_date, natural_key_hash
          HAVING COUNT(DISTINCT (query, page)) > 1
        ) THEN
          RAISE EXCEPTION 'seo_search_snapshots natural key hash collision detected';
        END IF;
      END $$`,
      `CREATE UNIQUE INDEX IF NOT EXISTS seo_search_snapshots_property_date_hash_uidx
        ON seo_search_snapshots(property_id, reporting_date, natural_key_hash)`,
      `ALTER TABLE seo_search_snapshots ALTER COLUMN natural_key_hash SET NOT NULL`,
      `DROP INDEX IF EXISTS seo_search_snapshots_property_date_query_page_uidx`,
      `DROP INDEX IF EXISTS seo_search_snapshots_property_query_idx`,
      `DROP INDEX IF EXISTS seo_search_snapshots_property_date_query_idx`,
      `DROP INDEX IF EXISTS seo_search_snapshots_property_date_page_idx`,
    ].join(";\n"),
  },
  {
    tag: "0095_seo_action_planner",
    sql: [
      { step: "create-analysis-runs-table", sql: `
CREATE TABLE IF NOT EXISTS seo_analysis_runs (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), property_id text NOT NULL, status text NOT NULL DEFAULT 'running', trigger text NOT NULL DEFAULT 'manual',
 lease_token text NOT NULL, lease_expires_at timestamp NOT NULL, diagnostics jsonb NOT NULL DEFAULT '{}'::jsonb,
 failure_category text, started_at timestamp NOT NULL DEFAULT now(), completed_at timestamp
);
` },
      { step: "index-analysis-runs-active-property", sql: `
CREATE UNIQUE INDEX IF NOT EXISTS seo_analysis_runs_active_property_uidx ON seo_analysis_runs(property_id) WHERE status = 'running';
` },
      { step: "index-analysis-runs-property-started", sql: `
CREATE INDEX IF NOT EXISTS seo_analysis_runs_property_started_idx ON seo_analysis_runs(property_id, started_at);
` },
      { step: "create-opportunities-table", sql: `
CREATE TABLE IF NOT EXISTS seo_opportunities (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), property_id text NOT NULL, cluster_key varchar(64) NOT NULL, target_page text NOT NULL,
 query_cluster jsonb NOT NULL, opportunity_type text NOT NULL, current_metrics jsonb NOT NULL, previous_metrics jsonb NOT NULL,
 priority_score double precision NOT NULL, confidence_score double precision NOT NULL, estimated_upside double precision NOT NULL,
 reason text NOT NULL, evidence jsonb NOT NULL, detected_at timestamp NOT NULL DEFAULT now(), refreshed_at timestamp NOT NULL DEFAULT now()
);
` },
      { step: "index-opportunities-property-cluster", sql: `
CREATE INDEX IF NOT EXISTS seo_opportunities_property_cluster_idx ON seo_opportunities(property_id, cluster_key, detected_at);
` },
      { step: "create-page-snapshots-table", sql: `
CREATE TABLE IF NOT EXISTS seo_page_snapshots (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), property_id text NOT NULL, page_url text NOT NULL, content_fingerprint varchar(64) NOT NULL,
 title text, meta_description text, canonical_url text, headings jsonb NOT NULL DEFAULT '[]'::jsonb, sections jsonb NOT NULL DEFAULT '[]'::jsonb,
 structured_data jsonb NOT NULL DEFAULT '[]'::jsonb, internal_links jsonb NOT NULL DEFAULT '[]'::jsonb, deficiencies jsonb NOT NULL DEFAULT '[]'::jsonb,
 metrics jsonb NOT NULL DEFAULT '{}'::jsonb, captured_at timestamp NOT NULL DEFAULT now()
);
` },
      { step: "index-page-snapshots-property-fingerprint", sql: `
CREATE INDEX IF NOT EXISTS seo_page_snapshots_property_page_hash_idx ON seo_page_snapshots(property_id, content_fingerprint);
` },
      { step: "create-competitor-config-table", sql: `
CREATE TABLE IF NOT EXISTS seo_competitor_config (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), property_id text NOT NULL, domain text NOT NULL, page_url text, enabled boolean NOT NULL DEFAULT true, created_at timestamp NOT NULL DEFAULT now()
);
` },
      { step: "index-competitor-config-identity", sql: `
CREATE UNIQUE INDEX IF NOT EXISTS seo_competitor_config_property_domain_page_uidx ON seo_competitor_config(property_id, domain, COALESCE(page_url, ''));
` },
      { step: "create-competitor-snapshots-table", sql: `
CREATE TABLE IF NOT EXISTS seo_competitor_snapshots (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), property_id text NOT NULL, query_hash varchar(64) NOT NULL, page_hash varchar(64) NOT NULL, url text NOT NULL, domain text NOT NULL,
 result_position integer, signals jsonb NOT NULL, status text NOT NULL, failure_category text, fetched_at timestamp NOT NULL DEFAULT now(), expires_at timestamp NOT NULL
);
` },
      { step: "index-competitor-snapshots-cache", sql: `
CREATE UNIQUE INDEX IF NOT EXISTS seo_competitor_snapshots_cache_uidx ON seo_competitor_snapshots(property_id, query_hash, page_hash);
` },
      { step: "create-actions-table", sql: `
CREATE TABLE IF NOT EXISTS seo_actions (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), property_id text NOT NULL, opportunity_id varchar NOT NULL REFERENCES seo_opportunities(id), idempotency_key varchar(64) NOT NULL,
 target_page text NOT NULL, query_cluster jsonb NOT NULL, action_type text NOT NULL, status text NOT NULL DEFAULT 'detected', risk text NOT NULL,
 confidence double precision NOT NULL, expected_benefit text NOT NULL, original_content_fingerprint varchar(64) NOT NULL,
 current_version integer NOT NULL DEFAULT 1, approved_by varchar, approved_at timestamp, rejected_by varchar, rejected_at timestamp, rejection_reason text,
 stale_at timestamp, created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now()
);
` },
      { step: "index-actions-open-idempotency", sql: `
CREATE UNIQUE INDEX IF NOT EXISTS seo_actions_open_idempotency_uidx ON seo_actions(property_id, idempotency_key) WHERE status IN ('detected','researching','proposed','approved');
` },
      { step: "index-actions-property-status", sql: `
CREATE INDEX IF NOT EXISTS seo_actions_property_status_idx ON seo_actions(property_id, status, updated_at);
` },
      { step: "create-action-versions-table", sql: `
CREATE TABLE IF NOT EXISTS seo_action_versions (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), action_id varchar NOT NULL REFERENCES seo_actions(id), version integer NOT NULL, proposal jsonb NOT NULL,
 ai_provider text NOT NULL, ai_model text NOT NULL, prompt_version text NOT NULL, created_at timestamp NOT NULL DEFAULT now(), UNIQUE(action_id, version)
);
` },
      { step: "create-action-evidence-table", sql: `
CREATE TABLE IF NOT EXISTS seo_action_evidence (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), action_id varchar NOT NULL REFERENCES seo_actions(id), evidence_type text NOT NULL, reference_id varchar NOT NULL,
 summary text NOT NULL, created_at timestamp NOT NULL DEFAULT now()
);
` },
      { step: "create-action-events-table", sql: `
CREATE TABLE IF NOT EXISTS seo_action_events (
 id bigserial PRIMARY KEY, action_id varchar NOT NULL REFERENCES seo_actions(id), from_status text, to_status text NOT NULL, actor_id varchar,
 reason text, safe_metadata jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamp NOT NULL DEFAULT now()
);
` },
      { step: "index-action-events-action-created", sql: `
CREATE INDEX IF NOT EXISTS seo_action_events_action_created_idx ON seo_action_events(action_id, created_at);
` },
    ],

  },
  {
    tag: "0096_seo_action_refresh_snapshots",
    sql: [
      `ALTER TABLE seo_action_versions ADD COLUMN IF NOT EXISTS page_snapshot_id varchar REFERENCES seo_page_snapshots(id)`,
      `CREATE INDEX IF NOT EXISTS seo_action_versions_page_snapshot_idx ON seo_action_versions(page_snapshot_id)`,
    ].join(";\n"),
  },
  {
    tag: "0097_seo_action_orphan_repair",
    sql: `
-- Preserve but quarantine legacy actions that committed before version/event creation.
INSERT INTO seo_action_events (action_id, from_status, to_status, reason, safe_metadata)
SELECT a.id, a.status, 'failed', 'Initial recommendation version was not committed', '{"failureCategory":"ORPHANED_INITIAL_VERSION_REPAIRED"}'::jsonb
FROM seo_actions a
WHERE NOT EXISTS (SELECT 1 FROM seo_action_versions v WHERE v.action_id = a.id)
  AND NOT EXISTS (SELECT 1 FROM seo_action_events e WHERE e.action_id = a.id AND e.safe_metadata->>'failureCategory' = 'ORPHANED_INITIAL_VERSION_REPAIRED');
UPDATE seo_actions a SET status = 'failed', updated_at = NOW()
WHERE NOT EXISTS (SELECT 1 FROM seo_action_versions v WHERE v.action_id = a.id);
`
  },
  {
    tag: "0098_seo_action_refresh_leases",
    sql: `
ALTER TABLE seo_actions ADD COLUMN IF NOT EXISTS refresh_lease_token text;
ALTER TABLE seo_actions ADD COLUMN IF NOT EXISTS refresh_started_at timestamp;
ALTER TABLE seo_actions ADD COLUMN IF NOT EXISTS refresh_lease_expires_at timestamp;
ALTER TABLE seo_actions ADD COLUMN IF NOT EXISTS refresh_failure_category text;
CREATE INDEX IF NOT EXISTS seo_actions_refresh_lease_idx ON seo_actions(property_id, status, refresh_lease_expires_at);
-- Recovery is intentionally deferred to 0100, which distinguishes active, expired, and conservatively abandoned legacy claims.
`
  },
  {
    tag: "0099_seo_immutable_evidence",
    sql: `
ALTER TABLE seo_action_versions ADD COLUMN IF NOT EXISTS evidence_snapshot jsonb;
-- Best-effort legacy baseline: exact pre-0099 evidence may already have been overwritten and cannot be reconstructed.
UPDATE seo_action_versions v SET evidence_snapshot=jsonb_build_object(
  'opportunityId',o.id,'opportunityType',o.opportunity_type,'queryCluster',o.query_cluster,'targetPage',o.target_page,
  'currentMetrics',o.current_metrics,'previousMetrics',o.previous_metrics,'priorityScore',o.priority_score,
  'confidenceScore',o.confidence_score,'estimatedUpside',o.estimated_upside,'reason',o.reason,'evidence',o.evidence,
  'contentFingerprint',a.original_content_fingerprint,'pageSnapshotId',v.page_snapshot_id)
FROM seo_actions a JOIN seo_opportunities o ON o.id=a.opportunity_id
WHERE v.action_id=a.id AND v.evidence_snapshot IS NULL;
ALTER TABLE seo_action_versions ALTER COLUMN evidence_snapshot SET NOT NULL;
DROP INDEX IF EXISTS seo_opportunities_property_cluster_uidx;
CREATE INDEX IF NOT EXISTS seo_opportunities_property_cluster_idx ON seo_opportunities(property_id,cluster_key,detected_at);
`
  },
  {
    tag: "0100_seo_refresh_return_and_stale_rotation",
    sql: `
ALTER TABLE seo_actions ADD COLUMN IF NOT EXISTS refresh_return_status text;
ALTER TABLE seo_actions ADD COLUMN IF NOT EXISTS stale_checked_at timestamp;
ALTER TABLE seo_actions ADD COLUMN IF NOT EXISTS stale_check_retry_at timestamp;
CREATE INDEX IF NOT EXISTS seo_actions_stale_rotation_idx ON seo_actions(property_id,status,stale_check_retry_at,stale_checked_at,id);
-- Recover only expired leased claims or conservative 30-minute-old pre-lease rows. Never touch active leases.
INSERT INTO seo_action_events (action_id,from_status,to_status,reason,safe_metadata)
SELECT a.id,'researching',CASE WHEN a.refresh_return_status IN ('proposed','revision_required') THEN a.refresh_return_status WHEN a.stale_at IS NOT NULL THEN 'revision_required' ELSE 'proposed' END,
 'Abandoned refresh claim recovered',jsonb_build_object('refreshRecovery',true,'failureCategory','ABANDONED_REFRESH_RECOVERED','claimTokenHash',CASE WHEN a.refresh_lease_token IS NULL THEN 'legacy' ELSE encode(digest(a.refresh_lease_token,'sha256'),'hex') END)
FROM seo_actions a WHERE a.status='researching' AND (
 (a.refresh_lease_token IS NOT NULL AND a.refresh_lease_expires_at<=NOW()) OR
 (a.refresh_lease_token IS NULL AND a.refresh_lease_expires_at IS NULL AND a.updated_at<=NOW()-INTERVAL '30 minutes'))
AND NOT EXISTS (SELECT 1 FROM seo_action_events e WHERE e.action_id=a.id AND e.safe_metadata->>'failureCategory'='ABANDONED_REFRESH_RECOVERED' AND e.safe_metadata->>'claimTokenHash'=CASE WHEN a.refresh_lease_token IS NULL THEN 'legacy' ELSE encode(digest(a.refresh_lease_token,'sha256'),'hex') END);
UPDATE seo_actions a SET status=CASE WHEN refresh_return_status IN ('proposed','revision_required') THEN refresh_return_status WHEN stale_at IS NOT NULL THEN 'revision_required' ELSE 'proposed' END,
 refresh_failure_category='ABANDONED_REFRESH_RECOVERED',refresh_lease_token=NULL,refresh_started_at=NULL,refresh_lease_expires_at=NULL,refresh_return_status=NULL,updated_at=NOW()
WHERE status='researching' AND ((refresh_lease_token IS NOT NULL AND refresh_lease_expires_at<=NOW()) OR
 (refresh_lease_token IS NULL AND refresh_lease_expires_at IS NULL AND updated_at<=NOW()-INTERVAL '30 minutes'));
`
  },
  {
    tag: "0101_seo_revision_identity_reservation",
    sql: `
CREATE UNIQUE INDEX IF NOT EXISTS seo_actions_reserved_idempotency_uidx ON seo_actions(property_id,idempotency_key)
WHERE status IN ('detected','researching','proposed','approved','revision_required');
DROP INDEX IF EXISTS seo_actions_open_idempotency_uidx;
`
  },
  {
    tag: "0102_seo_automation_and_github_execution",
    sql: `
CREATE TABLE IF NOT EXISTS seo_scheduled_analysis_claims (
 property_id text NOT NULL, reporting_day date NOT NULL, sync_run_id varchar NOT NULL REFERENCES seo_sync_runs(id),
 status text NOT NULL DEFAULT 'running', lease_token text NOT NULL, lease_expires_at timestamp NOT NULL,
 analysis_run_id varchar REFERENCES seo_analysis_runs(id), last_error text,
 created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS seo_scheduled_analysis_claims_property_day_uidx ON seo_scheduled_analysis_claims(property_id,reporting_day);
CREATE INDEX IF NOT EXISTS seo_scheduled_analysis_claims_lease_idx ON seo_scheduled_analysis_claims(status,lease_expires_at);
CREATE TABLE IF NOT EXISTS seo_github_executions (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), action_id varchar NOT NULL REFERENCES seo_actions(id), action_version integer NOT NULL,
 status text NOT NULL DEFAULT 'pending', lease_token text, lease_expires_at timestamp, branch_name text, commit_sha varchar(64),
 pr_number integer, pr_url text, error_message text, started_at timestamp, completed_at timestamp,
 created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now(), UNIQUE(action_id,action_version)
);
CREATE INDEX IF NOT EXISTS seo_github_executions_status_lease_idx ON seo_github_executions(status,lease_expires_at,created_at);
`
  },
  { tag: "0103_seo_publication_tracking", sql: `
ALTER TABLE seo_github_executions ADD COLUMN IF NOT EXISTS publication_requested_at timestamp;
ALTER TABLE seo_github_executions ADD COLUMN IF NOT EXISTS publication_requested_by text;
ALTER TABLE seo_github_executions ADD COLUMN IF NOT EXISTS merge_sha varchar(64);
ALTER TABLE seo_github_executions ADD COLUMN IF NOT EXISTS live_at timestamp;
ALTER TABLE seo_github_executions ADD COLUMN IF NOT EXISTS performance jsonb NOT NULL DEFAULT '{}';
ALTER TABLE seo_github_executions ADD COLUMN IF NOT EXISTS failure_code text;
CREATE INDEX IF NOT EXISTS seo_github_publication_idx ON seo_github_executions(status,publication_requested_at,lease_expires_at);
` },
  { tag: "0114_prospect_link_rendering_snapshot", sql: `-- Legacy authored snapshots retain their complete URL tokens. New drafts capture their mode and approved URL.
ALTER TABLE prospect_outreach_queue_items ADD COLUMN IF NOT EXISTS link_rendering_snapshot jsonb NOT NULL DEFAULT '{"campaignLinkUrl":"","preserveAuthoredUrls":true}'::jsonb;
` },
  { tag: "20261126_workspace_pipeline_layouts", sql: `
CREATE TABLE IF NOT EXISTS workspace_pipeline_layouts (
  workspace_id varchar PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  stages jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
` },
  { tag: "20261126_custom_pipeline_stages", sql: `
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS pipeline_custom_stage_id text;
CREATE OR REPLACE FUNCTION clear_custom_pipeline_stage_on_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.pipeline_stage IS DISTINCT FROM OLD.pipeline_stage
     AND NEW.pipeline_custom_stage_id IS NOT DISTINCT FROM OLD.pipeline_custom_stage_id THEN
    NEW.pipeline_custom_stage_id := NULL;
  END IF;
  RETURN NEW;
END;
$$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'contacts'::regclass AND tgname = 'contacts_clear_custom_pipeline_stage' AND NOT tgisinternal) THEN
    CREATE TRIGGER contacts_clear_custom_pipeline_stage BEFORE UPDATE OF pipeline_stage ON contacts
      FOR EACH ROW EXECUTE FUNCTION clear_custom_pipeline_stage_on_transition();
  END IF;
END;
$$;
` },
  { tag: "20261126_reply_recommendation_dismissal", sql: `
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS dismissed_reply_message_at text;
` },
];

async function probePublicListingSchemaColumns(): Promise<boolean> {
  try {
    await db.execute(sql`
      SELECT
        l.listing_compliance,
        l.publish_publicly,
        l.published_at,
        w.publish_listings_publicly,
        w.agent_page_profile_enabled,
        w.agent_page_slug
      FROM inventory_listings l
      INNER JOIN ai_business_knowledge w ON w.user_id = l.user_id
      LIMIT 0
    `);
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[StartupSchema] FATAL: public listing schema probe failed", { message });
    return false;
  }
}

export async function applyStartupSchemaPatches(): Promise<{
  whatsappAccountHealthPatchOk: boolean;
  rgeProviderHealthPatchOk: boolean;
  publicListingSchemaReady: boolean;
  trialExpirationEmailPatchOk: boolean;
  contactsAutomationsPausedPatchOk: boolean;
  verificationReminderPatchOk: boolean;
  shopifyShopTrialLedgerPatchOk: boolean;
  seoIntelligencePatchOk: boolean;
}> {
  const patchResults = new Map<string, boolean>();

  for (const patch of STARTUP_COLUMN_PATCHES) {
    let failingStep = "apply-patch";
    try {
      const steps = typeof patch.sql === "string"
        ? [{ step: "apply-patch", sql: patch.sql }]
        : patch.sql;
      for (const step of steps) {
        failingStep = step.step;
        await db.execute(sql.raw(step.sql));
      }
      console.log(`[StartupSchema] OK ${patch.tag}`);
      patchResults.set(patch.tag, true);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const diagnostic = safeDatabaseErrorDiagnostic(err, failingStep);
      patchResults.set(patch.tag, false);
      if (REQUIRED_PUBLIC_LISTING_PATCH_TAGS.has(patch.tag)) {
        console.error(
          `[StartupSchema] FATAL: required public listing patch failed: ${patch.tag}`,
          { code: diagnostic.code, message },
        );
      } else if (/^0(?:09[3-9]|10[0-2])_seo/.test(patch.tag)) {
        console.error(`[StartupSchema] FAILED ${patch.tag}`, {
          ...diagnostic,
          message: "SEO schema patch failed; database details redacted",
        });
      } else {
        console.error(`[StartupSchema] FAILED ${patch.tag}`, { code: diagnostic.code, message });
      }
    }
  }

  const requiredPatchesOk = [...REQUIRED_PUBLIC_LISTING_PATCH_TAGS].every(
    (tag) => patchResults.get(tag) === true,
  );

  let ready = false;
  if (requiredPatchesOk) {
    ready = await probePublicListingSchemaColumns();
    if (!ready) {
      console.error(
        "[StartupSchema] FATAL: public listing routes must not serve until the required schema is ready",
      );
    }
  } else {
    console.error(
      "[StartupSchema] FATAL: public listing / agent page routes blocked — required schema patches failed",
    );
  }

  setPublicListingSchemaReady(ready);

  const shopifyShopTrialLedgerPatchOk = patchResults.get("0084_shopify_shop_trials") === true;
  if (shopifyShopTrialLedgerPatchOk) {
    await logShopifyShopTrialLedgerCounts();
    await ensureUsersShopifyShopUniqueIndex();
    setShopifyShopTrialLedgerReady(true);
  } else {
    setShopifyShopTrialLedgerReady(false);
    console.error(
      "[StartupSchema] FATAL: Shopify shop trial ledger patch 0084 did not succeed — OAuth must not grant trials",
    );
  }

  return {
    whatsappAccountHealthPatchOk: patchResults.get("whatsapp_account_health") === true,
    rgeProviderHealthPatchOk: patchResults.get("rge_provider_health") === true,
    publicListingSchemaReady: ready,
    trialExpirationEmailPatchOk: patchResults.get("0080_trial_expiration_email") === true,
    contactsAutomationsPausedPatchOk: patchResults.get("0083_contacts_automations_paused") === true,
    verificationReminderPatchOk:
      patchResults.get("0085_verification_reminder") === true &&
      patchResults.get("0086_verification_reminder_last_sent_and_rollout") === true,
    shopifyShopTrialLedgerPatchOk,
    seoIntelligencePatchOk: seoIntelligencePatchesReady(patchResults),
  };
}

export function seoIntelligencePatchesReady(results: ReadonlyMap<string, boolean>) {
  return ["0093_seo_intelligence", "0094_seo_snapshot_bounded_key", "0095_seo_action_planner", "0096_seo_action_refresh_snapshots", "0097_seo_action_orphan_repair", "0098_seo_action_refresh_leases", "0099_seo_immutable_evidence", "0100_seo_refresh_return_and_stale_rotation", "0101_seo_revision_identity_reservation", "0102_seo_automation_and_github_execution", "0103_seo_publication_tracking"].every(tag => results.get(tag) === true);
}
