import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '#lib/server/testing/database.js';
import { Role } from '#lib/models/role.js';
import type { LoggedInUser } from '#lib/models/user.js';
import { hashSessionSecret, PreAuthPurpose } from '#lib/models/session.js';
import { sql } from 'drizzle-orm';
import { tPreAuthSession } from '#lib/server/db/schema.js';
import {
  createUser,
  createUserIdentity,
  findUserIdentity,
  findUserByUsername,
  getIdentitiesOfUser,
} from '#lib/server/repositories/user.js';
import { findPreAuthSessionById } from '#lib/server/repositories/pre_auth_session.js';
import { findSessionById } from '#lib/server/repositories/session.js';
import {
  cancelSignUp,
  completeAccountLink,
  completeSignUp,
  confirmReauthentication,
  fetchPendingSignUp,
  signInWithIdentity,
  updateUsername,
} from './user';

let database: TestDatabase;
let author: LoggedInUser;

beforeAll(async () => {
  database = await createTestDatabase('use-case-user');
  author = { ...(await findUserByUsername(database.db, 'alice'))!, roles: [Role.ArticleAuthor] };
}, 120_000);

afterAll(async () => {
  await database?.close();
}, 120_000);

const instant = new Date('2026-06-01T00:00:00Z');

function deps(sessionId: string, at = instant) {
  return {
    db: database.db,
    clock: { now: () => at },
    random: { sessionId: () => sessionId, sessionSecret: () => `${sessionId}-secret` },
  };
}

describe('updateUsername', () => {
  it("accepts the actor's current username as a no-op", async () => {
    await expect(
      updateUsername({ db: database.db }, { actor: author, username: author.username }),
    ).resolves.toBeUndefined();
  });
});

function github(subject: string) {
  return { provider: 'github' as const, subject };
}

// The row version PostgreSQL assigns on every write, so an unchanged value shows that no UPDATE touched the row.
async function rowVersion(identity: { provider: string; subject: string }): Promise<string> {
  const result = await database.db.execute<{ xmin: string }>(
    sql`SELECT xmin::text FROM user_identity WHERE provider = ${identity.provider} AND subject = ${identity.subject}`,
  );
  return result.rows[0].xmin;
}

// Starts a pending sign-up for a new GitHub identity and returns its token.
async function startSignUp(
  subject: string,
  hints: { username?: string; name?: string } = {},
  next?: string,
  displayName?: string,
) {
  const result = await signInWithIdentity(deps(`pending-${subject}`), {
    identity: github(subject),
    displayName,
    hints,
    next,
  });
  if (result.status !== 'sign_up_required') throw new Error('expected a pending sign-up');
  return result.token;
}

describe('signInWithIdentity', () => {
  it('signs a known identity in to its user, updating only its display name', async () => {
    const user = await createUser(database.db, {
      username: 'known-identity',
      name: 'Known Identity',
      aboutMe: 'bio',
      identity: { ...github('100'), displayName: 'old-login' },
    });
    const result = await signInWithIdentity(deps('known'), {
      identity: github('100'),
      displayName: 'new-login',
      hints: { username: 'renamed', name: 'Renamed' },
    });
    expect(result).toMatchObject({ status: 'signed_in', token: 'known.known-secret', session: { userId: user.id } });
    expect(await findSessionById(database.db, 'known')).not.toBeNull();
    expect(await findUserByUsername(database.db, 'known-identity')).toEqual(user);
    expect(await findUserIdentity(database.db, github('100'))).toMatchObject({ displayName: 'new-login' });
  });

  it('keeps the stored display name of a known identity signed in without one', async () => {
    await createUser(database.db, {
      username: 'unnamed-identity',
      name: 'Unnamed Identity',
      aboutMe: '',
      identity: { ...github('102'), displayName: 'named' },
    });
    const before = await rowVersion(github('102'));
    await signInWithIdentity(deps('unnamed'), { identity: github('102'), hints: {} });
    expect(await findUserIdentity(database.db, github('102'))).toMatchObject({ displayName: 'named' });
    expect(await rowVersion(github('102'))).toBe(before);
  });

  it('leaves the identity row unwritten when its display name is unchanged', async () => {
    await createUser(database.db, {
      username: 'same-name',
      name: 'Same Name',
      aboutMe: '',
      identity: { ...github('103'), displayName: 'same-login' },
    });
    const before = await rowVersion(github('103'));
    await signInWithIdentity(deps('same'), { identity: github('103'), displayName: 'same-login', hints: {} });
    expect(await rowVersion(github('103'))).toBe(before);
  });

  it('starts a pending sign-up for an unknown identity without creating a user', async () => {
    const identity = github('101');
    const result = await signInWithIdentity(deps('unknown'), {
      identity,
      displayName: 'newcomer-login',
      hints: { username: 'newcomer' },
      next: '//evil.example',
    });
    expect(result).toMatchObject({
      status: 'sign_up_required',
      token: 'unknown.unknown-secret',
      session: { expiresAt: new Date(+instant + 10 * 60000) },
    });
    expect(await findPreAuthSessionById(database.db, 'unknown', PreAuthPurpose.SignUp)).toMatchObject({
      payload: { identity, displayName: 'newcomer-login', hints: { username: 'newcomer' }, next: '//evil.example' },
    });
    expect(await findUserIdentity(database.db, identity)).toBeNull();
    expect(await findUserByUsername(database.db, 'newcomer')).toBeNull();
  });
});

