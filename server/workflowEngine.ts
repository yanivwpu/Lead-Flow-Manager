import { flyerShowingReference } from "@shared/conversationTextSignals";
import { fairHousingConcern } from "@shared/rgeWhatsAppReplyPolicy";
import { isInventoryContactEligible, isRgeContactEligible, requiresRgeContactIntent, requiresBuyerPropertyIntent } from "./inventory/inventoryContactEligibility";
import { findW2BudgetAmount, getW2QualificationLanguage } from "./w2QualificationLanguage";
import { storage } from "./storage";
import { contacts, type Chat, type Workflow, type Contact, type Channel } from "@shared/schema";
import { RGE_TEMPLATE_ID, isRgeBuyerQualificationWorkflow } from "@shared/rgePaths";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../drizzle/db";
import { subscriptionService } from "./subscriptionService";
import {
  evaluateGrowthEngineAccess,
  isGrowthEngineWorkflow,
  isAiBrainWorkflowActionType,
  isRuntimeSafeWorkflowActionType,
} from "./growthEngineEntitlements";
import {
  isUserCalendlyBookingConnected,
} from "./calendlyBookingConnected";
import {
  injectRgeSchedulingTemplateVariables,
  logRgeBookingPrompt,
  messageTemplateExpectsSchedulingLink,
  outboundBodyContainsSchedulingUrl,
  resolveRgeCustomerSchedulingUrl,
} from "./rgeCustomerSchedulingUrl";
import { formatScoreActivityEvent } from "@shared/customerBehaviorCopy";
import { bucketFromNumericScore, systemTagForQualification, hasManualLeadTag, hasVerifiedShowingQualification, VERIFIED_SHOWING_SCORE_FLOOR } from "@shared/leadQualification";
import { channelService } from "./channelService";
import { isLegacyCalendlyWorkflowChat } from "./userTwilio";
import { scheduleHubSpotAutoSync } from "./hubspotAutoSync";
import { evaluateAutomationChannelSendPolicy } from "@shared/automationChannelSendPolicy";

/** Outcome of a workflow message send (no-reply / nurture diagnostics). */
export type WorkflowSendOutcome =
  | "sent"
  | "skipped_customer_replied"
  | "skipped_stage"
  | "skipped_meta_window"
  | "template_required"
  | "failed_provider"
  | "failed_internal"
  | "guard_skipped"
  | "none";

type SendMessageTemplateResult =
  | { ok: true; mode: "free_form" | "template" }
  | {
      ok: false;
      outcome: Exclude<WorkflowSendOutcome, "sent" | "none" | "skipped_customer_replied" | "skipped_stage">;
      detail?: string;
    };

export interface WorkflowAction {
  type:
    | "assign"
    | "tag"
    | "set_status"
    | "set_pipeline"
    | "add_note"
    | "set_followup"
    | "message_template"
    | "task_created"
    | "task_recommended"
    | "language_detected"
    | "lead_fields_updated";
  value: string;
}

export interface WorkflowCondition {
  keywords?: string[];
  tags?: string[];
  /** Target pipeline stage for `pipeline_change` workflows (UI: triggerToStage) */
  stage?: string;
  assignmentRoundRobin?: boolean;
  noReplyMinutes?: number;
  durationHours?: number;
  durationMinutes?: number;
  conditions?: { type: string; value: string }[];
}

function isRgeNewLeadWorkflow(workflow: Workflow): boolean {
  const conditions = workflow.triggerConditions as { templateId?: string; templateKey?: string } | null;
  return conditions?.templateId === RGE_TEMPLATE_ID && conditions.templateKey === "W1";
}

/** Follow-Ups reads the contact's single task slot. The W1 marker survives task completion. */
async function persistWorkflowTask(
  workflow: Workflow,
  contact: Contact,
  action: { title: string; dueDays?: unknown },
  connection: Pick<typeof db, "update"> = db,
  recommendOnly = false,
) {
  const title = action.title.trim();
  const dueDays = action.dueDays ?? 1;
  if (!title || typeof dueDays !== "number" || !Number.isFinite(dueDays) || dueDays < 0) {
    throw new Error("Invalid workflow task configuration");
  }
  const now = new Date();
  const followUpDate = new Date(now.getTime() + dueDays * 86_400_000);
  if (!Number.isFinite(followUpDate.getTime())) throw new Error("Invalid workflow task due date");
  const newLeadReview = isRgeNewLeadWorkflow(workflow);
  const [saved] = await connection.update(contacts).set({
    ...(recommendOnly ? {} : { followUp: title, followUpDate }),
    updatedAt: now,
    ...(newLeadReview ? {
      sourceDetails: sql`coalesce(${contacts.sourceDetails}, '{}'::jsonb) || ${JSON.stringify({
        rgeNewLeadReviewCreated: true,
        ...(recommendOnly ? { rgeNewLeadReviewRecommended: title } : {}),
      })}::jsonb`,
    } : {}),
  }).where(and(
    eq(contacts.userId, workflow.userId),
    eq(contacts.id, contact.id),
    sql`nullif(trim(${contacts.followUp}), '') IS NULL`,
    recommendOnly ? isNull(contacts.followUpDate) : undefined,
    newLeadReview ? sql`${contacts.sourceDetails}->>'rgeNewLeadReviewCreated' IS DISTINCT FROM 'true'` : undefined,
  )).returning({ id: contacts.id });
  return saved ? { type: recommendOnly ? "task_recommended" : "task_created", value: title } satisfies WorkflowAction : null;
}

/** The validated form warrants human review. Full W1 still requires verified property intent. */
export async function runAgentPageLeadReview(contact: Contact, conversationId: string): Promise<void> {
  const { userId } = contact;
  if ((contact.sourceDetails as { agentPageForm?: boolean } | null)?.agentPageForm !== true) return;
  const access = await evaluateGrowthEngineAccess(userId, { readOnly: true });
  if (!access.ok || !access.limits.workflowsEnabled) return;
  const workflows = await storage.getActiveWorkflowsByTrigger(userId, "new_chat");
  const workflow = workflows.find(isRgeNewLeadWorkflow);
  const task = (workflow?.actions as Array<{ type?: string; title?: string; dueDays?: unknown; autoScheduleAgentPageInquiries?: boolean }> | undefined)
    ?.find((action) => action.type === "create_task" && typeof action.title === "string" && action.title.trim());
  const title = task?.title;
  if (!workflow || !title || workflow.userId !== userId) return;

  const triggerData = { trigger: "agent_page_form", contactId: contact.id };
  try {
    await db.transaction(async (tx) => {
      const created = await persistWorkflowTask(workflow, contact, { title, dueDays: task?.dueDays }, tx,
        task?.autoScheduleAgentPageInquiries !== true);
      if (!created) return;
      await storage.logWorkflowExecution({
        workflowId: workflow.id, conversationId, triggerData, actionsExecuted: [created], status: "success",
      }, tx);
      await storage.incrementWorkflowExecution(workflow.id, tx);
    });
  } catch (error) {
    await storage.logWorkflowExecution({
      workflowId: workflow.id, conversationId, triggerData, actionsExecuted: [], status: "failed",
      errorMessage: error instanceof Error ? error.message : "Could not persist the follow-up task",
    });
    throw error;
  }
}

/**
 * Growth Engine workflows: single subscription gate (active Pro + automations).
 * Returns `null` when execution may proceed, or a human-readable block reason.
 * Logs + persists a workflow execution row so skips are never silent.
 */
async function blockGrowthEngineWorkflowIfNotEntitled(
  workflow: Workflow,
  chat: Chat | null,
  conversationId: string | undefined,
  triggerData: Record<string, unknown>
): Promise<string | null> {
  if (!isGrowthEngineWorkflow(workflow)) {
    return null;
  }
  const access = await evaluateGrowthEngineAccess(workflow.userId);
  if (access.ok) {
    return null;
  }
  console.log(
    JSON.stringify({
      tag: "[GrowthEngineAccess]",
      event: "workflow_runtime_blocked",
      workflowId: workflow.id,
      workflowName: workflow.name,
      userId: workflow.userId,
      reason: access.reason,
      message: access.message,
      hasProTier: access.hasProTier,
      hasAIBrainAddon: access.hasAIBrainAddon,
      workflowsEnabled: access.workflowsEnabled,
    })
  );
  await storage
    .logWorkflowExecution({
      workflowId: workflow.id,
      chatId: chat?.id ?? null,
      conversationId: conversationId ?? null,
      triggerData: {
        ...triggerData,
        growthEngineAccessDenied: true,
        denialReason: access.reason,
      },
      actionsExecuted: [],
      status: "failed",
      errorMessage: `[Growth Engine] ${access.message}`,
    })
    .catch(() => {});
  return access.message;
}

export async function getTemplatePreferences(userId: string): Promise<Record<string, any>> {
  try {
    const prefs = await storage.getUserTemplateDataByKey(
      userId, "realtor-growth-engine", "preferences", "realtor_growth_engine_preferences"
    );
    return (prefs?.definition as Record<string, any>) || {};
  } catch {
    return {};
  }
}

// ─── Dual-write helpers ───────────────────────────────────────────────────────
// During the transition period both the legacy chat row and the unified-inbox
// contact/conversation rows are updated.  Once the manual-send UI and billing
// are migrated off the chats table the chat writes below will be removed.

