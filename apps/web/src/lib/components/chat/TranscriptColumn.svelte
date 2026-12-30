<script lang="ts">
	import { placeAdminRequests, placeByFinishTime } from '#lib/chat/admin-transcript.js';
	import { oldestRowTime, pageArtifact, placePageCards, type ChatRow } from '#lib/chat/page-cards.js';
	import type { ChatPageFeed } from '#lib/chat/page-feed.svelte.js';
	import PageCard from './PageCard.svelte';
	import ArtifactDialog from '../artifacts/ArtifactDialog.svelte';
	import AdminCard from '../AdminCard.svelte';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import type { AdminRequest, ChatPage } from '@kemiri/protocol';
	import ChapterNavigation from './ChapterNavigation.svelte';
	import type { ChapterSource } from '#lib/chat/chapters.js';
	import { cleanTranscript, disclosureTarget, stepCount, type CleanRow } from '#lib/chat/clean-transcript.js';
	import ActivityFold from './ActivityFold.svelte';
	import ActivityDisclosure from './ActivityDisclosure.svelte';
	import { cacheWarmLabel, cacheWarmDetail } from '#lib/chat/cache-warm.js';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import { tick, untrack, onDestroy, type Snippet } from 'svelte';
	import { agentFinished, agentTurnWorking, showsAgentActivityRow } from '#lib/agent-activity.js';
	import { loadEarlierPage, shouldPrefetchEarlier } from '#lib/chat/earlier-paging.js';
	import type { CodeContextAnchor, MemoryScope, WorkerSummary } from '@kemiri/protocol';
	import type { MemoryExtraction } from '#lib/memory.js';
	import AgentMascot from '#lib/components/AgentMascot.svelte';
	import { CHAT_COLUMN_CLASS } from '#lib/chat/layout.js';
	import type { TranscriptItem } from '#lib/transcript.js';
	import AssistantTurn from './AssistantTurn.svelte';
	import CompactionMarker from './CompactionMarker.svelte';
	import TurnNotice from './TurnNotice.svelte';
	import type { ThreadMessageLinks } from '#lib/thread-messages.js';
	import ThreadMessageCard from '../ThreadMessageCard.svelte';
	import UserMessage from './UserMessage.svelte';
	import BoardNotice from './BoardNotice.svelte';
	import ReportsNotice from './ReportsNotice.svelte';
	import WorkerCheckIn from './WorkerCheckIn.svelte';
	import WorkerReport from './WorkerReport.svelte';
	import ThreadNotice from './ThreadNotice.svelte';
	import type { ThreadCards } from '#lib/threads.js';
	import { workerTitlesBeforeSend } from '#lib/workers.js';
	import VerticalOverlayScrollbar from '#lib/components/VerticalOverlayScrollbar.svelte';
	import SelectionQuote from './SelectionQuote.svelte';

	/**
	 * The scrolling transcript column: the items, paging back, the working
	 * indicator and the scroll-to-bottom button. Both the coordinator's chat and a
	 * worker's read-only transcript use it, so the reading experience is the same.
	 */
	let {
		items, clean = false,
		fadeTop = false,
		cwd,
		workers = [],
		workerHref,
		scheduleName,
		reportHref,
		canLoadEarlier = false,
		loadingEarlier = false,
		chapterSource, onReadingHistory, onLoadEarlier,
		working = false,
		running = false,
		waitingForUser = false,
		connected = true,
		runFailed = false,
		extractionFor = undefined,
		onopentopic,
		onopenboard,
		threadCards,
		onundo,
		undoErrorFor,
		empty,
		onquote,
		resendLabels,
		onwaiting,
		admin, pages,
		waitingTarget = 'coordinator',
		answerHref, messageLinks, viewingThread = 'main', messageAnchor
	}: {
		items: readonly TranscriptItem[]; clean?: boolean;
		fadeTop?: boolean;
		answerHref?: (id: string) => string;
		/** The directory tool cards shorten paths against. */
		cwd?: string;
		/** The project's workers, so a `worker_*` call can show the worker it acted on. */
		workers?: readonly WorkerSummary[];
		workerHref?: (worker: WorkerSummary) => string;
		/** The title of the schedule behind a worker, for workers a schedule started. */
		scheduleName?: (scheduleId: string) => string | undefined;
		/** A report's link to the worker that sent it. */
		reportHref?: (workerId: string) => string;
		canLoadEarlier?: boolean;
		loadingEarlier?: boolean;
		chapterSource?: ChapterSource;
		onReadingHistory?: (reading: boolean) => void;
		onLoadEarlier?: (limit?: number) => void | Promise<void>;
		/** The coordinator is working but no turn says so yet. */
		working?: boolean;
		running?: boolean;
		waitingForUser?: boolean;
		connected?: boolean;
		runFailed?: boolean;
		/**
		 * The memories a compaction entry saved, from the scope histories the screen already holds: a marker shows them and
		 * their undo without asking the server again.
		 */
		extractionFor?: (entryId: number) => MemoryExtraction | undefined;
		onopentopic?: (fileId: string, scope: MemoryScope) => void;
		onopenboard?: () => void;
		/** The project's threads: `thread_*` calls and what threads post become live thread cards. */
		threadCards?: ThreadCards;
		onundo?: (scope: MemoryScope, commit: string) => void;
		undoErrorFor?: (commit: string) => string | undefined;
		/** What to show when there is nothing to read yet. */
		empty?: Snippet;
		admin?: {backend:BackendConnection; projectId:string; threadId?:string; workerId?:string};
		/** The pages this chat shows as cards; undefined where there are none to show. */
		pages?: { feed: ChatPageFeed; projectId: string; threadId: string; discussIn?: string; shown: boolean };
		/** Text selected in the transcript can be quoted into the message; undefined where there is nothing to write. */
		onquote?: (quote: string) => void;
		/** Status under a message whose reply failed. */
		resendLabels?: ReadonlyMap<string, string>;
		/** Take a message back, drop it, or send it again. */
		onwaiting?: (key: string, action: 'edit' | 'cancel' | 'retry') => void;
		/** Who a waiting message is for, in its status line. */
		waitingTarget?: 'coordinator' | 'thread';
		messageLinks?: ThreadMessageLinks;
		viewingThread?: string;
		messageAnchor?: string;
	} = $props();

	const placed = $derived.by(() => {
		const commands = admin?.backend.adminRequests.filter(r => r.projectId === admin.projectId &&
			(admin.workerId ? admin.workerId === r.workerId : admin.threadId === 'main' || admin.threadId === r.threadId));
		const atCalls = placeAdminRequests(items, commands?.reverse() ?? [], admin?.threadId, admin?.workerId);
		return placeByFinishTime(atCalls.items, atCalls.remaining, connected);
	});
	const pageRows = $derived(pages?.feed.pages.length ? pages.feed.pages : undefined);
	const cleanRows = $derived(clean || pageRows ? cleanTranscript(placed.items, viewingThread, running, waitingForUser) : []);
	const rows: readonly ChatRow[] = $derived.by(() => {
		const own: readonly CleanRow[] = clean ? cleanRows : placed.items;
		return pageRows ? placePageCards(own, cleanRows, pageRows, !clean) : own;
	});
	// The pages come after the messages are on the screen, and again for older history. A kept chat asks when it is shown.
	const oldestLoaded = $derived(oldestRowTime(items));
	$effect(() => {
		const oldest = oldestLoaded;
		const feed = pages?.feed;
		if (!feed || !pages?.shown || !connected || oldest === undefined) return;
		const timer = setTimeout(() => feed.cover(oldest));
		return () => clearTimeout(timer);
	});

	let viewing = $state.raw<ChatPage>();
	let viewerOpen = $state(false);
	// A page deleted while it is open takes its viewer with it.
	$effect(() => { if (viewerOpen && viewing && !pageRows?.some(page => page.artifactId === viewing!.artifactId)) viewerOpen = false; });
	function viewPage(page: ChatPage) { viewing = page; viewerOpen = true; }
	const newestRow = (page: ChatPage) => rows.find(row => row.kind === 'pages' && row.card.pages.some(entry => entry.artifactId === page.artifactId && entry.version === page.latestVersion));
	function goToNewest(page: ChatPage) {
		const row = newestRow(page);
		const target = row && [...scroller?.querySelectorAll<HTMLElement>('[data-transcript-key]') ?? []].find(element => element.dataset.transcriptKey === row.key);
		if (!scroller || !target) { viewPage({ ...page, id: `${page.artifactId}~${page.latestVersion}`, version: page.latestVersion }); return; }
		stick = false;
		const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		scroller.scrollBy({ top: target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 64, behavior: calm ? 'instant' : 'smooth' });
		const card = target.querySelector<HTMLElement>('[data-page-card]');
		card?.querySelector<HTMLElement>('[aria-expanded]')?.focus({ preventScroll: true });
		card?.animate([{ boxShadow: '0 0 0 2px var(--accent-2)' }, { boxShadow: '0 0 0 2px var(--accent-2)', offset: 0.4 }, { boxShadow: '0 0 0 2px transparent' }], { duration: 1500, easing: 'ease-out' });
	}
	const lastTurn = $derived(items.filter(item => item.kind === 'turn').at(-1));
	const liveTurn = $derived(items.some(item => item.kind === 'turn' && agentTurnWorking(item, running)));
	const failed = $derived(runFailed || (lastTurn?.parts.some(part => part.type === 'error' || part.type === 'stopped') ?? false));
	let completed = $state(false);
	let wasRunning = untrack(() => running);
	let completionTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		if (agentFinished(wasRunning, running, waitingForUser, connected, failed)) {
			completed = true;
			clearTimeout(completionTimer);
			completionTimer = setTimeout(() => { completed = false; }, 1300);
		} else if (running || waitingForUser || !connected || failed) completed = false;
		wasRunning = connected && running;
	});
	onDestroy(() => clearTimeout(completionTimer));

	let scroller = $state<HTMLDivElement | null>(null);
	let content = $state<HTMLDivElement | null>(null);
	/** Follow new output while the reader is at the bottom; leave their position alone otherwise. */
	let stick = $state(true);
	let navigation = $state<ChapterNavigation>();
	export function openChapters() { navigation?.open(); }
	$effect(() => onReadingHistory?.(!stick));
	const EMPTY_CODE_ANCHORS: readonly CodeContextAnchor[] = [];
	const workerTitlesBefore = $derived(workerTitlesBeforeSend(items, workers));
	const codeAnchorsBefore = $derived.by(() => {
		const byKey = new Map<string, readonly CodeContextAnchor[]>();
		let lastAnchors: readonly CodeContextAnchor[] | undefined;
		for (const item of items) {
			if (item.kind === 'user') lastAnchors = item.codeAnchors;
			else if (item.kind === 'turn' && lastAnchors?.length) byKey.set(item.key, lastAnchors);
		}
		return byKey;
	});
	const warmSignature = $derived.by(() => {
		let signature = '';
		for (const item of items) {
			if (item.kind === 'cacheWarm') {
				signature += `${item.key}:${item.stretch.attempts}:${item.stretch.refreshes}:${item.stretch.stopped ?? ''}|`;
			}
		}
		return signature;
	});
	let latestWarmSignature = '';
	$effect.pre(() => {
		latestWarmSignature = warmSignature;
	});
	$effect(() => {
		const element = scroller;
		if (!element) return;
		const restore = (event: Event) => { stick = (event as CustomEvent<{ follow: boolean }>).detail.follow; };
		const preservePosition = (event: Event) => { stick = false; holdPressed(event); };
		element.addEventListener('conversation-scroll-restore', restore);
		element.addEventListener('preserve-transcript-position', preservePosition);
		return () => {
			element.removeEventListener('conversation-scroll-restore', restore);
			element.removeEventListener('preserve-transcript-position', preservePosition);
		};
	});

	export function scrollToBottom(behavior: ScrollBehavior = 'instant'): void {
		scroller?.scrollTo({ top: scroller.scrollHeight, behavior });
	}

	/** Follow new output from here on. */
	export function follow(): void {
		stick = true;
		scrollToBottom();
	}

	// Away from the bottom, whatever changes above the reader must not move what they read: a card that folds, a late
	// line above it, a picture. Browser anchoring is off here, so follow one element. After a press that is the row of
	// the pressed control, because what it opens may push the next row away on purpose.
	let held: { element: Element; offset: number; pressed: boolean } | undefined;
	const offsetOf = (element: Element) => element.getBoundingClientRect().top - scroller!.getBoundingClientRect().top;
	function holdFirstRow(): void {
		held = undefined;
		if (!scroller || stick) return;
		const elements = scroller.querySelectorAll('[data-transcript-key]');
		let low = 0;
		let high = elements.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (offsetOf(elements[middle]!) < 0) low = middle + 1; else high = middle;
		}
		let element = elements[low];
		// Only a row that begins on the screen shows where it stands. A row taller than the screen is held by its own top.
		if (!element || offsetOf(element) >= scroller.clientHeight) element = elements[low - 1];
		if (element) held = { element, offset: offsetOf(element), pressed: false };
	}
	function holdPressed(event: Event): void {
		const control = event.target instanceof Element ? event.target.closest('button, a, summary, [role="button"]') : null;
		if (!control || !scroller) return;
		const row = control.closest('[data-transcript-key]');
		if (row) held = { element: row, offset: offsetOf(row), pressed: true };
		else holdFirstRow();
	}
	/** The held element moved with the reader's own scroll, whose event may come after a change of size. */
	function heldMovedBy(element: HTMLElement): void {
		const scrolled = element.scrollTop - lastScrollTop;
		// Content that got shorter also moves the scroll, down to its new end. That is not the reader.
		if (scrolled < 0 && element.scrollTop + element.clientHeight >= element.scrollHeight - 1) return;
		if (held) held.offset -= scrolled;
		lastScrollTop = element.scrollTop;
	}
	function keepPlace(): void {
		const element = scroller;
		if (!element || stick) return;
		heldMovedBy(element);
		if (!held?.element.isConnected) { holdFirstRow(); return; }
		const moved = offsetOf(held.element) - held.offset;
		if (Math.abs(moved) < 1) return;
		element.scrollTop += moved;
		lastScrollTop = element.scrollTop;
		// At either end the browser cannot scroll that far. Less than a pixel is rounding, and must not add up.
		const now = offsetOf(held.element);
		if (Math.abs(now - held.offset) >= 1) held.offset = now;
	}

	let lastScrollTop = 0;
	function onscroll(): void {
		const element = scroller;
		if (element == null) return;
		const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
		// Growth that lands between our own scroll and its event is not the reader leaving the bottom: only moving up is.
		if (nearBottom) stick = true;
		else if (element.scrollTop < lastScrollTop) stick = false;
		const scrolled = element.scrollTop !== lastScrollTop;
		heldMovedBy(element);
		lastScrollTop = element.scrollTop;
		if (stick) held = undefined;
		else if (scrolled && (!held || held.pressed || held.offset < 0 || held.offset > element.clientHeight)) holdFirstRow();
		prefetchEarlier();
	}

	// New output, code that finished highlighting, a growing composer: follow it while stuck to the bottom.
	$effect(() => {
		const element = content;
		const scrollEl = scroller;
		if (element == null) return;
		let previousHeight = -1;
		let previousInlineSize = -1;
		let previousScrollerHeight = -1;
		let previousWarmHeight = 0;
		let previousWarmSignature = '';
		const observer = new ResizeObserver((entries) => {
			let height = previousHeight;
			let inlineSize = previousInlineSize;
			let scrollerHeight = previousScrollerHeight;
			for (const entry of entries) {
				const box = entry.borderBoxSize?.[0];
				const blockSize = box ? box.blockSize : entry.contentRect.height;
				const widthSize = box ? box.inlineSize : entry.contentRect.width;
				if (entry.target === element) {
					height = blockSize;
					inlineSize = widthSize;
				} else if (entry.target === scrollEl) {
					scrollerHeight = blockSize;
				}
			}
			const currentWarmSignature = latestWarmSignature;
			const warmMayHaveChanged =
				currentWarmSignature !== previousWarmSignature ||
				(currentWarmSignature !== '' && inlineSize !== previousInlineSize);
			let warmHeight = previousWarmHeight;
			if (warmMayHaveChanged) {
				warmHeight = currentWarmSignature === ''
					? 0
					: [...element.querySelectorAll('[data-cache-warm]')].reduce(
						(total, line) => total + line.getBoundingClientRect().height + 24,
						0,
					);
				previousWarmSignature = currentWarmSignature;
			}
			const onlyWarmChanged =
				previousHeight >= 0 &&
				warmHeight !== previousWarmHeight &&
				Math.abs((height - previousHeight) - (warmHeight - previousWarmHeight)) < 3;
			const sizeChanged = height !== previousHeight || scrollerHeight !== previousScrollerHeight;
			previousHeight = height;
			previousInlineSize = inlineSize;
			previousScrollerHeight = scrollerHeight;
			previousWarmHeight = warmHeight;
			if (stick && !onlyWarmChanged && sizeChanged && scrollEl) {
				// `content` is `scroller`'s only child; writing its observed block size pins to the bottom without forcing a layout read.
				scrollEl.scrollTop = Math.ceil(height);
			} else if (!stick) keepPlace();
			if (canLoadEarlier && !loadingEarlier && !earlierPage.loading && !earlierPage.failed) {
				const pinnedPastPrefetch =
					stick && !onlyWarmChanged && height > 0 && scrollerHeight > 0 && height - scrollerHeight > scrollerHeight * 1.5;
				if (!pinnedPastPrefetch) prefetchEarlier();
			}
		});
		observer.observe(element);
		if (scrollEl) observer.observe(scrollEl);
		return () => observer.disconnect();
	});

	const realItemCount = $derived(items.filter(item => item.kind !== 'cacheWarm').length);
	const earlierPage = $state({ loading: false, failed: false });
	const needsChapterInset = $derived(!!chapterSource && !(canLoadEarlier || loadingEarlier || earlierPage.loading));
	function prefetchEarlier(): void {
		const element = scroller;
		if (!element || !canLoadEarlier || loadingEarlier || earlierPage.loading || earlierPage.failed) return;
		if (shouldPrefetchEarlier(element.scrollTop, element.clientHeight, canLoadEarlier, false, false)) void loadEarlier();
	}

	async function loadEarlier(): Promise<void> {
		if (!canLoadEarlier || loadingEarlier || !onLoadEarlier) return;
		await loadEarlierPage(earlierPage, onLoadEarlier);
	}

	// Recheck after each page even if no scroll event fired: fill a short viewport, or fetch the next page
	// when momentum has already carried the reader back into the prefetch zone. Initial bottom-follow runs first.
	$effect(() => {
		void realItemCount;
		void canLoadEarlier;
		void loadingEarlier;
		void earlierPage.loading;
		const frame = requestAnimationFrame(() => untrack(() => {
			if (stick) scrollToBottom();
			prefetchEarlier();
		}));
		return () => cancelAnimationFrame(frame);
	});

	// Snapshot immediately BEFORE the prepend, not before the network request. User scrolling during the
	// request is preserved. Correct a surviving visible row after DOM flush (before paint); browser anchoring
	// is disabled on this scroller so it cannot apply the same correction twice. Also anchor removal of the
	// exhausted-history spinner row; tail growth alone isn't a prepend.
	let firstKey: string | undefined;
	let hadEarlierRow = false;
	let previousClean = untrack(() => clean);
	$effect.pre(() => {
		const nextKey = rows[0]?.key;
		const viewChanged = previousClean !== clean;
		previousClean = clean;
		const hasEarlierRow = !!onLoadEarlier && (canLoadEarlier || loadingEarlier || earlierPage.loading);
		const previousKey = firstKey;
		const previousEarlierRow = hadEarlierRow;
		firstKey = nextKey;
		hadEarlierRow = hasEarlierRow;
		if (previousKey === undefined || (!viewChanged && previousKey === nextKey && previousEarlierRow === hasEarlierRow)) return;
		untrack(() => {
			const element = scroller;
			if (!element || stick) return;
			const edge = element.getBoundingClientRect().top;
			const anchor = [...element.querySelectorAll<HTMLElement>('[data-transcript-key]')]
				.find(row => row.getBoundingClientRect().bottom > edge && rows.some(item => item.key === row.dataset.transcriptKey));
			if (!anchor) return;
			const offset = anchor.getBoundingClientRect().top;
			void tick().then(() => {
				if (scroller !== element || !anchor.isConnected || stick) return;
				element.scrollTop += anchor.getBoundingClientRect().top - offset;
				lastScrollTop = element.scrollTop;
			});
		});
	});
	const LINE_KINDS: ReadonlySet<string> = new Set(['report', 'checkin', 'thread', 'board', 'reports', 'coordinatorNote']);
