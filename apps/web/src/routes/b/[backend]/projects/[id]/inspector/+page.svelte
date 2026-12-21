<script lang="ts">
	import { page } from '$app/state';
	import { harness } from '#lib/harness.svelte.js';
	import Inspector from '#lib/components/Inspector.svelte';
	import { projectHref, threadHref, workerHref } from '#lib/backends.js';
	const backend = $derived(harness.backend(page.params.backend!));
	const projectId = $derived(page.params.id!);
	const threadId = $derived(page.url.searchParams.get('thread') || 'main');
	const workerId = $derived(page.url.searchParams.get('worker') || undefined);
	const back = $derived(
		workerId
			? workerHref(page.params.backend!, projectId, workerId, threadId === 'main' ? undefined : threadId)
			: threadId === 'main'
				? projectHref(page.params.backend!, projectId)
				: threadHref(page.params.backend!, projectId, threadId),
	);
</script>

<svelte:head><title>Inspector · Kemiri</title></svelte:head>
{#if backend?.ready && backend.inspectorEnabled}
	{#key page.url.href}<Inspector {backend} {back} target={{ projectId, threadId, workerId }} />{/key}
{:else}
	<div class="p-6">
		<a href={back}>← Conversation</a>
		<p class="mt-4">{backend?.ready ? 'Inspector is off. Open Settings → This computer → Advanced.' : 'Connecting…'}</p>
	</div>
{/if}
