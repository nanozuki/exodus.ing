# src/routes/auth

The sign-in page: one button per sign-in provider (Telegram, Google, and
GitHub), each carrying the requested `next` destination through that provider's
round trip. A Telegram round trip passes through the handoff page in `telegram/`
on the way. The shared `[provider=identity_provider]/callback/` route finishes
it, and a new identity continues to `sign-up/`. Outside production builds the
page also links to the simulated login in `testing/`.

The same page, with `link` set, re-authenticates a signed-in user before linking
another sign-in method. [Authentication Flows](../../../docs/auth.md) shows the
flows.
