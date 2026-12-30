<script lang="ts">
	import { codeViewOpen } from '#lib/code/code-chat.js';
	import { page } from '$app/state';
	import { harness } from '#lib/harness.svelte.js';
	import type { LayoutProps } from './$types';

	// The chats themselves are drawn above the routes, by `KeptProjects`, so they outlive a change of project.
	let { children }: LayoutProps = $props();
	const backend = $derived(harness.backend(page.params.backend ?? ''));
	const workerCodeRoute = $derived(!!page.params.workerId && !!backend && codeViewOpen(page.url, backend.features));
</script>

{#if !workerCodeRoute}{@render children()}{/if}
