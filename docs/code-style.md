# Code Style

Apply this guide when writing or reviewing application code, tests, and tooling.

## Blank lines

Use one blank line between independent declarations and logical sections.
Functions, classes, and types normally form separate declarations. A function
assigned to a `const`, including a remote handler, can be an independent
operation too.

Keep related `const` and `let` declarations together, even at module scope.
Within functions and Svelte instance scripts, group related inputs, state,
derived values, and workflow steps into paragraphs. Separate groups when their
purpose changes. A multiline initializer alone does not create a new group.
Preserve declaration order when adjusting whitespace: initialization and async
boundaries can depend on it.

In Svelte, group `<script>` declarations as a function body and
`<script module>` declarations as module logic.

```typescript
const { count, pageSize, page }: Props = $props();

const totalPages = $derived(Math.ceil(count / pageSize));
const hasPrev = $derived(page > 1);
const hasNext = $derived(page < totalPages);
```

These module-level constants also form one group:

```typescript
const template = 'exodus-template';
const versionFile = new URL(
  '../../../.direnv/pg_database_version',
  import.meta.url,
);
const temporaryVersionFile = new URL(
  '../../../.direnv/pg_database_version.tmp',
  import.meta.url,
);
```

## Comments

Default to no comment. Write a comment only for information a reader cannot see
from the code itself.

- **Interface comments (for callers):** Open with a brief sentence stating what
  the declaration is or does. Then state when to use it, constraints, side
  effects, edge cases, lifecycle obligations, or expected thrown errors. Leave
  out what the name, signature, types, or project-wide conventions already
  express, as well as implementation details.
- **Implementation comments (for maintainers):** Summarize what a complex block
  accomplishes at a higher level when the code takes effort to parse, or explain
  why the code is written this way (such as a hidden assumption future edits
  must keep, or a quirk in a browser, library, or external system).
- **File overviews and directory `README.md`:** State why the file or directory
  exists, what belongs in it, and what does not. Leave them out when the
  filename and path already make that clear.

Keep comments scannable: use one or two short sentences for a single point; when
covering multiple independent points, separate them into short paragraphs or a
bullet list with one point per item.

Update or remove a comment when its explanation stops applying.

### Examples

Interface comment (abstraction summary plus caller caveats in a bullet list):

```typescript
/**
 * Builds an absolute, same-origin redirect URL from a user-supplied
 * post-sign-in `next` path.
 *
 * Use for every redirect to a user-supplied `next`:
 * - Pass the configured `APP_URL`, not the request URL (whose origin depends
 *   on the `Host` header).
 * - Falls back to `/` when `next` is absent, empty, or does not start with `/`.
 * - Does not otherwise normalize or validate `next`; strings like
 *   `//evil.example` remain paths on `appUrl`'s origin.
 */
export function sanitizeNext(next: string | undefined, appUrl: string): string
```

Implementation comment (external quirk):

```typescript
// Safari cancels in-flight fetch requests on cross-origin navigation, so
// submit natively instead of enhancing the form.
```

Directory `README.md` (responsibility boundary):

```markdown
# transport/

Shared HTTP request and response helpers (cookies, redirects, request parsing).

- Put logic here only when two or more entry points share it.
- Keep business rules out; call use cases or models instead.
```

### Syntax

Write interface comments in the form the language server shows on hover:
`/** */` directly above a TypeScript or JavaScript declaration,
`<!-- @component -->` for a Svelte component, and `/** */` on each member of its
`Props` type, with `@default` for a default value the caller needs. Write
implementation comments with `//`.

A file overview is a plain comment in the file's native syntax that opens with
the file's name as its subject, such as `// session.ts creates ...`, followed by
a blank line. It sits at the top level, apart from any declaration, and may
follow imports or required directives. A Svelte component's `@component` comment
takes its place.

Preserve required license notices and tool directives in the syntax their tools
recognize.

## Imports

Keep imports together, separated from the implementation by one blank line.

For local imports, use a relative path when the target file is in the same
directory as the importing file or has no configured alias. Otherwise, use the
configured alias, such as `#lib/...`. A child directory is a different
directory. This rule applies throughout the project, including standalone
scripts, tooling configuration, tests, and shared modules. Keep package imports
and framework aliases such as `$app/...` as provided by their owners.

Apply the same path convention to type-only imports, dynamic imports, and
module-mock specifiers. Filesystem paths and `new URL(..., import.meta.url)`
references are resource locations, not import specifiers.

## Review

For every changed file, check that each blank line marks a useful boundary and
every import follows the target location rule. Formatting tools handle syntax;
logical grouping and comments require reading the surrounding code.

### Comment review checklist

Review every added or modified comment in the diff, plus existing comments
adjacent to changed code (or every comment, file overview, and directory
`README.md` in the target directory during an audit). Do not request new
comments.

Flag a comment only when it fails one of these checks:

1. **Stale**: The comment contradicts the current code, signature, or behavior.

2. **Redundant**: Deleting the comment loses no information a reader can already
   get from the name, signature, types, filename/path, project conventions, or
   the code itself. An interface comment whose only content restates the
   signature fails this check; keep an opening summary sentence only when it
   clarifies an abstraction the name cannot convey or pairs with non-obvious
   caller information.

   ```typescript
   /** Finds a user by ID and returns the user or null. */
   export function findUserById(id: string): Promise<User | null>
   ```

   ```typescript
   // math.ts contains math helpers such as add and clamp.
   ```

3. **Leaked implementation**: An interface comment describes how the code works
   internally instead of what it does and what callers must watch out for.

   ```typescript
   /** Queries `users` with a LEFT JOIN on `roles` and caches the row in an LRU map. */
   export function getUserProfile(id: string): Promise<UserProfile>
   ```

4. **Agent noise**: An implementation comment narrates statements step-by-step,
   argues against an unshown alternative from a prior chat, or records edit
   history.

   ```typescript
   // Loop through items and filter out expired ones
   // Note: NOT using map here; previously this mutated the array
   ```

5. **Wall of text**: A comment or README section packs multiple independent
   constraints, edge cases, or caveats into one dense paragraph instead of short
   paragraphs or a bullet list.

   ```typescript
   /** Builds an absolute, same-origin redirect URL from a user-supplied post-sign-in `next` path, falling back to `/` when `next` is absent, empty, or does not start with `/`, without otherwise normalizing or validating `next` so strings like `//evil.example` remain paths on `appUrl`'s origin, and requires the configured `APP_URL` rather than the request URL whose origin depends on the `Host` header. */
   ```

Report only failing comments, one entry per finding:

- `<file>:<line>` **[Rule name]**: <one-sentence reason referencing the code or
  signature>. **Action**: `Delete` | `Split into bullets` |
  `Rewrite: <proposed text>`

If all checked comments pass, reply: `No comment issues found.`
