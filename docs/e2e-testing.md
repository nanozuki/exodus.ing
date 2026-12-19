# E2E Testing

Read this specification when adding E2E coverage or changing its fixtures or
execution environment. It defines the intended coverage, test structure, and
lifecycle; the tests under `e2e/` are the single source of truth for individual
scenarios.

## Responsibilities

E2E tests exercise user journeys through the browser, application server, and
real PostgreSQL database. They protect navigation, forms, permissions as
experienced by users, rendered results, and persistence across reloads.

Use one test for a coherent journey containing related operations and
assertions. Publishing and then editing an article can share a test; unrelated
account and article operations belong in separate tests. Each test runs
independently of test order and the results of other tests.

Assert observable behavior using accessible roles, labels, text, and meaningful
links. Keep selectors independent of styling classes and DOM nesting. Check the
results of writes immediately and after reloading.

Place exhaustive rule combinations in unit tests and database constraints,
transactions, concurrency, and direct-request authorization in integration
tests. Examples include Markdown parsing and sanitization, invite quota
calculations, session expiration, duplicate bookmark operations, and atomic
invitation redemption. Test JSON Feed through HTTP integration tests. Test
GitHub OAuth with controlled provider responses; ordinary E2E journeys start
with a prepared session. Add component tests for isolated editor or form
behavior when browser journeys would otherwise repeat many input combinations.

Pages and layouts compose remote functions and components, and E2E scenarios
cover the journeys through them. Give one a component test only for display
logic it decides itself, such as `+error.svelte` choosing a title for each
status.

## Test structure and reports

Write each E2E test so a reviewer can understand the journey by reading the test
file's titles alone. Follow the structure in `e2e/sign-up.test.ts`:

- **Test title:** State the journey's purpose in user-visible terms.
- **Step script:** Wrap browser interactions and assertions in native
  `test.step(title, async (step) => ...)` blocks so the step titles read in
  order as a complete script. Phrase each step title as the action and its
  user-visible outcome (a pure trigger step without a UI change names the event
  itself).
- **Step screenshots:** Inside each step that shows or changes the UI, call
  `attachScreenshot(step, page)` from `e2e/lib/fixtures.ts` while the step's key
  visual state is on screen. Scroll below-the-fold elements into view before
  capturing, and pass a distinct third argument `name` when a step captures more
  than one page or state. Captures use the viewport so screenshots reflect what
  a user sees on screen.

Every run writes a static HTML report to `playwright-report/` with each
screenshot nested under its step. Inspect it locally after any passing or
failing run with `pnpm exec playwright show-report`; CI uploads
`playwright-report/` only when the E2E job fails.

## Application and authentication

Build the application once per suite run. Run tests against the compiled
adapter-node output, using the same application entry point as deployment. Each
test starts its own application process with its database, a dedicated port, and
a matching public origin. Wait for readiness before browser operations.

For authenticated journeys, create a real session in that test's database and
install its cookie in the browser context. Exercise normal server-side session
validation and authorization. Multiple actors use separate browser contexts
sharing the test's application and database. Production behavior remains
enabled; the suite does not depend on the development-only simulated login page.

Sign-up journeys start where the OAuth callback hands over: store a sign-up
pre-auth session for a new identity in the test's database and install its
`pre_auth_session` cookie in the browser context.

## Database lifecycle

Use the existing PostgreSQL provisioning tools to clone the seeded template for
each test. Keep development data separate. Derive the database name solely from
the meaningful test name: `exodus-e2e-<test-slug>`. Normalize the name into the
supported character set and length. Check for slug collisions before execution
and report conflicting test names.

For every test, perform these steps in order. Run cleanup on setup and assertion
failures as well as success:

1. Delete its previous database, then clone a fresh database from the template.
2. Prepare scenario-specific data and authentication, and start its application
   process connected to that database.
3. Execute the browser journey and its assertions.
4. Stop the application and close test-owned database connections.
5. After success, delete the database. After failure, preserve any database
   created for the test, retain the browser trace, and report the database name
   alongside the failure.

The next execution of the same test deletes the previous failure's database.
Keep automatic retries disabled initially so that a retry does not erase the
failure under investigation. Prevent overlapping suite runs in the same
checkout, where identical test names would target the same databases. Different
tests may run concurrently with independent databases and application processes.

## External domain verification

Use the owner-provided domain `crows.moe` for the external-article journey. Its
configured TXT record is:

```text
exodus-site-verification=g8nlb5qg59n11wh6f7bpgnqc9wb2muaq
```

Prepare the test author with that verification code in the test database. Use an
HTTPS article URL on this domain; publishing the link verifies the hostname and
does not require fetching the linked article. Check the resulting link without
depending on the external page's content or availability.

To exercise verification failure first, give the author a different code,
submit, then set the matching code and reload the form before submitting again.
Change only the test database; the public DNS record remains unchanged.

This journey intentionally uses real DNS and depends on the record and resolver
being available. Preserve and report lookup failures rather than silently
skipping the case or substituting success. Cover DNS error variants and response
parsing with controlled responses in integration tests.
