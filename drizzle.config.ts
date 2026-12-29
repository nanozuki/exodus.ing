import { defineConfig } from 'drizzle-kit';
import { config } from '#lib/server/config.js';

/**
 * drizzle-kit configuration for the PostgreSQL schema in `src/lib/server/db/schema.ts`, writing migrations to
 * `migrations/` with verbose output. Only the `public` schema is compared, which keeps drizzle-kit's own `drizzle`
 * schema out of push and pull. Connects over a direct `DATABASE_URL` so Neon migrations bypass the pooler.
 */
export default defineConfig({
  schema: './src/lib/server/db/schema.ts',
  out: './migrations',
  verbose: true,
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    url: config.getDatabaseUrl({ direct: true }),
  },
});
