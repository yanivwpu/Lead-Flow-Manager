import { registerAgentNetworkRoutes } from "./agentNetworkRoutes";
import type { Express } from "express";
import { storage } from "./storage";
import { requireAuth } from "./auth";
import { sendRealtorOnboardingEmail } from "./email";
import { subscriptionService } from "./subscriptionService";
import { z } from "zod";
import {
  RGE_TEMPLATE_ONBOARDING_PATH,
} from "@shared/rgePaths";
import { isUserCalendlyBookingConnected } from "./calendlyBookingConnected";
import { evaluateGrowthEngineAccess } from "./growthEngineEntitlements";
import { isUserWhatsAppConnectedForActivation } from "./whatsappService";
import {
  onGrowthEngineSubmissionRecorded,
  onGrowthEngineInstallSuccess,
  resolveConciergeBookingUrlForUser,
  buildGrowthEngineOnboardingEmailContext,
  parseGrowthEngineSessionBookingMeta,
  RGE_TEMPLATE_ID as GE_RGE_TEMPLATE_ID,
} from "./growthEngineSetupService";
import { getRgeOnboardingProgress, saveRgeOnboardingProgress } from "./rgeOnboardingProgress";
import {
  provisionGrowthEngine,
  reconcileGrowthEngineEntitlement,
  ensureAdminOverrideGrowthEngineEntitlement,
  shouldAutoGrantGrowthEngineViaAdminOverride,
} from "./growthEngineProvisioning";

const TEMPLATE_ID = "realtor-growth-engine";

type GrowthEngineInstallDependencies = {
  getUser: typeof storage.getUser;
  getTemplateEntitlement: typeof storage.getTemplateEntitlement;
  evaluateAccess: typeof evaluateGrowthEngineAccess;
  reconcileEntitlement: typeof reconcileGrowthEngineEntitlement;
  provision: typeof provisionGrowthEngine;
};

const defaultGrowthEngineInstallDependencies: GrowthEngineInstallDependencies = {
  getUser: storage.getUser.bind(storage),
  getTemplateEntitlement: storage.getTemplateEntitlement.bind(storage),
  evaluateAccess: evaluateGrowthEngineAccess,
  reconcileEntitlement: reconcileGrowthEngineEntitlement,
  provision: provisionGrowthEngine,
};

type Access = Awaited<ReturnType<typeof evaluateGrowthEngineAccess>>;

// A normal plan lapse retains the existing paused view. Explicit denial takes precedence.
function blocksStoredEntitlement(access: Access): access is Extract<Access, { ok: false }> & {
  reason: "admin_override_disabled" | "limits_unavailable";
} {
  return !access.ok && (access.reason === "admin_override_disabled" || access.reason === "limits_unavailable");
}

/** Exported for a route-level regression test; production uses the defaults above. */
export function createGrowthEngineInstallHandler(
  deps: GrowthEngineInstallDependencies = defaultGrowthEngineInstallDependencies,
) {
  return async (req: any, res: any) => {
    try {
      const userId = req.user.id;
      const user = await deps.getUser(userId);
      if (!user) return res.status(404).json({ error: "User not found" });

      // Reconciliation can write an entitlement. Check the override before any repair.
      const ge = await deps.evaluateAccess(userId);
      if (blocksStoredEntitlement(ge)) {
        return res.status(403).json({ error: ge.message, code: ge.reason });
      }
      const reconciled = await deps.reconcileEntitlement(userId);
      const existing = reconciled.entitlement ?? (await deps.getTemplateEntitlement(userId, TEMPLATE_ID));

      if (!ge.ok) {
        if (existing && existing.status !== "locked") {
          return res.json({
            success: true,
            alreadyInstalled: true,
            entitlementStatus: existing.status,
            onboardingComplete: Boolean(existing.onboardingSubmittedAt),
          });
        }
        return res.status(403).json({
          error: ge.message,
          code: "growth_engine_pro_required",
          reason: ge.reason,
          hasPro: ge.hasProTier,
          workflowsEnabled: ge.workflowsEnabled,
        });
      }

      if (existing?.status === "installed" || existing?.status === "submitted") {
        return res.json({
          success: true,
          alreadyInstalled: true,
          entitlementStatus: existing.status,
          onboardingComplete: Boolean(existing.onboardingSubmittedAt),
        });
      }

      // provisionGrowthEngine is idempotent and completes records that may be
      // missing because a prior request stopped after writing the entitlement.
      const result = await deps.provision(userId, { source: "pro_included" });
      return res.json({
        success: true,
        includedWithPro: true,
        alreadyInstalled: !result.entitlementCreated && !result.installCreated && !result.progressInitialized,
        entitlementStatus: result.entitlement.status,
        onboardingComplete: Boolean(result.entitlement.onboardingSubmittedAt),
        redirectTo: RGE_TEMPLATE_ONBOARDING_PATH,
      });
    } catch (error: any) {
      console.error("[Template] Growth Engine install error:", error);
      return res.status(500).json({ error: "Failed to install Growth Engine", code: "growth_engine_install_failed" });
    }
  };
}