describe('fetchPendingSignUp', () => {
  const prefill = (token: string, at = instant) =>
    fetchPendingSignUp({ db: database.db, clock: { now: () => at } }, { token });

  it('returns the hints, provider, and next, and keeps the pending sign-up', async () => {
    const token = await startSignUp('200', { username: 'hinted', name: 'Hinted Name' }, '//evil.example');
    const pending = {
      id: token.split('.')[0],
      username: 'hinted',
      name: 'Hinted Name',
      provider: 'github',
      next: '//evil.example',
    };
    expect(await prefill(token)).toEqual(pending);
    expect(await prefill(token)).toEqual(pending);
  });

  it('falls back to the username hint for the name and to empty for the username', async () => {
    expect(await prefill(await startSignUp('201', { username: 'only-login' }))).toMatchObject({
      username: 'only-login',
      name: 'only-login',
    });
    expect(await prefill(await startSignUp('202'))).toMatchObject({ username: '', name: '' });
  });

  it('falls back to the username hint for an empty name hint', async () => {
    expect(await prefill(await startSignUp('205', { username: 'blank-name', name: '' }))).toMatchObject({
      username: 'blank-name',
      name: 'blank-name',
    });
  });

  it.each(['', 'no-separator', '.secret', 'id.', 'a.b.c', 'absent.secret'])(
    'returns null for the malformed or unknown token %j',
    async (token) => {
      expect(await prefill(token)).toBeNull();
    },
  );

  it('returns null for a wrong secret and keeps the pending sign-up', async () => {
    const token = await startSignUp('204', { username: 'wrong-secret' });
    expect(await prefill(`${token.split('.')[0]}.other-secret`)).toBeNull();
    expect(await prefill(token)).toMatchObject({ username: 'wrong-secret', name: 'wrong-secret' });
  });

  it('returns null for a pre-auth session of another flow', async () => {
    await database.db.insert(tPreAuthSession).values({
      id: 'prefill-other',
      purpose: 'link' as PreAuthPurpose,
      secretHash: await hashSessionSecret('prefill-other-secret'),
      payload: {},
      expiresAt: new Date(+instant + 60000),
    });
    expect(await prefill('prefill-other.prefill-other-secret')).toBeNull();
  });

  it('returns null for an expired pending sign-up', async () => {
    const token = await startSignUp('203');
    expect(await prefill(token, new Date(+instant + 10 * 60000))).toBeNull();
  });
});

