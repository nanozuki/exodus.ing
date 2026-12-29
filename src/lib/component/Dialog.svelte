<!--
  @component
  Modal dialog that owns its trigger button and open state.

  - Closing via `close`, Escape, or an outside click restores focus to the trigger.
  - Reopening remounts `content`, discarding unsaved edits.
-->
<script lang="ts">
  import { mergeAttrs } from 'melt';
  import { Dialog as MeltDialog } from 'melt/builders';
  import type { Snippet } from 'svelte';
  import type { ButtonVariant } from './button';
  import Button from './Button.svelte';

  interface DialogProps {
    /** Inner content of the trigger button (not a `<button>` element). */
    trigger: Snippet;
    content: Snippet<[close: () => void]>;
    /** ID of the heading rendered inside `content`, used for `aria-labelledby`. */
    labelledby: string;
    /** Variant passed to the trigger `Button`. @default 'normal' */
    triggerVariant?: ButtonVariant;
  }

  const { trigger, content, labelledby, triggerVariant }: DialogProps = $props();
  const dialog = new MeltDialog();
  let contentVersion = $state(0);

  // Recreate content after native close so discarded edits reset without interrupting focus on open.
  function resetContent() {
    contentVersion += 1;
  }

  function close() {
    dialog.open = false;
  }
</script>

<Button variant={triggerVariant} {...dialog.trigger}>
  {@render trigger()}
</Button>

<div {...dialog.overlay} class="overlay fixed inset-0 h-full w-full bg-muted/20"></div>
<dialog
  {...mergeAttrs(dialog.content, { onclose: resetContent })}
  aria-labelledby={labelledby}
  class="dialog gap-y-m bg-surface px-l py-m"
>
  {#key contentVersion}
    {@render content(close)}
  {/key}
</dialog>

<style>
  .overlay {
    margin: 0;
    padding: 0;
    border: 0;
  }

  .dialog {
    /* Transforms would change the containing block of injected fixed-position autofill controls. */
    position: fixed;
    inset: 0;
    width: 80%;
    max-width: 30rem;
    max-height: calc(100dvh - 2rem);
    height: fit-content;
    margin: auto;
    color: inherit;
  }

  .dialog[open] {
    display: flex;
    flex-direction: column;
  }

  .dialog::backdrop {
    /* Keep the native backdrop hit target so outside clicks reach Melt’s dialog handler. */
    background: transparent;
  }
</style>
