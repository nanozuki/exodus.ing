import { form, getRequestEvent } from '$app/server';
import { adapters } from '#lib/server/registry.js';
import { setGitHubAuthState, type GitHubAuthState } from '#lib/server/transport/auth.js';
import { redirect } from '@sveltejs/kit';
import z from 'zod';

const loginByGithubSchema = z.object({
  next: z.string().optional(),
});

/**
 * Starts GitHub sign-in: stores the checks from the GitHub provider's authorization URL, with `next` when it is
 * nonempty, as the GitHub sign-in state, and redirects 302 to that URL. It creates no local user; the callback signs in
 * a known identity or continues to sign-up.
 */
export const loginByGithub = form(loginByGithubSchema, async ({ next }) => {
  const { url, checks } = await adapters.github.createAuthUrl();
  const state: GitHubAuthState = { checks };
  if (next && next.length > 0) {
    state.next = next;
  }
  setGitHubAuthState(getRequestEvent().cookies, state);
  redirect(302, url.toString(), { external: ['https://github.com'] });
});
