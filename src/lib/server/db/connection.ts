import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import type { AppDatabase } from './schema';
import type { Config } from '#lib/server/config.js';

/**
 * Creates the database client from `config.getDatabaseUrl()`.
 *
 * - Enables SQL query logging and logs construction time.
 * - Issues no readiness query, so reachability is not verified here.
 * - Exposes no pool cleanup handle.
 */
export function getDatabase(config: Config): AppDatabase {
  const start = Date.now();
  // Pooled PgBouncer transaction-mode hosts do not preserve session-scoped prepared statements; closing idle sockets
  // after 10s matches pg-pool's default and avoids holding stale connections across Fly machine suspension.
  const client = postgres(config.getDatabaseUrl(), { prepare: false, idle_timeout: 10 });
  const db = drizzle({ client, logger: true });
  console.log(`[CONNECT-DATABASE] connected database in ${Date.now() - start}ms`);
  return db;
}
