<!--
  @component
  Starts sign-in with Telegram, Google, or GitHub, submitting the chosen provider and the optional `next` search
  parameter.
  Submission errors go to the error page. The simulated-login link appears only when `PROD` is false; the testing remote
  enforces its own environment check.

  - `startSignIn` form:
    - Submit `Button`s for Telegram, Google, and GitHub, in that order
    - Simulated-login `ButtonLink` outside production builds
-->
<script lang="ts">
  import { page } from '$app/state';
  import Button from '#lib/component/Button.svelte';
  import ButtonLink from '#lib/component/ButtonLink.svelte';
  import { startSignIn } from './page.remote';

  // GitHub's mark is black, so it is inverted to stay visible in dark mode; the other logos keep their brand colors.
  const providers = [
    { provider: 'telegram', label: 'Telegram', logo: '/auth/telegram.svg', logoClass: '' },
    { provider: 'google', label: 'Google', logo: '/auth/google.svg', logoClass: '' },
    { provider: 'github', label: 'GitHub', logo: '/auth/github.svg', logoClass: 'dark:invert' },
  ] as const;

  let next = $derived(page.url.searchParams.get('next') || undefined);
</script>

<svelte:head>
  <title>登录或注册 - EXODUS</title>
  <meta property="og:title" content="登录或注册 - EXODUS" />
</svelte:head>

<p class="text-center font-serif text-2xl font-bold">登录或注册</p>
<form {...startSignIn} class="gap-y-m flex w-full flex-col self-center sm:max-w-[60%]">
  <input {...startSignIn.fields.next.as('hidden', next || '')} />
  {#each providers as { provider, label, logo, logoClass } (provider)}
    <Button
      class="border-muted bg-overlay text-text hover:bg-surface active:bg-surface relative py-1.5"
      variant="primary"
      pending={startSignIn.pending}
      {...startSignIn.fields.provider.as('submit', provider)}
    >
      <img
        class="absolute top-1/2 left-4 size-5 -translate-y-1/2 object-contain {logoClass}"
        src={logo}
        alt=""
        width="20"
        height="20"
      />
      使用 {label} 继续
    </Button>
  {/each}
  {#if !import.meta.env.PROD}
    <hr class="border-muted" />
    <ButtonLink class="text-center" variant="normal" href={`/auth/testing?next=${next || ''}`}>模拟登录</ButtonLink>
  {/if}
</form>
