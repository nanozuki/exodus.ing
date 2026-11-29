# src/routes/auth/[provider=identity_provider]/callback

The OAuth callback every sign-in provider shares, such as
`/auth/github/callback` and `/auth/google/callback`: signs in a known identity
and returns to the requested destination, or hands an unknown one to the sign-up
page.
