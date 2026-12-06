import { sql } from "drizzle-orm";
import { db } from "../drizzle/db";

export async function ensureCustomerRapportSchema() {
  await db.execute(sql`ALTER TABLE contacts ADD COLUMN IF NOT EXISTS customer_name_memory jsonb NOT NULL DEFAULT '{}'::jsonb`);
}