describe('completeSignUp', () => {
  const complete = (token: string, username: string, name: string, sessionId = `done-${username}`) =>
    completeSignUp(deps(sessionId), { token, username, name });

  it('creates the user with its identity, ends the pending sign-up, and returns a session and next', async () => {
    const token = await startSignUp('300', {}, '/console', 'signed-up-login');
    const result = await complete(token, 'signed-up', 'Signed Up');
    expect(result).toMatchObject({ token: 'done-signed-up.done-signed-up-secret', next: '/console' });
    const user = await findUserByUsername(database.db, 'signed-up');
    expect(user).toMatchObject({ id: result!.session.userId, name: 'Signed Up', aboutMe: '' });
    expect(await getIdentitiesOfUser(database.db, user!.id)).toEqual([
      { ...github('300'), userId: user!.id, displayName: 'signed-up-login' },
    ]);
    expect(await findPreAuthSessionById(database.db, 'pending-300', PreAuthPurpose.SignUp)).toBeNull();
  });

  it('stores a null display name for a pending sign-up without one', async () => {
    const result = await complete(await startSignUp('307'), 'no-display', 'No Display');
    expect(await findUserIdentity(database.db, github('307'))).toEqual({
      ...github('307'),
      userId: result!.session.userId,
      displayName: null,
    });
  });

  it('returns null for a used pending sign-up and creates nothing', async () => {
    const token = await startSignUp('301');
    await complete(token, 'first-use', 'First Use');
    expect(await complete(token, 'second-use', 'Second Use')).toBeNull();
    expect(await findUserByUsername(database.db, 'second-use')).toBeNull();
  });

  it('returns null for a tampered or expired token and creates nothing', async () => {
    const token = await startSignUp('302');
    expect(await complete(`${token}x`, 'tampered', 'Tampered')).toBeNull();
    const expired = completeSignUp(deps('expired', new Date(+instant + 10 * 60000)), {
      token,
      username: 'expired',
      name: 'Expired',
    });
    expect(await expired).toBeNull();
    expect(await findUserIdentity(database.db, github('302'))).toBeNull();
  });

  it.each([
    ['@leading', 'Leading', { username: '用户名不能以 @ 开头' }],
    ['alice', 'Not Alice', { username: '用户名已存在' }],
  ])('rejects the username %j as PARAMETER_INVALID and keeps the pending sign-up', async (username, name, value) => {
    const token = await startSignUp(`303-${username}`);
    await expect(complete(token, username, name)).rejects.toMatchObject({
      body: { detail: { tag: 'PARAMETER_INVALID', value } },
    });
    expect(await fetchPendingSignUp({ db: database.db, clock: { now: () => instant } }, { token })).not.toBeNull();
  });

  it('rejects a taken name as PARAMETER_INVALID and keeps the pending sign-up', async () => {
    const token = await startSignUp('304');
    await expect(complete(token, 'fresh-name', author.name)).rejects.toMatchObject({
      body: { detail: { tag: 'PARAMETER_INVALID', value: { name: '昵称已存在' } } },
    });
    expect(await fetchPendingSignUp({ db: database.db, clock: { now: () => instant } }, { token })).not.toBeNull();
  });

  it('creates one account when the same pending sign-up completes twice concurrently', async () => {
    const token = await startSignUp('306');
    const results = await Promise.allSettled([
      complete(token, 'concurrent', 'Concurrent', 'concurrent-a'),
      complete(token, 'concurrent', 'Concurrent', 'concurrent-b'),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled' && result.value)).toHaveLength(1);
    expect(await findUserIdentity(database.db, github('306'))).toMatchObject({
      userId: (await findUserByUsername(database.db, 'concurrent'))!.id,
    });
  });

  it('throws DATABASE_ERROR when the identity already has a user, creating nothing and keeping the pending sign-up', async () => {
    const token = await startSignUp('305');
    await createUser(database.db, {
      username: 'raced',
      name: 'Raced',
      aboutMe: '',
      identity: { ...github('305'), displayName: null },
    });
    await expect(complete(token, 'raced-again', 'Raced Again')).rejects.toMatchObject({
      body: { detail: { tag: 'DATABASE_ERROR' } },
    });
    expect(await findUserByUsername(database.db, 'raced-again')).toBeNull();
    expect(await fetchPendingSignUp({ db: database.db, clock: { now: () => instant } }, { token })).not.toBeNull();
  });
});

describe('cancelSignUp', () => {
  it('deletes the pending sign-up so it can no longer complete', async () => {
    const token = await startSignUp('400');
    await cancelSignUp({ db: database.db, clock: { now: () => instant } }, { token });
    expect(await completeSignUp(deps('after-cancel'), { token, username: 'cancelled', name: 'Cancelled' })).toBeNull();
  });

  it('leaves an expired pending sign-up for the next creation to clear', async () => {
    const token = await startSignUp('402');
    await cancelSignUp({ db: database.db, clock: { now: () => new Date(+instant + 10 * 60000) } }, { token });
    expect(await findPreAuthSessionById(database.db, 'pending-402', PreAuthPurpose.SignUp)).not.toBeNull();
  });

  it('leaves the pending sign-up for a wrong secret', async () => {
    const token = await startSignUp('401');
    await cancelSignUp({ db: database.db, clock: { now: () => instant } }, { token: 'pending-401.wrong' });
    expect(await fetchPendingSignUp({ db: database.db, clock: { now: () => instant } }, { token })).not.toBeNull();
  });
});

// Creates a user signed up with GitHub `subject`, plus an auth session ID to act under.
async function linkingUser(subject: string) {
  const user = await createUser(database.db, {
    username: `linker-${subject}`,
    name: `Linker ${subject}`,
    aboutMe: '',
    identity: { ...github(subject), displayName: `login-${subject}` },
  });
  return { userId: user.id, authSessionId: `auth-${subject}` };
}

function google(subject: string) {
  return { provider: 'google' as const, subject };
}

// Re-authenticates `actor` with GitHub `subject` to link Google, and returns the account link token.
async function startLink(actor: { userId: string; authSessionId: string }, subject: string) {
  const result = await confirmReauthentication(deps(`link-${subject}`), {
    ...actor,
    identity: github(subject),
    target: 'google',
  });
  if (result.status !== 'confirmed') throw new Error('expected a confirmed re-authentication');
  return result.token;
}

describe('confirmReauthentication', () => {
  it("starts an account link for the user's own identity", async () => {
    const actor = await linkingUser('500');
    const result = await confirmReauthentication(deps('reauth-500'), {
      ...actor,
      identity: github('500'),
      displayName: 'renamed-500',
      target: 'google',
    });
    expect(result).toMatchObject({
      status: 'confirmed',
      token: 'reauth-500.reauth-500-secret',
      session: { expiresAt: new Date(+instant + 10 * 60000) },
    });
    expect(await findPreAuthSessionById(database.db, 'reauth-500', PreAuthPurpose.AccountLink)).toMatchObject({
      payload: { ...actor, provider: 'google' },
    });
    expect(await findUserIdentity(database.db, github('500'))).toMatchObject({ displayName: 'renamed-500' });
  });

  it('keeps the stored display name of an identity re-authenticated without one', async () => {
    const actor = await linkingUser('504');
    const before = await rowVersion(github('504'));
    await confirmReauthentication(deps('reauth-504'), { ...actor, identity: github('504'), target: 'google' });
    expect(await findUserIdentity(database.db, github('504'))).toMatchObject({ displayName: 'login-504' });
    expect(await rowVersion(github('504'))).toBe(before);
  });

  it('leaves the identity row unwritten when its display name is unchanged', async () => {
    const actor = await linkingUser('505');
    const before = await rowVersion(github('505'));
    await confirmReauthentication(deps('reauth-505'), {
      ...actor,
      identity: github('505'),
      displayName: 'login-505',
      target: 'google',
    });
    expect(await rowVersion(github('505'))).toBe(before);
  });

  it.each([
    ['another user', '501', true],
    ['no user', '502', false],
  ])('returns reauth_mismatch for an identity of %s, writing nothing', async (_, subject, owned) => {
    const actor = await linkingUser(subject);
    if (owned) await linkingUser(`${subject}-other`);
    const result = await confirmReauthentication(deps(`mismatch-${subject}`), {
      ...actor,
      identity: github(owned ? `${subject}-other` : `${subject}-unknown`),
      displayName: 'mismatched',
      target: 'google',
    });
    expect(result).toEqual({ status: 'reauth_mismatch' });
    expect(await findPreAuthSessionById(database.db, `mismatch-${subject}`, PreAuthPurpose.AccountLink)).toBeNull();
    if (owned) {
      expect(await findUserIdentity(database.db, github(`${subject}-other`))).toMatchObject({
        displayName: `login-${subject}-other`,
      });
    }
  });

  it('returns provider_taken when the user already has the target provider, writing only the display name', async () => {
    const actor = await linkingUser('503');
    await createUserIdentity(database.db, { ...google('g-503'), userId: actor.userId, displayName: null });
    const result = await confirmReauthentication(deps('taken-503'), {
      ...actor,
      identity: github('503'),
      displayName: 'renamed-503',
      target: 'google',
    });
    expect(result).toEqual({ status: 'provider_taken' });
    expect(await findPreAuthSessionById(database.db, 'taken-503', PreAuthPurpose.AccountLink)).toBeNull();
    expect(await findUserIdentity(database.db, github('503'))).toMatchObject({ displayName: 'renamed-503' });
  });
});

describe('completeAccountLink', () => {
  const complete = (
    token: string,
    actor: { userId: string; authSessionId: string },
    identity: { provider: 'github' | 'google' | 'telegram'; subject: string },
    at = instant,
    displayName?: string,
  ) => completeAccountLink({ db: database.db, clock: { now: () => at } }, { token, ...actor, identity, displayName });

  it('links the identity with its display name and consumes the account link', async () => {
    const actor = await linkingUser('600');
    const token = await startLink(actor, '600');
    expect(await complete(token, actor, google('g-600'), instant, 'Google 600')).toEqual({ status: 'linked' });
    expect(await findUserIdentity(database.db, google('g-600'))).toEqual({
      ...google('g-600'),
      userId: actor.userId,
      displayName: 'Google 600',
    });
    expect(await complete(token, actor, google('g-600'))).toBeNull();
  });

  it('links an identity without a display name as null', async () => {
    const actor = await linkingUser('607');
    const token = await startLink(actor, '607');
    expect(await complete(token, actor, google('g-607'))).toEqual({ status: 'linked' });
    expect(await findUserIdentity(database.db, google('g-607'))).toMatchObject({ displayName: null });
  });

  it.each([
    ['another user', { userId: 'someone-else' }],
    ['another auth session', { authSessionId: 'other-session' }],
  ])('returns null for an account link of %s and keeps it', async (_, override) => {
    const actor = await linkingUser(`601-${Object.keys(override)[0]}`);
    const token = await startLink(actor, `601-${Object.keys(override)[0]}`);
    expect(await complete(token, { ...actor, ...override }, google('g-601'))).toBeNull();
    expect(await complete(token, actor, google(`g-601-${Object.keys(override)[0]}`))).toEqual({ status: 'linked' });
  });

  it('returns null for an identity at another provider than the account link, writing nothing', async () => {
    const actor = await linkingUser('602');
    const token = await startLink(actor, '602');
    expect(await complete(token, actor, { provider: 'telegram', subject: 't-602' })).toBeNull();
    expect(await getIdentitiesOfUser(database.db, actor.userId)).toHaveLength(1);
  });

  it('returns null for a tampered or expired token, writing nothing', async () => {
    const actor = await linkingUser('603');
    const token = await startLink(actor, '603');
    expect(await complete(`${token}x`, actor, google('g-603'))).toBeNull();
    expect(await complete(token, actor, google('g-603'), new Date(+instant + 10 * 60000))).toBeNull();
    expect(await getIdentitiesOfUser(database.db, actor.userId)).toHaveLength(1);
  });

  it('returns identity_taken for an identity another user holds and consumes the account link', async () => {
    const holder = await linkingUser('604-holder');
    await createUserIdentity(database.db, { ...google('g-604'), userId: holder.userId, displayName: null });
    const actor = await linkingUser('604');
    const token = await startLink(actor, '604');
    expect(await complete(token, actor, google('g-604'))).toEqual({ status: 'identity_taken' });
    expect(await complete(token, actor, google('g-604-other'))).toBeNull();
  });

  it('returns provider_taken when the user gained the provider after re-authenticating', async () => {
    const actor = await linkingUser('605');
    const token = await startLink(actor, '605');
    await createUserIdentity(database.db, { ...google('g-605-first'), userId: actor.userId, displayName: null });
    expect(await complete(token, actor, google('g-605-second'))).toEqual({ status: 'provider_taken' });
    expect(await findUserIdentity(database.db, google('g-605-second'))).toBeNull();
    expect(await complete(token, actor, google('g-605-third'))).toBeNull();
  });

  it('links once when two callbacks complete the same account link concurrently', async () => {
    const actor = await linkingUser('606');
    const token = await startLink(actor, '606');
    const results = await Promise.all([
      complete(token, actor, google('g-606-a')),
      complete(token, actor, google('g-606-b')),
    ]);
    expect(results.filter((result) => result?.status === 'linked')).toHaveLength(1);
    expect(results.filter((result) => result?.status !== 'linked')).toEqual([
      expect.toBeOneOf([null, { status: 'identity_taken' }, { status: 'provider_taken' }]),
    ]);
    expect((await getIdentitiesOfUser(database.db, actor.userId)).map((identity) => identity.provider)).toEqual([
      'github',
      'google',
    ]);
  });
});
