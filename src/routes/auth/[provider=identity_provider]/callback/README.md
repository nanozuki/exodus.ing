# src/routes/auth/[provider=identity_provider]/callback

The OAuth callback every sign-in provider shares, such as
`/auth/github/callback` and `/auth/google/callback`. `GET` takes the provider's
redirect with an authorization code; `POST` takes the ID token that Telegram's
in-app login hands to the handoff page. The intent stored in the round trip's
sign-in state chooses the flow to continue: sign-in, the re-authentication that
starts a link, or the link itself.
[Authentication Flows](../../../../../docs/auth.md) shows each flow and the
notices it ends with.
