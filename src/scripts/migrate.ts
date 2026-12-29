import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { config } from '#lib/server/config.js';

// Neon advises against running migrations through its PgBouncer pooler.
const client = postgres(config.getDatabaseUrl({ direct: true }), { max: 1 });

try {
  await migrate(drizzle({ client }), { migrationsFolder: './migrations' });
} finally {
  await client.end();
}
