import { hasGmailSendPermission } from "@shared/emailChannel";
import { productionWorkspaceMarketingConfigured, readPlatformMarketingRelease, workspaceMarketingConfigured } from "./platformRelease";
import { MARKETING_COMPLIANCE_VERSION, PLATFORM_MARKETING_PAUSED, type MarketingAdminAudit, type MarketingAdminWorkspace, type WorkspaceMarketingState } from "@shared/marketingEligibility";
import { sql } from "drizzle-orm";
import { db } from "../../drizzle/db";
import { isProspectAiPlanEligible } from "@shared/prospectAI";
import { getEmailChannelCaps } from "../emailChannel/emailChannelConfig";
import { issueOptOutToken, marketingPublicOrigin, normalizeMarketingEmail } from "./policy";
import { isContactDurablySuppressed, lockMarketingWorkspace, type MarketingBoundaryExecutor } from "./store";
import { hasLegacyEmailMarketingOptOut } from "@shared/marketingEmailAudienceEligibility";
import { isShopifyCustomerContact, SHOPIFY_CUSTOMER_PROSPECT_OUTREACH_BLOCK } from "@shared/shopifyProspectCustomerGuard";

export { MARKETING_COMPLIANCE_VERSION };

export class MarketingActivationError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

export async function requireProspectMarketingEntitlement(workspace: string) {
  const { subscriptionService } = await import("../subscriptionService");
  const limits = await subscriptionService.getUserLimits(workspace, { readOnly: true });
  if (productionWorkspaceMarketingConfigured()) {
    const { isProspectAiActivatedForWorkspace } = await import("../prospectImport/prospectWorkspaceScope");
    if (!(await isProspectAiActivatedForWorkspace(workspace))) {
      throw new MarketingActivationError("entitlement", "Activate Prospect AI for this workspace first.");
    }
  }
  if (!limits || !isProspectAiPlanEligible(limits.plan)) {
    throw new MarketingActivationError("entitlement", "Prospect AI email requires an eligible plan.");
  }
}

async function verifiedSender(executor: MarketingBoundaryExecutor, workspace: string, mailbox: string) {
  const { rows } = await executor.execute(sql`
    SELECT m.email_address, m.provider_account_id, m.provider, m.sync_status, m.scopes,
      p.brand, p.postal_address, p.verified_at::text AS verified_at
    FROM email_mailboxes m JOIN marketing_sender_profiles p
      ON p.mailbox_id=m.id AND p.workspace_user_id=m.workspace_user_id
    WHERE m.id=${mailbox} AND m.workspace_user_id=${workspace} AND m.is_primary
      AND p.verified_by=${workspace} AND p.verified_at IS NOT NULL FOR SHARE OF m,p
  `);
  const row = rows[0];
  if (!row || row.provider !== "gmail" || !row.provider_account_id || !row.email_address ||
      !["connected", "syncing"].includes(String(row.sync_status)) ||
      !hasGmailSendPermission(typeof row.scopes === "string" ? row.scopes : null) ||
      !String(row.brand || "").trim() || !String(row.postal_address || "").trim()) {
    throw new MarketingActivationError("sender", "Connect and verify a primary Gmail sender with send permission and a physical mailing address.");
  }
  return {
    mailbox, email: String(row.email_address), providerAccountId: String(row.provider_account_id),
    brand: String(row.brand), postalAddress: String(row.postal_address), verifiedAt: String(row.verified_at),
  };
}

async function activationRow(executor: MarketingBoundaryExecutor, workspace: string) {
  const { rows } = await executor.execute(sql`
    SELECT revision::text AS revision, enabled, suspended, sender_snapshot, compliance_version, accepted_at, monthly_limit
    FROM marketing_workspace_activations WHERE workspace_user_id=${workspace}
  `);
  return rows[0];
}

function requireWorkspaceMarketingRelease() {
  if (!workspaceMarketingConfigured()) {
    throw new MarketingActivationError("releaseHold", "Workspace marketing controls are unavailable during the release hold.");
  }
}

