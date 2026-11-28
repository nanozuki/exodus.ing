import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { decodeIdPath, getPathParent } from '#lib/models/id_path.js';
import { createTestDatabase, type TestDatabase } from '#lib/server/testing/database.js';
import { tArticle, tBookmark, tComment, tUser, tUserIdentity } from '#lib/server/db/schema.js';

let database: TestDatabase;

beforeAll(async () => {
  database = await createTestDatabase('data-migrations');
}, 120_000);

afterAll(async () => {
  await database?.close();
}, 120_000);

// Runs a migration's statements in order, split the way drizzle-kit's migrator splits them.
async function runMigration(folder: string) {
  const file = new URL(`../../../../migrations/${folder}/migration.sql`, import.meta.url);
  const statements = (await readFile(file, 'utf8')).split('--> statement-breakpoint');
  for (const statement of statements) {
    await database.db.execute(sql.raw(statement));
  }
}

describe('20261128190118_backfill_user_identities_and_article_counts', () => {
  const folder = '20261128190118_backfill_user_identities_and_article_counts';

  async function identities() {
    return database.db
      .select({ subject: tUserIdentity.subject, username: tUser.username, createdAt: tUserIdentity.createdAt })
      .from(tUserIdentity)
      .innerJoin(tUser, eq(tUser.id, tUserIdentity.userId))
      .where(eq(tUserIdentity.provider, 'github'))
      .orderBy(tUserIdentity.subject);
  }

  async function articleCounts() {
    return database.db
      .select({
        id: tArticle.id,
        commentCount: tArticle.commentCount,
        bookmarkCount: tArticle.bookmarkCount,
        replyCount: tArticle.replyCount,
      })
      .from(tArticle)
      .orderBy(tArticle.id);
  }

  it('copies each GitHub ID into an identity once, leaving existing identities as they are, even when run again', async () => {
    const db = database.db;
    // A later migration drops `github_id`, so the test database lacks the column this migration reads.
    await db.execute(sql`ALTER TABLE "user" ADD COLUMN "github_id" integer`);
    await db.execute(sql`UPDATE "user" SET "github_id" = 1001 WHERE "username" = 'alice'`);
    await db.execute(sql`UPDATE "user" SET "github_id" = 1002 WHERE "username" = 'bob'`);
    const [alice] = await db.select({ id: tUser.id }).from(tUser).where(eq(tUser.username, 'alice'));
    const [bob] = await db.select({ createdAt: tUser.createdAt }).from(tUser).where(eq(tUser.username, 'bob'));
    const earlier = new Date('2000-01-01T00:00:00Z');
    await db
      .insert(tUserIdentity)
      .values({ provider: 'github', subject: '1001', userId: alice.id, createdAt: earlier });

    await runMigration(folder);
    const once = await identities();
    expect(once).toEqual([
      { subject: '1001', username: 'alice', createdAt: earlier },
      { subject: '1002', username: 'bob', createdAt: bob.createdAt },
    ]);

    await runMigration(folder);
    expect(await identities()).toEqual(once);
  });

  it("recounts every article's comments, bookmarks, and direct replies", async () => {
    const db = database.db;
    const articles = await db.select({ id: tArticle.id, path: tArticle.path }).from(tArticle).orderBy(tArticle.id);
    const expected = [];
    for (const article of articles) {
      expected.push({
        id: article.id,
        commentCount: await db.$count(tComment, eq(tComment.articleId, article.id)),
        bookmarkCount: await db.$count(tBookmark, eq(tBookmark.articleId, article.id)),
        replyCount: articles.filter((other) => getPathParent(decodeIdPath(other.path)) === article.id).length,
      });
    }
    // The fixtures must exercise every count, or a broken subquery that yields zero would pass.
    for (const key of ['commentCount', 'bookmarkCount', 'replyCount'] as const) {
      expect(expected.some((counts) => counts[key] > 0)).toBe(true);
    }
    await db.update(tArticle).set({ commentCount: 99, bookmarkCount: 99, replyCount: 99 });

    await runMigration(folder);

    expect(await articleCounts()).toEqual(expected);
  });
});
