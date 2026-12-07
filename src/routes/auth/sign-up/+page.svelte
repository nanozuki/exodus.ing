<!--
  @component
  Completes or cancels a pending sign-up, with the form prefilled from `loadPageData`. Both forms submit the pending
  sign-up's `id` in a hidden field, so a page whose sign-up another tab replaced changes nothing. Field issues show
  beside their inputs, and either form's issues above the buttons, each message once; other submission errors go to
  the error page. A visitor who already has an account under another provider follows the footer link to `/auth`,
  listing every provider except the pending sign-up's in `providers` and carrying its `next`; following it leaves the
  pending sign-up to expire or be replaced.

  - `submitSignUp` form:
    - hidden pending sign-up ID, `Input` username, `Input` display name
    - form issues of both forms
    - submit `Button`; cancel `Button`, which belongs to the `cancelSignUp` form through its `form` attribute
  - `cancelSignUp` form: hidden pending sign-up ID
  - footer: 已经有账户了？ with the 使用其他方式登录 link
-->
<script lang="ts">
  import Button from '#lib/component/Button.svelte';
  import Input from '#lib/component/Input.svelte';
  import { identityProviderSchema } from '#lib/models/user.js';
  import { cancelSignUp, loadPageData, submitSignUp } from './page.remote';

  const prefill = $derived(await loadPageData());
  const otherSignIn = $derived.by(() => {
    const params = new URLSearchParams();
    const others = identityProviderSchema.options.filter((provider) => provider !== prefill.provider);
    params.set('providers', others.join(','));
    if (prefill.next) params.set('next', prefill.next);
    return `/auth?${params}`;
  });

  // Both forms can raise the same form issue, so show each message once.
  const formIssues = $derived([
    ...new Set(
      [...(submitSignUp.fields.issues() ?? []), ...(cancelSignUp.fields.issues() ?? [])].map((i) => i.message),
    ),
  ]);

  // Cancelling ends the pending sign-up, after which `loadPageData` redirects; the default post-submit refresh would
  // rerun it, so take over updates. `submitSignUp` sets the viewer on the server, which skips that refresh itself.
  const cancel = cancelSignUp.enhance(async ({ submit }) => {
    await submit().updates();
  });
</script>

<svelte:head>
  <title>注册 - EXODUS</title>
  <meta property="og:title" content="注册" />
</svelte:head>

<p class="text-center font-serif text-2xl font-bold">注册</p>
<form {...submitSignUp} class="gap-y-l flex w-full flex-col self-center sm:max-w-[60%]">
  <input {...submitSignUp.fields.id.as('hidden', prefill.id)} />
  <div class="gap-y-xs flex flex-col">
    <Input
      {...submitSignUp.fields.username.as('text', prefill.username)}
      label="用户名"
      description="账户唯一 ID，也是个人主页地址"
      issues={submitSignUp.fields.username.issues()}
      required
    />
    <Input
      {...submitSignUp.fields.name.as('text', prefill.name)}
      label="昵称"
      issues={submitSignUp.fields.name.issues()}
      required
    />
  </div>
  <div class="gap-y-s flex flex-col">
    {#each formIssues as message (message)}
      <p role="alert" class="text-error">{message}</p>
    {/each}
    <Button variant="primary" pending={submitSignUp.pending} type="submit">注册</Button>
    <!-- Remote form fields are bound to their own form, so cancelling must not post the sign-up fields. -->
    <Button variant="normal" pending={cancelSignUp.pending} type="submit" form="cancel-sign-up">取消</Button>
  </div>
</form>
<form {...cancel} id="cancel-sign-up" hidden>
  <input {...cancelSignUp.fields.id.as('hidden', prefill.id)} />
</form>
<hr class="border-muted w-full self-center sm:max-w-[60%]" />
<p class="text-muted text-center">
  已经有账户了？<a class="text-link underline" href={otherSignIn}>使用其他方式登录</a>
</p>
