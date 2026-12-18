<script lang="ts">
	import { needsPhotoPreview, previewMime, type ChatFile } from '@kemiri/protocol';
	import { attachmentRead } from '#lib/chat/file-scope.js';
	import ImageLightbox from '#lib/components/artifacts/ImageLightbox.svelte';
	import Play from '@lucide/svelte/icons/play';
	import Loader from '@lucide/svelte/icons/loader-circle';

	let { file }: { file: ChatFile } = $props();
	const getReader = attachmentRead();
	const mime = $derived(previewMime(file));
	const photo = $derived(needsPhotoPreview(mime));
	const pdf = $derived(mime === 'application/pdf');
	const audio = $derived(mime.startsWith('audio/'));
	const video = $derived(mime.startsWith('video/'));
	let thumb = $state<string>();
	let src = $state<string>();
	let requested = $state(false);
	let failed = $state(false);

	// Never put a bearer token in a media URL. Fetch the original only on play/open.
	$effect(() => {
		const reader = getReader?.();
		if (!reader || !(photo || pdf || video)) return;
		return load(reader.read(file.url + '?rendition=thumb'), 'image/jpeg', true);
	});
	$effect(() => {
		const reader = getReader?.();
		if (!reader || !requested) return;
		return load(reader.read(file.url + (photo ? '?rendition=preview' : '')), photo ? 'image/jpeg' : mime, false);
	});
	function load(request: Promise<Response>, type: string, thumbnail: boolean) {
		let disposed = false;
		let url: string | undefined;
		void request.then(async response => {
			if (!response.ok || (type === 'image/jpeg' && response.headers.get('content-type') !== type)) throw Error();
			const bytes = await response.blob();
			if (disposed) return;
			url = URL.createObjectURL(bytes.slice(0, bytes.size, type));
			if (thumbnail) thumb = url;
			else src = url;
		}).catch(() => { if (!disposed && !(thumbnail && video)) failed = true; });
		return () => {
			disposed = true;
			if (url) URL.revokeObjectURL(url);
			if (thumbnail) thumb = undefined;
			else src = undefined;
		};
	}
</script>

{#if !failed && getReader && (thumb || audio || video)}
	{#if video && src}
		<!-- svelte-ignore a11y_media_has_caption (user upload) -->
		<video class="w-full max-h-64 rounded-xl bg-black" controls playsinline autoplay poster={thumb} {src} onerror={() => failed = true}></video>
	{:else if audio && src}
		<audio class="w-full" controls autoplay {src} onerror={() => failed = true}></audio>
	{:else}
		<button class:play-audio={audio} class="relative grid w-full place-items-center overflow-hidden rounded-xl bg-(--chat-surface)" type="button" aria-label={`${audio || video ? 'Play' : 'Open'} ${file.name}`} class:h-28={audio} disabled={requested} onclick={() => requested = true}>
			{#if thumb}<img src={thumb} alt="" class="h-28 w-full object-contain" onerror={() => failed = true} />{/if}
			{#if requested || audio || video}
				<span class="grid size-12 place-items-center rounded-full bg-black/65 text-white" class:absolute={!!thumb}>
					{#if requested}<Loader class="size-5 animate-spin" />{:else}<Play class="size-5" />{/if}
				</span>
			{/if}
		</button>
	{/if}
	{#if photo && src}
		<ImageLightbox {src} alt={file.name} title={file.name} onclose={() => requested = false} />
	{:else if pdf && src}
		<dialog use:show class="m-auto h-[90dvh] w-[94vw] rounded-xl bg-(--chat-surface) text-(--chat-fg) backdrop:bg-black/70" onclose={() => requested = false}>
			<form method="dialog" class="flex h-12 items-center justify-between px-4"><strong class="truncate">{file.name}</strong><button>Close</button></form>
			<object data={src} type="application/pdf" class="h-[calc(100%-3rem)] w-full" aria-label={file.name}><a href={src} target="_blank" rel="noreferrer">Open PDF</a></object>
		</dialog>
	{/if}
{/if}
<script module lang="ts">
	function show(dialog: HTMLDialogElement) { dialog.showModal(); }
</script>
