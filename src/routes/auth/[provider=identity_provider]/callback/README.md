# src/routes/auth/[provider=identity_provider]/callback

The OAuth callback every sign-in provider shares, such as
`/auth/github/callback` and `/auth/google/callback`. The intent stored in the
provider's sign-in state chooses the flow:

- `sign_in`: signs in a known identity and returns to the requested destination,
  or hands an unknown one to the sign-up page.
- `reauth`: confirms the signed-in user's re-authentication and redirects to the
  provider being linked.
- `link`: links the verified identity to the signed-in user.

Linking flows end on `/console/account` with `linked=<provider>` or an `error`
search parameter that the account page explains. A provider that returns without
authorizing, because the user cancelled or it refused, sends sign-in back to
`/auth` and linking back to `/console/account`, each with a notice, and discards
any pending link. The intent never grants anything by itself, and a callback
whose flow preconditions fail never falls back to signing in.

Each provider keeps one round trip in progress, and a newer one replaces the
older. Replacement is one-way: a callback from a replaced round trip fails
without consuming, cancelling, or clearing the newer one, and linking never
touches a pending sign-up.
