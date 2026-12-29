import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '#lib/server/testing/database.js';
import { expectAny } from '#lib/testing/matchers.js';
import { tUserIdentity } from '#lib/server/db/schema.js';
import {
  createUser,
  createUserIdentity,
  deleteUserIdentity,
  findUserById,
  findUserIdentity,
  getIdentitiesOfUser,
  getUsers,
  updateUser,
  updateUserIdentity,
} from './user';

let database: TestDatabase;

beforeAll(async () => {
  database = await createTestDatabase('repository-user');
}, 120_000);

afterAll(async () => {
  await database?.close();
}, 120_000);

function profile(username: string) {
  return {
    username,
    name: `Name of ${username}`,
    aboutMe: '',
    identity: { ...githubIdentity(`gh-${username}`), displayName: null },
  };
}

function githubIdentity(subject: string) {
  return { provider: 'github' as const, subject };
}

async function seededUser(username: string) {
  return (await getUsers(database.db)).find((user) => user.username === username)!;
}

describe('createUser', () => {
  it('generates a six-character ID and a 32-character verification code', async () => {
    const user = await createUser(database.db, profile('generated-ids'));
    expect(user.id).toMatch(/^[a-z0-9]{6}$/);
    expect(user.verifyCode).toMatch(/^[a-z0-9]{32}$/);
  });

  it('stores the identity, with its display name, for the new user', async () => {
    const attempt = profile('with-identity');
    const user = await createUser(database.db, { ...attempt, identity: { ...attempt.identity, displayName: 'octo' } });
    expect(await getIdentitiesOfUser(database.db, user.id)).toEqual([
      { ...githubIdentity('gh-with-identity'), userId: user.id, displayName: 'octo' },
    ]);
  });

  it('throws PARAMETER_INVALID on username for a taken username and stores no identity', async () => {
    const db = database.db;
    await createUser(db, profile('taken-on-create'));
    const attempt = {
      ...profile('taken-on-create'),
      name: 'Other',
      identity: { ...githubIdentity('gh-taken-retry'), displayName: null },
    };
    await expect(createUser(db, attempt)).rejects.toMatchObject({
      status: 400,
      body: { detail: { tag: 'PARAMETER_INVALID', value: { username: '用户名已存在' } } },
    });
    expect(await findUserIdentity(db, githubIdentity('gh-taken-retry'))).toBeNull();
  });

  it('throws PARAMETER_INVALID on name for a taken name', async () => {
    const db = database.db;
    await createUser(db, profile('name-owner'));
    await expect(createUser(db, { ...profile('name-thief'), name: 'Name of name-owner' })).rejects.toMatchObject({
      body: { detail: { tag: 'PARAMETER_INVALID', value: { name: '昵称已存在' } } },
    });
  });

  it('throws DATABASE_ERROR for an identity another user holds and stores no user', async () => {
    const db = database.db;
    await createUser(db, profile('identity-owner'));
    const attempt = {
      ...profile('identity-copy'),
      identity: { ...githubIdentity('gh-identity-owner'), displayName: null },
    };
    await expect(createUser(db, attempt)).rejects.toMatchObject({
      body: { detail: { tag: 'DATABASE_ERROR', value: { operation: 'createUser' } } },
    });
    expect((await getUsers(db)).some((user) => user.username === 'identity-copy')).toBe(false);
  });
});

