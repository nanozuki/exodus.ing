// auth.ts holds the authentication request handling that several entry points share: the auth session, pre-auth
// session, and sign-in state cookies, post-sign-in redirect targets, and `App.Locals`.

import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import type { Permission } from '#lib/models/role.js';
import type { IdentityProvider } from '#lib/models/user.js';
import { identityProviderSchema, userHasPermission, type LoggedInUser } from '#lib/models/user.js';
import { throwError } from '#lib/errors.js';
import { authChecksSchema } from '#lib/server/adapters/sign_in_provider.js';
import { db } from '#lib/server/registry.js';
import { clock } from '#lib/server/adapters/clock.js';
import { validateSession } from '#lib/server/use-cases/session.js';
import { findUserById } from '#lib/server/repositories/user.js';
import { getRolesOfUser } from '#lib/server/repositories/role.js';

const signInIntentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('sign_in'), next: z.string().optional() }),
  z.object({ kind: z.literal('reauth'), target: identityProviderSchema }),
  z.object({ kind: z.literal('link'), token: z.string() }),
]);

/**
 * What a provider round trip is for, which tells its callback which flow to continue. The intent only routes the
 * callback: each flow re-checks its own server-side preconditions.
 *
 * - `sign_in`: sign in or sign up, then go to `next`, unsanitized.
 * - `reauth`: the signed-in user re-authenticates before linking an identity at `target`.
 * - `link`: the signed-in user verifies the identity to link; `token` names the `account_link` pre-auth session that
 *   the `reauth` callback started, which accepts only that user and auth session. It travels only in this round trip's
 *   state, so it ends with the round trip.
 */
export type SignInIntent = z.infer<typeof signInIntentSchema>;

const signInStateSchema = z.object({ checks: authChecksSchema, intent: signInIntentSchema });

/** What a provider round trip keeps between the redirect and the callback: the provider's `checks` and the `intent`. */
export type SignInState = z.infer<typeof signInStateSchema>;

function signInStateCookie(provider: IdentityProvider, state: string): { name: string; path: string } {
  return { name: `state.${state}`, path: `/auth/${provider}/callback` };
}

/** Which session a session cookie carries; the cookie is named `<kind>_session`. */
export type SessionCookieKind = 'auth' | 'pre_auth';

/**
 * Sets the `kind` session cookie to the session token: path `/`, HTTP-only, SameSite lax, expiring at `expiresAt`, and
 * secure in production. Call only at request boundaries where cookie writes are permitted.
 */
export function setSessionCookie(
  cookies: Cookies,
  kind: SessionCookieKind,
  session: { token: string; expiresAt: Date },
): void {
  cookies.set(`${kind}_session`, session.token, {
    path: '/',
    secure: import.meta.env.PROD,
    httpOnly: true,
    sameSite: 'lax',
    expires: session.expiresAt,
  });
}

/** Returns the `kind` session cookie's token, unvalidated, or undefined when the request has none. */
export function readSessionCookie(cookies: Cookies, kind: SessionCookieKind): string | undefined {
  return cookies.get(`${kind}_session`);
}

/** Deletes the `kind` session cookie set by `setSessionCookie`; the stored session is the caller's to delete. */
export function deleteSessionCookie(cookies: Cookies, kind: SessionCookieKind): void {
  cookies.delete(`${kind}_session`, { path: '/' });
}

/**
 * Returns the absolute redirect target for a post-sign-in `next`: the origin of `appUrl` followed by `next` when it
 * starts with `/`, and by `/` otherwise, including when `next` is absent or empty. No `next` changes the host:
 * `//evil.example` and `/a/..//evil.example` stay paths on the app origin, while `@evil.example` and
 * `https://evil.example` become `/`. `next` is not otherwise normalized or validated. Pass the configured `APP_URL`,
 * not the request URL, whose origin depends on the request's `Host`. Every redirect to a user-supplied `next` goes
 * through this function.
 */
export function sanitizeNext(next: string | undefined, appUrl: string): string {
  // A leading `/` ends the authority, so nothing in `next` can change the host.
  const path = next?.startsWith('/') ? next : '/';
  return `${new URL(appUrl).origin}${path}`;
}

