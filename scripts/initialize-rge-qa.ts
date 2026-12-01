import { createInterface } from "node:readline/promises";
import bcrypt from "bcryptjs";
import { RGE_TEMPLATE_ID } from "../shared/rgePaths";

const userId = "2f863f66-7e8f-4bff-80f9-87905ddd97ac";
const email = "rge-qa@example.invalid";

function assertTarget() {
  const env = process.env;
  const url = new URL(env.DATABASE_URL ?? "");
  if (
    env.RAILWAY_PROJECT_ID !== "628f296c-d744-4868-96b4-c5f7bbd06253" ||
    env.RAILWAY_ENVIRONMENT_ID !== "a1b6e020-ede9-4c83-9652-e5ab6f185217" ||
    env.RAILWAY_ENVIRONMENT_NAME !== "qa" ||
    env.RAILWAY_SERVICE_ID !== "354b8058-f60a-49e6-935d-7d834bbe5598" ||
    env.RGE_QA_ALLOWED_PHONE_RECIPIENTS !== "" ||
    url.protocol !== "postgresql:" || url.hostname !== "postgres.railway.internal" ||
    url.port !== "5432" || url.pathname !== "/rge_qa" || url.username !== "rge_qa" ||
    !url.password || url.search || url.hash
  ) throw new Error("QA safety check failed.");
}

async function main() {
  assertTarget();
  const { db } = await import("../drizzle/db");
  const { storage } = await import("../server/storage");
  const { provisionGrowthEngine } = await import("../server/growthEngineProvisioning");
  const { installTemplateForUser } = await import("../server/templateRoutes");
  const pool = db.$client;
  try {
    const lock = await pool.connect();
    try {
      await lock.query("SELECT pg_advisory_lock(50273429)");
      const prior = await storage.getUserByEmailCaseInsensitive(email);
      if (prior && prior.id !== userId) throw new Error("QA email already belongs to another account.");
      const existing = await storage.getTemplateEntitlement(userId, RGE_TEMPLATE_ID);
      if (existing?.status === "installed") {
        console.log("QA account already initialized. No changes made.");
        return;
      }
      const assets = await storage.getTemplateAssets(RGE_TEMPLATE_ID);
      if (!assets.some(asset => asset.assetType === "workflows")) {
        throw new Error("RGE workflow assets are missing.");
      }

      const prompt = createInterface({ input: process.stdin, output: process.stdout, terminal: false });
      let password: string;
      try {
        password = await prompt.question("QA password (hidden): ");
        console.log();
      } finally {
        prompt.close();
      }
      if (password.length < 16 || Buffer.byteLength(password, "utf8") > 72) {
        throw new Error("Use at least 16 characters and at most 72 UTF-8 bytes.");
      }
      if (prior) {
        if (!await bcrypt.compare(password, prior.password)) throw new Error("Use the original QA password to resume.");
      } else {
        await storage.createUser({
          id: userId, email, name: "RGE QA", password: await bcrypt.hash(password, 10),
          emailVerifiedAt: new Date(), trialStatus: "none", billingPlan: "free",
          emailEnabled: false, autoReplyEnabled: false,
          growthEngineEntitlementOverrideEnabled: true, growthEngineEntitlementOverrideGrant: true,
          aiBrainEntitlementOverrideEnabled: true, aiBrainEntitlementOverrideGrant: true,
          onboardingCompleted: true,
        });
      }
      await storage.upsertAiSettings(userId, { aiMode: "manual", rgeWhatsAppAutoEnabled: false });
      await provisionGrowthEngine(userId, { source: "admin_override" });
      await installTemplateForUser(userId);
      await storage.upsertTemplateEntitlement(userId, RGE_TEMPLATE_ID, { status: "installed" });
      console.log("QA account and RGE workspace initialized. Initializer is now disabled.");
    } finally {
      lock.release(true);
    }
  } finally {
    await pool.end();
  }
}

main().catch(() => {
  console.error("QA initialization failed. Check the QA target, empty allowlist, seeded RGE assets, and password.");
  process.exitCode = 1;
});
