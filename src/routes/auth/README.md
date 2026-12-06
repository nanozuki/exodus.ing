# src/routes/auth

The sign-in page: one button per sign-in provider (Telegram, Google, and
GitHub), each carrying the requested `next` destination through that provider's
round trip. The shared `[provider=identity_provider]/callback/` route finishes
it, and a new identity continues to `sign-up/`. Outside production builds the
page also links to the simulated login in `testing/`.

The same page re-authenticates a signed-in user before linking another sign-in
method: the account page sends them here with `link` set to the provider to link
and `providers` listing their linked methods. The callback then chains straight
to the provider being linked.
