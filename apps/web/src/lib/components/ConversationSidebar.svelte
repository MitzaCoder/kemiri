<script lang="ts">
	import LaterNotice from './LaterNotice.svelte';
	import Maximize2Icon from '@lucide/svelte/icons/maximize-2';
	import Minimize2Icon from '@lucide/svelte/icons/minimize-2';
	import XIcon from '@lucide/svelte/icons/x';
	import { onMount, type Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import {
		DEFAULT_SIDEBAR_WIDTH,
		SIDEBAR_DOCKED_QUERY,
		MIN_SIDEBAR_WIDTH,
		clampSidebarWidth,
		loadSidebarState,
		maxSidebarWidth,
		persistedSidebarOpen,
		resolveSidebarTab,
		restoreSidebarOpen,
		saveSidebarState,
		sidebarTabLabel,
		sidebarWidthAfterKey,
		sidebarWidthFromPointer,
		type SidebarTab
	} from '#lib/sidebar.js';

	/**
	 * The chat's right sidebar: one panel for the project's board, one for main's background jobs, one for the
	 * conversation's context, one for its memory. Its left edge drags, remembers its width in this browser, and
	 * expands to fill the chat area; below 72rem it is a full-screen sheet instead,
	 * with no resize and no expand.
	 *
	 * Project chat supplies its panel navigation here. Worker transcripts still switch panels from their own header.
	 */
	let {
		open = $bindable(false),
		shown = true,
		inlinePhoneTab = false,
		tab = $bindable<SidebarTab>('info'),
		expanded = $bindable(false),
		tabs,
		labels = {},
		label,
		preferredTab,
		panelTabs,
		restoreFocus,
		answersPanel,
		pullRequestsPanel,
		infoPanel,
		skillsPanel,
		artifactsPanel,
		boardPanel,
		backgroundPanel,
		browserPanel,
		modernBrowser = false,
		memoryPanel
	}: {
		open?: boolean;
		/** A hidden warm conversation keeps its sidebar state but cannot show a portalled phone sheet. */
		shown?: boolean;
		inlinePhoneTab?: boolean;
		tab?: SidebarTab;
		expanded?: boolean;
		/** The tabs this backend offers; the caller renders no sidebar when it is empty. */
		tabs: readonly SidebarTab[];
		/** Tab names that differ from the usual ones. */
		labels?: Partial<Record<SidebarTab, string>>;
		/** What the sidebar belongs to, for the aside's label; the panel heading names the sheet. */
		label: string;
		/** A URL-linked panel takes priority over the restored tab. */
		preferredTab?: SidebarTab;
		panelTabs?: Snippet<[boolean, string]>;
		restoreFocus?: () => void;
		answersPanel?: Snippet;
		pullRequestsPanel?: Snippet;
		/** The board's body; told whether the sidebar is full width (expanded, or the sheet), where the board fits. */
		boardPanel?: Snippet<[boolean]>;
		backgroundPanel?: Snippet;
		/** The shared browser: the live page of an agent's tab and the site rules. */
		browserPanel?: Snippet;
		modernBrowser?: boolean;
		infoPanel?: Snippet;
		skillsPanel?: Snippet;
		artifactsPanel?: Snippet;
		memoryPanel?: Snippet;
	} = $props();

	const instanceId = $props.id();
	const panelId = instanceId + '-panel';
	const headingId = panelId + '-heading';
	/** Wide enough for a sidebar beside the chat: below it the same state is a sheet. */
	const wide = new MediaQuery(SIDEBAR_DOCKED_QUERY);
	/** The width the user chose, kept as chosen so a narrow window does not overwrite it. */
	let width = $state(DEFAULT_SIDEBAR_WIDTH);
	const browsing = $derived(tab === 'browser' && modernBrowser);
	let browserWidth = $state(560);
	function resize(next: number) {
		if (!browsing) { width = next; return; }
		browserWidth = Math.max(360, next);
		try { localStorage.setItem('browser-panel-width', String(browserWidth)); } catch { /* storage disabled */ }
	}
	let viewportWidth = $state(0);
	let dragging = $state(false);
	let hydrating = $state(true);
	/** What the desktop sidebar should restore on the next wide load, kept while a phone only has a sheet. */
	let desktopOpen = $state(false);
	const maxWidth = $derived(viewportWidth > 0 ? maxSidebarWidth(viewportWidth) : DEFAULT_SIDEBAR_WIDTH * 2);
	/** What is drawn: the chosen width, kept inside this window's bounds. */
	const drawnWidth = $derived(clampSidebarWidth(browsing ? browserWidth : width, viewportWidth > 0 ? viewportWidth : maxWidth));
	const body = $derived(
		tab === 'pull-requests' ? pullRequestsPanel : tab === 'answers' ? answersPanel : tab === 'background' ? backgroundPanel : tab === 'browser' ? browserPanel : tab === 'info' ? infoPanel : tab === 'skills' ? skillsPanel : tab === 'artifacts' ? artifactsPanel : memoryPanel
	);

	onMount(() => {
		viewportWidth = window.innerWidth;
		try { browserWidth = Math.max(360, Number(localStorage.getItem('browser-panel-width')) || 560); } catch { /* storage disabled */ }
		const stored = loadSidebarState();
		width = clampSidebarWidth(stored.width, window.innerWidth);
		const resolved = resolveSidebarTab(preferredTab ?? stored.tab, tabs);
		if (resolved !== undefined) tab = resolved;
		desktopOpen = stored.open;
		// Below 72rem the same state is a sheet, which never opens itself: the user taps for it.
		if (restoreSidebarOpen(stored.open, wide.current)) open = true;
		hydrating = false;
	});

	// A narrower window may leave no room for the width the user chose; `drawnWidth` shrinks it without forgetting it.
	$effect(() => {
		const measure = (): void => {
			viewportWidth = window.innerWidth;
		};
		window.addEventListener('resize', measure);
		return () => window.removeEventListener('resize', measure);
	});

	// Width, open state and tab are per browser. The sheet's own open state is not the stored one.
	$effect(() => {
		if (hydrating || !wide.current) return;
		desktopOpen = open;
	});

	$effect(() => {
		if (hydrating) return;
		saveSidebarState({ width, open: persistedSidebarOpen(open, wide.current, desktopOpen), tab });
	});

	// A tab that a backend lost cannot stay selected.
	$effect(() => {
		const resolved = resolveSidebarTab(tab, tabs);
		if (resolved !== undefined && resolved !== tab) tab = resolved;
	});

	// Desktop has no dialog focus scope: closing returns keyboard users to the header toggle.
	let headerTrigger: HTMLElement | undefined;
	$effect(() => {
		if (restoreFocus || !open || !tabs.includes(tab)) return;
		const focused = document.activeElement;
		if (focused instanceof HTMLElement && focused.closest('header')) headerTrigger = focused;
	});

	function close(): void {
		open = false;
		expanded = false;
		if (wide.current) {
			if (restoreFocus) restoreFocus(); else headerTrigger?.focus();
		}
	}

	function startResize(event: PointerEvent): void {
		if (event.button !== 0 || expanded) return;
		event.preventDefault();
		dragging = true;
		try {
			(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		} catch {
			// A pointer the browser no longer tracks: the drag still follows the moves that arrive.
		}
	}

	function stopResize(event: PointerEvent): void {
		if (!dragging) return;
		dragging = false;
		const handle = event.currentTarget as HTMLElement;
		try {
			if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
		} catch {
			// The capture was never taken.
		}
	}

	function resizeTo(event: PointerEvent): void {
		if (!dragging) return;
		resize(sidebarWidthFromPointer(event.clientX, window.innerWidth));
	}

	function resizeByKey(event: KeyboardEvent): void {
		if (expanded) return;
		const next = sidebarWidthAfterKey(browsing ? drawnWidth : width, event.key, window.innerWidth, {
			step: event.shiftKey ? 64 : undefined
		});
		if (next === undefined) return;
		event.preventDefault();
		resize(next);
	}

	function resetWidth(): void {
		resize(browsing ? 560 : DEFAULT_SIDEBAR_WIDTH);
	}
</script>

{#snippet panelControls(sheet: boolean)}
	{#if !sheet}
		<Button variant="ghost" size="icon-sm" onclick={() => (expanded = !expanded)}
			aria-label={expanded ? 'Collapse the sidebar' : 'Expand the sidebar'}
			title={expanded ? 'Collapse' : 'Expand'} aria-pressed={expanded}>
			{#if expanded}<Minimize2Icon />{:else}<Maximize2Icon />{/if}
		</Button>
	{/if}
	<Button variant="ghost" size="icon-sm" class={sheet && panelTabs ? 'size-11' : undefined} onclick={close} aria-label="Close the sidebar" title="Close">
		<XIcon />
	</Button>
{/snippet}

{#snippet panel(sheet: boolean)}
	<div class="flex min-h-0 flex-1 flex-col">
		{#if panelTabs}
			<header class="project-topbar project-panel-nav" aria-label={label}
				style:display={browsing && sheet ? 'none' : undefined}
				style:height={browsing ? '44px' : undefined}>
				{@render panelTabs(sheet, panelId)}
				<div class="flex shrink-0 items-center gap-1 border-l border-(--chat-border) pl-1">
					{@render panelControls(sheet)}
				</div>
			</header>
			{#if sheet}
				<Dialog.Title id={headingId} class="sr-only">{sidebarTabLabel(tab, labels)}</Dialog.Title>
				<Dialog.Description class="sr-only">Switch project views or close the panel to return to chat.</Dialog.Description>
			{:else}
				<h2 id={headingId} class="sr-only">{sidebarTabLabel(tab, labels)}</h2>
			{/if}
		{:else}
			<div class="flex shrink-0 items-center gap-1 border-b border-(--chat-border) px-2 py-1.5">
				<div class="mx-auto flex w-full max-w-3xl items-center gap-1">
					{#if sheet}
						<Dialog.Title id={headingId} class="min-w-0 flex-1 truncate px-2 text-sm font-semibold">
							{sidebarTabLabel(tab, labels)}
						</Dialog.Title>
					{:else}
						<h2 id={headingId} class="min-w-0 flex-1 truncate px-2 text-sm font-semibold">
							{sidebarTabLabel(tab, labels)}
						</h2>
					{/if}
					{@render panelControls(sheet)}
				</div>
			</div>
		{/if}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (Project tabs need a focusable tabpanel; worker regions have no tabindex.) -->
		<div id={panelId} role={panelTabs ? 'tabpanel' : 'region'} aria-labelledby={panelTabs ? `${panelId}-${tab}` : headingId} tabindex={panelTabs ? 0 : undefined}
			class="flex min-h-0 flex-1 flex-col overflow-hidden">
			{#if tab === 'board'}
				{@render boardPanel?.(sheet || expanded)}
			{:else if body !== undefined}
				{@render body()}
			{/if}
		</div>
	</div>
{/snippet}

{#if wide.current}
	{#if open}
		<aside
			class="relative flex shrink-0 flex-col border-l border-(--chat-border) bg-(--chat-surface)/25 transition-[width] duration-300 ease-out motion-reduce:transition-none"
			class:transition-none={dragging}
			style:width={expanded ? '100%' : `${drawnWidth}px`}
			aria-label={label}
		>
			{#if !expanded}
				<div
					role="slider"
					aria-orientation="vertical"
					aria-label="Resize the sidebar"
					aria-valuenow={drawnWidth}
					aria-valuetext={`${drawnWidth} pixels`}
					aria-valuemin={MIN_SIDEBAR_WIDTH}
					aria-valuemax={maxWidth}
					aria-controls={panelId}
					tabindex="0"
					class="absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize touch-none rounded-full bg-transparent transition-colors hover:bg-(--accent-2)/40 focus-visible:bg-(--accent-2)/40 {dragging
						? 'bg-(--accent-2)/60'
						: ''}"
					onpointerdown={startResize}
					onpointermove={resizeTo}
					onpointerup={stopResize}
					onpointercancel={stopResize}
					ondblclick={resetWidth}
					onkeydown={resizeByKey}
				></div>
			{/if}
			{@render panel(false)}
		</aside>
	{/if}
{:else if inlinePhoneTab}
	{#if shown && open}
		<div role="tabpanel" aria-label={sidebarTabLabel(tab, labels)} class="absolute inset-x-0 bottom-0 z-10 flex min-h-0 flex-col overflow-hidden bg-(--chat-bg) pb-[env(safe-area-inset-bottom)]" style:top="var(--phone-bar-height)">
			{#if tab === 'board'}{@render boardPanel?.(true)}{:else}{@render answersPanel?.()}{/if}
		</div>
	{/if}
{:else if shown}
	<Dialog.Root bind:open>
		<Dialog.Content
			showCloseButton={false}
			onEscapeKeydown={event => { if (browsing) event.preventDefault(); }}
			onCloseAutoFocus={restoreFocus ? event => { event.preventDefault(); restoreFocus?.(); } : undefined}
			class="inset-0 top-0 left-0 flex h-dvh max-h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 pb-[env(safe-area-inset-bottom)] sm:max-w-none {panelTabs ? '' : 'pt-[env(safe-area-inset-top)]'}"
		>
			<LaterNotice inDialog />
			{@render panel(true)}
		</Dialog.Content>
	</Dialog.Root>
{/if}
