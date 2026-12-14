import {
  preAuthPayloadSchemas,
  type PreAuthPayload,
  type PreAuthPurpose,
  type PreAuthSession,
} from '#lib/models/session.js';
import { and, eq, lte } from 'drizzle-orm';
import { tPreAuthSession, type AppDatabase } from '#lib/server/db/schema.js';
import { wrap } from './utils';

/**
 * Finds a pre-auth session matching both `sessionId` and `purpose`.
 *
 * - Returns `null` if the session is missing or belongs to another purpose.
 * - Throws `DATABASE_ERROR` if the stored payload fails its purpose schema.
 * - Returns the stored `secretHash`; the caller must verify the secret.
 */
export async function findPreAuthSessionById<P extends PreAuthPurpose>(
  db: AppDatabase,
  sessionId: string,
  purpose: P,
): Promise<PreAuthSession<P> | null> {
  return wrap('findPreAuthSessionById', async () => {
    const [row] = await db
      .select()
      .from(tPreAuthSession)
      .where(and(eq(tPreAuthSession.id, sessionId), eq(tPreAuthSession.purpose, purpose)));
    if (!row) return null;
    // `satisfies` on the schema map ties each purpose to its schema, which TypeScript cannot correlate through `P`.
    const payload = preAuthPayloadSchemas[purpose].parse(row.payload) as PreAuthPayload<P>;
    const { id, secretHash, expiresAt } = row;
    return { id, purpose, secretHash, payload, expiresAt } as PreAuthSession<P>;
  });
}

/**
 * Stores `session` as given after deleting all pre-auth sessions (of any purpose)
 * with `expiresAt <= now`.
 */
export async function createPreAuthSession<P extends PreAuthPurpose>(
  db: AppDatabase,
  session: PreAuthSession<P>,
  now: Date,
): Promise<PreAuthSession<P>> {
  return wrap('createPreAuthSession', () =>
    db.transaction(async (tx) => {
      await tx.delete(tPreAuthSession).where(lte(tPreAuthSession.expiresAt, now));
      await tx.insert(tPreAuthSession).values(session);
      return session;
    }),
  );
}

/** Deletes the pre-auth session without checking existence. */
export async function deletePreAuthSession(db: AppDatabase, sessionId: string): Promise<void> {
  return wrap('deletePreAuthSession', async () => {
    await db.delete(tPreAuthSession).where(eq(tPreAuthSession.id, sessionId));
  });
}
