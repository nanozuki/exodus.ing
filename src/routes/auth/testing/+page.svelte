<script lang="ts">
  import { page } from '$app/state';
  import Button from '#lib/component/Button.svelte';
  import { loadPageData, simulateTestingLogin } from './page.remote';

  const next = $derived(page.url.searchParams.get('next') || '');

  const { users } = $derived(await loadPageData());
</script>

<svelte:head>
  <title>模拟登录 - EXODUS</title>
  <meta property="og:title" content="模拟登录 - EXODUS" />
</svelte:head>

<p class="font-serif text-2xl font-bold">模拟登录</p>
<p class="mt-2 text-muted">仅供开发与测试环境使用</p>
<!-- The login may redirect to a sibling app, so the form submits natively: see Request Boundaries and Remote
  Functions in docs/architecture.md. -->
<form
  method={simulateTestingLogin.method}
  action={simulateTestingLogin.action}
  class="mt-m flex flex-col gap-y-2xs sm:max-w-[60%]"
>
  <input {...simulateTestingLogin.fields.next.as('hidden', next)} />
  {#each users as user (user.id)}
    <Button variant="normal" {...simulateTestingLogin.fields.userId.as('submit', user.id)}>
      {user.name} (@{user.username}) {user.roles.length ? user.roles.join(', ') : 'no_role'}
    </Button>
  {/each}
</form>
