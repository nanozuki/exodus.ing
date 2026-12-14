# repositories/

Database reads, writes, model mapping, and internal transactions. Follow the
[repository conventions](../../../../docs/architecture.md#repositories) for
function structure, data shapes, naming, errors, and transactions.

- Keep permissions, business decisions, quota calculation, session lifetime
  policy, request context, cookies, DNS, and frontend state out; those belong to
  use cases and callers.
- Export each operation as a standalone function taking `AppDatabase` first,
  with operation-specific object inputs as `XxxParams`; importing a module must
  not run queries.
- Generate storage identifiers and persistence timestamps here, and run every
  operation through `wrap` in `utils.ts` for logging and error normalization.
- Return paginated results from one consistent snapshot, echoing `pageNumber`
  and `pageSize` and returning empty `items` past the last page.