async function workspaceUsage(executor: MarketingBoundaryExecutor, workspace: string, monthlyLimit: number | null) {
  const { rows: [usage] } = await executor.execute(sql`
    SELECT count(*) FILTER (WHERE created_at>=date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS daily,
      count(*) FILTER (WHERE status='accepted' AND created_at>=date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS daily_accepted,
      count(*) FILTER (WHERE status='accepted') AS monthly_accepted,
      count(*) AS monthly FROM marketing_delivery_attempts WHERE workspace_user_id=${workspace}
      AND status<>'rejected' AND created_at>=date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
  `);
  const caps = getEmailChannelCaps();
  return {
    daily: Number(usage.daily), monthly: Number(usage.monthly),
    dailyAccepted: Number(usage.daily_accepted), monthlyAccepted: Number(usage.monthly_accepted),
    dailyLimit: caps.dailySoftCap, monthlyLimit, mailboxHourlyLimit: caps.hourlySoftCap,
  };
}

export async function getWorkspaceMarketingActivation(workspace: string): Promise<WorkspaceMarketingState> {
  if (!workspaceMarketingConfigured()) return { available: false };
  const row = await activationRow(db, workspace);
  const enabled = row?.enabled === true;
  const suspended = row?.suspended === true;
  const acceptedVersion = typeof row?.compliance_version === "string" ? row.compliance_version : null;
  let status: Extract<WorkspaceMarketingState, { available: true }>["status"] = suspended ? "suspended" : "disabled";
  let reason: Extract<WorkspaceMarketingState, { available: true }>["reason"] = null;
  if (!suspended) {
    try {
      await requireProspectMarketingEntitlement(workspace);
      const result = await db.execute(sql`SELECT id FROM email_mailboxes WHERE workspace_user_id=${workspace} AND is_primary LIMIT 1`);
      const mailbox = String(result.rows[0]?.id ?? "");
      if (enabled && acceptedVersion !== MARKETING_COMPLIANCE_VERSION) {
        throw new MarketingActivationError("compliance", "Review and accept the current marketing requirements.");
      }
      if (enabled) await requireWorkspaceMarketing(db, workspace, mailbox);
      else await verifiedSender(db, workspace, mailbox);
      marketingPublicOrigin();
      issueOptOutToken({ workspace, email: "status@example.invalid" });
      if (enabled) status = "active";
    } catch (error) {
      status = "actionRequired";
      const code = error instanceof MarketingActivationError ? error.code : null;
      if (code === "releaseHold") status = "disabled";
      reason = code === "sender" || code === "entitlement" || code === "compliance" || code === "releaseHold" ? code : "unavailable";
    }
  }
  return {
    available: true, enabled, suspended, acceptedVersion, status, reason,
    compliance: { version: MARKETING_COMPLIANCE_VERSION },
    usage: await workspaceUsage(db, workspace, row?.monthly_limit == null ? null : Number(row.monthly_limit)),
  };
}

export async function listWorkspaceMarketing(after: string) {
  if (!workspaceMarketingConfigured()) return { available: false as const };
  const result = await db.execute(sql`
    SELECT u.id,u.name,COALESCE(a.enabled,false) AS enabled,COALESCE(a.suspended,false) AS suspended,a.monthly_limit
    FROM users u LEFT JOIN marketing_workspace_activations a ON a.workspace_user_id=u.id
    WHERE u.id>${after} ORDER BY u.id LIMIT 26
  `);
  const rows: MarketingAdminWorkspace[] = result.rows.slice(0,25).map(row => ({
    id: String(row.id), name: String(row.name), enabled: row.enabled === true, suspended: row.suspended === true,
    monthlyLimit: row.monthly_limit == null ? null : Number(row.monthly_limit),
  }));
  return { available: true as const, rows, next: result.rows.length > 25 ? rows[24].id : null };
}

export async function getWorkspaceMarketingAudit(workspace: string): Promise<MarketingAdminAudit> {
  requireWorkspaceMarketingRelease();
  const row = await activationRow(db, workspace);
  const events = await db.execute(sql`
    SELECT id::text, actor, action, details->>'reason' AS reason, created_at FROM marketing_activation_events
    WHERE workspace_user_id=${workspace} ORDER BY id DESC LIMIT 25
  `);
  const attempts = await db.execute(sql`
    SELECT id,status,created_at FROM marketing_delivery_attempts
    WHERE workspace_user_id=${workspace} ORDER BY created_at DESC,id DESC LIMIT 25
  `);
  return {
    usage: await workspaceUsage(db, workspace, row?.monthly_limit == null ? null : Number(row.monthly_limit)),
    attempts: attempts.rows.map(attempt => ({ id: String(attempt.id), status: String(attempt.status), at: new Date(String(attempt.created_at)).toISOString() })),
    events: events.rows.map(event => ({
      id: String(event.id), actor: String(event.actor), action: String(event.action),
      reason: typeof event.reason === "string" ? event.reason : null, at: new Date(String(event.created_at)).toISOString(),
    })),
  };
}

