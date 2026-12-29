<script lang="ts">
  import type { RemoteFormIssue } from '$app/server';
  import type { Snippet } from 'svelte';
  import type { HTMLTextareaAttributes } from 'svelte/elements';

  interface Props extends HTMLTextareaAttributes {
    label: string;
    description?: string;
    error?: string;
    issues?: RemoteFormIssue[];
    addition?: Snippet;
  }

  let { name, label, description, value = $bindable(), error, issues, addition, ...rest }: Props = $props();
</script>

<div class="flex w-full flex-col gap-y-xs">
  <label class="font-semibold" for={name}>{label}</label>
  {#if description}<small class="text-subtle">{description}</small>{/if}
  {#if error}<small class="text-error">{error}</small>{/if}
  {#each issues as issue, i (i)}
    <small class="text-error">{issue.message}</small>
  {/each}
  {#if addition}{@render addition()}{/if}
  <textarea
    class="h-[5em] border-2 border-accent-alt bg-surface p-1 focus-visible:border-accent focus-visible:outline-hidden"
    bind:value
    {name}
    {...rest}></textarea>
</div>
