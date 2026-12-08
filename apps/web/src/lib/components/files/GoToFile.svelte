<script lang="ts">
	import { tick } from 'svelte';
	import type { HarnessClient } from '@kemiri/client';
	import { MAX_FILE_SEARCH_RESULTS, type CodeRoot, type FileFindEntry } from '@kemiri/protocol';
	import Search from '@lucide/svelte/icons/search';
	import Folder from '@lucide/svelte/icons/folder';
	import File from '@lucide/svelte/icons/file';
	import X from '@lucide/svelte/icons/x';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { highlightPathPart, isHiddenFilePath, isQuickOpenShortcut, parseQuickOpenQuery, quickOpenKeyAction } from '#lib/code/quick-open.js';

	let { open = $bindable(false), client, projectId, root, sourceName, quickOpenEnabled, showHidden, recentPaths, onselect, restoreFocus }: {
		open?: boolean; client: HarnessClient; projectId: string; root: CodeRoot; sourceName: string;
		quickOpenEnabled: boolean; showHidden: boolean; recentPaths: readonly string[];
		onselect: (entry: FileFindEntry, line?: number) => void; restoreFocus: () => void;
	} = $props();
	let input = $state<HTMLInputElement>();
	let query = $state('');
	let entries = $state.raw<FileFindEntry[]>([]);
	let selectedIndex = $state(-1);
	let pending = $state(false);
	let problem = $state('');
	let truncated = $state(false);
	let indexedCount = $state<number>();
	const parsed = $derived(parseQuickOpenQuery(query));
	const componentId = $props.id();
	const listId = `${componentId}-results`;
	const recentSet = $derived(new Set(recentPaths));

	function focus() { input?.focus(); }
	$effect(() => {
		if (!open) { query = ''; return; }
		const text = parsed.query, requestedRoot = root, enabled = quickOpenEnabled, hidden = showHidden;
		const recent = [...recentPaths];
		entries = []; selectedIndex = -1; problem = ''; truncated = false; indexedCount = undefined; pending = true;
		let stale = false;
		function show(matches: FileFindEntry[], count?: number, cut = false) {
			if (stale) return;
			entries = matches; selectedIndex = matches.length ? 0 : -1; indexedCount = count; truncated = cut; pending = false;
		}
		function failed() { if (!stale) { problem = 'Could not search this source.'; pending = false; } }
		if (enabled) {
			void client.findFiles(projectId, requestedRoot, text, { showHidden: hidden, recentPaths: recent }).then(reply => {
				if (!reply.cancelled) show(reply.entries, reply.indexedCount, reply.truncated);
				else if (!stale) pending = false;
			}, failed);
			return () => { stale = true; };
		}
		if (!text) {
			show(recent.filter(path => hidden || !isHiddenFilePath(path)).map(path => ({ path, kind: 'file', ranges: [] })));
			return;
		}
		// Older backends' slower search is kept behind the existing short typing delay.
		const wait = setTimeout(() => void client.searchFiles(projectId, requestedRoot, text).then(({ paths }) => {
			show(paths.map(path => ({ path, kind: 'file', ranges: [] })), undefined, paths.length >= MAX_FILE_SEARCH_RESULTS);
		}, failed), 145);
		return () => { stale = true; clearTimeout(wait); };
	});

	function choose(entry: FileFindEntry) {
		const line = entry.kind === 'file' ? parsed.line : undefined;
		open = false;
		onselect(entry, line);
	}
	function shortcut(event: KeyboardEvent) {
		if (!isQuickOpenShortcut(event)) return;
		event.preventDefault(); event.stopPropagation(); focus(); input?.select();
	}
	function key(event: KeyboardEvent) {
		if (event.isComposing) return;
		const action = quickOpenKeyAction(event.key, selectedIndex, entries.length);
		if (!action) return;
		event.preventDefault(); event.stopPropagation();
		if (action.kind === 'close') open = false;
		else if (action.kind === 'select') choose(entries[action.index]!);
		else {
			selectedIndex = action.index;
			void tick().then(() => document.getElementById(`${listId}-${selectedIndex}`)?.scrollIntoView({ block: 'nearest' }));
		}
	}
