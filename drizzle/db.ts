import "dotenv/config";
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../shared/schema';


if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not defined');
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// pg removes failed idle clients before emitting this event.
pool.on("error", (error: Error & { code?: string }) => {
  console.warn("[Database] Idle connection lost", { code: error.code });
});

export const db = drizzle(pool, { schema });
