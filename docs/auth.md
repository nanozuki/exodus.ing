# Authentication Flows

This shows how the authentication flows fit together; each function named here documents its behavior in its doc comment. In the diagrams, `p`, `a`, and `b` stand for providers and `<s>` for a round trip's OAuth `state`.

## State

| Cookie             | Holds                                                   | Lifetime      | Path                 |
| ------------------ | ------------------------------------------------------- | ------------- | -------------------- |
| `auth_session`     | The auth session token                                  | The session's | `/`                  |
| `pre_auth_session` | The token of a pending sign-up                          | 10 minutes    | `/`                  |
| `state.<s>`        | One provider round trip's `checks` and `intent` as JSON | 10 minutes    | `/auth/<p>/callback` |

The `pre_auth_session` table holds two kinds of short-lived, single-use rows: a `sign_up` row for a verified identity that has no account yet, and an `account_link` row, the grant that lets one re-authenticated user and auth session link one provider.

- **The auth session cookie spans the app's subdomains.** `auth_session` carries the `APP_URL` host as its `Domain`, so [sibling apps](#sibling-apps) on its subdomains receive it. The other cookies stay host-only, and so does `auth_session` when that host is `localhost` or an IP address, where cookies already reach every port.
- **One cookie per round trip.** Each round trip stores its state in a cookie named for its OAuth `state` when it starts, so sign-ins and links in several tabs finish independently. The path keeps these cookies off every other request. They need no count limit: a round trip starts only when the user presses a button, and its cookie expires after 10 minutes.
- **No database writes before verification.** Starting a sign-in writes only a cookie. Rows are created after a provider verifies an identity (`sign_up`) or after a signed-in user re-authenticates (`account_link`).
- **The intent routes; the server grants.** The `intent` in a state cookie only tells the callback which flow to continue, and a callback whose flow preconditions fail never falls back to signing in. A `link` intent carries the `account_link` token, which works only for the user and auth session that re-authenticated, and only within that link round trip.
- **Linking leaves sign-up alone.** Linking never reads or writes the `pre_auth_session` cookie.

## Sign-in and Sign-up

`startSignIn` on `/auth` starts the round trip, and the shared callback `/auth/<p>/callback` finishes it. Telegram's `createAuthUrl` returns this app's handoff page instead of Telegram's authorization page; [Telegram Handoff](#telegram-handoff) shows the steps it adds.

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

A new identity continues on `/auth/sign-up`. A browser keeps one pending sign-up at a time, so one person ends with one account; a newer sign-up replaces the older, and a page still showing the older one changes nothing. There `cancelSignUp` deletes the pending sign-up and its cookie and redirects to `/auth`, and `loadPageData` redirects to `/auth` once no pending sign-up is live.

```text
 Browser                                     App
    |                                         |
    | GET /auth/sign-up                       |
    | Cookie: pre_auth_session                |
    |---------------------------------------->|
    |                                         | loadPageData: fetchPendingSignUp
    | form with the pending sign-up id,       |
    |   prefilled from provider hints         |
    |<----------------------------------------|
    | submitSignUp {id, username, name}       |
    |---------------------------------------->|
    |                                         | [cookie names a live sign-up other
    |                                         |   than id] 303 /auth?error=changed
    |                                         | [otherwise] completeSignUp: create
    |                                         |   the user and its identity, delete
    |                                         |   the pending sign-up, create a
    |                                         |   session
    | 303 sanitizeNext(next)                  |
    | Set-Cookie auth_session                 |
    | delete pre_auth_session cookie          |
    |<----------------------------------------|
```

## Sibling Apps

A sibling app is a separate application on a subdomain of this app's domain, such as `ema.exodus.ing`, that uses this app's accounts instead of its own. It shares no database or code with this app: it holds only the visitor's `auth_session` cookie, which it forwards and never interprets. [Sibling apps](deployment.md#sibling-apps) says what admits one.

```text
 Browser                         Sibling app                          App
    |                                 |                                 |
    | GET a page                      |                                 |
    | Cookie: auth_session            |                                 |
    |-------------------------------->|                                 |
    |                                 | GET /auth/session               |
    |                                 | Cookie: as received             |
    |                                 |-------------------------------->|
    |                                 |                                 | hooks: attachLocals
    |                                 | {user: {id, username, name}}    |
    |                                 |   or {user: null}               |
    |                                 |<--------------------------------|
    | [user] the page                 |                                 |
    | [null] a sign-in link to        |                                 |
    |   /auth?next=<sibling URL>      |                                 |
    |<--------------------------------|                                 |
    | GET /auth?next=<sibling URL>                                      |
    |------------------------------------------------------------------>|
    | Sign-in and Sign-up, as above; `sanitizeNext` keeps the sibling   |
    |   URL because its host is a subdomain of this app's               |
    | 302 <sibling URL>                                                 |
    | Set-Cookie auth_session; Domain=<APP_URL host>                    |
    |<------------------------------------------------------------------|
```

- **Every subdomain is trusted.** Each subdomain of the `APP_URL` host receives the session token and can act as the user here, and a sign-in may return to any of them over `APP_URL`'s scheme. Every such host must be an app this project controls.
- **A session from before the cookie carried a `Domain` stays host-only until it is rewritten.** Its user appears signed out to a sibling app and signs in again from there. Each write of the cookie (sign-in, sign-up, renewal) sets the `Domain` form and deletes the host-only one, and signing out deletes both.
- **A renewal during `/auth/session` extends the session without reaching the browser.** The sibling app drops the response's `Set-Cookie`; the browser's cookie is rewritten on the user's next visit to this app.

## Linking a Sign-in Method

