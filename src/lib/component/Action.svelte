<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from './cn';

  type BaseActionProps = {
    /** Visual styling only; does not disable interaction. */
    processing?: boolean;
    children: Snippet;
  };

  type ActionProps =
    | ({ element: 'a' } & BaseActionProps & HTMLAnchorAttributes)
    | ({ element: 'button' } & BaseActionProps & HTMLButtonAttributes);

  const { element, processing, children, class: classProp, ...rest }: ActionProps = $props();

  const colorClass = $derived(processing ? 'bg-muted/20 hover:bg-muted/30' : 'bg-accent-alt/20 hover:bg-accent-alt/30');
</script>

<svelte:element
  this={element}
  class={cn(`flex shrink-0 items-center gap-x-1 whitespace-nowrap text-accent-alt ${colorClass} px-2 py-1`, classProp)}
  {...rest}
>
  {@render children()}
</svelte:element>
