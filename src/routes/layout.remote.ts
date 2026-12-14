import { getRequestEvent, query } from '$app/server';

/**
 * Returns the current viewer from request locals, or `null` when anonymous.
 *
 * - Presentation state only, not proof of permission; protected remotes and
 *   use cases authorize on their own.
 * - Locals are fixed for the request, so mutations that change the session,
 *   profile, username, or roles must not refresh this query in the same
 *   request. Custom form enhancement that bypasses default invalidation must
 *   refresh active queries from the client.
 */
export const loadLayoutData = query(async () => ({ user: getRequestEvent().locals.loggedInUser }));
