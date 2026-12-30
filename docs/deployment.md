# Deployment

## Fly.io request origin

Read this guide when changing origin configuration or canonical redirects, or diagnosing production CSRF failures.

The public request path is browser → Cloudflare → Fly Proxy → Node. The Fly default domain also reaches the application directly through Fly Proxy. Cloudflare and Fly.io enforce HTTPS for public access. See [fly.toml](../fly.toml) for the repository-managed deployment settings.

### Origin configuration decision

Keep SvelteKit 3 `paths.origin` unset for this deployment. adapter-node 6 can derive the public origin from `Host` and its default `https` protocol. The observed proxy behavior requires no `PROTOCOL_HEADER`, `HOST_HEADER`, or `PORT_HEADER` override. `APP_URL` supplies the application's canonical URL; SvelteKit does not automatically use it as framework origin configuration.

In adapter-node 6, a fixed `paths.origin` also supplies the origin used to construct `request.url`. Fixing it to the canonical domain would hide visits to the Fly default domain from the application's origin comparison. See the [adapter-node documentation](https://svelte.dev/docs/kit/adapter-node#Environment-variables-PROTOCOL_HEADER-HOST_HEADER-and-PORT_HEADER).

### Production observations

On 2026-10-31, temporary server-hook diagnostics added in [PR #38](https://github.com/nanozuki/exodus.ing/pull/38) recorded these values before the application's host redirect:

| Request field        | Via Cloudflare        | Via Fly default domain        |
| -------------------- | --------------------- | ----------------------------- |
| `request.url`        | `https://exodus.ing/` | `https://exodus-ing.fly.dev/` |
| `Host`               | `exodus.ing`          | `exodus-ing.fly.dev`          |
| `X-Forwarded-Proto`  | `https`               | `https`                       |
| `X-Forwarded-Host`   | absent                | absent                        |
| `Fly-Forwarded-Port` | `443`                 | `443`                         |

Visiting the Fly default domain first reached `https://exodus-ing.fly.dev/`, then reached `https://exodus.ing/` after the application redirect. Both entry paths preserved the requested hostname at the application boundary. These observations came from the pre-migration deployment using SvelteKit 2.50.1 and adapter-node 5.5.2; they establish proxy behavior, not SvelteKit 3 remote-form compatibility or redirect status/path preservation.

### Revalidation

After changing the proxy chain, HTTPS policy, or adapter behavior:

1. Capture the fields in the table before host redirects for both public entry paths. Restrict diagnostics to these fields and strip query strings to keep OAuth credentials out of logs. Record the observations, then remove the temporary diagnostics.
2. Verify a real same-origin remote form submission succeeds without a CSRF 403.
3. Verify the Fly default domain redirects with the intended status and preserves the path and query string.

The SvelteKit 3 deployment requires steps 2 and 3 even if the proxy chain is unchanged. Revalidation passes when the form submission succeeds, the redirect matches the intended status and URL, and any required header observations are recorded with temporary diagnostics removed.

## Sign-in provider registration

Read this section when changing `APP_URL`'s origin or diagnosing a provider that refuses to start sign-in.

Each provider only accepts URLs registered for its OAuth client. Register the callback `/auth/<provider>/callback` on `APP_URL`'s origin with GitHub, Google, and Telegram. Telegram's in-app login is keyed by the page's origin rather than a callback, so BotFather's Login Widget must also list the origin itself, such as `https://exodus.ing`, among its Allowed URLs. [Telegram Handoff](auth.md#telegram-handoff) shows where each is used.

## Sibling app configuration

Read this section when adding or removing a sibling app, or diagnosing one that cannot see a signed-in user or a sign-in that returns to this app instead of the sibling. [Sibling Apps](auth.md#sibling-apps) shows the flow these settings serve.

Both settings live in [fly.toml](../fly.toml) and stay unset in development and tests, where the cookie stays host-only and `next` stays on `APP_URL`.

| Variable | Value | Effect |
| --- | --- | --- |
| `COOKIE_DOMAIN` | The parent domain shared with the sibling apps, such as `exodus.ing`. | The auth session cookie carries this `Domain`. |
| `TRUSTED_NEXT_ORIGINS` | Comma-separated URLs of the sibling apps, such as `https://ema.exodus.ing`. | A sign-in may return to these origins. |

Before pointing a new subdomain of `COOKIE_DOMAIN` at anything, confirm this project controls what it serves: the host receives every user's session token.

## Database migrations

Read this section when changing `src/lib/server/db/schema.ts`, writing a migration, or diagnosing a failed release. For drizzle-kit behavior, such as rename prompts or migrations from several branches, use the `drizzle` skill.

Production schema changes ship as migration folders in `migrations/`. Each deploy runs `node build/migrate.js` as the Fly.io release command, on a release machine with the new image, before any application machine is replaced. It applies, in one transaction, every folder whose name has no row in `drizzle.__drizzle_migrations`. A failure rolls back, stops the deploy, and leaves the previous release serving.

### Changing the schema

1. Edit `schema.ts`.
2. Run `pnpm db:generate`. It regenerates `src/lib/server/db/database.sql` and writes the new `migrations/<timestamp>_<name>/migration.sql`, which you review.
3. Run `pnpm pg:reset template`. Local and test databases are built from `database.sql`, not from migrations.
4. Commit the migration folder with `schema.ts` and `database.sql`. `pnpm check` (run by CI's **Static checks** job) fails while `schema.ts` differs from the migrations.

For a data migration, run `pnpm db:generate --custom --name=<name>` and write SQL into the generated `migration.sql`; drizzle-kit 1.0 runs SQL migrations only.

### Rules

- **Deployed migrations are permanent.** The migrator matches by folder name and never reruns or undoes a migration, so keep the folder name and contents of any migration that production has applied; correct it with a new migration. To change a migration production has not applied, including one whose release failed, fix its SQL or delete its folder and generate it again.
