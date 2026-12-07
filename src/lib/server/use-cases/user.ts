import type { IdentityProvider, LoggedInUser, UserIdentity } from '#lib/models/user.js';
import { PreAuthPurpose, type PreAuthSession, type Session } from '#lib/models/session.js';
import { throwError } from '#lib/errors.js';
import { isHttpError } from '@sveltejs/kit';
import type { AppDatabase } from '#lib/server/db/schema.js';
import type { Clock } from '#lib/server/adapters/clock.js';
import type { Random } from '#lib/server/adapters/random.js';
import {
  findUserByUsername,
  findUserByName,
  findUserIdentity,
  createUser,
  createUserIdentity,
  getIdentitiesOfUser,
  updateUser,
  updateUserIdentity,
} from '#lib/server/repositories/user.js';
import { deletePreAuthSession } from '#lib/server/repositories/pre_auth_session.js';
import { createPreAuthSession, createSession, validatePreAuthSession } from './session';

// Rejects a username starting with `@` and a taken username or name before account creation. It reserves nothing;
// creation still relies on database uniqueness, which `createUser` reports on the same fields.
async function validateSignUp(deps: { db: AppDatabase }, params: { username?: string; name?: string }): Promise<void> {
  if (params.username) {
    if (params.username.startsWith('@')) return throwError('PARAMETER_INVALID', { username: '用户名不能以 @ 开头' });
    if (await findUserByUsername(deps.db, params.username))
      return throwError('PARAMETER_INVALID', { username: '用户名已存在' });
  }
  if (params.name && (await findUserByName(deps.db, params.name)))
    return throwError('PARAMETER_INVALID', { name: '昵称已存在' });
}

/**
 * Sets the actor's username to `username` exactly as given, relying on database uniqueness alone. A leading `@`
 * throws PARAMETER_INVALID; the current username is a no-op.
 */
export async function updateUsername(
  deps: { db: AppDatabase },
  params: { actor: LoggedInUser; username: string },
): Promise<void> {
  if (params.username.startsWith('@')) return throwError('PARAMETER_INVALID', { username: '用户名不能以 @ 开头' });
  if (params.username === params.actor.username) return;
  await updateUser(deps.db, { id: params.actor.id, username: params.username });
}

/**
 * `signed_in` carries a new auth session and its token. `sign_up_required` carries a new pending sign-up session and
 * its token, for the caller to keep until the sign-up page completes or cancels it.
 */
export type SignInResult =
  | { status: 'signed_in'; session: Session; token: string }
  | { status: 'sign_up_required'; session: PreAuthSession<PreAuthPurpose.SignUp>; token: string };

// Display names rarely change, so comparing with the stored value skips the write on almost every sign-in.
async function refreshDisplayName(
  deps: { db: AppDatabase },
  identity: UserIdentity,
  displayName: string | undefined,
): Promise<void> {
  if (displayName === undefined || identity.displayName === displayName) return;
  await updateUserIdentity(deps.db, { provider: identity.provider, subject: identity.subject, displayName });
}

/**
 * Signs in an identity the provider adapter has verified. When the identity belongs to a user, updates its stored display
 * name to `displayName` when one is given and differs from the stored value, creates an auth session with
 * `createSession`, and changes nothing else.
 * Otherwise creates no user: it starts a pending sign-up, a `sign_up` pre-auth session expiring 10 minutes after
 * `clock.now()` that holds `identity`, `displayName`, the provider's suggested `username` and `name` in `hints`, and
 * `next`, stored unsanitized. OAuth state, cookies, and redirects stay with the caller.
 */
export async function signInWithIdentity(
  deps: { db: AppDatabase; clock: Clock; random: Random },
  params: {
    identity: { provider: IdentityProvider; subject: string };
    displayName?: string;
    hints: { username?: string; name?: string };
    next?: string;
  },
): Promise<SignInResult> {
  const known = await findUserIdentity(deps.db, params.identity);
  if (known) {
    await refreshDisplayName(deps, known, params.displayName);
    return { status: 'signed_in', ...(await createSession(deps, { userId: known.userId })) };
  }
  const { session, token } = await createPreAuthSession(deps, {
    purpose: PreAuthPurpose.SignUp,
    payload: { identity: params.identity, displayName: params.displayName, hints: params.hints, next: params.next },
  });
  return { status: 'sign_up_required', session, token };
}

