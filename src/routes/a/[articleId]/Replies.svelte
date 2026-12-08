<!--
  @component
  The `#reply-section` list of direct responses in supplied order, with a prompt by viewer: users with `CreateArticle`
  get a link to `/a/new/edit?replyTo=<id>`, other signed-in users a link to become a writer, and visitors a sign-in
  link that returns to the reply editor.
-->
<script lang="ts">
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

<div id="reply-section" class="border-accent gap-y-m flex flex-col border-t-4">
  <h2 class="pt-1 font-serif font-bold">回应</h2>
  {#if user}
    {#if canReply}
      <div class="bg-overlay p-m gap-x-s flex flex-row items-center justify-between">
        <p>撰文回应此文章</p>
        <Action element="a" href={replyUrl}><MdiReplyOutline />回应</Action>
      </div>
    {:else}
      <div class="bg-overlay p-m gap-x-s flex flex-row items-center justify-between">
        <p>成为作者后，可撰写文章回应</p>
        <Action element="a" href={consoleRoutes.beWriter.route}>成为作者</Action>
      </div>
    {/if}
  {:else}
    <div class="bg-overlay p-m gap-x-s flex flex-row items-center justify-between">
      <p>登录并成为作者后，可撰写文章回应</p>
      <Action element="a" href={`/auth?next=${authNext}`}>登录或注册</Action>
    </div>
  {/if}
  {#if replies.length > 0}
    <h6 class="pt-1 font-bold">
      回应文章 {replies.length}
    </h6>
  {/if}
  <div class="gap-y-m flex flex-col">
    {#each replies as reply (reply.id)}
      <p class="bg-overlay py-xs px-s">
        <a class="hover:text-primary mr-2 font-serif text-2xl font-bold" href={`/a/${reply.id}`}>
          {reply.title}
        </a>
        <a class="text-accent hover:text-accent-alt font-semibold" href={`/u/@${reply.author.username}`}>
          {reply.author.name}
        </a>
      </p>
    {/each}
  </div>
</div>
