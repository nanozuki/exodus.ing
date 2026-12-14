import { redirect } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';
import { loadLayoutData } from './layout.remote';

export const load: LayoutServerLoad = async ({ locals, url }) => {
  // A redirect from a remote query awaited while rendering a client-side navigation leaves the page pending forever
  // (https://github.com/sveltejs/kit/issues/16974), so console redirects happen here, before rendering starts.
  if (!locals.loggedInUser) redirect(302, `/auth?next=${encodeURIComponent(url.pathname)}`);
  await loadLayoutData({ pathname: url.pathname });
};