/**
 * What the sign-up page shows for a pending sign-up. `id` is the pending sign-up's non-secret session ID, which the page
 * submits back so its actions apply only to the sign-up it showed. `username` and `name` are the form's initial values.
 * `provider` is the provider of the verified identity, and `next` the stored post-sign-in destination, unsanitized;
 * the page uses both to offer signing in with another provider instead.
 */
export type PendingSignUp = { id: string; username: string; name: string; provider: IdentityProvider; next?: string };

/**
 * Returns the pending sign-up `token` names: `username` is the username hint, or empty without one, and `name` the name
 * hint, falling back to the username hint when the name hint is absent or empty. Returns null when the token names no
 * live pending sign-up: it is malformed, carries the wrong secret, belongs to another flow, or has expired. Reading
 * does not consume the pending sign-up.
 */
export async function fetchPendingSignUp(
  deps: { db: AppDatabase; clock: Clock },
  params: { token: string },
): Promise<PendingSignUp | null> {
  const session = await validatePreAuthSession(deps, { token: params.token, purpose: PreAuthPurpose.SignUp });
  if (!session) return null;
  const username = session.payload.hints.username ?? '';
  const { hints, identity, next } = session.payload;
  return { id: session.id, username, name: hints.name || username, provider: identity.provider, next };
}

/**
 * Creates the account for the pending sign-up `token` names and signs it in. Callers pass trimmed, nonempty `username`
 * and `name`. Returns null, creating nothing, when the token names no live pending sign-up, as for
 * `fetchPendingSignUp`. A `username` starting with `@`, or a taken `username` or `name`, throws PARAMETER_INVALID on
 * that field; an identity that already belongs to a user throws DATABASE_ERROR. Every failure creates nothing and
 * keeps the pending sign-up. Otherwise writes the user, with an empty bio, and its identity, with the pending
 * sign-up's display name or null without one, in one transaction,
 * deletes the pending sign-up, and returns a new auth session with its token and the stored, unsanitized `next`.
 * Concurrent completions of one pending sign-up create at most one account; the others fail with one of these errors.
 * The writes after the user's creation are separate.
 */
export async function completeSignUp(
  deps: { db: AppDatabase; clock: Clock; random: Random },
  params: { token: string; username: string; name: string },
): Promise<{ session: Session; token: string; next?: string } | null> {
  const pending = await validatePreAuthSession(deps, { token: params.token, purpose: PreAuthPurpose.SignUp });
  if (!pending) return null;
  await validateSignUp(deps, { username: params.username, name: params.name });
  const user = await createUser(deps.db, {
    username: params.username,
    name: params.name,
    aboutMe: '',
    identity: { ...pending.payload.identity, displayName: pending.payload.displayName ?? null },
  });
  await deletePreAuthSession(deps.db, pending.id);
  return { ...(await createSession(deps, { userId: user.id })), next: pending.payload.next };
}

/**
 * Deletes the live pending sign-up `token` names; any other token is a no-op, since an expired one is cleared when a
 * pre-auth session is next created.
 */
export async function cancelSignUp(deps: { db: AppDatabase; clock: Clock }, params: { token: string }): Promise<void> {
  const pending = await validatePreAuthSession(deps, { token: params.token, purpose: PreAuthPurpose.SignUp });
  if (pending) await deletePreAuthSession(deps.db, pending.id);
}

/**
 * `confirmed` carries a new `account_link` pre-auth session and its token, for the caller to keep until the target
 * provider's callback completes the link. `reauth_mismatch` means the verified identity is not the user's own;
 * `provider_taken` means the user already has an identity at the target provider. `reauth_mismatch` writes nothing,
 * and `provider_taken` writes at most the display name.
 */