async function dualWriteContact(
  contact: Contact | undefined,
  contactUpdates: Partial<Contact>,
  chat: Chat | null,
  chatUpdates: Parameters<typeof storage.updateChat>[1],
  opts?: { skipAutomationHooks?: boolean; durableShopify?: boolean }
) {
  if (contact) {
    const write = storage.updateContact(contact.id, contactUpdates, { skipAutomationHooks: opts?.skipAutomationHooks === true,
      ...(opts?.durableShopify ? { expectedWorkspaceUserId: contact.userId } : {}) });
    if (opts?.durableShopify) {
      if (!await write) throw new Error("shopify_workflow_contact_missing");
    } else await write.catch(() => {});
    const keys = Object.keys(contactUpdates);
    if (!opts?.durableShopify && keys.some((k) => ["tag", "pipelineStage", "name", "email", "phone"].includes(k))) {
      scheduleHubSpotAutoSync(contact.userId, contact.id);
    }
  }
  if (chat) {
    await storage.updateChat(chat.id, chatUpdates).catch(() => {});
  }
}

async function dualWriteConversation(
  conversationId: string | undefined,
  status: string,
  chat: Chat | null
) {
  if (conversationId) {
    await storage.updateConversation(conversationId, { status } as any).catch(() => {});
  }
  // Legacy chat also carries status for the chat-list UI
  if (chat) {
    await storage.updateChat(chat.id, { status } as any).catch(() => {});
  }
}

function stripUnresolvedTemplateVars(body: string): string {
  return body
    .replace(/\{\{\s*[^}]+\s*\}\}/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function detectLanguageCodeFromText(text: string): "en" | "es" | "he" {
  const t = (text || "").trim();
  if (!t) return "en";
  let he = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c >= 0x0590 && c <= 0x05ff) he++;
  }
  if (he >= 3 || he / Math.max(t.length, 1) > 0.07) return "he";
  if (
    /\b(hola|gracias|por\s+favor|casa|d[ií]as|cu[aá]ndo|d[oó]nde|usted|quiero|necesito)\b/i.test(t) ||
    /[áéíóúñ¿¡]/i.test(t)
  ) {
    return "es";
  }
  return "en";
}

function extractInboundSnippetForLanguage(triggerData: Record<string, unknown>, chat: Chat | null): string {
  const fromTrigger =
    (typeof triggerData?.inboundText === "string" && (triggerData.inboundText as string)) ||
    (typeof triggerData?.message === "string" && (triggerData.message as string)) ||
    "";
  if (fromTrigger.trim()) return fromTrigger;
  const msgs = (chat as any)?.messages as
    | { text?: string; content?: string; sender?: string; direction?: string; sent?: boolean }[]
    | undefined;
  if (msgs?.length) {
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      const body = String(m?.text ?? m?.content ?? "").trim();
      const isInbound =
        m?.direction === "inbound" ||
        m?.sender === "them" ||
        (m?.sent === false && m?.sender !== "me");
      if (isInbound && body) return body;
    }
    const last = msgs[msgs.length - 1];
    return String(last?.text ?? last?.content ?? "");
  }
  return "";
}

function interpolateRgeMessageTemplate(
  body: string,
  contact: Contact,
  schedulingUrl?: string,
): string {
  const cf = (contact.customFields as Record<string, unknown>) || {};
  const rawName = (contact.name || "").trim() || "there";
  const firstName = rawName.split(/\s+/)[0] || "there";
  const city = String(cf.city ?? cf.City ?? "your area");
  let out = body
    .replace(/\{\{\s*firstName\s*\}\}/gi, firstName)
    .replace(/\{\{\s*city\s*\}\}/gi, city);
  if (schedulingUrl?.trim()) {
    out = injectRgeSchedulingTemplateVariables(out, schedulingUrl);
  }
  return out;
}

async function escalateRgeSchedulingLinkMissing(params: {
  userId: string;
  contactId: string;
  conversationId: string | undefined;
  workflow: Workflow;
  templateKey: string;
}): Promise<void> {
  await storage
    .createActivityEvent({
      userId: params.userId,
      contactId: params.contactId,
      conversationId: params.conversationId ?? null,
      eventType: "note",
      eventData: {
        kind: "workflow_task",
        title: "Scheduling link missing",
        content:
          "Appointment intent detected but no agent scheduling URL is configured. Connect Calendly in Integrations (customer showings) or set an RGE booking link in Growth Engine preferences.",
        templateKey: params.templateKey,
        workflowName: params.workflow.name || "W3",
      },
      actorType: "system",
    })
    .catch(() => {});
}

const W3_CALENDLY_PROMPT_THROTTLE_MS = 24 * 60 * 60 * 1000;
const W3_CALENDLY_SENT_AT_KEY = "_w3CalendlyBookingSentAt";

function readW3CalendlySentAtMs(contact: Contact | undefined, chat: Chat | null | undefined): number {
  const cf =
    (contact?.customFields as Record<string, unknown> | undefined) ||
    ((chat as any)?.customFields as Record<string, unknown> | undefined);
  const raw = cf?.[W3_CALENDLY_SENT_AT_KEY];
  if (typeof raw === "string") return Date.parse(raw);
  if (typeof raw === "number") return raw;
  return NaN;
}

async function persistW3CalendlySentAt(contact: Contact | undefined, chat: Chat | null | undefined): Promise<void> {
  const ts = new Date().toISOString();
  if (contact) {
    const prev = (contact.customFields as Record<string, unknown> | null) || {};
    await storage
      .updateContact(contact.id, { customFields: { ...prev, [W3_CALENDLY_SENT_AT_KEY]: ts } }, { skipAutomationHooks: true })
      .catch(() => {});
  } else if (chat) {
    const prev = ((chat as any).customFields as Record<string, unknown> | null) || {};
    await storage
      .updateChat(chat.id, { customFields: { ...prev, [W3_CALENDLY_SENT_AT_KEY]: ts } } as any)
      .catch(() => {});
  }
}

