<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import Button from '#lib/component/Button.svelte';
  import { connectInAppLogin, type InAppLogin } from './in_app_login';
  import { loadPageData } from './page.remote';

  const handoff = $derived(
    await loadPageData({
      state: page.url.searchParams.get('state') ?? '',
      codeChallenge: page.url.searchParams.get('code_challenge') ?? '',
      nonce: page.url.searchParams.get('nonce') ?? '',
    }),
  );
  const cancelQuery = $derived(new URLSearchParams({ state: handoff.state }).toString());
  const cancelUrl = $derived(
    `${resolve('/auth/[provider=identity_provider]/callback', { provider: 'telegram' })}?${cancelQuery}`,
  );
  // Runs while the server-rendered page is parsed, so an ordinary browser leaves without waiting for the app. `<` is
  // escaped so the URL cannot close the script element.
  const bounce = $derived(
    `<script>if(!window.TelegramWebviewProxy)location.replace(${JSON.stringify(handoff.authorizationUrl).replaceAll('<', '\\u003c')})</` +
      'script>',
  );

  let stage: 'leaving' | 'link' | 'connecting' | 'confirming' | 'submitting' = $state('leaving');
  let idToken = $state('');
  let callbackForm: HTMLFormElement | undefined = $state();
  let login: InAppLogin | null = null;

  const statuses = {
    leaving: '正在前往 Telegram…',
    link: '正在前往 Telegram…',
    connecting: '正在连接 Telegram…',
    confirming: '请在 Telegram 弹出的窗口中确认登录',
    submitting: '正在登录…',
  };

  onMount(() => {
    // The bounce script already left; replacing the location again would restart that navigation.
    if (!('TelegramWebviewProxy' in window)) {
      stage = 'link';
      return;
    }
    void connect();
  });

  async function connect() {
    stage = 'connecting';
    login = await connectInAppLogin();
    if (!login) {
      location.replace(handoff.authorizationUrl);
      return;
    }
    await attempt();
  }

  async function attempt() {
    stage = 'confirming';
    const result = await login!({ clientId: handoff.clientId, nonce: handoff.nonce });
    if (result.status === 'failed') {
      location.replace(cancelUrl);
      return;
    }
    stage = 'submitting';
    idToken = result.idToken;
    await tick();
    callbackForm!.submit();
  }
</script>

<svelte:head>
  <title>Telegram 授权 - EXODUS</title>
  <meta property="og:title" content="Telegram 授权 - EXODUS" />
  <!-- eslint-disable-next-line svelte/no-at-html-tags -->
  {@html bounce}
</svelte:head>

<p class="text-center font-serif text-2xl font-bold">Telegram 授权</p>
<div class="flex w-full flex-col gap-y-m self-center text-center sm:max-w-[60%]">
  <p role="status">{statuses[stage]}</p>
  {#if stage === 'leaving'}
    <noscript>
      <a class="text-link underline" href={handoff.authorizationUrl} rel="external">前往 Telegram 授权页面</a>
    </noscript>
  {:else if stage === 'link'}
    <a class="text-link underline" href={handoff.authorizationUrl} rel="external">未自动跳转？前往 Telegram 授权页面</a>
  {:else if stage === 'connecting' || stage === 'confirming'}
    {#if stage === 'confirming'}
      <Button variant="primary" onclick={attempt}>重新发起确认</Button>
    {/if}
    <a
      class="text-link underline"
      href="{resolve('/auth/[provider=identity_provider]/callback', { provider: 'telegram' })}?{cancelQuery}"
    >
      取消
    </a>
  {/if}
</div>
<!-- Posted natively: the callback answers with a redirect, and the state cookie's path is the callback's. -->
<form bind:this={callbackForm} method="POST" action="/auth/telegram/callback" hidden>
  <input type="hidden" name="state" value={handoff.state} />
  <input type="hidden" name="id_token" value={idToken} />
</form>
