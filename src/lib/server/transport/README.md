# src/lib/server/transport

Part of the entry-point layer: the request handling that several entry points
(remote functions, route handlers, and hooks) share. It covers cookies, request
data, redirect targets, and `App.Locals`; for example, a cookie one entry point
writes and another reads. Transport may call use cases and repositories; models,
use cases, repositories, and adapters never import it. Importing a module
performs no database, network, or cookie operation.

Follow the
[request boundary conventions](../../../../docs/architecture.md#request-boundaries-and-remote-functions)
for what entry points decide and what they leave to use cases and adapters.