async function executeSendMessageTemplateAction(params: {
  workflow: Workflow;
  contact: Contact | undefined;
  conversationId: string | undefined;
  templateKey: string;
  chat?: Chat | null;
  throttleW3Booking?: boolean;
  /** Optional Meta WhatsApp template mapping from the workflow action. */
  whatsappTemplateName?: string | null;
  whatsappTemplateLanguage?: string | null;
}): Promise<SendMessageTemplateResult> {
  const {
    workflow,
    contact,
    conversationId,
    templateKey,
    chat,
    throttleW3Booking,
    whatsappTemplateName,
    whatsappTemplateLanguage,
  } = params;
  if (!contact?.id) {
    console.warn(
      JSON.stringify({
        tag: "[WorkflowAction]",
        event: "send_message_template_skipped",
        reason: "no_contact",
        workflowId: workflow.id,
        templateKey,
      })
    );
    return { ok: false, outcome: "failed_internal", detail: "no_contact" };
  }
  if (!conversationId) {
    console.warn(
      JSON.stringify({
        tag: "[WorkflowAction]",
        event: "send_message_template_skipped",
        reason: "no_conversation_id",
        workflowId: workflow.id,
        contactId: contact.id,
        templateKey,
      })
    );
    return { ok: false, outcome: "failed_internal", detail: "no_conversation_id" };
  }
  const tc = workflow.triggerConditions as { templateId?: string; templateKey?: string };
  const templateId = tc?.templateId || "realtor-growth-engine";
  const workflowKey = tc?.templateKey ?? null;
  const row = await storage.getUserTemplateDataByKey(
    workflow.userId,
    templateId,
    "message_templates",
    `msg_${templateKey}`
  );
  const def = row?.definition as { body?: string; title?: string } | undefined;
  const rawBody = typeof def?.body === "string" ? def.body : "";
  if (!rawBody.trim()) {
    console.warn(
      JSON.stringify({
        tag: "[WorkflowAction]",
        event: "send_message_template_skipped",
        reason: "template_missing_or_empty",
        workflowId: workflow.id,
        templateKey,
        templateId,
      })
    );
    return { ok: false, outcome: "failed_internal", detail: "template_missing_or_empty" };
  }

  const needsSchedulingLink = messageTemplateExpectsSchedulingLink(templateKey, rawBody);
  let schedulingUrl = "";

  if (needsSchedulingLink) {
    if (throttleW3Booking && chat) {
      const lastMs = readW3CalendlySentAtMs(contact, chat);
      const now = Date.now();
      if (!Number.isNaN(lastMs) && now - lastMs < W3_CALENDLY_PROMPT_THROTTLE_MS) {
        return { ok: false, outcome: "guard_skipped", detail: "w3_throttle" };
      }
    }

    const resolved = await resolveRgeCustomerSchedulingUrl(workflow.userId, contact.id);
    schedulingUrl = resolved.url;

    if (!schedulingUrl) {
      await escalateRgeSchedulingLinkMissing({
        userId: workflow.userId,
        contactId: contact.id,
        conversationId,
        workflow,
        templateKey,
      });
      console.warn(
        JSON.stringify({
          tag: "[WorkflowAction]",
          event: "send_message_template_skipped",
          reason: "scheduling_url_missing",
          workflowId: workflow.id,
          templateKey,
        })
      );
      return { ok: false, outcome: "failed_internal", detail: "scheduling_url_missing" };
    }

    logRgeBookingPrompt("variablesInjected", {
      userId: workflow.userId,
      contactId: contact.id,
      templateKey,
      source: resolved.source,
    });
  }

  const interpolated = interpolateRgeMessageTemplate(rawBody, contact, schedulingUrl);
  const content = stripUnresolvedTemplateVars(interpolated);

  if (needsSchedulingLink && !outboundBodyContainsSchedulingUrl(content)) {
    await escalateRgeSchedulingLinkMissing({
      userId: workflow.userId,
      contactId: contact.id,
      conversationId,
      workflow,
      templateKey,
    });
    console.warn(
      JSON.stringify({
        tag: "[WorkflowAction]",
        event: "send_message_template_skipped",
        reason: "scheduling_url_not_in_outbound_body",
        workflowId: workflow.id,
        templateKey,
      })
    );
    return { ok: false, outcome: "failed_internal", detail: "scheduling_url_not_in_outbound_body" };
  }

  if (!content.trim()) {
    console.warn(
      JSON.stringify({
        tag: "[WorkflowAction]",
        event: "send_message_template_skipped",
        reason: "empty_after_interpolation",
        workflowId: workflow.id,
        templateKey,
      })
    );
    return { ok: false, outcome: "failed_internal", detail: "empty_after_interpolation" };
  }

  const conv = await storage.getConversation(conversationId);
  const channel = (conv?.channel || "").toLowerCase();
  const policy = evaluateAutomationChannelSendPolicy({
    channel,
    windowExpiresAt: conv?.windowExpiresAt,
    whatsappTemplateName,
    whatsappTemplateLanguage,
  });

  console.log(
    JSON.stringify({
      tag: "[WorkflowAction]",
      event: "channel_send_policy",
      workflowKey,
      templateKey,
      channel: channel || null,
      decision: policy.decision,
      reason: "reason" in policy ? policy.reason : null,
      windowExpiresAt: policy.windowExpiresAt?.toISOString?.() ?? null,
      effectiveFreeFormDeadline: policy.effectiveFreeFormDeadline?.toISOString?.() ?? null,
    }),
  );

  if (policy.decision === "skip") {
    return { ok: false, outcome: "template_required", detail: policy.reason };
  }

  if (policy.decision === "template") {
    // Explicit Meta template mapping only — never invent template names.
    try {
      const { getWhatsAppAvailability } = await import("./whatsappService");
      const { sendMetaWhatsAppTemplate } = await import("./userMeta");
      const wa = await getWhatsAppAvailability(workflow.userId);
      if (wa.provider !== "meta") {
        console.warn(
          JSON.stringify({
            tag: "[WorkflowAction]",
            event: "send_message_template_skipped",
            reason: "meta_window_closed_template_required",
            detail: "meta_provider_required_for_template",
            templateKey,
          }),
        );
        return { ok: false, outcome: "template_required", detail: "meta_provider_required" };
      }
      const phone = contact.phone?.startsWith("+")
        ? contact.phone
        : contact.phone
          ? `+${contact.phone}`
          : "";
      if (!phone) {
        return { ok: false, outcome: "failed_internal", detail: "no_phone" };
      }
      const dedupKey = `wf_msg_tpl_meta:${workflow.id}:${templateKey}:${contact.id}:${policy.whatsappTemplateName}`;
      const { withAutomationSendGuard } = await import("./automationSendGuard");
      const out = await withAutomationSendGuard(
        {
          userId: workflow.userId,
          contactId: contact.id,
          conversationId,
          source: "workflow",
          idempotencyKey: dedupKey,
          allowReEngagementTemplateSend: true,
        },
        async () => {
          const messageRow = await storage.createMessage({
            conversationId,
            contactId: contact.id,
            userId: workflow.userId,
            direction: "outbound",
            generatedBy: "workflow",
            content,
            contentType: "template",
            templateId: policy.whatsappTemplateName,
            status: "pending",
          });
          try {
            const sendResult = await sendMetaWhatsAppTemplate(
              workflow.userId,
              phone,
              policy.whatsappTemplateName,
              policy.whatsappTemplateLanguage || "en",
              undefined,
            );
            await storage.updateMessage(messageRow.id, {
              status: "sent",
              externalMessageId: sendResult.messageId,
              sentAt: new Date(),
            });
            await storage.updateConversation(conversationId, {
              lastMessageAt: new Date(),
              lastMessagePreview: content.slice(0, 100),
              lastMessageDirection: "outbound",
            });
            return { success: true as const, messageId: messageRow.id };
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            await storage.updateMessage(messageRow.id, {
              status: "failed",
              errorMessage: msg.slice(0, 480),
            });
            return { success: false as const, error: msg };
          }
        },
      );
      if (!out.ok) {
        return { ok: false, outcome: "guard_skipped", detail: out.reason };
      }
      if (!out.result.success) {
        return { ok: false, outcome: "failed_provider", detail: out.result.error };
      }
      return { ok: true, mode: "template" };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, outcome: "failed_internal", detail: msg };
    }
  }

  const dedupKey = `wf_msg_tpl:${workflow.id}:${templateKey}:${contact.id}:${content.slice(0, 80)}`;
  const { withAutomationSendGuard } = await import("./automationSendGuard");
  const out = await withAutomationSendGuard({
    userId: workflow.userId,
    contactId: contact.id,
    conversationId,
    source: "workflow",
    idempotencyKey: dedupKey,
  }, async () => {
    let forceChannel: Channel | undefined;
    if (conv?.channel && conv.channel !== "calendly") {
      forceChannel = conv.channel as Channel;
    }
    // Window already checked via evaluateAutomationChannelSendPolicy; still leave
    // inbox-style enforcement off so we own the skip/template decision above.
    return channelService.sendMessage({
        generatedBy: "workflow",
      userId: workflow.userId,
      contactId: contact.id,
      content,
      contentType: "text",
      ...(forceChannel ? { forceChannel, suppressFallback: true as const } : {}),
      enforceWhatsAppCustomerServiceWindow: false,
    });
  });
  if (!out.ok) {
    console.log(JSON.stringify({ tag: "[WorkflowAction]", event: "send_message_template_guarded_skip", templateKey, reason: out.reason }));
    return { ok: false, outcome: "guard_skipped", detail: out.reason };
  }
  if (!out.result.success) {
    console.warn(
      JSON.stringify({
        tag: "[WorkflowAction]",
        event: "send_message_template_failed",
        templateKey,
        error: out.result.error,
      })
    );
    return { ok: false, outcome: "failed_provider", detail: out.result.error };
  }

  if (needsSchedulingLink && throttleW3Booking && chat && contact?.id) {
    await persistW3CalendlySentAt(contact, chat);
  }

  if (needsSchedulingLink && contact?.id) {
    await storage
      .createActivityEvent({
        userId: workflow.userId,
        contactId: contact.id,
        conversationId: conversationId ?? undefined,
        eventType: "note",
        eventData: {
          kind: "workflow_task",
          title: "Scheduling link sent",
          content: "Booking link sent to the customer",
        },
        actorType: "system",
      })
      .catch(() => {});
  }

  return { ok: true, mode: "free_form" };
}

