import test from "node:test";
import assert from "node:assert/strict";
import { inboxSessionDatabaseUrl } from "../server/inboxSessionDatabase";

test("Neon coordination bypasses transaction pooling on the same branch/database", () => {
  const source =
    "postgresql://fixture:p%40ss@ep-fixture-pooler.c-6.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require";
  const before = new URL(source),
    after = new URL(inboxSessionDatabaseUrl({ DATABASE_URL: source }));
  assert.equal(after.hostname, "ep-fixture.c-6.us-east-1.aws.neon.tech");
  for (const field of [
    "username",
    "password",
    "pathname",
    "search",
    "port",
    "protocol",
  ] as const)
    assert.equal(after[field], before[field]);
  assert.equal(
    before.hostname,
    "ep-fixture-pooler.c-6.us-east-1.aws.neon.tech",
  );
});
test("direct URLs/local isolated schemas stay intact and explicit unpooled URL wins", () => {
  const direct =
    "postgresql://fixture:fixture@127.0.0.1:55439/codex_inbox?options=-c+search_path%3Dfixture%2Cpublic";
  assert.equal(inboxSessionDatabaseUrl({ DATABASE_URL: direct }), direct);
  assert.equal(
    inboxSessionDatabaseUrl({
      DATABASE_URL: "postgresql://unused/unused",
      DATABASE_URL_UNPOOLED: direct,
    }),
    direct,
  );
  assert.equal(
    new URL(
      inboxSessionDatabaseUrl({
        DATABASE_URL: "postgresql://fixture@unrelated-pooler.example.com/test",
      }),
    ).hostname,
    "unrelated-pooler.example.com",
  );
  assert.throws(() => inboxSessionDatabaseUrl({}), /requires DATABASE_URL/);
});

test(
  "the shared pool recovers after PostgreSQL terminates an idle connection",
  { skip: !process.env.TEST_DATABASE_URL, timeout: 15000 },
  async () => {
    const url = new URL(process.env.TEST_DATABASE_URL!);
    assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
    assert.equal(url.pathname, "/codex_inbox");
    process.env.DATABASE_URL = url.toString();

    const { Pool } = await import("pg");
    const { db } = await import("../drizzle/db");
    const pool = db.$client;
    const control = new Pool({ connectionString: url.toString() });

    try {
      const backend = await pool.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      const pid = backend.rows[0].pid;
      const removed = new Promise<void>((resolve) => pool.once("remove", () => resolve()));
      const result = await control.query<{ terminated: boolean }>(
        "SELECT pg_terminate_backend($1, 5000) AS terminated",
        [pid],
      );
      assert.equal(result.rows[0].terminated, true);
      await removed;
      const replacement = await pool.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      assert.notEqual(replacement.rows[0].pid, pid);
    } finally {
      await Promise.all([pool.end(), control.end()]);
    }
  },
);
