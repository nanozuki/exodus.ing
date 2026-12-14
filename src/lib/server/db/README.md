# src/lib/server/db

PostgreSQL connection construction, schema declarations, inferred storage row
types, and the generated SQL schema for local database tooling.

- Consumers are repositories, the server composition boundary, and database
  management scripts; keep business workflows and repository composition in
  their owning modules.
- `database.sql` is generated from `schema.ts` by `pnpm db:generate` alongside
  each migration—edit `schema.ts` and regenerate rather than editing it
  directly.
- Provisioning runs `database.sql` only in a newly created template database;
  its unconditional `CREATE` statements do not upgrade existing databases.
- Production schema changes belong in `migrations/`; see
  [Database migrations](../../../../docs/deployment.md#database-migrations).
