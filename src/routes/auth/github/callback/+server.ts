import type { RequestEvent } from '@sveltejs/kit';
import { throwError } from '#lib/errors.js';
import { sanitizeNext, setSessionCookie, takeGitHubAuthState } from '#lib/server/transport/auth.js';
import { getConfig } from '#lib/server/config.js';
import { adapters, db } from '#lib/server/registry.js';
import { clock } from '#lib/server/adapters/clock.js';
import { random } from '#lib/server/adapters/random.js';
import { signInWithIdentity } from '#lib/server/use-cases/user.js';

/**
 * Takes the stored GitHub sign-in state, deleting its cookie on every path. A missing `code` or `state` query
 * parameter, a `state` other than the stored one, or a missing or invalid state cookie throws BAD_REQUEST. Otherwise
 * has the GitHub provider verify the code with the stored checks, and passes the verified identity and its hints to
 * `signInWithIdentity` with the stored `next`. A known identity gets the auth cookie and a 302 to the sanitized `next`.
 * An unknown identity gets the pre-auth cookie and a 302 to `/auth/sign-up`; no user is created. Failures propagate to
 * SvelteKit's default error handling.
 */
export async function GET(request: RequestEvent): Promise<Response> {
  const { checks, next } = takeGitHubAuthState(request.cookies);
  const code = request.url.searchParams.get('code');
  const state = request.url.searchParams.get('state');

  if (!code || !state) {
    return throwError('BAD_REQUEST', 'OAuth 验证错误: code or state is empty');
  }
  if (state !== checks.state) {
    return throwError('BAD_REQUEST', 'OAuth 验证错误: invalid state');
  }

  const verified = await adapters.github.verifyCallback({ code, checks });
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