export type ReauthResult =
  | { status: 'confirmed'; session: PreAuthSession<PreAuthPurpose.AccountLink>; token: string }
  | { status: 'reauth_mismatch' }
  | { status: 'provider_taken' };

/**
 * Confirms that the signed-in user has just re-authenticated before linking an identity at `target`. `identity` is the
 * one a provider adapter has just verified; `userId` and `authSessionId` come from the request's valid auth session.
 * When `identity` belongs to `userId`, updates its stored display name to `displayName` when one is given and differs
 * from the stored value, since the user has just signed in with it. When the user also has no identity at `target`,
 * starts an `account_link` pre-auth
 * session for (`userId`, `authSessionId`, `target`) expiring 10 minutes after `clock.now()`. It is the only grant
 * `completeAccountLink` accepts, so linking always follows a fresh re-authentication in the same auth session. OAuth
 * state, cookies, and redirects stay with the caller.
 */
export async function confirmReauthentication(
  deps: { db: AppDatabase; clock: Clock; random: Random },
  params: {
    userId: string;
    authSessionId: string;
    identity: { provider: IdentityProvider; subject: string };
    displayName?: string;
    target: IdentityProvider;
  },
): Promise<ReauthResult> {
  const owner = await findUserIdentity(deps.db, params.identity);
  if (owner?.userId !== params.userId) return { status: 'reauth_mismatch' };
  await refreshDisplayName(deps, owner, params.displayName);
  const identities = await getIdentitiesOfUser(deps.db, params.userId);
  if (identities.some((identity) => identity.provider === params.target)) return { status: 'provider_taken' };
  const { session, token } = await createPreAuthSession(deps, {
    purpose: PreAuthPurpose.AccountLink,
    payload: { userId: params.userId, authSessionId: params.authSessionId, provider: params.target },
  });
  return { status: 'confirmed', session, token };
}

/**
 * `identity_taken` means the verified identity already belongs to an account, this one included; `provider_taken`
 * means the user gained an identity at that provider after re-authenticating.
 */
export type AccountLinkResult = { status: 'linked' } | { status: 'identity_taken' } | { status: 'provider_taken' };

/**
 * Links `identity`, which the provider adapter has just verified, to the signed-in user, consuming the `account_link`
 * pre-auth session `token` names. `userId` and `authSessionId` come from the request's valid auth session. Returns
 * null, writing nothing, when the token names no live `account_link` session, or names one whose user, auth session,
 * or provider differs from `userId`, `authSessionId`, or `identity.provider`. Otherwise deletes that session, so a
 * re-authentication links once, and adds the identity with `displayName`, or null without one, with
 * `createUserIdentity`; the session stays deleted on every
 * outcome. Its conflicts become `identity_taken` and `provider_taken`, and other failures propagate. Concurrent
 * requests with one token are not serialized, but a user holds at most one identity per provider, so at most one of
 * them links; the others get null, `identity_taken`, or `provider_taken`.
 */
export async function completeAccountLink(
  deps: { db: AppDatabase; clock: Clock },
  params: {
    token: string;
    userId: string;
    authSessionId: string;
    identity: { provider: IdentityProvider; subject: string };
    displayName?: string;
  },
): Promise<AccountLinkResult | null> {
  const link = await validatePreAuthSession(deps, { token: params.token, purpose: PreAuthPurpose.AccountLink });
  if (
    !link ||
    link.payload.userId !== params.userId ||
    link.payload.authSessionId !== params.authSessionId ||
    link.payload.provider !== params.identity.provider
  ) {
    return null;
  }
  await deletePreAuthSession(deps.db, link.id);
  try {
    await createUserIdentity(deps.db, {
      ...params.identity,
      userId: params.userId,
      displayName: params.displayName ?? null,
    });
  } catch (error) {
    if (isHttpError(error) && error.body.detail?.tag === 'PARAMETER_INVALID') {
      if (error.body.detail.value.identity) return { status: 'identity_taken' };
      if (error.body.detail.value.provider) return { status: 'provider_taken' };
    }
    throw error;
  }
  return { status: 'linked' };
}
