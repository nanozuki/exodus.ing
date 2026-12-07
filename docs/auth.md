# Authentication Flows

This shows how the authentication flows fit together; the doc comment of each
function named here is its contract. In the diagrams, `p`, `a`, and `b` stand
for providers and `<s>` for a round trip's OAuth `state`.

## State

| Cookie             | Holds                                                   | Lifetime      | Path                 |
| ------------------ | ------------------------------------------------------- | ------------- | -------------------- |
| `auth_session`     | The auth session token                                  | The session's | `/`                  |
| `pre_auth_session` | The token of a pending sign-up                          | 10 minutes    | `/`                  |
| `state.<s>`        | One provider round trip's `checks` and `intent` as JSON | 10 minutes    | `/auth/<p>/callback` |

The `pre_auth_session` table holds two kinds of short-lived, single-use rows: a
`sign_up` row for a verified identity that has no account yet, and an
`account_link` row, the grant that lets one re-authenticated user and auth
session link one provider.

- **One cookie per round trip.** Each redirect to a provider stores its state in
  a cookie named for its OAuth `state`, so sign-ins and links in several tabs
  finish independently. The path keeps these cookies off every other request.
  They need no count limit: a round trip starts only when the user presses a
  button, and its cookie expires after 10 minutes.
- **No database writes before verification.** Starting a sign-in writes only a
  cookie. Rows are created after a provider verifies an identity (`sign_up`) or
  after a signed-in user re-authenticates (`account_link`).
- **The intent routes; the server grants.** The `intent` in a state cookie only
  tells the callback which flow to continue. A `link` intent carries the
  `account_link` token, which works only for the user and auth session that
  re-authenticated, and only within that link round trip.
- **Linking leaves sign-up alone.** Linking never reads or writes the
  `pre_auth_session` cookie.

## Sign-in and Sign-up

`startSignIn` on `/auth` starts the round trip, and the shared callback
`/auth/<p>/callback` finishes it.

```text
 Browser                                     App                                Provider
    |                                         |                                     |
    | POST startSignIn {provider p, next}     |                                     |
    |---------------------------------------->|                                     |
    |                                         | checks = p.createAuthUrl()          |
    | 302 p's authorization URL               |                                     |
    | Set-Cookie state.<s> = {checks,         |                                     |
    |   sign_in next}, 10 min,                |                                     |
    |   Path=/auth/p/callback                 |                                     |
    |<----------------------------------------|                                     |
    | user authorizes                         |                                     |
    |------------------------------------------------------------------------------>|
    | 302 /auth/p/callback?code&state=<s>     |                                     |
    |<------------------------------------------------------------------------------|
    | GET /auth/p/callback                    |                                     |
    | Cookie: state.<s>                       |                                     |
    |---------------------------------------->|                                     |
    |                                         | takeSignInState: read and delete    |
    |                                         |   state.<s>                         |
    |                                         | verifyCallback(code, checks)        |
    |                                         |------------------------------------>|
    |                                         | verified identity                   |
    |                                         |<------------------------------------|
    |                                         | signInWithIdentity:                 |
    |                                         | [known identity] create session     |
    | 302 sanitizeNext(next)                  |                                     |
    | Set-Cookie auth_session                 |                                     |
    |<----------------------------------------|                                     |
    |                                         | [new identity] create pending       |
    |                                         |   sign-up (pre_auth_session         |
    |                                         |   sign_up, 10 min)                  |
    | 302 /auth/sign-up                       |                                     |
    | Set-Cookie pre_auth_session             |                                     |
    |<----------------------------------------|                                     |
```

A new identity continues on `/auth/sign-up`. There `cancelSignUp` deletes the
pending sign-up and its cookie and redirects to `/auth`, and `loadPageData`
redirects to `/auth` once no pending sign-up is live.

```text
 Browser                                     App
    |                                         |
    | GET /auth/sign-up                       |
    | Cookie: pre_auth_session                |
    |---------------------------------------->|
    |                                         | loadPageData: fetchPendingSignUp
    | form prefilled with provider hints      |
    |<----------------------------------------|
    | submitSignUp {username, name}           |
    |---------------------------------------->|
    |                                         | completeSignUp: create the user and
    |                                         |   its identity, delete the pending
    |                                         |   sign-up, create a session
    | 303 sanitizeNext(next)                  |
    | Set-Cookie auth_session                 |
    | delete pre_auth_session cookie          |
    |<----------------------------------------|
```

## Linking a Sign-in Method

The viewer first re-authenticates with a linked method `a`, then authorizes the
method `b` to link. The account page submits `startReauth` directly when the
viewer has one linked method, and otherwise sends them to
`/auth?providers=<linked methods>&link=b` to choose `a`.

