import type { IdentityProvider, User, UserIdentity } from '#lib/models/user.js';
import { and, asc, eq } from 'drizzle-orm';
import { tUser, tUserIdentity, type AppDatabase, type UserIdentityRow, type UserRow } from '#lib/server/db/schema.js';
import { newNanoId, newVerifyCode, wrap } from './utils';

function model(row: UserRow): User {
  const { id, username, name, aboutMe, verifyCode } = row;
  return { id, username, name, aboutMe, verifyCode };
}

function identityModel(row: UserIdentityRow): UserIdentity {
  const { provider, subject, userId, displayName } = row;
  return { provider, subject, userId, displayName };
}

/** Looks up a 16-character legacy ID by its first six characters; other IDs are used as given. */
export async function findUserById(db: AppDatabase, id: string): Promise<User | null> {
  return wrap('findUserById', async () => {
    const [row] = await db
      .select()
      .from(tUser)
      .where(eq(tUser.id, id.length === 16 ? id.slice(0, 6) : id));
    return row ? model(row) : null;
  });
}

export async function findUserByUsername(db: AppDatabase, username: string): Promise<User | null> {
  return wrap('findUserByUsername', async () => {
    const [row] = await db.select().from(tUser).where(eq(tUser.username, username));
    return row ? model(row) : null;
  });
}

export async function findUserByName(db: AppDatabase, name: string): Promise<User | null> {
  return wrap('findUserByName', async () => {
    const [row] = await db.select().from(tUser).where(eq(tUser.name, name));
    return row ? model(row) : null;
  });
}

export async function findUserIdentity(
  db: AppDatabase,
  identity: { provider: IdentityProvider; subject: string },
): Promise<UserIdentity | null> {
  return wrap('findUserIdentity', async () => {
    const [row] = await db
      .select()
      .from(tUserIdentity)
      .where(and(eq(tUserIdentity.provider, identity.provider), eq(tUserIdentity.subject, identity.subject)));
    return row ? identityModel(row) : null;
  });
}

/** Returns every sign-in identity of the user, oldest first; `[]` also for an unknown user. */
export async function getIdentitiesOfUser(db: AppDatabase, userId: string): Promise<UserIdentity[]> {
  return wrap('getIdentitiesOfUser', async () =>
    (
      await db
        .select()
        .from(tUserIdentity)
        .where(eq(tUserIdentity.userId, userId))
        .orderBy(asc(tUserIdentity.createdAt))
    ).map(identityModel),
  );
}

/**
 * Adds a sign-in identity to its `userId` without checking that the user exists.
 *
 * - Throws `PARAMETER_INVALID` on `identity` if already bound to any user.
 * - Throws `PARAMETER_INVALID` on `provider` if the user already has that provider.
 */
export async function createUserIdentity(db: AppDatabase, identity: UserIdentity): Promise<UserIdentity> {
  return wrap('createUserIdentity', async () => {
    await db.insert(tUserIdentity).values({ ...identity, createdAt: new Date() });
    return identity;
  });
}

/**
 * Sets the `displayName` of the identity `subject` at `provider`, whichever user owns it, without checking that it
 * exists.
 */
export async function updateUserIdentity(
  db: AppDatabase,
  params: { provider: IdentityProvider; subject: string; displayName: string | null },
): Promise<void> {
  return wrap('updateUserIdentity', async () => {
    await db
      .update(tUserIdentity)
      .set({ displayName: params.displayName })
      .where(and(eq(tUserIdentity.provider, params.provider), eq(tUserIdentity.subject, params.subject)));
  });
}

/**
 * Deletes the matching sign-in identity unless it is the user's only one,
 * returning whether a row was deleted.
 *
 * - Serialized per user so concurrent deletes cannot leave a user with no identity.
 * - Returns `false` without deleting when the identity does not match `(userId, provider, subject)`
 *   or when the user has fewer than two identities.
 */
export async function deleteUserIdentity(
  db: AppDatabase,
  params: { userId: string; provider: IdentityProvider; subject: string },
): Promise<boolean> {
  return wrap('deleteUserIdentity', async () =>
    db.transaction(async (tx) => {
      // Locking the user row serializes concurrent deletes for one user, so each sees the others' results.
      await tx.select({ id: tUser.id }).from(tUser).where(eq(tUser.id, params.userId)).for('update');
      if ((await tx.$count(tUserIdentity, eq(tUserIdentity.userId, params.userId))) < 2) return false;
      const deleted = await tx
        .delete(tUserIdentity)
        .where(
          and(
            eq(tUserIdentity.userId, params.userId),
            eq(tUserIdentity.provider, params.provider),
            eq(tUserIdentity.subject, params.subject),
          ),
        )
        .returning({ subject: tUserIdentity.subject });
      return deleted.length > 0;
    }),
  );
}

/** Returns every user ordered by ID, without truncation. */
export async function getUsers(db: AppDatabase): Promise<User[]> {
  return wrap('getUsers', async () => (await db.select().from(tUser).orderBy(asc(tUser.id))).map(model));
}

export interface CreateUserParams {
  username: string;
  name: string;
  aboutMe: string;
  identity: { provider: IdentityProvider; subject: string; displayName: string | null };
}

/**
 * Creates a user together with its initial sign-in identity atomically.
 *
 * - Throws `PARAMETER_INVALID` on `username` or `name` if already taken.
 * - Throws `DATABASE_ERROR` if the identity already belongs to a user.
 */
export async function createUser(db: AppDatabase, { identity, ...profile }: CreateUserParams): Promise<User> {
  return wrap('createUser', async () =>
    db.transaction(async (tx) => {
      let id = newNanoId();
      while (await tx.$count(tUser, eq(tUser.id, id))) id = newNanoId();
      const now = new Date();
      const [row] = await tx
        .insert(tUser)
        .values({ ...profile, id, verifyCode: newVerifyCode(), createdAt: now, updatedAt: now })
        .returning();
      await tx.insert(tUserIdentity).values({ ...identity, userId: id, createdAt: now });
      return model(row);
    }),
  );
}

export interface UpdateUserParams {
  id: string;
  username?: string;
  name?: string;
  aboutMe?: string;
}

/**
 * Updates the supplied fields without checking existence and leaves `updatedAt` unchanged.
 * Throws `PARAMETER_INVALID` on `username` or `name` if already taken.
 */
export async function updateUser(db: AppDatabase, { id, ...patch }: UpdateUserParams): Promise<void> {
  return wrap('updateUser', async () => {
    await db.update(tUser).set(patch).where(eq(tUser.id, id));
  });
}
