<script lang="ts">
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import ArrowUpRightIcon from '@lucide/svelte/icons/arrow-up-right';
	import MessageSquareIcon from '@lucide/svelte/icons/message-square';
	import PinIcon from '@lucide/svelte/icons/pin';
	import type { ChatPageCard, HarnessClient } from '@kemiri/client';
	import { isHtmlArtifact, type ChatPage } from '@kemiri/protocol';
	import { tick, untrack } from 'svelte';
	import { discussArtifact } from '#lib/artifact-discuss.svelte.js';
	import { clockTime, fullTime } from '#lib/chat/time.js';
	import { pageArtifact } from '#lib/chat/page-cards.js';
	import { isFolded, setFolded, type ChatPageFeed } from '#lib/chat/page-feed.svelte.js';
	import { inView } from '#lib/in-view.js';
	import { useTaskLinks } from '#lib/task-links.svelte.js';
	import ArtifactKindIcon from '../artifacts/ArtifactKindIcon.svelte';
	import ArtifactThumb from '../artifacts/ArtifactThumb.svelte';
	import PagePicture from './PagePicture.svelte';

	/**
	 * Pages made for the reader, at their time in the chat ("Unfold", T854). The words fold and open the card, the picture
	 * opens the page. There is one picture element: folding moves it between its small and its large place.
	 */
	let { card, feed, client, projectId, threadId, discussIn, shown, newerBelow, onview, onnewer }: {
		card: ChatPageCard; feed: ChatPageFeed; client: HarnessClient; projectId: string;
		/** The chat it stands in, and the one Discuss writes to. */
		threadId: string; discussIn?: string;
		/** Whether this chat is on the screen. A kept chat loads no pictures. */
		shown: boolean;
		newerBelow: (page: ChatPage) => boolean;
		onview: (page: ChatPage) => void;
		onnewer: (page: ChatPage) => void;
	} = $props();

	const id = $props.id();
	const links = useTaskLinks();
	const open = $derived(!isFolded(card));
	let selectedId = $state<string>();
	const page = $derived(card.pages.find(entry => entry.id === selectedId) ?? card.pages[0]!);
	const several = $derived(card.pages.length > 1);
	const task = $derived((page.taskId && links()?.title(page.taskId)) || page.taskTitle);
	const title = $derived(several ? `${task ?? page.job?.title ?? page.title}, ${card.pages.length} pages` : page.title);
	const names = $derived(new Intl.ListFormat('en').format(card.pages.map(entry => entry.title)));
	const summary = $derived(several ? names : page.sentence);
	const savedAt = $derived(Date.parse(card.pages[0]!.savedAt));
	const time = $derived(`${!several && page.version > 1 ? `Version ${page.version} · ` : ''}${clockTime(savedAt)}`);
	const older = $derived(page.latestVersion > page.version);
	/** The link stands beside the words, not in them: a button cannot hold another. */
	const foldedNewer = $derived(older && !open && !several);

	let element = $state<HTMLElement>();
	let pictureBox = $state<HTMLElement>();
	let near = $state(false);
	let seen = $state(false);
	$effect(() => { if (shown && near) seen = true; });

	/** Pages whose picture turned out not to exist. Their box keeps its size. */
	let missing = $state.raw<readonly string[]>([]);
	const isPage = $derived(isHtmlArtifact(page));
	const media = $derived(!isPage && (page.kind === 'image' || page.kind === 'video' || page.mimeType === 'application/pdf'));
	const lost = $derived(missing.includes(page.id));
	const pictured = $derived(!lost && (isPage ? page.picture !== null : media));

	const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	const EASE = 'cubic-bezier(.2,.8,.2,1)';
	let wasOpen = untrack(() => open);
	$effect.pre(() => {
		const opening = open;
		if (opening === wasOpen) return;
		wasOpen = opening;
		const node = element;
		if (!node || !untrack(() => shown && near) || calm()) return;
		const height = node.offsetHeight;
		const from = placeIn(node, pictureBox);
		// Even one layout at the final height would move a chat that is scrolled near its end.
		node.style.height = `${height}px`;
		void tick().then(() => {
			node.animate([{ height: `${height}px` }, { height: `${contentHeight(node)}px` }], { duration: 320, easing: EASE });
			node.style.height = '';
			const to = placeIn(node, pictureBox);
			if (from && to && pictured) pictureBox!.animate([
				{ transformOrigin: '0 0', transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width}, ${from.height / to.height})` },
				{ transformOrigin: '0 0', transform: 'none' },
			], { duration: 320, easing: EASE });
			if (opening) for (const part of node.querySelectorAll('[data-part]')) part.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, easing: EASE });
		});
	});
	/** The words stay where they were pressed. A card that then ends below the screen is brought up, once it has opened. */
	async function toggle(event: MouseEvent) {
		event.currentTarget!.dispatchEvent(new CustomEvent('preserve-transcript-position', { bubbles: true }));
		setFolded(card, open);
		await new Promise(requestAnimationFrame);
		await Promise.allSettled(element?.getAnimations().map(animation => animation.finished) ?? []);
		await new Promise(requestAnimationFrame);
		if (open && element) element.scrollIntoView({ block: 'nearest', behavior: calm() ? 'instant' : 'smooth' });
	}
	function contentHeight(node: HTMLElement): number {
		const bottoms = [...node.children].filter(child => child.getClientRects().length).map(child => child.getBoundingClientRect().bottom + parseFloat(getComputedStyle(child).marginBottom));
		return Math.max(...bottoms) - node.getBoundingClientRect().top + parseFloat(getComputedStyle(node).borderBottomWidth);
	}
	/** Measured inside the card, because the chat may scroll in the same frame. */
	function placeIn(node: HTMLElement, box: HTMLElement | undefined) {
		const rect = box?.getBoundingClientRect();
		if (!rect?.width) return undefined;
		const outer = node.getBoundingClientRect();
		return { x: rect.left - outer.left, y: rect.top - outer.top, width: rect.width, height: rect.height };
	}
	$effect(() => {
		const node = element;
		if (!node) return;
		untrack(() => {
			const fresh = card.pages.filter(entry => feed.arrived.delete(entry.id)).length > 0;
			if (fresh && shown && !calm()) node.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: EASE });
		});
	});

	let problem = $state('');
	let pinning = $state(false);
	async function attempt(work: () => Promise<unknown>) {
		problem = '';
		try { await work(); } catch (error) { problem = error instanceof Error ? error.message : String(error); }
	}
	const discuss = () => attempt(() => discussArtifact(client, pageArtifact(page, projectId, threadId), undefined, discussIn));
	async function pin() {
		pinning = true;
		await attempt(() => client.setArtifactPinned(projectId, page.artifactId, !page.pinned));
		pinning = false;
	}
</script>

{#snippet newer()}
	<button type="button" class="newer" onclick={() => onnewer(page)} aria-label="{newerBelow(page) ? 'Go to' : 'Open'} version {page.latestVersion} of {page.title}">
		Version {page.latestVersion}{#if newerBelow(page)}{' '}below<ArrowDownIcon size={13} aria-hidden="true" />{:else}<ArrowUpRightIcon size={13} aria-hidden="true" />{/if}
	</button>
{/snippet}
{#snippet picture(entry: ChatPage, large: boolean)}
	{#if isHtmlArtifact(entry)}
		<PagePicture page={entry} {client} {projectId} {large} near={seen} onmissing={() => { missing = [...missing, entry.id]; }} />
	{:else if seen}
		<ArtifactThumb artifact={{ ...pageArtifact(entry, projectId, threadId), id: entry.id }} {client} class="!absolute inset-0 size-full" fit="contain" />
	{/if}
{/snippet}

<article bind:this={element} class="card" class:open aria-labelledby="{id}-title" data-page-card={card.key} use:inView={() => { near = true; }}>
	<button type="button" class="words" aria-expanded={open} aria-controls="{id}-more" onclick={toggle}>
		<span class="title" id="{id}-title">{title}</span>
		{#if summary}<span class="summary">{summary}</span>{/if}
		{#if foldedNewer}<span class="room" aria-hidden="true">Version {page.latestVersion}{newerBelow(page) ? ' below' : ''}</span>{:else}<time class="time" datetime={card.pages[0]!.savedAt} title={fullTime(savedAt)}>{time}</time>{/if}
		<ChevronRightIcon size={16} class="chevron" aria-hidden="true" />
	</button>
	{#if foldedNewer}<span class="folded-newer">{@render newer()}</span>{/if}
	{#key open && !pictured ? 'text' : 'picture'}
		<button type="button" bind:this={pictureBox} class="picture" class:fan={several && !open} class:text={!pictured} class:kept={lost && open} onclick={() => onview(page)} aria-label="Open {page.title}">
			{#if several && !open}
				{#each card.pages.slice(0, 3).reverse() as entry (entry.id)}
					<span class="sheet">{#if missing.includes(entry.id) || (isHtmlArtifact(entry) && !entry.picture)}<ArtifactKindIcon kind={entry.kind} class="m-auto size-4" />{:else}{@render picture(entry, false)}{/if}</span>
				{/each}
			{:else if pictured}
				{#key page.id}{@render picture(page, open)}{/key}
			{:else if !open}
				<ArtifactKindIcon kind={page.kind} class="m-auto size-5" />
			{:else if page.headings.length}
				<span class="headings">{#each page.headings as heading, index (index)}<span>{heading}</span>{/each}</span>
			{:else}
				<span class="plain"><ArtifactKindIcon kind={page.kind} class="size-4 shrink-0" />{isPage ? 'Open the page' : 'Open the file'}</span>
			{/if}
		</button>
	{/key}
	<div class="more" id="{id}-more" hidden={!open}>
		{#if several}
			<p class="caption" data-part><b>{page.title}</b> {page.sentence ?? ''} {#if older}{@render newer()}{/if}</p>
			<div class="picks" role="group" aria-label="Pages" data-part>
				{#each card.pages as entry (entry.id)}
					<button type="button" class="pick" aria-pressed={entry.id === page.id} onclick={() => { selectedId = entry.id; }}>
						<span class="thumb">{#if open}{#if missing.includes(entry.id) || (isHtmlArtifact(entry) && !entry.picture)}<ArtifactKindIcon kind={entry.kind} class="m-auto size-5" />{:else}{@render picture(entry, false)}{/if}{/if}</span>
						<span class="line-clamp-2">{entry.title}</span>
					</button>
				{/each}
			</div>
		{:else if older}
			<p class="caption" data-part>{@render newer()}</p>
		{/if}
		<div class="foot" data-part>
			<span class="task">{task ?? page.job?.title ?? ''}</span>
			<button type="button" class="action" onclick={discuss} aria-label="Discuss {page.title}"><MessageSquareIcon size={15} aria-hidden="true" />Discuss</button>
			{#if isPage && page.kind === 'text'}
				<button type="button" class="action icon" onclick={pin} disabled={pinning} aria-pressed={page.pinned} aria-label="Pin {page.title}" title={page.pinned ? 'Unpin' : 'Pin'}><PinIcon size={15} aria-hidden="true" /></button>
			{/if}
		</div>
		{#if problem}<p role="alert" class="problem">{problem}</p>{/if}
	</div>
</article>

<style>
	.card { position: relative; scroll-margin: 64px 0 16px; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-content: start; align-items: center; max-width: 560px; overflow: hidden; border: 1px solid var(--chat-border); border-radius: 18px; background: color-mix(in oklab, var(--chat-surface) 60%, var(--chat-bg)); }
	button { -webkit-tap-highlight-color: transparent; text-align: left; }
	button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }

	.words { grid-area: 1 / 2 / 2 / 4; display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 0 8px; align-content: center; align-items: center; min-height: 41px; margin: 8px 6px 8px 0; border-radius: 9px; }
	.title { grid-area: 1 / 1; font-size: 15px; font-weight: 650; line-height: 1.35; }
	.summary { grid-area: 2 / 1; font-size: 13px; line-height: 1.45; color: var(--chat-fg-muted); }
	.card:not(.open) :is(.title, .summary) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.time { grid-area: 1 / 2 / 3; font-size: 12px; line-height: 20px; color: var(--chat-fg-muted); font-variant-numeric: tabular-nums; }
	.words :global(.chevron) { grid-area: 1 / 3 / 3; margin: 2px 5px 0 0; color: var(--chat-fg-subtle); transition: transform .28s cubic-bezier(.2, .8, .2, 1); }
	.open .words { grid-area: 1 / 1 / 2 / 4; align-items: start; margin: 10px 6px 10px 14px; }
	.open .title { overflow-wrap: anywhere; }
	.open .summary { grid-column: 1 / 4; padding-right: 10px; overflow-wrap: anywhere; }
	.open .time, .open .words :global(.chevron) { grid-row: 1; }
	.open .words :global(.chevron) { transform: rotate(90deg); }

	.picture { position: relative; z-index: 1; grid-area: 1 / 1; display: flex; width: 72px; aspect-ratio: 16 / 9; margin: 8px 12px 8px 8px; overflow: hidden; border-radius: 9px; color: var(--chat-fg-muted); background: var(--chat-surface-2); box-shadow: 0 0 0 1px var(--chat-border); }
	.picture:hover { filter: brightness(1.03); }
	.open .picture { grid-area: 2 / 1 / 3 / 4; width: auto; margin: 0 8px; border-radius: 12px; }
	.open .picture.text:not(.kept) { aspect-ratio: auto; }
	.fan { overflow: visible; background: none; box-shadow: none; }
	.sheet { position: absolute; top: 0; left: 10px; display: flex; width: 62px; aspect-ratio: 16 / 9; overflow: hidden; border-radius: 7px; background: var(--chat-surface-2); box-shadow: 0 0 0 1px var(--chat-border), 0 1px 4px rgb(0 0 0 / .18); }
	.sheet:nth-last-child(2) { top: 3px; left: 5px; }
	.sheet:last-child { top: 6px; left: 0; }
	.headings { display: flex; flex-direction: column; gap: 3px; padding: 14px 16px; font-size: 14px; }
	.headings span { padding-left: 12px; border-left: 2px solid var(--chat-border-strong); }
	.plain { display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 16px; font-size: 14px; }

	.more { grid-area: 3 / 1 / 4 / 4; min-width: 0; }
	.more[hidden] { display: none; }
	.caption { margin: 9px 14px 0; font-size: 13px; line-height: 1.45; color: var(--chat-fg-muted); overflow-wrap: anywhere; }
	.caption b { margin-right: 4px; font-size: 14px; font-weight: 650; color: var(--chat-fg); }
	.newer { display: inline-flex; align-items: center; gap: 3px; min-height: 28px; font-size: 13px; font-weight: 550; white-space: nowrap; color: var(--accent-2); }
	.room { grid-area: 1 / 2 / 3; margin-right: 16px; font-size: 13px; font-weight: 550; white-space: nowrap; visibility: hidden; }
	.folded-newer { grid-area: 1 / 3; margin-right: 35px; }
	.folded-newer .newer { min-height: 41px; }
	.picks { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; padding: 10px 8px 0; }
	.pick { font-size: 12.5px; line-height: 1.4; color: var(--chat-fg-muted); }
	.pick > :last-child { padding: 0 4px; }
	.thumb { position: relative; display: flex; aspect-ratio: 16 / 9; margin-bottom: 4px; overflow: hidden; border-radius: 9px; background: var(--chat-surface-2); box-shadow: 0 0 0 1px var(--chat-border); transition: box-shadow .2s; }
	.pick[aria-pressed='true'] { font-weight: 600; color: var(--chat-fg); }
	.pick[aria-pressed='true'] .thumb { box-shadow: 0 0 0 2px var(--accent-2); }
	.foot { display: flex; align-items: center; padding: 4px 6px 4px 14px; }
	.task { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; color: var(--chat-fg-muted); }
	.action { display: inline-flex; flex: none; align-items: center; justify-content: center; gap: 6px; min-height: 36px; padding: 0 9px; border-radius: 9px; font-size: 13px; font-weight: 550; color: var(--chat-fg-muted); transition: background .15s; }
	.action:hover { color: var(--chat-fg); background: var(--chat-surface-2); }
	.action.icon { width: 36px; padding: 0; }
	.action[aria-pressed='true'] { color: var(--accent-2); }
	.action[aria-pressed='true'] :global(svg) { fill: currentColor; }
	.problem { padding: 0 14px 10px; font-size: 12.5px; color: var(--chat-danger); }

	@media (max-width: 640px) {
		.picture { width: 66px; margin-right: 10px; }
		.card:not(.open) .time { display: none; }
	}
	@media (prefers-reduced-motion: reduce) { .action, .thumb, .words :global(.chevron) { transition: none; } }
</style>
