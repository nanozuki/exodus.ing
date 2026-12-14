import type { Article } from '#lib/models/article.js';
import type { LoggedInUser } from '#lib/models/user.js';
import { userHasPermission } from '#lib/models/user.js';
import { Permission } from '#lib/models/role.js';
import { throwError } from '#lib/errors.js';
import { compileArticle, type MarkdownArticleIssue } from '#lib/markdown.js';
import type { AppDatabase } from '#lib/server/db/schema.js';
import type { NameResolver } from '#lib/server/adapters/name_resolver.js';
import { getArticleById, createArticle, updateArticle } from '#lib/server/repositories/article.js';

export type SaveMarkdownArticleResult = { ok: true; articleId: string } | { ok: false; issues: MarkdownArticleIssue[] };

/**
 * `unverified-domain` means the actor's verification code is missing from the URL
 * host's TXT records and nothing was written.
 */
export type SaveExternalArticleResult = { ok: true; articleId: string } | { ok: false; reason: 'unverified-domain' };

function requireAuthor(actor: LoggedInUser): void {
  if (!userHasPermission(actor, Permission.CreateArticle)) throwError('FORBIDDEN', { operation: '编辑文章' });
}

/**
 * Loads an article for its author's editor.
 *
 * - Requires `CreateArticle`; throws `FORBIDDEN` if the actor lacks permission or is not the author.
 * - Throws `NOT_FOUND` when the article does not exist.
 */
export async function getEditableArticle(
  deps: { db: AppDatabase },
  params: { actor: LoggedInUser; articleId: string },
): Promise<Article> {
  requireAuthor(params.actor);
  const article = await getArticleById(deps.db, params.articleId);
  if (article.author.id !== params.actor.id) return throwError('FORBIDDEN', { operation: '编辑其他作者的文章' });
  return article;
}

/**
 * Creates or updates a Markdown article, deriving its title from compiled `content`.
 *
 * - Requires `CreateArticle` (`FORBIDDEN` otherwise).
 * - Returns `{ ok: false, issues }` without writing on compilation issues.
 * - With `articleId`, updates the actor's own article (keeping its content type and
 *   reply parent); throws `BAD_REQUEST` for another author's article.
 * - Without `articleId`, creates a new article (replying to `replyToId` if given).
 */
export async function saveMarkdownArticle(
  deps: { db: AppDatabase },
  params: { actor: LoggedInUser; articleId?: string; content: string; replyToId?: string },
): Promise<SaveMarkdownArticleResult> {
  requireAuthor(params.actor);
  const { title, issues } = await compileArticle(params.content);
  if (issues.length) return { ok: false, issues };
  if (params.articleId) {
    const article = await getArticleById(deps.db, params.articleId);
    if (article.author.id !== params.actor.id) return throwError('BAD_REQUEST', '只能编辑自己的文章');
    await updateArticle(deps.db, { id: params.articleId, title, content: params.content });
    return { ok: true, articleId: params.articleId };
  }
  const article = await createArticle(deps.db, {
    authorId: params.actor.id,
    title,
    content: params.content,
    contentType: 'markdown',
    replyToId: params.replyToId,
  });
  return { ok: true, articleId: article.id };
}

/**
 * Reports whether any TXT record of `url.hostname` contains
 * `exodus-site-verification=<verificationCode>` as a substring.
 */
export async function verifyDomainOwnership(
  deps: { nameResolver: NameResolver },
  params: { url: URL; verificationCode: string },
): Promise<boolean> {
  return (await deps.nameResolver.resolveTxt(params.url.hostname)).some((record) =>
    record.includes(`exodus-site-verification=${params.verificationCode}`),
  );
}

/**
 * Creates or updates an article linking to an external page.
 *
 * - Pass the raw URL string as `content` (stored verbatim) and its parsed `URL` as `url`.
 * - Requires `CreateArticle` (`FORBIDDEN` otherwise).
 * - Verifies domain ownership before loading any edit target; returns
 *   `{ ok: false, reason: 'unverified-domain' }` without writing if verification fails.
 * - With `articleId`, updates the actor's own article (`BAD_REQUEST` for another author's);
 *   without it, creates a new external article (replying to `replyToId` if given).
 */
export async function saveExternalArticle(
  deps: { db: AppDatabase; nameResolver: NameResolver },
  params: { actor: LoggedInUser; articleId?: string; url: URL; content: string; title: string; replyToId?: string },
): Promise<SaveExternalArticleResult> {
  requireAuthor(params.actor);
  if (!(await verifyDomainOwnership(deps, { url: params.url, verificationCode: params.actor.verifyCode })))
    return { ok: false, reason: 'unverified-domain' };
  if (params.articleId) {
    const article = await getArticleById(deps.db, params.articleId);
    if (article.author.id !== params.actor.id) return throwError('BAD_REQUEST', '只能编辑自己的文章');
    await updateArticle(deps.db, { id: params.articleId, title: params.title, content: params.content });
    return { ok: true, articleId: params.articleId };
  }
  const article = await createArticle(deps.db, {
    authorId: params.actor.id,
    title: params.title,
    content: params.content,
    contentType: 'external',
    replyToId: params.replyToId,
  });
  return { ok: true, articleId: article.id };
}
