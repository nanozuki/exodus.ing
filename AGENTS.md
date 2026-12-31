# Project Instructions

Before designing a feature, deciding where code belongs, changing or reviewing application code, or writing or reviewing tests, read [Architecture and Development Conventions](docs/architecture.md).

Before writing, editing, or reviewing code, read [Code Style](docs/code-style.md).

Before changing or reviewing an authentication flow (sign-in, sign-up, linking or unlinking a sign-in method, or a sibling app's use of this app's sessions) or its cookies and pre-auth sessions, read [Authentication Flows](docs/auth.md).

Before adding E2E coverage, testing pages, layouts, or components, or changing E2E fixtures or execution environment, read [E2E Testing](docs/e2e-testing.md).

Before changing request-origin configuration or canonical redirects, adding or removing a sibling app, changing the database schema or migrations, or diagnosing production CSRF failures or a failed release, read [Deployment](docs/deployment.md).

Before claiming work is done, run `pnpm verify` until it passes. Use `pnpm check` for fast static checks while iterating.

## Documentation

When creating or updating files under `docs/` or `AGENTS.md`, use the `mattpocock-skills:writing-for-agents` skill. Review and revise each changed document until a complete review pass finds no remaining actionable issues.

## Approval boundary

Work within the **agreed scope**: what the user asked for or approved, including plans, user-facing copy, and UI. Making the implementation meet the agreed scope stays within it, such as fixing a bug that breaks agreed behavior. When implementation, tests, or a review raise a problem or question that the agreed scope does not settle, including a gap or contradiction within it, report it to the user before changing anything for it: what you found, why it matters, the options, and your recommendation. Apply a fix after the user chooses one.

## Ownership and Git workflow

Use the user's configured Git identity and name branches after the work, such as `ci/parallel-checks`. Describe the change itself in branch names, commit messages (including trailers), and pull request titles, descriptions, and comments. Keep these free of agent, model, or AI tool names and attribution, including generated-by notices and agent co-author trailers.

Create pull requests in the ready-for-review state.
