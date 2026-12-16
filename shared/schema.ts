import type { WhatsAppHealthRecord } from "./whatsappAccountHealth";
import { sql } from "drizzle-orm";
import { pgTable, text, varchar, integer, bigint, bigserial, timestamp, boolean, jsonb, numeric, json, index, unique, uniqueIndex, doublePrecision, date, primaryKey, check } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { uuid } from "drizzle-orm/pg-core";
import type { PipelineStageLayout } from "./pipelineLayout";

// Subscription plan types
export type SubscriptionPlan = 'free' | 'starter' | 'pro';

// Throttle limits for high-volume conversations
export const CONVERSATION_THROTTLE = {
  maxMessagesPerWindow: 100, // Max messages per 24-hour conversation window
  warningThreshold: 80, // Warn at 80 messages
} as const;

// Plan limits configuration
export const PLAN_LIMITS = {
  free: {
    name: 'Free',
    price: 0,
    conversationsPerMonth: 50,
    isLifetimeLimit: false,
    maxUsers: 1,
    maxWhatsappNumbers: 1,
    canSendMessages: true,
    followUpsEnabled: false,
    emailNotifications: false,
    pushNotifications: false,
    teamInbox: true, // read-only shared inbox
    assignmentEnabled: false,
    workflowsEnabled: false,
    integrationsEnabled: true,
    maxWebhooks: 0,
    templatesEnabled: true,
    chatbotEnabled: false,
  },
  starter: {
    name: 'Starter',
    price: 19,
    conversationsPerMonth: 500,
    isLifetimeLimit: false,
    maxUsers: 3,
    maxWhatsappNumbers: 1,
    canSendMessages: true,
    followUpsEnabled: true,
    emailNotifications: true,
    pushNotifications: true,
    teamInbox: true,
    assignmentEnabled: false,
    workflowsEnabled: true, // Basic Automations (workflows & sequences)
    integrationsEnabled: true,
    maxWebhooks: 3,
    templatesEnabled: true,
    chatbotEnabled: true, // Visual chatbot builder
  },
  pro: {
    name: 'Pro',
    price: 49,
    conversationsPerMonth: 2000,
    isLifetimeLimit: false,
    maxUsers: -1, // Unlimited team members
    maxWhatsappNumbers: 5,
    canSendMessages: true,
    followUpsEnabled: true,
    emailNotifications: true,
    pushNotifications: true,
    teamInbox: true,
    assignmentEnabled: true, // Pro feature: conversation assignment
    workflowsEnabled: true, // Advanced Automations (full builder; UI may still gate extras)
    integrationsEnabled: true,
    maxWebhooks: 10,
    templatesEnabled: true, // Basic WhatsApp templates on all plans; campaign/bulk stays on workflowsEnabled
    chatbotEnabled: true, // Visual chatbot builder
  },
} as const;

export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  password: text("password").notNull(),
  avatarUrl: text("avatar_url"), // User profile picture URL
  pushEnabled: boolean("push_enabled").default(false),
  emailEnabled: boolean("email_enabled").default(false),
  pushSubscription: jsonb("push_subscription"),
  twilioAccountSid: text("twilio_account_sid"),
  twilioAuthToken: text("twilio_auth_token"),
  twilioWhatsappNumber: text("twilio_whatsapp_number"),
  twilioConnected: boolean("twilio_connected").default(false),
  // Meta WhatsApp Business API fields
  metaAccessToken: text("meta_access_token"),
  metaPhoneNumberId: text("meta_phone_number_id"),
  metaBusinessAccountId: text("meta_business_account_id"),
  metaAppSecret: text("meta_app_secret"),
  metaWebhookVerifyToken: text("meta_webhook_verify_token"),
  metaConnected: boolean("meta_connected").default(false),
  /** embedded_signup | coexistence | manual_legacy — how Meta WhatsApp was connected */
  metaConnectionType: text("meta_connection_type"),
  metaTokenExpiresAt: timestamp("meta_token_expires_at"),
  metaWebhookSubscribed: boolean("meta_webhook_subscribed").default(false),
  metaWebhookLastCheckedAt: timestamp("meta_webhook_last_checked_at"),
  /** connected | needs_attention | failed | disconnected | pending */
  metaIntegrationStatus: text("meta_integration_status"),
  metaAccountHealth: jsonb("meta_account_health").$type<WhatsAppHealthRecord>(),
  metaLastErrorCode: text("meta_last_error_code"),
  metaLastErrorMessage: text("meta_last_error_message"),
  /** Safe structured diagnostics from last Embedded Signup OAuth completion attempt (no secrets/tokens). */
  metaLastOAuthDebug: jsonb("meta_last_oauth_debug"),
  metaDisplayPhoneNumber: text("meta_display_phone_number"),
  metaVerifiedName: text("meta_verified_name"),
  // Active provider selection
  whatsappProvider: text("whatsapp_provider").default("twilio"), // 'twilio' or 'meta'
  // Subscription fields
  // Legacy: used by older code/admin UI. Do not use as billing source-of-truth.
  subscriptionPlan: text("subscription_plan").default("free"),
  // Billing-derived plan (Stripe/Shopify only)
  billingPlan: text("billing_plan").default("free"),
  // Admin override plan (takes precedence if enabled)
  planOverride: text("plan_override"),
  planOverrideEnabled: boolean("plan_override_enabled").default(false),
  /** Admin-only: force AI Brain access on/off regardless of Stripe/Shopify (does not cancel billing). */
  aiBrainEntitlementOverrideEnabled: boolean("ai_brain_entitlement_override_enabled").default(false),
  aiBrainEntitlementOverrideGrant: boolean("ai_brain_entitlement_override_grant").default(false),
  /** Admin-only: force Growth Engine eligibility on/off (access only; does not change subscriptions). */
  growthEngineEntitlementOverrideEnabled: boolean("growth_engine_entitlement_override_enabled").default(false),
  growthEngineEntitlementOverrideGrant: boolean("growth_engine_entitlement_override_grant").default(false),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  subscriptionStatus: text("subscription_status").default("active"), // active, canceled, past_due
  currentPeriodStart: timestamp("current_period_start"),
  currentPeriodEnd: timestamp("current_period_end"),
  trialEndsAt: timestamp("trial_ends_at"), // 14-day Pro + AI trial end date (wall-clock, server-side)
  trialStartedAt: timestamp("trial_started_at"),
  /** none | active | expired — persisted so trial is not re-granted on reinstall */
  trialStatus: text("trial_status").default("none"),
  /** e.g. pro_ai = full Pro limits + AI Brain for trial window */
  trialPlan: text("trial_plan"),
  lifetimeConversations: integer("lifetime_conversations").default(0), // for free tier tracking
  monthlyConversations: integer("monthly_conversations").default(0), // current month conversation count
  /** Start of the conversation usage window (Stripe period or UTC month). Not message/history data. */
  conversationUsagePeriodStart: timestamp("conversation_usage_period_start"),
  monthlyTwilioUsage: numeric("monthly_twilio_usage", { precision: 10, scale: 2 }).default("0"), // current month Twilio spend
  // Business hours & auto-reply settings
  businessHoursEnabled: boolean("business_hours_enabled").default(false),
  businessHoursStart: text("business_hours_start").default("09:00"), // HH:mm format
  businessHoursEnd: text("business_hours_end").default("17:00"),
  businessDays: jsonb("business_days").default(sql`'[1,2,3,4,5]'::jsonb`), // 0=Sun, 1=Mon, etc.
  timezone: text("timezone").default("America/New_York"),
  language: text("language").default("en"), // User preferred language: en, he, es
  awayMessageEnabled: boolean("away_message_enabled").default(false),
  awayMessage: text("away_message").default("Thanks for reaching out! We're currently away but will respond as soon as we're back."),
  autoReplyEnabled: boolean("auto_reply_enabled").default(false),
  autoReplyMessage: text("auto_reply_message").default("Thanks for your message! We'll get back to you shortly."),
  autoReplyDelay: integer("auto_reply_delay").default(0), // seconds to wait before sending
  // Onboarding
  onboardingCompleted: boolean("onboarding_completed").default(false),
  // Website widget settings
  widgetSettings: jsonb("widget_settings").default(sql`'{"enabled":false,"color":"#10b981","welcomeMessage":"Hi! How can we help you today?","position":"right","showOnMobile":true,"showOnDesktop":true,"triggerType":"always","triggerDelaySeconds":5,"triggerScrollPercent":50,"pageRules":[],"allowedOrigins":[],"allowAnyOrigin":false}'::jsonb`),
  /** Opaque public widget token (wgt_…). Never equal to users.id. */
  widgetPublicId: varchar("widget_public_id").unique(),
  widgetPublicIdRotatedAt: timestamp("widget_public_id_rotated_at"),
  /** Opaque Telegram webhook path token (tgk_…). */
  telegramWebhookPublicId: varchar("telegram_webhook_public_id").unique(),
  /** Secret for X-Telegram-Bot-Api-Secret-Token. */
  telegramWebhookSecret: text("telegram_webhook_secret"),
  /** Opaque TikTok lead webhook path token (ttk_…). */
  tiktokLeadPublicId: varchar("tiktok_lead_public_id").unique(),
  // Partner referral tracking - locked after first assignment (first-touch wins)
  partnerId: varchar("partner_id"),
  partnerAssignedAt: timestamp("partner_assigned_at"), // when partner was assigned (for commission duration)
  // Shopify integration fields
  shopifyShop: text("shopify_shop"), // e.g., mystore.myshopify.com
  shopifyAccessToken: text("shopify_access_token"), // Shopify API access token
  shopifyChargeId: text("shopify_charge_id"), // Active Shopify billing charge ID
  shopifySubscriptionStatus: text("shopify_subscription_status"), // active, cancelled, pending
  shopifyInstalledAt: timestamp("shopify_installed_at"),
  shopifyAIBrainEnabled: boolean("shopify_ai_brain_enabled").default(false),
  /**
   * Shopify Admin GraphQL `shop.email` (store owner), for onboarding and operational support mail.
   * Never copied onto users.email — synthetic `{slug}@shopify.whachatcrm.com` stays identity.
   */
  shopifyOwnerEmail: text("shopify_owner_email"),
  shopifyWelcomeEmailSentAt: timestamp("shopify_welcome_email_sent_at"),
  shopifyActivationEmailDay5SentAt: timestamp("shopify_activation_email_day5_sent_at"),
  shopifyActivationEmailDay10SentAt: timestamp("shopify_activation_email_day10_sent_at"),
  createdAt: timestamp("created_at").defaultNow(),
  // Onboarding activation email sequence (day 5 uses activationEmailDay3Sent flag + day 10; skip/complete when messaging channels connected)
  activationEmailDay3Sent: boolean("activation_email_day3_sent").default(false),
  activationEmailDay10Sent: boolean("activation_email_day10_sent").default(false),
  /** @deprecated Legacy trial check-in flag — superseded by activationEmailDay10Sent. Not read by cron. */
  checkinEmailSent: boolean("checkin_email_sent").default(false),
  /** When set, the user has requested account deletion; data may be purged per policy (not immediate hard-delete in MVP). */
  deletionRequestedAt: timestamp("deletion_requested_at"),
  /**
   * When set, the user has verified ownership of their email (public signup).
   * Existing users are backfilled on migration; null = awaiting verification.
   */
  emailVerifiedAt: timestamp("email_verified_at"),
  /** When a 24-hour unverified-signup reminder was successfully sent (send-once). */
  verificationReminderSentAt: timestamp("verification_reminder_sent_at"),
  /**
   * When Resend last accepted a verification email (signup, resend, change-email,
   * automatic reminder, or guarded recovery). Automatic reminders wait 24h from
   * this timestamp; null falls back to created_at.
   */
  verificationEmailLastSentAt: timestamp("verification_email_last_sent_at"),
  /** When the post-verification welcome email was sent (prevents duplicate welcome sequences). */
  welcomeEmailSentAt: timestamp("welcome_email_sent_at"),
  /** When the Pro + AI Brain trial-expiration email was successfully sent (send-once). */
  trialExpirationEmailSentAt: timestamp("trial_expiration_email_sent_at"),
  /**
   * Sidebar Inbox badge: inbound messages since the user last visibly checked Inbox.
   * Independent of per-conversation unread_count / Needs Reply.
   */
  inboxNewActivityCount: integer("inbox_new_activity_count").notNull().default(0),
  /** When the user last visibly acknowledged Inbox (does not mark conversations read). */
  lastInboxCheckedAt: timestamp("last_inbox_checked_at"),
}, (t) => ({
  /** Inbound webhook routing: at most one workspace per Meta phone number ID (nulls allowed). */
  metaPhoneNumberIdUq: uniqueIndex("users_meta_phone_number_id_uidx")
    .on(t.metaPhoneNumberId)
    .where(sql`${t.metaPhoneNumberId} IS NOT NULL`),
  /**
   * At most one live install row per shop. Lifetime trial consumption is
   * `shopify_shop_trials` (any row, including blocked). This unique index is
   * created at startup when no duplicate shopify_shop values exist; otherwise
   * a sanitized diagnostic is logged and the index is not created.
   */
  shopifyShopUq: uniqueIndex("users_shopify_shop_uidx")
    .on(t.shopifyShop)
    .where(sql`${t.shopifyShop} IS NOT NULL`),
}));

