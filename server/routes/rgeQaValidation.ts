import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { isEmailVerified } from "../authSecurity";
import { requireInboxWorkspace, inboxWorkspaceId } from "../inboxWorkspaceAccess";
import { inboxContentReadLimiter } from "../inboxContentRateLimit";
import { isDedicatedRgeQa, rgeQaJobId, rgeQaOwner, rgeQaRevision } from "../rgeQaEnvironment";
import { resolveOpenAiApiKey } from "@shared/openaiApiKey";

const base = "/api/qa/rge-validation";
const config = z.object({ revision: z.string().refine(rgeQaRevision),
  kind: z.enum(["audit", "preview", "journeys", "configured_journeys", "provider"]),
  jobId: z.string().refine(rgeQaJobId).optional() }).strict();
const buildRevision = process.env.RGE_QA_RUNNER_REVISION;

function authorizedOwner(req: Request, res: Response, next: () => void) {
  res.setHeader("Cache-Control", "no-store");
  if (!req.user) return res.sendStatus(401);
  if (req.user.id !== rgeQaOwner || !isEmailVerified(req.user) || req.user.deletionRequestedAt) return res.sendStatus(404);
  next();
}

function ownerWorkspace(req: Request, res: Response, next: () => void) {
  if (inboxWorkspaceId(req) !== rgeQaOwner || req.inboxWorkspace?.role !== "owner") return res.sendStatus(404);
  next();
}

export function registerRgeQaValidation(app: Express) {
  if (!isDedicatedRgeQa() || !rgeQaRevision(buildRevision) || buildRevision !== process.env.RAILWAY_GIT_COMMIT_SHA) return;
  const guards = [inboxContentReadLimiter, authorizedOwner, requireInboxWorkspace, ownerWorkspace];
  const runs = new Map<string, { id: string; revision: string; kind: string; status: string; report?: object }>();
  const dist = resolve("dist");

  app.get("/qa/rge-validation", ...guards, (_req, res) => {
    const previewOnly = process.env.RGE_QA_REENTRY_PREVIEW_ONLY === "1";
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
    res.type("html").send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RGE QA validation</title>
      <style>body{font:16px system-ui;max-width:56rem;margin:3rem auto;padding:0 1rem}form,label{display:grid;gap:.8rem;margin-bottom:1rem}input,select,button{font:inherit;padding:.55rem}button{justify-self:start}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f4f5f6;padding:1rem}</style>
      <h1>RGE QA validation</h1><p>WhatsApp delivery is disabled in this runner. Each run uses the revision shown below.</p>
      ${previewOnly ? "<p>Verified re-entry is available for previews only in this build.</p>" : ""}
      <form><label>Revision<input name="revision" value="${buildRevision}" readonly></label><label>Check<select name="kind">
      <option value="audit">Recorded incident audit</option><option value="preview">Recorded incident worker preview</option>
      <option value="journeys">Multilingual journeys with fixture model</option><option value="configured_journeys">Multilingual journeys with configured model</option>
      <option value="provider">Provider health</option></select></label><label>Timer job ID for recorded incidents<input name="jobId"></label><button>Run check</button></form>
      <pre aria-live="polite"></pre><script src="${base}/panel.js" defer></script></html>`);
  });

  app.get(`${base}/panel.js`, ...guards, (_req, res) => res.type("js").send(`
    const form = document.querySelector('form');
    const output = document.querySelector('pre');
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const button = form.querySelector('button'); button.disabled = true;
      try {
        const body = Object.fromEntries(new FormData(form));
        if (!body.jobId.trim()) delete body.jobId;
        else body.jobId = body.jobId.trim();
        const start = await fetch(${JSON.stringify(base)}, { method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body) });
        let report = await start.json();
        output.textContent = JSON.stringify(report, null, 2);
        while (start.ok && report.status === 'running') {
          await new Promise(resolve => setTimeout(resolve, 1500));
          const detail = await fetch(${JSON.stringify(base)} + '/' + encodeURIComponent(report.id));
          report = await detail.json();
          output.textContent = JSON.stringify(report, null, 2);
        }
      } catch { output.textContent = 'The QA runner could not be reached.'; }
      finally { button.disabled = false; }
    });`));

  app.post(base, ...guards, (req, res) => {
    const parsed = config.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "invalid_run_request" });
    const { revision, kind, jobId } = parsed.data;
    if (revision !== buildRevision) return res.status(409).json({ error: "revision_mismatch", revision: buildRevision });
    if ((kind === "audit" || kind === "preview") !== Boolean(jobId)) return res.status(400).json({ error: "check_job_id_requirement" });
    if ([...runs.values()].some(run => run.status === "running")) return res.status(409).json({ error: "validation_already_running" });
    const run: { id: string; revision: string; kind: string; status: string; report?: object } = {
      id: randomUUID(), revision, kind, status: "running",
    };
    if (runs.size >= 10) runs.delete(runs.keys().next().value!);
    runs.set(run.id, run);
    const synthetic = kind === "journeys" || kind === "configured_journeys";
    let env = { ...process.env, NODE_OPTIONS: "" } as NodeJS.ProcessEnv;
    if (synthetic) {
      env = { PATH: process.env.PATH, TZ: "UTC", NODE_ENV: "test", DATABASE_URL: "postgres://rge_fixture@127.0.0.1:1/isolated",
        DOTENV_CONFIG_PATH: "/dev/null", REDIS_URL: "", RGE_QA_ALLOWED_PHONE_RECIPIENTS: "+15550000001", RGE_QA_PERSISTED_JOURNEYS: "1" };
      if (kind === "configured_journeys") {
        const key = resolveOpenAiApiKey();
        if (key.ok) env[key.source] = key.apiKey;
        env.AI_INTEGRATIONS_OPENAI_BASE_URL = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
        env.RGE_QA_CONFIGURED_MODEL = "1";
      }
    }
    const args = synthetic ? ["--enable-source-maps", "--test", `--test-reporter=${dist}/rge-qa-reporter.mjs`, `${dist}/rge-qa-journeys.mjs`]
      : [`${dist}/rge-qa-recorded-audit.cjs`, jobId ?? "", revision, kind];
    execFile(process.execPath, args, { env, timeout: 180_000, maxBuffer: 2_000_000 }, (error, stdout) => {
      // Child stderr and unexpected stdout are never sent to clients or logs.
      try {
        const report = JSON.parse(stdout.trim());
        run.report = report;
        run.status = !error && (report.result === "passed" || (kind === "audit" && report.result === "inspected") ||
          (kind === "preview" && report.replay?.outcome === "ready")) ? "passed" : "failed";
      } catch {
        run.report = { failedAssertions: [error?.killed ? "runner_time_budget" : "runner_report_unavailable"] };
        run.status = "failed";
      }
    });
    res.status(202).json(run);
  });

  app.get(`${base}/:runId`, ...guards, (req, res) => {
    const id = req.params.runId;
    const run = typeof id === "string" && runs.get(id);
    return run ? res.json(run) : res.sendStatus(404);
  });
}
