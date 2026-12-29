<!--
  @component
  Labeled text input with optional description and validation messages.

  Uses `name` as the `<label>`'s `for` attribute without synthesizing an `id` on `<input>`.
-->
<script lang="ts">
  import type { RemoteFormIssue } from '$app/server';
  import type { HTMLInputAttributes } from 'svelte/elements';

  interface Props extends HTMLInputAttributes {
    label: string;
    description?: string;
    value?: string | number | null;
    error?: string;
    issues?: RemoteFormIssue[];
  }

  let { name, label, description, value = $bindable(), error, issues, ...rest }: Props = $props();
</script>

<div class="flex w-full flex-col gap-y-xs">
  <label class="font-semibold" for={name}>{label}</label>
  <div class="flex w-full flex-col gap-y-2xs">
    <input
      class="border-2 border-accent-alt bg-surface p-1 leading-6 focus-visible:border-accent focus-visible:outline-hidden"
      bind:value
      {name}
      {...rest}
    />
    {#if description}<small class="text-subtle">{description}</small>{/if}
    {#if error}<small class="text-error">{error}</small>{/if}
    {#each issues as issue, i (i)}
      <small class="text-error">{issue.message}</small>
    {/each}
  </div>
</div>