export async function executeWorkflowActions(
  workflow: Workflow,
  chat: Chat | null,
  triggerData: any = {},
  contact?: Contact,
  conversationId?: string,
  executionOptions: { durableShopify?: boolean } = {},
): Promise<{
  success: boolean;
  actionsExecuted: WorkflowAction[];
  blockedReason?: string;
  sendOutcome?: WorkflowSendOutcome;
}> {
  if (isRgeBuyerQualificationWorkflow(workflow)) {
    return { success: false, actionsExecuted: [], blockedReason: "inbound_message_required", sendOutcome: "guard_skipped" };
  }
  if (requiresRgeContactIntent(workflow) || requiresBuyerPropertyIntent(workflow)) {
    contact = contact ? await storage.getContact(contact.id) : undefined;
    if (!contact || contact.userId !== workflow.userId || !(await (requiresBuyerPropertyIntent(workflow) ? isInventoryContactEligible(contact) : isRgeContactEligible(contact)))) {
      return { success: false, actionsExecuted: [], blockedReason: "contact_intent_ineligible", sendOutcome: "guard_skipped" };
    }
  }
  const actions = workflow.actions as any[];
  const executedActions: WorkflowAction[] = [];
  let sendOutcome: WorkflowSendOutcome = "none";
  
  try {
    const limits = await subscriptionService.getUserLimits(workflow.userId);
    if (!limits?.workflowsEnabled) {
      console.log(
        JSON.stringify({
          tag: "[EntitlementSkip]",
          feature: "workflow",
          userId: workflow.userId,
          workflowId: workflow.id,
          reason: "plan_does_not_allow",
          preserved: true,
        }),
      );
      return {
        success: false,
        actionsExecuted: [],
        blockedReason: "entitlement_blocked",
        sendOutcome: "none",
      };
    }
    const blockedReason = await blockGrowthEngineWorkflowIfNotEntitled(workflow, chat, conversationId, triggerData);
    if (blockedReason) {
      return { success: false, actionsExecuted: [], blockedReason, sendOutcome: "none" };
    }
    for (const action of actions) {
      if (action.type === "apply_tag" && typeof action.tag === "string" && action.tag) {
        await dualWriteContact(
          contact,
          { tag: action.tag },
          chat,
          { tag: action.tag },
          { skipAutomationHooks: true, durableShopify: executionOptions.durableShopify }
        );
        if (contact?.id && action.tag === "Appointment Requested") {
          await storage
            .createActivityEvent({
              userId: workflow.userId,
              contactId: contact.id,
              conversationId: conversationId ?? null,
              eventType: "note",
              eventData: {
                kind: "tag_changed",
                title: "Appointment requested",
                content: "Customer asked for a showing",
                to: action.tag,
              },
              actorType: "system",
            })
            .catch(() => {});
        }
        executedActions.push({ type: "tag", value: action.tag });
        continue;
      }
      // RGE seed JSON uses `set_pipeline_stage` + `stage`; executor historically used `set_pipeline` + `value`.
      if (action.type === "set_pipeline_stage" && typeof action.stage === "string" && action.stage) {
        await dualWriteContact(
          contact,
          { pipelineStage: action.stage },
          chat,
          { pipelineStage: action.stage },
          { skipAutomationHooks: true, durableShopify: executionOptions.durableShopify }
        );
        executedActions.push({ type: "set_pipeline", value: action.stage });
        continue;
      }
      if (action.type === "detect_language") {
        const snippet = extractInboundSnippetForLanguage(triggerData, chat);
        const lang = detectLanguageCodeFromText(snippet);
        if (contact?.id) {
          const prev = (contact.customFields as Record<string, unknown>) || {};
          await storage
            .updateContact(
              contact.id,
              {
                customFields: {
                  ...prev,
                  languageDetected: lang,
                  _languageDetectedAt: new Date().toISOString(),
                },
              },
              { skipAutomationHooks: true }
            )
            .catch(() => {});
        }
        if (chat) {
          const prev = ((chat as any).customFields as Record<string, unknown>) || {};
          await storage
            .updateChat(chat.id, { customFields: { ...prev, languageDetected: lang } } as any)
            .catch(() => {});
        }
        if (contact?.id) {
          await storage
            .createActivityEvent({
              userId: workflow.userId,
              contactId: contact.id,
              conversationId: conversationId ?? null,
              eventType: "note",
              eventData: {
                kind: "language_detected",
                content: `Language detected: ${lang} (from inbound snippet)`,
                language: lang,
              },
              actorType: "system",
            })
            .catch(() => {});
        }
        executedActions.push({ type: "language_detected", value: lang });
        continue;
      }
      if (action.type === "update_lead_fields" && Array.isArray(action.fields) && contact?.id) {
        const fresh = await storage.getContact(contact.id);
        if (!fresh) continue;
        const cf = { ...((fresh.customFields as Record<string, unknown>) || {}) };
        let changed = false;
        if (action.fields.includes("languageDetected")) {
          if (typeof cf.languageDetected !== "string" || !cf.languageDetected) {
            const snippet = extractInboundSnippetForLanguage(triggerData, chat);
            cf.languageDetected = detectLanguageCodeFromText(snippet);
            cf._languageDetectedAt = new Date().toISOString();
            changed = true;
          }
        }
        if (changed) {
          await storage.updateContact(contact.id, { customFields: cf }, { skipAutomationHooks: true }).catch(() => {});
        }
        executedActions.push({ type: "lead_fields_updated", value: action.fields.map(String).join(",") });
        continue;
      }
      if (action.type === "create_or_update_lead") {
        // Inbound unified inbox already materializes contacts; nothing to create.
        continue;
      }
      if (action.type === "send_message_template" && typeof action.templateKey === "string" && action.templateKey) {
        const sent = await executeSendMessageTemplateAction({
          workflow,
          contact,
          conversationId,
          templateKey: action.templateKey,
          whatsappTemplateName:
            typeof action.whatsappTemplateName === "string" ? action.whatsappTemplateName : null,
          whatsappTemplateLanguage:
            typeof action.whatsappTemplateLanguage === "string" ? action.whatsappTemplateLanguage : null,
        });
        if (sent.ok) {
          sendOutcome = "sent";
          executedActions.push({ type: "message_template", value: action.templateKey });
        } else {
          sendOutcome = sent.outcome;
          // Nurture honesty: do not apply follow-up tags / stage moves after a failed or window-skipped send.
          await storage.logWorkflowExecution({
            workflowId: workflow.id,
            chatId: chat?.id ?? null,
            conversationId: conversationId ?? null,
            triggerData,
            actionsExecuted: executedActions,
            status: sent.outcome === "failed_provider" || sent.outcome === "failed_internal" ? "failed" : "partial",
            errorMessage: sent.detail || sent.outcome,
          });
          return {
            success: false,
            actionsExecuted: executedActions,
            blockedReason: sent.detail || sent.outcome,
            sendOutcome,
          };
        }
        continue;
      }
      if (action.type === "create_task") {
        if (!contact || contact.userId !== workflow.userId || typeof action.title !== "string") {
          throw new Error("Workflow task requires a workspace contact and title");
        }
        const created = await persistWorkflowTask(workflow, contact, action);
        if (created) executedActions.push(created);
        continue;
      }
      switch (action.type) {
        case "assign":
          if (action.value === "round_robin") {
            const teamMembers = await storage.getTeamMembers(workflow.userId);
            const activeMembers = teamMembers.filter(m => m.status === "active" && m.memberId);
            if (activeMembers.length > 0) {
              const randomIndex = Math.floor(Math.random() * activeMembers.length);
              const assignee = activeMembers[randomIndex];
              await dualWriteContact(
                contact,
                { assignedTo: assignee.memberId ?? null },
                chat,
                { assignedTo: assignee.memberId },
                { skipAutomationHooks: true, durableShopify: executionOptions.durableShopify }
              );
              executedActions.push({ type: "assign", value: assignee.memberId || "unassigned" });
            }
          } else if (action.value) {
            await dualWriteContact(
              contact,
              { assignedTo: action.value },
              chat,
              { assignedTo: action.value },
              { skipAutomationHooks: true, durableShopify: executionOptions.durableShopify }
            );
            executedActions.push(action);
          }
          break;
          
        case "tag":
          if (action.value) {
            await dualWriteContact(
              contact,
              { tag: action.value },
              chat,
              { tag: action.value },
              { skipAutomationHooks: true, durableShopify: executionOptions.durableShopify }
            );
            executedActions.push(action);
          }
          break;
          
        case "set_status":
          // status belongs on conversation in the unified inbox; legacy chat
          // also stores status so both are updated during the dual-write window.
          if (action.value) {
            await dualWriteConversation(conversationId, action.value, chat);
            executedActions.push(action);
          }
          break;
          
        case "set_pipeline":
          if (action.value) {
            await dualWriteContact(
              contact,
              { pipelineStage: action.value },
              chat,
              { pipelineStage: action.value },
              { skipAutomationHooks: true, durableShopify: executionOptions.durableShopify }
            );
            executedActions.push(action);
          }
          break;
          
        case "add_note":
          if (action.value) {
            // Read existing notes from the authoritative source
            const currentNotes = (contact ? contact.notes : chat?.notes) || "";
            const timestamp = new Date().toLocaleString();
            const newNote = currentNotes
              ? `${currentNotes}\n\n[${timestamp}] ${action.value}`
              : `[${timestamp}] ${action.value}`;
            await dualWriteContact(
              contact,
              { notes: newNote },
              chat,
              { notes: newNote },
              { skipAutomationHooks: true, durableShopify: executionOptions.durableShopify }
            );
            executedActions.push(action);
          }
          break;
          
        case "set_followup":
          if (action.value) {
            const days = parseInt(action.value) || 1;
            const followUpDate = new Date();
            followUpDate.setDate(followUpDate.getDate() + days);
            const followUp = `${days} day${days > 1 ? 's' : ''}`;
            await dualWriteContact(
              contact,
              { followUpDate, followUp },
              chat,
              { followUpDate, followUp },
              { skipAutomationHooks: true, durableShopify: executionOptions.durableShopify }
            );
            executedActions.push(action);
          }
          break;

        default: {
          const t = action?.type as string | undefined;
          if (t) {
            const aiBucket = isAiBrainWorkflowActionType(t);
            const safeBucket = isRuntimeSafeWorkflowActionType(t);
            console.log(
              JSON.stringify({
                tag: "[WorkflowAction]",
                event: safeBucket ? "not_implemented_runtime_safe" : aiBucket ? "not_implemented_ai_brain_action" : "unknown_action_type",
                actionType: t,
                workflowId: workflow.id,
                workflowName: workflow.name,
                userId: workflow.userId,
                requiresAIBrainWhenImplemented: aiBucket,
              })
            );
          }
          break;
        }
      }
    }
    
    await storage.incrementWorkflowExecution(workflow.id);
    await storage.logWorkflowExecution({
      workflowId: workflow.id,
      chatId: chat?.id ?? null,
      // Phase E Step 3: also log conversationId (unified inbox reference)
      conversationId: conversationId ?? null,
      triggerData,
      actionsExecuted: executedActions,
      status: "success",
    });
    
    return { success: true, actionsExecuted: executedActions, sendOutcome };
  } catch (error: any) {
    console.error("Workflow execution error:", error);
    await storage.logWorkflowExecution({
      workflowId: workflow.id,
      chatId: chat?.id ?? null,
      conversationId: conversationId ?? null,
      triggerData,
      actionsExecuted: executedActions,
      status: "failed",
      errorMessage: error.message,
    });
    return { success: false, actionsExecuted: executedActions, sendOutcome: "failed_internal" };
  }
}

