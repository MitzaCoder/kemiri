<script lang="ts">
	import AdminCard from './AdminCard.svelte';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	let {
		backend,
		projectId,
		taskId,
		pending = false,
	}: { backend: BackendConnection; projectId: string; taskId?: string; pending?: boolean } = $props();
	const cards = $derived(
		backend.adminRequests.filter((r) => r.projectId === projectId && (pending ? !r.finishedAt : r.taskId === taskId)),
	);
</script>
{#if backend.adminError}<button onclick={()=>backend.refreshAdminRequests()}>{backend.adminError} Retry</button>{/if}
{#if cards.length}
 <div class="mb-3 grid min-w-0 shrink-0 gap-3" class:pending>
  {#each cards as request (request.requestId)}<AdminCard {backend} {request}/>{/each}
 </div>
{/if}
<style>.pending{max-height:45dvh;overflow:auto}</style>
