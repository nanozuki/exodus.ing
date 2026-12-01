# src/lib/server/adapters

Request-independent capabilities the application calls: sign-in providers, each
implementing `SignInProvider` (GitHub, Google, and Telegram), DNS TXT lookup,
the clock, and shared random values. Adapters do not import SvelteKit request or
cookie types. A sign-in provider generates and verifies the values its protocol
requires, such as the OAuth `state` and PKCE verifier; entry points keep those
values between the redirect and the callback, and use cases make the account and
session decisions.