export async function triggerNewChatWorkflows(
  userId: string,
  chat: Chat,
  contact?: Contact,
  conversationId?: string,
  inboundMessage?: string,
  suppressRgeIntro = false,
): Promise<void> {
  try {
    const limits = await subscriptionService.getUserLimits(userId);
    if (!limits?.workflowsEnabled) {
      console.log(`[Workflow] Skipping new_chat triggers — plan does not include automations for user ${userId}`);
      return;
    }
    const workflows = await storage.getActiveWorkflowsByTrigger(userId, "new_chat");
    for (const workflow of workflows) {
      if (isRgeNewLeadWorkflow(workflow) && fairHousingConcern(inboundMessage || "") &&
          conversationId && (await storage.getConversation(conversationId))?.channel === "whatsapp") continue;
      await executeWorkflowActions(
        suppressRgeIntro && isRgeNewLeadWorkflow(workflow) ? {
          ...workflow,
          actions: (workflow.actions as Array<{ type: string; templateKey?: string }>).filter((action) =>
            action.type !== "send_message_template" || action.templateKey !== "intro_fast_reply"),
        } : workflow,
        chat,
        { trigger: "new_chat", inboundText: inboundMessage ?? "" },
        contact,
        conversationId
      );
    }
  } catch (error) {
    console.error("Error triggering new chat workflows:", error);
  }
}

/** Shopify / Woo / Stripe commerce triggers (V1 — server-side trigger_type values). */
export async function triggerCommerceEventWorkflows(
  userId: string,
  triggerType: string,
  chat: Chat,
  contact?: Contact,
  conversationId?: string,
  triggerData?: Record<string, unknown>,
): Promise<void> {
  try {
    const limits = await subscriptionService.getUserLimits(userId);
    if (!limits?.workflowsEnabled) {
      console.log(
        `[Workflow] Skipping ${triggerType} — plan does not include automations for user ${userId}`,
      );
      return;
    }
    const workflows = await storage.getActiveWorkflowsByTrigger(userId, triggerType);
    console.log(
      JSON.stringify({
        tag: "[CommerceIngest]",
        event: "workflow_dispatch",
        userId,
        triggerType,
        workflowCount: workflows.length,
      }),
    );
    for (const workflow of workflows) {
      await executeWorkflowActions(
        workflow,
        chat,
        { trigger: triggerType, ...(triggerData || {}) },
        contact,
        conversationId,
      );
    }
  } catch (error) {
    console.error(`Error triggering ${triggerType} workflows:`, error);
  }
}

async function finalizeW3CalendlyWorkflowRun(
  workflow: Workflow,
  chat: Chat,
  conversationId: string | undefined,
  triggerData: Record<string, unknown>,
  executedActions: WorkflowAction[]
): Promise<void> {
  await storage.incrementWorkflowExecution(workflow.id);
  await storage.logWorkflowExecution({
    workflowId: workflow.id,
    chatId: chat.id,
    conversationId: conversationId ?? null,
    triggerData,
    actionsExecuted: executedActions,
    status: "success",
  });
}

/**
 * RGE W3 when agent Calendly integration is present: tag the lead and send schedule_showing
 * with connected integration URL (not concierge onboarding Calendly).
 */
async function executeW3CalendlyKeywordResponse(
  workflow: Workflow,
  chat: Chat,
  message: string,
  contact: Contact | undefined,
  conversationId: string | undefined
): Promise<void> {
  const denied = await blockGrowthEngineWorkflowIfNotEntitled(workflow, chat, conversationId, {
    trigger: "keyword",
    message,
    templateKey: "W3",
    path: "w3_calendly",
  });
  if (denied) {
    return;
  }

  if (isLegacyCalendlyWorkflowChat(chat.whatsappPhone)) {
    await finalizeW3CalendlyWorkflowRun(
      workflow,
      chat,
      conversationId,
      { trigger: "keyword", message, templateKey: "W3", w3CalendlyPromptSent: false, w3CalendlyReason: "legacy_calendly_chat" },
      [],
    );
    return;
  }

  await dualWriteContact(
    contact,
    { tag: "Appointment Requested" },
    chat,
    { tag: "Appointment Requested" },
  );

  if (contact?.id) {
    await storage
      .createActivityEvent({
        userId: workflow.userId,
        contactId: contact.id,
        conversationId: conversationId ?? null,
        eventType: "note",
        eventData: {
          kind: "tag_changed",
          title: "Appointment requested",
          content: "Customer asked for a showing",
          to: "Appointment Requested",
        },
        actorType: "system",
      })
      .catch(() => {});
  }

  const baseExecuted: WorkflowAction[] = [{ type: "tag", value: "Appointment Requested" }];

  if (!contact?.id || !conversationId) {
    await finalizeW3CalendlyWorkflowRun(
      workflow,
      chat,
      conversationId,
      { trigger: "keyword", message, templateKey: "W3", w3CalendlyPromptSent: false, w3CalendlyReason: "no_contact_or_conversation" },
      baseExecuted,
    );
    return;
  }

  const sent = await executeSendMessageTemplateAction({
    workflow,
    contact,
    conversationId,
    templateKey: "schedule_showing",
    chat,
    throttleW3Booking: true,
  });

  if (sent.ok && contact.id) {
    const fresh = await storage.getContact(contact.id);
    const prev = ((fresh?.customFields as Record<string, unknown> | null) || {}) as Record<string, unknown>;
    await storage
      .updateContact(
        contact.id,
        {
          customFields: {
            ...prev,
            _w3CalendlyAwaitBooking: {
              conversationId: conversationId ?? null,
              sentAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + 14 * 86400000).toISOString(),
            },
          },
        },
        { skipAutomationHooks: true },
      )
      .catch(() => {});
    if (conversationId) {
      // Scheduling link activity is logged by executeSendMessageTemplateAction.
    }
    baseExecuted.push({ type: "message_template", value: "schedule_showing" });
  }

  await finalizeW3CalendlyWorkflowRun(
    workflow,
    chat,
    conversationId,
    { trigger: "keyword", message, templateKey: "W3", w3CalendlyPromptSent: sent },
    baseExecuted,
  );
}

