import type { RequestEvent } from '@sveltejs/kit';
import type { IdentityProvider } from '#lib/models/user.js';
import { throwError } from '#lib/errors.js';
import type { AuthResponse } from '#lib/server/adapters/sign_in_provider.js';
import { sanitizeNext, setSessionCookie, takeSignInState } from '#lib/server/transport/auth.js';
import { getConfig } from '#lib/server/config.js';
import { db, signInProviders } from '#lib/server/registry.js';
import { clock } from '#lib/server/adapters/clock.js';
import { random } from '#lib/server/adapters/random.js';
import { signInWithIdentity } from '#lib/server/use-cases/user.js';

/**
 * Handles the callback of the `provider` route parameter, such as `/auth/google/callback`; the route matches only a
 * supported provider. Takes that provider's stored sign-in state, deleting its cookie on every path. A missing `code`
 * or `state` query parameter, a `state` other than the stored one, or a missing or invalid state cookie throws
 * BAD_REQUEST. Otherwise has that provider verify an `AuthResponse` of the callback's `code` and its `iss`, when
 * present, with the stored checks, and passes the verified identity and its hints to `signInWithIdentity` with the
 * stored `next`. A known identity gets the auth cookie and a 302 to the sanitized `next`. An unknown identity gets the
 * pre-auth cookie and a 302 to `/auth/sign-up`; no user is created. Failures propagate to SvelteKit's default error
 * handling.
 */
export async function GET(request: RequestEvent<{ provider: IdentityProvider }>): Promise<Response> {
  const { checks, next } = takeSignInState(request.cookies, request.params.provider);
  const code = request.url.searchParams.get('code');
  const state = request.url.searchParams.get('state');
  const iss = request.url.searchParams.get('iss') || undefined;

  if (!code || !state) {
    return throwError('BAD_REQUEST', 'OAuth 验证错误: code or state is empty');
  }
  if (state !== checks.state) {
    return throwError('BAD_REQUEST', 'OAuth 验证错误: invalid state');
  }

  const authResponse: AuthResponse = { code, iss };
  const verified = await signInProviders[request.params.provider].verifyCallback({ response: authResponse, checks });
  const result = await signInWithIdentity({ db, clock, random }, { ...verified, next });

  const { appUrl } = getConfig();
  let location: string;
  if (result.status === 'signed_in') {
    setSessionCookie(request.cookies, 'auth', { token: result.token, expiresAt: result.session.expiresAt });
    location = sanitizeNext(next, appUrl);
  } else {
    setSessionCookie(request.cookies, 'pre_auth', { token: result.token, expiresAt: result.session.expiresAt });
    location = `${new URL(appUrl).origin}/auth/sign-up`;
  }
  return new Response(null, { status: 302, headers: { Location: location } });
}
