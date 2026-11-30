import { redirect } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';
import { loadLayoutData } from './layout.remote';

/**
 * Redirects before the console renders: an anonymous visitor 302 to `/auth?next=<pathname>`, and a viewer at a console
 * path their roles do not offer, including `/console`, 302 to the first page they do, through `loadLayoutData`.
 * Returns no data.
 */
export const load: LayoutServerLoad = async ({ locals, url }) => {
  // A redirect from a remote query awaited while rendering a client-side navigation leaves the page pending forever
  // (https://github.com/sveltejs/kit/issues/16974), so console redirects happen here, before rendering starts.
  if (!locals.loggedInUser) redirect(302, `/auth?next=${encodeURIComponent(url.pathname)}`);
  await loadLayoutData({ pathname: url.pathname });
};
