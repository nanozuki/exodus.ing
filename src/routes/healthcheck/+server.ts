import type { RequestHandler } from '@sveltejs/kit';

/**
 * Fly internal health-check endpoint reporting HTTP server availability without
 * querying external services. Resolved by the server hook before
 * canonical-origin redirects and authentication.
 */
export const GET: RequestHandler = () => new Response(null, { status: 200 });
