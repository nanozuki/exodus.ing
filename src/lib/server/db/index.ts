import type { AppDatabase } from './schema';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Config } from '#lib/server/config.js';

/**
 * Constructs the node-postgres Drizzle database from `config.database` with SQL logging, and logs how long
 * construction took. Issues no readiness query, so it does not confirm that PostgreSQL is reachable, and exposes no
 * pool cleanup.
 */
export async function getDatabase(config: Config): Promise<AppDatabase> {
  const start = Date.now();
  const db = drizzle({ connection: config.database, logger: true });
  console.log(`[CONNECT-DATABASE] connected database in ${Date.now() - start}ms`);
  return db;
}
