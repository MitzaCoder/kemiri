<script lang="ts">
	import { onMount } from 'svelte';
	import type { ThreadsDeletionEvent } from '@kemiri/protocol';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { Button } from './ui/button/index.js';

	let { backend, event, compact = false }: { backend: BackendConnection; event: ThreadsDeletionEvent; compact?: boolean } = $props();
	let title = $state('Coordinator');
	let now = $state(Date.now());
	const seconds = $derived(event.status === 'pending' ? Math.ceil((Date.parse(event.deadline) - now) / 1000) : 0);
	onMount(() => {
		if (!compact) void backend.client.listThreads(event.projectId, { includeArchived: true }).then(snapshot => {
			title = snapshot.threads.find(thread => thread.id === event.threadId)?.title ?? title;
		}).catch(() => { /* Undo still works without the display name. */ });
		const timer = setInterval(() => now = Date.now(), 200);
		return () => clearInterval(timer);
	});
</script>

{#if compact}
	<span class="text-xs text-(--chat-fg-muted)">{seconds > 0 ? `Paused · ${seconds} s` : 'Deleting…'}</span>
{:else}
	<span class="min-w-0 flex-1 wrap-anywhere"><strong>{title}</strong> {seconds > 0 ? `is paused and will be deleted in ${seconds} s.` : 'is being deleted…'}</span>
{/if}
{#if seconds > 0}
	<Button size="sm" variant={compact ? 'ghost' : 'outline'} onclick={() => backend.deletions.undo(event)}>Undo</Button>
{/if}
