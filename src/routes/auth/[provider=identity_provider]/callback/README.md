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
search parameter that the account page explains. The intent never grants
anything by itself, and a callback whose flow preconditions fail never falls
back to signing in.
