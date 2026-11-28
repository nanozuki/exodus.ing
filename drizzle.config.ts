import { defineConfig } from 'drizzle-kit';

// Neon names the pooled host by appending `-pooler` to the first label of the direct host; every other connection setting
// is shared. Neon advises against running migrations through the pooler, which is PgBouncer in transaction mode. Hosts
// without the suffix, such as local PostgreSQL, pass through unchanged.
const host = process.env.PGHOST?.replace(/^([^.]+)-pooler\./, '$1.');

/**
 * drizzle-kit configuration for the PostgreSQL schema in `src/lib/server/db/schema.ts`, writing migrations to
 * `migrations/` with verbose output. Only the `public` schema is compared, which keeps drizzle-kit's own `drizzle`
 * schema out of push and pull. It connects with the `PG*` environment variables, read when this file is evaluated;
 * `PGSSLMODE=disable` turns SSL off, otherwise the driver default applies. A Neon pooled `PGHOST` is replaced by its
 * direct host, so the production release command migrates over a direct connection.
 */
export default defineConfig({
  schema: './src/lib/server/db/schema.ts',
  out: './migrations',
  verbose: true,
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    ssl: process.env.PGSSLMODE === 'disable' ? false : undefined,
    host: host!,
    port: Number(process.env.PGPORT),
    user: process.env.PGUSER!,
    password: process.env.PGPASSWORD!,
    database: process.env.PGDATABASE!,
  },
});
