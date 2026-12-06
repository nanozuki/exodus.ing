# src/routes/console/account

Shows the viewer's account in one table: the username, edited in a dialog, and
each sign-in method with the provider's user ID for a linked one.

The viewer has at most one sign-in method per provider. Linking a provider first
re-authenticates the viewer with a method they already have, through
`startReauth` from the `/auth` page's remote; the OAuth callback returns here
with `linked` or `error` in the search parameters. Unlinking needs no
re-authentication, and the viewer always keeps at least one method.