/** Workspace-scoped Follow-ups presentation settings. Not CRM stage values. */
export const workspacePipelineLayouts = pgTable("workspace_pipeline_layouts", {
  workspaceId: varchar("workspace_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  stages: jsonb("stages").$type<PipelineStageLayout[]>().notNull(),
  revision: integer("revision").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [check("workspace_pipeline_layouts_revision_check", sql`${table.revision} > 0`)]);

/** Hashed, single-use email verification tokens for public signup. */
/** Server-only encrypted Shopify pairs; users.shopifyAccessToken holds an opaque installation reference.
 * SQL migration 0119 also installs the uninstall/redaction/reassignment cleanup trigger.
 */
export const shopifyOfflineTokens = pgTable("shopify_offline_tokens", {
  userId: varchar("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  shop: text("shop").notNull().unique(),
  credentialRef: text("credential_ref").notNull().unique(),
  appClientId: text("app_client_id").notNull(),
  encryptedPair: text("encrypted_pair").notNull(),
  accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }).notNull(),
  refreshExpiresAt: timestamp("refresh_expires_at", { withTimezone: true }).notNull(),
  status: text("status").notNull().default("active"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [check("shopify_offline_tokens_status_check", sql`${table.status} IN ('active', 'reauthorization_required')`)]);

/** Non-secret durable fence for explicit operator migration/recovery only. */
export const shopifyOfflineMigrationAttempts = pgTable("shopify_offline_migration_attempts", {
  userId: varchar("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  shop: text("shop").notNull().unique(),
  firstAttemptAt: timestamp("first_attempt_at", { withTimezone: true }).notNull().defaultNow(),
});

export const emailVerificationTokens = pgTable(
  "email_verification_tokens",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: varchar("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at").notNull(),
    usedAt: timestamp("used_at"),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => [index("email_verification_tokens_user_idx").on(t.userId)],
);

export type EmailVerificationToken = typeof emailVerificationTokens.$inferSelect;

/**
 * Durable feature rollout boundaries. `active_after` is written once with NOW()
 * and must not be moved by later process startups (INSERT ON CONFLICT DO NOTHING).
 */
export const appFeatureRollouts = pgTable("app_feature_rollouts", {
  featureKey: text("feature_key").primaryKey(),
  activeAfter: timestamp("active_after").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export type AppFeatureRollout = typeof appFeatureRollouts.$inferSelect;

/**
 * One-trial ledger per canonical Shopify shop (`{slug}.myshopify.com`) while the
 * shop is known to WhachatCRM. Kept through ordinary uninstall and through
 * deletion of the original user (`original_user_id` ON DELETE SET NULL).
 * Deleted on valid shop/redact together with store-identifying data — the
 * canonical domain is not retained, hashed, or replaced after redaction.
 * Any row (granted, backfilled, or blocked) prevents an automatic trial grant.
 * Stores no access tokens and no owner PII.
 */
export const shopifyShopTrials = pgTable(
  "shopify_shop_trials",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    canonicalShop: text("canonical_shop").notNull(),
    /** granted | backfilled | blocked_conflict | blocked_unknown_history */
    status: text("status").notNull().default("granted"),
    blockReason: text("block_reason"),
    trialStartedAt: timestamp("trial_started_at"),
    trialEndsAt: timestamp("trial_ends_at"),
    trialPlan: text("trial_plan").notNull().default("pro_ai"),
    trialConsumedAt: timestamp("trial_consumed_at").notNull().defaultNow(),
    originalUserId: varchar("original_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
  },
  (t) => [uniqueIndex("shopify_shop_trials_canonical_shop_uidx").on(t.canonicalShop)],
);

export type ShopifyShopTrial = typeof shopifyShopTrials.$inferSelect;

export const shopifyMerchantContacts = pgTable("shopify_merchant_contacts", {
  userId: varchar("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  canonicalShop: text("canonical_shop").notNull(),
  captureStatus: text("capture_status"),
  captureSource: text("capture_source"),
  captureAt: timestamp("capture_at"),
  supportEmail: text("support_email"),
  supportSource: text("support_source"),
  supportConfirmedAt: timestamp("support_confirmed_at"),
  supportDismissedAt: timestamp("support_dismissed_at"),
});
export const shopifyPrivacyErasureTasks = pgTable("shopify_privacy_erasure_tasks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  requestedAt: timestamp("requested_at").notNull().defaultNow(),
  scopeFrom: timestamp("scope_from"),
  scopeTo: timestamp("scope_to").notNull().defaultNow(),
  status: text("status").notNull().default("pending_external"),
  completedAt: timestamp("completed_at"),
  requestKind: text("request_kind").notNull().default("store_erasure"),
  dedupeKey: text("dedupe_key"),
  deadlineAt: timestamp("deadline_at").notNull().default(sql`NOW() + interval '30 days'`),
  nextAttemptAt: timestamp("next_attempt_at").notNull().defaultNow(),
  attempts: integer("attempts").notNull().default(0),
  leaseToken: text("lease_token"),
  leaseExpiresAt: timestamp("lease_expires_at"),
  errorCode: text("error_code"),
  checks: jsonb("checks").notNull().default({}),
  requiredChecks: jsonb("required_checks").notNull().default(["railway_logs", "mail_processor", "archives", "backups", "exports", "local_review"]),
}, table => [uniqueIndex("shopify_privacy_erasure_dedupe").on(table.dedupeKey).where(sql`${table.dedupeKey} IS NOT NULL`)]);
export const shopifyPrivacyAlerts = pgTable("shopify_privacy_alerts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  taskId: varchar("task_id").notNull().references(() => shopifyPrivacyErasureTasks.id, { onDelete: "cascade" }),
  reason: text("reason").notNull(), status: text("status").notNull(), actionCode: text("action_code").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(), deliveredAt: timestamp("delivered_at"),
  attempts: integer("attempts").notNull().default(0), nextAttemptAt: timestamp("next_attempt_at").notNull().defaultNow(),
  leaseToken: text("lease_token"), leaseExpiresAt: timestamp("lease_expires_at"),
  resolvedAt: timestamp("resolved_at"), emailPayload: jsonb("email_payload"),
  emailStartedAt: timestamp("email_started_at"), emailUncertain: boolean("email_uncertain").notNull().default(false),
  emailAcceptedAt: timestamp("email_accepted_at"), providerMessageId: text("provider_message_id"),
  emailReconciliationRequired: boolean("email_reconciliation_required").notNull().default(false),
}, table => [uniqueIndex("shopify_privacy_alert_dedupe").on(table.taskId, table.reason).where(sql`${table.resolvedAt} IS NULL`)]);
export const shopifyPrivacyCustomerLocks = pgTable("shopify_privacy_customer_locks", {
  identityHash: text("identity_hash").primaryKey(), createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const shopifyPrivacyRequestPayloads = pgTable("shopify_privacy_request_payloads", {
  taskId: varchar("task_id").primaryKey().references(() => shopifyPrivacyErasureTasks.id, { onDelete: "cascade" }),
  encryptedPayload: text("encrypted_payload").notNull(),
});

/** Hashed, single-use password reset tokens for main app users (DB-backed for multi-instance). */
export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: varchar("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at").notNull(),
    usedAt: timestamp("used_at"),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => [index("password_reset_tokens_user_idx").on(t.userId)],
);

export type PasswordResetToken = typeof passwordResetTokens.$inferSelect;

/**
 * Privacy-conscious auth abuse audit trail (no passwords, raw tokens, or full form bodies).
 * Retention: opportunistic purge ~90 days (see server/authSecurity.ts).
 */
export const authSecurityEvents = pgTable(
  "auth_security_events",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    eventType: text("event_type").notNull(),
    userId: varchar("user_id"),
    /** Protected email fingerprint (hash@domain), not the full address. */
    normalizedEmail: text("normalized_email"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    outcome: text("outcome").notNull(),
    reasonCode: text("reason_code"),
    requestId: text("request_id"),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => [
    index("auth_security_events_created_idx").on(t.createdAt),
    index("auth_security_events_type_idx").on(t.eventType),
  ],
);

export type AuthSecurityEvent = typeof authSecurityEvents.$inferSelect;

/**
 * Express session table for `connect-pg-simple` (`tableName: "user_sessions"` in `server/auth.ts`).
 * Existed in production before Drizzle tracked it — must remain in `shared/schema.ts` so
 * `drizzle-kit push` / introspect diffs do not suggest renaming or dropping it.
 * Columns match `node_modules/connect-pg-simple/table.sql` (default name is `session`; we use `user_sessions`).
 */
export const userSessions = pgTable(
  "user_sessions",
  {
    sid: varchar("sid").primaryKey(),
    sess: json("sess").notNull(),
    expire: timestamp("expire", { precision: 6, mode: "date" }).notNull(),
  },
  (t) => ({
    expireIdx: index("IDX_session_expire").on(t.expire),
  })
);

export type UserSession = typeof userSessions.$inferSelect;

/** CSRF state for Meta WhatsApp Embedded Signup OAuth (short-lived). */
export const whatsappOauthStates = pgTable("whatsapp_oauth_states", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  stateToken: text("state_token").notNull().unique(),
  /** embedded | coexistence — signup purpose (not ES architecture version). */
  flow: text("flow").notNull(),
  /**
   * Embedded Signup architecture: v2 (production default) | v4 (internal gated).
   * Distinct from Graph API version and sessionInfoVersion.
   */
  architectureVersion: text("architecture_version").notNull().default("v2"),
  /**
   * The exact redirect URI string that was used when starting the OAuth dialog.
   * This must be re-used byte-for-byte for the token exchange.
   */
  redirectUri: text("redirect_uri"),
  /**
   * When multiple valid WABAs exist, we pause completion and store an encrypted
   * user token here until the user explicitly picks a WABA+phone number.
   */
  pendingAccessToken: text("pending_access_token"),
  /** Serialized list of valid WABA choices with phone numbers (safe metadata only). */
  pendingWabaChoices: jsonb("pending_waba_choices"),
  createdAt: timestamp("created_at").defaultNow(),
  expiresAt: timestamp("expires_at").notNull(),
});

export const chats = pgTable("chats", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  avatar: text("avatar").notNull(),
  whatsappPhone: text("whatsapp_phone"),
  lastMessage: text("last_message").notNull(),
  time: text("time").notNull(),
  unread: integer("unread").default(0),
  tag: text("tag").notNull().default("New"),
  followUp: text("follow_up"),
  followUpDate: timestamp("follow_up_date"),
  notes: text("notes").default(""),
  pipelineStage: text("pipeline_stage").notNull().default("Lead"),
  status: text("status").notNull().default("open"), // open, pending, resolved, closed
  assignedTo: varchar("assigned_to").references(() => users.id, { onDelete: "set null" }),
  messages: jsonb("messages").notNull().default(sql`'[]'::jsonb`),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Team members (users who belong to a team/organization)
export const teamMembers = pgTable("team_members", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  ownerId: varchar("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  memberId: varchar("member_id").references(() => users.id, { onDelete: "set null" }),
  email: text("email").notNull(),
  name: text("name"),
  role: text("role").notNull().default("member"), // owner, admin, member
  status: text("status").notNull().default("pending"), // pending, active, inactive
  invitedAt: timestamp("invited_at").defaultNow(),
  joinedAt: timestamp("joined_at"),
});

// Registered WhatsApp phone numbers per client
export const registeredPhones = pgTable("registered_phones", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  phoneNumber: text("phone_number").notNull().unique(),
  businessName: text("business_name"),
  isVerified: boolean("is_verified").default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

// Conversation windows for 24-hour tracking (per contact per tenant)
export const conversationWindows = pgTable("conversation_windows", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chatId: varchar("chat_id").notNull().references(() => chats.id, { onDelete: "cascade" }),
  whatsappPhone: text("whatsapp_phone").notNull(), // the customer's phone
  windowStart: timestamp("window_start").notNull(), // when the 24-hour window started
  windowEnd: timestamp("window_end").notNull(), // when the window expires (windowStart + 24 hours)
  messageCount: integer("message_count").default(1), // how many messages in this window
  createdAt: timestamp("created_at").defaultNow(),
});

// Message usage tracking for billing
export const messageUsage = pgTable("message_usage", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chatId: varchar("chat_id").references(() => chats.id, { onDelete: "set null" }),
  direction: text("direction").notNull(), // 'inbound' or 'outbound'
  messageType: text("message_type").notNull().default("text"), // 'text', 'media', 'template'
  twilioSid: text("twilio_sid"),
  twilioCost: numeric("twilio_cost", { precision: 10, scale: 6 }).default("0"),
  markupPercent: numeric("markup_percent", { precision: 5, scale: 2 }).default("5.00"),
  totalCost: numeric("total_cost", { precision: 10, scale: 6 }).default("0"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertUserSchema = createInsertSchema(users).omit({
  id: true,
  createdAt: true,
  pushSubscription: true,
});

export const insertChatSchema = createInsertSchema(chats).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertRegisteredPhoneSchema = createInsertSchema(registeredPhones).omit({
  id: true,
  createdAt: true,
  isVerified: true,
});

export const insertMessageUsageSchema = createInsertSchema(messageUsage).omit({
  id: true,
  createdAt: true,
});

export const insertConversationWindowSchema = createInsertSchema(conversationWindows).omit({
  id: true,
  createdAt: true,
});

export const insertTeamMemberSchema = createInsertSchema(teamMembers).omit({
  id: true,
  invitedAt: true,
  joinedAt: true,
});

// Workflow automation rules (Pro feature)
export const workflows = pgTable("workflows", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  isActive: boolean("is_active").default(true),
  triggerType: text("trigger_type").notNull(), // 'new_chat', 'keyword', 'no_reply', 'tag_change', 'pipeline_change'
  triggerConditions: jsonb("trigger_conditions").notNull().default(sql`'{}'::jsonb`), // JSON with conditions
  actions: jsonb("actions").notNull().default(sql`'[]'::jsonb`), // Array of actions to perform
  executionCount: integer("execution_count").default(0),
  lastExecutedAt: timestamp("last_executed_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Workflow execution log
export const workflowExecutions = pgTable("workflow_executions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  workflowId: varchar("workflow_id").notNull().references(() => workflows.id, { onDelete: "cascade" }),
  chatId: varchar("chat_id").references(() => chats.id, { onDelete: "set null" }),
  // Phase E Step 3: unified inbox reference — no FK (conversations defined after this table)
  conversationId: varchar("conversation_id"),
  triggerData: jsonb("trigger_data"), // Data that triggered the workflow
  actionsExecuted: jsonb("actions_executed"), // What actions were performed
  status: text("status").notNull().default("success"), // success, failed, partial
  errorMessage: text("error_message"),
  executedAt: timestamp("executed_at").defaultNow(),
});

// Recurring reminders
export const recurringReminders = pgTable("recurring_reminders", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chatId: varchar("chat_id").references(() => chats.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  frequency: text("frequency").notNull(), // 'daily', 'weekly', 'biweekly', 'monthly'
  dayOfWeek: integer("day_of_week"), // 0-6 for weekly
  dayOfMonth: integer("day_of_month"), // 1-31 for monthly
  timeOfDay: text("time_of_day").notNull().default("09:00"), // HH:MM format
  nextDue: timestamp("next_due"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertWorkflowSchema = createInsertSchema(workflows).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  executionCount: true,
  lastExecutedAt: true,
});

export const insertWorkflowExecutionSchema = createInsertSchema(workflowExecutions).omit({
  id: true,
  executedAt: true,
});

export const insertRecurringReminderSchema = createInsertSchema(recurringReminders).omit({
  id: true,
  createdAt: true,
});

// Webhook configurations for integrations
export const webhooks = pgTable("webhooks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  url: text("url").notNull(),
  secret: text("secret").notNull(), // HMAC signing secret
  events: text("events").array().notNull(), // ['new_chat', 'message_received', 'tag_changed', etc.]
  isActive: boolean("is_active").default(true),
  lastTriggeredAt: timestamp("last_triggered_at"),
  failureCount: integer("failure_count").default(0),
  createdAt: timestamp("created_at").defaultNow(),
});

// Webhook delivery logs
export const webhookDeliveries = pgTable("webhook_deliveries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  webhookId: varchar("webhook_id").notNull().references(() => webhooks.id, { onDelete: "cascade" }),
  event: text("event").notNull(),
  payload: jsonb("payload").notNull(),
  responseStatus: integer("response_status"),
  responseBody: text("response_body"),
  success: boolean("success").default(false),
  deliveredAt: timestamp("delivered_at").defaultNow(),
});

// WhatsApp Message Templates (synced from Twilio)
export const messageTemplates = pgTable("message_templates", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  twilioSid: text("twilio_sid").notNull(), // Twilio Content SID
  name: text("name").notNull(),
  language: text("language").default("en"),
  category: text("category").notNull(), // 'marketing', 'utility', 'authentication'
  status: text("status").notNull(), // 'approved', 'pending', 'rejected'
  templateType: text("template_type").default("text"), // 'text', 'media', 'carousel'
  bodyText: text("body_text"), // Template body with {{variables}}
  headerType: text("header_type"), // 'text', 'image', 'video', 'document'
  /** Meta HEADER `format` — mirrors `header_type` for synced templates (migration 0014). */
  headerFormat: text("header_format"),
  headerContent: text("header_content"), // Header text or media URL
  /** Sample URL from Meta `example.header_handle` — preview only (migration 0014). */
  approvedSampleMediaUrl: text("approved_sample_media_url"),
  approvedSampleMediaType: text("approved_sample_media_type"),
  mediaRuntimeRequired: boolean("media_runtime_required"),
  footerText: text("footer_text"),
  buttons: jsonb("buttons").default(sql`'[]'::jsonb`), // Array of button configs
  carouselCards: jsonb("carousel_cards").default(sql`'[]'::jsonb`), // For carousel templates
  variables: jsonb("variables").default(sql`'[]'::jsonb`), // Variable names for substitution
  lastSyncedAt: timestamp("last_synced_at").defaultNow(),
  createdAt: timestamp("created_at").defaultNow(),
});

/**
 * Last successful carousel card media (https URLs) chosen when sending a library template.
 * Keyed by internal `message_templates.id` (name/language are implicit on that row).
 */
export const templateCarouselMediaDefaults = pgTable(
  "template_carousel_media_defaults",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    templateId: varchar("template_id").notNull().references(() => messageTemplates.id, { onDelete: "cascade" }),
    /** `{ "0": { "mediaUrl": "https://...", "originalFilename": "...", "headerFormat": "image" } }` */
    cardMedia: jsonb("card_media").notNull().default(sql`'{}'::jsonb`),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => ({
    userTemplateUq: uniqueIndex("template_carousel_media_defaults_user_template_uq").on(t.userId, t.templateId),
  })
);

// Template send history for retargeting analytics
export const templateSends = pgTable("template_sends", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chatId: varchar("chat_id").notNull().references(() => chats.id, { onDelete: "cascade" }),
  templateId: varchar("template_id").notNull().references(() => messageTemplates.id, { onDelete: "cascade" }),
  twilioMessageSid: text("twilio_message_sid"),
  status: text("status").default("sent"), // 'sent', 'delivered', 'read', 'failed'
  variableValues: jsonb("variable_values").default(sql`'{}'::jsonb`), // Substituted values
  sentAt: timestamp("sent_at").defaultNow(),
  deliveredAt: timestamp("delivered_at"),
  readAt: timestamp("read_at"),
  failureReason: text("failure_reason"),
});

// Native integrations (Shopify, HubSpot, etc.)
export const integrations = pgTable("integrations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // 'shopify', 'hubspot', 'salesforce', 'google_sheets', 'zoho', 'showcase_idx'
  name: text("name").notNull(), // User-given name
  config: jsonb("config").notNull().default(sql`'{}'::jsonb`), // Integration-specific config
  accessToken: text("access_token"), // OAuth access token (encrypted)
  refreshToken: text("refresh_token"), // OAuth refresh token (encrypted)
  tokenExpiresAt: timestamp("token_expires_at"),
  isActive: boolean("is_active").default(true),
  lastSyncAt: timestamp("last_sync_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertWebhookSchema = createInsertSchema(webhooks).omit({
  id: true,
  createdAt: true,
  lastTriggeredAt: true,
  failureCount: true,
});

export const insertWebhookDeliverySchema = createInsertSchema(webhookDeliveries).omit({
  id: true,
  deliveredAt: true,
});

export const insertIntegrationSchema = createInsertSchema(integrations).omit({
  id: true,
  createdAt: true,
  lastSyncAt: true,
});

// User Automation Templates (saved from preset library)
export const userAutomationTemplates = pgTable("user_automation_templates", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  presetTemplateId: text("preset_template_id").notNull(), // Reference to preset template ID
  name: text("name").notNull(),
  language: text("language").notNull().default("en"), // en, he, es
  category: text("category").notNull(), // abandoned_cart, lead_nurture, service_reminder, promotions
  industry: text("industry").notNull().default("general"), // general, clinic, real_estate, travel, ecommerce
  messages: jsonb("messages").notNull().default(sql`'[]'::jsonb`), // Array of message objects with delay, content, type
  placeholders: jsonb("placeholders").notNull().default(sql`'[]'::jsonb`), // Placeholder names
  placeholderDefaults: jsonb("placeholder_defaults").default(sql`'{}'::jsonb`), // Default values for placeholders
  aiEnabled: boolean("ai_enabled").default(false),
  isActive: boolean("is_active").default(false),
  triggerType: text("trigger_type").default("manual"), // manual, new_chat, tag_applied, webhook
  triggerConfig: jsonb("trigger_config").default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

/** User-owned campaign instances created from localized preset blueprints (library presets file is never mutated). */
export const presetCampaigns = pgTable("preset_campaigns", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sourcePresetId: text("source_preset_id").notNull(),
  /** draft | active_pending | active | paused | completed */
  status: text("status").notNull().default("draft"),
  channel: text("channel").notNull().default("whatsapp"),
  language: text("language").default("en"),
  category: text("category"),
  industry: text("industry"),
  messages: jsonb("messages").notNull().default(sql`'[]'::jsonb`),
  delays: jsonb("delays").notNull().default(sql`'[]'::jsonb`),
  placeholders: jsonb("placeholders").notNull().default(sql`'[]'::jsonb`),
  placeholderDefaults: jsonb("placeholder_defaults").default(sql`'{}'::jsonb`),
  aiEnabled: boolean("ai_enabled").default(false),
  audienceConfig: jsonb("audience_config").default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertPresetCampaignSchema = createInsertSchema(presetCampaigns).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

// Template usage analytics
export const templateUsageAnalytics = pgTable("template_usage_analytics", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  templateId: varchar("template_id").notNull().references(() => userAutomationTemplates.id, { onDelete: "cascade" }),
  chatId: varchar("chat_id").references(() => chats.id, { onDelete: "set null" }),
  messageIndex: integer("message_index").notNull().default(0), // Which message in sequence
  status: text("status").default("sent"), // sent, delivered, read, replied, failed
  sentAt: timestamp("sent_at").defaultNow(),
  deliveredAt: timestamp("delivered_at"),
  readAt: timestamp("read_at"),
  repliedAt: timestamp("replied_at"),
  aiResponseGenerated: boolean("ai_response_generated").default(false),
});

export const insertUserAutomationTemplateSchema = createInsertSchema(userAutomationTemplates).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertTemplateUsageAnalyticsSchema = createInsertSchema(templateUsageAnalytics).omit({
  id: true,
  sentAt: true,
});

export type InsertUserAutomationTemplate = z.infer<typeof insertUserAutomationTemplateSchema>;
export type UserAutomationTemplate = typeof userAutomationTemplates.$inferSelect;
export type InsertPresetCampaign = z.infer<typeof insertPresetCampaignSchema>;
export type PresetCampaign = typeof presetCampaigns.$inferSelect;
export type InsertTemplateUsageAnalytics = z.infer<typeof insertTemplateUsageAnalyticsSchema>;
export type TemplateUsageAnalytics = typeof templateUsageAnalytics.$inferSelect;

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;
export type InsertChat = z.infer<typeof insertChatSchema>;
export type Chat = typeof chats.$inferSelect;
export type InsertRegisteredPhone = z.infer<typeof insertRegisteredPhoneSchema>;
export type RegisteredPhone = typeof registeredPhones.$inferSelect;
export type InsertMessageUsage = z.infer<typeof insertMessageUsageSchema>;
export type MessageUsage = typeof messageUsage.$inferSelect;
export type InsertConversationWindow = z.infer<typeof insertConversationWindowSchema>;
export type ConversationWindow = typeof conversationWindows.$inferSelect;
export type InsertTeamMember = z.infer<typeof insertTeamMemberSchema>;
export type TeamMember = typeof teamMembers.$inferSelect;
export type InsertWorkflow = z.infer<typeof insertWorkflowSchema>;
export type Workflow = typeof workflows.$inferSelect;
export type InsertWorkflowExecution = z.infer<typeof insertWorkflowExecutionSchema>;
export type WorkflowExecution = typeof workflowExecutions.$inferSelect;
export type InsertRecurringReminder = z.infer<typeof insertRecurringReminderSchema>;
export type RecurringReminder = typeof recurringReminders.$inferSelect;
export type InsertWebhook = z.infer<typeof insertWebhookSchema>;
export type Webhook = typeof webhooks.$inferSelect;
export type InsertWebhookDelivery = z.infer<typeof insertWebhookDeliverySchema>;
export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;
export type InsertIntegration = z.infer<typeof insertIntegrationSchema>;
export type Integration = typeof integrations.$inferSelect;

export const insertMessageTemplateSchema = createInsertSchema(messageTemplates).omit({
  id: true,
  createdAt: true,
  lastSyncedAt: true,
});

export const insertTemplateSendSchema = createInsertSchema(templateSends).omit({
  id: true,
  sentAt: true,
});

// Drip Sequences (Campaigns)
export const dripCampaigns = pgTable("drip_campaigns", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  isActive: boolean("is_active").default(false),
  triggerType: text("trigger_type").notNull().default("manual"), // manual, new_chat, tag_applied
  triggerConfig: jsonb("trigger_config").default(sql`'{}'::jsonb`), // e.g., { tag: "Hot" }
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Drip Steps (Messages within a campaign)
export const dripSteps = pgTable("drip_steps", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  campaignId: varchar("campaign_id").notNull().references(() => dripCampaigns.id, { onDelete: "cascade" }),
  stepOrder: integer("step_order").notNull().default(1),
  delayMinutes: integer("delay_minutes").notNull().default(0), // delay from previous step or enrollment
  messageContent: text("message_content").notNull(),
  messageType: text("message_type").notNull().default("text"), // text, template
  templateId: varchar("template_id"), // if using template
  createdAt: timestamp("created_at").defaultNow(),
});

// Drip Enrollments (Contacts enrolled in campaigns)
export const dripEnrollments = pgTable("drip_enrollments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  campaignId: varchar("campaign_id").notNull().references(() => dripCampaigns.id, { onDelete: "cascade" }),
  chatId: varchar("chat_id").notNull().references(() => chats.id, { onDelete: "cascade" }),
  currentStepOrder: integer("current_step_order").default(0), // 0 = not started yet
  status: text("status").notNull().default("active"), // active, paused, completed, cancelled
  enrolledAt: timestamp("enrolled_at").defaultNow(),
  nextSendAt: timestamp("next_send_at"), // when to send next step
  completedAt: timestamp("completed_at"),
});

// Drip Sends (History of sent messages)
export const dripSends = pgTable("drip_sends", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  enrollmentId: varchar("enrollment_id").notNull().references(() => dripEnrollments.id, { onDelete: "cascade" }),
  stepId: varchar("step_id").notNull().references(() => dripSteps.id, { onDelete: "cascade" }),
  twilioSid: text("twilio_sid"),
  status: text("status").notNull().default("pending"), // pending, sent, failed, delivered
  sentAt: timestamp("sent_at").defaultNow(),
  errorMessage: text("error_message"),
});

export const insertDripCampaignSchema = createInsertSchema(dripCampaigns).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertDripStepSchema = createInsertSchema(dripSteps).omit({
  id: true,
  createdAt: true,
});

export const insertDripEnrollmentSchema = createInsertSchema(dripEnrollments).omit({
  id: true,
  enrolledAt: true,
  completedAt: true,
});

export const insertDripSendSchema = createInsertSchema(dripSends).omit({
  id: true,
  sentAt: true,
});

// Chatbot Flows (Visual chatbot builder)
export const chatbotFlows = pgTable("chatbot_flows", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  isActive: boolean("is_active").default(false),
  triggerKeywords: text("trigger_keywords").array().default(sql`'{}'::text[]`), // Keywords that trigger this flow
  triggerOnNewChat: boolean("trigger_on_new_chat").default(false), // Trigger when new chat starts
  triggerChannels: text("trigger_channels").array().default(sql`'{}'::text[]`), // Empty = all channels; non-empty = channel filter
  nodes: jsonb("nodes").notNull().default(sql`'[]'::jsonb`), // Array of flow nodes
  edges: jsonb("edges").notNull().default(sql`'[]'::jsonb`), // Connections between nodes
  executionCount: integer("execution_count").default(0),
  lastExecutedAt: timestamp("last_executed_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Chatbot execution sessions
export const chatbotSessions = pgTable("chatbot_sessions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  flowId: varchar("flow_id").notNull().references(() => chatbotFlows.id, { onDelete: "cascade" }),
  chatId: varchar("chat_id").notNull().references(() => chats.id, { onDelete: "cascade" }),
  currentNodeId: text("current_node_id"), // Current position in the flow
  sessionData: jsonb("session_data").default(sql`'{}'::jsonb`), // Variables collected during session
  status: text("status").notNull().default("active"), // active, completed, waiting_input, failed
  startedAt: timestamp("started_at").defaultNow(),
  completedAt: timestamp("completed_at"),
});

export const insertChatbotFlowSchema = createInsertSchema(chatbotFlows).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  executionCount: true,
  lastExecutedAt: true,
});

export const insertChatbotSessionSchema = createInsertSchema(chatbotSessions).omit({
  id: true,
  startedAt: true,
  completedAt: true,
});

export type InsertMessageTemplate = z.infer<typeof insertMessageTemplateSchema>;
export type MessageTemplate = typeof messageTemplates.$inferSelect;
export type TemplateCarouselMediaDefault = typeof templateCarouselMediaDefaults.$inferSelect;
export type InsertTemplateCarouselMediaDefault = typeof templateCarouselMediaDefaults.$inferInsert;
export type InsertTemplateSend = z.infer<typeof insertTemplateSendSchema>;
export type TemplateSend = typeof templateSends.$inferSelect;
export type InsertDripCampaign = z.infer<typeof insertDripCampaignSchema>;
export type DripCampaign = typeof dripCampaigns.$inferSelect;
export type InsertDripStep = z.infer<typeof insertDripStepSchema>;
export type DripStep = typeof dripSteps.$inferSelect;
export type InsertDripEnrollment = z.infer<typeof insertDripEnrollmentSchema>;
export type DripEnrollment = typeof dripEnrollments.$inferSelect;
export type InsertDripSend = z.infer<typeof insertDripSendSchema>;
export type DripSend = typeof dripSends.$inferSelect;
export type InsertChatbotFlow = z.infer<typeof insertChatbotFlowSchema>;
export type ChatbotFlow = typeof chatbotFlows.$inferSelect;
export type InsertChatbotSession = z.infer<typeof insertChatbotSessionSchema>;
export type ChatbotSession = typeof chatbotSessions.$inferSelect;

// Salespeople for demo bookings
export const salespeople = pgTable("salespeople", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  loginCode: varchar("login_code", { length: 6 }).notNull().unique(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  phone: text("phone"),
  /** Public booking link for concierge / setup sessions (e.g. Calendly). */
  calendarLink: text("calendar_link"),
  /** sales = demo bookings; setup = Growth Engine concierge tasks; both = both queues. */
  role: text("role").notNull().default("sales"),
  /** Fixed payout (USD) per completed internal demo/setup task when credited; null = app default ($50). */
  taskPayoutAmount: numeric("task_payout_amount", { precision: 10, scale: 2 }),
  isActive: boolean("is_active").default(true),
  totalBookings: integer("total_bookings").default(0),
  totalConversions: integer("total_conversions").default(0),
  totalEarnings: numeric("total_earnings", { precision: 10, scale: 2 }).default("0"),
  setupTasksCompleted: integer("setup_tasks_completed").notNull().default(0),
  /** Sum of fixed payouts credited for completed GE setup tasks (mirrors increments to total_earnings from setup). */
  setupTaskEarningsTotal: numeric("setup_task_earnings_total", { precision: 10, scale: 2 }).notNull().default("0"),
  agreementAcceptedAt: timestamp("agreement_accepted_at"), // null = not accepted yet
  agreementVersion: text("agreement_version"), // version they accepted, e.g. "2026-01-03"
  /** Optional bcrypt hash — set via Sales Portal password reset; login still accepts loginCode. */
  passwordHash: text("password_hash"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Demo bookings from visitors
export const demoBookings = pgTable("demo_bookings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  salespersonId: varchar("salesperson_id").references(() => salespeople.id, { onDelete: "set null" }),
  visitorName: text("visitor_name").notNull(),
  visitorEmail: text("visitor_email").notNull(),
  visitorPhone: text("visitor_phone").notNull(),
  scheduledDate: timestamp("scheduled_date"),
  consentGiven: boolean("consent_given").default(true),
  status: text("status").notNull().default("pending_acceptance"), // awaiting_schedule, pending_acceptance, accepted, completed, converted, cancelled, needs_reassignment
  notes: text("notes"),
  source: text("source").default("web"), // web, qr_code
  assignedAt: timestamp("assigned_at"),
  acceptedAt: timestamp("accepted_at"),
  declineReason: text("decline_reason"),
  declinedBySalespersonId: varchar("declined_by_salesperson_id"),
  declinedAt: timestamp("declined_at"),
  calendlyScheduledEventUri: text("calendly_scheduled_event_uri"),
  calendlyInviteeUri: text("calendly_invitee_uri"),
  meetingLink: text("meeting_link"),
  calendlyPayload: jsonb("calendly_payload"),
  calendlyConfirmedAt: timestamp("calendly_confirmed_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Conversion tracking - when a demo leads to a paid subscription
export const salesConversions = pgTable("sales_conversions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  bookingId: varchar("booking_id").notNull().references(() => demoBookings.id, { onDelete: "cascade" }),
  salespersonId: varchar("salesperson_id").notNull().references(() => salespeople.id, { onDelete: "cascade" }),
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }), // The user who subscribed
  amount: numeric("amount", { precision: 10, scale: 2 }).default("100"), // Conversion payout amount ($100 when eligible)
  totalRevenue: numeric("total_revenue", { precision: 10, scale: 2 }).default("0"), // Cumulative subscription revenue from this user
  paid: boolean("paid").default(false),
  paidAt: timestamp("paid_at"),
  conversionDate: timestamp("conversion_date"),
  demoDate: timestamp("demo_date"),
  payoutEligible: boolean("payout_eligible").notNull().default(true),
  eligibilityNotes: text("eligibility_notes"),
  createdAt: timestamp("created_at").defaultNow(),
});

/** Internal ops: Realtor Growth Engine concierge / setup pipeline (Sales Portal + Admin). */
export const growthEngineSetupTasks = pgTable("growth_engine_setup_tasks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  templateId: text("template_id").notNull().default("realtor-growth-engine"),
  salespersonId: varchar("salesperson_id").references(() => salespeople.id, { onDelete: "set null" }),
  submissionId: varchar("submission_id"),
  status: text("status").notNull().default("purchased"),
  onboardingSubmittedAt: timestamp("onboarding_submitted_at"),
  sessionBookedAt: timestamp("session_booked_at"),
  completedAt: timestamp("completed_at"),
  internalNotes: text("internal_notes"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Admin settings (password protected admin area)
export const adminSettings = pgTable("admin_settings", {
  id: varchar("id").primaryKey().default("admin"),
  passwordHash: text("password_hash").notNull(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Partners for referral program
export const partners = pgTable("partners", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  password: text("password").notNull(), // hashed password
  refCode: varchar("ref_code", { length: 12 }).notNull().unique(), // unique, immutable referral code
  commissionRate: numeric("commission_rate", { precision: 5, scale: 2 }).default("50.00"), // default 50%
  commissionDurationMonths: integer("commission_duration_months").default(6), // default 6 months for partners
  status: text("status").notNull().default("active"), // active, paused
  totalReferrals: integer("total_referrals").default(0),
  totalEarnings: numeric("total_earnings", { precision: 10, scale: 2 }).default("0"),
  agreementAcceptedAt: timestamp("agreement_accepted_at"), // null = not accepted yet
  agreementVersion: text("agreement_version"), // version they accepted, e.g. "2026-01-03"
  createdAt: timestamp("created_at").defaultNow(),
});

/**
 * Password-reset tokens for Partner Portal and Sales Portal.
 * Store only token hashes; accountType prevents cross-portal token reuse.
 */
export const portalPasswordResetTokens = pgTable(
  "portal_password_reset_tokens",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    accountType: text("account_type").notNull(), // partner | salesperson
    accountId: varchar("account_id").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at").notNull(),
    usedAt: timestamp("used_at"),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => [
    index("portal_password_reset_tokens_account_idx").on(t.accountType, t.accountId),
  ],
);

export type PortalPasswordResetToken = typeof portalPasswordResetTokens.$inferSelect;

// Commissions for both partners and salespeople
export const commissions = pgTable("commissions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }), // the paying user
  partnerId: varchar("partner_id").references(() => partners.id, { onDelete: "set null" }), // nullable
  salespersonId: varchar("salesperson_id").references(() => salespeople.id, { onDelete: "set null" }), // nullable
  amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
  billingPeriod: timestamp("billing_period").notNull(), // the invoice/subscription period
  invoiceId: text("invoice_id"), // Stripe invoice ID
  status: text("status").notNull().default("pending"), // pending, approved, paid
  paidAt: timestamp("paid_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertPartnerSchema = createInsertSchema(partners).omit({
  id: true,
  refCode: true,
  createdAt: true,
  totalReferrals: true,
  totalEarnings: true,
});

export const insertCommissionSchema = createInsertSchema(commissions).omit({
  id: true,
  createdAt: true,
  paidAt: true,
});

export type InsertPartner = z.infer<typeof insertPartnerSchema>;
export type Partner = typeof partners.$inferSelect;
export type InsertCommission = z.infer<typeof insertCommissionSchema>;
export type Commission = typeof commissions.$inferSelect;

export const insertSalespersonSchema = createInsertSchema(salespeople).omit({
  id: true,
  loginCode: true,
  createdAt: true,
  totalBookings: true,
  totalConversions: true,
  totalEarnings: true,
  setupTasksCompleted: true,
  setupTaskEarningsTotal: true,
});

export const insertDemoBookingSchema = createInsertSchema(demoBookings).omit({
  id: true,
  createdAt: true,
});

export const insertSalesConversionSchema = createInsertSchema(salesConversions).omit({
  id: true,
  createdAt: true,
  paidAt: true,
});

export const insertGrowthEngineSetupTaskSchema = createInsertSchema(growthEngineSetupTasks).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertSalesperson = z.infer<typeof insertSalespersonSchema>;
export type Salesperson = typeof salespeople.$inferSelect;
export type InsertDemoBooking = z.infer<typeof insertDemoBookingSchema>;
export type DemoBooking = typeof demoBookings.$inferSelect;
export type InsertSalesConversion = z.infer<typeof insertSalesConversionSchema>;
export type SalesConversion = typeof salesConversions.$inferSelect;
export type GrowthEngineSetupTask = typeof growthEngineSetupTasks.$inferSelect;
export type InsertGrowthEngineSetupTask = z.infer<typeof insertGrowthEngineSetupTaskSchema>;

// Agreement acceptances - legal audit trail
export const agreementAcceptances = pgTable("agreement_acceptances", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  agreementType: text("agreement_type").notNull(), // 'partner_referral' or 'salesperson_commission'
  agreementVersion: text("agreement_version").notNull(), // e.g., "2026-01-03"
  partnerId: varchar("partner_id").references(() => partners.id, { onDelete: "set null" }),
  salespersonId: varchar("salesperson_id").references(() => salespeople.id, { onDelete: "set null" }),
  ipAddress: text("ip_address").notNull(),
  userAgent: text("user_agent"),
  acceptedAt: timestamp("accepted_at").defaultNow(),
});

export const insertAgreementAcceptanceSchema = createInsertSchema(agreementAcceptances).omit({
  id: true,
});

export type InsertAgreementAcceptance = z.infer<typeof insertAgreementAcceptanceSchema>;
export type AgreementAcceptance = typeof agreementAcceptances.$inferSelect;

// ============= MULTI-CHANNEL CRM SCHEMA =============

// Channel enum - all supported messaging channels
export const CHANNELS = ['whatsapp', 'instagram', 'facebook', 'sms', 'webchat', 'telegram', 'tiktok', 'gohighlevel', 'calendly', 'shopify', 'woocommerce', 'email'] as const;
export type Channel = typeof CHANNELS[number];

// Channel metadata for UI and logic
export const CHANNEL_INFO: Record<Channel, { 
  label: string; 
  icon: string; 
  color: string;
  isMessaging: boolean; // false for lead-intake only (TikTok)
  supportsMedia: boolean;
}> = {
  whatsapp: { label: 'WhatsApp', icon: 'message-circle', color: '#25D366', isMessaging: true, supportsMedia: true },
  instagram: { label: 'Instagram', icon: 'instagram', color: '#E4405F', isMessaging: true, supportsMedia: true },
  facebook: { label: 'Messenger', icon: 'facebook', color: '#1877F2', isMessaging: true, supportsMedia: true },
  sms: { label: 'SMS', icon: 'smartphone', color: '#6B7280', isMessaging: true, supportsMedia: false },
  webchat: { label: 'Web Chat', icon: 'globe', color: '#3B82F6', isMessaging: true, supportsMedia: true },
  telegram: { label: 'Telegram', icon: 'send', color: '#0088CC', isMessaging: true, supportsMedia: true },
  tiktok: { label: 'TikTok', icon: 'video', color: '#000000', isMessaging: false, supportsMedia: false }, // Lead-intake only
  gohighlevel: { label: 'CRM', icon: 'link-2', color: '#6366F1', isMessaging: true, supportsMedia: true },
  calendly: { label: 'Calendly', icon: 'calendar', color: '#006BFF', isMessaging: false, supportsMedia: false },
  shopify: { label: 'Shopify', icon: 'shopping-cart', color: '#96BF48', isMessaging: false, supportsMedia: false },
  woocommerce: { label: 'WooCommerce', icon: 'shopping-cart', color: '#96588A', isMessaging: false, supportsMedia: false },
  email: { label: 'Email', icon: 'mail', color: '#EA4335', isMessaging: true, supportsMedia: true },
};

// Unified contacts table - one record per lead
export const contacts = pgTable("contacts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"), // Primary phone number (E.164 format)
  avatar: text("avatar"),
  avatarFetchedAt: timestamp("avatar_fetched_at"), // When avatar was last fetched from channel API
  
  // Channel identifiers (platform-specific IDs)
  whatsappId: text("whatsapp_id"), // WhatsApp phone number
  instagramId: text("instagram_id"), // Instagram user ID
  facebookId: text("facebook_id"), // Facebook PSID
  telegramId: text("telegram_id"), // Telegram chat ID
  ghlId: text("ghl_id"), // GoHighLevel (LeadConnector) contact ID
  /** Immutable Website Chat visitor UUID. Never reused as contacts.phone. */
  webchatId: text("webchat_id"),
  
  // Primary channel logic
  primaryChannel: text("primary_channel").notNull().default("whatsapp"), // Auto-detected from last incoming message
  primaryChannelOverride: text("primary_channel_override"), // Manual override if user explicitly selects
  lastIncomingChannel: text("last_incoming_channel"), // Channel of most recent incoming message
  lastIncomingAt: timestamp("last_incoming_at"),
  
  // Lead source tracking
  source: text("source").default("manual"), // manual, whatsapp, instagram, facebook, tiktok, webchat, import
  sourceDetails: jsonb("source_details").default(sql`'{}'::jsonb`), // e.g., { campaign: "summer_sale", adId: "123" }
  
  // CRM fields
  tag: text("tag").notNull().default("New"),
  pipelineStage: text("pipeline_stage").notNull().default("Lead"),
  /** Workspace-specific board column; never used as the canonical CRM stage. */
  pipelineCustomStageId: text("pipeline_custom_stage_id"),
  /** 0–100 cumulative score (W2, automations); null = never scored */
  leadScore: integer("lead_score"),
  /** RGE buyer preference memory (Inventory Intelligence Phase 1) */
  buyerPreferenceProfile: jsonb("buyer_preference_profile").notNull().default(sql`'{}'::jsonb`),
  /** Seller Lead Engine Phase 1 — listing intake separate from buyer preferences */
  sellerPreferenceProfile: jsonb("seller_preference_profile").notNull().default(sql`'{}'::jsonb`),
  notes: text("notes").default(""),
  
  // Follow-up
  followUp: text("follow_up"),
  followUpDate: timestamp("follow_up_date"),

  /**
   * Durable contact-level Pause Automations (operational).
   * Not Do Not Contact, Unqualified, composer Manual, or Copilot Pause AI.
   */
  automationsPaused: boolean("automations_paused").notNull().default(false),
  automationsPausedAt: timestamp("automations_paused_at"),
  automationsPausedByUserId: varchar("automations_paused_by_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  
  // Assignment (team feature)
  assignedTo: varchar("assigned_to").references(() => users.id, { onDelete: "set null" }),
  
  // Custom fields (flexible JSON)
  customFields: jsonb("custom_fields").default(sql`'{}'::jsonb`),
  /** Sanitized website visitor page context (landing/latest URL, UTM, matched rule). */
  webchatContext: jsonb("webchat_context").notNull().default(sql`'{}'::jsonb`),
  
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Conversations table - one per channel per contact
export const conversations = pgTable("conversations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  contactId: varchar("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
  channel: text("channel").notNull(), // whatsapp, instagram, facebook, sms, webchat, telegram
  
  // Channel-specific metadata
  channelAccountId: text("channel_account_id"), // Which connected account (for multi-number setups)
  externalThreadId: text("external_thread_id"), // Platform's thread/conversation ID
  
  // Status
  status: text("status").notNull().default("open"), // open, pending, resolved, closed
  unreadCount: integer("unread_count").default(0),
  
  // 24-hour window tracking (WhatsApp Business API)
  windowActive: boolean("window_active").default(false),
  windowExpiresAt: timestamp("window_expires_at"),
  
  // Last activity
  lastMessageAt: timestamp("last_message_at"),
  lastMessagePreview: text("last_message_preview"),
  lastMessageDirection: text("last_message_direction"), // inbound, outbound
  /** ISO timestamp of the inbound message whose reply recommendation was dismissed. */
  dismissedReplyMessageAt: text("dismissed_reply_message_at"),

  /** Email thread subject (nullable for non-email channels). */
  subject: text("subject"),

  /**
   * CRM re-engagement follow-up state (JSON document) — see `shared/reEngagement.ts`.
   * DB: `migrations/0013_conversations_re_engagement.sql` (additive jsonb; not a boolean flag).
   */
  reEngagement: jsonb("re_engagement").notNull().default(sql`'{}'::jsonb`),
  /** AI Brain pause/resume for this conversation (not contact-level Pause Automations). */
  aiControl: jsonb("ai_control").notNull().default(sql`'{}'::jsonb`),
  shoppingState: jsonb("shopping_state").notNull().default(sql`'{}'::jsonb`),
  
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Messages table - individual messages within conversations
export const messages = pgTable(
  "messages",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    conversationId: varchar("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
    contactId: varchar("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
    userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),

    // Message content
    direction: text("direction").notNull(), // inbound, outbound
    content: text("content"), // Text content
    contentType: text("content_type").notNull().default("text"), // text, image, video, audio, document, location, template

    // Media attachments
    /** Permanent URL (e.g. Cloudflare R2 public URL or /objects/uploads) — never rely on provider CDNs long-term */
    mediaUrl: text("media_url"),
    mediaType: text("media_type"), // image | video | audio | document (message category)
    mediaThumbnail: text("media_thumbnail"),
    mediaFilename: text("media_filename"), // Actual filename for documents/attachments
    platformMediaId: text("platform_media_id"), // Platform-assigned media ID (e.g. WhatsApp Meta mediaId) for on-demand proxy fetching
    /** Original provider URL at ingest time (debug / backfill); do not render in UI */
    providerMediaUrl: text("provider_media_url"),
    /** Provider-stable id when no URL (e.g. Telegram file_id, Meta media id duplicate) */
    providerMediaId: text("provider_media_id"),
    mediaMimeType: text("media_mime_type"),
    mediaSize: integer("media_size"),
    mediaStorageKey: text("media_storage_key"),
    mediaStoredAt: timestamp("media_stored_at"),

    // Template message (for outbound templates)
    templateId: varchar("template_id"),
    templateVariables: jsonb("template_variables"),

    // Delivery tracking
    status: text("status").notNull().default("pending"), // pending, sent, delivered, read, failed
    externalMessageId: text("external_message_id"), // Platform's message ID
    errorCode: text("error_code"),
    errorMessage: text("error_message"),

    /** WhachatCRM team member who clicked Send (workspace attribution). */
    sentByUserId: varchar("sent_by_user_id").references(() => users.id, { onDelete: "set null" }),
    /** Origin of outbound copy: human | ai_brain | chatbot | workflow | auto_reply */
    generatedBy: text("generated_by"),
    /** Policy/debug outcome only — never store hidden prompts. */
    generationMeta: jsonb("generation_meta"),

    // Fallback delivery tracking
    sentViaFallback: boolean("sent_via_fallback").default(false),
    fallbackChannel: text("fallback_channel"), // Channel used for fallback delivery

    // Timestamps
    sentAt: timestamp("sent_at"),
    deliveredAt: timestamp("delivered_at"),
    readAt: timestamp("read_at"),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => ({
    userExternalMessageIdLookup: index("messages_user_external_message_lookup_idx")
      .on(t.userId, t.externalMessageId)
      .where(sql`${t.externalMessageId} IS NOT NULL`),
  })
);

/** Additive receipt keys, independent of historical duplicate messages. */
export const inboundMessageReceipts = pgTable("inbound_message_receipts", {
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  channel: text("channel").notNull(),
  externalMessageId: text("external_message_id").notNull(),
  claimToken: uuid("claim_token"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  messageId: varchar("message_id").references(() => messages.id, { onDelete: "set null" }),
}, table => [primaryKey({ columns: [table.userId, table.channel, table.externalMessageId] })]);

/** Preset campaign enrollments — manual enrollment first; scheduler advances steps. */
export const campaignEnrollments = pgTable("campaign_enrollments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  campaignId: varchar("campaign_id").notNull().references(() => presetCampaigns.id, { onDelete: "cascade" }),
  contactId: varchar("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
  conversationId: varchar("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
  status: text("status").notNull().default("active"), // active | paused | completed | failed | cancelled
  currentStepIndex: integer("current_step_index").notNull().default(0),
  nextRunAt: timestamp("next_run_at"),
  lastRunAt: timestamp("last_run_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

/** Per-step send audit for preset campaign enrollments. */
export const campaignStepEvents = pgTable("campaign_step_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  enrollmentId: varchar("enrollment_id").notNull().references(() => campaignEnrollments.id, { onDelete: "cascade" }),
  campaignId: varchar("campaign_id").notNull().references(() => presetCampaigns.id, { onDelete: "cascade" }),
  contactId: varchar("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
  stepIndex: integer("step_index").notNull(),
  status: text("status").notNull().default("pending"), // pending | sent | failed | skipped
  scheduledFor: timestamp("scheduled_for"),
  sentAt: timestamp("sent_at"),
  errorMessage: text("error_message"),
  providerMessageId: text("provider_message_id"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertCampaignEnrollmentSchema = createInsertSchema(campaignEnrollments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertCampaignStepEventSchema = createInsertSchema(campaignStepEvents).omit({
  id: true,
  createdAt: true,
});

export type InsertCampaignEnrollment = z.infer<typeof insertCampaignEnrollmentSchema>;
export type CampaignEnrollment = typeof campaignEnrollments.$inferSelect;
export type InsertCampaignStepEvent = z.infer<typeof insertCampaignStepEventSchema>;
export type CampaignStepEvent = typeof campaignStepEvents.$inferSelect;

// Activity events for timeline (messages, AI events, status changes)
export const activityEvents = pgTable("activity_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  contactId: varchar("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
  conversationId: varchar("conversation_id").references(() => conversations.id, { onDelete: "cascade" }),
  
  // Event type
  eventType: text("event_type").notNull(), // message, tag_change, stage_change, assignment, note, ai_response, lead_created, channel_switch
  
  // Event data (flexible JSON)
  eventData: jsonb("event_data").notNull().default(sql`'{}'::jsonb`),
  
  // Actor (who triggered the event)
  actorType: text("actor_type").notNull().default("system"), // user, contact, system, ai
  actorId: varchar("actor_id"), // User ID if actorType is 'user'
  
  createdAt: timestamp("created_at").defaultNow(),
});

// Channel feature flags - enable/disable channels per user
export const channelSettings = pgTable("channel_settings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  channel: text("channel").notNull(), // whatsapp, instagram, facebook, sms, webchat, telegram, tiktok
  
  // Connection status
  isEnabled: boolean("is_enabled").default(false),
  isConnected: boolean("is_connected").default(false),
  
  // Channel-specific credentials/config (encrypted)
  config: jsonb("config").default(sql`'{}'::jsonb`),
  
  // Fallback settings
  fallbackEnabled: boolean("fallback_enabled").default(false), // Allow this channel as fallback
  fallbackPriority: integer("fallback_priority").default(0), // Lower = higher priority
  
  // Rate limiting
  dailyLimit: integer("daily_limit"),
  messagesSentToday: integer("messages_sent_today").default(0),
  
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Insert schemas
export const insertContactSchema = createInsertSchema(contacts).omit({
  pipelineCustomStageId: true,
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertConversationSchema = createInsertSchema(conversations).omit({
  dismissedReplyMessageAt: true,
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertMessageSchema = createInsertSchema(messages).omit({
  id: true,
  createdAt: true,
});

export const insertActivityEventSchema = createInsertSchema(activityEvents).omit({
  id: true,
  createdAt: true,
});

export const insertChannelSettingSchema = createInsertSchema(channelSettings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

// Types
export type InsertContact = z.infer<typeof insertContactSchema>;
// Older internal contact projections and fixtures may omit the additive board metadata.
export type Contact = Omit<typeof contacts.$inferSelect, "pipelineCustomStageId"> & { pipelineCustomStageId?: string | null };
export type InsertConversation = z.infer<typeof insertConversationSchema>;
export type Conversation = Omit<typeof conversations.$inferSelect, "dismissedReplyMessageAt"> & { dismissedReplyMessageAt?: string | null };
export type InsertMessage = z.infer<typeof insertMessageSchema>;
export type Message = typeof messages.$inferSelect;
export type InsertActivityEvent = z.infer<typeof insertActivityEventSchema>;
export type ActivityEvent = typeof activityEvents.$inferSelect;
export type InsertChannelSetting = z.infer<typeof insertChannelSettingSchema>;
export type ChannelSetting = typeof channelSettings.$inferSelect;

/** Connected email mailboxes (Gmail Phase 1A; multi-mailbox-ready). */
export const emailMailboxes = pgTable(
  "email_mailboxes",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    workspaceUserId: varchar("workspace_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    connectedByUserId: varchar("connected_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull().default("gmail"),
    emailAddress: text("email_address").notNull(),
    displayName: text("display_name"),
    providerAccountId: text("provider_account_id"),
    accessTokenEncrypted: text("access_token_encrypted").notNull(),
    refreshTokenEncrypted: text("refresh_token_encrypted"),
    tokenExpiresAt: timestamp("token_expires_at"),
    scopes: text("scopes"),
    syncCursor: text("sync_cursor"),
    lastSyncAt: timestamp("last_sync_at"),
    syncStatus: text("sync_status").notNull().default("disconnected"),
    syncError: text("sync_error"),
    syncProgressCurrent: integer("sync_progress_current").default(0),
    syncProgressTotal: integer("sync_progress_total").default(0),
    webhookSubscriptionId: text("webhook_subscription_id"),
    webhookExpiresAt: timestamp("webhook_expires_at"),
    /** Gmail users.watch metadata (Phase 1B). Separate from syncCursor. */
    gmailWatchHistoryId: text("gmail_watch_history_id"),
    gmailWatchExpiration: timestamp("gmail_watch_expiration"),
    gmailWatchStatus: text("gmail_watch_status").notNull().default("not_configured"),
    gmailWatchLastRegisteredAt: timestamp("gmail_watch_last_registered_at"),
    gmailWatchLastNotificationAt: timestamp("gmail_watch_last_notification_at"),
    gmailWatchLastError: text("gmail_watch_last_error"),
    /** Mailbox-level sync coalescing (push + poll). */
    syncPending: boolean("sync_pending").notNull().default(false),
    syncLockUntil: timestamp("sync_lock_until"),
    syncLockOwner: text("sync_lock_owner"),
    /** Last historyId observed from a Pub/Sub notification (diagnostic high-water). */
    observedRemoteHistoryId: text("observed_remote_history_id"),
    isPrimary: boolean("is_primary").notNull().default(true),
    visibility: text("visibility").notNull().default("workspace"),
    signatureHtml: text("signature_html"),
    syncFromDate: timestamp("sync_from_date"),
    initialSyncMode: text("initial_sync_mode").notNull().default("last_7_days"),
    messagesSentToday: integer("messages_sent_today").default(0),
    messagesSentHour: integer("messages_sent_hour").default(0),
    sendCountDayKey: text("send_count_day_key"),
    sendCountHourKey: text("send_count_hour_key"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
  },
  (t) => ({
    workspaceProviderEmailUq: uniqueIndex("email_mailboxes_workspace_provider_email_uq").on(
      t.workspaceUserId,
      t.provider,
      t.emailAddress,
    ),
  }),
);

export const emailMessageDetails = pgTable("email_message_details", {
  messageId: varchar("message_id")
    .primaryKey()
    .references(() => messages.id, { onDelete: "cascade" }),
  subject: text("subject"),
  htmlBody: text("html_body"),
  textBody: text("text_body"),
  fromAddress: text("from_address"),
  toAddresses: jsonb("to_addresses").notNull().default(sql`'[]'::jsonb`),
  ccAddresses: jsonb("cc_addresses").notNull().default(sql`'[]'::jsonb`),
  bccAddresses: jsonb("bcc_addresses").notNull().default(sql`'[]'::jsonb`),
  replyToAddress: text("reply_to_address"),
  /** Display name from Reply-To header when present. */
  replyToName: text("reply_to_name"),
  rfcMessageId: text("rfc_message_id"),
  inReplyTo: text("in_reply_to"),
  referencesHeader: jsonb("references_header").notNull().default(sql`'[]'::jsonb`),
  providerThreadId: text("provider_thread_id"),
  snippet: text("snippet"),
  hasAttachments: boolean("has_attachments").notNull().default(false),
  attachmentMetadata: jsonb("attachment_metadata").notNull().default(sql`'[]'::jsonb`),
  selectedHeaders: jsonb("selected_headers").notNull().default(sql`'{}'::jsonb`),
  /**
   * Structured source classification (e.g. website_form).
   * Raw htmlBody/textBody remain the audit copy of the original notification.
   */
  sourceType: text("source_type"),
  sourceMetadata: jsonb("source_metadata").notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at").defaultNow(),
});

export const emailOauthStates = pgTable("email_oauth_states", {
  state: text("state").primaryKey(),
  workspaceUserId: varchar("workspace_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  connectedByUserId: varchar("connected_by_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  codeVerifier: text("code_verifier"),
  redirectUri: text("redirect_uri"),
  createdAt: timestamp("created_at").defaultNow(),
  expiresAt: timestamp("expires_at").notNull(),
});

export type EmailMailbox = typeof emailMailboxes.$inferSelect;
export type InsertEmailMailbox = typeof emailMailboxes.$inferInsert;
export type EmailMessageDetail = typeof emailMessageDetails.$inferSelect;
export type InsertEmailMessageDetail = typeof emailMessageDetails.$inferInsert;

// Support tickets table - for tracking user support requests
export const supportTickets = pgTable("support_tickets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }),
  userEmail: text("user_email").notNull(),
  userName: text("user_name"),
  subject: text("subject").notNull(),
  message: text("message").notNull(),
  status: text("status").notNull().default("open"), // open, in_progress, resolved, closed
  priority: text("priority").default("normal"), // low, normal, high, urgent
  category: text("category"), // billing, technical, feature_request, bug, other
  assignedTo: text("assigned_to"), // admin/support person handling it
  notes: text("notes"), // internal notes
  resolvedAt: timestamp("resolved_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertSupportTicketSchema = createInsertSchema(supportTickets).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  resolvedAt: true,
});
export type InsertSupportTicket = z.infer<typeof insertSupportTicketSchema>;
export type SupportTicket = typeof supportTickets.$inferSelect;

/**
 * Unread for the conversation represented by this row.
 * Email: one row per thread — unread is that conversation only.
 * Chat channels: one row per contact — unread is the primary messaging conversation.
 */
export type InboxItem = {
  contact: Contact;
  conversation: Conversation;
  channel: Channel;
  lastMessage: string;
  lastMessageAt: Date | null;
  unreadCount: number;
  /** Sum of unread across all conversations for this contact (aggregate helpers). */
  contactUnreadTotal?: number;
  /**
   * Email rows only: local `messages.id` of the newest message in that thread.
   * Used for quick-delete of the latest Gmail message (not the whole thread).
   */
  lastEmailMessageId?: string | null;
  /**
   * Website-form visitor identity for email rows (from persisted source_metadata).
   * Display-only — does not rewrite the underlying contact row.
   */
  formIdentity?: {
    isWebsiteForm: true;
    displayName: string | null;
    displayEmail: string | null;
    subjectLine: string | null;
    leadSource: "Website Form";
    sourcePageUrl: string | null;
    notificationFromEmail: string | null;
  } | null;
};

// ==========================================
// AI BRAIN TABLES (PRO FEATURE)
// ==========================================

// AI Business Knowledge - per-account business context for AI
export const agentNeighborhoodPages = pgTable("agent_neighborhood_pages", {
  publicLanguage: text("public_language").notNull().default("en"),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  slug: text("slug").notNull(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  state: text("state").notNull(),
  country: text("country").notNull().default("US"),
  customBoundary: jsonb("custom_boundary").$type<import("./agent/neighborhoodListingGeo").PolygonBoundary | null>(),
  content: text("content").notNull(),
  photos: jsonb("photos").$type<Array<{ url: string; alt: string }>>().notNull().default(sql`'[]'::jsonb`),
  published: boolean("published").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique("agent_neighborhood_pages_owner_slug_unique").on(table.userId, table.slug),
  index("agent_neighborhood_pages_published_idx").on(table.id).where(sql`${table.published}`),
]);

export const aiBusinessKnowledge = pgTable("ai_business_knowledge", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  businessName: text("business_name"),
  industry: text("industry"), // real_estate, travel, contractor, ecommerce, service, etc.
  servicesProducts: text("services_products"), // JSON string of services/products
  businessHours: text("business_hours"), // Business hours description
  locations: text("locations"), // Comma-separated locations
  bookingLink: text("booking_link"),
  /** Public-facing display name (overrides users.name on flyers). */
  displayName: text("display_name"),
  /** Company/agency logo URL or data URL. */
  companyLogo: text("company_logo"),
  publicPhone: text("public_phone"),
  publicEmail: text("public_email"),
  publicWebsite: text("public_website"),
  facebookUrl: text("facebook_url"),
  instagramUrl: text("instagram_url"),
  linkedinUrl: text("linkedin_url"),
  youtubeUrl: text("youtube_url"),
  aboutText: text("about_text"),
  faqs: jsonb("faqs").default(sql`'[]'::jsonb`), // Array of {question, answer}
  salesGoals: text("sales_goals"), // book_call, get_phone, collect_deposit, etc.
  customInstructions: text("custom_instructions"), // Additional AI instructions
  qualifyingQuestions: jsonb("qualifying_questions").default(sql`'[]'::jsonb`), // Industry-specific questions
  /** Canonical URL last saved for Website Knowledge (V1). */
  websiteKnowledgeUrl: text("website_knowledge_url"),
  /** Concise summary from scan + AI; injected into Copilot / Auto prompts (capped). */
  websiteKnowledgeSummary: text("website_knowledge_summary"),
  /** URLs actually fetched during last successful save. */
  websiteKnowledgeSourceUrls: jsonb("website_knowledge_source_urls").default(sql`'[]'::jsonb`),
  /**
   * Guided source URLs the user entered, one entry per slot (`WebsiteKnowledgeSourceEntry`).
   * Persisted so rescans stay additive; migrates 1:1 into the V2 sources table.
   */
  websiteKnowledgeSources: jsonb("website_knowledge_sources").notNull().default(sql`'[]'::jsonb`),
  /** When website knowledge summary was last saved. */
  websiteKnowledgeUpdatedAt: timestamp("website_knowledge_updated_at"),
  /** Structured-facts pipeline active for this workspace. Flipped on first successful publish. */
  knowledgeV2Enabled: boolean("knowledge_v2_enabled").notNull().default(false),
  /** Per-workspace overrides for fact TTLs and stale-fact behaviour (`KnowledgeFreshnessPolicy`). */
  knowledgeFreshnessPolicy: jsonb("knowledge_freshness_policy").notNull().default(sql`'{}'::jsonb`),
  /** Workspace master switch for public MLS listing share pages. */
  publishListingsPublicly: boolean("publish_listings_publicly").notNull().default(false),
  /** Public agent marketing page enabled. */
  agentPageEnabled: boolean("agent_page_profile_enabled").notNull().default(false),
  agentPageLegacyEnabled: boolean("agent_page_enabled").notNull().default(false),
  agentPageSlug: text("agent_page_slug"),
  agentPageDisplayName: text("agent_page_display_name"),
  agentPageBio: text("agent_page_bio"),
  agentPageLanguage: text("agent_page_language").notNull().default("en"),
  agentPageUseCustomBio: boolean("agent_page_use_custom_bio").notNull().default(false),
  agentPageMarketArea: text("agent_page_market_area"),
  agentPagePreferredLeadCapture: text("agent_page_preferred_lead_capture").notNull().default("webchat"),
  agentPageShowHomeValueCta: boolean("agent_page_show_home_value_cta").notNull().default(true),
  agentPageAnalytics: jsonb("agent_page_analytics").notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

/**
 * V2 Website Knowledge sources — one row per page the workspace asked us to learn from.
 *
 * Named `ai_website_knowledge_sources` because `website_knowledge_sources` is already a
 * jsonb column on `ai_business_knowledge` (the V1 slot list, kept for compatibility).
 * Raw page text is never stored here — only its hash, length, and a structured extraction
 * artifact for the current extractor version (not a substitute for draft or published facts).
 */
export const aiWebsiteKnowledgeSources = pgTable("ai_website_knowledge_sources", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** Exactly what the user entered. */
  url: text("url").notNull(),
  /** Lowercased, de-hashed, de-trailing-slashed comparison key. */
  normalizedUrl: text("normalized_url").notNull(),
  /** Bridge to the legacy nine fixed slots; null for sources added in V2. */
  slotKey: text("slot_key"),
  title: text("title"),
  customLabel: text("custom_label"),
  /** pricing | services | about | faq | policy | contact | locations | other */
  detectedType: text("detected_type").notNull().default("other"),
  /** pending | scanning | scanned | failed | stale | disabled */
  status: text("status").notNull().default("pending"),
  isEnabled: boolean("is_enabled").notNull().default(true),
  contentHash: text("content_hash"),
  charCount: integer("char_count").notNull().default(0),
  scanVersion: integer("scan_version").notNull().default(0),
  errorCode: text("error_code"),
  errorMessage: text("error_message"),
  metadata: jsonb("metadata").notNull().default(sql`'{}'::jsonb`),
  firstAddedAt: timestamp("first_added_at").defaultNow(),
  lastScannedAt: timestamp("last_scanned_at"),
  lastSuccessfulScanAt: timestamp("last_successful_scan_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
  userNormalizedUrlIdx: uniqueIndex("ai_website_knowledge_sources_user_url_idx").on(
    t.userId,
    t.normalizedUrl,
  ),
  userEnabledIdx: index("ai_website_knowledge_sources_user_enabled_idx").on(t.userId, t.isEnabled),
}));

export type AiWebsiteKnowledgeSourceRow = typeof aiWebsiteKnowledgeSources.$inferSelect;

/**
 * Structured, source-backed business facts — the factual source of truth for AI Brain.
 *
 * Scanning only ever writes `draft`; retrieval and Workspace Intelligence read `published`
 * only, so a scan can never change live AI behaviour as a side effect.
 */
export const businessKnowledgeFacts = pgTable("business_knowledge_facts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** Null means manually entered — survives every rescan and source removal. */
  sourceId: varchar("source_id").references(() => aiWebsiteKnowledgeSources.id, {
    onDelete: "set null",
  }),
  factType: text("fact_type").notNull(),
  /** Stable dedupe identity, e.g. `pricing_plan:business-listing`. */
  factKey: text("fact_key").notNull(),
  data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
  /** draft | published | retired */
  state: text("state").notNull().default("draft"),
  /**
   * What a draft is asking for: add | update | retire | suggest.
   * `suggest` is a change to a fact the user controls — review shows it, publish never
   * applies it silently. Null on published and retired rows.
   */
  proposedAction: text("proposed_action"),
  /** See FACT_PRECEDENCE in shared/businessKnowledgeFacts.ts. */
  origin: text("origin").notNull().default("ai_extracted"),
  confidence: doublePrecision("confidence").notNull().default(0.5),
  isPinned: boolean("is_pinned").notNull().default(false),
  userEdited: boolean("user_edited").notNull().default(false),
  /** Shared by facts that claim the same key with different values. */
  conflictGroup: text("conflict_group"),
  /** null | precedence | user — how the conflict was settled. */
  conflictResolution: text("conflict_resolution"),
  supersededByFactId: varchar("superseded_by_fact_id"),
  sourceUrl: text("source_url"),
  sourceTitle: text("source_title"),
  /** Short supporting quote (<=400 chars) — never the full page body. */
  excerpt: text("excerpt"),
  /** All supporting sources: [{ sourceId, url, title, verifiedAt }]. */
  provenance: jsonb("provenance").notNull().default(sql`'[]'::jsonb`),
  firstSeenAt: timestamp("first_seen_at").defaultNow(),
  /** Drives freshness — bumped whenever a scan re-confirms the same value. */
  lastVerifiedAt: timestamp("last_verified_at").defaultNow(),
  publishedAt: timestamp("published_at"),
  retiredAt: timestamp("retired_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
  userStateTypeIdx: index("business_knowledge_facts_user_state_type_idx").on(
    t.userId,
    t.state,
    t.factType,
  ),
  userFactKeyIdx: index("business_knowledge_facts_user_fact_key_idx").on(t.userId, t.factKey),
  userSourceIdx: index("business_knowledge_facts_user_source_idx").on(t.userId, t.sourceId),
  /**
   * At most one live published value and one proposed draft per key. This is what stops
   * two concurrent scans from proposing rival rows; retired history is exempt.
   */
  userKeyStateLiveUq: uniqueIndex("business_knowledge_facts_user_key_state_live_idx")
    .on(t.userId, t.factKey, t.state)
    .where(sql`state IN ('draft', 'published')`),
}));

export type BusinessKnowledgeFactRow = typeof businessKnowledgeFacts.$inferSelect;

/**
 * Workspace-owned Offers & Payment Links — authoritative structured catalog for AI Brain
 * Business Packages / Live Business Data. Not derived from website scans.
 * Tenancy: userId = workspace owner (users.id).
 */
export const workspaceOffers = pgTable("workspace_offers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  internalName: text("internal_name").notNull(),
  displayName: text("display_name").notNull(),
  description: text("description"),
  benefits: jsonb("benefits").notNull().default(sql`'[]'::jsonb`),
  priceDisplay: text("price_display"),
  /** once | day | week | month | quarter | year | custom */
  billingCadence: text("billing_cadence").notNull().default("once"),
  checkoutUrl: text("checkout_url"),
  followUpUrl: text("follow_up_url"),
  /** available | limited | waitlist | unavailable */
  availability: text("availability").notNull().default("available"),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  category: text("category"),
  tags: jsonb("tags").notNull().default(sql`'[]'::jsonb`),
  aiGuidance: text("ai_guidance"),
  archivedAt: timestamp("archived_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
  userActiveSortIdx: index("workspace_offers_user_active_sort_idx").on(
    t.userId,
    t.active,
    t.sortOrder,
  ),
  userArchivedIdx: index("workspace_offers_user_archived_idx").on(t.userId, t.archivedAt),
}));

export type WorkspaceOfferRow = typeof workspaceOffers.$inferSelect;

/**
 * Workspace-owned Marketing Materials (approved flyers, brochures, images, PDFs).
 * Tenancy: userId = workspace owner (users.id). Soft-delete preserves historical messages.
 */
export const workspaceMarketingAssets = pgTable("workspace_marketing_assets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  displayName: text("display_name").notNull(),
  description: text("description"),
  /** en | es | he | all */
  language: text("language").notNull().default("all"),
  topics: jsonb("topics").notNull().default(sql`'[]'::jsonb`),
  enabled: boolean("enabled").notNull().default(true),
  /** image | document */
  kind: text("kind").notNull(),
  mimeType: text("mime_type").notNull(),
  originalFilename: text("original_filename").notNull(),
  mediaUrl: text("media_url").notNull(),
  mediaStorageKey: text("media_storage_key").notNull(),
  mediaSize: integer("media_size").notNull().default(0),
  deletedAt: timestamp("deleted_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
  userEnabledIdx: index("workspace_marketing_assets_user_enabled_idx").on(
    t.userId,
    t.enabled,
    t.deletedAt,
  ),
  userCreatedIdx: index("workspace_marketing_assets_user_created_idx").on(t.userId, t.createdAt),
}));

export type WorkspaceMarketingAssetRow = typeof workspaceMarketingAssets.$inferSelect;

/** Leased extraction jobs — scanning runs outside the HTTP request. */
export const aiKnowledgeScanJobs = pgTable("ai_knowledge_scan_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** pending | running | completed | failed | cancelled */
  status: text("status").notNull().default("pending"),
  /** Source ids to process, in order. */
  sourceIds: jsonb("source_ids").notNull().default(sql`'[]'::jsonb`),
  /** Per-source outcome keyed by source id. */
  itemResults: jsonb("item_results").notNull().default(sql`'{}'::jsonb`),
  leaseOwner: text("lease_owner"),
  leaseExpiresAt: timestamp("lease_expires_at"),
  progressCurrent: integer("progress_current").notNull().default(0),
  progressTotal: integer("progress_total").notNull().default(0),
  factsProposed: integer("facts_proposed").notNull().default(0),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at").defaultNow(),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
  claimIdx: index("ai_knowledge_scan_jobs_claim_idx").on(t.status, t.leaseExpiresAt, t.createdAt),
  userCreatedIdx: index("ai_knowledge_scan_jobs_user_created_idx").on(t.userId, t.createdAt),
}));

export type AiKnowledgeScanJobRow = typeof aiKnowledgeScanJobs.$inferSelect;

// AI Settings - per-user AI behavior configuration
export const aiSettings = pgTable("ai_settings", {
  shoppingAssistant: jsonb("shopping_assistant").notNull().default(sql`'{}'::jsonb`),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  // AI Mode: off, suggest_only, full_auto
  aiMode: text("ai_mode").notNull().default("suggest_only"),
  rgePropertyFollowUpMinutes: integer("rge_property_follow_up_minutes").notNull().default(5),
  rgePropertyAutoSend: boolean("rge_property_auto_send").notNull().default(false),
  rgeWhatsAppAutoEnabled: boolean("rge_whatsapp_auto_enabled").notNull().default(false),
  // Business hours only mode
  businessHoursOnly: boolean("business_hours_only").default(false),
  // Confidence level: conservative, balanced, aggressive
  confidenceLevel: text("confidence_level").default("balanced"),
  // Lead qualification enabled
  leadQualificationEnabled: boolean("lead_qualification_enabled").default(true),
  // Auto-tagging enabled
  autoTaggingEnabled: boolean("auto_tagging_enabled").default(true),
  // Human handoff keywords
  handoffKeywords: text("handoff_keywords").array().default(sql`'{"call me","human","agent","speak to someone"}'::text[]`),
  // AI voice/persona
  aiPersona: text("ai_persona").default("professional"), // professional, friendly, casual
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// AI Usage Tracking - per-account usage metering
export const aiUsage = pgTable("ai_usage", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  periodStart: timestamp("period_start").notNull(),
  periodEnd: timestamp("period_end").notNull(),
  /** @deprecated Legacy column — never incremented in current code; excluded from active inbox AI reply meter. Kept for historical rows (no migration). */
  messagesGenerated: integer("messages_generated").default(0),
  /** Inbox AI reply generations (Suggest/Auto via suggest-reply). Active internal meter. */
  repliesSuggested: integer("replies_suggested").default(0),
  leadsQualified: integer("leads_qualified").default(0),
  automationsGenerated: integer("automations_generated").default(0),
  tokensUsed: integer("tokens_used").default(0), // Internal tracking only
  usageLimitReached: boolean("usage_limit_reached").default(false),
  alertSent70: boolean("alert_sent_70").default(false),
  alertSent90: boolean("alert_sent_90").default(false),
  pausedAt: timestamp("paused_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

// AI Lead Scores - lead qualification results
export const aiLeadScores = pgTable("ai_lead_scores", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  chatId: varchar("chat_id").notNull().references(() => chats.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  score: integer("score").default(0), // 0-100
  status: text("status").default("new"), // new, warm, hot, unqualified
  intent: text("intent"), // Detected intent (price, availability, quote, book, etc.)
  extractedData: jsonb("extracted_data").default(sql`'{}'::jsonb`), // {name, email, budget, timeline, location, etc.}
  qualifyingAnswers: jsonb("qualifying_answers").default(sql`'[]'::jsonb`), // Array of Q&A pairs
  conversationSummary: text("conversation_summary"),
  lastUpdatedAt: timestamp("last_updated_at").defaultNow(),
  createdAt: timestamp("created_at").defaultNow(),
});

// AI Generated Automations - plain English to workflow
export const aiAutomations = pgTable("ai_automations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  plainEnglishInput: text("plain_english_input").notNull(),
  generatedWorkflow: jsonb("generated_workflow").notNull(), // The workflow structure
  workflowId: varchar("workflow_id").references(() => workflows.id, { onDelete: "set null" }), // If converted to actual workflow
  status: text("status").default("draft"), // draft, active, archived
  createdAt: timestamp("created_at").defaultNow(),
});

// AI Message Log - for abuse prevention and auditing
export const aiMessageLog = pgTable("ai_message_log", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chatId: varchar("chat_id").references(() => chats.id, { onDelete: "set null" }),
  messageType: text("message_type").notNull(), // reply, suggestion, qualification, automation
  inputTokens: integer("input_tokens").default(0),
  outputTokens: integer("output_tokens").default(0),
  model: text("model").default("gpt-5"),
  responseTime: integer("response_time"), // milliseconds
  wasAccepted: boolean("was_accepted"), // For suggestions - did user accept?
  createdAt: timestamp("created_at").defaultNow(),
});

// AI Subscription Add-on - tracks AI Assist subscription
export const aiSubscriptions = pgTable("ai_subscriptions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  stripeSubscriptionId: text("stripe_subscription_id"),
  status: text("status").notNull().default("active"), // active, paused, canceled
  monthlyLimit: integer("monthly_limit").default(5000), // Fair use limit (internal)
  currentPeriodStart: timestamp("current_period_start"),
  currentPeriodEnd: timestamp("current_period_end"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Insert schemas for AI tables
export const insertAiBusinessKnowledgeSchema = createInsertSchema(aiBusinessKnowledge).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertAiSettingsSchema = createInsertSchema(aiSettings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertAiUsageSchema = createInsertSchema(aiUsage).omit({
  id: true,
  createdAt: true,
});

export const insertAiLeadScoreSchema = createInsertSchema(aiLeadScores).omit({
  id: true,
  createdAt: true,
  lastUpdatedAt: true,
});

export const insertAiAutomationSchema = createInsertSchema(aiAutomations).omit({
  id: true,
  createdAt: true,
});

export const insertAiMessageLogSchema = createInsertSchema(aiMessageLog).omit({
  id: true,
  createdAt: true,
});

export const insertAiSubscriptionSchema = createInsertSchema(aiSubscriptions).omit({
  id: true,
  createdAt: true,
});

// Types for AI tables
export type InsertAiBusinessKnowledge = z.infer<typeof insertAiBusinessKnowledgeSchema>;
export type AiBusinessKnowledge = typeof aiBusinessKnowledge.$inferSelect;
export type InsertAiSettings = z.infer<typeof insertAiSettingsSchema>;
export type AiSettings = typeof aiSettings.$inferSelect;
export type InsertAiUsage = z.infer<typeof insertAiUsageSchema>;
export type AiUsage = typeof aiUsage.$inferSelect;
export type InsertAiLeadScore = z.infer<typeof insertAiLeadScoreSchema>;
export type AiLeadScore = typeof aiLeadScores.$inferSelect;
export type InsertAiAutomation = z.infer<typeof insertAiAutomationSchema>;
export type AiAutomation = typeof aiAutomations.$inferSelect;
export type InsertAiMessageLog = z.infer<typeof insertAiMessageLogSchema>;
export type AiMessageLog = typeof aiMessageLog.$inferSelect;
export type InsertAiSubscription = z.infer<typeof insertAiSubscriptionSchema>;
export type AiSubscription = typeof aiSubscriptions.$inferSelect;

// AI Usage Limits (internal - not shown to users)
export const AI_USAGE_LIMITS = {
  monthlyMessageLimit: 5000, // Fair use policy
  warningThreshold70: 0.7,
  warningThreshold90: 0.9,
  maxMessagesPerHour: 100, // Abuse prevention
  maxMessagesPerContact: 10, // Per contact per day
} as const;

// Lead Intent Keywords
export const LEAD_INTENT_KEYWORDS = {
  price: ["price", "cost", "how much", "rate", "fee", "pricing", "quote"],
  availability: ["available", "availability", "when", "schedule", "open", "free"],
  quote: ["quote", "estimate", "proposal", "bid"],
  book: ["book", "appointment", "schedule", "reserve", "meeting"],
  interested: ["interested", "want", "need", "looking for", "inquiry"],
} as const;

// Lead Status Thresholds
export const LEAD_SCORE_THRESHOLDS = {
  unqualified: 0,
  new: 25,
  warm: 50,
  hot: 75,
} as const;

// ==========================================
// PREMIUM TEMPLATE TABLES
// ==========================================

export const templates = pgTable("templates", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  isPremium: boolean("is_premium").default(false),
  version: text("version").default("1.0.0"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const templateEntitlements = pgTable("template_entitlements", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  templateId: text("template_id").notNull(),
  purchasedAt: timestamp("purchased_at"),
  onboardingSubmittedAt: timestamp("onboarding_submitted_at"),
  status: text("status").notNull().default("locked"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const realtorOnboardingSubmissions = pgTable("realtor_onboarding_submissions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  templateId: text("template_id").notNull().default("realtor-growth-engine"),
  submittedAt: timestamp("submitted_at").defaultNow(),
  payload: jsonb("payload").notNull(),
  normalized: jsonb("normalized"),
  status: text("status").notNull().default("submitted"),
});

export const templateInstalls = pgTable("template_installs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  templateId: text("template_id").notNull(),
  installedAt: timestamp("installed_at"),
  installStatus: text("install_status").notNull().default("pending"),
  installLog: text("install_log"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const templateAssets = pgTable("template_assets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  templateId: text("template_id").notNull(),
  assetType: text("asset_type").notNull(),
  version: text("version").default("1.0.0"),
  definition: jsonb("definition").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const userTemplateData = pgTable("user_template_data", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  templateId: text("template_id").notNull(),
  assetType: text("asset_type").notNull(),
  assetKey: text("asset_key").notNull(),
  definition: jsonb("definition").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertTemplateSchema = createInsertSchema(templates);
export const insertTemplateEntitlementSchema = createInsertSchema(templateEntitlements).omit({ id: true, createdAt: true });
export const insertRealtorOnboardingSubmissionSchema = createInsertSchema(realtorOnboardingSubmissions).omit({ id: true, submittedAt: true });
export const insertTemplateInstallSchema = createInsertSchema(templateInstalls).omit({ id: true, createdAt: true });
export const insertTemplateAssetSchema = createInsertSchema(templateAssets).omit({ id: true, createdAt: true });
export const insertUserTemplateDataSchema = createInsertSchema(userTemplateData).omit({ id: true, createdAt: true });

export type Template = typeof templates.$inferSelect;
export type InsertTemplate = z.infer<typeof insertTemplateSchema>;
export type TemplateEntitlement = typeof templateEntitlements.$inferSelect;
export type InsertTemplateEntitlement = z.infer<typeof insertTemplateEntitlementSchema>;
export type RealtorOnboardingSubmission = typeof realtorOnboardingSubmissions.$inferSelect;
export type InsertRealtorOnboardingSubmission = z.infer<typeof insertRealtorOnboardingSubmissionSchema>;
export type TemplateInstall = typeof templateInstalls.$inferSelect;
export type InsertTemplateInstall = z.infer<typeof insertTemplateInstallSchema>;
export type TemplateAsset = typeof templateAssets.$inferSelect;
export type InsertTemplateAsset = z.infer<typeof insertTemplateAssetSchema>;
export type UserTemplateData = typeof userTemplateData.$inferSelect;
export type InsertUserTemplateData = z.infer<typeof insertUserTemplateDataSchema>;

// ─── RGE Inventory Connector (Phase 1 — listing sync foundation) ─────────────
export const inventorySources = pgTable(
  "inventory_sources",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    displayName: text("display_name").notNull().default(""),
    connectionStatus: text("connection_status").notNull().default("disconnected"),
    config: jsonb("config").notNull().default(sql`'{}'::jsonb`),
    credentialsEnc: jsonb("credentials_enc").notNull().default(sql`'{}'::jsonb`),
    integrationId: varchar("integration_id").references(() => integrations.id, { onDelete: "set null" }),
    lastSyncAt: timestamp("last_sync_at"),
    lastSyncStatus: text("last_sync_status"),
    lastSyncError: text("last_sync_error"),
    lastSyncStats: jsonb("last_sync_stats").notNull().default(sql`'{}'::jsonb`),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
  },
  (t) => ({
    userProviderUnique: uniqueIndex("inventory_sources_user_provider_unique").on(t.userId, t.provider),
    userIdIdx: index("inventory_sources_user_id_idx").on(t.userId),
  }),
);

export const inventoryListings = pgTable(
  "inventory_listings",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    sourceId: varchar("source_id").notNull().references(() => inventorySources.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerListingId: text("provider_listing_id").notNull(),
    status: text("status").notNull().default("active"),
    priceCents: bigint("price_cents", { mode: "number" }),
    currency: text("currency").notNull().default("USD"),
    addressLine1: text("address_line1"),
    addressLine2: text("address_line2"),
    city: text("city"),
    state: text("state"),
    zip: text("zip"),
    country: text("country").default("US"),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    beds: numeric("beds", { precision: 4, scale: 1 }),
    baths: numeric("baths", { precision: 4, scale: 1 }),
    propertyType: text("property_type"),
    propertySubtype: text("property_subtype"),
    squareFeet: integer("square_feet"),
    yearBuilt: integer("year_built"),
    hoaFeeCents: integer("hoa_fee_cents"),
    listingDetails: jsonb("listing_details").notNull().default(sql`'{}'::jsonb`),
    description: text("description"),
    features: jsonb("features").notNull().default(sql`'[]'::jsonb`),
    photos: jsonb("photos").notNull().default(sql`'[]'::jsonb`),
    listingUrl: text("listing_url"),
    sourceUpdatedAt: timestamp("source_updated_at"),
    syncedAt: timestamp("synced_at").defaultNow().notNull(),
    firstSeenAt: timestamp("first_seen_at").defaultNow().notNull(),
    syncAlertStatus: text("sync_alert_status").notNull().default("existing"),
    previousPriceCents: bigint("previous_price_cents", { mode: "number" }),
    lastPriceChangeAt: timestamp("last_price_change_at"),
    publicSlug: text("public_slug"),
    listingCompliance: jsonb("listing_compliance").notNull().default(sql`'{}'::jsonb`),
    publishPublicly: boolean("publish_publicly").notNull().default(false),
    publishedAt: timestamp("published_at"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
  },
  (t) => ({
    sourceListingUnique: uniqueIndex("inventory_listings_source_listing_unique").on(
      t.sourceId,
      t.providerListingId,
    ),
    userStatusIdx: index("inventory_listings_user_status_idx").on(t.userId, t.status),
    userCityIdx: index("inventory_listings_user_city_idx").on(t.userId, t.city),
    sourceSyncedIdx: index("inventory_listings_source_synced_idx").on(t.sourceId, t.syncedAt),
    userSyncAlertIdx: index("inventory_listings_user_sync_alert_idx").on(t.userId, t.syncAlertStatus),
    publicSlugUnique: uniqueIndex("inventory_listings_public_slug_unique")
      .on(t.publicSlug)
      .where(sql`${t.publicSlug} is not null`),
    publicSlugLookupIdx: index("inventory_listings_public_slug_lookup_idx")
      .on(t.publicSlug)
      .where(sql`${t.publicSlug} is not null`),
  }),
);

export const insertInventorySourceSchema = createInsertSchema(inventorySources).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertInventoryListingSchema = createInsertSchema(inventoryListings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  firstSeenAt: true,
  syncedAt: true,
});

export type InventorySource = typeof inventorySources.$inferSelect;
export type InsertInventorySource = z.infer<typeof insertInventorySourceSchema>;
export type InventoryListing = typeof inventoryListings.$inferSelect;
export type InsertInventoryListing = z.infer<typeof insertInventoryListingSchema>;

export const contactInventorySavedMatches = pgTable(
  "contact_inventory_saved_matches",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    contactId: varchar("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
    listingId: varchar("listing_id").notNull().references(() => inventoryListings.id, { onDelete: "cascade" }),
    matchScore: integer("match_score"),
    matchReasons: jsonb("match_reasons").notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
  },
  (t) => ({
    contactListingUnique: uniqueIndex("contact_inventory_saved_matches_contact_listing_unique").on(
      t.contactId,
      t.listingId,
    ),
    contactIdIdx: index("contact_inventory_saved_matches_contact_idx").on(t.contactId),
  }),
);

export const insertContactInventorySavedMatchSchema = createInsertSchema(
  contactInventorySavedMatches,
).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type ContactInventorySavedMatch = typeof contactInventorySavedMatches.$inferSelect;
export type InsertContactInventorySavedMatch = z.infer<
  typeof insertContactInventorySavedMatchSchema
>;

export const contactInventoryOpportunities = pgTable(
  "contact_inventory_opportunities",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    contactId: varchar("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
    listingId: varchar("listing_id").notNull().references(() => inventoryListings.id, { onDelete: "cascade" }),
    opportunityType: text("opportunity_type").notNull(),
    score: integer("score").notNull(),
    reasons: jsonb("reasons").notNull().default(sql`'[]'::jsonb`),
    previousPriceCents: bigint("previous_price_cents", { mode: "number" }),
    currentPriceCents: bigint("current_price_cents", { mode: "number" }),
    discoveredAt: timestamp("discovered_at").defaultNow().notNull(),
    status: text("status").notNull().default("new"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
  },
  (t) => ({
    contactListingTypeUnique: uniqueIndex("contact_inventory_opportunities_contact_listing_type_unique").on(
      t.contactId,
      t.listingId,
      t.opportunityType,
    ),
    contactIdIdx: index("contact_inventory_opportunities_contact_idx").on(t.contactId),
    contactStatusIdx: index("contact_inventory_opportunities_contact_status_idx").on(t.contactId, t.status),
    userIdIdx: index("contact_inventory_opportunities_user_idx").on(t.userId),
  }),
);

export const insertContactInventoryOpportunitySchema = createInsertSchema(
  contactInventoryOpportunities,
).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type ContactInventoryOpportunity = typeof contactInventoryOpportunities.$inferSelect;
export type InsertContactInventoryOpportunity = z.infer<
  typeof insertContactInventoryOpportunitySchema
>;

// ─── Contact Notes (Team Notes — collaborative, workspace-scoped) ─────────────
export const contactNotes = pgTable("contact_notes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  workspaceId: varchar("workspace_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  contactId: varchar("contact_id").notNull(),
  content: text("content").notNull(),
  createdByUserId: varchar("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdByName: text("created_by_name").notNull().default(""),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertContactNoteSchema = createInsertSchema(contactNotes).omit({ id: true, createdAt: true });
export type ContactNote = typeof contactNotes.$inferSelect;
export type InsertContactNote = z.infer<typeof insertContactNoteSchema>;

// ─── GHL Sync Failures (Retry queue + admin visibility for outbound sync) ────
export const ghlSyncFailures = pgTable("ghl_sync_failures", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  entityType: text("entity_type").notNull(),   // 'contact' | 'opportunity' | 'message'
  entityId: text("entity_id"),                 // WhachatCRM internal ID (contactId, messageId)
  ghlContactId: text("ghl_contact_id"),        // GHL contact ID
  operation: text("operation").notNull(),       // 'sync_contact_fields' | 'sync_outbound_message' | 'sync_pipeline_stage'
  payload: jsonb("payload").default(sql`'{}'::jsonb`),
  errorMessage: text("error_message"),
  retryCount: integer("retry_count").default(0),
  nextRetryAt: timestamp("next_retry_at"),
  resolvedAt: timestamp("resolved_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertGhlSyncFailureSchema = createInsertSchema(ghlSyncFailures).omit({ id: true, createdAt: true, updatedAt: true });
export type GhlSyncFailure = typeof ghlSyncFailures.$inferSelect;
export type InsertGhlSyncFailure = z.infer<typeof insertGhlSyncFailureSchema>;

// ─── GHL Event Dedup (Idempotency tracking for webhook events) ──────────────
export const ghlEventDedup = pgTable("ghl_event_dedup", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  integrationId: varchar("integration_id").notNull().references(() => integrations.id, { onDelete: "cascade" }),
  eventId: text("event_id").notNull(), // GHL's event ID
  eventType: text("event_type").notNull(), // ContactCreate, ContactUpdate, etc.
  processedAt: timestamp("processed_at").defaultNow(),
});

export const insertGhlEventDedupSchema = createInsertSchema(ghlEventDedup).omit({ id: true, processedAt: true });
export type GhlEventDedup = typeof ghlEventDedup.$inferSelect;
export type InsertGhlEventDedup = z.infer<typeof insertGhlEventDedupSchema>;

/** GHL Marketplace install registry — webhook, CSV import, and OAuth linkage. */
export const ghlMarketplaceInstalls = pgTable(
  "ghl_marketplace_installs",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    agency: text("agency"),
    companyId: text("company_id").notNull(),
    locationId: text("location_id"),
    subAccountName: text("sub_account_name"),
    whiteLabeled: boolean("white_labeled"),
    agencyOwner: text("agency_owner"),
    agencyEmail: text("agency_email"),
    installDate: timestamp("install_date"),
    installationStatus: text("installation_status"),
    uninstallDate: timestamp("uninstall_date"),
    pricePlan: text("price_plan"),
    billingStatus: text("billing_status"),
    appId: text("app_id"),
    marketplacePlanId: text("marketplace_plan_id"),
    paymentStatus: text("payment_status"),
    ghlUserId: text("ghl_user_id"),
    previousVersionId: text("previous_version_id"),
    versionId: text("version_id"),
    ghlTrialOnTrial: boolean("ghl_trial_on_trial"),
    ghlTrialDuration: integer("ghl_trial_duration"),
    ghlTrialStartDate: timestamp("ghl_trial_start_date"),
    lastWebhookId: text("last_webhook_id"),
    lastEventOccurredAt: timestamp("last_event_occurred_at"),
    lastEventType: text("last_event_type"),
    unknownPlanWarning: text("unknown_plan_warning"),
    integrationId: varchar("integration_id").references(() => integrations.id, { onDelete: "set null" }),
    whachatUserId: varchar("whachat_user_id").references(() => users.id, { onDelete: "set null" }),
    lastSyncedAt: timestamp("last_synced_at"),
    source: text("source").default("webhook"),
    rawPayload: jsonb("raw_payload").default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
  },
  (t) => ({
    locationCompanyUq: uniqueIndex("ghl_marketplace_installs_location_company_uq").on(t.locationId, t.companyId),
    companyIdIdx: index("ghl_marketplace_installs_company_id_idx").on(t.companyId),
    whachatUserIdIdx: index("ghl_marketplace_installs_whachat_user_id_idx").on(t.whachatUserId),
  }),
);

export const insertGhlMarketplaceInstallSchema = createInsertSchema(ghlMarketplaceInstalls).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type GhlMarketplaceInstall = typeof ghlMarketplaceInstalls.$inferSelect;
export type InsertGhlMarketplaceInstall = z.infer<typeof insertGhlMarketplaceInstallSchema>;

/** Lifecycle webhook idempotency that does not require an integrations row. */
export const ghlMarketplaceWebhookDedup = pgTable("ghl_marketplace_webhook_dedup", {
  webhookId: text("webhook_id").primaryKey(),
  eventType: text("event_type").notNull(),
  companyId: text("company_id"),
  locationId: text("location_id"),
  occurredAt: timestamp("occurred_at"),
  processedAt: timestamp("processed_at").defaultNow(),
});

/** Encrypted, single-use GHL OAuth handoff for Marketplace installs without a WhachatCRM session. */
export const ghlOAuthPendingHandoffs = pgTable(
  "ghl_oauth_pending_handoffs",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    claimTokenHash: text("claim_token_hash").notNull(),
    accessTokenEncrypted: text("access_token_encrypted").notNull(),
    refreshTokenEncrypted: text("refresh_token_encrypted"),
    tokenExpiresAt: timestamp("token_expires_at"),
    scope: text("scope"),
    userType: text("user_type"),
    companyId: text("company_id").notNull(),
    locationId: text("location_id"),
    appId: text("app_id"),
    versionId: text("version_id"),
    ghlUserId: text("ghl_user_id"),
    marketplaceInstallId: varchar("marketplace_install_id").references(() => ghlMarketplaceInstalls.id, {
      onDelete: "set null",
    }),
    expiresAt: timestamp("expires_at").notNull(),
    consumedAt: timestamp("consumed_at"),
    consumedByUserId: varchar("consumed_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => ({
    claimTokenHashUq: uniqueIndex("ghl_oauth_pending_handoffs_claim_token_hash_uidx").on(t.claimTokenHash),
    expiresIdx: index("ghl_oauth_pending_handoffs_expires_idx").on(t.expiresAt),
    companyLocationIdx: index("ghl_oauth_pending_handoffs_company_location_idx").on(t.companyId, t.locationId),
  }),
);

export type GhlOAuthPendingHandoff = typeof ghlOAuthPendingHandoffs.$inferSelect;

/** Internal prospect import jobs (GHL → YaBa workspace, provider-agnostic). */
export const prospectImportJobs = pgTable("prospect_import_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  destinationUserId: varchar("destination_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  initiatedByUserId: varchar("initiated_by_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").notNull().default("gohighlevel"),
  batchName: text("batch_name"),
  importReason: text("import_reason"),
  sourceLocationId: text("source_location_id"),
  sourceIntegrationId: varchar("source_integration_id"),
  status: text("status").notNull().default("pending"),
  undoStatus: text("undo_status").notNull().default("none"),
  undoneAt: timestamp("undone_at"),
  undoneByUserId: varchar("undone_by_user_id").references(() => users.id, { onDelete: "set null" }),
  filters: jsonb("filters").notNull().default(sql`'{}'::jsonb`),
  importOptions: jsonb("import_options").notNull().default(sql`'{}'::jsonb`),
  selectedExternalIds: jsonb("selected_external_ids"),
  previewTotal: integer("preview_total").default(0),
  previewJobId: varchar("preview_job_id"),
  progressCurrent: integer("progress_current").default(0),
  progressTotal: integer("progress_total").default(0),
  resultImported: integer("result_imported").default(0),
  resultSkipped: integer("result_skipped").default(0),
  resultDuplicates: integer("result_duplicates").default(0),
  resultErrors: integer("result_errors").default(0),
  resultDetails: jsonb("result_details").default(sql`'{}'::jsonb`),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at").defaultNow(),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
});

export type ProspectImportJob = typeof prospectImportJobs.$inferSelect;

/** Phase 2.5 — background GHL contact scan / preview jobs. */
export const prospectImportPreviewJobs = pgTable("prospect_import_preview_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  integrationId: varchar("integration_id").notNull(),
  locationId: text("location_id").notNull(),
  destinationUserId: varchar("destination_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  initiatedByUserId: varchar("initiated_by_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  filters: jsonb("filters").notNull().default(sql`'{}'::jsonb`),
  filterFingerprint: text("filter_fingerprint").notNull(),
  scanScope: text("scan_scope").notNull().default("1000"),
  importLimit: integer("import_limit").notNull().default(100),
  appliedTemplateHint: text("applied_template_hint"),
  status: text("status").notNull().default("pending"),
  progressScanned: integer("progress_scanned").default(0),
  progressTarget: integer("progress_target").default(0),
  progressMatches: integer("progress_matches").default(0),
  ghlReportedTotal: integer("ghl_reported_total"),
  lastPage: integer("last_page").default(1),
  scanStoppedEarly: boolean("scan_stopped_early").default(false),
  scanComplete: boolean("scan_complete").default(false),
  skippedByFilters: integer("skipped_by_filters").default(0),
  matchedSnapshots: jsonb("matched_snapshots").default(sql`'[]'::jsonb`),
  allMatchedExternalIds: jsonb("all_matched_external_ids").default(sql`'[]'::jsonb`),
  skippedDiagnostics: jsonb("skipped_diagnostics").default(sql`'[]'::jsonb`),
  previewResult: jsonb("preview_result"),
  errorMessage: text("error_message"),
  scannedAt: timestamp("scanned_at"),
  createdAt: timestamp("created_at").defaultNow(),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
});

export type ProspectImportPreviewJob = typeof prospectImportPreviewJobs.$inferSelect;

export const prospectImportTemplates = pgTable("prospect_import_templates", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  createdByUserId: varchar("created_by_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  templateName: text("template_name").notNull(),
  provider: text("provider").notNull().default("gohighlevel"),
  filters: jsonb("filters").notNull().default(sql`'{}'::jsonb`),
  defaultInternalTag: text("default_internal_tag"),
  defaultImportReason: text("default_import_reason"),
  defaultImportLimit: integer("default_import_limit").default(100),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type ProspectImportTemplateRow = typeof prospectImportTemplates.$inferSelect;

/** Phase 2 — AI prospect intelligence per imported contact (queryable). */
export const prospectIntelligence = pgTable("prospect_intelligence", {
  contactId: varchar("contact_id").primaryKey().references(() => contacts.id, { onDelete: "cascade" }),
  importJobId: varchar("import_job_id").references(() => prospectImportJobs.id, { onDelete: "set null" }),
  analysisStatus: text("analysis_status").notNull().default("pending"),
  reviewStatus: text("review_status").notNull().default("pending"),
  industry: text("industry"),
  businessType: text("business_type"),
  companyName: text("company_name"),
  jobTitle: text("job_title"),
  agencyLikelihood: integer("agency_likelihood"),
  shopifyMerchantLikelihood: integer("shopify_merchant_likelihood"),
  realEstateLikelihood: integer("real_estate_likelihood"),
  localBusinessLikelihood: integer("local_business_likelihood"),
  saasLikelihood: integer("saas_likelihood"),
  potentialFit: text("potential_fit"),
  leadScore: integer("lead_score"),
  priority: text("priority"),
  recommendedOffer: text("recommended_offer"),
  suggestedOutreachAngle: text("suggested_outreach_angle"),
  suggestedFirstMessage: text("suggested_first_message"),
  /** Per-prospect email subject — edited in Review; snapshotted at queue time. */
  suggestedOutreachSubject: text("suggested_outreach_subject"),
  reasoningSummary: text("reasoning_summary"),
  needsReview: boolean("needs_review").notNull().default(false),
  confidence: integer("confidence"),
  aiModel: text("ai_model"),
  aiVersion: text("ai_version"),
  promptTokens: integer("prompt_tokens"),
  completionTokens: integer("completion_tokens"),
  rawResult: jsonb("raw_result").default(sql`'{}'::jsonb`),
  errorMessage: text("error_message"),
  approvedAt: timestamp("approved_at"),
  approvedByUserId: varchar("approved_by_user_id").references(() => users.id, { onDelete: "set null" }),
  /**
   * Outreach lifecycle (separate from review_status):
   * not_sent → outreach_sent → replied
   */
  outreachStatus: text("outreach_status").notNull().default("not_sent"),
  /** Set when Native Email send succeeds for PI "Send outreach email" flow. */
  outreachSentAt: timestamp("outreach_sent_at"),
  outreachConversationId: varchar("outreach_conversation_id"),
  outreachMessageId: varchar("outreach_message_id"),
  /** Set when a real inbound reply arrives on the linked outreach conversation. */
  repliedAt: timestamp("replied_at"),
  analyzedAt: timestamp("analyzed_at"),
  /**
   * Prospect website enrichment (Phase 2) — never set on discover.
   * none → pending → enriching → completed | failed | cancelled
   */
  enrichmentStatus: text("enrichment_status").notNull().default("none"),
  enrichmentProvider: text("enrichment_provider"),
  enrichmentTriggeredBy: text("enrichment_triggered_by"),
  websiteAnalyzedAt: timestamp("website_analyzed_at"),
  websiteUrlUsed: text("website_url_used"),
  enrichmentEmailFound: boolean("enrichment_email_found").notNull().default(false),
  enrichmentPhoneFound: boolean("enrichment_phone_found").notNull().default(false),
  enrichmentResult: jsonb("enrichment_result").notNull().default(sql`'{}'::jsonb`),
  enrichmentErrorMessage: text("enrichment_error_message"),
  enrichmentJobId: varchar("enrichment_job_id"),
  /**
   * Prospect AI record lifecycle (not CRM contact lifecycle):
   * active → archived | trashed → deleted (soft terminal).
   */
  lifecycleStatus: text("lifecycle_status").notNull().default("active"),
  archivedAt: timestamp("archived_at"),
  archivedByUserId: varchar("archived_by_user_id").references(() => users.id, { onDelete: "set null" }),
  archiveReason: text("archive_reason"),
  archiveNote: text("archive_note"),
  trashedAt: timestamp("trashed_at"),
  trashedByUserId: varchar("trashed_by_user_id").references(() => users.id, { onDelete: "set null" }),
  deletedAt: timestamp("deleted_at"),
  deletedByUserId: varchar("deleted_by_user_id").references(() => users.id, { onDelete: "set null" }),
  restoredAt: timestamp("restored_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type ProspectIntelligenceRow = typeof prospectIntelligence.$inferSelect;

/** Phase 2 — batch AI analysis jobs for prospect import batches. */
export const prospectIntelligenceJobs = pgTable("prospect_intelligence_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  importJobId: varchar("import_job_id").notNull().references(() => prospectImportJobs.id, { onDelete: "cascade" }),
  initiatedByUserId: varchar("initiated_by_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("pending"),
  contactIds: jsonb("contact_ids").notNull().default(sql`'[]'::jsonb`),
  progressCurrent: integer("progress_current").default(0),
  progressTotal: integer("progress_total").default(0),
  resultAnalyzed: integer("result_analyzed").default(0),
  resultHighPriority: integer("result_high_priority").default(0),
  resultMediumPriority: integer("result_medium_priority").default(0),
  resultLowPriority: integer("result_low_priority").default(0),
  resultNeedsReview: integer("result_needs_review").default(0),
  resultErrors: integer("result_errors").default(0),
  aiModel: text("ai_model"),
  promptTokensTotal: integer("prompt_tokens_total").default(0),
  completionTokensTotal: integer("completion_tokens_total").default(0),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at").defaultNow(),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
});

export type ProspectIntelligenceJobRow = typeof prospectIntelligenceJobs.$inferSelect;

/** Phase 2 bulk outreach — workspace send controls. */
export const prospectOutreachSettings = pgTable("prospect_outreach_settings", {
  workspaceUserId: varchar("workspace_user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  preferredChannel: text("preferred_channel").notNull().default("auto"),
  dailySendLimit: integer("daily_send_limit").notNull().default(40),
  hourlySendLimit: integer("hourly_send_limit").notNull().default(12),
  minDelaySeconds: integer("min_delay_seconds").notNull().default(90),
  maxDelaySeconds: integer("max_delay_seconds").notNull().default(180),
  /** Explicit Start arm — queueing alone must not send. Default false. */
  queueRunning: boolean("queue_running").notNull().default(false),
  paused: boolean("paused").notNull().default(false),
  /**
   * Campaign Outreach Instructions (workspace-level).
   * Shape: { customInstructions, tone, length, personalize }. Empty {} = not configured.
   */
  outreachInstructions: jsonb("outreach_instructions").notNull().default(sql`'{}'::jsonb`),
  updatedAt: timestamp("updated_at").defaultNow(),
  createdAt: timestamp("created_at").defaultNow(),
});

export type ProspectOutreachSettingsRow = typeof prospectOutreachSettings.$inferSelect;

/** Free-form bulk AI analysis (selected / filtered prospects). */
export const prospectBulkAnalysisJobs = pgTable("prospect_bulk_analysis_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  workspaceUserId: varchar("workspace_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  initiatedByUserId: varchar("initiated_by_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("pending"),
  contactIds: jsonb("contact_ids").notNull().default(sql`'[]'::jsonb`),
  selectionMode: text("selection_mode").notNull().default("selected"),
  forceReanalyze: boolean("force_reanalyze").notNull().default(false),
  /** Per-contact outcomes for resume / failed-only retry. */
  itemResults: jsonb("item_results").notNull().default(sql`'{}'::jsonb`),
  filtersSnapshot: jsonb("filters_snapshot"),
  leaseOwner: text("lease_owner"),
  leaseExpiresAt: timestamp("lease_expires_at"),
  parentJobId: varchar("parent_job_id"),
  progressCurrent: integer("progress_current").default(0),
  progressTotal: integer("progress_total").default(0),
  resultCompleted: integer("result_completed").default(0),
  resultNeedsReview: integer("result_needs_review").default(0),
  resultFailed: integer("result_failed").default(0),
  resultSkipped: integer("result_skipped").default(0),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at").defaultNow(),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type ProspectBulkAnalysisJobRow = typeof prospectBulkAnalysisJobs.$inferSelect;

export const prospectOutreachBatches = pgTable("prospect_outreach_batches", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  workspaceUserId: varchar("workspace_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdByUserId: varchar("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  status: text("status").notNull().default("queued"),
  preferredChannel: text("preferred_channel").notNull().default("auto"),
  selectedCount: integer("selected_count").notNull().default(0),
  queuedCount: integer("queued_count").notNull().default(0),
  skippedCount: integer("skipped_count").notNull().default(0),
  sentCount: integer("sent_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
  skipSummary: jsonb("skip_summary").default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at").defaultNow(),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
});

export type ProspectOutreachBatchRow = typeof prospectOutreachBatches.$inferSelect;

/**
 * Channel-agnostic durable outreach queue.
 * Snapshots approved subject/body at queue time — never regenerate silently at send.
 * sequence_step supports future follow-ups without redesign.
 */
export const prospectOutreachQueueItems = pgTable("prospect_outreach_queue_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  batchId: varchar("batch_id").notNull().references(() => prospectOutreachBatches.id, { onDelete: "cascade" }),
  workspaceUserId: varchar("workspace_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  contactId: varchar("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
  selectedChannel: text("selected_channel").notNull(),
  senderMailboxId: varchar("sender_mailbox_id"),
  recipientIdentity: text("recipient_identity").notNull(),
  recipientIdentityNormalized: text("recipient_identity_normalized").notNull(),
  subjectSnapshot: text("subject_snapshot"),
  messageSnapshot: text("message_snapshot").notNull(),
  linkRenderingSnapshot: jsonb("link_rendering_snapshot").$type<{campaignLinkUrl: string; preserveAuthoredUrls: boolean}>().notNull().default(sql`'{"campaignLinkUrl":"","preserveAuthoredUrls":true}'::jsonb`),
  recommendedOffer: text("recommended_offer"),
  outreachAngle: text("outreach_angle"),
  queueStatus: text("queue_status").notNull().default("queued"),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(3),
  lastError: text("last_error"),
  dedupKey: text("dedup_key").notNull(),
  sequenceStep: integer("sequence_step").notNull().default(1),
  scheduledAt: timestamp("scheduled_at"),
  startedAt: timestamp("started_at"),
  sentAt: timestamp("sent_at"),
  conversationId: varchar("conversation_id"),
  messageId: varchar("message_id"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type ProspectOutreachQueueItemRow = typeof prospectOutreachQueueItems.$inferSelect;

export const calendlyCanceledEventTombstones = pgTable(
  "calendly_canceled_event_tombstones",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    scheduledEventUri: text("scheduled_event_uri").notNull(),
    inviteeUri: text("invitee_uri"),
    contactId: varchar("contact_id"),
    canceledAt: timestamp("canceled_at").defaultNow(),
    cancelReason: text("cancel_reason"),
    source: text("source").notNull().default("unknown"),
  },
  (table) => ({
    userEventUriKey: uniqueIndex("calendly_canceled_tombstones_user_event_uri").on(
      table.userId,
      table.scheduledEventUri,
    ),
  }),
);

export const insertCalendlyCanceledEventTombstoneSchema = createInsertSchema(
  calendlyCanceledEventTombstones,
).omit({ id: true, canceledAt: true });
export type CalendlyCanceledEventTombstone = typeof calendlyCanceledEventTombstones.$inferSelect;
export type InsertCalendlyCanceledEventTombstone = z.infer<typeof insertCalendlyCanceledEventTombstoneSchema>;

// ─── Appointments (multiple per contact) ──────────────────────────────────────
export const appointments = pgTable("appointments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  contactId: varchar("contact_id").notNull(),
  /** Unified inbox conversation (e.g. Calendly thread) when known */
  conversationId: varchar("conversation_id"),
  contactName: text("contact_name").notNull().default(""),
  appointmentType: varchar("appointment_type").notNull().default("Appointment"),
  appointmentDate: timestamp("appointment_date").notNull(),
  /** End time from external scheduler (e.g. Calendly) when available */
  appointmentEnd: timestamp("appointment_end"),
  title: text("title").notNull().default(""),
  status: varchar("status").notNull().default("scheduled"),
  /** manual (Copilot) | calendly */
  source: varchar("source").notNull().default("manual"),
  calendlyScheduledEventUri: text("calendly_scheduled_event_uri"),
  calendlyInviteeUri: text("calendly_invitee_uri"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertAppointmentSchema = createInsertSchema(appointments).omit({ id: true, createdAt: true });
export type Appointment = typeof appointments.$inferSelect;
export type InsertAppointment = z.infer<typeof insertAppointmentSchema>;

// ─── Flow Jobs (Durable Wait/Delay scheduling) ────────────────────────────────
export const flowJobs = pgTable("flow_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }),
  flowId: varchar("flow_id").notNull(),
  contactId: varchar("contact_id").notNull(),
  conversationId: varchar("conversation_id").notNull(),
  nodeId: varchar("node_id").notNull(), // the node to resume execution from after the delay
  runAt: timestamp("run_at").notNull(),
  status: varchar("status").notNull().default("pending"), // pending | running | completed | failed | skipped
  payload: jsonb("payload").notNull().default({}), // serialized TriggerContext (+ optional _stopReplySnapshot)
  errorMessage: text("error_message"),
  /** When status became running — used for stuck-running recovery */
  lockedAt: timestamp("locked_at"),
  /** contact.lastIncomingAt at schedule time — stop-on-reply guard for delayed chatbot sends */
  snapshotLastInboundAt: timestamp("snapshot_last_inbound_at"),
  /** Incremented when a stuck running job is reclaimed for retry */
  stuckRecoveries: integer("stuck_recoveries").notNull().default(0),
  /** Incremented when execution throws before terminal failure */
  failCount: integer("fail_count").notNull().default(0),
  maxFailRetries: integer("max_fail_retries").notNull().default(3),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertFlowJobSchema = createInsertSchema(flowJobs).omit({ id: true, createdAt: true });
export type FlowJob = typeof flowJobs.$inferSelect;
export type InsertFlowJob = z.infer<typeof insertFlowJobSchema>;

// ─── No-reply workflow jobs (CRM workflows triggerType = no_reply) ─────────────
export const noReplyJobs = pgTable("no_reply_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  workflowId: varchar("workflow_id").notNull().references(() => workflows.id, { onDelete: "cascade" }),
  contactId: varchar("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
  conversationId: varchar("conversation_id"),
  chatId: varchar("chat_id"),
  runAt: timestamp("run_at").notNull(),
  status: varchar("status").notNull().default("pending"), // pending | running | completed | failed | cancelled | skipped
  idempotencyKey: text("idempotency_key").notNull().unique(),
  /** Silence anchor used at fire time (outbound moment for last_outbound; inbound moment for last_inbound). */
  anchorOutboundAt: timestamp("anchor_outbound_at").notNull(),
  /** contact.lastIncomingAt snapshot; for last_inbound jobs equals the silence anchor */
  snapshotLastInboundAt: timestamp("snapshot_last_inbound_at"),
  scheduledReason: text("scheduled_reason"),
  stuckRecoveries: integer("stuck_recoveries").notNull().default(0),
  failCount: integer("fail_count").notNull().default(0),
  maxFailRetries: integer("max_fail_retries").notNull().default(3),
  lockedAt: timestamp("locked_at"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertNoReplyJobSchema = createInsertSchema(noReplyJobs).omit({ id: true, createdAt: true, updatedAt: true });
export type NoReplyJob = typeof noReplyJobs.$inferSelect;
export type InsertNoReplyJob = z.infer<typeof insertNoReplyJobSchema>;

// ─── Durable timer sends (W2 qualification / routing follow-ups) ───────────────
export const automationTimerJobs = pgTable("automation_timer_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // w2_qualification | w2_routing
  runAt: timestamp("run_at").notNull(),
  status: varchar("status").notNull().default("pending"),
  dedupKey: text("dedup_key").notNull().unique(),
  payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
  snapshotLastInboundAt: timestamp("snapshot_last_inbound_at"),
  stuckRecoveries: integer("stuck_recoveries").notNull().default(0),
  failCount: integer("fail_count").notNull().default(0),
  maxFailRetries: integer("max_fail_retries").notNull().default(3),
  lockedAt: timestamp("locked_at"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertAutomationTimerJobSchema = createInsertSchema(automationTimerJobs).omit({ id: true, createdAt: true });
export type AutomationTimerJob = typeof automationTimerJobs.$inferSelect;
export type InsertAutomationTimerJob = z.infer<typeof insertAutomationTimerJobSchema>;

// ─── Idempotency keys for automation sends ─────────────────────────────────────
export const automationSendDedup = pgTable("automation_send_dedup", {
  dedupKey: text("dedup_key").primaryKey(),
  userId: varchar("user_id").notNull(),
  contactId: varchar("contact_id"),
  status: text("status").notNull().default("locked"), // locked | completed | skipped
  createdAt: timestamp("created_at").defaultNow(),
});

export type AutomationSendDedup = typeof automationSendDedup.$inferSelect;
export type InsertAutomationSendDedup = typeof automationSendDedup.$inferInsert;

// ─── Prospect AI (customer-facing Growth Engine discovery) ─────────────────────
/** Workspace-scoped activation for the authenticated account (never fixed destination). */
export const prospectAiActivations = pgTable("prospect_ai_activations", {
  workspaceUserId: varchar("workspace_user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  activatedByUserId: varchar("activated_by_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").notNull().default("google_places"),
  status: text("status").notNull().default("active"),
  activatedAt: timestamp("activated_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type ProspectAiActivation = typeof prospectAiActivations.$inferSelect;

export const prospectAiDiscoverySearches = pgTable(
  "prospect_ai_discovery_searches",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    workspaceUserId: varchar("workspace_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdByUserId: varchar("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    businessType: text("business_type").notNull(),
    location: text("location").notNull(),
    radiusKm: numeric("radius_km", { precision: 8, scale: 2 }),
    provider: text("provider").notNull().default("google_places"),
    status: text("status").notNull().default("completed"),
    resultCount: integer("result_count").notNull().default(0),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => ({
    workspaceCreatedIdx: index("prospect_ai_discovery_searches_workspace_created_idx").on(
      t.workspaceUserId,
      t.createdAt,
    ),
  }),
);

export type ProspectAiDiscoverySearch = typeof prospectAiDiscoverySearches.$inferSelect;

/**
 * Persisted discovery rows (UX / Review handoff). Monthly quota is NOT derived from
 * this mutable table — see prospect_ai_discovery_usage_events.
 */
export const prospectAiDiscoveryResults = pgTable(
  "prospect_ai_discovery_results",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    searchId: varchar("search_id")
      .notNull()
      .references(() => prospectAiDiscoverySearches.id, { onDelete: "cascade" }),
    workspaceUserId: varchar("workspace_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull().default("google_places"),
    providerPlaceId: text("provider_place_id").notNull(),
    name: text("name").notNull(),
    businessType: text("business_type"),
    address: text("address"),
    phone: text("phone"),
    website: text("website"),
    email: text("email"),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    rating: numeric("rating", { precision: 3, scale: 1 }),
    reviewCount: integer("review_count"),
    rawPayload: jsonb("raw_payload").notNull().default(sql`'{}'::jsonb`),
    contactId: varchar("contact_id").references(() => contacts.id, { onDelete: "set null" }),
    sentToReviewAt: timestamp("sent_to_review_at"),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => ({
    searchPlaceUq: uniqueIndex("prospect_ai_discovery_results_search_place_uq").on(
      t.searchId,
      t.providerPlaceId,
    ),
    workspaceCreatedIdx: index("prospect_ai_discovery_results_workspace_created_idx").on(
      t.workspaceUserId,
      t.createdAt,
    ),
    workspaceContactIdx: index("prospect_ai_discovery_results_workspace_contact_idx").on(
      t.workspaceUserId,
      t.contactId,
    ),
  }),
);

export type ProspectAiDiscoveryResult = typeof prospectAiDiscoveryResults.$inferSelect;

/**
 * Immutable discovery usage ledger — quota is SUM(units) in the billing/calendar period.
 * Send-to-Review / Campaign / deletes must never remove these events.
 */
export const prospectAiDiscoveryUsageEvents = pgTable(
  "prospect_ai_discovery_usage_events",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    workspaceUserId: varchar("workspace_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    searchId: varchar("search_id").references(() => prospectAiDiscoverySearches.id, {
      onDelete: "set null",
    }),
    resultId: varchar("result_id").references(() => prospectAiDiscoveryResults.id, {
      onDelete: "set null",
    }),
    units: integer("units").notNull().default(1),
    reason: text("reason").notNull().default("discover"),
    note: text("note"),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => ({
    workspaceCreatedIdx: index("prospect_ai_discovery_usage_events_workspace_created_idx").on(
      t.workspaceUserId,
      t.createdAt,
    ),
    workspaceReasonIdx: index("prospect_ai_discovery_usage_events_workspace_reason_idx").on(
      t.workspaceUserId,
      t.reason,
    ),
  }),
);

export type ProspectAiDiscoveryUsageEvent = typeof prospectAiDiscoveryUsageEvents.$inferSelect;

/** Prospect AI conversion outcomes (Won / Lost / pipeline stages). */
export const prospectAiOutcomes = pgTable(
  "prospect_ai_outcomes",
  {
    contactId: varchar("contact_id")
      .primaryKey()
      .references(() => contacts.id, { onDelete: "cascade" }),
    workspaceUserId: varchar("workspace_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    prospectOutcome: text("prospect_outcome").notNull().default("active"),
    outcomeUpdatedAt: timestamp("outcome_updated_at").defaultNow(),
    outcomeUpdatedByUserId: varchar("outcome_updated_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    wonAt: timestamp("won_at"),
    wonByUserId: varchar("won_by_user_id").references(() => users.id, { onDelete: "set null" }),
    sourceEngine: text("source_engine").notNull().default("prospect_ai"),
    discoveryResultId: varchar("discovery_result_id"),
    discoverySearchId: varchar("discovery_search_id"),
    prospectIntelligenceContactId: varchar("prospect_intelligence_contact_id"),
    campaignEnrollmentId: varchar("campaign_enrollment_id"),
    firstOutreachAt: timestamp("first_outreach_at"),
    firstReplyAt: timestamp("first_reply_at"),
    qualifiedAt: timestamp("qualified_at"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
  },
  (t) => ({
    workspaceOutcomeIdx: index("prospect_ai_outcomes_workspace_outcome_idx").on(
      t.workspaceUserId,
      t.prospectOutcome,
    ),
    workspaceWonAtIdx: index("prospect_ai_outcomes_workspace_won_at_idx").on(
      t.workspaceUserId,
      t.wonAt,
    ),
    workspaceUpdatedIdx: index("prospect_ai_outcomes_workspace_updated_idx").on(
      t.workspaceUserId,
      t.outcomeUpdatedAt,
    ),
  }),
);

export type ProspectAiOutcomeRow = typeof prospectAiOutcomes.$inferSelect;

/** Phase 2 — durable website enrichment jobs (post-approval only). */
export const prospectEnrichmentJobs = pgTable(
  "prospect_enrichment_jobs",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    workspaceUserId: varchar("workspace_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    contactId: varchar("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    initiatedByUserId: varchar("initiated_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    status: text("status").notNull().default("pending"),
    provider: text("provider").notNull().default("website_public"),
    triggerSource: text("trigger_source").notNull().default("approve"),
    progressCurrent: integer("progress_current").notNull().default(0),
    progressTotal: integer("progress_total").notNull().default(4),
    leaseOwner: text("lease_owner"),
    leaseExpiresAt: timestamp("lease_expires_at"),
    result: jsonb("result").notNull().default(sql`'{}'::jsonb`),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at").defaultNow(),
    startedAt: timestamp("started_at"),
    completedAt: timestamp("completed_at"),
    cancelledAt: timestamp("cancelled_at"),
    updatedAt: timestamp("updated_at").defaultNow(),
  },
  (t) => ({
    claimIdx: index("prospect_enrichment_jobs_claim_idx").on(
      t.status,
      t.leaseExpiresAt,
      t.createdAt,
    ),
    workspaceContactIdx: index("prospect_enrichment_jobs_workspace_contact_idx").on(
      t.workspaceUserId,
      t.contactId,
      t.createdAt,
    ),
    contactStatusIdx: index("prospect_enrichment_jobs_contact_status_idx").on(
      t.contactId,
      t.status,
    ),
  }),
);

export type ProspectEnrichmentJobRow = typeof prospectEnrichmentJobs.$inferSelect;
export type InsertProspectAiOutcome = typeof prospectAiOutcomes.$inferInsert;

/** Read-only Google Search Console facts. One row per date/query/page. */
export const seoSearchSnapshots = pgTable("seo_search_snapshots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  propertyId: text("property_id").notNull(),
  reportingDate: date("reporting_date", { mode: "string" }).notNull(),
  query: text("query").notNull(),
  page: text("page").notNull(),
  naturalKeyHash: text("natural_key_hash").notNull(),
  clicks: doublePrecision("clicks").notNull().default(0),
  impressions: doublePrecision("impressions").notNull().default(0),
  ctr: doublePrecision("ctr").notNull().default(0),
  position: doublePrecision("position").notNull().default(0),
  importedAt: timestamp("imported_at").notNull().defaultNow(),
}, (t) => ({
  naturalKey: uniqueIndex("seo_search_snapshots_property_date_hash_uidx").on(t.propertyId, t.reportingDate, t.naturalKeyHash),
  propertyDateIdx: index("seo_search_snapshots_property_date_idx").on(t.propertyId, t.reportingDate),
}));

export const seoSearchDailyTotals = pgTable("seo_search_daily_totals", {
  propertyId: text("property_id").notNull(),
  reportingDate: date("reporting_date", { mode: "string" }).notNull(),
  clicks: doublePrecision("clicks").notNull().default(0),
  impressions: doublePrecision("impressions").notNull().default(0),
  ctr: doublePrecision("ctr").notNull().default(0),
  position: doublePrecision("position").notNull().default(0),
  importedAt: timestamp("imported_at").notNull().defaultNow(),
}, (t) => ({
  naturalKey: uniqueIndex("seo_search_daily_totals_property_date_uidx").on(t.propertyId, t.reportingDate),
  dateIdx: index("seo_search_daily_totals_property_date_idx").on(t.propertyId, t.reportingDate),
}));

/** Durable diagnostics for complete and partially completed imports. */
export const seoSyncRuns = pgTable("seo_sync_runs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  propertyId: text("property_id").notNull(),
  status: text("status").notNull().default("running"),
  trigger: text("trigger").notNull().default("scheduled"),
  startDate: date("start_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }).notNull(),
  rowsImported: integer("rows_imported").notNull().default(0),
  pagesCompleted: integer("pages_completed").notNull().default(0),
  errorCode: text("error_code"),
  errorMessage: text("error_message"),
  startedAt: timestamp("started_at").notNull().defaultNow(),
  completedAt: timestamp("completed_at"),
}, (t) => ({ startedIdx: index("seo_sync_runs_property_started_idx").on(t.propertyId, t.startedAt) }));

export const seoScheduledSyncClaims = pgTable("seo_scheduled_sync_claims", {
  propertyId: text("property_id").notNull(),
  reportingDay: date("reporting_day", { mode: "string" }).notNull(),
  status: text("status").notNull().default("running"),
  leaseToken: text("lease_token").notNull(),
  leaseExpiresAt: timestamp("lease_expires_at").notNull(),
  attempts: integer("attempts").notNull().default(1),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => ({
  naturalKey: uniqueIndex("seo_scheduled_sync_claims_property_day_uidx").on(t.propertyId, t.reportingDay),
  leaseIdx: index("seo_scheduled_sync_claims_lease_idx").on(t.status, t.leaseExpiresAt),
}));

/** Property-wide lease shared by manual and scheduled SEO imports. */
export const seoSyncExecutionLeases = pgTable("seo_sync_execution_leases", {
  propertyId: text("property_id").primaryKey(),
  leaseToken: text("lease_token").notNull(),
  trigger: text("trigger").notNull(),
  leaseExpiresAt: timestamp("lease_expires_at").notNull(),
  runId: varchar("run_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => ({ expiryIdx: index("seo_sync_execution_leases_expiry_idx").on(t.leaseExpiresAt) }));


/** Phase 2B research/approval records. They intentionally expose no publishing primitive. */
export const seoAnalysisRuns = pgTable("seo_analysis_runs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`), propertyId: text("property_id").notNull(), status: text("status").notNull().default("running"), trigger: text("trigger").notNull().default("manual"),
  leaseToken: text("lease_token").notNull(), leaseExpiresAt: timestamp("lease_expires_at").notNull(), diagnostics: jsonb("diagnostics").notNull().default({}), failureCategory: text("failure_category"), startedAt: timestamp("started_at").notNull().defaultNow(), completedAt: timestamp("completed_at"),
}, t => ({ propertyStartedIdx: index("seo_analysis_runs_property_started_idx").on(t.propertyId, t.startedAt) }));
export const seoOpportunities = pgTable("seo_opportunities", {
 id: varchar("id").primaryKey().default(sql`gen_random_uuid()`), propertyId: text("property_id").notNull(), clusterKey: varchar("cluster_key", {length:64}).notNull(), targetPage:text("target_page").notNull(), queryCluster:jsonb("query_cluster").notNull(), opportunityType:text("opportunity_type").notNull(), currentMetrics:jsonb("current_metrics").notNull(), previousMetrics:jsonb("previous_metrics").notNull(), priorityScore:doublePrecision("priority_score").notNull(), confidenceScore:doublePrecision("confidence_score").notNull(), estimatedUpside:doublePrecision("estimated_upside").notNull(), reason:text("reason").notNull(), evidence:jsonb("evidence").notNull(), detectedAt:timestamp("detected_at").notNull().defaultNow(), refreshedAt:timestamp("refreshed_at").notNull().defaultNow(),
}, t => ({ clusterIdx: index("seo_opportunities_property_cluster_idx").on(t.propertyId,t.clusterKey,t.detectedAt) }));
export const seoPageSnapshots = pgTable("seo_page_snapshots", { id:varchar("id").primaryKey().default(sql`gen_random_uuid()`), propertyId:text("property_id").notNull(), pageUrl:text("page_url").notNull(), contentFingerprint:varchar("content_fingerprint",{length:64}).notNull(), title:text("title"), metaDescription:text("meta_description"), canonicalUrl:text("canonical_url"), headings:jsonb("headings").notNull().default([]), sections:jsonb("sections").notNull().default([]), structuredData:jsonb("structured_data").notNull().default([]), internalLinks:jsonb("internal_links").notNull().default([]), deficiencies:jsonb("deficiencies").notNull().default([]), metrics:jsonb("metrics").notNull().default({}), capturedAt:timestamp("captured_at").notNull().defaultNow() });
export const seoActions = pgTable("seo_actions", {
 id:varchar("id").primaryKey().default(sql`gen_random_uuid()`), propertyId:text("property_id").notNull(), opportunityId:varchar("opportunity_id").notNull(), idempotencyKey:varchar("idempotency_key",{length:64}).notNull(), targetPage:text("target_page").notNull(), queryCluster:jsonb("query_cluster").notNull(), actionType:text("action_type").notNull(), status:text("status").notNull().default("detected"), risk:text("risk").notNull(), confidence:doublePrecision("confidence").notNull(), expectedBenefit:text("expected_benefit").notNull(), originalContentFingerprint:varchar("original_content_fingerprint",{length:64}).notNull(), currentVersion:integer("current_version").notNull().default(1), approvedBy:varchar("approved_by"), approvedAt:timestamp("approved_at"), rejectedBy:varchar("rejected_by"), rejectedAt:timestamp("rejected_at"), rejectionReason:text("rejection_reason"), staleAt:timestamp("stale_at"), refreshLeaseToken:text("refresh_lease_token"), refreshStartedAt:timestamp("refresh_started_at"), refreshLeaseExpiresAt:timestamp("refresh_lease_expires_at"), refreshFailureCategory:text("refresh_failure_category"), refreshReturnStatus:text("refresh_return_status"), staleCheckedAt:timestamp("stale_checked_at"), staleCheckRetryAt:timestamp("stale_check_retry_at"), createdAt:timestamp("created_at").notNull().defaultNow(), updatedAt:timestamp("updated_at").notNull().defaultNow(),
}, t => ({ propertyStatusIdx:index("seo_actions_property_status_idx").on(t.propertyId,t.status,t.updatedAt) }));
export const seoActionVersions = pgTable("seo_action_versions", { id:varchar("id").primaryKey().default(sql`gen_random_uuid()`), actionId:varchar("action_id").notNull(), version:integer("version").notNull(), proposal:jsonb("proposal").notNull(), aiProvider:text("ai_provider").notNull(), aiModel:text("ai_model").notNull(), promptVersion:text("prompt_version").notNull(), pageSnapshotId:varchar("page_snapshot_id"), evidenceSnapshot:jsonb("evidence_snapshot").notNull(), createdAt:timestamp("created_at").notNull().defaultNow() });
export const seoActionEvents = pgTable("seo_action_events", { id:bigint("id",{mode:"number"}).primaryKey().generatedAlwaysAsIdentity(), actionId:varchar("action_id").notNull(), fromStatus:text("from_status"), toStatus:text("to_status").notNull(), actorId:varchar("actor_id"), reason:text("reason"), safeMetadata:jsonb("safe_metadata").notNull().default({}), createdAt:timestamp("created_at").notNull().defaultNow() });
export const seoScheduledAnalysisClaims = pgTable("seo_scheduled_analysis_claims", {
  propertyId:text("property_id").notNull(), reportingDay:date("reporting_day",{mode:"string"}).notNull(), syncRunId:varchar("sync_run_id").notNull(), status:text("status").notNull().default("running"), leaseToken:text("lease_token").notNull(), leaseExpiresAt:timestamp("lease_expires_at").notNull(), analysisRunId:varchar("analysis_run_id"), lastError:text("last_error"), createdAt:timestamp("created_at").notNull().defaultNow(), updatedAt:timestamp("updated_at").notNull().defaultNow(),
}, t=>({naturalKey:uniqueIndex("seo_scheduled_analysis_claims_property_day_uidx").on(t.propertyId,t.reportingDay),leaseIdx:index("seo_scheduled_analysis_claims_lease_idx").on(t.status,t.leaseExpiresAt)}));
export const seoGithubExecutions = pgTable("seo_github_executions", {
  publicationRequestedAt:timestamp("publication_requested_at"),publicationRequestedBy:text("publication_requested_by"),mergeSha:varchar("merge_sha",{length:64}),liveAt:timestamp("live_at"),performance:jsonb("performance").notNull().default({}),failureCode:text("failure_code"),
  id:varchar("id").primaryKey().default(sql`gen_random_uuid()`), actionId:varchar("action_id").notNull(), actionVersion:integer("action_version").notNull(), status:text("status").notNull().default("pending"), leaseToken:text("lease_token"), leaseExpiresAt:timestamp("lease_expires_at"), branchName:text("branch_name"), commitSha:varchar("commit_sha",{length:64}), prNumber:integer("pr_number"), prUrl:text("pr_url"), errorMessage:text("error_message"), startedAt:timestamp("started_at"), completedAt:timestamp("completed_at"), createdAt:timestamp("created_at").notNull().defaultNow(), updatedAt:timestamp("updated_at").notNull().defaultNow(),
}, t=>({actionVersionKey:uniqueIndex("seo_github_executions_action_version_uidx").on(t.actionId,t.actionVersion),statusLeaseIdx:index("seo_github_executions_status_lease_idx").on(t.status,t.leaseExpiresAt,t.createdAt)}));

// Shared commerce catalog: manual workspace_offers retain their original identities.
export const catalogSources = pgTable(
  "catalog_sources",
  {
    id: varchar("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: varchar("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    integrationId: varchar("integration_id")
      .notNull()
      .references(() => integrations.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    shop: text("shop").notNull(),
    status: text("status").notNull().default("permission_required"),
    grantedScopes: jsonb("granted_scopes").notNull().default([]),
    initialSyncCompletedAt: timestamp("initial_sync_completed_at"),
    lastSyncAt: timestamp("last_sync_at"),
    nextAttemptAt: timestamp("next_attempt_at").notNull().defaultNow(),
    requestedAt: timestamp("requested_at").notNull().defaultNow(),
    lastRequestedAt: timestamp("last_requested_at"),
    leaseToken: text("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at"),
    attempts: integer("attempts").notNull().default(0),
    errorCode: text("error_code"),
    checkpoint: jsonb("checkpoint").notNull().default({}),
    currency: text("currency"),
    allowedHosts: jsonb("allowed_hosts").notNull().default([]),
    generation: text("generation"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => ({
    installation: uniqueIndex("catalog_source_installation").on(
      t.userId,
      t.provider,
      t.shop,
    ),
    due: index("catalog_source_due").on(t.nextAttemptAt),
  }),
);
export const catalogProducts = pgTable(
  "catalog_products",
  {
    id: varchar("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: varchar("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sourceId: varchar("source_id")
      .notNull()
      .references(() => catalogSources.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    productType: text("product_type"),
    vendor: text("vendor"),
    status: text("status").notNull(),
    published: boolean("published").notNull().default(false),
    productUrl: text("product_url"),
    options: jsonb("options").notNull().default([]),
    providerTags: jsonb("provider_tags").notNull().default([]),
    /** Storefront-public Shopify product evidence. Never retain private Admin metafields. */
    shopifyEvidence: jsonb("shopify_evidence").notNull().default([]),
    variantCount: integer("variant_count").notNull().default(0),
    searchText: text("search_text").notNull().default(""),
    complete: boolean("complete").notNull().default(false),
    providerUpdatedAt: timestamp("provider_updated_at").notNull(),
    syncedAt: timestamp("synced_at").notNull().defaultNow(),
    deletedAt: timestamp("deleted_at"),
    seenGeneration: text("seen_generation"),
    hydrationGeneration: text("hydration_generation"),
    aiGuidance: text("ai_guidance"),
    notes: text("notes"),
    merchantTags: jsonb("merchant_tags").notNull().default([]),
  },
  (t) => ({
    external: uniqueIndex("catalog_product_external").on(
      t.sourceId,
      t.externalId,
    ),
    tenant: index("catalog_product_tenant").on(t.userId, t.sourceId, t.id),
    search: index("catalog_product_search").using(
      "gin",
      sql`to_tsvector('simple', ${t.searchText})`,
    ),
  }),
);
export const catalogVariants = pgTable(
  "catalog_variants",
  {
    id: varchar("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: varchar("user_id").notNull(),
    sourceId: varchar("source_id")
      .notNull()
      .references(() => catalogSources.id, { onDelete: "cascade" }),
    productId: varchar("product_id")
      .notNull()
      .references(() => catalogProducts.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    title: text("title").notNull(),
    sku: text("sku"),
    options: jsonb("options").notNull().default([]),
    price: numeric("price"),
    compareAtPrice: numeric("compare_at_price"),
    currency: text("currency"),
    inventoryItemId: text("inventory_item_id"),
    tracked: boolean("tracked"),
    quantity: integer("quantity"),
    sellableOnlineQuantity: integer("sellable_online_quantity"),
    inventoryPolicy: text("inventory_policy"),
    availableForSale: boolean("available_for_sale"),
    requiresComponents: boolean("requires_components").notNull().default(false),
    providerUpdatedAt: timestamp("provider_updated_at").notNull(),
    verifiedAt: timestamp("verified_at").notNull(),
    generation: text("generation").notNull(),
  },
  (t) => ({
    external: uniqueIndex("catalog_variant_external").on(
      t.sourceId,
      t.externalId,
    ),
    parent: index("catalog_variant_parent").on(
      t.userId,
      t.sourceId,
      t.productId,
      t.externalId,
    ),
    inventory: index("catalog_variant_inventory").on(
      t.sourceId,
      t.inventoryItemId,
    ),
    price: index("catalog_variant_price").on(t.sourceId, t.price),
  }),
);
export const catalogMedia = pgTable(
  "catalog_media",
  {
    id: varchar("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: varchar("user_id").notNull(),
    sourceId: varchar("source_id").notNull(),
    productId: varchar("product_id")
      .notNull()
      .references(() => catalogProducts.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    url: text("url").notNull(),
    altText: text("alt_text"),
    generation: text("generation").notNull(),
  },
  (t) => ({
    external: uniqueIndex("catalog_media_external").on(
      t.productId,
      t.externalId,
    ),
  }),
);
export const catalogCollections = pgTable(
  "catalog_collections",
  {
    id: varchar("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: varchar("user_id").notNull(),
    sourceId: varchar("source_id")
      .notNull()
      .references(() => catalogSources.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    title: text("title").notNull(),
  },
  (t) => ({
    external: uniqueIndex("catalog_collection_external").on(
      t.sourceId,
      t.externalId,
    ),
  }),
);
export const catalogMemberships = pgTable(
  "catalog_memberships",
  {
    id: varchar("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    productId: varchar("product_id")
      .notNull()
      .references(() => catalogProducts.id, { onDelete: "cascade" }),
    collectionId: varchar("collection_id")
      .notNull()
      .references(() => catalogCollections.id, { onDelete: "cascade" }),
    generation: text("generation").notNull(),
  },
  (t) => ({
    membership: uniqueIndex("catalog_membership_unique").on(
      t.productId,
      t.collectionId,
    ),
  }),
);
export const catalogEvents = pgTable(
  "catalog_events",
  {
    id: varchar("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    sourceId: varchar("source_id")
      .notNull()
      .references(() => catalogSources.id, { onDelete: "cascade" }),
    userId: varchar("user_id").notNull(),
    eventId: text("event_id").notNull(),
    topic: text("topic").notNull(),
    resourceId: text("resource_id").notNull(),
    receivedAt: timestamp("received_at").notNull().defaultNow(),
    processedAt: timestamp("processed_at"),
  },
  (t) => ({
    dedupe: uniqueIndex("catalog_event_dedupe").on(t.sourceId, t.eventId),
    due: index("catalog_event_due").on(t.sourceId, t.processedAt),
  }),
);

// Internal testing only: never consumed by CRM delivery/automation workers.
export const aiTestSessions = pgTable("ai_test_sessions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  actorId: varchar("actor_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  transcript: jsonb("transcript").notNull().default([]),
  shoppingState: jsonb("shopping_state").notNull().default({}),
  expiresAt: timestamp("expires_at").notNull(),
  leaseToken: text("lease_token"),
  leaseUntil: timestamp("lease_until"),
  lastTurnAt: timestamp("last_turn_at"),
}, table => [uniqueIndex("ai_test_sessions_user_id_actor_id_key").on(table.userId, table.actorId)]);

/** Marketing compliance identities survive CRM contact deletion/reimport. */
export const marketingSenderProfiles = pgTable("marketing_sender_profiles", {
  workspaceUserId: varchar("workspace_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  mailboxId: varchar("mailbox_id").notNull().references(() => emailMailboxes.id, { onDelete: "cascade" }),
  brand: text("brand").notNull(),
  postalAddress: text("postal_address").notNull(),
  verifiedAt: timestamp("verified_at").notNull(),
  verifiedBy: varchar("verified_by").notNull().references(() => users.id),
}, t => ({ identity: primaryKey({ columns: [t.workspaceUserId, t.mailboxId] }), addressLength: check("marketing_sender_profiles_postal_address_check", sql`length(trim(${t.postalAddress})) BETWEEN 10 AND 1000`) }));
export const marketingSuppressions = pgTable("marketing_suppressions", {
  workspaceUserId: varchar("workspace_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  emailNormalized: text("email_normalized").notNull(),
  scope: text("scope").notNull(),
  reason: text("reason").notNull(),
  source: text("source").notNull(),
  suppressedAt: timestamp("suppressed_at").notNull().defaultNow(),
}, t => ({ identity: primaryKey({ columns: [t.workspaceUserId, t.emailNormalized] }), validScope: check("marketing_suppressions_scope_check", sql`${t.scope} IN ('email','all')`) }));

export const marketingPlatformRelease = pgTable("marketing_platform_release", {
  singleton: boolean("singleton").primaryKey().default(true),
  sendingEnabled: boolean("sending_enabled").notNull().default(false),
  revision: bigint("revision", { mode: "bigint" }).notNull().default(sql`0`),
}, t => [check("marketing_platform_release_singleton_check", sql`${t.singleton}`)]);

export const marketingPlatformReleaseEvents = pgTable("marketing_platform_release_events", {
  id: bigint("id", { mode: "bigint" }).primaryKey().generatedAlwaysAsIdentity(),
  sendingEnabled: boolean("sending_enabled").notNull(),
  actor: text("actor").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const marketingWorkspaceActivations = pgTable("marketing_workspace_activations", {
  workspaceUserId: varchar("workspace_user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  revision: bigint("revision", { mode: "bigint" }).notNull().default(sql`0`),
  enabled: boolean("enabled").notNull().default(false),
  suspended: boolean("suspended").notNull().default(false),
  senderSnapshot: jsonb("sender_snapshot"),
  complianceVersion: text("compliance_version"),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  monthlyLimit: integer("monthly_limit"),
}, t => [
  check("marketing_workspace_activations_monthly_limit_check", sql`${t.monthlyLimit} > 0`),
  check("marketing_workspace_activations_check", sql`NOT ${t.enabled} OR (${t.senderSnapshot} IS NOT NULL AND ${t.complianceVersion} IS NOT NULL AND ${t.acceptedAt} IS NOT NULL)`),
]);

export const marketingActivationEvents = pgTable("marketing_activation_events", {
  id: bigint("id", { mode: "bigint" }).primaryKey().generatedAlwaysAsIdentity(),
  workspaceUserId: varchar("workspace_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  details: jsonb("details").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  check("marketing_activation_events_action_check", sql`${t.action} IN ('enable','disable','suspend','restore','set_monthly_limit')`),
  index("marketing_activation_events_workspace_idx").on(t.workspaceUserId, t.id.desc()),
]);

export const marketingRecipientEvidence = pgTable("marketing_recipient_evidence", {
  workspaceUserId: varchar("workspace_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  contactId: varchar("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
  emailNormalized: text("email_normalized").notNull(),
  sourceReference: text("source_reference").notNull(),
  consentAt: timestamp("consent_at", { withTimezone: true }).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, t => [
  primaryKey({ columns: [t.workspaceUserId, t.contactId, t.emailNormalized] }),
  check("marketing_recipient_evidence_source_reference_check", sql`length(trim(${t.sourceReference})) BETWEEN 1 AND 500`),
]);

export const marketingDeliveryAttempts = pgTable("marketing_delivery_attempts", {
  id: uuid("id").primaryKey(),
  workspaceUserId: varchar("workspace_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  mailboxId: varchar("mailbox_id").notNull(),
  contactId: varchar("contact_id").notNull(),
  emailNormalized: text("email_normalized").notNull(),
  status: text("status").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
}, t => [
  check("marketing_delivery_attempts_status_check", sql`${t.status} IN ('reserved','accepted','rejected','ambiguous')`),
  uniqueIndex("marketing_delivery_first_touch_email_idx").on(t.workspaceUserId, t.emailNormalized).where(sql`${t.status}<>'rejected'`),
  uniqueIndex("marketing_delivery_first_touch_contact_idx").on(t.workspaceUserId, t.contactId).where(sql`${t.status}<>'rejected'`),
  index("marketing_delivery_usage_idx").on(t.workspaceUserId, t.createdAt).where(sql`${t.status}<>'rejected'`),
]);

// Durable manual/AI dispatch claims. Never store draft text or provider credentials here.
export const inboxSendAttempts = pgTable("inbox_send_attempts", {
  id: varchar("id", { length: 200 }).primaryKey(),
  sequence: bigserial("sequence", { mode: "number" }).notNull(),
  workspaceId: varchar("workspace_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  contactId: varchar("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
  conversationId: varchar("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
  actorId: varchar("actor_id").references(() => users.id, { onDelete: "set null" }),
  scope: text("scope").notNull(),
  fingerprint: text("fingerprint").notNull(),
  state: text("state").notNull().default("reserved"),
  result: jsonb("result").$type<Record<string, unknown> | null>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => ({ scopeIndex: index("inbox_send_attempt_scope_idx").on(t.workspaceId, t.scope, t.sequence), activeScope: uniqueIndex("inbox_send_active_scope_idx").on(t.workspaceId,t.scope).where(sql`${t.state} IN ('reserved','dispatching')`) }));
export const inboxPresenceSessions = pgTable("inbox_presence_sessions", {
  id: varchar("id").primaryKey(),
  workspaceId: varchar("workspace_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  actorId: varchar("actor_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  roomId: varchar("room_id").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  typingUntil: timestamp("typing_until", { withTimezone: true }),
}, t => ({ roomIndex: index("inbox_presence_room_idx").on(t.workspaceId, t.roomId, t.expiresAt) }));
