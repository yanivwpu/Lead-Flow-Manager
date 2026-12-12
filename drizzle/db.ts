import "dotenv/config";
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient } from 'pg';
import { startInboxPoolWait } from '../server/inboxRequestTiming';
import * as schema from '../shared/schema';


if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not defined');
}

type ConnectCallback = Parameters<Pool["connect"]>[0];

class InboxTimedPool extends Pool {
  override connect(): Promise<PoolClient>;
  override connect(callback: ConnectCallback): void;
  override connect(callback?: ConnectCallback) {
    const finish = startInboxPoolWait();
    if (callback) {
      if (!finish) return super.connect(callback);
      return super.connect((error, client, release) => {
        finish();
        callback(error, client, release);
      });
    }
    const client = super.connect();
    return finish ? client.finally(finish) : client;
  }
}

const pool: Pool = new InboxTimedPool({
  connectionString: process.env.DATABASE_URL,
});

// pg removes failed idle clients before emitting this event.
pool.on("error", (error: Error & { code?: string }) => {
  console.warn("[Database] Idle connection lost", { code: error.code });
});

export const db = drizzle(pool, { schema });
