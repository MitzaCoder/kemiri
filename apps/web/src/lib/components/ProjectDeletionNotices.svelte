<script lang="ts">
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import DeletionCountdown from './DeletionCountdown.svelte';

	/** One computer's project deletions, on every page: the countdown with Undo, then how it ended. */
	let { backend }: { backend: BackendConnection } = $props();
	const deletions = $derived(backend.projectDeletions);
	const card = 'flex items-center gap-3 rounded-xl border border-(--chat-border) bg-popover p-3 text-popover-foreground shadow-lg';
</script>

{#each deletions.active as event (event.operationId)}
	<div class={card} role="status"><DeletionCountdown {backend} {event} /></div>
{/each}
{#each deletions.notices as notice (notice.operationId)}
	<div class={card} role={notice.status === 'failed' ? 'alert' : 'status'} data-project-deletion={notice.status}>
		<span class="min-w-0 flex-1 wrap-anywhere">
			{#if notice.status === 'cancelled'}<strong>{notice.name}</strong> was kept.
			{:else if notice.status === 'failed'}<strong>{notice.name}</strong> was not deleted. {notice.problem}
			{:else}<strong>{notice.name}</strong> was deleted.
				{#if notice.erasing}<span class="text-(--chat-fg-muted)">{notice.problem ?? 'Kemiri is still freeing space.'}</span>{/if}
			{/if}
		</span>
		<button class="rounded px-1 text-(--chat-fg-muted) hover:text-(--chat-fg) max-sm:min-h-11" aria-label="Dismiss: {notice.name}" onclick={() => deletions.dismiss(notice.operationId)}>Dismiss</button>
	</div>
{/each}
{#if deletions.error}
	<div class={card} role="alert"><span class="min-w-0 flex-1 wrap-anywhere">{deletions.error}</span><button class="max-sm:min-h-11" onclick={() => { deletions.error = ''; }}>Dismiss</button></div>
{/if}
