<script lang="ts">
	import { tick, onDestroy, untrack } from 'svelte';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import X from '@lucide/svelte/icons/x';
	import List from '@lucide/svelte/icons/list';
	import { chapterPosition, type ChapterSource, type Chapter } from '#lib/chat/chapters.js';
	import type { TranscriptItem } from '#lib/transcript.js';
	import { readQuote, splitQuotes } from '#lib/chat/quotes.js';

	let { source, scroller, stick = $bindable(), items, earlier, paging, load }: {
		source: ChapterSource; scroller: HTMLElement; stick: boolean; items: readonly TranscriptItem[];
		earlier: boolean; paging: boolean; load?: (limit?: number) => Promise<void> | void;
	} = $props();
	const loaded = $derived.by(() => items.flatMap((item): Chapter[] => {
		if (item.kind !== 'user' || item.waiting || item.nonOwner || (!item.entryId && !item.key.startsWith('entry-'))) return [];
		const pictures = item.images.length;
		const { quotes, text } = splitQuotes(item.text);
		const words = [...quotes.map(q => readQuote(q).comment), text].filter(Boolean).join(' ');
		return [{entryId: item.entryId ?? Number(item.key.slice(6)), timestamp: item.timestamp, pictures,
			preview: words.slice(0,180) || (pictures ? `${pictures} picture${pictures === 1 ? '' : 's'}` : 'Message')}];
	}));
	let indexed = $state.raw<Chapter[]>([]);
	let more = $state(true);
	let fetching = $state(false);
	let failed = $state(false);
	let jumping = $state(false);
	let retry = $state<(() => void) | undefined>();
	let disposed = false;
	onDestroy(() => { disposed = true; });
	let dialog: HTMLDialogElement;
	let results: HTMLElement;
	let opened = $state(false);
	const chapters = $derived(source.page ? indexed : loaded);
	const newest = $derived(loaded.at(-1)?.entryId);
	let generation = 0;
	$effect(() => {
		void newest;
		generation++;
		indexed = []; more = true; fetching = failed = false;
	});
	async function fetchPage() {
		if (!source.page || !more || fetching) return;
		const token = generation;
		fetching = true; failed = false;
		try {
			const page = await source.page(indexed[0]?.entryId);
			if (token !== generation || disposed) return;
			if (!page.chapters) throw Error();
			const height = results.scrollHeight;
			const prepend = opened && indexed.length > 0;
			indexed = [...page.chapters, ...indexed];
			more = !!page.hasEarlierChapters;
			await tick();
			if (prepend) results.scrollTop += results.scrollHeight - height;
		} catch { if (token === generation) failed = true; }
		finally { if (token === generation) fetching = false; }
	}
	const incomplete = $derived(!!source.page && more && (!indexed.length || (source.first != null && indexed[0]!.entryId > source.first)));
	$effect(() => {
		if ((!stick || opened) && incomplete && !failed && !jumping && !fetching) void fetchPage();
	});
	let stops = new Map<number, HTMLElement>();
	function indexStops() {
		stops = new Map(Array.from(scroller.querySelectorAll<HTMLElement>('[data-chapter]'), el => [Number(el.dataset.chapter), el]));
	}
	const row = (id: number) => stops.get(id);
	const line = () => scroller.getBoundingClientRect().top + 64;
	let position = $state(chapterPosition([]));
	function measure() {
		const edge = line();
		position = chapterPosition(chapters.map(c => (row(c.entryId)?.getBoundingClientRect().top ?? -Infinity) - edge));
	}
	$effect(() => {
		void chapters; void items; void stick;
		indexStops();
		const observer = new ResizeObserver(measure);
		observer.observe(scroller.firstElementChild!);
		scroller.addEventListener('scroll', measure);
		untrack(measure);
		return () => { observer.disconnect(); scroller.removeEventListener('scroll', measure); };
	});
	const current = $derived(chapters[position.current]);
	async function jump(target: Chapter) {
		dialog.close();
		if (jumping) return;
		jumping = true; retry = undefined; stick = false;
		try {
			while (!disposed && !row(target.entryId)) {
				if (paging) { await new Promise(resolve => requestAnimationFrame(resolve)); continue; }
				if (!earlier || !load || (source.first != null && source.first <= target.entryId)) throw Error();
				await load(500);
				await tick();
				indexStops();
			}
			if (disposed) return;
			const element = row(target.entryId)!;
			scroller.scrollTop += element.getBoundingClientRect().top - line();
			measure();
			element.classList.add('chapter-focus');
			setTimeout(() => element.classList.remove('chapter-focus'), 1600);
		} catch { retry = () => jump(target); }
		finally { jumping = false; }
	}
	async function step(direction: 'previous' | 'next') {
		if (jumping || (direction === 'next' && stick)) return;
		if (stick && !source.page && !chapters.length) return;
		if (stick) stick = false;
		while (incomplete && !disposed && !failed) {
			if (fetching) await new Promise(resolve => requestAnimationFrame(resolve)); else await fetchPage();
		}
		if (disposed) return;
		measure();
		const target = chapters[position[direction]];
		if (target) await jump(target);
	}
	export function open() {
		if (!source.page) return;
		if (opened) { dialog.close(); return; }
		measure(); opened = true;
		const rect = scroller.getBoundingClientRect();
		dialog.style.setProperty('--x', `${rect.left + rect.width / 2}px`);
		dialog.style.setProperty('--y', `${rect.top + 56}px`);
		dialog.showModal();
	}
	let centered = false;
	$effect(() => {
		if (!opened) { centered = false; return; }
		if (centered || incomplete || fetching || !current) return;
		const item = results.querySelector<HTMLElement>('[aria-current=true]');
		if (item) { centered = true; item.scrollIntoView({block:'center'}); item.focus({preventScroll:true}); }
	});
	function shortcut(e: KeyboardEvent) {
		if (!source.active || !scroller.offsetWidth || e.defaultPrevented || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
		if (e.code === 'KeyY' && source.page) open();
		else if (e.key === 'ArrowUp') void step('previous');
		else if (e.key === 'ArrowDown') void step('next');
		else return;
		e.preventDefault();
	}
	const date = new Intl.DateTimeFormat(undefined,{dateStyle:'full'});
	const clock = new Intl.DateTimeFormat(undefined,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
	const day = (c?: Chapter) => c?.timestamp ? date.format(c.timestamp) : 'Earlier';
	const time = (c: Chapter) => c.timestamp ? clock.format(c.timestamp) : '';
</script>
<svelte:window onkeydown={shortcut}/>
{#if jumping || retry || (!stick && (current || failed))}
	<nav aria-label="Your messages" class="glass absolute top-2 left-1/2 z-10 flex h-12 w-[min(644px,calc(100%-16px))] -translate-x-1/2 items-center rounded-xl border border-(--chat-border) text-sm shadow-md sm:h-10">
		{#if jumping || retry || failed}
			<span class="flex-1 truncate px-3" role="status">{jumping ? 'Loading earlier messages…' : 'Couldn’t load earlier messages'}</span>
			{#if !jumping}<button class="px-3" onclick={retry ?? fetchPage}>Retry</button>{/if}
		{:else if current}
			<button class="flex h-full min-w-0 flex-1 items-center gap-2 px-3" aria-label="Your messages: {current.preview}" disabled={!source.page} onclick={open}>
				{#if source.page}<List class="size-4 shrink-0"/>{/if}<span class="text-xs text-(--chat-fg-muted)">{time(current)}</span><span class="truncate">{current.preview}</span>
			</button>
			<button aria-label="Previous message" disabled={position.previous < 0 && !incomplete} onclick={() => step('previous')}><ArrowUp size={17}/></button>
			<button aria-label="Next message" disabled={position.next < 0} onclick={() => step('next')}><ArrowDown size={17}/></button>
		{/if}
	</nav>
{/if}
<dialog bind:this={dialog} aria-label="Your messages" onclose={() => opened = false} onclick={e => { if (e.target === dialog) dialog.close(); }}>
	<div class="flex items-center justify-between border-b border-(--chat-border) pl-4 text-sm font-medium">Your messages<button aria-label="Close" onclick={() => dialog.close()}><X size={17}/></button></div>
	<div bind:this={results} class="max-h-[56dvh] overflow-y-auto overscroll-contain px-2 pb-2 text-sm [overflow-anchor:none]" onscroll={() => { if (results.scrollTop < 80 && !failed) void fetchPage(); }}>
		{#if failed}<button class="w-full" onclick={fetchPage}>Couldn’t load messages · Retry</button>
		{:else if fetching && !chapters.length}<p role="status">Loading earlier messages…</p>
		{:else if !chapters.length}<p>No messages from you in this chat.</p>{/if}
		{#each chapters as chapter,i (chapter.entryId)}
			{#if !i || day(chapter) !== day(chapters[i-1])}<p class="sticky top-0 bg-background font-medium">{day(chapter)}</p>{/if}
			<button aria-current={current === chapter} aria-label="{day(chapter)} {time(chapter)} {chapter.preview}" class="flex w-full items-start gap-3 rounded-lg p-2 text-left aria-current:bg-muted" onclick={() => jump(chapter)}>
				<span class="pt-0.5 text-xs text-(--chat-fg-muted)">{time(chapter)}</span><span class="line-clamp-2 flex-1 wrap-anywhere">{chapter.preview}</span>
				{#if chapter.taskId || chapter.pictures}<span class="text-xs">{chapter.taskId ?? ''} {chapter.pictures ? `${chapter.pictures} pic` : ''}</span>{/if}
			</button>
		{/each}
	</div>
</dialog>
<style>
	button { min-height: 38px; min-width: 40px; border-radius: 10px; }
	button:not(.flex) { display:grid; place-items:center }
	button:enabled:hover { background:var(--muted) }
	button:disabled:not(.flex) { opacity:.35 }
	p { font-size:12px; color:var(--chat-fg-muted); padding:10px }
	dialog { position:fixed; margin:0; inset:var(--y) auto auto var(--x); transform:translateX(-50%); width:min(540px,95vw); color:var(--foreground); background:var(--background); border:1px solid var(--chat-border); border-radius:16px; box-shadow:0 12px 40px #0003 }
	dialog::backdrop { background:#0002 }
	@media(max-width:640px){ dialog { inset:auto 0 0; transform:none; width:100%; max-width:none; border-radius:18px 18px 0 0; padding-bottom:env(safe-area-inset-bottom) } button { min-height:46px; min-width:46px } }
	:global(.chapter-focus) { outline:2px solid var(--ring); outline-offset:3px; border-radius:12px }
	@media(prefers-reduced-motion:no-preference){ :global(.chapter-focus) { animation:glow 1.6s ease-out forwards } @keyframes glow { to { outline-color:transparent } } }
</style>