function buildRgeSubscriptionPayload(ge: Access) {
  const limits = ge.ok ? ge.limits : ge.limits;
  const hasPro = ge.ok
    ? ge.limits.plan === "pro"
    : ge.hasProTier;
  const hasAI = ge.ok ? !!ge.limits.hasAIBrainAddon : ge.hasAIBrainAddon;
  return {
    hasPro,
    hasAI,
    active: ge.ok,
    growthEngineEligible: limits?.growthEngineEligible ?? ge.ok,
    accessOk: ge.ok,
    denialReason: ge.ok ? null : ge.reason,
    templateAccessGranted:
      ge.ok && limits ? shouldAutoGrantGrowthEngineViaAdminOverride(limits) : false,
  };
}

export function registerTemplateRoutes(app: Express) {
  registerAgentNetworkRoutes(app);
  app.get("/api/templates/realtor-growth-engine/check-subscription", requireAuth, async (req, res) => {
    try {
      const userId = (req.user as any).id;
      const user = await storage.getUser(userId);
      if (!user) return res.status(404).json({ error: "User not found" });

      const ge = await evaluateGrowthEngineAccess(userId);
      const plan = ge.ok ? ge.limits.plan : (await subscriptionService.getUserLimits(userId))?.plan || "free";
      const subscription = buildRgeSubscriptionPayload(ge);

      res.json({
        plan,
        ...subscription,
      });
    } catch (error: any) {
      console.error("[Template] Subscription check error:", error);
      res.status(500).json({ error: "Failed to check subscription" });
    }
  });

  // Scope the guard to template operations. Network consent withdrawal has its own rules.
  const guardTemplate: import("express").RequestHandler = async (req, res, next) => {
    try {
      const access = await evaluateGrowthEngineAccess(req.user!.id, { readOnly: true });
      if (blocksStoredEntitlement(access)) {
        res.status(403).json({ code: access.reason, error: access.message });
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
  app.get("/api/templates/realtor-growth-engine/concierge-calendar", requireAuth, guardTemplate, async (req, res) => {
    try {
      const userId = (req.user as any).id;
      const resolved = await resolveConciergeBookingUrlForUser(userId);
      res.json(resolved);
    } catch (error: any) {
      console.error("[Template] Concierge calendar error:", error);
      res.status(500).json({ error: "Failed to resolve calendar link" });
    }
  });

  app.get("/api/templates/realtor-growth-engine", requireAuth, async (req, res) => {
    try {
      const userId = (req.user as any).id;
      const user = await storage.getUser(userId);
      const template = await storage.getTemplateById(TEMPLATE_ID);

      const ge = await evaluateGrowthEngineAccess(userId, { readOnly: true });
      if (blocksStoredEntitlement(ge)) {
        // Project a locked view, never overwrite the actual ownership or onboarding state.
        return res.json({
          template,
          entitlement: { status: "locked", purchasedAt: null, onboardingSubmittedAt: null },
          install: { installStatus: null, installedAt: null },
          subscription: buildRgeSubscriptionPayload(ge),
          onboardingProgress: null,
          onboardingComplete: false,
        });
      }

      // Bypass for internal admin emails or explicit query bypass
      if (user?.email?.includes("admin") || req.query.bypass === "true") {
        return res.json({
          template: template || {
            id: TEMPLATE_ID,
            name: "Realtor Growth Engine",
            description: "Premium real estate CRM automation template",
            isPremium: true,
            version: "1.0.0",
          },
          entitlement: {
            status: "installed",
            purchasedAt: new Date().toISOString(),
            onboardingSubmittedAt: new Date().toISOString(),
          },
          install: {
            installStatus: "installed",
            installedAt: new Date().toISOString(),
          },
          subscription: { hasPro: true, hasAI: true, active: true },
        });
      }

      let entitlement = await storage.getTemplateEntitlement(userId, TEMPLATE_ID);
      if (ge.ok) {
        const granted = await ensureAdminOverrideGrowthEngineEntitlement(userId, ge.limits);
        if (granted) entitlement = granted;
      }
      const install = await storage.getTemplateInstall(userId, TEMPLATE_ID);
      const subscription = buildRgeSubscriptionPayload(ge);
      const templateAccessGranted =
        (entitlement && entitlement.status !== "locked") || subscription.templateAccessGranted;

      res.json({
        template: template || {
          id: TEMPLATE_ID,
          name: "Realtor Growth Engine",
          description: "Premium real estate CRM automation template",
          isPremium: true,
          version: "1.0.0",
        },
        entitlement: entitlement
          ? {
              status: entitlement.status,
              purchasedAt: entitlement.purchasedAt,
              onboardingSubmittedAt: entitlement.onboardingSubmittedAt,
            }
          : { status: "locked", purchasedAt: null, onboardingSubmittedAt: null },
        install: install
          ? { installStatus: install.installStatus, installedAt: install.installedAt }
          : { installStatus: null, installedAt: null },
        subscription: { ...subscription, templateAccessGranted },
        onboardingProgress: await getRgeOnboardingProgress(userId),
        onboardingComplete: Boolean(entitlement?.onboardingSubmittedAt),
      });
    } catch (error: any) {
      console.error("[Template] Error fetching template:", error);
      res.status(500).json({ error: "Failed to fetch template data" });
    }
  });

  app.post(
    "/api/templates/realtor-growth-engine/install",
    requireAuth,
    createGrowthEngineInstallHandler(),
  );

  app.post("/api/templates/realtor-growth-engine/onboarding/submit", requireAuth, async (req, res) => {
    try {
      const userId = (req.user as any).id;
      const user = await storage.getUser(userId);

      const ge = await evaluateGrowthEngineAccess(userId);
      if (ge.ok) {
        await ensureAdminOverrideGrowthEngineEntitlement(userId, ge.limits);
      }

      const entitlement = await storage.getTemplateEntitlement(userId, TEMPLATE_ID);
      if (!entitlement || entitlement.status === "locked") {
        return res.status(403).json({ error: "Growth Engine is not installed" });
      }

      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      if (!ge.ok) {
        return res.status(403).json({
          error: ge.message,
          code: ge.reason,
          hasPro: ge.hasProTier,
          hasAI: ge.hasAIBrainAddon,
          workflowsEnabled: ge.workflowsEnabled,
        });
      }

      if (entitlement.onboardingSubmittedAt) {
        return res.status(400).json({ error: "Onboarding already submitted" });
      }

      const { payload } = req.body;
      if (!payload) {
        return res.status(400).json({ error: "Payload is required" });
      }

      const onboardingSchema = z.object({
        legalName: z.string().min(2),
        country: z.string().min(2),
        website: z
          .string()
          .trim()
          .optional()
          .transform((v) => (v === undefined ? "" : v))
          .refine((v) => v === "" || /^https?:\/\/.+/i.test(v), {
            message: "Website must be a full URL starting with https://",
          }),
        teamType: z.enum(["solo", "team"]),
        estimatedSeats: z.string().min(1),
        notificationsEnabled: z.boolean().optional(),
        leadSources: z.string().min(3),
        primaryGoal: z.string().min(3),
        timezone: z.string().min(2).optional(),
        conciergeLaunchAvailability: z.string().optional(),
        additionalNotes: z.string().optional(),
      });

      const validation = onboardingSchema.safeParse(payload);
      if (!validation.success) {
        return res.status(400).json({ error: "Invalid form data", details: validation.error.issues });
      }

      const p = validation.data;
      const calendarResolved = await resolveConciergeBookingUrlForUser(userId);
      const availabilityNote =
        p.conciergeLaunchAvailability?.trim() ||
        (calendarResolved.calendarUrl
          ? "Launch session — customer books via specialist Calendly link"
          : "");
      if (!calendarResolved.calendarUrl && availabilityNote.length < 5) {
        return res.status(400).json({
          error: "Share a few times that work for your launch session, or book via the scheduling link.",
        });
      }

      const waLine =
        user?.metaDisplayPhoneNumber ||
        user?.twilioWhatsappNumber ||
        "Not on file";

      const whatsappConnected = await isUserWhatsAppConnectedForActivation(userId);

      const normalized = {
        fullName: user?.name || "N/A",
        email: user?.email || "N/A",
        mobile: waLine,
        legalBusinessName: p.legalName,
        country: p.country,
        website: p.website || null,
        desiredWhatsappNumber: waLine,
        bmEmail: null,
        timezone: p.timezone || null,
        preferredCallWindows: availabilityNote || null,
        leadSources: p.leadSources,
        goals: p.primaryGoal,
        notes: p.additionalNotes || null,
      };

      const fullPayload = {
        onboardingFlowVersion: "guided_v2",
        ...p,
        fullName: user?.name,
        email: user?.email,
        hasRegisteredEntity: "yes",
        legalBusinessName: p.legalName,
        desiredWhatsappNumber: waLine,
        numberActiveOnWhatsapp: whatsappConnected ? "connected_in_app" : "not_connected_yet",
        migrateOrNew: "embedded_guided",
        smsAccess: "not_collected",
        numberOwnership: "owner",
        hasBM: "managed_via_embedded_signup",
        bmEmail: null,
        bmId: null,
        teamSize: p.teamType,
        seats: p.estimatedSeats,
        notifications: p.notificationsEnabled !== false ? "enabled" : "disabled",
        leadSources: p.leadSources,
        goals: p.primaryGoal,
        notes: p.additionalNotes,
        preferredCallWindows: availabilityNote,
        conciergeCalendarUsed: Boolean(calendarResolved.calendarUrl),
      };

      const submission = await storage.createRealtorOnboardingSubmission({
        userId,
        templateId: TEMPLATE_ID,
        payload: fullPayload,
        normalized,
      });

      await onGrowthEngineSubmissionRecorded(userId, submission.id, fullPayload).catch((e) =>
        console.error("[Template] GE setup task (submission):", e)
      );

      await storage.upsertTemplateEntitlement(userId, TEMPLATE_ID, {
        status: "submitted",
        onboardingSubmittedAt: new Date(),
      });

      buildGrowthEngineOnboardingEmailContext(userId)
        .then((ctx) => sendRealtorOnboardingEmail(fullPayload, normalized, submission.id, ctx))
        .catch((err) => console.error("[Template] Failed to send onboarding email:", err));

      try {
        await installTemplateForUser(userId);
        await storage.upsertTemplateEntitlement(userId, TEMPLATE_ID, { status: "installed" });
        await onGrowthEngineInstallSuccess(userId).catch((e) =>
          console.error("[Template] GE setup task (install success):", e)
        );
      } catch (installErr) {
        console.error("[Template] Install failed (non-blocking):", installErr);
      }

      await saveRgeOnboardingProgress(userId, { step: 5 }).catch(() => undefined);

      res.json({ success: true, submissionId: submission.id });
    } catch (error: any) {
      console.error("[Template] Onboarding submit error:", error);
      res.status(500).json({ error: "Failed to submit onboarding" });
    }
  });

  app.post("/api/templates/realtor-growth-engine/install", requireAuth, async (req, res) => {
    try {
      const userId = (req.user as any).id;
      const user = await storage.getUser(userId);

      const ge = await evaluateGrowthEngineAccess(userId);
      if (ge.ok) {
        await ensureAdminOverrideGrowthEngineEntitlement(userId, ge.limits);
      }

      const entitlement = await storage.getTemplateEntitlement(userId, TEMPLATE_ID);
      if (!entitlement || entitlement.status === "locked") {
        return res.status(403).json({ error: "Growth Engine is not installed" });
      }

      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      if (!ge.ok) {
        return res.status(403).json({
          error: ge.message,
          code: ge.reason,
          hasPro: ge.hasProTier,
          hasAI: ge.hasAIBrainAddon,
          workflowsEnabled: ge.workflowsEnabled,
        });
      }
      const whatsappOk = await isUserWhatsAppConnectedForActivation(userId);
      if (!whatsappOk) {
        return res.status(400).json({
          error:
            "WhatsApp must be connected before the Growth Engine can be installed. Open Settings → Channels and complete the guided WhatsApp setup.",
          code: "whatsapp_required",
        });
      }

      await installTemplateForUser(userId);
      const install = await storage.getTemplateInstall(userId, TEMPLATE_ID);

      res.json({ success: true, install });
    } catch (error: any) {
      console.error("[Template] Install error:", error);
      res.status(500).json({ error: "Failed to install template" });
    }
  });

  app.get("/api/templates/realtor-growth-engine/assets", requireAuth, guardTemplate, async (req, res) => {
    try {
      const userId = (req.user as any).id;
      const assets = await storage.getTemplateAssets(TEMPLATE_ID);
      res.json({ assets });
    } catch (error: any) {
      console.error("[Template] Assets error:", error);
      res.status(500).json({ error: "Failed to fetch assets" });
    }
  });

  app.get("/api/templates/realtor-growth-engine/status", requireAuth, guardTemplate, async (req, res) => {
    try {
      const userId = (req.user as any).id;

      const entitlement = await storage.getTemplateEntitlement(userId, TEMPLATE_ID);
      const install = await storage.getTemplateInstall(userId, TEMPLATE_ID);
      const submission = await storage.getRealtorOnboardingSubmission(userId);

      const calendlyConnected = await isUserCalendlyBookingConnected(userId);
      const setupTask = await storage.getGrowthEngineSetupTask(userId, GE_RGE_TEMPLATE_ID);
      const sessionBooking = parseGrowthEngineSessionBookingMeta(setupTask?.internalNotes);
      let setupSpecialist: { name: string; email: string } | null = null;
      if (setupTask?.salespersonId) {
        const sp = await storage.getSalesperson(setupTask.salespersonId);
        if (sp?.name && sp?.email) setupSpecialist = { name: sp.name, email: sp.email };
      }

      res.json({
        entitlement: entitlement
          ? {
              status: entitlement.status,
              purchasedAt: entitlement.purchasedAt,
              onboardingSubmittedAt: entitlement.onboardingSubmittedAt,
            }
          : null,
        install: install
          ? { installStatus: install.installStatus, installedAt: install.installedAt }
          : null,
        submission: submission
          ? {
              id: submission.id,
              submittedAt: submission.submittedAt,
              status: submission.status,
              normalized: submission.normalized,
            }
          : null,
        calendlyConnected,
        onboardingComplete: Boolean(entitlement?.onboardingSubmittedAt),
        onboardingProgress: await getRgeOnboardingProgress(userId),
        setupTask: setupTask
          ? {
              status: setupTask.status,
              sessionBookedAt: setupTask.sessionBookedAt,
              onboardingSubmittedAt: setupTask.onboardingSubmittedAt,
              sessionBooking,
              specialist: setupSpecialist,
            }
          : null,
      });
    } catch (error: any) {
      console.error("[Template] Status error:", error);
      res.status(500).json({ error: "Failed to fetch status" });
    }
  });
  app.get("/api/templates/realtor-growth-engine/onboarding/progress", requireAuth, guardTemplate, async (req, res) => {
    try {
      const userId = (req.user as any).id;
      const entitlement = await storage.getTemplateEntitlement(userId, TEMPLATE_ID);
      if (!entitlement || entitlement.status === "locked") {
        return res.status(403).json({ error: "Growth Engine is not installed" });
      }
      const progress = await getRgeOnboardingProgress(userId);
      res.json({
        progress,
        onboardingComplete: Boolean(entitlement.onboardingSubmittedAt),
      });
    } catch (error: any) {
      console.error("[Template] Onboarding progress fetch error:", error);
      res.status(500).json({ error: "Failed to fetch onboarding progress" });
    }
  });

  app.put("/api/templates/realtor-growth-engine/onboarding/progress", requireAuth, guardTemplate, async (req, res) => {
    try {
      const userId = (req.user as any).id;
      const entitlement = await storage.getTemplateEntitlement(userId, TEMPLATE_ID);
      if (!entitlement || entitlement.status === "locked") {
        return res.status(403).json({ error: "Growth Engine is not installed" });
      }
      if (entitlement.onboardingSubmittedAt) {
        return res.status(400).json({ error: "Onboarding already completed" });
      }

      const { step, formValues } = req.body || {};
      if (typeof step !== "number" || step < 1 || step > 5) {
        return res.status(400).json({ error: "Invalid step (1–5)" });
      }
      const progress = await saveRgeOnboardingProgress(userId, {
        step,
        formValues: formValues && typeof formValues === "object" ? formValues : undefined,
      });
      res.json({ success: true, progress });
    } catch (error: any) {
      console.error("[Template] Onboarding progress save error:", error);
      res.status(500).json({ error: "Failed to save onboarding progress" });
    }
  });

  app.get("/api/templates/realtor-growth-engine/preferences", requireAuth, guardTemplate, async (req, res) => {
    try {
      const userId = (req.user as any).id;
      const prefs = await storage.getUserTemplateDataByKey(userId, TEMPLATE_ID, "preferences", "realtor_growth_engine_preferences");
      let def = (prefs?.definition as Record<string, unknown> | null) || null;
      if (def && (await isUserCalendlyBookingConnected(userId))) {
        def = { ...def };
        delete def.W3_bookingLink;
      }
      res.json({ preferences: def });
    } catch (error: any) {
      console.error("[Template] Preferences fetch error:", error);
      res.status(500).json({ error: "Failed to fetch preferences" });
    }
  });

  app.put("/api/templates/realtor-growth-engine/preferences", requireAuth, guardTemplate, async (req, res) => {
    try {
      const userId = (req.user as any).id;
      const { preferences } = req.body;
      if (!preferences || typeof preferences !== "object") {
        return res.status(400).json({ error: "Invalid preferences payload" });
      }
      const prefsIn = { ...preferences } as Record<string, unknown>;
      if (await isUserCalendlyBookingConnected(userId)) {
        delete prefsIn.W3_bookingLink;
      }
      const result = await storage.upsertUserTemplateData(
        userId, TEMPLATE_ID, "preferences", "realtor_growth_engine_preferences", prefsIn
      );
      res.json({ success: true, preferences: result.definition });
    } catch (error: any) {
      console.error("[Template] Preferences save error:", error);
      res.status(500).json({ error: "Failed to save preferences" });
    }
  });

  app.get("/api/templates/realtor-growth-engine/routing-config", requireAuth, guardTemplate, async (req, res) => {
    try {
      const userId = (req.user as any).id;
      const data = await storage.getUserTemplateDataByKey(userId, TEMPLATE_ID, "routing_config", "realtor_service_routing");
      res.json({ services: (data?.definition as { services?: unknown } | undefined)?.services || null });
    } catch (error: any) {
      console.error("[Template] Routing config fetch error:", error);
      res.status(500).json({ error: "Failed to fetch routing config" });
    }
  });

  app.put("/api/templates/realtor-growth-engine/routing-config", requireAuth, guardTemplate, async (req, res) => {
    try {
      const userId = (req.user as any).id;
      const { services } = req.body;
      if (!Array.isArray(services)) {
        return res.status(400).json({ error: "Invalid routing config: services must be an array" });
      }
      const result = await storage.upsertUserTemplateData(
        userId, TEMPLATE_ID, "routing_config", "realtor_service_routing", { services }
      );
      res.json({ success: true, services: (result.definition as any)?.services });
    } catch (error: any) {
      console.error("[Template] Routing config save error:", error);
      res.status(500).json({ error: "Failed to save routing config" });
    }
  });

  app.delete("/api/templates/realtor-growth-engine/reset", requireAuth, guardTemplate, async (req, res) => {
    try {
      if (process.env.NODE_ENV === "production") {
        return res.status(403).json({ error: "Reset not available in production" });
      }

      const userId = (req.user as any).id;
      await storage.resetTemplateForUser(userId, TEMPLATE_ID);

      console.log(`[Template] Reset template ${TEMPLATE_ID} for user ${userId}`);
      res.json({ success: true, message: "Template state fully reset. Refresh to start from locked state." });
    } catch (error: any) {
      console.error("[Template] Reset error:", error);
      res.status(500).json({ error: "Failed to reset template" });
    }
  });
}

async function installTemplateForUser(userId: string) {
  const TEMPLATE_ID_CONST = "realtor-growth-engine";
  let install = await storage.getTemplateInstall(userId, TEMPLATE_ID_CONST);

  if (!install) {
    install = await storage.createTemplateInstall({
      userId,
      templateId: TEMPLATE_ID_CONST,
      installStatus: "pending",
    });
  }

  if (install.installStatus === "installed") {
    return;
  }

  const installLog: string[] = [];

  try {
    const assets = await storage.getTemplateAssets(TEMPLATE_ID_CONST);

    for (const asset of assets) {
      const def = asset.definition as any;

      switch (asset.assetType) {
        case "pipeline": {
          const key = "pipeline";
          const existing = await storage.getUserTemplateDataByKey(userId, TEMPLATE_ID_CONST, "pipeline", key);
          if (!existing) {
            await storage.createUserTemplateData({
              userId,
              templateId: TEMPLATE_ID_CONST,
              assetType: "pipeline",
              assetKey: key,
              definition: def,
            });
            installLog.push(`Pipeline: ${def.name || "Realtor Pipeline"} with ${def.stages?.length || 0} stages — installed`);
          } else {
            installLog.push(`Pipeline: already exists, skipped`);
          }
          break;
        }
        case "tags": {
          const tags = def.tags || [];
          for (const tag of tags) {
            const tagKey = `tag_${tag.toLowerCase().replace(/\s+/g, '_')}`;
            const existing = await storage.getUserTemplateDataByKey(userId, TEMPLATE_ID_CONST, "tags", tagKey);
            if (!existing) {
              await storage.createUserTemplateData({
                userId,
                templateId: TEMPLATE_ID_CONST,
                assetType: "tags",
                assetKey: tagKey,
                definition: { tag },
              });
            }
          }
          installLog.push(`Tags: ${tags.length} tags installed`);
          break;
        }
        case "fields": {
          const fields = def.fields || [];
          for (const field of fields) {
            const fieldKey = `field_${field.key}`;
            const existing = await storage.getUserTemplateDataByKey(userId, TEMPLATE_ID_CONST, "fields", fieldKey);
            if (!existing) {
              await storage.createUserTemplateData({
                userId,
                templateId: TEMPLATE_ID_CONST,
                assetType: "fields",
                assetKey: fieldKey,
                definition: field,
              });
            }
          }
          installLog.push(`Fields: ${fields.length} lead fields installed`);
          break;
        }
        case "message_templates": {
          const templates = def.templates || [];
          for (const tpl of templates) {
            const tplKey = `msg_${tpl.key}`;
            const existing = await storage.getUserTemplateDataByKey(userId, TEMPLATE_ID_CONST, "message_templates", tplKey);
            if (!existing) {
              await storage.createUserTemplateData({
                userId,
                templateId: TEMPLATE_ID_CONST,
                assetType: "message_templates",
                assetKey: tplKey,
                definition: tpl,
              });
            }
          }
          installLog.push(`Message Templates: ${templates.length} templates installed`);
          break;
        }
        case "workflows": {
          const workflowDefs = def.workflows || [];
          for (const wf of workflowDefs) {
            const existing = await storage.getWorkflows(userId);
            const alreadyExists = existing.find(
              (w) => w.name === wf.name || (w.triggerConditions as any)?.templateKey === wf.key
            );
            if (!alreadyExists) {
              await storage.createWorkflow({
                userId,
                name: wf.name,
                description: `Realtor Growth Engine: ${wf.name}`,
                isActive: wf.enabledByDefault !== false,
                triggerType: wf.trigger?.type || "new_chat",
                triggerConditions: {
                  ...wf.trigger,
                  templateKey: wf.key,
                  templateId: TEMPLATE_ID_CONST,
                  rgeConditions: Array.isArray((wf as any).conditions) ? (wf as any).conditions : [],
                },
                actions: wf.actions || [],
              });
              installLog.push(`Workflow: ${wf.name} created`);
            } else {
              installLog.push(`Workflow: ${wf.name} already exists, skipped`);
            }
          }
          break;
        }
        case "ai_rules": {
          const key = "ai_rules";
          const existing = await storage.getUserTemplateDataByKey(userId, TEMPLATE_ID_CONST, "ai_rules", key);
          if (!existing) {
            await storage.createUserTemplateData({
              userId,
              templateId: TEMPLATE_ID_CONST,
              assetType: "ai_rules",
              assetKey: key,
              definition: def,
            });
            installLog.push(`AI Rules: scoring and classification rules installed`);
          } else {
            installLog.push(`AI Rules: already exists, skipped`);
          }
          break;
        }
      }
    }

    await storage.updateTemplateInstall(install.id, {
      installStatus: "installed",
      installedAt: new Date(),
      installLog: installLog.join("\n"),
    });

    console.log(`[Template] Successfully installed ${TEMPLATE_ID_CONST} for user ${userId}`);
  } catch (error: any) {
    await storage.updateTemplateInstall(install.id, {
      installStatus: "failed",
      installLog: [...installLog, `ERROR: ${error.message}`].join("\n"),
    });
    throw error;
  }
}