async function recordEvent(executor: MarketingBoundaryExecutor, workspace: string, actor: string, action: string, details: object = {}) {
  await executor.execute(sql`INSERT INTO marketing_activation_events (workspace_user_id,actor,action,details)
    VALUES (${workspace},${actor},${action},${JSON.stringify(details)}::jsonb)`);
}

export async function enableWorkspaceMarketing(workspace: string, mailbox: string, version: string) {
  requireWorkspaceMarketingRelease();
  if (version !== MARKETING_COMPLIANCE_VERSION) {
    throw new MarketingActivationError("compliance", "Review and accept the current marketing requirements.");
  }
  await requireProspectMarketingEntitlement(workspace);
  const { getValidMailboxAccessToken } = await import("../emailChannel/oauth");
  // Check ownership and sender prerequisites before any provider credential lookup.
  const verified = await verifiedSender(db, workspace, mailbox);
  try {
    const { accessToken } = await getValidMailboxAccessToken(mailbox);
    if (!accessToken) throw new Error("Missing access token");
  } catch {
    throw new MarketingActivationError("sender", "Reconnect the primary Gmail sender.");
  }
  await db.transaction(async tx => {
    await lockMarketingWorkspace(tx, workspace);
    const row = await activationRow(tx, workspace);
    if (row?.suspended) throw new MarketingActivationError("suspended", "Marketing access is suspended.");
    const sender = await verifiedSender(tx, workspace, mailbox);
    if (JSON.stringify(verified) !== JSON.stringify(sender)) {
      throw new MarketingActivationError("sender", "The sender changed. Review it and try again.");
    }
    marketingPublicOrigin();
    issueOptOutToken({ workspace, email: sender.email });
    // Verify the suppression ledger is available before recording acceptance.
    await tx.execute(sql`SELECT 1 FROM marketing_suppressions WHERE workspace_user_id=${workspace} LIMIT 1`);
    await tx.execute(sql`INSERT INTO marketing_workspace_activations
      (workspace_user_id,enabled,sender_snapshot,compliance_version,accepted_at)
      VALUES (${workspace},true,${JSON.stringify(sender)}::jsonb,${version},now())
      ON CONFLICT (workspace_user_id) DO UPDATE SET enabled=true,sender_snapshot=EXCLUDED.sender_snapshot,
      compliance_version=EXCLUDED.compliance_version,accepted_at=EXCLUDED.accepted_at,
      revision=marketing_workspace_activations.revision+1`);
    if (productionWorkspaceMarketingConfigured() && !row?.enabled) await pauseProspectQueue(tx, workspace);
    await recordEvent(tx, workspace, workspace, "enable", { sender, version });
  });
}

async function pauseProspectQueue(executor: MarketingBoundaryExecutor, workspace: string) {
  await executor.execute(sql`UPDATE prospect_outreach_settings SET paused=true,queue_running=false
    WHERE workspace_user_id=${workspace}`);
}

export async function disableWorkspaceMarketing(workspace: string) {
  requireWorkspaceMarketingRelease();
  await db.transaction(async tx => {
    await lockMarketingWorkspace(tx, workspace);
    const changed = await tx.execute(sql`UPDATE marketing_workspace_activations SET enabled=false,revision=revision+1
      WHERE workspace_user_id=${workspace} AND enabled RETURNING workspace_user_id`);
    if (changed.rows.length) {
      await pauseProspectQueue(tx, workspace);
      await recordEvent(tx, workspace, workspace, "disable");
    }
  });
}

export async function setWorkspaceMarketingSuspension(workspace: string, suspended: boolean, actor: string, reason: string) {
  requireWorkspaceMarketingRelease();
  await db.transaction(async tx => {
    await lockMarketingWorkspace(tx, workspace);
    const changed = await tx.execute(sql`INSERT INTO marketing_workspace_activations (workspace_user_id,suspended)
      VALUES (${workspace},${suspended}) ON CONFLICT (workspace_user_id) DO UPDATE SET suspended=EXCLUDED.suspended,
      revision=marketing_workspace_activations.revision+1
      WHERE marketing_workspace_activations.suspended IS DISTINCT FROM EXCLUDED.suspended RETURNING workspace_user_id`);
    if (changed.rows.length) {
      if (suspended) await pauseProspectQueue(tx, workspace);
      await recordEvent(tx, workspace, actor, suspended ? "suspend" : "restore", { reason });
    }
  });
}

