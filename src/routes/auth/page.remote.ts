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
 * Starts re-authentication with a linked `provider` before linking `link`.
 *
 * - Requires a signed-in viewer; throws `UNAUTHORIZED` otherwise.
 * - Throws `BAD_REQUEST` if `provider` is not linked to the viewer.
 * - Redirects 303 to `/console/account?error=provider_taken` if `link` is
 *   already linked.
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