describe('createUserIdentity', () => {
  it('adds a sign-in method, with its display name, to the user', async () => {
    const user = await createUser(database.db, profile('links-google'));
    const identity = { provider: 'google' as const, subject: 'g-links-google', userId: user.id, displayName: 'G' };
    expect(await createUserIdentity(database.db, identity)).toEqual(identity);
    expect(await findUserIdentity(database.db, identity)).toEqual(identity);
  });

  it('throws PARAMETER_INVALID on identity for an identity another user holds, writing nothing', async () => {
    const owner = await createUser(database.db, profile('identity-holder'));
    const other = await createUser(database.db, profile('identity-taker'));
    await expect(
      createUserIdentity(database.db, { ...githubIdentity('gh-identity-holder'), userId: other.id, displayName: null }),
    ).rejects.toMatchObject({
      status: 400,
      body: { detail: { tag: 'PARAMETER_INVALID', value: { identity: expectAny(String) } } },
    });
    expect(await findUserIdentity(database.db, githubIdentity('gh-identity-holder'))).toMatchObject({
      userId: owner.id,
    });
  });

  it("throws PARAMETER_INVALID on identity for the user's own identity", async () => {
    const user = await createUser(database.db, profile('readds-own'));
    await expect(
      createUserIdentity(database.db, { ...githubIdentity('gh-readds-own'), userId: user.id, displayName: null }),
    ).rejects.toMatchObject({
      body: { detail: { tag: 'PARAMETER_INVALID', value: { identity: expectAny(String) } } },
    });
  });

  it('throws PARAMETER_INVALID on provider when the user already has that provider, writing nothing', async () => {
    const user = await createUser(database.db, profile('second-github'));
    await expect(
      createUserIdentity(database.db, { ...githubIdentity('gh-second-github-2'), userId: user.id, displayName: null }),
    ).rejects.toMatchObject({
      status: 400,
      body: { detail: { tag: 'PARAMETER_INVALID', value: { provider: expectAny(String) } } },
    });
    expect(await getIdentitiesOfUser(database.db, user.id)).toHaveLength(1);
  });
});

