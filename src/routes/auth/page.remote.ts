import { form, getRequestEvent } from '$app/server';
import { db, signInProviders } from '#lib/server/registry.js';
import { setSignInState, type SignInState } from '#lib/server/transport/auth.js';
import { redirect } from '@sveltejs/kit';
import z from 'zod';
import { identityProviderSchema } from '#lib/models/user.js';
import { throwError } from '#lib/errors.js';
import { getIdentitiesOfUser } from '#lib/server/repositories/user.js';
import { getConfig } from '#lib/server/config.js';

// Telegram's round trip starts at the app's own handoff page. SvelteKit treats an absolute URL as external unless it
// matches the request origin, so allow the app's origin as well.
const redirectOrigins = () => ['https://github.com', 'https://accounts.google.com', new URL(getConfig().appUrl).origin];

const startSignInSchema = z.object({
  provider: identityProviderSchema,
  next: z.string().optional(),
});

/**
 * Starts sign-in with `provider`: stores the checks from that provider's `createAuthUrl` with a `sign_in` intent,
 * carrying `next` when it is nonempty, as its sign-in state, and redirects 302 to its URL, which must be on GitHub's,
 * Google's, or `APP_URL`'s origin. It creates no local user; the provider's callback signs in a known identity or
 * continues to sign-up.
 */
export const startSignIn = form(startSignInSchema, async ({ provider, next }) => {
  const { url, checks } = await signInProviders[provider].createAuthUrl();
  const state: SignInState = { checks, intent: next ? { kind: 'sign_in', next } : { kind: 'sign_in' } };
  setSignInState(getRequestEvent().cookies, provider, state);
  redirect(302, url.toString(), { external: redirectOrigins() });
});

const startReauthSchema = z.object({
  provider: identityProviderSchema,
  link: identityProviderSchema,
});

/**
 * Starts linking an identity at `link` by first re-authenticating the viewer with `provider`, one of their linked
 * methods. Both the `/auth` page in link mode and the account page submit it. Requires login, throwing UNAUTHORIZED.
 * When the viewer has no identity at `provider`, throws BAD_REQUEST; when they already have one at `link`, redirects
 * 303 to `/console/account?error=provider_taken`. Otherwise stores the checks from `provider`'s `createAuthUrl` with a
 * `reauth` intent targeting `link` as `provider`'s sign-in state, and redirects 302 to its URL, under the same origin
 * rule as `startSignIn`; its callback continues the link.
 */
export const startReauth = form(startReauthSchema, async ({ provider, link }) => {
  const { cookies, locals } = getRequestEvent();
  const user = locals.requireLoggedInUser('绑定登录方式');
  const linked = new Set((await getIdentitiesOfUser(db, user.id)).map((identity) => identity.provider));
  if (!linked.has(provider)) {
    return throwError('BAD_REQUEST', '只能用已绑定的登录方式验证身份');
  }
  if (linked.has(link)) {
    redirect(303, '/console/account?error=provider_taken');
  }
  const { url, checks } = await signInProviders[provider].createAuthUrl();
  setSignInState(cookies, provider, { checks, intent: { kind: 'reauth', target: link } });
  redirect(302, url.toString(), { external: redirectOrigins() });
});
