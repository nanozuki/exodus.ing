# Project Instructions

Before designing a feature, deciding where code belongs, or changing or
reviewing application code, read
[Architecture and Development Conventions](docs/architecture.md).

Before writing, editing, or reviewing code, read
[Code Style](docs/code-style.md).

Before changing an exported declaration's signature or doc comment, writing
tests for one, or reviewing an implementation against its contract, use the
`contracts` skill in `.agents/skills/contracts/`.

Before changing or reviewing an authentication flow (sign-in, sign-up, or
linking or unlinking a sign-in method) or its cookies and pre-auth sessions,
read [Authentication Flows](docs/auth.md).

Before adding E2E coverage or changing its fixtures or execution environment,
read [E2E Testing](docs/e2e-testing.md).

Before changing request-origin configuration or canonical redirects, changing
the database schema or migrations, or diagnosing production CSRF failures or a
failed release, read [Deployment](docs/deployment.md).

Before starting a task from the agent workflow task list, or when a discussion
settles or raises a question about how agents produce code here, read and update
[Agent Workflow](docs/agent-workflow.md).

## Documentation

When creating or updating files under `docs/` or `AGENTS.md`, use the
`mattpocock-skills:writing-for-agents` skill. Review and revise each changed
document until a complete review pass finds no remaining actionable issues.

## Approval boundary

Work within the **agreed scope**: what the user asked for or approved, including
plans, contracts, user-facing copy, and UI. Making the implementation meet the
agreed scope stays within it, such as fixing a bug that makes code break an
approved contract. When implementation, tests, or a review raise a problem or
question that the agreed scope does not settle, including a gap or contradiction
within it, report it to the user before changing anything for it: what you
found, why it matters, the options, and your recommendation. Apply a fix after
the user chooses one.

Change the database schema in `src/lib/server/db/schema.ts` only when the user
initiates or approves the change. When another task needs it, present the
proposed diff and apply it after the user approves.

## Ownership and Git workflow

Use the user's configured Git identity and name branches after the work, such as
`ci/parallel-checks`. Describe the change itself in branch names, commit
messages (including trailers), and pull request titles, descriptions, and
comments. Keep these free of agent, model, or AI tool names and attribution,
including generated-by notices and agent co-author trailers.

Create pull requests in the ready-for-review state.
