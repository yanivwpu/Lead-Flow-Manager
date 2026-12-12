import { execSync } from "child_process";
import path from "path";
import { fileURLToPath } from "url";
import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { cp, mkdir, rm, readFile } from "fs/promises";
import { isRgeQaRailwayService, rgeQaRevision } from "../server/rgeQaEnvironment";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(__dirname, "..");

// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times
const allowlist = [
  "@google/generative-ai",
  "axios",
  "date-fns",
  "drizzle-orm",
  "drizzle-zod",
  "jsonwebtoken",
  "nanoid",
  "nodemailer",
  "openai",
  "pg",
  "stripe",
  "uuid",
  "ws",
  "xlsx",
  "zod",
  "zod-validation-error",
];

async function buildAll() {
  await rm("dist", { recursive: true, force: true });

  console.log("generating responsive hero assets...");
  execSync("node scripts/generate-hero-responsive.mjs", {
    cwd: repoRoot,
    stdio: "inherit",
  });

  const revision = process.env.RAILWAY_GIT_COMMIT_SHA ?? process.env.VITE_CRM_BUILD_SHA ?? "";
  process.env.VITE_CRM_BUILD_SHA = /^[a-f0-9]{40}$/i.test(revision) ? revision : "";
  console.log("building client...");
  await viteBuild();

  console.log("building server...");
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  const externals = allDeps.filter((dep) => !allowlist.includes(dep));
  const qa = rgeQaRevision(revision) && isRgeQaRailwayService();
  const qaDefine = {
    "process.env.RGE_QA_RUNNER_REVISION": JSON.stringify(qa ? revision : ""),
    // This QA build can install the runner before live re-entry is approved.
    "process.env.RGE_QA_REENTRY_PREVIEW_ONLY": JSON.stringify(qa ? "1" : ""),
  };

  await esbuild({
    entryPoints: ["server/index.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/index.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
      ...qaDefine,
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });

  if (qa) {
    await esbuild({ entryPoints: ["scripts/rge-qa-recorded-audit.ts"], platform: "node", bundle: true, format: "cjs",
      outfile: "dist/rge-qa-recorded-audit.cjs", define: qaDefine, external: externals, logLevel: "info" });
    await esbuild({ entryPoints: ["tests/rge-whatsapp-unattended.test.ts"], platform: "node", bundle: true, format: "esm",
      outfile: "dist/rge-qa-journeys.mjs", sourcemap: "inline", define: qaDefine, external: externals,
      banner: { js: 'import { createRequire as loadRequire } from "node:module"; const require = loadRequire(import.meta.url);' }, logLevel: "info" });
    await mkdir("dist/node_modules/@electric-sql", { recursive: true });
    await cp("node_modules/@electric-sql/pglite", "dist/node_modules/@electric-sql/pglite", { recursive: true });
    await cp("scripts/rge-qa-reporter.mjs", "dist/rge-qa-reporter.mjs");
  }

  // Read-only operator check, invoked manually from the Railway Console.
  await esbuild({
    entryPoints: ["scripts/check-whatsapp-production-readiness.ts"],
    platform: "node", bundle: true, format: "cjs",
    outfile: "dist/check-whatsapp-production-readiness.cjs", external: externals, logLevel: "info",
  });

  // Explicit invocation only; included so Railway SSH needs no dev tools or source checkout.
  await esbuild({
    entryPoints: ["scripts/smoke-shopify-privacy-email.ts"],
    platform: "node", bundle: true, format: "cjs",
    outfile: "dist/shopify-privacy-smoke.cjs", external: externals, logLevel: "info",
  });

  // Explicit one-store operator CLI: never registered as an app/worker startup hook.
  // Bundled with Railway production dependencies so no tsx, token files or local
  // database credentials are needed in an SSH session.
  await esbuild({
    entryPoints: ["scripts/shopify-offline-one-store-operator.ts"],
    platform: "node", bundle: true, format: "cjs",
    outfile: "dist/shopify-offline-operator.cjs",
    external: externals,
    logLevel: "info",
  });

  // Explicit merchant-by-merchant operator, never invoked by runtime/worker startup.
  await esbuild({
    entryPoints: ["scripts/shopify-offline-merchant-operator.ts"],
    platform: "node", bundle: true, format: "cjs",
    outfile: "dist/shopify-offline-merchant-operator.cjs",
    external: externals, logLevel: "info",
  });

  // Explicit operator for small, owner-approved merchant cohorts. Never run on startup.
  await esbuild({
    entryPoints: ["scripts/shopify-offline-merchant-cohort.ts"],
    platform: "node", bundle: true, format: "cjs",
    outfile: "dist/shopify-offline-merchant-cohort.cjs",
    external: externals, logLevel: "info",
  });

  // Operator-only read-only report across legacy shops; never attached to runtime.
  await esbuild({
    entryPoints: ["scripts/shopify-legacy-identity-audit.ts"],
    platform: "node", bundle: true, format: "cjs",
    outfile: "dist/shopify-legacy-identity-audit.cjs",
    external: externals, logLevel: "info",
  });

  // Explicitly-invoked pinned internal development store operator, never used by cron/worker.
  await esbuild({
    entryPoints: ["scripts/shopify-offline-internal-dev-operator.ts"],
    platform: "node", bundle: true, format: "cjs",
    outfile: "dist/shopify-offline-internal-dev-operator.cjs",
    external: externals, logLevel: "info",
  });

  console.log("building worker...");
  await esbuild({
    entryPoints: ["server/worker.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/worker.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
      ...qaDefine,
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
