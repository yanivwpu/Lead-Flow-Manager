import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { once } from "node:events";
import { isRgeOwnedStatus } from "../shared/rgePaths";
import { resolveAppNavSections } from "../shared/appNav";

process.env.DATABASE_URL ||= "postgresql://test:test@127.0.0.1:1/test";

test("explicit denial wins over every owned sidebar state without hiding other products", () => {
  for (const status of ["purchased", "submitted", "installed"] as const) {
    const visible = isRgeOwnedStatus(status, "admin_override_disabled");
    assert.equal(visible, false);
    const items = resolveAppNavSections({
      realtorGrowthEngineActivated: visible, hasPresetCampaigns: true,
      prospectAiActivated: true, ecommerceGrowthEngineActivated: true,
    }).flatMap(section => section.itemIds);
    assert.ok(!items.includes("realtorGrowthEngine"));
    for (const id of ["aiBrain", "prospectAi", "ecommerceGrowthEngine"] as const) assert.ok(items.includes(id));
    assert.ok(isRgeOwnedStatus(status, "pro_plan_required"), "preserve ordinary paused subscriptions");
    assert.ok(isRgeOwnedStatus(status, null));
  }
});

test("Force Off blocks preview, direct activation, progress, and replies without changing stored data", async t => {
  const { storage } = await import("../server/storage");
  const { subscriptionService } = await import("../server/subscriptionService");
  const { wantsUnattendedRgeWhatsApp } = await import("../server/rgeWhatsAppAutoReply");
  const { evaluateGrowthEngineAccess } = await import("../server/growthEngineEntitlements");
  let disabled = true;
  let reads = 0;
  const stored = Object.freeze({ status: "installed", purchasedAt: new Date(), onboardingSubmittedAt: new Date() });
  const mock = (key: keyof typeof storage, fn: (...args: any[]) => any) =>
    t.mock.method(storage as any, key, fn);
  mock("getUser", async id => ({ id }));
  mock("getUserForSession", async id => ({ id }));
  mock("getTemplateById", async id => ({ id }));
  mock("getTemplateEntitlement", async () => { reads++; return stored; });
  mock("getTemplateInstall", async () => ({ installStatus: "installed", installedAt: new Date() }));
  mock("getAiSettings", async () => ({ aiMode: "full_auto", rgeWhatsAppAutoEnabled: true }));
  mock("getUserTemplateDataByKey", async () => undefined);
  const writes = ["upsertTemplateEntitlement", "createTemplateInstall", "upsertUserTemplateData"] as const;
  for (const key of writes) mock(key, () => assert.fail(key));
  t.mock.method(subscriptionService, "getUserLimits", async (id: string) => ({
    plan: "pro", workflowsEnabled: true, effectiveHasAIBrain: true, hasAIBrainAddon: true,
    growthEngineEntitlementOverrideEnabled: disabled && id === "one",
    growthEngineEntitlementOverrideGrant: false,
    growthEngineEligible: !disabled || id !== "one",
  } as any));

  // The route binds storage methods when the module is first loaded.
  const { registerTemplateRoutes } = await import("../server/templateRoutes");
  const app = express();
  app.use((req, _res, next) => {
    Object.assign(req, { user: { id: req.get("workspace"), emailVerifiedAt: new Date() }, isAuthenticated: () => true });
    next();
  });
  registerTemplateRoutes(app);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api/templates/realtor-growth-engine`;
  const request = (suffix = "", method = "GET", workspace = "one") =>
    fetch(url + suffix, { method, headers: { workspace } });

  for (const suffix of ["", "?bypass=true"]) {
    const data = await (await request(suffix)).json();
    assert.equal(data.entitlement.status, "locked");
    assert.equal(data.install.installStatus, null);
    assert.equal(data.subscription.denialReason, "admin_override_disabled");
    assert.equal(data.subscription.templateAccessGranted, false);
    assert.equal(data.onboardingComplete, false);
  }
  for (const [suffix, method] of [["/install", "POST"], ["/status", "GET"], ["/onboarding/progress", "PUT"]]) {
    const response = await request(suffix, method);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "admin_override_disabled");
  }
  assert.equal(reads, 0, "no reconciliation or ownership fallback during denial");
  assert.equal((await request("/onboarding/submit", "POST")).status, 403);
  assert.equal(await wantsUnattendedRgeWhatsApp("one"), false);
  assert.equal((await evaluateGrowthEngineAccess("one", { readOnly: true })).ok, false);
  assert.equal((await (await request("", "GET", "two")).json()).entitlement.status, "installed");
  assert.equal(await wantsUnattendedRgeWhatsApp("two"), true);

  disabled = false;
  const restored = await (await request()).json();
  assert.equal(restored.entitlement.status, "installed");
  assert.equal(restored.onboardingComplete, true);
  assert.equal((await (await request("/install", "POST")).json()).entitlementStatus, "installed");
  for (const key of writes) assert.equal((storage[key] as any).mock.callCount(), 0);
});
