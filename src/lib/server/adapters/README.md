# src/lib/server/adapters

Request-independent external and runtime capabilities: sign-in providers
(`SignInProvider`), DNS TXT lookup, the clock, and shared random values.

- Adapters must not import SvelteKit request or cookie types.
- Sign-in providers generate and verify protocol values (such as OAuth `state`
  and PKCE verifiers); entry points persist them across the redirect, and use
  cases make account and session decisions.
