<script lang="ts">
	import type { HarnessClient } from '@kemiri/client';
	import type { ChatPage } from '@kemiri/protocol';
	import { useArtifactSource } from '#lib/artifacts.svelte.js';
	import { loadedPictures } from '#lib/chat/page-feed.svelte.js';

	/**
	 * A page's picture, filling a 16:9 box that its owner sizes. It asks for an address once the card is near the screen,
	 * and never again for a picture that has loaded: the large one also serves the folded card.
	 */
	let { page, projectId, client, large, near, onmissing }: {
		page: ChatPage; projectId: string; client: HarnessClient; large: boolean; near: boolean; onmissing: () => void;
	} = $props();

	type Size = 'small' | 'large';
	const known = (size: Size) => loadedPictures.get(`${page.id} ${size}`);
	let shown = $state<{ id: string; size: Size; url: string }>();
	let tries = 0;
	const size = $derived<Size>(large || known('large') ? 'large' : 'small');
	const wanted = $derived(known(size));
	const ready = $derived(shown?.id === page.id && shown.size === size);
	const source = useArtifactSource(() => near && !ready && !wanted ? { client, projectId, artifactId: page.id } : undefined);
	const url = $derived.by(() => {
		if (ready) return shown!.url;
		if (wanted) return near ? wanted : undefined;
		if (!source.current?.url) return undefined;
		const address = new URL(source.current.url, window.location.origin);
		address.searchParams.set('preview', size === 'large' ? 'large' : '1');
		return address.href;
	});
	/** The small picture stands in while the large one loads. */
	const underlay = $derived(size === 'large' && !ready ? known('small') : undefined);

	function loaded(address: string, loadedSize: Size) {
		loadedPictures.set(`${page.id} ${loadedSize}`, address);
		shown = { id: page.id, size: loadedSize, url: address };
	}
	async function failed() {
		// An address that ran out is replaced once. After that there is no picture.
		loadedPictures.delete(`${page.id} ${size}`);
		if (tries++ || !await source.current?.recover()) onmissing();
	}
</script>

{#if underlay}<img src={underlay} alt="" draggable="false" referrerpolicy="no-referrer" />{/if}
{#if url}
	{#key url}
		<img src={url} alt="" decoding="async" draggable="false" referrerpolicy="no-referrer" class:waiting={!ready && !wanted} onload={() => loaded(url, size)} onerror={failed} />
	{/key}
{/if}

<style>
	img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: top; background: white; transition: opacity .4s; }
	.waiting { opacity: 0; }
	@media (prefers-reduced-motion: reduce) { img { transition: none; } }
</style>
