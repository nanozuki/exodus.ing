import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import type { AppDatabase } from './schema';
import type { Config } from '#lib/server/config.js';

/**
 * Creates the database client from `config.database`.
 *
 * - Enables SQL query logging and logs construction time.
 * - Issues no readiness query, so reachability is not verified here.
 * - Exposes no pool cleanup handle.
 */
export async function getDatabase(config: Config): Promise<AppDatabase> {
  const start = Date.now();
  const { channelBinding, ...connection } = config.database;
  // Pooled PgBouncer transaction-mode hosts do not preserve session-scoped prepared statements.
  const client = postgres({ ...connection, channel_binding: channelBinding, prepare: false });
  const db = drizzle({ client, logger: true });
  console.log(`[CONNECT-DATABASE] connected database in ${Date.now() - start}ms`);
  return db;
}
