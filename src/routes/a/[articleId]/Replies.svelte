<script lang="ts">
  import { resolve } from '$app/paths';
  import Action from '#lib/component/Action.svelte';
  import MdiReplyOutline from '~icons/mdi/reply-outline';
  import { consoleRoutes } from '../../console/routes';
  import { Permission } from '#lib/models/role.js';
  import type { ArticleSummary } from '#lib/models/article.js';
  import { userHasPermission, type LoggedInUser } from '#lib/models/user.js';

  type Props = {
    articleId: string;
    replies: ArticleSummary[];
    user: LoggedInUser | null;
  };

  const { articleId, replies, user }: Props = $props();

  const canReply = $derived(userHasPermission(user, Permission.CreateArticle));
  let replyUrl = $derived(encodeURI(`/a/new/edit?replyTo=${articleId}`));
  let authNext = $derived(encodeURIComponent(`/a/new/edit?replyTo=${articleId}`));
</script>

<div id="reply-section" class="flex flex-col gap-y-m border-t-4 border-accent">
  <h2 class="pt-1 font-serif font-bold">回应</h2>
  {#if user}
    {#if canReply}
      <div class="flex flex-row items-center justify-between gap-x-s bg-overlay p-m">
        <p>撰文回应此文章</p>
        <Action element="a" href={replyUrl}><MdiReplyOutline />回应</Action>
      </div>
    {:else}
      <div class="flex flex-row items-center justify-between gap-x-s bg-overlay p-m">
        <p>成为作者后，可撰写文章回应</p>
        <Action element="a" href={consoleRoutes.beWriter.route}>成为作者</Action>
      </div>
    {/if}
  {:else}
    <div class="flex flex-row items-center justify-between gap-x-s bg-overlay p-m">
      <p>登录并成为作者后，可撰写文章回应</p>
      <Action element="a" href={`/auth?next=${authNext}`}>登录或注册</Action>
    </div>
  {/if}
  {#if replies.length > 0}
    <h6 class="pt-1 font-bold">
      回应文章 {replies.length}
    </h6>
  {/if}
  <div class="flex flex-col gap-y-m">
    {#each replies as reply (reply.id)}
      <p class="bg-overlay px-s py-xs">
        <a
          class="mr-2 font-serif text-2xl font-bold hover:text-primary"
          href={resolve('/a/[articleId]', { articleId: reply.id })}
        >
          {reply.title}
        </a>
        <a
          class="font-semibold text-accent hover:text-accent-alt"
          href={resolve('/u/[username]', { username: `@${reply.author.username}` })}
        >
          {reply.author.name}
        </a>
      </p>
    {/each}
  </div>
</div>
