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

  const providerButtonClass = 'border-muted bg-overlay text-text hover:bg-surface active:bg-surface relative py-1.5';

  let next = $derived(page.url.searchParams.get('next') || undefined);
</script>

<svelte:head>
  <title>登录或注册 - EXODUS</title>
  <meta property="og:title" content="登录或注册 - EXODUS" />
</svelte:head>

<p class="text-center font-serif text-2xl font-bold">登录或注册</p>
<form {...startSignIn} class="gap-y-m flex w-full flex-col self-center sm:max-w-[60%]">
  <input {...startSignIn.fields.next.as('hidden', next || '')} />
  <Button
    class={providerButtonClass}
    variant="primary"
    pending={startSignIn.pending}
    {...startSignIn.fields.provider.as('submit', 'telegram')}
  >
    <img
      class="absolute top-1/2 left-4 size-5 -translate-y-1/2 object-contain"
      src="/auth/telegram.svg"
      alt=""
      width="16"
      height="16"
    />
    使用 Telegram 继续
  </Button>
  <Button
    class={providerButtonClass}
    variant="primary"
    pending={startSignIn.pending}
    {...startSignIn.fields.provider.as('submit', 'google')}
  >
    <img
      class="absolute top-1/2 left-4 size-5 -translate-y-1/2 object-contain"
      src="/auth/google.png"
      alt=""
      width="16"
      height="16"
    />
    使用 Google 继续
  </Button>
  <Button
    class={providerButtonClass}
    variant="primary"
    pending={startSignIn.pending}
    {...startSignIn.fields.provider.as('submit', 'github')}
  >
    <img
      class="absolute top-1/2 left-4 size-5 -translate-y-1/2 object-contain dark:invert"
      src="/auth/github.svg"
      alt=""
      width="16"
      height="16"
    />
    使用 GitHub 继续
  </Button>
  {#if !import.meta.env.PROD}
    <hr class="border-muted" />
    <ButtonLink class="text-center" variant="normal" href={`/auth/testing?next=${next || ''}`}>模拟登录</ButtonLink>
  {/if}
</form>
