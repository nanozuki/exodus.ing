<script lang="ts">
  import ArticleCard from './ArticleCard.svelte';
  import Pager from './Pager.svelte';
  import { type CommentListItem } from '#lib/models/comment.js';
  import type { Paginated } from '#lib/models/page.js';
  import { format } from 'date-fns';
  import { twMerge } from 'tailwind-merge';

  interface Props {
    ['class']?: string;
    comments: Paginated<CommentListItem>;
    pageLink: (page: number) => string;
  }

  let { comments, pageLink, class: outerClass }: Props = $props();
  let { pageNumber, pageSize, count, items } = $derived(comments);
</script>

<div class={twMerge('flex flex-col gap-y-m', outerClass)}>
  <ul class="flex flex-col gap-y-m">
    {#each items as item (item.article.id)}
      <li class="flex flex-col gap-y-xs">
        <ArticleCard article={item.article} />
        {#each item.comments as comment (comment.id)}
          <div class="bg-quote-even px-2">
            <p class="text-muted">{format(new Date(comment.updatedAt), 'yyyy-MM-dd HH:mm')}</p>
            <p>{comment.content}</p>
          </div>
        {/each}
      </li>
    {/each}
  </ul>
  {#if count > pageSize}
    <Pager {count} {pageSize} page={pageNumber} {pageLink} />
  {/if}
</div>
