import type { RequestEvent } from '@sveltejs/kit';
import type { IdentityProvider } from '#lib/models/user.js';
import { throwError } from '#lib/errors.js';
import type { AuthResponse } from '#lib/server/adapters/sign_in_provider.js';
import { sanitizeNext, setSessionCookie, setSignInState, takeSignInState } from '#lib/server/transport/auth.js';
import { getConfig } from '#lib/server/config.js';
import { db, signInProviders } from '#lib/server/registry.js';
import { clock } from '#lib/server/adapters/clock.js';
import { random } from '#lib/server/adapters/random.js';
import { completeAccountLink, confirmReauthentication, signInWithIdentity } from '#lib/server/use-cases/user.js';

/**
 * Handles the callback of the `provider` route parameter, such as `/auth/google/callback`; the route matches only a
 * supported provider. Takes the round trip's sign-in state with `takeSignInState` and the callback's `state` query
 * parameter. A callback that matches no round trip in progress, as after its round trip expired or its callback
 * already ran, starts no flow, writes no data, and redirects with `error=expired` to `/console/account` for a
 * signed-in viewer and to `/auth` otherwise. A callback with a valid `state` but no `code`, with or without `error`,
 * means the user cancelled or the provider refused, and ends the flow as described below without contacting the
 * provider; providers differ in which parameters they send then. Otherwise has that provider verify an
 * `AuthResponse` of the callback's `code` and its `iss`, when present, with the stored checks, then continues the
 * stored intent. Every redirect is 302 to an absolute URL on the `APP_URL` origin, except the `reauth` chain to the
 * target provider, and failures propagate to SvelteKit's default error handling.
 *
 * - `sign_in`: passes the verified identity, its display name, and its hints to `signInWithIdentity` with the intent's `next`. A known
 *   identity gets the auth cookie and a redirect to the sanitized `next`. An unknown identity gets the pre-auth cookie
 *   and a redirect to `/auth/sign-up`; no user is created. A cancellation redirects to `/auth?error=cancelled`, with
 *   the intent's `next` as the `next` search parameter when present.
 * - `reauth` and `link` require a valid auth session, throwing UNAUTHORIZED without one before the provider verifies
 *   anything, so the one-time code stays unspent; they pass the session's user and ID, and the verified
 *   identity and its display name, to the use case. Their failures
 *   redirect to `/console/account?error=<code>`, and a cancellation in either is `cancelled`. Neither reads,
 *   sets, or deletes the pre-auth cookie, so a pending sign-up survives them.
 * - `reauth`: `confirmReauthentication` with the intent's `target`. On `confirmed`, stores the checks from `target`'s
 *   authorization URL with a `link` intent carrying the `account_link` token as `target`'s sign-in state, and
 *   redirects to that URL. `reauth_mismatch` and `provider_taken` are the error codes.
 * - `link`: `completeAccountLink` with the intent's token. `linked` redirects to `/console/account?linked=<provider>`;
 *   `identity_taken` and `provider_taken` are the error codes, and a null result is `expired`. A cancellation
 *   leaves the `account_link` session to expire, since its token ended with the round trip.
 */
export async function GET(request: RequestEvent<{ provider: IdentityProvider }>): Promise<Response> {
  const { provider } = request.params;
  const { appUrl } = getConfig();
  const origin = new URL(appUrl).origin;
  const account = (query: string) => found(`${origin}/console/account?${query}`);

  const stored = takeSignInState(request.cookies, provider, request.url.searchParams.get('state'));
  if (!stored) {
    return request.locals.loggedInUser ? account('error=expired') : found(`${origin}/auth?error=expired`);
  }
  const { checks, intent } = stored;
  const code = request.url.searchParams.get('code');
  const iss = request.url.searchParams.get('iss') || undefined;

  // Linking flows act for the signed-in user, so check before spending the provider's one-time code.
  const actor = intent.kind === 'sign_in' ? null : requireActor(request.locals);
  // Providers report a declined authorization differently: Google and GitHub send `error`, and Telegram documents
  // nothing, so a missing `code` is enough once `state` has bound the callback to this browser.
  if (!code) {
    if (intent.kind === 'sign_in') {
      const query = new URLSearchParams({ error: 'cancelled' });
      if (intent.next) query.set('next', intent.next);
      return found(`${origin}/auth?${query}`);
    }
    return account('error=cancelled');
  }

  const authResponse: AuthResponse = { code, iss };
  const verified = await signInProviders[provider].verifyCallback({ response: authResponse, checks });

  if (intent.kind === 'sign_in') {
    const result = await signInWithIdentity({ db, clock, random }, { ...verified, next: intent.next });
    if (result.status === 'signed_in') {
      setSessionCookie(request.cookies, 'auth', { token: result.token, expiresAt: result.session.expiresAt });
      return found(sanitizeNext(intent.next, appUrl));
    }
    setSessionCookie(request.cookies, 'pre_auth', { token: result.token, expiresAt: result.session.expiresAt });
    return found(`${origin}/auth/sign-up`);
  }

  if (intent.kind === 'reauth') {
    const result = await confirmReauthentication(
      { db, clock, random },
      { ...actor!, identity: verified.identity, displayName: verified.displayName, target: intent.target },
    );
    if (result.status !== 'confirmed') return account(`error=${result.status}`);
    const { url, checks: targetChecks } = await signInProviders[intent.target].createAuthUrl();
    setSignInState(request.cookies, intent.target, {
      checks: targetChecks,
      intent: { kind: 'link', token: result.token },
    });
    return found(url.toString());
  }

  const result = await completeAccountLink(
    { db, clock },
    { ...actor!, token: intent.token, identity: verified.identity, displayName: verified.displayName },
  );
  if (!result) return account('error=expired');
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
