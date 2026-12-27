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
- **Chat reply compressed past what the reader can follow**: Seen in two forms
  in one session. A label was used without saying what it refers to: "四个工具"
  for Claude Code, Codex, Antigravity, and pi, picked up from
  `docs/agent-workflow.md`. Table cells were clipped into phrases that are not
  sentences: "照它" for "按项目指示写" and "照历史" for "按历史提交的格式写".
  Both come from writing as if the reader could see the writer's working
  context. This applies to every project, so the rule would go in the global
  `AGENTS.md`. Proposed wording:

  ```markdown
  ## Writing for Me

  Write for a reader who cannot see your working context: the files you read,
  the labels you picked up or made up along the way, and earlier turns I may
  have forgotten.

  - The first time you mention a group or a label, say what it refers to. Write
    "the four agents I use (Claude Code, Codex, Antigravity, and pi)" before you
    shorten it to "the four tools".
  - Write complete sentences, including in table cells and list items. Write
    "按项目指示写", not "照它". When a cell cannot hold a complete sentence, use
    a list or a paragraph instead of a table.
  ```

  _(Source: chat session about agent instructions, 2026-12-27)_