describe('deleteUserIdentity', () => {
  it('deletes one of several identities and returns true', async () => {
    const user = await createUser(database.db, profile('unlinks-github'));
    await createUserIdentity(database.db, {
      provider: 'google',
      subject: 'g-unlinks-github',
      userId: user.id,
      displayName: null,
    });
    expect(
      await deleteUserIdentity(database.db, { userId: user.id, provider: 'github', subject: 'gh-unlinks-github' }),
    ).toBe(true);
    expect(await getIdentitiesOfUser(database.db, user.id)).toEqual([
      { provider: 'google', subject: 'g-unlinks-github', userId: user.id, displayName: null },
    ]);
  });

  it("keeps the user's only identity and returns false", async () => {
    const user = await createUser(database.db, profile('only-github'));
    expect(
      await deleteUserIdentity(database.db, { userId: user.id, provider: 'github', subject: 'gh-only-github' }),
    ).toBe(false);
    expect(await getIdentitiesOfUser(database.db, user.id)).toHaveLength(1);
  });

  it('returns false for a provider the user has no identity at', async () => {
    const user = await createUser(database.db, profile('no-telegram'));
    await createUserIdentity(database.db, {
      provider: 'google',
      subject: 'g-no-telegram',
      userId: user.id,
      displayName: null,
    });
    expect(
      await deleteUserIdentity(database.db, { userId: user.id, provider: 'telegram', subject: 't-no-telegram' }),
    ).toBe(false);
    expect(await getIdentitiesOfUser(database.db, user.id)).toHaveLength(2);
  });

  it('returns false, deleting nothing, when the identity at provider has another subject', async () => {
    const user = await createUser(database.db, profile('relinked'));
    await createUserIdentity(database.db, {
      provider: 'google',
      subject: 'g-relinked-new',
      userId: user.id,
      displayName: null,
    });
    expect(
      await deleteUserIdentity(database.db, { userId: user.id, provider: 'google', subject: 'g-relinked-old' }),
    ).toBe(false);
    expect(await getIdentitiesOfUser(database.db, user.id)).toHaveLength(2);
  });

  it('leaves one identity when both of two are deleted concurrently', async () => {
    const user = await createUser(database.db, profile('concurrent-unlink'));
    await createUserIdentity(database.db, {
      provider: 'google',
      subject: 'g-concurrent-unlink',
      userId: user.id,
      displayName: null,
    });
    const results = await Promise.all([
      deleteUserIdentity(database.db, { userId: user.id, provider: 'github', subject: 'gh-concurrent-unlink' }),
      deleteUserIdentity(database.db, { userId: user.id, provider: 'google', subject: 'g-concurrent-unlink' }),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await getIdentitiesOfUser(database.db, user.id)).toHaveLength(1);
  });
});

describe('findUserIdentity', () => {
  it('returns the identity naming its owner', async () => {
    const user = await createUser(database.db, profile('found-identity'));
    expect(await findUserIdentity(database.db, githubIdentity('gh-found-identity'))).toEqual({
      ...githubIdentity('gh-found-identity'),
      userId: user.id,
      displayName: null,
    });
  });

  it('returns null for an unknown subject', async () => {
    expect(await findUserIdentity(database.db, githubIdentity('gh-nobody'))).toBeNull();
  });

  it('returns null for a known subject at another provider', async () => {
    await createUser(database.db, profile('other-provider'));
    expect(await findUserIdentity(database.db, { provider: 'google', subject: 'gh-other-provider' })).toBeNull();
  });
});

describe('updateUserIdentity', () => {
  it('sets the display name of only the given identity', async () => {
    const user = await createUser(database.db, profile('renamed'));
    await createUserIdentity(database.db, {
      provider: 'google',
      subject: 'g-renamed',
      userId: user.id,
      displayName: 'G',
    });
    await updateUserIdentity(database.db, { ...githubIdentity('gh-renamed'), displayName: 'renamed-login' });
    expect(await findUserIdentity(database.db, githubIdentity('gh-renamed'))).toMatchObject({
      displayName: 'renamed-login',
    });
    expect(await findUserIdentity(database.db, { provider: 'google', subject: 'g-renamed' })).toMatchObject({
      displayName: 'G',
    });
  });

  it('clears the display name with null', async () => {
    const user = await createUser(database.db, profile('cleared'));
    await updateUserIdentity(database.db, { ...githubIdentity('gh-cleared'), displayName: 'named' });
    await updateUserIdentity(database.db, { ...githubIdentity('gh-cleared'), displayName: null });
    expect(await findUserIdentity(database.db, githubIdentity('gh-cleared'))).toMatchObject({
      userId: user.id,
      displayName: null,
    });
  });

  it('does nothing for an unknown identity', async () => {
    await updateUserIdentity(database.db, { ...githubIdentity('gh-absent'), displayName: 'x' });
    expect(await findUserIdentity(database.db, githubIdentity('gh-absent'))).toBeNull();
  });
});

describe('getIdentitiesOfUser', () => {
  it('returns every identity of the user, oldest first', async () => {
    const user = await createUser(database.db, profile('two-identities'));
    await database.db.insert(tUserIdentity).values({
      provider: 'google',
      subject: 'g-earlier',
      userId: user.id,
      createdAt: new Date('2000-01-01T00:00:00Z'),
    });
    expect((await getIdentitiesOfUser(database.db, user.id)).map((identity) => identity.subject)).toEqual([
      'g-earlier',
      'gh-two-identities',
    ]);
  });

  it('returns an empty list for an unknown user', async () => {
    expect(await getIdentitiesOfUser(database.db, 'absent')).toEqual([]);
  });
});

describe('findUserById', () => {
  it('finds a user by the first six characters of a 16-character legacy ID', async () => {
    const user = await createUser(database.db, profile('legacy-id'));
    expect(await findUserById(database.db, `${user.id}0123456789`)).toEqual(user);
  });
});

describe('getUsers', () => {
  it('returns every user ordered by ID', async () => {
    const ids = (await getUsers(database.db)).map((user) => user.id);
    expect(ids).toEqual([...ids].sort());
  });
});

describe('updateUser', () => {
  it('does nothing for an unknown ID', async () => {
    await expect(updateUser(database.db, { id: 'absent', name: 'no-op' })).resolves.toBeUndefined();
  });

  it("rejects another user's username as PARAMETER_INVALID on username without changes", async () => {
    const alice = await seededUser('alice');
    const bob = await seededUser('bob');
    await expect(updateUser(database.db, { id: alice.id, username: bob.username })).rejects.toMatchObject({
      status: 400,
      body: { detail: { tag: 'PARAMETER_INVALID', value: { username: '用户名已存在' } } },
    });
    expect(await findUserById(database.db, alice.id)).toEqual(alice);
  });

  it("rejects another user's name as PARAMETER_INVALID on name without changes", async () => {
    const alice = await seededUser('alice');
    const bob = await seededUser('bob');
    await expect(updateUser(database.db, { id: alice.id, name: bob.name })).rejects.toMatchObject({
      status: 400,
      body: { detail: { tag: 'PARAMETER_INVALID', value: { name: '昵称已存在' } } },
    });
    expect(await findUserById(database.db, alice.id)).toEqual(alice);
  });
});
