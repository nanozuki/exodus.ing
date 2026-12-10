<!--
  @component
  The handoff page every Telegram round trip starts at, as `TelegramSignIn.createAuthUrl` returns it, continuing the
  round trip whose `state`, `code_challenge`, and `nonce` search parameters it passes to `loadPageData`.

  Outside Telegram's in-app browser, a script in the server-rendered page replaces it with Telegram's authorization
  page before the app loads. A link to that page shows without JavaScript, and after the app loads in case the script
  did not run.

  Inside it, the page runs `connectInAppLogin` and starts a login at once. A confirmed login submits `state` and the ID
  token natively to `/auth/telegram/callback`. A failed one goes to `/auth/telegram/callback?state=<state>`, which ends
  the round trip as cancelled. A client without in-app login goes to Telegram's authorization page.

  - status line: leaving for Telegram, connecting, confirming in Telegram's prompt, or signing in
  - outside Telegram's in-app browser: link to Telegram's authorization page
  - inside it, while connecting or confirming: retry `Button` once confirming, which starts a new login; cancel link
    to the cancelling callback
  - hidden callback form: `state`, `id_token`
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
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
  const cancelUrl = $derived(`/auth/telegram/callback?${new URLSearchParams({ state: handoff.state })}`);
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
<div class="gap-y-m flex w-full flex-col self-center text-center sm:max-w-[60%]">
  <p role="status">{statuses[stage]}</p>
  {#if stage === 'leaving'}
    <noscript>
      <a class="text-link underline" href={handoff.authorizationUrl}>前往 Telegram 授权页面</a>
    </noscript>
  {:else if stage === 'link'}
    <a class="text-link underline" href={handoff.authorizationUrl}>未自动跳转？前往 Telegram 授权页面</a>
  {:else if stage === 'connecting' || stage === 'confirming'}
    {#if stage === 'confirming'}
      <Button variant="primary" onclick={attempt}>重新发起确认</Button>
    {/if}
    <a class="text-link underline" href={cancelUrl}>取消</a>
  {/if}
</div>
<!-- Posted natively: the callback answers with a redirect, and the state cookie's path is the callback's. -->
<form bind:this={callbackForm} method="POST" action="/auth/telegram/callback" hidden>
  <input type="hidden" name="state" value={handoff.state} />
  <input type="hidden" name="id_token" value={idToken} />
</form>
