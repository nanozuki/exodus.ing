import type { RequestEvent } from '@sveltejs/kit';
import type { IdentityProvider } from '#lib/models/user.js';
import { throwError } from '#lib/errors.js';
import type { AuthChecks, VerifiedIdentity } from '#lib/server/adapters/sign_in_provider.js';
import { sanitizeNext, setSessionCookie, setSignInState, takeSignInState } from '#lib/server/transport/auth.js';
import { getConfig } from '#lib/server/config.js';
import { db, signInProviders } from '#lib/server/registry.js';
import { clock } from '#lib/server/adapters/clock.js';
import { random } from '#lib/server/adapters/random.js';
import { completeAccountLink, confirmReauthentication, signInWithIdentity } from '#lib/server/use-cases/user.js';

/**
 * Handles the callback of the `provider` route parameter, such as `/auth/google/callback`, where the provider redirects
 * the browser with an authorization code; the route matches only a supported provider. Takes the round trip's sign-in
 * state with `takeSignInState` and the callback's `state` query parameter. A callback that matches no round trip in
 * progress, as after its round trip expired or its callback already ran, starts no flow, writes no data, and redirects
 * with `error=expired` to `/console/account` for a signed-in viewer and to `/auth` otherwise. A callback with a valid
 * `state` but no `code`, with or without `error`, means the user cancelled or the provider refused, and ends the flow
 * as described below without contacting the provider; providers differ in which parameters they send then. Otherwise
 * has that provider verify an `AuthResponse` of the callback's `code` and its `iss`, when present, with the stored
 * checks, then continues the stored intent. Every redirect is 302 to an absolute URL on the `APP_URL` origin, except
 * the `reauth` chain to the URL the target provider's `createAuthUrl` returns, and failures propagate to SvelteKit's
 * default error handling.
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
 *   `createAuthUrl` with a `link` intent carrying the `account_link` token as `target`'s sign-in state, and
 *   redirects to its URL. `reauth_mismatch` and `provider_taken` are the error codes.
 * - `link`: `completeAccountLink` with the intent's token. `linked` redirects to `/console/account?linked=<provider>`;
 *   `identity_taken` and `provider_taken` are the error codes, and a null result is `expired`. A cancellation
 *   leaves the `account_link` session to expire, since its token ended with the round trip.
 */
export async function GET(request: RequestEvent<{ provider: IdentityProvider }>): Promise<Response> {
  const { searchParams } = request.url;
  const code = searchParams.get('code');
  const iss = searchParams.get('iss') || undefined;
  const provider = signInProviders[request.params.provider];
  return finishRoundTrip(
    request,
    searchParams.get('state'),
    code ? (checks) => provider.verifyCallback({ response: { code, iss }, checks }) : null,
  );
}

/**
 * Handles the same callback when the provider handed an ID token to this app's page instead of redirecting with a
 * code, as Telegram's in-app login does: the page submits a native form with `state` and `id_token`. A provider
 * without `SignInProvider.verifyIdToken` answers 405 with `Allow: GET` and reads no state. Otherwise behaves as `GET`,
 * with the form's `state` in place of the query's, `id_token` in place of `code`, and `verifyIdToken` with the stored
 * checks in place of `verifyCallback`: the same expired and cancelled outcomes, a valid `state` without `id_token`
 * being a cancellation, the same auth session check before verifying, and the same intent continuations. A body that
 * is not a form counts as one without `state`. Outside development, SvelteKit's CSRF check answers 403 before this
 * runs unless the form comes from the app's own origin, so another site cannot post a token into this browser's round
 * trip.
 */
export async function POST(request: RequestEvent<{ provider: IdentityProvider }>): Promise<Response> {
  const provider = signInProviders[request.params.provider];
  const verifyIdToken = provider.verifyIdToken?.bind(provider);
  if (!verifyIdToken) {
    return new Response(null, { status: 405, headers: { Allow: 'GET' } });
  }
  const form = await request.request.formData().catch(() => new FormData());
  const state = form.get('state');
  const idToken = form.get('id_token');
  return finishRoundTrip(
    request,
    typeof state === 'string' ? state : null,
    typeof idToken === 'string' && idToken ? (checks) => verifyIdToken({ idToken, checks }) : null,
  );
}

// Finishes the round trip whose `state` the callback received, as `GET` describes. `verify` has the provider verify the
// callback's credential with the stored checks; null means the callback carried none, which is a cancellation.
async function finishRoundTrip(
  request: RequestEvent<{ provider: IdentityProvider }>,
  state: string | null,
  verify: ((checks: AuthChecks) => Promise<VerifiedIdentity>) | null,
): Promise<Response> {
  const { provider } = request.params;
  const { appUrl } = getConfig();
  const origin = new URL(appUrl).origin;
  const account = (query: string) => found(`${origin}/console/account?${query}`);

  const stored = takeSignInState(request.cookies, provider, state);
  if (!stored) {
    return request.locals.loggedInUser ? account('error=expired') : found(`${origin}/auth?error=expired`);
  }
  const { checks, intent } = stored;

  // Linking flows act for the signed-in user, so check before spending the provider's one-time credential.
  const actor = intent.kind === 'sign_in' ? null : requireActor(request.locals);
  // Providers report a declined authorization differently: Google and GitHub send `error`, and Telegram documents
  // nothing, so a missing credential is enough once `state` has bound the callback to this browser.
  if (!verify) {
    if (intent.kind === 'sign_in') {
      const query = new URLSearchParams({ error: 'cancelled' });
      if (intent.next) query.set('next', intent.next);
      return found(`${origin}/auth?${query}`);
    }
    return account('error=cancelled');
  }

  const verified = await verify(checks);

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
