import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { config } from '#lib/server/config.js';
import type { AppDatabase } from '#lib/server/db/schema.js';
import { ensureDatabase, resetDatabase } from '../../../scripts/lib/database';

/** One test-owned database clone. */
export interface TestDatabase {
  db: AppDatabase;
  /**
   * Ends the pool and drops the clone.
   *
   * - Call in teardown, including after failures; repeated calls are safe.
   * - Never stops the shared PostgreSQL service or affects other databases.
   */
  close(): Promise<void>;
}

/**
 * Clones the seeded fixture template into an isolated database for a test suite and connects via a dedicated pool.
 *
 * - Each call gets a unique database name derived from `suite`, so concurrent callers never share a clone or touch the development database.
 * - Does not mutate connection environment variables.
 * - Propagates provisioning failures (including an outdated template, which is never reset silently) and closes any pool created before failure.
 */
export async function createTestDatabase(suite: string): Promise<TestDatabase> {
  const slug =
    suite
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^[^a-z0-9]+/, '')
      .slice(0, 16) || 'suite';
  const suffix = `test-${slug}-${randomUUID().replaceAll('-', '')}`;
  await resetDatabase(suffix);
  await ensureDatabase(suffix);
  const client = postgres(config.getDatabaseUrl({ database: `exodus-${suffix}` }));
  try {
    await client`SELECT 1`;
    const db = drizzle({ client });
    let cleanup: Promise<void> | undefined;
    return {
      db,
      close() {
        return (cleanup ??= (async () => {
          await client.end();
          await resetDatabase(suffix);
        })());
      },
    };
  } catch (error) {
    await client.end();
    throw error;
  }
}
