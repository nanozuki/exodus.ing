import { form, getRequestEvent, query } from '$app/server';
import { invalid, isHttpError, redirect } from '@sveltejs/kit';
import z from 'zod';
import { getConfig } from '#lib/server/config.js';
import { db } from '#lib/server/registry.js';
import { clock } from '#lib/server/adapters/clock.js';
import { random } from '#lib/server/adapters/random.js';
import { deleteSessionCookie, readSessionCookie, sanitizeNext, setSessionCookie } from '#lib/server/transport/auth.js';
import {
  cancelSignUp as cancelSignUpUseCase,
  completeSignUp,
  fetchPendingSignUp,
  type PendingSignUp,
} from '#lib/server/use-cases/user.js';
import { findUserById } from '#lib/server/repositories/user.js';
import { getRolesOfUser } from '#lib/server/repositories/role.js';
import { loadLayoutData } from '../../layout.remote';

/**
 * Returns `fetchPendingSignUp` for the pre-auth cookie's token. Without a live pending sign-up, redirects 302 to
 * `/auth` and leaves the cookie, since a query cannot write cookies; it expires with the pending sign-up.
 */
export const loadPageData = query(async (): Promise<PendingSignUp> => {
  const { cookies } = getRequestEvent();
  const token = readSessionCookie(cookies, 'pre_auth');
  const prefill = token ? await fetchPendingSignUp({ db, clock }, { token }) : null;
  if (!prefill) redirect(302, '/auth');
  return prefill;
});

// Reads the pending sign-up the pre-auth cookie names. One that is live but is not `id`, the sign-up the page showed,
// redirects: another tab replaced it, so acting on it would act on a sign-up the page never showed. A redirect rather
// than a form issue, because a re-rendered page would pair the newer sign-up's ID with the older page's input.
async function readPendingSignUp(id: string) {
  const token = readSessionCookie(getRequestEvent().cookies, 'pre_auth');
  const pending = token ? await fetchPendingSignUp({ db, clock }, { token }) : null;
  if (pending && pending.id !== id) redirect(303, '/auth?error=changed');
  return { token, pending };
}

const submitSignUpSchema = z.object({
  id: z.string(),
  username: z.string().trim().min(1, '用户名不能为空'),
  name: z.string().trim().min(1, '昵称不能为空'),
});

/**
 * Creates the account for the pending sign-up the page showed, `id` being its `PendingSignUp.id`, with the trimmed
 * `username` and `name`; then sets the auth cookie, deletes the pre-auth cookie, sets the root layout query to the new
 * viewer, and redirects 303 to the sanitized stored `next`. When the pre-auth cookie names a live pending sign-up other
 * than `id`, as after another tab started a newer one, changes nothing and redirects 303 to `/auth?error=changed`.
 * PARAMETER_INVALID `username` and `name` become field issues. A missing, expired, or already used pending
 * sign-up creates nothing, deletes the cookie, and redirects 303 to `/auth?error=expired`. Other errors propagate.
 * Field issues and other errors keep the pending sign-up and its cookie.
 */
export const submitSignUp = form(submitSignUpSchema, async ({ id, username, name }, issue) => {
  const { cookies } = getRequestEvent();
  const { token, pending } = await readPendingSignUp(id);
  let result: Awaited<ReturnType<typeof completeSignUp>> = null;
  if (token && pending) {
    try {
      result = await completeSignUp({ db, clock, random }, { token, username, name });
    } catch (error) {
      if (isHttpError(error) && error.body.detail?.tag === 'PARAMETER_INVALID') {
        const fields = error.body.detail.value;
        if (fields.username) invalid(issue.username(fields.username));
        if (fields.name) invalid(issue.name(fields.name));
      }
      throw error;
    }
  }
  deleteSessionCookie(cookies, 'pre_auth');
  if (!result) redirect(303, '/auth?error=expired');
  setSessionCookie(cookies, 'auth', { token: result.token, expiresAt: result.session.expiresAt });
  // Locals still hold the anonymous visitor, so set the viewer explicitly; a global refresh would also rerun this
  // page's spent `loadPageData`, whose redirect to `/auth` can win over the one below.
  const userId = result.session.userId;
  const [user, roles] = await Promise.all([findUserById(db, userId), getRolesOfUser(db, userId)]);
  loadLayoutData().set({ user: user && { ...user, roles } });
  // SvelteKit treats an absolute URL as external unless it matches the request origin, so allow the app's own origin.
  const { appUrl } = getConfig();
  redirect(303, sanitizeNext(result.next, appUrl), { external: [appUrl] });
});

/**
 * Deletes the pending sign-up the page showed, `id` being its `PendingSignUp.id`, and the pre-auth cookie, and
 * redirects 303 to `/auth`. When the pre-auth cookie names a live pending sign-up other than `id`, changes nothing and
 * redirects 303 to `/auth?error=changed`. Without a live pending sign-up, deletes only the cookie; an expired
 * pending sign-up stays stored until the next one is created.
 */
export const cancelSignUp = form(z.object({ id: z.string() }), async ({ id }) => {
  const { cookies } = getRequestEvent();
  const { token, pending } = await readPendingSignUp(id);
  if (token && pending) await cancelSignUpUseCase({ db, clock }, { token });
  deleteSessionCookie(cookies, 'pre_auth');
  redirect(303, '/auth');
});
