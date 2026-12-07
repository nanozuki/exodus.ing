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
`/auth` and linking back to `/console/account`, each with a notice. The intent
only routes the callback, and a callback whose flow preconditions fail never
falls back to signing in.

Each round trip keeps its own sign-in state, so sign-ins and links started in
several tabs, with one provider or several, finish independently. A callback
whose round trip expired or already finished changes nothing and returns the
viewer to where the flow started with a notice. Linking never touches a pending
sign-up.
