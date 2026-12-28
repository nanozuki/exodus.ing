import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { getDatabaseConfig } from '#lib/server/config.js';

const { channelBinding, host, ...connection } = getDatabaseConfig();
const client = postgres({
  ...connection,
  // Neon advises against running migrations through its PgBouncer pooler.
  host: host.replace('-pooler', ''),
  channel_binding: channelBinding,
  max: 1,
});

try {
  await migrate(drizzle({ client }), { migrationsFolder: './migrations' });
} finally {
  await client.end();
}