</script>

{#snippet highlighted(parts: ReturnType<typeof highlightPathPart>)}
	{#each parts as part}{#if part.matched}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}
{/snippet}

<Dialog.Root bind:open>
	<Dialog.Content data-quick-open onkeydowncapture={shortcut} showCloseButton={false} overlayClass="z-[69] bg-black/35 supports-backdrop-filter:backdrop-blur-none"
		class="z-[70] top-[10dvh] flex max-h-[min(74dvh,40rem)] w-[calc(100%_-_2rem)] max-w-[38rem] translate-y-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[38rem] max-sm:inset-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:rounded-none max-sm:ring-0 motion-reduce:animate-none"
		onOpenAutoFocus={event => { event.preventDefault(); void tick().then(focus); }}
		onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}
		onEscapeKeydown={event => { event.preventDefault(); open = false; }}>
		<div class="palette-header">
			<div class="palette-title"><Dialog.Title class="text-sm font-semibold">Go to file</Dialog.Title><button class="palette-close" aria-label="Close Go to file" onclick={() => open = false}><X size={20}/></button></div>
			<div class="search-field">
				<Search size={19} aria-hidden="true" />
				<label class="sr-only" for={`${listId}-input`}>Go to file</label>
				<input id={`${listId}-input`} bind:this={input} bind:value={query} role="combobox" aria-expanded={open} aria-autocomplete="list"
					aria-controls={listId} aria-activedescendant={selectedIndex >= 0 ? `${listId}-${selectedIndex}` : undefined}
					aria-keyshortcuts="Control+P Meta+P" placeholder={quickOpenEnabled ? 'Find files or folders…' : 'Find files…'} autocomplete="off" maxlength="256" onkeydown={key} />
				{#if query}<button class="clear-query" aria-label="Clear search" onclick={() => { query = ''; focus(); }}><X size={16}/></button>{:else}<kbd>Ctrl P</kbd>{/if}
			</div>
			<Dialog.Description class="palette-context"><span class="truncate" title={sourceName}>{sourceName}</span>{#if parsed.line}<span class="line-hint">Opens at line {parsed.line}</span>{:else if !quickOpenEnabled}<span>Files only · older backend</span>{:else if showHidden}<span>Including hidden</span>{/if}</Dialog.Description>
		</div>
		<div class="results-scroll">
			{#if !parsed.query && entries.length}<p class="section-label">Recently opened</p>{/if}
			{#if pending || problem || !entries.length}<p class="list-note" role="status">{pending ? 'Searching…' : problem || (parsed.query ? 'No matches in this source.' : 'No recent files in this source yet.')}</p>{/if}
			<div id={listId} role="listbox" aria-label={parsed.query ? 'Matching files and folders' : 'Recently opened files'}>
				{#each entries as entry, index (entry.path)}
					{@const nameStart = entry.path.lastIndexOf('/') + 1}
					<!-- svelte-ignore a11y_click_events_have_key_events (the combobox owns the keyboard) -->
					<div id={`${listId}-${index}`} role="option" tabindex="-1" aria-selected={selectedIndex === index} class="result-row"
						onmousedown={event => event.preventDefault()} onclick={() => choose(entry)}>
						{#if entry.kind === 'dir'}<Folder size={17} aria-hidden="true" />{:else}<File size={17} aria-hidden="true" />{/if}
						<div class="result-path" title={entry.path}>
							<strong>{@render highlighted(highlightPathPart(entry.path, entry.ranges, nameStart))}</strong>
							{#if nameStart}<small>{@render highlighted(highlightPathPart(entry.path, entry.ranges, 0, nameStart - 1))}</small>{/if}
						</div>
						{#if entry.kind === 'dir'}<span class="result-kind">Folder</span>{:else if parsed.query && recentSet.has(entry.path)}<span class="result-kind">Recent</span>{/if}
					</div>
				{/each}
			</div>
		</div>
		{#if truncated}<p class="truncation-note" role="status">Results may be incomplete. Type more letters to narrow the search.</p>{/if}
		<footer class="palette-footer"><span><kbd>↑</kbd> <kbd>↓</kbd> move · <kbd>Enter</kbd> open · <kbd>Esc</kbd> close</span>{#if indexedCount !== undefined}<span>{indexedCount.toLocaleString()} entries</span>{/if}</footer>
	</Dialog.Content>
</Dialog.Root>

<style>
	.palette-header { background:var(--chat-surface); padding:8px 14px 9px; border-bottom:1px solid var(--chat-border); }
	.palette-title { display:flex; align-items:center; justify-content:space-between; gap:8px; }
	.palette-close,.clear-query { display:grid; place-items:center; flex:none; min-width:32px; min-height:32px; border-radius:6px; color:var(--chat-fg-muted); }
	.palette-close:hover,.clear-query:hover { background:var(--chat-surface-2); }
	.search-field { display:flex; align-items:center; gap:9px; min-width:0; margin-top:4px; min-height:44px; padding:3px 8px 3px 11px; border:1px solid var(--chat-border); border-radius:8px; background:var(--chat-bg); color:var(--chat-fg-muted); }
	.search-field:focus-within { border-color:var(--accent-2); box-shadow:0 0 0 1px var(--accent-2); }
	.search-field input { flex:1; width:0; min-width:0; outline:none; font-size:16px; color:var(--chat-fg); background:transparent; }
	.palette-header :global(.palette-context) { display:flex; gap:10px; justify-content:space-between; align-items:center; margin:7px 1px 0; font-size:12px; color:var(--chat-fg-muted); }
	.line-hint { color:var(--chat-fg); flex:none; }
	.results-scroll { min-height:0; overflow-y:auto; overscroll-behavior:contain; background:var(--chat-bg); }
	.result-row { display:flex; align-items:center; gap:10px; cursor:pointer; min-width:0; min-height:47px; padding:6px 16px; border-bottom:1px solid var(--chat-border); }
	.result-row:hover,.result-row[aria-selected='true'] { background:var(--chat-surface-2); }
	.result-row[aria-selected='true'] { box-shadow:inset 3px 0 var(--accent-2); }
	.result-row :global(svg) { flex:none; color:var(--chat-fg-muted); }
	.result-path { min-width:0; flex:1; display:flex; flex-direction:column; font-family:var(--font-mono); line-height:1.4; }
	.result-path strong,.result-path small { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
	.result-path strong { font-size:14px; font-weight:700; }
	.result-path small { color:var(--chat-fg-muted); font-size:12px; }
	mark { background:color-mix(in srgb,var(--accent-2) 30%,transparent); color:var(--chat-fg); border-radius:2px; }
	.result-kind { flex:none; padding:2px 6px; border:1px solid var(--chat-border); border-radius:5px; font-size:11px; color:var(--chat-fg-muted); }
	.section-label { padding:8px 16px 4px; color:var(--chat-fg-muted); font-size:11px; text-transform:uppercase; letter-spacing:.06em; font-weight:600; }
	.list-note { color:var(--chat-fg-muted); padding:14px 16px; font-size:13px; }
	.truncation-note { flex:none; padding:6px 14px; border-top:1px solid var(--chat-border); color:var(--chat-fg-muted); font-size:12px; }
	.palette-footer { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:8px 14px; border-top:1px solid var(--chat-border); background:var(--chat-surface); color:var(--chat-fg-muted); font-size:11px; }
	kbd { font:11px var(--font-mono); border:1px solid var(--chat-border); border-radius:4px; padding:1px 4px; white-space:nowrap; }
	@media(max-width:640px) { .palette-header { padding-top:max(6px,env(safe-area-inset-top)); } .palette-close,.clear-query { min-width:44px; min-height:44px; } .search-field { min-height:48px; } .result-row { min-height:54px; padding-inline:14px; } .results-scroll { flex:1; } .palette-footer { padding-bottom:max(10px,env(safe-area-inset-bottom)); } .palette-footer>span:first-child,.search-field kbd { display:none; } }
</style>
