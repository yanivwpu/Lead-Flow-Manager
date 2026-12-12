import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import express from "express";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { db } from "../drizzle/db";
import { csrfProtection } from "../server/csrfProtection";
import { rgeQaOwner } from "../server/rgeQaEnvironment";

test("the QA validation panel admits only its verified owner and runs pinned checks", async t => {
  const revision = "a".repeat(40);
  const env = {
    RAILWAY_PROJECT_ID: "628f296c-d744-4868-96b4-c5f7bbd06253",
    RAILWAY_ENVIRONMENT_ID: "a1b6e020-ede9-4c83-9652-e5ab6f185217",
    RAILWAY_ENVIRONMENT_NAME: "qa",
    RAILWAY_SERVICE_ID: "354b8058-f60a-49e6-935d-7d834bbe5598",
    RAILWAY_GIT_COMMIT_SHA: revision,
    RGE_QA_RUNNER_REVISION: revision,
    DATABASE_URL: "postgres://rge_qa@postgres.railway.internal:5432/rge_qa",
    REDIS_URL: "",
  };
  const prior = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const { registerRgeQaValidation } = await import("../server/routes/rgeQaValidation");
  const database = new PGlite();
  t.after(() => database.close());
  await database.exec("CREATE TABLE users (id text PRIMARY KEY, deletion_requested_at timestamp)");
  await database.query("INSERT INTO users VALUES ($1, NULL)", [rgeQaOwner]);
  const fixture = drizzle(database);
  t.mock.method(db, "select", fixture.select.bind(fixture));

  const folder = await mkdtemp(join(tmpdir(), "rge-panel-"));
  const originalCwd = process.cwd();
  await mkdir(join(folder, "dist"));
  await writeFile(join(folder, "dist/rge-qa-recorded-audit.cjs"), `
    console.error('private child stderr');
    console.log(JSON.stringify({ result: 'passed', deliveryDisabled: true, candidate: process.argv[3] }));
  `);
  process.chdir(folder);
  t.after(async () => {
    process.chdir(originalCwd);
    await rm(folder, { recursive: true, force: true });
  });
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    const identity = req.get("x-fixture-identity");
    if (identity) {
      req.user = { id: identity === "owner" ? rgeQaOwner : "other-account", emailVerifiedAt: new Date() } as typeof req.user;
      req.session = { inboxWorkspaceId: rgeQaOwner } as typeof req.session;
      req.cookies = { "connect.sid": "fixture-signed-session" };
    }
    next();
  }, csrfProtection);
  registerRgeQaValidation(app);
  const outsideQa = express();
  process.env.RAILWAY_ENVIRONMENT_NAME = "staging";
  registerRgeQaValidation(outsideQa);
  process.env.RAILWAY_ENVIRONMENT_NAME = "qa";
  const serve = async (app: express.Express) => {
    const server = app.listen(0, "127.0.0.1");
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    return `http://127.0.0.1:${address.port}`;
  };
  const [qa, other] = await Promise.all([serve(app), serve(outsideQa)]);
  const owner = { "x-fixture-identity": "owner" };
  const outsider = { "x-fixture-identity": "other" };
  const endpoint = "/api/qa/rge-validation";
  assert.equal((await fetch(other + "/qa/rge-validation", { headers: owner })).status, 404);
  assert.equal((await fetch(qa + "/qa/rge-validation")).status, 401);
  assert.equal((await fetch(qa + "/qa/rge-validation", { headers: outsider })).status, 404);
  const page = await fetch(qa + "/qa/rge-validation", { headers: owner });
  assert.equal(page.status, 200);
  assert.match(await page.text(), new RegExp(revision));

  const post = (pinnedRevision: string, site = "same-origin") => fetch(qa + endpoint, {
    method: "POST", headers: { ...owner, "sec-fetch-site": site, "content-type": "application/json" },
    body: JSON.stringify({ kind: "provider", revision: pinnedRevision }),
  });
  assert.equal((await post(revision, "cross-site")).status, 403);
  assert.equal((await post("b".repeat(40))).status, 409);
  const started = await post(revision);
  assert.equal(started.status, 202);
  const run = await started.json();
  assert.equal((await fetch(`${qa}${endpoint}/${run.id}`, { headers: outsider })).status, 404);
  for (let retry = 0; retry < 20; retry++) {
    const report = await (await fetch(`${qa}${endpoint}/${run.id}`, { headers: owner })).json();
    if (report.status === "running") {
      await wait(50);
      continue;
    }
    assert.equal(report.status, "passed");
    assert.deepEqual(report.report, { result: "passed", deliveryDisabled: true, candidate: revision });
    return;
  }
  assert.fail("the pinned check did not finish");
});