The viewer first re-authenticates with a linked method `a`, then authorizes the method `b` to link. The account page submits `startReauth` directly when the viewer has one linked method, and otherwise sends them to `/auth?providers=<linked methods>&link=b` to choose `a`.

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

Unlinking needs no re-authentication: linking always does, and the viewer keeps at least one method, so a stolen session cannot take the account over this way.

```text
 Browser                                     App
    |                                         |
    | account page shows each linked          |
    | method by name; the form carries its    |
    | subject                                 |
    | POST unlinkIdentity {provider, subject} |
    |---------------------------------------->|
    |                                         | require login; deleteUserIdentity,
    |                                         |   in one transaction: lock the user,
    |                                         |   require another identity, delete
    |                                         |   the identity at provider with
    |                                         |   subject
    | deleted: 303                            |
    |   /console/account?unlinked=<provider>  |
    | nothing deleted: 303                    |
    |   /console/account?error=changed        |
    |<----------------------------------------|
```

## Telegram Handoff

Telegram's in-app browser ignores the app link that Telegram's authorization page opens, so its users could not sign in there. Every Telegram round trip therefore starts at the handoff page `/auth/telegram`: sign-in, the re-authentication before a link, and the link a re-authentication chains to. The page picks the path for the browser it runs in. Entry points, intents, and the state cookie stay as in the flows above; only the way back to the callback differs.

```text
 Browser                                     App                                Telegram
    |                                         |                                     |
    | POST startSignIn or startReauth         |                                     |
    |   {provider telegram}                   |                                     |
    |---------------------------------------->|                                     |
    |                                         | url, checks =                       |
    |                                         |   telegram.createAuthUrl(); checks  |
    |                                         |   hold state, codeVerifier, nonce   |
    | 302 /auth/telegram?state=<s>            |                                     |
    |   &code_challenge&nonce                 |                                     |
    | Set-Cookie state.<s>, 10 min,           |                                     |
    |   Path=/auth/telegram/callback          |                                     |
    |<----------------------------------------|                                     |
    | GET /auth/telegram?...                  |                                     |
    |---------------------------------------->|                                     |
    |                                         | loadPageData: telegram.handoff ->   |
    |                                         |   authorization URL, client ID      |
    | handoff page                            |                                     |
    |<----------------------------------------|                                     |
    | [no TelegramWebviewProxy] inline        |                                     |
    |   script: location.replace(             |                                     |
    |   authorization URL); continues as      |                                     |
    |   in Sign-in and Sign-up                |                                     |
    | [in-app] load telegram-login.js,        |                                     |
    |   connectInAppLogin: oauth_request {}   |                                     |
    |   -> oauth_supported, else after 1 s    |                                     |
    |   the same location.replace             |                                     |
    | Telegram.Login.auth({client_id,         |                                     |
    |   nonce})                               |                                     |
    |------------------------------------------------------------------------------>|
    | client prompt; oauth_result_confirmed   |                                     |
    |   -> id_token, or oauth_result_failed   |                                     |
    |<------------------------------------------------------------------------------|
    | [confirmed] POST /auth/telegram/        |                                     |
    |   callback {state, id_token}            |                                     |
    | Cookie: state.<s>                       |                                     |
    |---------------------------------------->|                                     |
    |                                         | take and delete state.<s>; for      |
    |                                         |   reauth or link, require the auth  |
    |                                         |   session                           |
    |                                         | telegram.verifyIdToken(id_token,    |
    |                                         |   checks): signature, iss, aud,     |
    |                                         |   exp, nonce = checks.nonce         |
    |                                         | continue the intent as GET does     |
    | 302 as GET                              |                                     |
    |<----------------------------------------|                                     |
    | [failed] GET /auth/telegram/callback    |                                     |
    |   ?state=<s>: cancelled, as GET         |                                     |
```

- **The nonce binds the ID token to the round trip.** The in-app login has no `state` or PKCE at Telegram, which keys it by the page's origin instead.
- **The ID token travels only in a same-origin form POST**, never in a URL.
- **Older clients fall back.** A client without in-app support gets Telegram's authorization page, where sign-in still dead-ends.

## Error Notices

A flow that cannot continue returns to a page with an `error` search parameter, and the page shows the notice below. Each notice names the root cause, not the step that failed. The doc comments of the callback's `GET` and `POST`, `startReauth`, `submitSignUp`, `cancelSignUp`, and `unlinkIdentity` define exactly when each is set.

| `error` | Page | Root cause | Notice |
| --- | --- | --- | --- |
| `cancelled` | `/auth` or `/console/account` | The provider returned without authorizing: the user cancelled or the provider refused. | 已取消授权 |
| `changed` | `/auth` or `/console/account` | A stale page acted on an item that changed in another tab: a replaced pending sign-up, or a sign-in method that changed or is the last one. | 授权信息已变更，请重试 |
| `expired` | `/auth` or `/console/account` | The flow timed out or already finished: no state cookie matches the callback, the `account_link` grant is gone, or the pending sign-up is gone. | 操作已超时，请重试 |
| `reauth_mismatch` | `/console/account` | The account used to verify identity is not linked to the viewer's Exodus account. | 验证身份的账户未绑定到 Exodus |
| `provider_taken` | `/console/account` | The viewer already has a sign-in method at the provider being linked. | 已绑定过该登录方式，绑定中止 |
| `identity_taken` | `/console/account` | The account to link already belongs to another user. | 该账户已被其他用户绑定 |

A cancelled or abandoned link leaves its `account_link` row to expire. Races faster than a person can act, such as one callback sent twice at once, rely on database constraints instead of their own handling: a user has at most one identity per provider, an identity belongs to at most one user, and unlinking locks the user row. [Stale Pages and Concurrent Flows](architecture.md#stale-pages-and-concurrent-flows) states this principle.
