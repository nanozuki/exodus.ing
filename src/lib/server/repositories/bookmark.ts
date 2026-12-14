import type { BookmarkState } from '#lib/models/bookmark.js';
import { and, eq, sql } from 'drizzle-orm';
import { tArticle, tBookmark, type AppDatabase } from '#lib/server/db/schema.js';
import { wrap } from './utils';

type QueryDatabase = Pick<AppDatabase, 'select'>;

async function state(
  db: QueryDatabase,
  { articleId, userId }: GetBookmarkStateOfArticleParams,
): Promise<BookmarkState> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::integer`,
      bookmarked:
        userId === undefined
          ? sql<null>`null`
          : sql<boolean>`coalesce(bool_or(${tBookmark.userId} = ${userId}), false)`,
    })
    .from(tBookmark)
    .where(eq(tBookmark.articleId, articleId));
  return { articleId, ...row };
}

/** Omit `userId` for an anonymous viewer. */
export interface GetBookmarkStateOfArticleParams {
  articleId: string;
  userId?: string;
}

/**
 * Reads an article's bookmark count and whether the viewer bookmarked it.
 * `bookmarked` is `null` when `userId` is omitted.
 */
export async function getBookmarkStateOfArticle(
  db: AppDatabase,
  params: GetBookmarkStateOfArticleParams,
): Promise<BookmarkState> {
  return wrap('getBookmarkStateOfArticle', () => state(db, params));
}

export interface CreateBookmarkParams {
  articleId: string;
  userId: string;
}

/**
 * Adds a bookmark, increments the article's bookmark count, and returns the updated state.
 * Does not check for an existing bookmark; the schema permits duplicates.
 */
export async function createBookmark(db: AppDatabase, params: CreateBookmarkParams): Promise<BookmarkState> {
  return wrap('createBookmark', () =>
    db.transaction(async (tx) => {
      await tx.insert(tBookmark).values({ ...params, createdAt: new Date() });
      await tx
        .update(tArticle)
        .set({ bookmarkCount: sql`${tArticle.bookmarkCount} + 1` })
        .where(eq(tArticle.id, params.articleId));
      return state(tx, params);
    }),
  );
}

export interface DeleteBookmarkParams {
  articleId: string;
  userId: string;
}

/**
 * Deletes all matching bookmarks for the user and article and decrements the article's bookmark count accordingly.
 * No-op when no bookmark exists.
 */
export async function deleteBookmark(db: AppDatabase, params: DeleteBookmarkParams): Promise<void> {
  return wrap('deleteBookmark', () =>
    db.transaction(async (tx) => {
      // Duplicate relationships and repeated removals require counting rows actually deleted.
      const deleted = await tx
        .delete(tBookmark)
        .where(and(eq(tBookmark.userId, params.userId), eq(tBookmark.articleId, params.articleId)))
        .returning({ articleId: tBookmark.articleId });
      if (deleted.length)
        await tx
          .update(tArticle)
          .set({ bookmarkCount: sql`${tArticle.bookmarkCount} - ${deleted.length}` })
          .where(eq(tArticle.id, params.articleId));
    }),
  );
}
