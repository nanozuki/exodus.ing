import { form, getRequestEvent, query } from '$app/server';
import z from 'zod';
import { invalid, isHttpError, redirect } from '@sveltejs/kit';
import { db } from '#lib/server/registry.js';
import type { IdentityProvider } from '#lib/models/user.js';
import { identityProviderSchema } from '#lib/models/user.js';
import { deleteUserIdentity, getIdentitiesOfUser } from '#lib/server/repositories/user.js';
import { updateUsername as updateUsernameUseCase } from '#lib/server/use-cases/user.js';

/**
 * The viewer's sign-in method at `provider`: `subject` and `displayName` are their identity's, as `UserIdentity` stores
 * them, and both are null when they have no identity at `provider`.
 */
export type SignInMethod = { provider: IdentityProvider; subject: string | null; displayName: string | null };

/** What the account page shows: every provider's `SignInMethod`, in the order Telegram, Google, GitHub. */
export type AccountPageData = { methods: SignInMethod[] };

/** Requires login and returns the viewer's `AccountPageData`. */
export const loadPageData = query(async (): Promise<AccountPageData> => {
  const user = getRequestEvent().locals.requireLoggedInUser('settings');
  const identities = await getIdentitiesOfUser(db, user.id);
  const linked = new Map(identities.map((identity) => [identity.provider, identity]));
  const providers: IdentityProvider[] = ['telegram', 'google', 'github'];
  return {
    methods: providers.map((provider) => {
      const identity = linked.get(provider);
      return { provider, subject: identity?.subject ?? null, displayName: identity?.displayName ?? null };
    }),
  };
});

const unlinkIdentitySchema = z.object({
  provider: identityProviderSchema,
  subject: z.string().min(1),
});

/**
 * Requires login and removes the viewer's sign-in method at `provider` with `deleteUserIdentity`, only while its
 * subject is still the submitted `subject`, the one the page showed; it needs no re-authentication and signs
 * out no session. When nothing was deleted, because the method is no longer that identity or is the viewer's last one,
 * as on a stale page, redirects 303 to `/console/account?error=changed`; after a removal, redirects 303 to
 * `/console/account?unlinked=<provider>`. Either redirect reloads the page with current data and replaces any notice
 * the previous URL carried.
 */
export const unlinkIdentity = form(unlinkIdentitySchema, async ({ provider, subject }) => {
  const user = getRequestEvent().locals.requireLoggedInUser('解绑登录方式');
  const deleted = await deleteUserIdentity(db, { userId: user.id, provider, subject });
  redirect(303, deleted ? `/console/account?unlinked=${provider}` : '/console/account?error=changed');
});

const updateUsernameSchema = z.object({
  username: z.string().min(1, '用户名不能为空'),
});

/**
 * Requires login and renames the viewer to the submitted username exactly as given, then redirects 301 to
 * `/u/@<username>`. The use case rejects a leading `@`, treats the current name as a no-op, and leaves duplicates to
 * database uniqueness. Its PARAMETER_INVALID `username` becomes a field issue; other errors propagate.
 */
export const updateUsername = form(updateUsernameSchema, async ({ username }, issue) => {
  const { locals } = getRequestEvent();
  const user = locals.requireLoggedInUser('update username');

  try {
    await updateUsernameUseCase({ db }, { actor: user, username });
  } catch (error) {
    if (isHttpError(error) && error.body.detail?.tag === 'PARAMETER_INVALID') {
      const fields = error.body.detail.value;
      if (fields.username) invalid(issue.username(fields.username));
    }
    throw error;
  }

  redirect(301, `/u/@${username}`);
});
