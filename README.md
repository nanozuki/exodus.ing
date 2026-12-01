# exodus.ing

An article site for friends.

## Architecture and Development Conventions

Read [Architecture and Development Conventions](docs/architecture.md) for code
placement, layer responsibilities, use-case contracts, remote-function
co-location, and repository rules.

## Development environment

Construct the dev environment with the following steps.

### Setup local environment

Use nix-direnv and pnpm to construct environment:

```shell
echo "use flake" > .envrc
direnv allow
pnpm install
```

### Setup environment variables

Put the following environment variables in `.envrc` file:

```
export GITHUB_CLIENT_ID=<your-github-client-id>
export GITHUB_CLIENT_SECRET=<your-github-client-secret>
export GOOGLE_CLIENT_ID=<your-google-client-id>
export GOOGLE_CLIENT_SECRET=<your-google-client-secret>
export TELEGRAM_CLIENT_ID=<your-telegram-client-id>
export TELEGRAM_CLIENT_SECRET=<your-telegram-client-secret>
```

Run `direnv allow` to load the environment variables.

For Telegram sign-in, get the credentials from **Login Widget** in
[@BotFather](https://t.me/botfather). Keep the default RS256 signing algorithm
and register `/auth/telegram/callback` on each deployed `APP_URL` origin as an
Allowed URL (for example, `https://exodus.ing/auth/telegram/callback`). Set both
Telegram environment variables before deploying. Telegram's authorization page
may offer to open the app; the website does not force an app launch.

### Setup database

PostgreSQL runs natively through Nix and Process Compose. No Docker setup is
needed.

```shell
pnpm dev                  # Ensure exodus-dev exists, then start Vite
pnpm test:e2e             # Recreate exodus-e2e, then run Playwright
pnpm pg:status            # Show local process status as JSON
pnpm pg:stop              # Stop PostgreSQL, preserving data
pnpm pg:reset dev         # Delete only exodus-dev
pnpm pg:reset template    # Delete the template and every exodus-* database
pnpm test:tooling         # Run the checkout tooling's tests (PostgreSQL scripts, E2E lock)
```

The service runs in the background at `127.0.0.1:62545`, uses username `exodus`
and password `exodus`, and stores data in `.direnv/pg`. The control socket is
`.direnv/pg.sock`. Run `nix run .#pg -- attach` to open its TUI.

The Nix devShell exports `APP_URL=http://localhost:5173` and the local
PostgreSQL connection variables below. Application code has no local defaults;
set these variables explicitly when running outside the devShell:

```shell
export PGHOST=127.0.0.1
export PGPORT=62545
export PGUSER=exodus
export PGPASSWORD=exodus
export PGSSLMODE=disable
export PGDATABASE=exodus-dev
```

`PGDATABASE` is the actual database name. Development and E2E commands set only
this variable to `exodus-dev` and `exodus-e2e`, respectively. The internal CLI
accepts suffixes: `tsx src/scripts/pg.ts start dev` ensures `exodus-dev` exists.
Drizzle's `db:*` commands use the same configuration; for example,
`PGDATABASE=exodus-dev pnpm db:studio`.

For production databases that support channel binding, set `PGSSLMODE=require`
and `PGCHANNELBINDING=prefer` in the application environment. The application
enables node-postgres channel binding when `PGCHANNELBINDING` is `prefer` or
`require`; both use it when the server offers it and allow fallback otherwise.
An unset value or `disable` leaves channel binding disabled. This setting
applies to application connections; Drizzle Kit commands do not read it.

Databases clone `exodus-template`, which contains the exported SQL schema and
shared seed data. The file `.direnv/pg_database_version` records a fingerprint
for the template and each clone, computed only from `database.sql` and
`src/lib/testing/data.ts`. No version metadata is inserted into the databases.
Outdated or incomplete databases produce an error; reset the named database and
rerun the original command. After changing the schema or seed, reset `template`
to delete the template and all `exodus-` databases, including development and
test databases. The cluster stays running and unrelated databases are preserved.
Resetting a single database removes its version entry; resetting the template
removes the version file. Reset only deletes state; the next ensure call
recreates it.

Tests can import `ensureDatabase(name)` from `src/scripts/lib/database.ts` to
prepare an isolated database and call `resetDatabase(name)` for cleanup. Connect
with `new Client({ database: "exodus-" + name })`; node-postgres reads the
remaining connection settings directly from `PG*`. Use unique suffixes per
concurrent worker or test case. `template` is reserved for resetting all project
databases; the old `all` argument is unsupported; other names allow 1–56
lowercase ASCII letters, digits, underscores and hyphens, starting with a letter
or digit. Resetting one database disconnects its clients.

Failures propagate without automatic repair. Inspect
`.direnv/pg-process-compose.log` and the process logs `.direnv/pg.log` and
`.direnv/pg-init.log` for startup failures. Management operations serialize
through `.direnv/pg-control.lock`; after a forcibly terminated script, check
that no management command is running before manually removing a stale lock
directory.

When upgrading an existing cluster created with the system username, changing
the flake does not recreate its roles or reset its password. Migrate the
existing role to `exodus` and set its password, or stop PostgreSQL and
explicitly recreate `.direnv/pg` after preserving any data you need. An old
template without a file version record requires `pnpm pg:reset template`, which
deletes all `exodus-` databases.

## Build

```shell
docker build .
# If you need cross-platform build, use the following command:
docker build --platform linux/amd64 .
```

## Continuous integration

[CI](.github/workflows/ci.yml) runs when a pull request is opened or updated,
and can also be started manually. Its jobs run in parallel on separate runners:

| Job      | Required check             | Scope                                                         |
| -------- | -------------------------- | ------------------------------------------------------------- |
| `check`  | Static checks              | Prettier, ESLint, type checks, and Node version consistency   |
| `docker` | Docker build               | Build the production Docker image                             |
| `test`   | Unit and integration tests | Vitest (including browser tests) and script integration tests |
| `e2e`    | E2E tests                  | Playwright journeys against a production build                |

The static and test jobs use `nix develop` with the committed `flake.lock`. The
shared [setup action](.github/actions/setup-project/action.yml) installs Nix,
restores the job's Nix cache, and installs dependencies with the frozen pnpm
lockfile. Test jobs use their own flake-managed PostgreSQL service and the
lockfile's Playwright Chromium. E2E global setup builds the application once.
Tests use placeholder OAuth credentials; failed runs retain diagnostics for
three days.

Configure the `main` ruleset to require a pull request, an up-to-date branch,
all four CI checks above, and GitGuardian Security Checks. Keep the check names
stable. The Docker check must be added to the existing ruleset on GitHub.
[Deploy](.github/workflows/deploy.yml) runs on pushes to `main`: Fly.io builds
and deploys the application using the internal HTTP health check configured in
`fly.toml`. It does not rerun the CI test suites. Deployments are serialized and
are not interrupted by later pushes.

Scheduled dependency updates use Renovate and GitHub auto-merge. Follow
[Dependency updates](docs/dependency-updates.md) to configure the GitHub App,
enable merging, or repair a failed update PR.

## Stack

- Svelte and SvelteKit
- PostgreSQL
- Drizzle ORM
- Remark, Rehype ecosystem
