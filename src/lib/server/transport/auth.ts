import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import type { Permission } from '#lib/models/role.js';
import type { IdentityProvider } from '#lib/models/user.js';
import { identityProviderSchema, userHasPermission, type LoggedInUser } from '#lib/models/user.js';
import { throwError } from '#lib/errors.js';
import { authChecksSchema } from '#lib/server/adapters/sign_in_provider.js';
import { getConfig } from '#lib/server/config.js';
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

export type SignInState = z.infer<typeof signInStateSchema>;

function signInStateCookie(provider: IdentityProvider, state: string): { name: string; path: string } {
  return { name: `state.${state}`, path: `/auth/${provider}/callback` };
}

export type SessionCookieKind = 'auth' | 'pre_auth';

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

export function readSessionCookie(cookies: Cookies, kind: SessionCookieKind): string | undefined {
  return cookies.get(`${kind}_session`);
}

export function deleteSessionCookie(cookies: Cookies, kind: SessionCookieKind): void {
  cookies.delete(`${kind}_session`, { path: '/' });
}

/**
 * Builds an absolute redirect URL on the configured `APP_URL` origin from a user-supplied post-sign-in `next` path.
 *
 * Use for every redirect to a user-supplied `next`:
 * - Falls back to `/` when `next` is absent, empty, or does not start with `/`.
 * - Does not otherwise normalize or validate `next`; strings like `//evil.example` remain paths on the `APP_URL` origin.
 */
export function sanitizeNext(next: string | undefined): string {
  // A leading `/` ends the authority, so nothing in `next` can change the host.
  const path = next?.startsWith('/') ? next : '/';
  return `${new URL(getConfig().appUrl).origin}${path}`;
}

/**
 * Stores provider round-trip state before redirecting to `provider`, to be consumed by `takeSignInState`.
 *
 * - Keyed per round trip (`checks.state`), so concurrent flows across tabs or providers do not overwrite each other.
 * - Scoped to `provider`'s callback and expires after 10 minutes.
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
 * Consumes and returns the state stored by `setSignInState` for a callback's `state` query parameter.
 *
 * - Single-use: deletes the matching cookie whenever present (even if invalid), leaving other round trips untouched.
 * - Returns `null` when `state` is missing, expired, already consumed, or invalid.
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
 * Populates `event.locals` with the current user, session ID, and auth/permission guards for the request.
 *
 * - Refreshes the auth session cookie when validation extends the session.
 * - Sets `loggedInUser` and `authSessionId` to `null` when the session is missing, invalid, or its user no longer
 *   exists; leaves invalid cookies in place.
 * - `requireLoggedInUser` throws `UNAUTHORIZED` and `requirePermission` throws `UNAUTHORIZED` or `FORBIDDEN`, labeled
 *   with the given operation.
 * - Database errors propagate.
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
