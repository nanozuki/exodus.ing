import { json, type RequestHandler } from '@sveltejs/kit';
import type { UserSummary } from '#lib/models/user.js';

/** The body of `GET /auth/session`; `user` is null when the request carries no valid auth session. */
export type SessionResponse = { user: UserSummary | null };

/**
 * Reports who the request's auth session cookie belongs to, for sibling apps that sign in through this app.
 *
 * - A sibling app's server calls it with the visitor's `Cookie` header; no CORS headers are sent, so pages on other
 *   origins cannot read it.
 * - Responds 200 with `{ user: null }` for a missing or invalid session.
 * - Never cached: the answer depends on the cookie.
 */
export const GET: RequestHandler = ({ locals }) => {
  const viewer = locals.loggedInUser;
  const body: SessionResponse = {
    user: viewer ? { id: viewer.id, username: viewer.username, name: viewer.name } : null,
  };
  return json(body, { headers: { 'Cache-Control': 'no-store' } });
};
