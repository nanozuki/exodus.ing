<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import type { LayoutProps } from './$types';
  import { loadLayoutData } from './layout.remote';

  const { children }: LayoutProps = $props();

  const { routes } = $derived(await loadLayoutData({ pathname: page.url.pathname }));
</script>

<h4 class="font-serif font-bold">控制台</h4>

<nav class="gap-x-m flex">
  {#each routes as { route, title } (route)}
    <a
      href={resolve(route)}
      class={`hover:text-accent ${route === page.url.pathname && 'text-accent border-accent border-b-2'}`}
    >
      <h5 class="font-serif font-bold">{title}</h5>
    </a>
  {/each}
</nav>

{@render children()}
