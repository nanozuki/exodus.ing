import { form, getRequestEvent } from '$app/server';
import z from 'zod';
import { invalid, isHttpError, redirect } from '@sveltejs/kit';
import { Permission } from '#lib/models/role.js';
import { nameResolver } from '#lib/server/adapters/name_resolver.js';
import { db } from '#lib/server/registry.js';
import { saveExternalArticle } from '#lib/server/use-cases/article.js';

/**
 * Creates or updates an external article and redirects 303 to it.
 *
 * - Requires `CreateArticle` (and authorship when updating).
 * - Verifies domain ownership via DNS TXT record without fetching the linked page.
 * - Reports an unverified or nonexistent domain as a `url` issue and an invalid
 *   title as a `title` issue; other errors propagate.
 */
export const createOrUpdateExternalArticle = form(
  z.object({ url: z.url(), title: z.string(), articleId: z.string().optional(), replyToId: z.string().optional() }),
  async ({ url, ...input }, issue) => {
    const actor = getRequestEvent().locals.requirePermission(Permission.CreateArticle, '编辑文章');
    try {
      // Pass the original URL string alongside its parsed value so persistence keeps the submitted text.
      const result = await saveExternalArticle(
        { db, nameResolver },
        { actor, ...input, content: url, url: new URL(url) },
      );
      if (!result.ok) invalid(issue.url('无法验证站点所有权，请按照说明添加 TXT 记录后重试'));
      redirect(303, `/a/${result.articleId}`);
    } catch (error) {
      if (isHttpError(error) && error.body.detail?.tag === 'PARAMETER_INVALID') {
        const fields = error.body.detail.value;
        if (fields.title) invalid(issue.title(fields.title));
      }
      throw error;
    }
  },
);
