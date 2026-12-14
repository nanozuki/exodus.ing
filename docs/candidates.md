# Candidates

Unpromoted observations from code reviews. Do not link this file from
`AGENTS.md` or other docs so agents do not load it; promote an entry to a rule
or review check only when it recurs.

- **Interface comment lecturing callers (`callers must ...`)**: State the
  function's own contract, preconditions, and boundaries rather than instructing
  callers on external workflows; phrasing like `callers must ...` is a red flag
  that the comment is either stating the obvious or leaking a cross-function
  workflow onto a single helper. _(Source: `src/lib/server/transport/auth.ts`
  `deleteSessionCookie`, 2026-12-13)_
- **Parameter requiring a specific acquisition procedure**: If a parameter must
  be obtained in one specific way (such as `appUrl` requiring the configured
  `APP_URL` from `getConfig()` rather than the request URL), either drop the
  parameter and obtain it inside the function, or make the function genuinely
  general and name the parameter for its role (such as `baseUrl` or
  `allowedOrigin`) instead of relying on a doc comment to police callers.
  _(Source: `src/lib/server/transport/auth.ts` `sanitizeNext`, 2026-12-13)_
