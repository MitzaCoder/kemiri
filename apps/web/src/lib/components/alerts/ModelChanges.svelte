<script lang="ts">
	import type { NotificationAlert } from '@kemiri/protocol';
	let { alert }: { alert: NotificationAlert } = $props();
</script>

<p class="text-sm">Kemiri hasn’t changed any chat settings.</p>
{#each alert.modelChanges ?? [] as group (group.heading)}
	<section class="space-y-1 border-t pt-3 text-sm">
		<h3 class="font-semibold text-primary">{group.heading}</h3>
		{#each group.models as model}<p class="font-medium">{model}</p>{/each}
		<p class="text-muted-foreground">{group.impact}</p>
	</section>
{:else}
	<p>{alert.body}</p>
	<p>This older alert saved only a preview. Check the latest model alert for details.</p>
{/each}
