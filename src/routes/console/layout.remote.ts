import { getRequestEvent, query } from '$app/server';
import { redirect } from '@sveltejs/kit';
import z from 'zod';
import { getConsoleRoutes } from './routes';

/**
 * Returns the signed-in viewer and the console pages their roles allow.
 *
 * - Requires login; redirects 302 to the first allowed page when `pathname` is
 *   not an exact match.
 * - `pathname` only selects navigation (never grants access) and is part of the
 *   query key, so child pages must pass the same `pathname` to share the
 *   layout's cached result.
 */
export const loadLayoutData = query(z.object({ pathname: z.string() }), async ({ pathname }) => {
  const user = getRequestEvent().locals.requireLoggedInUser('settings');
  const routes = getConsoleRoutes(user);
  if (!routes.some((route) => route.route === pathname)) redirect(302, routes[0].route);
  return { user, routes };
});
