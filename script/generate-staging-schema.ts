import { mkdtemp, readFile, readdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { is } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";
import * as schema from "../shared/schema";

// Build-time only: no database connection and no change to migrations/_journal.json.
const root = process.cwd();
const temporary = await mkdtemp(path.join(tmpdir(), "whachat-staging-schema-"));
try {
  const config = path.join(temporary, "drizzle.config.ts");
  const output = path.join(temporary, "generated");
  await writeFile(config, `export default { dialect: "postgresql", schema: ${JSON.stringify(path.join(root, "shared/schema.ts"))}, out: ${JSON.stringify(output)} };\n`);
  const child = spawnSync(process.execPath, [path.join(root, "node_modules/drizzle-kit/bin.cjs"), "generate", "--config", config], {
    cwd: root, encoding: "utf8",
    // Generation needs no credential; do not let it inherit a deployment database URL.
    env: { ...process.env, DATABASE_URL: "" },
  });
  if (child.status !== 0) throw new Error("staging_schema_generation_failed");
  const files = (await readdir(output)).filter(name => name.endsWith(".sql"));
  if (files.length !== 1) throw new Error("staging_schema_generation_ambiguous");
  // Keep the existing QA bootstrap baseline byte-for-byte. The normal
  // application startup applies these additive patches after verification.
  const generatedDdl = await readFile(path.join(output, files[0]), "utf8");
  const accountHealthColumn = /^\s*"meta_account_health" jsonb,\n/m;
  if (!accountHealthColumn.test(generatedDdl)) throw new Error("qa_baseline_account_health_column_missing");
  const propertyAutoColumn = /^\s*"rge_property_auto_send" boolean DEFAULT false NOT NULL,\n/m;
  const propertyDelayColumn = /^\s*"rge_property_follow_up_minutes" integer DEFAULT 5 NOT NULL,\n/m;
  if (!propertyAutoColumn.test(generatedDdl) || !propertyDelayColumn.test(generatedDdl)) {
    throw new Error("qa_baseline_rge_property_columns_missing");
  }
  const customerNameColumn = /^\s*"customer_name_memory" jsonb DEFAULT '\{\}'::jsonb NOT NULL,\n/m;
  if (!customerNameColumn.test(generatedDdl)) throw new Error("qa_baseline_customer_name_column_missing");
  const ddl = generatedDdl.replace(customerNameColumn, "").replace(accountHealthColumn, "").replace(propertyAutoColumn, "").replace(propertyDelayColumn, "");
  const tables = Object.values(schema).filter(value => is(value, PgTable)).map(value => {
    const config = getTableConfig(value as PgTable);
    if (config.schema && config.schema !== "public") throw new Error("unexpected_schema");
    return { name: config.name, columns: config.columns
      .map(column => column.name)
      .filter(column => config.name !== "users" || column !== "meta_account_health")
      .filter(column => config.name !== "ai_settings" || !["rge_property_auto_send", "rge_property_follow_up_minutes"].includes(column))
      .filter(column => config.name !== "contacts" || column !== "customer_name_memory")
      .sort() };
  }).sort((a, b) => a.name.localeCompare(b.name));
  if (!["users", "contacts", "integrations", "conversations", "messages"].every(name => tables.some(table => table.name === name)))
    throw new Error("staging_schema_missing_core_tables");
  await writeFile("dist/staging-schema.sql", ddl);
  await writeFile("dist/staging-schema.json", JSON.stringify({
    version: 1, sha256: createHash("sha256").update(ddl).digest("hex"), tables,
  }, null, 2) + "\n");
  console.log("[StagingBootstrap] Build artifact ready", { tables: tables.length });
} finally { await rm(temporary, { recursive: true, force: true }); }
