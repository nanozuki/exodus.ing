<!--
  @component
  Starts sign-in with Google, GitHub, or Telegram, submitting the chosen provider and the optional `next` search
  parameter.
  Submission errors go to the error page. The simulated-login link appears only when `PROD` is false; the testing remote
  enforces its own environment check.

  - `startSignIn` form:
    - Submit `Button`s for Google, GitHub, and Telegram
    - Simulated-login `ButtonLink` outside production builds
-->
<script lang="ts">
  import { page } from '$app/state';
  import Button from '#lib/component/Button.svelte';
  import ButtonLink from '#lib/component/ButtonLink.svelte';
  import { startSignIn } from './page.remote';

  let next = $derived(page.url.searchParams.get('next') || undefined);
</script>

<svelte:head>
  <title>登录或注册 - EXODUS</title>
  <meta property="og:title" content="登录或注册 - EXODUS" />
</svelte:head>

<p class="font-serif text-2xl font-bold">登录或注册</p>
<form {...startSignIn} class="gap-y-m flex flex-col sm:max-w-[60%]">
  <input {...startSignIn.fields.next.as('hidden', next || '')} />
  <Button variant="primary" pending={startSignIn.pending} {...startSignIn.fields.provider.as('submit', 'google')}>
    使用 Google 账号继续
  </Button>
  <Button variant="primary" pending={startSignIn.pending} {...startSignIn.fields.provider.as('submit', 'github')}>
    使用 GitHub 账号继续
  </Button>
  <Button variant="primary" pending={startSignIn.pending} {...startSignIn.fields.provider.as('submit', 'telegram')}>
    使用 Telegram 账号继续
  </Button>
  {#if !import.meta.env.PROD}
    <ButtonLink class="text-center" variant="normal" href={`/auth/testing?next=${next || ''}`}>模拟登录</ButtonLink>
  {/if}
</form>
