<script lang="ts">
  import { resolve } from '$app/paths';
  import type { UserSummary } from '#lib/models/user.js';

  interface UserBadgeProps {
    user: UserSummary;
  }

  const { user }: UserBadgeProps = $props();
</script>

<a
  class="text-accent hover:text-accent-alt font-medium"
  href={resolve('/u/[username]', { username: `@${user.username}` })}
>
  {user.name}
</a>
