<script lang="ts">
  import { resolve } from '$app/paths';
  import MdiCalendar from '~icons/mdi/calendar';
  import MdiReply from '~icons/mdi/reply';
  import MdiReplyOutline from '~icons/mdi/reply-outline';
  import MdiCommentTextOutline from '~icons/mdi/comment-text-outline';
  import MdiBookmarkOutline from '~icons/mdi/bookmark-outline';
  import MdiLinkVariant from '~icons/mdi/link-variant';
  import { format } from 'date-fns';
  import type { ArticleListItem } from '#lib/models/article.js';
  import UserBadge from './UserBadge.svelte';

  interface ArticleHeaderProps {
    article: ArticleListItem;
  }

  const { article }: ArticleHeaderProps = $props();

  const info = 'flex items-center gap-x-0.5';
</script>

<article>
  {#if article.contentType === 'markdown'}
    <a href={resolve('/a/[articleId]', { articleId: article.id })}>
      <h2 class="font-serif font-bold">
        {article.title}
      </h2>
    </a>
  {:else}
    <h2 class="font-serif font-bold">
      <a href={article.content} target="_blank" rel="external noopener noreferrer" class="text-accent-alt">
        <MdiLinkVariant class="inline" />
      </a>
      <a href={resolve('/a/[articleId]', { articleId: article.id })}>{article.title}</a>
    </h2>
  {/if}
  {#if article.replyTo}
    <p class="w-fit bg-accent-alt/10 px-2xs text-subtle">
      <MdiReply style="display: inline; vertical-align: text-top;" />
      <UserBadge user={article.replyTo.author} />
      的
      <a
        class="inline font-serif font-bold text-text underline"
        href={resolve('/a/[articleId]', { articleId: article.replyTo.id })}
      >
        {article.replyTo.title}
      </a>
    </p>
  {/if}
  <div class="flex flex-wrap items-center gap-x-2xs text-sm">
    <UserBadge user={article.author} />
    <div class={info}>
      <MdiCalendar /><span>{format(article.createdAt, 'yyyy-MM-dd')}</span>
    </div>
    {#if article.replyCount > 0}
      <div class={info}><MdiReplyOutline /> {article.replyCount}</div>
    {/if}
    {#if article.commentCount > 0}
      <div class={info}><MdiCommentTextOutline /> {article.commentCount}</div>
    {/if}
    {#if article.bookmarkCount > 0}
      <div class={info}><MdiBookmarkOutline /> {article.bookmarkCount}</div>
    {/if}
  </div>
</article>
