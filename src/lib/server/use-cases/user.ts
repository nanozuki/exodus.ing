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

// Pre-check only; reserves nothing—account creation still relies on database uniqueness.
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
 * Signs in a provider-verified identity or starts a pending sign-up.
 *
 * - Known identity: refreshes `displayName` if provided and changed, creates an auth
 *   session, and returns `signed_in`.
 * - Unknown identity: creates no user; starts a 10-minute `sign_up` pre-auth session
 *   holding `identity`, `displayName`, `hints`, and unsanitized `next`, returning `sign_up_required`.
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
 * View data for a pending sign-up form.
 *
 * - `id`: non-secret pre-auth session ID submitted back to bind form actions to this sign-up.
 * - `username`, `name`: initial form values.
 * - `next`: stored post-sign-in destination, unsanitized.
 */
export type PendingSignUp = { id: string; username: string; name: string; provider: IdentityProvider; next?: string };

/**
 * Reads a live pending sign-up without consuming it, returning `null` if invalid or expired.
 *
 * - `username` defaults to `''` when absent; `name` falls back to `username` when absent or empty.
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
 * Creates the account for a pending sign-up and signs it in.
 *
 * - Callers must pass trimmed, non-empty `username` and `name`.
 * - Returns `null` without writing when `token` names no live pending sign-up.
 * - Throws `PARAMETER_INVALID` on `username` (leading `@` or taken) or `name` (taken),
 *   and `DATABASE_ERROR` if the identity already belongs to a user; failures write nothing
 *   and keep the pending sign-up.
 * - On success, creates the user and identity atomically, then deletes the pending sign-up
 *   and creates a new auth session (separate writes), returning the session, token, and unsanitized `next`.
 * - Concurrent completions create at most one account; losing calls fail with one of the errors above.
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
 * Outcome of `confirmReauthentication`:
 *
 * - `reauth_mismatch`: verified identity does not belong to the user; writes nothing.
 * - `provider_taken`: user already has an identity at `target`; writes at most `displayName`.
 */
export type ReauthResult =
  | { status: 'confirmed'; session: PreAuthSession<PreAuthPurpose.AccountLink>; token: string }
  | { status: 'reauth_mismatch' }
  | { status: 'provider_taken' };

/**
 * Confirms fresh re-authentication for a signed-in user before linking `target`.
 *
 * - Pass `userId` and `authSessionId` from the request's valid auth session.
 * - Refreshes `displayName` when `identity` belongs to `userId` and the value changed.
 * - Starts a 10-minute `account_link` pre-auth session bound to `(userId, authSessionId, target)`,
 *   which is the only grant `completeAccountLink` accepts.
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
 * Links a provider-verified identity to the signed-in user, consuming the `account_link` token.
 *
 * - Returns `null` without writing if `token` is invalid/expired or its bound `userId`,
 *   `authSessionId`, or `provider` does not match the request.
 * - Deletes the pre-auth session before adding the identity; it stays deleted on every outcome,
 *   including `identity_taken`, `provider_taken`, or thrown errors.
 * - Concurrent calls with the same token link at most one identity; others receive `null`,
 *   `identity_taken`, or `provider_taken`.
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
