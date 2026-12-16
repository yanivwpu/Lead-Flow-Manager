import pg from "pg";

const expected = {
  RAILWAY_PROJECT_ID: "8da07fa3-3f34-47f8-a31d-ca9c487b0273",
  RAILWAY_ENVIRONMENT_ID: "52ba4a24-38d5-4343-b1d0-4501cea0a6b3",
  RAILWAY_SERVICE_ID: "93ddb7c9-6497-46fa-b977-5984d0823461",
  APP_ENV: "staging",
  MARKETING_SENDS_ENABLED: "disabled",
};
for (const [key, value] of Object.entries(expected)) {
  if (process.env[key] !== value) throw new Error(`QA target mismatch: ${key}`);
}
const dbUrl = new URL(process.env.DATABASE_URL);
if (!["postgres:", "postgresql:"].includes(dbUrl.protocol) ||
    dbUrl.hostname !== "postgres.railway.internal" ||
    dbUrl.pathname !== "/whachat_marketing_gmail_test" || dbUrl.search || dbUrl.hash) {
  throw new Error("Unexpected QA database binding");
}

const pool = new pg.Pool({ connectionString: dbUrl.toString(), max: 1, connectionTimeoutMillis: 10000 });
const client = await pool.connect();
try {
  await client.query("BEGIN READ ONLY");
  await client.query("SET LOCAL statement_timeout = '10s'");
  const { rows: [state] } = await client.query(`
    SELECT current_database() AS database, current_schema() AS schema,
      (SELECT sending_enabled FROM marketing_platform_release WHERE singleton) AS platform_enabled,
      (SELECT count(*)::int FROM email_mailboxes WHERE provider = 'gmail') AS gmail_mailboxes,
      (SELECT count(*)::int FROM email_mailboxes WHERE provider = 'gmail'
        AND scopes LIKE '%/auth/gmail.send%' AND refresh_token_encrypted IS NOT NULL) AS legacy_grants
  `);
  if (state.database !== "whachat_marketing_gmail_test" || state.schema !== "public" ||
      state.platform_enabled !== false) throw new Error("QA database identity or sending hold mismatch");
  console.log("QA 502 358e1abd attachment repair read-only database acceptance", JSON.stringify(state));
} finally {
  await client.query("ROLLBACK");
  client.release();
  await pool.end();
}