export async function setWorkspaceMarketingMonthlyLimit(workspace: string, limit: number | null, actor: string) {
  requireWorkspaceMarketingRelease();
  if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1 || limit > 2147483647)) {
    throw new MarketingActivationError("limit", "Enter a positive monthly limit or clear the override.");
  }
  await db.transaction(async tx => {
    await lockMarketingWorkspace(tx, workspace);
    await tx.execute(sql`INSERT INTO marketing_workspace_activations (workspace_user_id,monthly_limit)
      VALUES (${workspace},${limit}) ON CONFLICT (workspace_user_id) DO UPDATE SET monthly_limit=EXCLUDED.monthly_limit,revision=marketing_workspace_activations.revision+1`);
    await recordEvent(tx, workspace, actor, "set_monthly_limit", { limit });
  });
}

export async function requireWorkspaceMarketing(executor: MarketingBoundaryExecutor, workspace: string, mailbox: string) {
  requireWorkspaceMarketingRelease();
  const activation = await activationRow(executor, workspace);
  if (activation?.suspended) throw new MarketingActivationError("suspended", "Marketing access is suspended.");
  if (!activation?.enabled || activation.compliance_version !== MARKETING_COMPLIANCE_VERSION) {
    throw new MarketingActivationError("activation", "Enable marketing and accept the current requirements.");
  }
  const sender = await verifiedSender(executor, workspace, mailbox);
  const accepted = activation.sender_snapshot as Partial<typeof sender> | null;
  if (!accepted || Object.entries(sender).some(([key, value]) => value !== accepted[key as keyof typeof sender])) {
    throw new MarketingActivationError("sender", "The verified sender changed. Review it and enable marketing again.");
  }
  const platform = productionWorkspaceMarketingConfigured() ? await readPlatformMarketingRelease(executor) : null;
  if (platform && !platform.enabled) {
    throw new MarketingActivationError("releaseHold", PLATFORM_MARKETING_PAUSED);
  }
  return { platformRevision: platform?.revision, revision: String(activation.revision), monthlyLimit: activation.monthly_limit === null ? null : Number(activation.monthly_limit) };
}

async function currentRecipient(executor: MarketingBoundaryExecutor, workspace: string, contactId: string) {
  const { rows } = await executor.execute(sql`SELECT email, automations_paused FROM contacts
    WHERE id=${contactId} AND user_id=${workspace} FOR SHARE`);
  const contact = rows[0];
  if (!contact || typeof contact.email !== "string") {
    throw new MarketingActivationError("recipient", "No email recipient found in this workspace.");
  }
  return { email: normalizeMarketingEmail(contact.email), automationsPaused: contact.automations_paused === true };
}

export async function recordWorkspaceRecipientConsent(workspace: string, contactId: string, input: { sourceReference: string; consentAt: Date; expectedEmail?: string } | null) {
  requireWorkspaceMarketingRelease();
  if (input && (!input.sourceReference.trim() || input.sourceReference.length > 500 ||
      !Number.isFinite(input.consentAt.getTime()) || input.consentAt > new Date())) {
    throw new MarketingActivationError("recipient", "Provide the evidence reference and the date of documented email opt-in.");
  }
  await db.transaction(async tx => {
    await lockMarketingWorkspace(tx, workspace);
    if (!input) {
      await tx.execute(sql`UPDATE marketing_recipient_evidence SET revoked_at=COALESCE(revoked_at,now())
        WHERE workspace_user_id=${workspace} AND contact_id=${contactId}`);
      return;
    }
    const { email } = await currentRecipient(tx, workspace, contactId);
    if (input.expectedEmail !== undefined && email !== normalizeMarketingEmail(input.expectedEmail)) {
      throw new MarketingActivationError("recipient", "Recipient email changed. Refresh before recording consent.");
    }
    const recorded = await tx.execute(sql`INSERT INTO marketing_recipient_evidence
      (workspace_user_id,contact_id,email_normalized,source_reference,consent_at)
      VALUES (${workspace},${contactId},${email},${input.sourceReference.trim()},${input.consentAt.toISOString()})
      ON CONFLICT (workspace_user_id,contact_id,email_normalized) DO UPDATE
      SET source_reference=EXCLUDED.source_reference,consent_at=EXCLUDED.consent_at,recorded_at=now(),revoked_at=NULL
      WHERE marketing_recipient_evidence.revoked_at IS NULL OR EXCLUDED.consent_at>marketing_recipient_evidence.revoked_at RETURNING contact_id`);
    if (!recorded.rows.length) throw new MarketingActivationError("recipient", "Document fresh opt-in after the previous consent was revoked.");
  });
}

