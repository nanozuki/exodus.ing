import { form, getRequestEvent } from '$app/server';
import { signInProviders } from '#lib/server/registry.js';
import { setSignInState, type SignInState } from '#lib/server/transport/auth.js';
import { redirect } from '@sveltejs/kit';
import z from 'zod';
import { identityProviderSchema } from '#lib/models/user.js';

const startSignInSchema = z.object({
  provider: identityProviderSchema,
  next: z.string().optional(),
});

/**
 * Starts sign-in with `provider`: stores the checks from that provider's authorization URL, with `next` when it is
 * nonempty, as its sign-in state, and redirects 302 to that URL. It creates no local user; the provider's callback
 * signs in a known identity or continues to sign-up.
 */
export const startSignIn = form(startSignInSchema, async ({ provider, next }) => {
  const { url, checks } = await signInProviders[provider].createAuthUrl();
  const state: SignInState = { checks };
  if (next && next.length > 0) {
    state.next = next;
  }
  setSignInState(getRequestEvent().cookies, provider, state);
  redirect(302, url.toString(), {
    external: ['https://github.com', 'https://accounts.google.com', 'https://oauth.telegram.org'],
  });
});