export async function triggerKeywordWorkflows(
  userId: string,
  chat: Chat,
  message: string,
  contact?: Contact,
  conversationId?: string
): Promise<void> {
  try {
    const limits = await subscriptionService.getUserLimits(userId);
    if (!limits?.workflowsEnabled) {
      return;
    }
    const calendlyBooking = await isUserCalendlyBookingConnected(userId);
    const calendlyIntegration = await storage.getIntegrationByUserAndType(userId, "calendly");
    const hasAgentCalendlyIntegration = !!calendlyIntegration?.isActive;
    let conversationChannel: string | undefined;
    if (conversationId) {
      const conv = await storage.getConversation(conversationId);
      conversationChannel = conv?.channel || undefined;
    }
    const sysCalendlyInbound = /^(Booked:|Rescheduled to|Booking canceled\b)/i.test((message || "").trim());

    const workflows = await storage.getActiveWorkflowsByTrigger(userId, "keyword");
    for (const workflow of workflows) {
      const templateKey = (workflow.triggerConditions as { templateKey?: string } | undefined)?.templateKey;
      if (isRgeBuyerQualificationWorkflow(workflow)) continue;
      if (conversationChannel === "whatsapp" && templateKey !== "W7" && isGrowthEngineWorkflow(workflow) &&
          fairHousingConcern(message)) continue;
      if (templateKey === "W3" && (sysCalendlyInbound || conversationChannel === "calendly")) {
        continue;
      }
      const conditions = workflow.triggerConditions as WorkflowCondition;
      const keywords = conditions?.keywords || [];
      const messageLower = message.toLowerCase();
      
      const keywordMatched = keywords.some(keyword => 
        messageLower.includes(keyword.toLowerCase())
      );
      
      if (keywordMatched) {
        // Booking keywords such as "call" can also appear in personal WhatsApp chats.
        if (templateKey === "W3" && conversationChannel === "whatsapp" && isGrowthEngineWorkflow(workflow) &&
            (!contact || contact.userId !== userId || !(await isRgeContactEligible(contact)))) continue;
        if (templateKey === "W3" && (calendlyBooking || hasAgentCalendlyIntegration)) {
          await executeW3CalendlyKeywordResponse(workflow, chat, message, contact, conversationId);
        } else {
          await executeWorkflowActions(workflow, chat, { 
            trigger: "keyword", 
            message,
            matchedKeywords: keywords.filter(k => messageLower.includes(k.toLowerCase()))
          }, contact, conversationId);
        }
      }
    }
  } catch (error) {
    console.error("Error triggering keyword workflows:", error);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// W2 Buyer Readiness / Financial Qualification Engine
// ─────────────────────────────────────────────────────────────────────────────

const LEAD_SCORE_LOG = "[LeadScore]";

function logLeadScore(event: string, payload: Record<string, unknown>): void {
  console.warn(LEAD_SCORE_LOG, event, payload);
}

function leadScoreBucket(score: number): "hot" | "warm" | "mild" | "cold" {
  if (score >= 80) return "hot";
  if (score >= 50) return "warm";
  if (score >= 20) return "mild";
  return "cold";
}

function tagForLeadScore(score: number): string | null {
  const bucket = bucketFromNumericScore(score);
  return systemTagForQualification(bucket, score);
}

const SHOWING_REQUEST_RE =
  /\b(see|view|visit|tour|walk through|walkthrough)\s+(the|a|this|your|that|my)?\s*(house|home|property|place|listing|unit|condo|townhouse|apt|apartment)\b/i;
const SHOW_ME_INVENTORY_RE =
  /\bshow\s+me\b[^.?!]{0,100}\b(homes?|houses?|properties|listings?|condos?|townhouses?|sfh)\b/i;
const SHOWING_INTENT_RE = /\b(i'?d like|i would like|want|love|like) to (see|view|visit|tour)\b/i;
const ACTIVE_BUY_SEARCH_RE =
  /\b(show\s+me|looking\s+for|find\s+me)\b[^.?!]{0,100}\b(homes?|houses?|properties|listings?)\b/i;
const BUY_SALE_MSG_RE = /\b(homes?\s+for\s+sale|houses?\s+for\s+sale|for\s+sale)\b/i;
const SPECIFIC_DATE_RE =
  /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|next week|this week|this weekend)\b|\bon\s+(mon|tues?|wed|thur?s?|fri|sat|sun)/i;

function splitKeywords(raw: string): string[] {
  return raw.split(",").map(k => k.trim().toLowerCase()).filter(Boolean);
}

function matchesAny(text: string, keywords: string[]): boolean {
  return keywords.some(k => text.includes(k));
}

interface W2Result {
  scoreAdjustment: number;
  qualificationQuestion: string | null;
  fieldUpdates: Record<string, any>;
  signalsDetected: string[];
}

export async function runW2QualificationEngine(
  userId: string,
  chat: Chat,
  message: string,
  contact: Contact | undefined,
  context: { conversationId: string; messageId: string; chatbotOwnsReply: boolean; suppressQualificationQuestion?: boolean },
): Promise<W2Result> {
  const skipped = { scoreAdjustment: 0, qualificationQuestion: null, fieldUpdates: {}, signalsDetected: [] };
  if (!message.trim() || !contact || contact.userId !== userId || chat.userId !== userId ||
      (fairHousingConcern(message) || flyerShowingReference(message))) return skipped;
  const access = await evaluateGrowthEngineAccess(userId, { readOnly: true });
  if (!access.ok) return skipped;
  // Older installs have a W2 workflow row. Newer installs run the same engine without one.
  const installed = (await storage.getWorkflows(userId)).filter(isRgeBuyerQualificationWorkflow);
  const workflow = installed.find((row) => row.isActive);
  if (installed.length && !workflow) return skipped;
  if (!(await isInventoryContactEligible(contact, contact.buyerPreferenceProfile))) return skipped;
  const prefs = await getTemplatePreferences(userId);
  const def = {
    financialKeywords: "pre approved, preapproved, mortgage, lender, financing, loan, down payment, credit score, cash buyer, cash, fha, va, conventional",
    budgetKeywords: "budget, price range, max price, up to, around, afford, under, over, million",
    timelineKeywords: "asap, immediately, this month, next month, 30 days, 60 days, 90 days, 3 months, soon, just browsing, researching",
    bookingKeywords: "tour, showing, visit, schedule, appointment, call, see property, viewing",
    buyerKeywords: "buy, purchase, looking for, apartment, house, condo",
    askFinancingFollowUp: true,
    askBudgetFollowUp: true,
    askTimelineFollowUp: true,
    limitOneQuestion: true,
    financingQuestion: "Are you already working with a lender, or would you like me to connect you with one?",
    budgetQuestion: "Do you have a budget or price range in mind?",
    timelineQuestion: "Are you planning to move soon, or are you still exploring options?",
    lenderQuestion: "If helpful, I can also connect you with a lender for pre-approval guidance.",
  };

  const language = getW2QualificationLanguage(message);
  const get = (field: keyof typeof def) => prefs[`W2_${field}`] !== undefined ? prefs[`W2_${field}`] : def[field];
  const getQuestion = (field: "financingQuestion" | "budgetQuestion" | "timelineQuestion") => {
    const configured = get(field);
    return configured === def[field] ? language?.questions[field] ?? configured : configured;
  };

  const msgLower = message.toLowerCase();
  const financialKw = splitKeywords(get("financialKeywords"));
  const budgetKw = splitKeywords(get("budgetKeywords"));
  const timelineKw = splitKeywords(get("timelineKeywords"));
  const bookingKw = splitKeywords(get("bookingKeywords"));
  const buyerKw = splitKeywords(get("buyerKeywords"));

  const signals: string[] = [];
  let score = 0;
  const fieldUpdates: Record<string, any> = {};
  // Phase B: read signal state from contact.customFields if available (unified inbox),
  // falling back to chat.customFields for backwards compatibility.
  // Note: customFields is not in the Chat Drizzle type (it's a DB-only column added
  // via push migration) so we read it via (chat as any).customFields.
  const existingCustomFields = contact
    ? ((contact.customFields as Record<string, any>) || {})
    : (((chat as any).customFields as Record<string, any>) || {});

  // Lead type detection
  const isBuyer = language ? language.buyer.test(message) ||
    (prefs.W2_buyerKeywords !== undefined && matchesAny(msgLower, buyerKw)) : matchesAny(msgLower, buyerKw);
  if (isBuyer && !existingCustomFields.leadType) {
    fieldUpdates.leadType = "Buyer";
  }

  // Financial / pre-approval signals
  const isPreApproved = /pre.?approv|already approv|pre.?approval (letter|in hand)/i.test(message) || language?.preApproved.test(message);
  const isCashBuyer = /cash buyer|paying cash|all cash|no mortgage/i.test(message) || language?.cash.test(message);
  const hasExplicitLender =
    language?.lender.test(message) ||
    /\b(working with (a |my )?lender|have (a |my )?lender|my lender|spoke with (a |my )?lender|talked to (a |my )?lender|financing (is |already )?(arranged|set up|in place)|already have (a |my )?(lender|financing))\b/i.test(
      message,
    );
  const isDepositMention = /\b(deposit|down payment|earnest money)\b/i.test(message);
  const isFinancingDiscussion =
    isDepositMention || language?.financing.test(message) ||
    /\b(mortgage|loan|financ(e|ing))\b/i.test(message) ||
    (matchesAny(msgLower, financialKw) && !hasExplicitLender && !isPreApproved && !isCashBuyer);
  const isBrowsing = /just browsing|only browsing|still researching|not ready|not sure yet/i.test(message) || language?.browsing.test(message);

  if (isPreApproved) {
    signals.push("PREAPPROVED_YES");
    score += 30;
    fieldUpdates.preApproved = "yes";
    fieldUpdates.financingType = "mortgage";
  } else if (isCashBuyer) {
    signals.push("CASH_BUYER");
    score += 40;
    fieldUpdates.preApproved = "yes";
    fieldUpdates.financingType = "cash";
  } else if (hasExplicitLender) {
    signals.push("WORKING_WITH_LENDER");
    score += 20;
    fieldUpdates.lenderConnected = "yes";
    fieldUpdates.financingType = "mortgage";
  } else if (isFinancingDiscussion) {
    signals.push("FINANCING_DISCUSSION");
    score += 5;
    if (!existingCustomFields.financingType) fieldUpdates.financingType = "unknown";
  }

  // Budget detection
  const budgetMatch = findW2BudgetAmount(message, language);
  if (budgetMatch) {
    signals.push("BUDGET_MENTIONED");
    score += 20;
    fieldUpdates.budgetRange = budgetMatch;
  } else if (language?.budget.test(message) || matchesAny(msgLower, budgetKw)) {
    signals.push("BUDGET_KEYWORD");
    score += 10;
  }

  // Timeline detection
  const isAsap = /asap|immediately|right away|this month|next month|30 days|in a month/i.test(message) || language?.soon.test(message);
  const is60to90 = /60 days|90 days|3 months|few months/i.test(message) || language?.later.test(message);
  if (isAsap) {
    signals.push("TIMELINE_30_DAYS_OR_LESS");
    score += 30;
    fieldUpdates.timeline = "asap";
  } else if (is60to90) {
    signals.push("TIMELINE_60_TO_90_DAYS");
    score += 15;
    fieldUpdates.timeline = "60-90d";
  } else if (isBrowsing) {
    signals.push("JUST_BROWSING");
    score += 5;
    fieldUpdates.timeline = "browsing";
  } else if (matchesAny(msgLower, timelineKw)) {
    signals.push("TIMELINE_KEYWORD");
    score += 8;
  }

  // Booking / showing / high-intent scheduling
  const keywordBookingIntent = matchesAny(msgLower, bookingKw);
  const showingRequest =
    language?.showing.test(message) ||
    SHOWING_REQUEST_RE.test(message) ||
    SHOWING_INTENT_RE.test(message) ||
    SHOW_ME_INVENTORY_RE.test(message);
  const hasBookingIntent = keywordBookingIntent || showingRequest;
  const hasSpecificDate = SPECIFIC_DATE_RE.test(message);
  const activeBuySearch =
    ACTIVE_BUY_SEARCH_RE.test(message) &&
    BUY_SALE_MSG_RE.test(message) &&
    !!budgetMatch;

  if (hasBookingIntent) {
    signals.push(showingRequest ? "SHOWING_REQUEST" : "BOOKING_INTENT");
    score += showingRequest ? 38 : 32;
    fieldUpdates.appointmentIntent = showingRequest ? "showing_requested" : "booking_requested";
    logLeadScore("signal_detected", {
      userId,
      contactId: contact?.id,
      signal: showingRequest ? "SHOWING_REQUEST" : "BOOKING_INTENT",
      messagePreview: message.slice(0, 120),
    });
  }

  if (hasSpecificDate && hasBookingIntent) {
    signals.push("SPECIFIC_DATE_INTENT");
    score += 18;
    fieldUpdates.requestedWhen = message.match(SPECIFIC_DATE_RE)?.[0]?.trim() || "specific_date";
    logLeadScore("signal_detected", {
      userId,
      contactId: contact?.id,
      signal: "SPECIFIC_DATE_INTENT",
    });
  }

  const hadPriorEngagement =
    !!existingCustomFields.lastW2InboundAt ||
    (Array.isArray(existingCustomFields.lastW2Signals) && existingCustomFields.lastW2Signals.length > 0);
  if (hadPriorEngagement && message.trim().length > 8) {
    signals.push("REPEAT_ENGAGEMENT");
    score += 10;
    logLeadScore("signal_detected", {
      userId,
      contactId: contact?.id,
      signal: "REPEAT_ENGAGEMENT",
    });
  }

  if (activeBuySearch) {
    signals.push("ACTIVE_BUY_SEARCH");
    score += 25;
    fieldUpdates.leadType = fieldUpdates.leadType || "Buyer";
    logLeadScore("signal_detected", {
      userId,
      contactId: contact?.id,
      signal: "ACTIVE_BUY_SEARCH",
      messagePreview: message.slice(0, 120),
    });
  }

  const bookingHeavy = signals.some((s) =>
    ["SHOWING_REQUEST", "BOOKING_INTENT", "SPECIFIC_DATE_INTENT", "ACTIVE_BUY_SEARCH"].includes(s),
  );
  score = Math.min(score, bookingHeavy ? 75 : 60);

  // Apply field updates — dual-write to contact.customFields (unified inbox) and
  // chat.customFields (legacy, kept during transition window).
  if (Object.keys(fieldUpdates).length > 0) {
    const merged = { ...existingCustomFields, ...fieldUpdates };
    try {
      if (contact) {
        await storage.updateContact(contact.id, { customFields: merged }, { skipAutomationHooks: true }).catch(() => {});
      }
      await storage.updateChat(chat.id, { customFields: merged } as any).catch(() => {});
    } catch (e) {
      // non-critical — continue
    }
  }

  // Qualification follow-up logic — only for buyers with missing info
  let qualificationQuestion: string | null = null;
  const cf = { ...existingCustomFields, ...fieldUpdates };
  const isQualifiedLead = isBuyer || existingCustomFields.leadType === "Buyer";
  // Phase D guard: prefer contact pipeline/tag (unified inbox); fall back to chat.
  const alreadyUnqualified = contact
    ? (contact.pipelineStage === "Unqualified" || contact.tag === "Do Not Contact")
    : (chat.pipelineStage === "Unqualified" || chat.tag === "Do Not Contact");

  if (isQualifiedLead && !alreadyUnqualified && !hasBookingIntent && !context.chatbotOwnsReply && !context.suppressQualificationQuestion &&
      (isBuyer || signals.some((signal) => signal !== "REPEAT_ENGAGEMENT"))) {
    const lastAsked = existingCustomFields._lastQualificationAskedAt;
    const twelveHoursAgo = Date.now() - 12 * 60 * 60 * 1000;
    const cooldownOk = !lastAsked || new Date(lastAsked).getTime() < twelveHoursAgo;

    if (cooldownOk) {
      const askFinancing = get("askFinancingFollowUp") !== false;
      const askBudget = get("askBudgetFollowUp") !== false;
      const askTimeline = get("askTimelineFollowUp") !== false;
      const limitOne = get("limitOneQuestion") !== false;

      const missingFinancing =
        !cf.preApproved && !cf.financingType && !isPreApproved && !isCashBuyer && !hasExplicitLender;
      const missingBudget = !cf.budgetRange && !budgetMatch;
      const missingTimeline = !cf.timeline && !isAsap && !is60to90 && !isBrowsing;

      if (askFinancing && missingFinancing) {
        qualificationQuestion = getQuestion("financingQuestion");
      } else if (askBudget && missingBudget && (!limitOne || !missingFinancing || !askFinancing)) {
        qualificationQuestion = getQuestion("budgetQuestion");
      } else if (askTimeline && missingTimeline && (!limitOne || ((!missingFinancing || !askFinancing) && (!missingBudget || !askBudget)))) {
        qualificationQuestion = getQuestion("timelineQuestion");
      }

      if (qualificationQuestion) {
        const cfWithTimestamp = { ...cf, _lastQualificationAskedAt: new Date().toISOString() };
        try {
          if (contact) {
            await storage.updateContact(contact.id, { customFields: cfWithTimestamp }, { skipAutomationHooks: true }).catch(() => {});
          }
          await storage.updateChat(chat.id, { customFields: cfWithTimestamp } as any).catch(() => {});
        } catch (e) { /* non-critical */ }
      }
    }
  }

  // Cumulative CRM score on `contacts.lead_score` (0–100) + Copilot-facing custom field mirrors.
  if (contact?.id && (score > 0 || signals.length > 0)) {
    try {
      const fresh = await storage.getContact(contact.id);
      if (fresh) {
        const prevLead =
          typeof fresh.leadScore === "number" && Number.isFinite(fresh.leadScore) ? fresh.leadScore : 0;
        let nextLead = Math.min(100, Math.max(0, prevLead + score));

        if (activeBuySearch && !isBrowsing) {
          nextLead = Math.max(nextLead, 80);
        }

        if (bookingHeavy && !isBrowsing && nextLead < 60) {
          nextLead = 60;
        }

        if (hasVerifiedShowingQualification(fresh.sourceDetails)) nextLead = Math.max(nextLead, VERIFIED_SHOWING_SCORE_FLOOR);
        const bucketBefore = leadScoreBucket(prevLead);
        const bucketAfter = leadScoreBucket(nextLead);
        const cfPrev = (fresh.customFields as Record<string, unknown>) || {};

        logLeadScore("score_before", {
          userId,
          contactId: contact.id,
          score: prevLead,
          bucket: bucketBefore,
        });
        logLeadScore("score_after", {
          userId,
          contactId: contact.id,
          score: nextLead,
          bucket: bucketAfter,
          delta: nextLead - prevLead,
          signals,
        });

        const tagSuggestion = tagForLeadScore(nextLead);
        const unifiedBucket = bucketFromNumericScore(nextLead);
        const tagUpdate =
          tagSuggestion && !hasManualLeadTag(fresh.sourceDetails) &&
          (await storage.getAiSettings(userId))?.autoTaggingEnabled !== false &&
          fresh.tag !== "Do Not Contact" &&
          fresh.tag !== "Appointment Requested" &&
          fresh.tag !== "Appointment Booked" &&
          (unifiedBucket === "hot" ||
            unifiedBucket === "warm" ||
            unifiedBucket === "unqualified" ||
            (bucketBefore !== bucketAfter && bucketAfter === "cold"))
            ? { tag: tagSuggestion }
            : {};

        if (bucketBefore !== bucketAfter) {
          logLeadScore("qualification_changed", {
            userId,
            contactId: contact.id,
            from: bucketBefore,
            to: bucketAfter,
            score: nextLead,
          });
        }

        await storage
          .updateContact(
            contact.id,
            {
              leadScore: nextLead,
              ...tagUpdate,
              customFields: {
                ...cfPrev,
                ...fieldUpdates,
                leadScore: nextLead,
                lastW2InboundAt: new Date().toISOString(),
                lastW2Signals: signals,
                ...(signals.length ? { lastScoreReasons: signals.join(", ") } : {}),
              },
            },
            { skipAutomationHooks: true },
          )
          .catch(() => {});

        if (bucketBefore !== bucketAfter || score > 0) {
          const activityCopy = formatScoreActivityEvent({
            previousScore: prevLead,
            newScore: nextLead,
            bucketBefore,
            bucketAfter,
            signals,
          });
          await storage
            .createActivityEvent({
              userId,
              contactId: contact.id,
              conversationId: undefined,
              eventType: "note",
              eventData: {
                kind: bucketBefore !== bucketAfter ? "qualification_changed" : "lead_score_changed",
                title: activityCopy.title,
                previousScore: prevLead,
                newScore: nextLead,
                bucketBefore,
                bucketAfter,
                content: activityCopy.detail,
              },
              actorType: "system",
            })
            .catch(() => {});
        }

        void import("./automationEventDispatcher").then(({ dispatchAiScoreChanged }) =>
          dispatchAiScoreChanged({
            userId,
            contactId: contact.id,
            score: nextLead,
            bucket: bucketAfter,
          }),
        );
      }
    } catch {
      /* non-critical */
    }
  }

  if (contact?.id && message.trim().length >= 12) {
    const { scheduleBuyerPreferenceExtraction } = await import("./buyerPreferenceService");
    scheduleBuyerPreferenceExtraction({
      userId,
      contactId: contact.id,
      inboundText: message,
      conversationId: context.conversationId,
      messageId: context.messageId,
      w2FieldUpdates: fieldUpdates,
      triggerSource: "workflowEngine:runW2QualificationEngine",
    });
  } else if (contact?.id) {
    const { debugLogBuyerPreference } = await import("./buyerPreferenceService");
    debugLogBuyerPreference("extraction_skipped", {
      contactId: contact.id,
      userId,
      triggerSource: "workflowEngine:runW2QualificationEngine",
      reason: "w2_message_too_short",
      textLen: message.trim().length,
    });
  }

  if (workflow) {
    await storage.recordW2InboundExecution({
      workflowId: workflow.id,
      chatId: chat.id,
      conversationId: context.conversationId,
      messageId: context.messageId,
      signals,
    }).catch((error) => console.error("[W2] Could not record workflow execution", { workflowId: workflow.id, error }));
  }

  return { scoreAdjustment: score, qualificationQuestion, fieldUpdates, signalsDetected: signals };
}

interface ServiceConfig {
  type: string;
  name: string;
  enabled: boolean;
  keywords: string;
  offerMessage: string;
  routingType: "contact_info" | "link" | "task";
  partnerName: string;
  contact: string;
  link: string;
  tags: string[];
}

export interface ServiceRoutingResult {
  offerMessage: string | null;
  routingMessage: string | null;
  taskNote: string | null;
  tagsToApply: string[];
  serviceType: string | null;
}

async function getServiceRoutingConfig(userId: string): Promise<ServiceConfig[]> {
  try {
    const data = await storage.getUserTemplateDataByKey(
      userId, "realtor-growth-engine", "routing_config", "realtor_service_routing"
    );
    const services = (data?.definition as any)?.services;
    return Array.isArray(services) ? services : [];
  } catch {
    return [];
  }
}

const CONFIRM_PATTERNS = /\b(yes|yeah|yep|sure|ok|okay|please|definitely|absolutely|sounds good|go ahead|do it|connect me|yes please|i would|i'd like)\b/i;
const DECLINE_PATTERNS = /\b(no|nope|not now|no thanks|don't|dont|maybe later|not interested|pass|not yet)\b/i;

export async function runServiceRoutingEngine(
  userId: string,
  chat: Chat,
  message: string,
  contact?: Contact
): Promise<ServiceRoutingResult> {
  const empty: ServiceRoutingResult = { offerMessage: null, routingMessage: null, taskNote: null, tagsToApply: [], serviceType: null };

  try {
    const services = await getServiceRoutingConfig(userId);
    const enabledServices = services.filter(s => s.enabled && s.keywords?.trim());
    if (enabledServices.length === 0) return empty;

    // Phase D guard: prefer contact pipeline/tag; fall back to chat.
    const alreadyUnqualified = contact
      ? (contact.pipelineStage === "Unqualified" || contact.tag === "Do Not Contact")
      : (chat.pipelineStage === "Unqualified" || chat.tag === "Do Not Contact");
    if (alreadyUnqualified) return empty;

    // Phase B: read signal state from contact.customFields if available.
    const cf = contact
      ? ((contact.customFields as Record<string, any>) || {})
      : (((chat as any).customFields as Record<string, any>) || {});
    const msgLower = message.toLowerCase();
    const now = Date.now();
    const twentyFourHoursMs = 24 * 60 * 60 * 1000;

    // Check if there's a pending offer awaiting confirmation
    const pending = cf._pendingServiceOffer as { type: string; timestamp: number } | undefined;
    if (pending && (now - pending.timestamp) < twentyFourHoursMs) {
      const svc = enabledServices.find(s => s.type === pending.type);
      if (svc) {
        if (CONFIRM_PATTERNS.test(message)) {
          // Execute routing
          let routingMessage: string | null = null;
          let taskNote: string | null = null;

          if (svc.routingType === "contact_info" && svc.contact) {
            const name = svc.partnerName ? `${svc.partnerName}: ` : "";
            routingMessage = `Here are the details: ${name}${svc.contact}`;
          } else if (svc.routingType === "link" && svc.link) {
            const name = svc.partnerName ? `with ${svc.partnerName} ` : "";
            routingMessage = `You can book ${name}here: ${svc.link}`;
          } else {
            // "task" — internal note + optional contact/link if available
            const name = svc.partnerName || svc.name;
            const details = [svc.contact, svc.link].filter(Boolean).join(" | ");
            taskNote = `Connect lead with ${name}${details ? ` (${details})` : ""}`;
            routingMessage = svc.contact
              ? `Here are the details: ${svc.partnerName ? svc.partnerName + ": " : ""}${svc.contact}${svc.link ? " | Book: " + svc.link : ""}`
              : null;
          }

          // Clear pending offer and record execution — dual-write
          const cfAfterRoute = {
            ...cf,
            _pendingServiceOffer: null,
            [`_serviceRouted_${svc.type}`]: new Date().toISOString(),
          };
          try {
            if (contact) {
              await storage.updateContact(contact.id, { customFields: cfAfterRoute }, { skipAutomationHooks: true }).catch(() => {});
            }
            await storage.updateChat(chat.id, { customFields: cfAfterRoute } as any).catch(() => {});
          } catch { /* non-critical */ }

          return { offerMessage: null, routingMessage, taskNote, tagsToApply: svc.tags || [], serviceType: svc.type };
        }

        if (DECLINE_PATTERNS.test(message)) {
          // Clear the pending offer — dual-write
          const cfDeclined = { ...cf, _pendingServiceOffer: null };
          try {
            if (contact) {
              await storage.updateContact(contact.id, { customFields: cfDeclined }, { skipAutomationHooks: true }).catch(() => {});
            }
            await storage.updateChat(chat.id, { customFields: cfDeclined } as any).catch(() => {});
          } catch { /* non-critical */ }
        }

        return empty;
      }
    }

    // No pending offer — check for service intent in this message
    for (const svc of enabledServices) {
      const kws = svc.keywords.split(",").map((k: string) => k.trim().toLowerCase()).filter(Boolean);
      const detected = kws.some((kw: string) => msgLower.includes(kw));
      if (!detected) continue;

      // Check 24h cooldown per service
      const lastOffered = cf[`_serviceOffered_${svc.type}`];
      if (lastOffered && (now - new Date(lastOffered).getTime()) < twentyFourHoursMs) continue;

      // Already routed?
      const lastRouted = cf[`_serviceRouted_${svc.type}`];
      if (lastRouted && (now - new Date(lastRouted).getTime()) < twentyFourHoursMs) continue;

      // Set pending offer — dual-write
      const cfWithOffer = {
        ...cf,
        _pendingServiceOffer: { type: svc.type, timestamp: now },
        [`_serviceOffered_${svc.type}`]: new Date().toISOString(),
      };
      try {
        if (contact) {
          await storage.updateContact(contact.id, { customFields: cfWithOffer }, { skipAutomationHooks: true }).catch(() => {});
        }
        await storage.updateChat(chat.id, { customFields: cfWithOffer } as any).catch(() => {});
      } catch { /* non-critical */ }

      return { offerMessage: svc.offerMessage, routingMessage: null, taskNote: null, tagsToApply: [], serviceType: svc.type };
    }

    return empty;
  } catch (error) {
    console.error("[ServiceRoutingEngine] Error:", error);
    return empty;
  }
}

export async function triggerPipelineChangeWorkflows(
  userId: string,
  chat: Chat | null,
  oldStage: string,
  newStage: string,
  contact?: Contact,
  conversationId?: string
): Promise<void> {
  try {
    const limits = await subscriptionService.getUserLimits(userId);
    if (!limits?.workflowsEnabled) {
      return;
    }
    const workflows = await storage.getActiveWorkflowsByTrigger(userId, "pipeline_change");
    for (const workflow of workflows) {
      const conditions = workflow.triggerConditions as WorkflowCondition;
      const targetStage = conditions?.stage;
      const matches =
        !targetStage ||
        targetStage === "any" ||
        targetStage.trim() === "" ||
        targetStage === newStage;
      if (!matches) continue;

      console.log(
        JSON.stringify({
          tag: "[WorkflowTrigger]",
          trigger: "pipeline_change",
          workflowId: workflow.id,
          workflowName: workflow.name,
          oldStage,
          newStage,
        })
      );
      await executeWorkflowActions(
        workflow,
        chat,
        {
          trigger: "pipeline_change",
          oldStage,
          newStage,
        },
        contact,
        conversationId
      );
    }
  } catch (error) {
    console.error("Error triggering pipeline change workflows:", error);
  }
}

export async function triggerTagChangeWorkflows(
  userId: string,
  chat: Chat | null,
  oldTag: string,
  newTag: string,
  contact?: Contact,
  conversationId?: string
): Promise<void> {
  try {
    const limits = await subscriptionService.getUserLimits(userId);
    if (!limits?.workflowsEnabled) {
      return;
    }
    const workflows = await storage.getActiveWorkflowsByTrigger(userId, "tag_change");
    for (const workflow of workflows) {
      const conditions = workflow.triggerConditions as WorkflowCondition;
      const targetTags = conditions?.tags || [];

      if (targetTags.length === 0 || targetTags.includes(newTag)) {
        console.log(
          JSON.stringify({
            tag: "[WorkflowTrigger]",
            trigger: "tag_change",
            workflowId: workflow.id,
            workflowName: workflow.name,
            newTag,
          })
        );
        await executeWorkflowActions(workflow, chat, {
          trigger: "tag_change",
          oldTag,
          newTag,
        }, contact, conversationId);
      }
    }
  } catch (error) {
    console.error("Error triggering tag change workflows:", error);
  }
}
