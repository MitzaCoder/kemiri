<script lang="ts">
	import { tick, type Component } from 'svelte';
	import { DropdownMenu } from 'bits-ui';
	import BookOpenIcon from '@lucide/svelte/icons/book-open';
	import BookmarkIcon from '@lucide/svelte/icons/bookmark';
	import CheckIcon from '@lucide/svelte/icons/check';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import ClipboardListIcon from '@lucide/svelte/icons/clipboard-list';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import GitPullRequestIcon from '@lucide/svelte/icons/git-pull-request';
	import GlobeIcon from '@lucide/svelte/icons/globe';
	import InfoIcon from '@lucide/svelte/icons/info';
	import LayersIcon from '@lucide/svelte/icons/layers';
	import PaperclipIcon from '@lucide/svelte/icons/paperclip';
	import SparklesIcon from '@lucide/svelte/icons/sparkles';
	import { fittingPanelTabLayout, panelTabAfterKey, panelTabLayouts, type PanelTabLayout } from '#lib/panel-tabs.js';
	import { sidebarTabLabel, type SidebarTab } from '#lib/sidebar.js';

	let { tabs, selectedTab, labels, panelId, sheet, taskBadge, taskAttentionLabel, unreadAnswers, workingJobs, onselect }: {
		tabs: readonly SidebarTab[];
		selectedTab: SidebarTab;
		labels: Partial<Record<SidebarTab, string>>;
		panelId: string;
		sheet: boolean;
		taskBadge?: string;
		taskAttentionLabel?: string;
		unreadAnswers?: boolean;
		workingJobs: number;
		onselect: (tab: SidebarTab) => void;
	} = $props();

	const icons: Record<SidebarTab, Component> = {
		board: ClipboardListIcon, answers: BookmarkIcon, background: LayersIcon, browser: GlobeIcon, 'pull-requests': GitPullRequestIcon,
		info: InfoIcon, skills: SparklesIcon, artifacts: PaperclipIcon, memory: BookOpenIcon
	};
	let navigation: HTMLDivElement;
	let available = $state(0);
	let widths = $state<number[]>([]);
	function measureCandidate(node: HTMLElement, index: number) {
		const observer = new ResizeObserver(() => {
			const width = Math.ceil(node.getBoundingClientRect().width);
			if (widths[index] !== width) widths[index] = width;
		});
		observer.observe(node);
		return { destroy: () => observer.disconnect() };
	}
	const layouts = $derived(panelTabLayouts(tabs));
	const layout = $derived(fittingPanelTabLayout(layouts, widths, available));
	const moreSelected = $derived(layout.folded.includes(selectedTab));
	const selectedId = $derived(`${panelId}-${selectedTab}`);
	const firstReference = $derived(tabs.find(tab => tab === 'pull-requests' || tab === 'info' || tab === 'skills' || tab === 'artifacts' || tab === 'memory'));
	let trigger = $state<HTMLButtonElement | null>(null);

	function label(tab: SidebarTab): string { return sidebarTabLabel(tab, labels); }
	function spokenName(tab: SidebarTab): string {
		const name = tab === 'background' ? 'Background jobs' : label(tab);
		const signal = tab === 'board' ? taskAttentionLabel : tab === 'answers' && unreadAnswers ? 'unread' : tab === 'background' && workingJobs > 0 ? `${workingJobs} working` : undefined;
		return signal ? `${name}, ${signal}` : name;
	}

	const moreName = $derived([
		moreSelected ? spokenName(selectedTab) : undefined, 'More sections',
		layout.folded.includes('background') && selectedTab !== 'background' && workingJobs > 0 ? `Jobs, ${workingJobs} working` : undefined,
		layout.folded.includes('answers') && selectedTab !== 'answers' && unreadAnswers ? 'Answers, unread' : undefined
	].filter(Boolean).join(', '));

	export function focusSelected(): void {
		navigation?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
	}

	function navigateTabs(event: KeyboardEvent, from: SidebarTab): void {
		const next = panelTabAfterKey(layout.visible, from, event.key);
		if (!next) return;
		event.preventDefault();
		onselect(next);
		void tick().then(focusSelected);
	}

	// Keep focus on the selection when the first measurement or a resize moves it into or out of More.
	$effect.pre(() => {
		const visible = layout.visible;
		const folded = layout.folded;
		const foldedSelection = moreSelected;
		const focused = typeof document === 'undefined' ? null : document.activeElement;
		if (!navigation?.contains(focused)) return;
		const focusedTab = (focused as HTMLElement).dataset.panelTab as SidebarTab | undefined;
		const moreLosesSelection = focused === trigger && focused?.getAttribute('aria-selected') === 'true' && !foldedSelection;
		if ((focusedTab && !visible.includes(focusedTab)) || (focused === trigger && folded.length === 0) || moreLosesSelection) {
			void tick().then(focusSelected);
		}
	});
