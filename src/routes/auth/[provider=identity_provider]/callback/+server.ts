import type { RequestEvent } from '@sveltejs/kit';
import type { IdentityProvider } from '#lib/models/user.js';
import { throwError } from '#lib/errors.js';
import type { AuthResponse } from '#lib/server/adapters/sign_in_provider.js';
import {
  deleteSessionCookie,
  readSessionCookie,
  sanitizeNext,
  setSessionCookie,
  setSignInState,
  takeSignInState,
} from '#lib/server/transport/auth.js';
import { getConfig } from '#lib/server/config.js';
import { db, signInProviders } from '#lib/server/registry.js';
import { clock } from '#lib/server/adapters/clock.js';
import { random } from '#lib/server/adapters/random.js';
import { completeAccountLink, confirmReauthentication, signInWithIdentity } from '#lib/server/use-cases/user.js';

/**
 * Handles the callback of the `provider` route parameter, such as `/auth/google/callback`; the route matches only a
 * supported provider. Takes that provider's stored sign-in state, deleting its cookie on every path. A missing `code`
 * or `state` query parameter, a `state` other than the stored one, or a missing or invalid state cookie throws
 * BAD_REQUEST. Otherwise has that provider verify an `AuthResponse` of the callback's `code` and its `iss`, when
 * present, with the stored checks, then continues the stored intent. Every redirect is 302 to an absolute URL on the
 * `APP_URL` origin, except the `reauth` chain to the target provider, and failures propagate to SvelteKit's default
 * error handling.
 *
 * - `sign_in`: passes the verified identity and its hints to `signInWithIdentity` with the intent's `next`. A known
 *   identity gets the auth cookie and a redirect to the sanitized `next`. An unknown identity gets the pre-auth cookie
 *   and a redirect to `/auth/sign-up`; no user is created.
 * - `reauth` and `link` require a valid auth session, throwing UNAUTHORIZED without one before the provider verifies
 *   anything, so the one-time code stays unspent; they pass the session's user and ID to the use case. Their failures redirect to `/console/account?error=<code>`.
 * - `reauth`: `confirmReauthentication` with the intent's `target`. On `confirmed`, sets the pre-auth cookie to the
 *   `account_link` token, stores the checks from `target`'s authorization URL with a `link` intent as `target`'s
 *   sign-in state, and redirects to that URL. `reauth_mismatch` and `provider_taken` are the error codes.
 * - `link`: `completeAccountLink` with the pre-auth cookie's token, then deletes that cookie on every outcome. `linked`
 *   redirects to `/console/account?linked=<provider>`; `identity_taken` and `provider_taken` are the error codes, and
 *   a missing cookie or a null result is `link_expired`.
 */
export async function GET(request: RequestEvent<{ provider: IdentityProvider }>): Promise<Response> {
  const { provider } = request.params;
  const { checks, intent } = takeSignInState(request.cookies, provider);
  const code = request.url.searchParams.get('code');
  const state = request.url.searchParams.get('state');
  const iss = request.url.searchParams.get('iss') || undefined;

  if (!code || !state) {
    return throwError('BAD_REQUEST', 'OAuth 验证错误: code or state is empty');
  }
  if (state !== checks.state) {
    return throwError('BAD_REQUEST', 'OAuth 验证错误: invalid state');
  }
  // Linking flows act for the signed-in user, so check before spending the provider's one-time code.
  const actor = intent.kind === 'sign_in' ? null : requireActor(request.locals);

  const authResponse: AuthResponse = { code, iss };
  const verified = await signInProviders[provider].verifyCallback({ response: authResponse, checks });

  const { appUrl } = getConfig();
  const origin = new URL(appUrl).origin;
  if (intent.kind === 'sign_in') {
    const result = await signInWithIdentity({ db, clock, random }, { ...verified, next: intent.next });
    if (result.status === 'signed_in') {
      setSessionCookie(request.cookies, 'auth', { token: result.token, expiresAt: result.session.expiresAt });
      return found(sanitizeNext(intent.next, appUrl));
    }
    setSessionCookie(request.cookies, 'pre_auth', { token: result.token, expiresAt: result.session.expiresAt });
    return found(`${origin}/auth/sign-up`);
  }

  const account = (query: string) => found(`${origin}/console/account?${query}`);
  if (intent.kind === 'reauth') {
    const result = await confirmReauthentication(
      { db, clock, random },
      { ...actor!, identity: verified.identity, target: intent.target },
    );
    if (result.status !== 'confirmed') return account(`error=${result.status}`);
    setSessionCookie(request.cookies, 'pre_auth', { token: result.token, expiresAt: result.session.expiresAt });
    const { url, checks: targetChecks } = await signInProviders[intent.target].createAuthUrl();
    setSignInState(request.cookies, intent.target, { checks: targetChecks, intent: { kind: 'link' } });
    return found(url.toString());
  }

  const token = readSessionCookie(request.cookies, 'pre_auth');
  deleteSessionCookie(request.cookies, 'pre_auth');
  const result = token
    ? await completeAccountLink({ db, clock }, { ...actor!, token, identity: verified.identity })
    : null;
  if (!result) return account('error=link_expired');
  if (result.status !== 'linked') return account(`error=${result.status}`);
  return account(`linked=${provider}`);
}

function requireActor(locals: App.Locals): { userId: string; authSessionId: string } {
  if (!locals.loggedInUser || !locals.authSessionId) {
    return throwError('UNAUTHORIZED', { operation: '绑定登录方式' });
  }
  return { userId: locals.loggedInUser.id, authSessionId: locals.authSessionId };
}

function found(location: string): Response {
  return new Response(null, { status: 302, headers: { Location: location } });
}
