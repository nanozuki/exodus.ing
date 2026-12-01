# src/routes/auth

The sign-in page: one button per sign-in provider (Google, GitHub, and
Telegram), each carrying the requested `next` destination through that
provider's round trip. The shared `[provider=identity_provider]/callback/` route
finishes it, and a new identity continues to `sign-up/`. Outside production
builds the page also links to the simulated login in `testing/`.
