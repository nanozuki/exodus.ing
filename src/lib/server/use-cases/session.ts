// session.ts manages auth sessions (`auth_session`) and pre-auth sessions using a shared
// `<id>.<secret>` token scheme where only the secret's hash is stored.

import {
  hashSessionSecret,
  type PreAuthPayload,
  type PreAuthPurpose,
  type PreAuthSession,
  type Session,
} from '#lib/models/session.js';
import type { AppDatabase } from '#lib/server/db/schema.js';
import type { Clock } from '#lib/server/adapters/clock.js';
import type { Random } from '#lib/server/adapters/random.js';
import * as sessions from '#lib/server/repositories/session.js';
import * as preAuthSessions from '#lib/server/repositories/pre_auth_session.js';

const duration = 30 * 86400000;
const threshold = 20 * 86400000;
const preAuthDuration = 10 * 60000;

/** `refresh` is true when validation extended the expiry; the caller then rewrites its cookie with the same token. */
export type ValidateSessionResult = { session: Session; refresh: boolean };

async function findVerifiedToken<S extends { secretHash: string }>(
  token: string,
  find: (id: string) => Promise<S | null>,
): Promise<S | null> {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [id, secret] = parts;
  const session = await find(id);
  if (!session) return null;
  // Compare the hex text itself so a corrupted stored hash is a mismatch rather than a decoding error. The comparison
  // takes the same time wherever the texts differ, so response timing does not reveal how much of a guess matched;
  // adapted from @oslojs/crypto's constantTimeEqual (MIT, Copyright (c) 2024 pilcrowOnPaper).
  const encoder = new TextEncoder();
  const actual = encoder.encode(await hashSessionSecret(secret));
  const expected = encoder.encode(session.secretHash);
  if (actual.length !== expected.length) return null;
  let difference = 0;
  for (let i = 0; i < actual.length; i++) {
    difference |= actual[i] ^ expected[i];
  }
  return difference === 0 ? session : null;
}

function findVerifiedSession(deps: { db: AppDatabase }, params: { token: string }): Promise<Session | null> {
  return findVerifiedToken(params.token, (id) => sessions.findSessionById(deps.db, id));
}

/**
 * Creates a session expiring 30 days after `clock.now()` and returns its token.
 *
 * - The plaintext token is only available in this return value.
 * - Side effect: deletes all sessions already expired at `clock.now()`.
 */
export async function createSession(
  deps: { db: AppDatabase; clock: Clock; random: Random },
  params: { userId: string },
): Promise<{ session: Session; token: string }> {
  const currentTime = deps.clock.now();
  const id = deps.random.sessionId();
  const secret = deps.random.sessionSecret();
  const session = await sessions.createSession(
    deps.db,
    {
      id,
      userId: params.userId,
      secretHash: await hashSessionSecret(secret),
      expiresAt: new Date(+currentTime + duration),
    },
    currentTime,
  );
  return { session, token: `${id}.${secret}` };
}

/**
 * Validates a session token, returning `null` if malformed, unknown, mismatched, or expired.
 *
 * - Expired sessions (`clock.now() >= expiresAt`) are left stored until `createSession` clears them.
 * - When 20 days or less remain, extends `expiresAt` to 30 days after `clock.now()` and sets
 *   `refresh: true`; the token itself does not change.
 */
export async function validateSession(
  deps: { db: AppDatabase; clock: Clock },
  params: { token: string },
): Promise<ValidateSessionResult | null> {
  const currentTime = deps.clock.now();
  const session = await findVerifiedSession(deps, params);
  if (!session) return null;
  if (+currentTime >= +session.expiresAt) return null;
  const refresh = +session.expiresAt - +currentTime <= threshold;
  if (refresh) {
    session.expiresAt = new Date(+currentTime + duration);
    await sessions.updateSession(deps.db, { id: session.id, expiresAt: session.expiresAt });
  }
  return { session, refresh };
}

/**
 * Signs out: deletes the session a valid token names, even an expired one, so the token validates as null afterwards.
 * Any other token is a no-op.
 */
export async function invalidateSession(deps: { db: AppDatabase }, params: { token: string }): Promise<void> {
  const session = await findVerifiedSession(deps, params);
  if (session) {
    await sessions.deleteSession(deps.db, session.id);
  }
}

/**
 * Creates a pre-auth session expiring 10 minutes after `clock.now()` and returns its token.
 *
 * - The plaintext token is only available in this return value.
 * - Side effect: deletes all pre-auth sessions already expired at `clock.now()`.
 */
export async function createPreAuthSession<P extends PreAuthPurpose>(
  deps: { db: AppDatabase; clock: Clock; random: Random },
  params: { purpose: P; payload: PreAuthPayload<P> },
): Promise<{ session: PreAuthSession<P>; token: string }> {
  const currentTime = deps.clock.now();
  const id = deps.random.sessionId();
  const secret = deps.random.sessionSecret();
  const session = await preAuthSessions.createPreAuthSession<P>(
    deps.db,
    {
      id,
      purpose: params.purpose,
      secretHash: await hashSessionSecret(secret),
      payload: params.payload,
      expiresAt: new Date(+currentTime + preAuthDuration),
    } as PreAuthSession<P>,
    currentTime,
  );
  return { session, token: `${id}.${secret}` };
}

/**
 * Validates a pre-auth token for `purpose`, returning `null` if invalid, mismatched, or expired.
 *
 * - Read-only: does not extend expiry, clear expired rows, or consume the session;
 *   callers must delete it when the flow completes or cancels.
 * - Throws `DATABASE_ERROR` if the stored payload fails its purpose schema.
 */
export async function validatePreAuthSession<P extends PreAuthPurpose>(
  deps: { db: AppDatabase; clock: Clock },
  params: { token: string; purpose: P },
): Promise<PreAuthSession<P> | null> {
  const currentTime = deps.clock.now();
  const session = await findVerifiedToken(params.token, (id) =>
    preAuthSessions.findPreAuthSessionById(deps.db, id, params.purpose),
  );
  if (!session || +currentTime >= +session.expiresAt) return null;
  return session;
}