/**
 * Stores `state` as JSON in a cookie named `state.<checks.state>`, so each round trip in progress has its own cookie
 * and starting one, in any tab and with any provider, leaves the others in place. The cookie is HTTP-only, SameSite
 * lax, secure in production, and expires after ten minutes; its path is `provider`'s callback,
 * `/auth/<provider>/callback`, so no other request carries it. Call before redirecting to `provider`, so its callback
 * can read the state back with `takeSignInState`.
 */
export function setSignInState(cookies: Cookies, provider: IdentityProvider, state: SignInState): void {
  const { name, path } = signInStateCookie(provider, state.checks.state);
  cookies.set(name, JSON.stringify(state), {
    path,
    secure: import.meta.env.PROD,
    httpOnly: true,
    maxAge: 600,
    sameSite: 'lax',
  });
}

/**
 * Returns the state `setSignInState` stored for `provider`'s round trip whose `checks.state` is `state`, the
 * callback's `state` query parameter, and deletes that round trip's cookie whenever the request carries it, so each
 * round trip serves one callback. Returns null when no round trip in progress matches: `state` is null or empty, no
 * cookie carries it, as after the round trip expired or its callback already ran, or the cookie's contents are
 * malformed JSON, fail the schema, or hold another `checks.state`. Other round trips' cookies are left in place.
 */
export function takeSignInState(
  cookies: Cookies,
  provider: IdentityProvider,
  state: string | null,
): SignInState | null {
  if (!state) return null;
  const { name, path } = signInStateCookie(provider, state);
  const value = cookies.get(name);
  if (value === undefined) return null;
  cookies.delete(name, { path });
  let json: unknown;
  try {
    json = JSON.parse(value);
  } catch {
    return null;
  }
  const result = signInStateSchema.safeParse(json);
  return result.success && result.data.checks.state === state ? result.data : null;
}

async function loadSession(event: RequestEvent): Promise<{ user: LoggedInUser; sessionId: string } | null> {
  const token = readSessionCookie(event.cookies, 'auth');
  if (!token) {
    return null;
  }
  const result = await validateSession({ db, clock }, { token });
  if (!result) {
    return null;
  }
  if (result.refresh) {
    setSessionCookie(event.cookies, 'auth', { token, expiresAt: result.session.expiresAt });
  }
  const [user, roles] = await Promise.all([
    findUserById(db, result.session.userId),
    getRolesOfUser(db, result.session.userId),
  ]);
  return user ? { user: { ...user, roles }, sessionId: result.session.id } : null;
}

/**
 * Populates `event.locals` from the `auth_session` cookie: `loggedInUser`, `authSessionId`, `requireLoggedInUser`,
 * `hasPermission`, and `requirePermission`. When session validation extends the session, rewrites the cookie with the
 * same token and the new expiry. A missing or invalid session, or one whose user no longer exists, yields a null user
 * and a null `authSessionId`; invalid cookies
 * are left in place. `requireLoggedInUser` throws UNAUTHORIZED and `requirePermission` throws UNAUTHORIZED or
 * FORBIDDEN, each labeled with the given operation. Database errors propagate.
 */
export async function attachLocals(event: RequestEvent): Promise<void> {
  const loaded = await loadSession(event);
  const loggedInUser = loaded?.user ?? null;

  function requireLoggedInUser(operation: string): LoggedInUser {
    if (!loggedInUser) {
      return throwError('UNAUTHORIZED', { operation });
    }
    return loggedInUser;
  }

  function hasPermission(p: Permission): boolean {
    return userHasPermission(loggedInUser, p);
  }

  function requirePermission(p: Permission, operation: string): LoggedInUser {
    const user = requireLoggedInUser(operation);
    if (hasPermission(p)) {
      return user;
    }
    return throwError('FORBIDDEN', { operation });
  }

  Object.assign(event.locals, {
    loggedInUser,
    authSessionId: loaded?.sessionId ?? null,
    requireLoggedInUser,
    hasPermission,
    requirePermission,
  });
}
