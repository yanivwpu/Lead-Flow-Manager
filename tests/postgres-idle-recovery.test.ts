import assert from "node:assert/strict";
import test from "node:test";

test(
  "the shared pool recovers after PostgreSQL terminates an idle connection",
  { skip: !process.env.MARKETING_TEST_DATABASE_URL, timeout: 15000 },
  async () => {
    const url = new URL(process.env.MARKETING_TEST_DATABASE_URL!);
    assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
    assert.equal(url.pathname, "/marketing_phase1_test");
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
