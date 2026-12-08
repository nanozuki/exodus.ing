<!--
  @component
  Shows the viewer's account: the username from the console layout query, edited in a dialog, then a 登录方式 section
  with one grid row per sign-in method from `loadPageData`. The dialog form starts from the current username and shows field
  issues; Cancel closes it without submitting. Reopening the dialog resets the form, discarding the closed dialog's edits
  and issues, while the first mount keeps native-submission feedback. A successful submission navigates to the renamed
  profile; other submission errors go to the error page.

  A linked method's name is its display name, or `id:<subject>` without one. Each method row shows the provider and,
  below it in a secondary style, `绑定用户名：<name>`, or 未绑定 when unlinked. A name wraps anywhere, so a long one
  keeps the page and dialogs within a narrow screen. Linking an unlinked provider
  re-authenticates first: with one linked method, a dialog explains that the viewer verifies with that method, its name
  following the provider in a secondary style, first, and that providers they are signed in to and have authorized may
  pass without showing a page; continuing submits `startReauth` with that method. Otherwise it goes to
  `/auth?providers=<linked methods>&link=<provider>`. Unlinking is a danger-styled button that asks for
  confirmation in a dialog titled with the provider, `绑定用户名：<name>` below the title in a secondary style, that
  names the providers left to sign in with; the unlink control is hidden while only one method is linked. A
  `linked=<provider>` or `unlinked=<provider>` search parameter shows a success notice, the linked one when both are
  present. The `error` search parameter `cancelled`, `expired`,
  `changed`, `reauth_mismatch`, `provider_taken`, or `identity_taken` shows its notice from
  [Authentication Flows](../../../../docs/auth.md#error-notices); other values show nothing. The unlink form submits the
  subject the page showed, so a method changed elsewhere is not removed.

  - the success notice and the error, each when present
  - username row: the username, edit `Dialog`
    - `updateUsername` form: `Input` username, cancel `Button`, submit `Button`
  - 登录方式 heading, then one row per provider, in `loadPageData` order:
    - linked: the provider, its name, unlink `Dialog` when another method is linked
      - the method's name, then `unlinkIdentity` form: the remaining-methods warning, cancel `Button`, submit `Button`
    - unlinked: the provider, 未绑定, then a link `Dialog` with one linked method, or a link `ButtonLink` to `/auth`
      - `startReauth` form: the re-authentication explanation, cancel `Button`, continue `Button`
-->
<script lang="ts">
  import { page } from '$app/state';
  import { loadLayoutData } from '../layout.remote';
  import Button from '#lib/component/Button.svelte';
  import Input from '#lib/component/Input.svelte';
  import Dialog from '#lib/component/Dialog.svelte';
  import ButtonLink from '#lib/component/ButtonLink.svelte';
  import type { IdentityProvider } from '#lib/models/user.js';
  import { startReauth } from '../../auth/page.remote';
  import { loadPageData, unlinkIdentity, updateUsername } from './page.remote';

  const labels: Record<IdentityProvider, string> = { telegram: 'Telegram', google: 'Google', github: 'GitHub' };
  const errors: Record<string, string> = {
    cancelled: '已取消授权',
    expired: '操作已超时，请重试',
    changed: '授权信息已变更，请重试',
    reauth_mismatch: '验证身份的账户未绑定到 Exodus',
    provider_taken: '已绑定过该登录方式，绑定中止',
    identity_taken: '该账户已被其他用户绑定',
  };

  const { user } = $derived(await loadLayoutData({ pathname: page.url.pathname }));
  const { methods } = $derived(await loadPageData());
  const linked = $derived(methods.filter((method) => method.subject !== null));
  const successNotice = $derived.by(() => {
    for (const [param, verb] of [
      ['linked', '已绑定'],
      ['unlinked', '已解绑'],
    ]) {
      const provider = page.url.searchParams.get(param);
      if (provider && provider in labels) return `${verb} ${labels[provider as IdentityProvider]}。`;
    }
    return null;
  });
  const errorNotice = $derived.by(() => {
    const error = page.url.searchParams.get('error') ?? '';
    return Object.hasOwn(errors, error) ? errors[error] : null;
  });
  let hasMountedUsernameForm = false;

  function methodName(method: { subject: string | null; displayName: string | null }): string {
    return method.displayName ?? `id:${method.subject}`;
  }

  function resetUsernameOnRemount(form: HTMLFormElement) {
    // Keep initial native-submission feedback; later mounts discard the closed dialog's edits and issues.
    if (hasMountedUsernameForm) form.reset();
    hasMountedUsernameForm = true;
  }
</script>

<svelte:head>
  <title>账户设置 - Exodus</title>
  <meta property="og:title" content="账户设置" />
</svelte:head>

{#if successNotice}
  <p role="status" class="text-accent">{successNotice}</p>
{/if}
{#if errorNotice}
  <p role="alert" class="text-error">{errorNotice}</p>
{/if}
{#snippet named(method: (typeof methods)[number])}
  {labels[method.provider]}<span class="text-subtle wrap-anywhere">（{methodName(method)}）</span>
{/snippet}

<div id="account-setting" class="gap-x-m gap-y-xs items-center">
  <p class="font-serif font-bold">用户名:</p>
  <p>{user.username}</p>
  <Dialog labelledby="username-dialog-title">
    {#snippet trigger()}
      编辑
    {/snippet}
    {#snippet content(close)}
      <div>
        <h2 id="username-dialog-title" class="font-serif font-bold">修改用户名</h2>
        <p class="text-warn">用户名更改后，个人主页地址也变更，请谨慎修改。</p>
      </div>
      <form class="gap-y-m flex flex-col" {...updateUsername} {@attach resetUsernameOnRemount}>
        <Input
          {...updateUsername.fields.username.as('text', user.username)}
          label="用户名"
          issues={updateUsername.fields.username.issues()}
          required
        />
        <div class="gap-x-m flex flex-row">
          <div class="flex-1">
            <Button type="button" onclick={close}>取消</Button>
          </div>
          <div class="flex-1">
            <Button variant="primary" pending={updateUsername.pending} type="submit">提交</Button>
          </div>
        </div>
      </form>
    {/snippet}
  </Dialog>
</div>

<h5 class="font-bold">登录方式</h5>

<div id="sign-in-methods" class="gap-x-m gap-y-xs items-center">
  {#each methods as method (method.provider)}
    {@const { provider, subject } = method}
    <div>
      <p class="font-serif font-bold">{labels[provider]}</p>
      <p class="text-subtle wrap-anywhere">{subject === null ? '未绑定' : `绑定用户名：${methodName(method)}`}</p>
    </div>
    <div class="flex w-20">
      {#if subject !== null}
        {#if linked.length > 1}
          {@const unlinkForm = unlinkIdentity.for(provider)}
          {@const remaining = linked
            .filter((other) => other.provider !== provider)
            .map((other) => labels[other.provider])}
          {@const remainingList = remaining.join('、')}
          <Dialog labelledby="unlink-{provider}-title" triggerVariant="danger">
            {#snippet trigger()}
              解绑
            {/snippet}
            {#snippet content(close)}
              <div>
                <h2 id="unlink-{provider}-title" class="font-serif font-bold">解绑 {labels[provider]}</h2>
                <p class="text-subtle wrap-anywhere">绑定用户名：{methodName(method)}</p>
                <p class="text-warn">
                  {#if remaining.length === 1}
                    解绑 {labels[provider]} 后，你将只能用 {remaining[0]} 登录，请确认你仍能登录此账户。
                  {:else}
                    解绑 {labels[provider]} 后，你将只能用以下方式登录：{remainingList}。请确认你仍能登录这些账户。
                  {/if}
                </p>
              </div>
              <form class="gap-y-m flex flex-col" {...unlinkForm}>
                <input {...unlinkForm.fields.provider.as('hidden', provider)} />
                <input {...unlinkForm.fields.subject.as('hidden', subject)} />
                <div class="gap-x-m flex flex-row">
                  <div class="flex-1">
                    <Button type="button" onclick={close}>取消</Button>
                  </div>
                  <div class="flex-1">
                    <Button variant="danger" pending={unlinkForm.pending} type="submit">解绑</Button>
                  </div>
                </div>
              </form>
            {/snippet}
          </Dialog>
        {/if}
      {:else}
        {#if linked.length === 1}
          {@const linkForm = startReauth.for(provider)}
          {@const target = labels[provider]}
          <Dialog labelledby="link-{provider}-title">
            {#snippet trigger()}
              绑定
            {/snippet}
            {#snippet content(close)}
              <div>
                <h2 id="link-{provider}-title" class="font-serif font-bold">绑定 {labels[provider]}</h2>
                <p>
                  为确保账户安全，需要先用你的 {@render named(linked[0])}账户验证身份，验证通过后会继续跳转到 {target}
                  完成绑定。如果你已登录并授权过这些网站，相应页面可能会一闪而过或不显示。
                </p>
              </div>
              <!-- Redirects to a provider, so it submits natively: see Request Boundaries and Remote Functions in
                docs/architecture.md. -->
              <form class="gap-x-m flex flex-row" method={linkForm.method} action={linkForm.action}>
                <input {...linkForm.fields.link.as('hidden', provider)} />
                <div class="flex-1">
                  <Button type="button" onclick={close}>取消</Button>
                </div>
                <div class="flex-1">
                  <Button variant="primary" {...linkForm.fields.provider.as('submit', linked[0].provider)}>继续</Button>
                </div>
              </form>
            {/snippet}
          </Dialog>
        {:else}
          <ButtonLink
            class="text-center"
            href="/auth?providers={linked.map((other) => other.provider).join(',')}&link={provider}"
          >
            绑定
          </ButtonLink>
        {/if}
      {/if}
    </div>
  {/each}
</div>

<style>
  #account-setting {
    display: grid;
    grid-template-columns: max-content max-content max-content;
  }

  #sign-in-methods {
    display: grid;
    /* The name column hugs its content but shrinks on a narrow screen, so a long name wraps beside its button. */
    grid-template-columns: minmax(0, max-content) max-content;
  }
</style>
