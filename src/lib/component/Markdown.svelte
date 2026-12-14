<!--
  @component
  Renders pre-compiled HTML markup with Markdown typography styles.

  Does not sanitize or escape `markup`; callers must pass trusted or pre-sanitized HTML.
-->
<script lang="ts">
  import './markdown.css';

  interface MarkdownProps {
    markup: string;
  }

  const { markup }: MarkdownProps = $props();
</script>

<div class="markdown">
  <!-- eslint-disable-next-line svelte/no-at-html-tags -->
  {@html markup}
</div>