</script>

{#snippet badge(tab: SidebarTab)}
	{#if tab === 'board' && taskBadge}
		<span class="task-attention-count" aria-hidden="true">{taskBadge}</span>
	{:else if tab === 'answers' && unreadAnswers}
		<span class="answer-dot" aria-hidden="true"></span>
	{:else if tab === 'background' && workingJobs > 0}
		<span class="working-count" aria-hidden="true"><span></span>{workingJobs}</span>
	{/if}
{/snippet}

{#snippet moreContents(candidate: PanelTabLayout, selection?: SidebarTab)}
	{#if candidate.more === 'text'}
		<!-- Reserve the widest folded name so switching sections cannot move the other tabs or change the fit. -->
		<span class="more-label">
			{#each ['More', ...candidate.folded.map(label)] as name (name)}<span class="label-sizer" aria-hidden="true">{name}</span>{/each}
			<span>{selection ? label(selection) : 'More'}</span>
		</span>
		<ChevronDownIcon class="size-3 shrink-0" aria-hidden="true" />
	{:else}
		{@const Icon = selection ? icons[selection] : EllipsisIcon}
		<Icon class="size-4 shrink-0" aria-hidden="true" />
	{/if}
	{#each candidate.folded as tab}{@render badge(tab)}{/each}
{/snippet}

<div class="panel-navigation" class:sheet bind:this={navigation} bind:clientWidth={available}>
	<div class="panel-tab-list" class:compact={layout.compact} role="tablist" aria-label="Project panel views" aria-owns={moreSelected ? selectedId : undefined}>
		{#each layout.visible as tab, index (tab)}
			{#if index > 0 && tab === firstReference}
				<span class="reference-divider" aria-hidden="true"></span>
			{/if}
			<button type="button" class="panel-tab" role="tab" data-panel-tab={tab} id={`${panelId}-${tab}`}
				aria-controls={panelId} aria-selected={selectedTab === tab} tabindex={selectedTab === tab ? 0 : -1}
				aria-label={spokenName(tab)} title={spokenName(tab)} onclick={() => onselect(tab)} onkeydown={event => navigateTabs(event, tab)}>
				{label(tab)}{@render badge(tab)}
			</button>
		{/each}
	</div>
	{#if layout.folded.length}
		<DropdownMenu.Root>
			<DropdownMenu.Trigger bind:ref={trigger} id={moreSelected ? selectedId : `${panelId}-more`}>
				{#snippet child({ props })}
					<button {...props} class="panel-tab more" class:compact={layout.compact}
						role={moreSelected ? 'tab' : 'button'} aria-selected={moreSelected ? true : undefined}
						aria-controls={moreSelected ? [panelId, props['aria-controls']].filter(Boolean).join(' ') : props['aria-controls'] as string | undefined} aria-label={moreName} title={moreName}
						onkeydown={event => { if (moreSelected) navigateTabs(event, selectedTab); if (!event.defaultPrevented) (props.onkeydown as ((event: KeyboardEvent) => void) | undefined)?.(event); }}>
						{@render moreContents(layout, moreSelected ? selectedTab : undefined)}
					</button>
				{/snippet}
			</DropdownMenu.Trigger>
			<DropdownMenu.Portal>
				<DropdownMenu.Content align="end" sideOffset={4} aria-label="More project sections" class="z-[100] min-w-48 rounded-xl border border-(--chat-border) bg-(--chat-surface) p-1 shadow-xl">
					<DropdownMenu.RadioGroup value={selectedTab} onValueChange={value => onselect(value as SidebarTab)}>
						{#each layout.folded as tab (tab)}
							{@const Icon = icons[tab]}
							<DropdownMenu.RadioItem value={tab} aria-label={spokenName(tab)} class="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm outline-none data-highlighted:bg-(--chat-surface-2) {sheet ? 'min-h-11' : ''}">
								<Icon class="size-4 shrink-0 text-(--chat-fg-muted)" aria-hidden="true" />
								<span class="flex-1">{label(tab)}</span>{@render badge(tab)}
								<span class="size-4 shrink-0 text-(--accent-2)">{#if selectedTab === tab}<CheckIcon class="size-4" />{/if}</span>
							</DropdownMenu.RadioItem>
						{/each}
					</DropdownMenu.RadioGroup>
				</DropdownMenu.Content>
			</DropdownMenu.Portal>
		</DropdownMenu.Root>
	{/if}
	<div class="tab-measurements" aria-hidden="true">
		{#each layouts as candidate, index}
			<div class="panel-tab-list" class:compact={candidate.compact} class:expanded-fit={candidate.folded.length === 0 && firstReference !== undefined} use:measureCandidate={index}>
				{#each candidate.visible as tab, tabIndex}
					{#if tabIndex > 0 && tab === firstReference}
						<span class="reference-divider"></span>
					{/if}
					<span class="panel-tab">{label(tab)}{@render badge(tab)}</span>
				{/each}
				{#if candidate.folded.length}<span class="panel-tab more">{@render moreContents(candidate)}</span>{/if}
			</div>
		{/each}
	</div>
</div>

<style>
	.panel-navigation { display: flex; flex: 1; min-width: 0; align-self: stretch; position: relative; gap: 2px; }
	.panel-tab-list { display: flex; align-items: stretch; gap: 2px; flex: none; }
	.panel-tab {
		display: inline-flex; align-items: center; justify-content: center; flex: none; gap: 4px;
		padding-inline: 7px; min-height: 32px; white-space: nowrap;
		font-size: 0.875rem; font-weight: 600; color: var(--chat-fg-muted);
		border-bottom: 2px solid transparent; background: transparent;
	}
	.sheet .panel-tab { min-height: 44px; }
	.compact .panel-tab, .panel-tab.compact { padding-inline: 3px; }
	.panel-tab:hover, .panel-tab[aria-selected='true'] { color: var(--chat-fg); }
	.panel-tab[aria-selected='true'] { border-bottom-color: var(--accent-2); }
	:global([data-theme='neutral']) .panel-tab[aria-selected='true'] { border-bottom-color: var(--chat-fg); }
	.panel-tab:focus-visible { outline-offset: -3px; }
	.more { min-width: 30px; }
	.more-label { display: inline-grid; }
	.more-label > span { grid-area: 1 / 1; }
	.label-sizer { visibility: hidden; }
	.reference-divider { align-self: center; height: 1.25rem; width: 1px; background: var(--chat-border); margin-inline: 3px; }
	.answer-dot { width: 6px; height: 6px; flex: none; border-radius: 50%; background: var(--accent-2); }
	.working-count { display: inline-flex; align-items: center; gap: 3px; color: var(--chat-fg-muted); font-size: 0.6875rem; font-weight: 600; }
	.working-count > span { border: 1px solid currentColor; width: 7px; height: 7px; border-radius: 50%; }
	.tab-measurements { position: absolute; width: 0; height: 0; overflow: hidden; visibility: hidden; pointer-events: none; }
	.tab-measurements .panel-tab-list { width: max-content; }
	/* Reference tabs unfold only at the expanded-width fit, not merely when a docked row happens to squeeze them in. */
	.tab-measurements .expanded-fit { min-width: 35.5rem; }
</style>