export async function requireEligibleWorkspaceRecipient(executor: MarketingBoundaryExecutor, workspace: string, contactId: string, email: string) {
  const contact = await currentRecipient(executor, workspace, contactId);
  if (contact.email !== email) throw new MarketingActivationError("recipient", "Recipient email changed.");
  const identities = await executor.execute(sql`SELECT phone, custom_fields, tag, pipeline_stage, source, source_details
    FROM contacts WHERE user_id=${workspace} AND (id=${contactId} OR lower(trim(email))=${email}) FOR SHARE`);
  if (contact.automationsPaused) {
    throw new MarketingActivationError("suppressed", "Marketing recipient is suppressed or paused.");
  }
  for (const identity of identities.rows) {
    if (isShopifyCustomerContact({
      source: typeof identity.source === "string" ? identity.source : null,
      sourceDetails: identity.source_details, customFields: identity.custom_fields,
    })) throw new MarketingActivationError("recipient", SHOPIFY_CUSTOMER_PROSPECT_OUTREACH_BLOCK);
    if (hasLegacyEmailMarketingOptOut(identity.custom_fields) ||
        /\b(do not contact|dnc|stop|unsubscribe|unsubscribed|opt out|remove me)\b/i.test([identity.tag, identity.pipeline_stage].join(" ")) ||
        await isContactDurablySuppressed({
          userId: workspace, email, phone: typeof identity.phone === "string" ? identity.phone : null,
        }, "email", executor)) {
      throw new MarketingActivationError("suppressed", "Marketing recipient is suppressed or paused.");
    }
  }
  const evidence = await executor.execute(sql`SELECT 1 FROM marketing_recipient_evidence
    WHERE workspace_user_id=${workspace} AND contact_id=${contactId} AND email_normalized=${email}
      AND revoked_at IS NULL AND consent_at<=now()`);
  if (!evidence.rows.length) throw new MarketingActivationError("recipient", "Recipient requires documented email opt-in.");
}

export async function reserveWorkspaceMarketingDelivery(executor: MarketingBoundaryExecutor, input: {
  id: string; workspace: string; mailbox: string; contactId: string; email: string; monthlyLimit: number | null;
}) {
  // The caller holds the workspace lock. Counts include unresolved reservations to
  // fail closed when a worker crashes between sending and recording an outcome.
  const { workspace, contactId, email } = input;
  const prior = await executor.execute(sql`SELECT 1 FROM prospect_outreach_queue_items
    WHERE workspace_user_id=${workspace} AND selected_channel='email' AND queue_status='sent'
      AND (contact_id=${contactId} OR lower(trim(recipient_identity_normalized))=${email}) LIMIT 1`);
  if (prior.rows.length) throw new MarketingActivationError("duplicate", "Recipient has already received outreach.");
  const usage = await workspaceUsage(executor, workspace, input.monthlyLimit);
  if (usage.daily >= usage.dailyLimit ||
      (usage.monthlyLimit !== null && usage.monthly >= usage.monthlyLimit)) {
    throw new MarketingActivationError("quota", "Workspace marketing sending limit reached.");
  }
  const result = await executor.execute(sql`INSERT INTO marketing_delivery_attempts
    (id,workspace_user_id,mailbox_id,contact_id,email_normalized,status)
    VALUES (${input.id},${workspace},${input.mailbox},${contactId},${email},'reserved')
    ON CONFLICT DO NOTHING RETURNING id`);
  if (!result.rows.length) throw new MarketingActivationError("duplicate", "Recipient already has a marketing delivery attempt.");
}

export async function resolveWorkspaceMarketingDelivery(executor: MarketingBoundaryExecutor, workspace: string, id: string, status: "accepted" | "rejected" | "ambiguous") {
  await executor.execute(sql`UPDATE marketing_delivery_attempts SET status=${status},resolved_at=now()
    WHERE id=${id} AND workspace_user_id=${workspace} AND status='reserved'`);
}
