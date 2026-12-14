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
 * Handles authorization-code callbacks for `/auth/<provider>/callback` across
 * `sign_in`, `reauth`, and `link` intents.
 *
 * - Missing or expired state redirects with `error=expired` without verifying
 *   anything.
 * - Valid state without `code` ends the round trip as `cancelled`.
 * - `reauth` and `link` throw `UNAUTHORIZED` without an auth session before
 *   spending the code, and leave any pre-auth cookie untouched.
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
 * Handles form-posted ID-token callbacks (such as Telegram in-app login) with
 * `state` and `id_token` fields.
 *
 * - Responds 405 (`Allow: GET`) without reading state for providers that do not
 *   support ID-token verification.
 * - Non-form bodies are treated as missing `state`.
 * - Relies on SvelteKit's CSRF check outside development to block cross-origin
 *   posts.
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

// A null `verify` means the callback carried no credential, which is a cancellation.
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
      return found(sanitizeNext(intent.next));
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
