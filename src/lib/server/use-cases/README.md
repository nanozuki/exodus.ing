# use-cases/

Server business operations that need external capabilities.

- Take `deps` (only the capabilities the operation uses) and `params` (trusted
  actors, verified provider identities, parsed URLs, and other
  request-independent values); request entry points supply `clock` from
  `adapters/clock.ts`.
- Do not read the service registry, environment variables, or the current time;
  keep request context, cookies, redirects, and remote-query refreshes at
  request boundaries, and leave transactions and persistence consistency to
  repositories.
- Let repository and adapter failures propagate; throw tagged application errors
  for expected business failures, with field keys for correctable input.
- Keep markdown compilation and business calculations inside the operation that
  needs them; export a separate function only for a business scenario shared by
  multiple callers.