```text
 Browser                                     App                                Provider
    |                                         |                                     |
    | POST startReauth {provider a, link b}   |                                     |
    |---------------------------------------->|                                     |
    |                                         | require login; a linked, b not      |
    |                                         | checks1 = a.createAuthUrl()         |
    | 302 a's authorization URL               |                                     |
    | Set-Cookie state.<s1> = {checks1,       |                                     |
    |   reauth target b}, 10 min,             |                                     |
    |   Path=/auth/a/callback                 |                                     |
    |<----------------------------------------|                                     |
    | user authorizes at a                    |                                     |
    |------------------------------------------------------------------------------>|
    | 302 /auth/a/callback?code&state=<s1>    |                                     |
    |<------------------------------------------------------------------------------|
    | GET /auth/a/callback                    |                                     |
    | Cookie: state.<s1>, auth_session        |                                     |
    |---------------------------------------->|                                     |
    |                                         | take and delete state.<s1>;         |
    |                                         | require the auth session            |
    |                                         | a.verifyCallback(code, checks1)     |
    |                                         |------------------------------------>|
    |                                         | identity at a                       |
    |                                         |<------------------------------------|
    |                                         | confirmReauthentication: it is the  |
    |                                         |   user's identity, and b is         |
    |                                         |   unlinked; create account_link     |
    |                                         |   {user, auth session, b}, 10 min   |
    |                                         |   -> token                          |
    |                                         | checks2 = b.createAuthUrl()         |
    | 302 b's authorization URL               |                                     |
    | Set-Cookie state.<s2> = {checks2,       |                                     |
    |   link token}, 10 min,                  |                                     |
    |   Path=/auth/b/callback                 |                                     |
    |<----------------------------------------|                                     |
    | user authorizes at b                    |                                     |
    |------------------------------------------------------------------------------>|
    | 302 /auth/b/callback?code&state=<s2>    |                                     |
    |<------------------------------------------------------------------------------|
    | GET /auth/b/callback                    |                                     |
    | Cookie: state.<s2>, auth_session        |                                     |
    |---------------------------------------->|                                     |
    |                                         | take and delete state.<s2>;         |
    |                                         | require the auth session            |
    |                                         | b.verifyCallback(code, checks2)     |
    |                                         |------------------------------------>|
    |                                         | identity at b                       |
    |                                         |<------------------------------------|
    |                                         | completeAccountLink: the token      |
    |                                         |   matches user, auth session and b; |
    |                                         |   delete account_link, add identity |
    | 302 /console/account?linked=b           |                                     |
    |<----------------------------------------|                                     |
```

## Unlinking a Sign-in Method

Unlinking needs no re-authentication: linking always does, and the viewer keeps
at least one method, so a stolen session cannot take the account over this way.

```text
 Browser                                     App
    |                                         |
    | account page shows each linked          |
    | method's subject                        |
    | POST unlinkIdentity {provider, subject} |
    |---------------------------------------->|
    |                                         | require login; deleteUserIdentity,
    |                                         |   in one transaction: lock the user,
    |                                         |   require another identity, delete
    |                                         |   the identity at provider with
    |                                         |   subject
    | deleted: refresh loadPageData           |
    | nothing deleted: form issue asking      |
    |   to refresh the page                   |
    |<----------------------------------------|
```

## When a Flow Cannot Continue

| Situation                                                                    | Result                                                                                                      |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| The provider returns without `code`: the user cancelled or it refused        | Sign-in: `/auth?error=sign_in_cancelled`, keeping `next`. Linking: `/console/account?error=link_cancelled`. |
| No state cookie matches: the round trip expired, or its callback already ran | Signed in: `/console/account?error=link_expired`. Otherwise: `/auth?error=sign_in_expired`.                 |
| A `reauth` or `link` callback without an auth session                        | UNAUTHORIZED, before the provider verifies anything                                                         |
| The re-authenticated identity is not the viewer's                            | `/console/account?error=reauth_mismatch`                                                                    |
| The viewer already has a method at the target provider                       | `/console/account?error=provider_taken`                                                                     |
| The identity to link belongs to an account                                   | `/console/account?error=identity_taken`                                                                     |
| The `account_link` grant is missing, expired, or another session's           | `/console/account?error=link_expired`                                                                       |
| A sign-up is submitted after its pending sign-up expired                     | `/auth?error=sign_up_expired`                                                                               |
| `startReauth` names a method the viewer no longer has                        | BAD_REQUEST                                                                                                 |
| An unlink targets a method that changed or is the last one                   | A form issue asking the viewer to refresh the page                                                          |

A cancelled or abandoned link leaves its `account_link` row to expire. Races
faster than a person can act, such as one callback sent twice at once, rely on
database constraints instead of their own handling: a user has at most one
identity per provider, an identity belongs to at most one user, and unlinking
locks the user row.
[Stale Pages and Concurrent Flows](architecture.md#stale-pages-and-concurrent-flows)
states this principle.
