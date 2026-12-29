<script lang="ts">
  import { resolve } from '$app/paths';
  import { SvelteURLSearchParams } from 'svelte/reactivity';
  import Button from '#lib/component/Button.svelte';
  import Input from '#lib/component/Input.svelte';
  import { identityProviderSchema } from '#lib/models/user.js';
  import { cancelSignUp, loadPageData, submitSignUp } from './page.remote';

  const prefill = $derived(await loadPageData());
  const otherSignInParams = $derived.by(() => {
    const params = new SvelteURLSearchParams();
    const others = identityProviderSchema.options.filter((provider) => provider !== prefill.provider);
    params.set('providers', others.join(','));
    if (prefill.next) params.set('next', prefill.next);
    return params.toString();
  });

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
  已经有账户了？<a class="text-link underline" href="{resolve('/auth')}?{otherSignInParams}">使用其他方式登录</a>
</p>
