import type { AppDatabase } from './schema';
import { drizzle } from 'drizzle-orm/node-postgres';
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
  const db = drizzle({ connection: config.database, logger: true });
  console.log(`[CONNECT-DATABASE] connected database in ${Date.now() - start}ms`);
  return db;
}
