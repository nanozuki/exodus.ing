<script lang="ts">
  import { resolve } from '$app/paths';
  import type { ArticleDetail } from './page.remote';
  import MdiCalendar from '~icons/mdi/calendar';
  import MdiReply from '~icons/mdi/reply';
  import { format } from 'date-fns';
  import UserBadge from '#lib/component/UserBadge.svelte';
  import type { Snippet } from 'svelte';

  type Props = {
    article: ArticleDetail;
    children?: Snippet;
  };

  const { article, children }: Props = $props();
</script>

<header class="mb-2xl flex flex-col gap-y-xs align-bottom">
  <h1 class="font-serif font-bold">{article.title}</h1>
  <div class="flex flex-wrap items-center gap-x-2xs">
    <UserBadge user={article.author} />
    <div class="flex items-center gap-x-0.5">
      <MdiCalendar />发表于 {format(article.createdAt, 'yyyy-MM-dd')}
    </div>
  </div>
  {#if article.replyTo}
    <p class="w-fit bg-accent-alt/10 px-xs py-0.5 text-subtle">
      <MdiReply style="display: inline; vertical-align: text-top;" />
      此文回应了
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
  {#if children}
    {@render children()}
  {/if}
</header>