</script>

{#snippet adminCard(request: AdminRequest)}
	{#if admin}<AdminCard backend={admin.backend} {request}/>{/if}
{/snippet}
{#snippet cardsAtEnd()}
	{#each placed.atEnd as request (request.requestId)}
		<div>{@render adminCard(request)}</div>
	{/each}
{/snippet}

<div class="relative min-h-0 flex-1" class:fade-top={fadeTop}>
	<div
		bind:this={scroller}
		data-navigation-scroll="transcript"
		{onscroll} onpointerdowncapture={holdPressed} onkeydowncapture={holdPressed}
		class="absolute inset-0 overflow-x-hidden overflow-y-auto overscroll-contain"
		style="overflow-anchor: none"
	>
		<div bind:this={content} class="mx-auto flex min-h-full w-full {CHAT_COLUMN_CLASS} flex-col px-4 sm:px-6">
			{#if items.length === 0 && empty}
				{@render empty()}
				{#if placed.atEnd.length}<div class="flex flex-col gap-6 pb-8">{@render cardsAtEnd()}</div>{/if}
			{:else}
				<div class="flex flex-col gap-6 pb-8" class:pt-2={!needsChapterInset} class:pt-16={needsChapterInset}>
					{#if onLoadEarlier && (canLoadEarlier || loadingEarlier || earlierPage.loading)}
						<div class="flex h-8 items-center justify-center text-xs text-(--chat-fg-muted)" aria-live="polite">
							{#if loadingEarlier || earlierPage.loading}
								<Spinner class="size-4" aria-label="Loading earlier messages" />
							{:else if earlierPage.failed}
								<Button variant="ghost" size="sm" type="button" onclick={loadEarlier}>Couldn't load earlier messages · Retry</Button>
							{/if}
						</div>
					{/if}

					{#each rows as item, index (item.key)}
						<div data-transcript-key={item.key} data-chapter={item.kind === 'user' && !item.waiting ? item.entryId ?? item.key.slice(6) : undefined} class={LINE_KINDS.has(item.kind) && LINE_KINDS.has(rows[index - 1]?.kind ?? '') ? '-mt-[1.1rem]' : undefined}>
							{#if item.kind === 'pages'}
								{#if pages && admin}
									<div class="-mt-1.5 sm:ml-[2.65rem]">
										<PageCard card={item.card} feed={pages.feed} client={admin.backend.client} projectId={pages.projectId} threadId={pages.threadId} discussIn={pages.discussIn} shown={pages.shown}
											newerBelow={page => newestRow(page) !== undefined} onview={viewPage} onnewer={goToNewest} />
									</div>
								{/if}
							{:else if item.kind === 'fold'}
								<ActivityFold fold={item} {workers} {messageLinks} {messageAnchor} renderItems={originals} />
							{:else if item.kind === 'reply'}
								{@render transcriptItem(item.turn, item.before)}
							{:else if item.kind === 'work'}
								{@const count = stepCount(item.items)}
									<ActivityDisclosure target={disclosureTarget(item.items, messageAnchor)}>
										{#snippet label()}{count ? `${count} ${count === 1 ? 'step' : 'steps'}` : 'Details'}{/snippet}
										{@render originals(item.items)}
									</ActivityDisclosure>
							{:else if item.kind === 'working'}
								{#snippet progress()}
									<span class="flex items-center gap-3 text-sm" data-agent-activity="working">
										<AgentMascot state="working" />
										<span aria-live="polite" class="font-medium shimmer-text">{item.status}</span>
										{#if item.count}<span class="text-xs whitespace-nowrap text-(--chat-fg-muted)">{item.count} {item.count === 1 ? 'step' : 'steps'}</span>{/if}
									</span>
								{/snippet}
								{#if item.items.length}
									<ActivityDisclosure label={progress} target={disclosureTarget(item.items, messageAnchor)}>
										{@render originals(item.items)}
									</ActivityDisclosure>
								{:else}
									{@render progress()}
								{/if}
							{:else}
								{@render transcriptItem(item)}
							{/if}
						</div>
					{/each}
					{#snippet originals(entries: TranscriptItem[])}
						{#each entries as entry (entry.key)}
							{@render transcriptItem(entry)}
						{/each}
					{/snippet}
					{#snippet transcriptItem(item: TranscriptItem, before?: TranscriptItem[])}
						{#if item.kind === 'admin'}
							{@render adminCard(item.request)}
						{:else if item.kind === 'user'}
							<UserMessage
								text={item.text}
                                codeAnchors={item.codeAnchors}
								messageKey={item.key}
								images={item.images}
								imageCount={item.imageCount}
								timestamp={item.timestamp}
								waiting={item.waiting}
								target={waitingTarget}
								onedit={onwaiting && (() => onwaiting(item.key, 'edit'))}
								oncancel={onwaiting && (() => onwaiting(item.key, 'cancel'))}
								resentAt={item.resentAt}
								resendLabel={resendLabels?.get(item.key)}
								onretry={onwaiting && (() => onwaiting(item.key, 'retry'))}
							/>
						{:else if item.kind === 'threadMessage'}
							{#if messageLinks}<div id={item.entryAnchor === undefined ? undefined : `entry-${item.entryAnchor}`}><ThreadMessageCard message={item.message} viewing={viewingThread} links={messageLinks} highlighted={messageAnchor === item.message.id} /></div>{/if}
						{:else if item.kind === 'coordinatorNote'}
							<p class="truncate px-1 py-1 text-xs leading-5 text-(--chat-fg-muted)" title={`${item.label} · ${item.summary}`}>
								<span class="font-medium">{item.label}</span> · {item.summary}
							</p>
						{:else if item.kind === 'turn'}
							<AssistantTurn
								{adminCard}
								clean={before !== undefined}
								priorSteps={before ? stepCount(before) : 0}
								priorTarget={before && disclosureTarget(before, messageAnchor)}
								prior={before?.length ? priorRows : undefined}
								codeAnchors={codeAnchorsBefore.get(item.key) ?? EMPTY_CODE_ANCHORS}
								parts={item.parts}
							{answerHref}
								streaming={item.streaming === true}
								motion={agentTurnWorking(item, running) ? (waitingForUser ? 'waiting' : 'working') : completed && item.key === lastTurn?.key ? 'done' : 'idle'}
								{cwd}
								{workers}
								{workerHref}
								{scheduleName}
								{workerTitlesBefore}
								{onopentopic}
								{onopenboard}
								{threadCards}
								timestamp={item.timestamp}
								ended={item.ended}
								model={item.model}
								usage={item.usage}
								cacheMisses={clean ? [] : item.cacheMisses}
							/>
							{#snippet priorRows()}{#if before}{@render originals(before)}{/if}{/snippet}
						{:else if item.kind === 'report'}
							{@const worker = workers.find((entry) => entry.id === item.workerId)}
							<WorkerReport
								{item}
								href={reportHref?.(item.workerId)}
								taskId={worker?.taskId ?? undefined}
								workerTitle={worker?.title}
							/>
						{:else if item.kind === 'checkin'}
							<WorkerCheckIn {item} cards={threadCards} />
						{:else if item.kind === 'thread'}
							<ThreadNotice {item} cards={threadCards} />
						{:else if item.kind === 'reports'}
							<ReportsNotice {item} />
						{:else if item.kind === 'board'}
							<BoardNotice {item} cards={threadCards} />
						{:else if item.kind === 'cacheWarm'}
                            <details data-cache-warm class="relative ml-[2.4rem] text-xs text-(--chat-fg-subtle) sm:ml-[2.65rem]">
                                <summary class="w-fit cursor-pointer list-none rounded py-1 outline-offset-4 focus-visible:outline" title={cacheWarmDetail(item.stretch)}>{cacheWarmLabel(item.stretch)}</summary>
                                <p class="absolute z-20 mt-1 max-w-sm rounded-md border border-(--chat-border) bg-(--chat-bg) p-3 text-xs shadow-lg">{cacheWarmDetail(item.stretch)}</p>
                            </details>
						{:else if item.kind === 'compaction'}
							{@const extraction = item.entryId === undefined ? undefined : extractionFor?.(item.entryId)}
							<CompactionMarker
								{item}
								{extraction}
								{onopentopic}
								{onundo}
								undoError={extraction === undefined ? undefined : undoErrorFor?.(extraction.change.commit)}
							/>
						{:else}
							<TurnNotice {item} />
						{/if}
					{/snippet}

					{#if !clean && showsAgentActivityRow(waitingForUser, working, completed)}
						<div class="flex items-center gap-3 text-sm sm:gap-4 {((liveTurn && working) || (completed && lastTurn !== undefined)) ? 'sm:hidden' : ''}" data-agent-activity={completed ? 'done' : 'working'}>
							<AgentMascot state={completed ? 'done' : 'working'} />
							<span class="font-medium" class:shimmer-text={!completed}>{completed ? 'Done.' : 'Working…'}</span>
						</div>
					{/if}
					{@render cardsAtEnd()}
				</div>
			{/if}
			{#if admin?.backend.adminError}<button onclick={()=>admin?.backend.refreshAdminRequests()}>{admin.backend.adminError} Retry</button>{/if}
		</div>
	</div>

	<VerticalOverlayScrollbar {scroller} />
	{#if chapterSource && scroller}
		<ChapterNavigation bind:this={navigation} source={chapterSource} {scroller} bind:stick {items} earlier={canLoadEarlier} paging={loadingEarlier} load={onLoadEarlier}/>
	{/if}

	{#if !stick && items.length > 0}
		<button
			type="button"
			class="absolute bottom-3 left-1/2 grid size-9 -translate-x-1/2 place-items-center rounded-full border border-(--chat-border) shadow-(--chat-shadow) glass"
			onclick={follow}
			aria-label="Scroll to the bottom"
			title="Scroll to the bottom"
		>
			<ArrowDownIcon class="size-4" />
		</button>
	{/if}
</div>

{#if viewing && pages && admin}
	<ArtifactDialog artifact={pageArtifact(viewing, pages.projectId, pages.threadId)} version={viewing.version} client={admin.backend.client} bind:open={viewerOpen} />
{/if}

{#if onquote}
	<SelectionQuote scope={scroller} {onquote} />
{/if}

<style>
	.fade-top::after {
		content: '';
		position: absolute;
		inset: 0 0 auto;
		height: 12px;
		pointer-events: none;
		background: linear-gradient(var(--chat-bg), transparent);
	}
</style>
