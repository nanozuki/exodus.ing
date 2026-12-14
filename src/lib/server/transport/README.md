# src/lib/server/transport

Shared request handling for the entry-point layer (remote functions, route
handlers, and hooks): cookies, request data, redirect targets, and `App.Locals`.

- Put logic here only when two or more entry points share it (for example, a
  cookie one entry point writes and another reads).
- May call use cases and repositories; models, use cases, repositories, and
  adapters never import this directory.
- Keep module imports side-effect free: no database, network, or cookie
  operations on import.

See the
[request boundary conventions](../../../../docs/architecture.md#request-boundaries-and-remote-functions)
for what entry points decide versus use cases and adapters.
