<script lang="ts">
	import { onMount } from 'svelte';
	import type { ProjectsDeletionEvent, ThreadsDeletionEvent } from '@kemiri/protocol';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { Button } from './ui/button/index.js';

	/** A coordinator's or a whole project's last ten seconds. */
	let { backend, event, compact = false }: { backend: BackendConnection; event: ThreadsDeletionEvent | ProjectsDeletionEvent; compact?: boolean } = $props();
	let coordinator = $state('Coordinator');
	let now = $state(Date.now());
	const title = $derived(event.type === 'projects.deletion' ? event.name || 'A project' : coordinator);
	// The server ends Undo and says so. A device whose clock is off still shows a sane number and keeps the button.
	const undoable = $derived(event.status === 'pending');
	const seconds = $derived(Math.min(10, Math.max(1, Math.ceil((Date.parse(event.deadline) - now) / 1000))));
	const undo = () => event.type === 'projects.deletion' ? backend.projectDeletions.undo(event) : backend.deletions.undo(event);
	onMount(() => {
		if (!compact && event.type === 'threads.deletion') {
			const { threadId } = event;
			void backend.client.listThreads(event.projectId, { includeArchived: true }).then(snapshot => {
				coordinator = snapshot.threads.find(thread => thread.id === threadId)?.title ?? coordinator;
			}).catch(() => { /* Undo still works without the display name. */ });
		}
		const timer = setInterval(() => now = Date.now(), 200);
		return () => clearInterval(timer);
	});
</script>

<!-- The number changes every second, so a screen reader gets one sentence without it. -->
{#if compact}
	<span class="text-xs text-(--chat-fg-muted) tabular-nums" aria-hidden="true">{undoable ? `Paused · ${seconds} s` : 'Deleting…'}</span>
{:else}
	<span class="min-w-0 flex-1 wrap-anywhere" aria-hidden="true"><strong>{title}</strong>
		{#if !undoable}is being deleted…{:else}{event.type === 'projects.deletion' ? 'will be deleted' : 'is paused and will be deleted'} in <span class="tabular-nums">{seconds}</span> s.{/if}</span>
	<span class="sr-only">{title} {undoable ? 'will be deleted in 10 seconds. You can undo it.' : 'is being deleted.'}</span>
{/if}
{#if undoable}
	<Button size="sm" class="max-sm:h-11" variant={compact ? 'ghost' : 'outline'} aria-label="Undo deleting {title}" data-undo={compact ? undefined : event.operationId} onclick={() => void undo()}>Undo</Button>
{/if}
