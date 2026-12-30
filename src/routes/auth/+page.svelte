<script lang="ts">
  import { page } from '$app/state';
  import Button from '#lib/component/Button.svelte';
  import ButtonLink from '#lib/component/ButtonLink.svelte';
  import { identityProviderSchema } from '#lib/models/user.js';
  import { startReauth, startSignIn } from './page.remote';

  // GitHub's mark is black, so it is inverted to stay visible in dark mode; the other logos keep their brand colors.
  const providers = [
    { provider: 'telegram', label: 'Telegram', logo: '/auth/telegram.svg', logoClass: '' },
    { provider: 'google', label: 'Google', logo: '/auth/google.svg', logoClass: '' },
    { provider: 'github', label: 'GitHub', logo: '/auth/github.svg', logoClass: 'dark:invert' },
  ] as const;

  let next = $derived(page.url.searchParams.get('next') || undefined);
  const link = $derived(identityProviderSchema.safeParse(page.url.searchParams.get('link')).data);
  const shown = $derived.by(() => {
    const listed = new Set(page.url.searchParams.get('providers')?.split(','));
    const known = providers.filter(({ provider }) => listed.has(provider));
    return known.length > 0 ? known : providers;
  });
  const title = $derived(link ? '验证身份' : '登录或注册');
  const notices: Record<string, string> = {
    cancelled: '已取消授权',
    expired: '操作已超时，请重试',
    changed: '授权信息已变更，请重试',
  };
  const notice = $derived.by(() => {
    const error = page.url.searchParams.get('error') ?? '';
    return Object.hasOwn(notices, error) ? notices[error] : null;
  });
</script>

<svelte:head>
  <title>{title} - EXODUS</title>
  <meta property="og:title" content="{title} - EXODUS" />
</svelte:head>

{#snippet providerButtons(action: typeof startSignIn | typeof startReauth)}
  {#each shown as { provider, label, logo, logoClass } (provider)}
    <Button
      class="relative border-muted bg-overlay py-1.5 text-text hover:bg-surface active:bg-surface"
      variant="primary"
      {...action.fields.provider.as('submit', provider)}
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
{/snippet}

<p class="text-center font-serif text-2xl font-bold">{title}</p>
{#if notice}
  <p role="alert" class="text-center text-error">{notice}</p>
{/if}
<!-- Both forms redirect to a provider, so they submit natively: see Request Boundaries and Remote Functions in
  docs/architecture.md. -->
{#if link}
  <form
    method={startReauth.method}
    action={startReauth.action}
    class="flex w-full flex-col gap-y-m self-center sm:max-w-[60%]"
  >
    <p class="text-muted">
      为确保账户安全，需要先用已绑定的账户验证身份，验证通过后会继续跳转完成绑定。如果你已登录并授权过这些网站，相应页面可能会一闪而过或不显示。
    </p>
    <input {...startReauth.fields.link.as('hidden', link)} />
    {@render providerButtons(startReauth)}
  </form>
{:else}
  <form
    method={startSignIn.method}
    action={startSignIn.action}
    class="flex w-full flex-col gap-y-m self-center sm:max-w-[60%]"
  >
    <input {...startSignIn.fields.next.as('hidden', next || '')} />
    {@render providerButtons(startSignIn)}
    {#if !import.meta.env.PROD}
      <hr class="border-muted" />
      <ButtonLink class="text-center" variant="normal" href={`/auth/testing?next=${encodeURIComponent(next || '')}`}>
        模拟登录
      </ButtonLink>
    {/if}
  </form>
{/if}
