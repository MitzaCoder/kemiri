<script lang="ts">
	import CodeTabs from './CodeTabs.svelte';
	import { useCodeTabNavigation } from '#lib/code/code-tab-navigation.svelte.js';
	import { beforeNavigate, goto } from '$app/navigation';
	import { useCodeChips, hiddenCodePath } from '#lib/code/code-chips.js';
	import { loadCodeComparison, loadEditableCode } from '#lib/code/load-viewer.js';
	import { beginFileSave, canEditFile, changeFileEdit, finishFileSave, guardFileNavigation, hasUnfinishedFileEdit, openFileEdit, useDiskVersion, type FileEdit } from '#lib/code/file-edit.js';
	import { untrack } from 'svelte';
	import { useCodeResume, initialResume, resumeScroll } from '#lib/code/code-resume-context.js';
	import Search from '@lucide/svelte/icons/search';
	import { folderAncestors, captureQuickOpen, loadRecentFiles, recentFilesKey, rememberRecentFile, saveRecentFiles } from '#lib/code/quick-open.js';
	import { codeLinkSuffixMatches } from '#lib/code/link-fallback.js';
	import { MediaQuery } from 'svelte/reactivity';
	import { diffLines } from 'diff';
	import type { CodeRoot, CodeSource, CodeSourcesListResponse, FileFindEntry } from '@kemiri/protocol';
	import { formatCodeReference } from '@kemiri/protocol';
	import { ClientError, type HarnessClient } from '@kemiri/client';
	import X from '@lucide/svelte/icons/x';
	import { focusCodeView } from '#lib/code/code-chat.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { codeRootKey, type FileLocation } from '#lib/code/file-location.js';
	import { fileReadState, folderKey, parentFolder, treeRows, revealFileAncestors, fileTreeVisibility, fileTreeNote, type RootChoice, type FileListing, type FileTreeRow, type ReadFile } from '#lib/code/files-view.js';
	import { codeLanguageForPath } from '#lib/code/languages.js';
	import { formatBytes } from '#lib/artifacts.js';
	import { copyText } from '#lib/clipboard.js';
	import GoToFile from './GoToFile.svelte';
	import FileTree from './FileTree.svelte';
	import CheckoutText from './CheckoutText.svelte';
	import PhoneCodeHeader from './PhoneCodeHeader.svelte';
	import { sourcePresentation, type SourceTask } from '#lib/code/source-presentation.js';
	import type { CodeViewAction } from '#lib/code/phone-code-actions.js';
	import CodeSourcePicker from './CodeSourcePicker.svelte';
	import TourSteps from './TourSteps.svelte';
	import TourExplanation from './TourExplanation.svelte';
	import TourSavedQuote from './TourSavedQuote.svelte';
	import { tourNeighbor, type TourPosition, type TourComparison } from '#lib/code/code-tour.js';
	import type { CodeTour } from '@kemiri/protocol';

	let { railOnly=false, tour, tourComparison, tourPosition, onTourStep, file, client, backendId, projectId, projectName, roots, taskId, threadId, changesHref, autofocusSearch = false, onselect, onclose, onquote, onworking, writesEnabled, ontellagent, quickOpenEnabled = false, sourcesEnabled = false, source, catalog, sourceLoading = false, sourceError, refreshSources = () => {}, onSource = () => {}, sourceFactsSupported = false, sourceTasks = [], oncleanup, rememberedExpanded, onExpansionChange, fallbackNote, onMissing }: {
		railOnly?:boolean; tour?: CodeTour; tourComparison?: TourComparison; tourPosition?: TourPosition; onTourStep?: (id: string) => void;
		rememberedExpanded?: ReadonlySet<string>; onExpansionChange?: (folders: ReadonlySet<string>) => void;
		fallbackNote?: string; onMissing?: () => void;
		quickOpenEnabled?: boolean; sourcesEnabled?: boolean; sourceFactsSupported?: boolean; sourceTasks?: readonly SourceTask[]; oncleanup?: () => void; source?: CodeSource; catalog?: CodeSourcesListResponse; sourceLoading?: boolean; sourceError?: string; refreshSources?: () => void; onSource?: (source: CodeSource, root?: CodeRoot) => void;
		file: FileLocation; client: HarnessClient; backendId: string; projectId: string; projectName: string; roots: RootChoice[];
		taskId?: string; threadId?: string; changesHref?: string; autofocusSearch?: boolean; onselect: (file: FileLocation, kept?: boolean, replace?: boolean) => void;
		onclose: () => void; onworking?: () => void; writesEnabled: boolean; ontellagent: (path: string) => void; onquote?: (quote: string) => void;
	} = $props();
	const phone = new MediaQuery('(max-width: 640px)');
	let detailsOpen = $state(false);
	let searchOpen = $state(false);
	let phoneActions = $state<CodeViewAction[]>([]);
	let searchOpener: HTMLElement | undefined;
	let searchButton = $state<HTMLButtonElement | null>(null);
	let revealedFolder = $state<string>();
	const recentKey = untrack(() => recentFilesKey(backendId, projectId, file.root));
	let recentPaths = $state.raw(loadRecentFiles(recentKey));
	let closeButton = $state<HTMLButtonElement | null>(null);
	const resume = useCodeResume();
	const codeTabs=useCodeTabNavigation();
	const tabGroup=$derived(codeTabs?.group);
	const showRail=$derived(railOnly||!codeTabs||codeTabs.rail==='files'||phone.current);
	const treeSlot = untrack(() => `files-tree:${codeRootKey(file.root)}`);
	const savedTree = initialResume<{expanded:string[]; directory:string; path:string} | undefined>(resume, treeSlot, undefined);
	const scrollRail = resumeScroll(resume, `${treeSlot}:scroll`);
	let showHidden = $state(initialResume(resume, 'show-hidden', false));
	let expanded = $state.raw(new Set<string>(Array.isArray(savedTree?.expanded) ? savedTree.expanded : untrack(() => rememberedExpanded)));
	$effect(() => { onExpansionChange?.(expanded); });
	let listings = $state.raw(new Map<string, FileListing>());
	let folderProblems = $state.raw(new Set<string>());
	const requests = new Map<string, Promise<void>>();
	let firstReveal = true;
	let expandedForPath = $state(savedTree?.path ?? '');
	let directory = $state(untrack(() => file.path ? parentFolder(file.path) : savedTree?.directory ?? ''));
	$effect(() => { resume?.set('show-hidden', showHidden); resume?.set(treeSlot, {expanded:[...expanded].slice(-200), directory, path:expandedForPath}); });
	let revealedPath = $state<string>();
	let result = $state.raw<ReadFile>();
	let resultPath = $state<string>();
	let readError = $state('');
	let missingFile = $state(false);
	let suffixMatches = $state<ReturnType<typeof codeLinkSuffixMatches>>();
	let openedSuffixPath = $state<string>();
	let copyStatus = $state('');
	let edit = $state.raw<FileEdit>();
	let saved = $state(false);
	let draftError = $state('');
	const filePath = $derived(file.path);
	let retry = $state(0);
	const root = $derived(file.root);
	const rootKey = $derived(codeRootKey(root));
	const currentListing = $derived(listings.get(folderKey(root, phone.current ? directory : '', showHidden)));
	const folderError = $derived(folderProblems.has(folderKey(root, phone.current ? directory : '', showHidden)));
	const rows = $derived(treeRows(phone.current ? directory : '', path => listings.get(folderKey(root, path, showHidden)), phone.current ? new Set() : expanded));
	const truncated = $derived(currentListing?.truncated || rows.some(row => expanded.has(row.path) && listings.get(folderKey(root, row.path, showHidden))?.truncated));
	const preview = $derived(result && resultPath === file.path ? fileReadState(result) : undefined);
	const previousHash = $derived(tabGroup?.tabs.find(tab=>tab.id===tabGroup?.activeTab)?.lastSeenContentHash);
	const changedSinceOpened = $derived(!!previousHash && preview?.kind==='text' && previousHash!==preview.hash); 
	const treeVisibility = $derived(filePath ? fileTreeVisibility(filePath, path => listings.get(folderKey(root, path, showHidden))) : 'unknown');
	const treeNote = $derived(filePath ? fileTreeNote(treeVisibility, !!preview, missingFile, showHidden) : '');
	const tourMatch = $derived(tourPosition ? tourComparison?.matches.get(tourPosition.step.id) : undefined);
	const changedAfterCheck = $derived(!!tourMatch?.location && preview?.kind === 'text' && preview.hash !== tourMatch.location.fileHash);
	const showSavedQuote = $derived(!!tourPosition?.step.pin && (tourMatch?.status === 'stale' || changedAfterCheck || !!readError || (preview && preview.kind !== 'text')));
	const displayedFile = $derived(changedAfterCheck ? { ...file, line: undefined, endLine: undefined } : file);
	const chips = useCodeChips();
 $effect(() => {
  if (railOnly || !chips?.enabled()) return;
  chips.openFile(filePath && preview && preview.kind !== 'sensitive' && !hiddenCodePath(filePath) && revealedPath !== filePath ? { path: filePath, source: root } : undefined);
  return () => chips.openFile();
 });
 const editable = $derived(resultPath === filePath && !!filePath && canEditFile(writesEnabled, root, result, revealedPath === filePath));
	const conflict = $derived(edit?.kind === 'conflict' ? edit : undefined);
	const language = $derived(codeLanguageForPath(file.path));
	const crumbs = $derived((file.path ? parentFolder(file.path) : directory).split('/').filter(Boolean));
	const choices = $derived(roots.some(choice => codeRootKey(choice.root) === rootKey) ? roots : [...roots, { root, label: rootKey }]);

	let changedPaths = $state.raw(new Set<string>());
	let changedFolders = $state.raw(new Set<string>());
	let baseText = $state<string>();
	let comparisonRoot = $state.raw<CodeRoot>();
	let marksIncomplete = $state(false);
	$effect(() => {
		if (!sourcesEnabled) return;
		const requestedRoot = root;
		let cancelled = false;
		changedPaths = new Set(); changedFolders = new Set(); comparisonRoot = undefined; marksIncomplete = false;
		void client.changedCodePaths(projectId, requestedRoot).then(reply => {
			if (cancelled) return;
			changedPaths = new Set(reply.paths); comparisonRoot = reply.integration; marksIncomplete = reply.truncated;
			const folders = new Set<string>();
			for (const path of reply.paths) for (let folder = parentFolder(path); folder; folder = parentFolder(folder)) folders.add(folder);
			changedFolders = folders;
		}, () => { if (!cancelled) marksIncomplete = true; });
		return () => { cancelled = true; };
	});
	$effect(() => {
		baseText = undefined;
		const path = filePath, main = comparisonRoot;
		if (!main || !changedPaths.has(path) || preview?.kind !== 'text') return;
		let cancelled = false;
		void client.readFile(projectId, main, path, false).then(row => { if (!cancelled) baseText = row.text; }, error => {
			if (!cancelled && error instanceof ClientError && error.code === 'not_found') baseText = '';
		});
		return () => { cancelled = true; };
	});
	const changedLines = $derived.by(() => {
		if (baseText === undefined || preview?.kind !== 'text') return [];
		const differences = diffLines(baseText, preview.text, { timeout: 80, maxEditLength: 10_000 });
		const lines: number[] = [];
		let line = 1;
		for (const part of differences ?? []) {
			if (part.removed) continue;
			const count = part.count ?? 0;
			if (part.added) for (let index = 0; index < count; index++) lines.push(line + index);
			line += count;
		}
		return lines;
	});

	function list(path: string): Promise<void> {
		const requestedRoot = root, hidden = showHidden, key = folderKey(requestedRoot, path, hidden);
		if (listings.has(key)) return Promise.resolve();
		const pending = requests.get(key);
		if (pending) return pending;
		const request = client.listFiles(projectId, requestedRoot, path, hidden).then(listing => {
			listings = new Map(listings).set(key, listing);
			if (folderProblems.has(key)) { const next = new Set(folderProblems); next.delete(key); folderProblems = next; }
		}, error => { folderProblems = new Set([...folderProblems, key]); if (!path && error instanceof ClientError && error.code === 'not_found') onMissing?.(); }).finally(() => requests.delete(key));
		requests.set(key, request);
		return request;
	}
	$effect(() => {
		const path = filePath;
		rootKey; showHidden;
		const restoring = firstReveal && savedTree?.path === path;
		firstReveal = false;
		if (!path || phone.current || restoring) return;
		const reveal = new AbortController();
		untrack(() => void revealFileAncestors(path, list, reveal.signal, folders => {
			expanded = new Set([...expanded, ...folders]);
			expandedForPath = path;
		}));
		return () => reveal.abort();
	});
	$effect(() => {
		const path = phone.current ? directory : '';
		rootKey; showHidden;
		const children = phone.current ? [] : [...expanded];
		untrack(() => { void list(path); for (const folder of children) void list(folder); });
	});
	$effect(() => {
		const path = filePath, show = revealedPath === path;
		const requestedRoot = root;
		const canResolveSuffix = untrack(() => !!file.line && !tour && quickOpenEnabled && openedSuffixPath !== path);
		retry; tourMatch?.location?.fileHash;
		result = undefined; readError = ''; missingFile = false; suffixMatches = undefined; copyStatus = '';
		if (untrack(() => openedSuffixPath !== path)) openedSuffixPath = undefined;
		if (!path || railOnly) return;
		let stopped = false;
		void client.readFile(projectId, requestedRoot, path, show).then(row => { if (!stopped) {
				resultPath = path; result = row;
				recentPaths = rememberRecentFile(recentPaths, path);
				saveRecentFiles(recentKey, recentPaths);
			} }, async error => {
			if (stopped) return;
			if (canResolveSuffix && error instanceof ClientError && error.code === 'not_found') {
				try {
					const reply = await client.findFiles(projectId, requestedRoot, '', { suffixPath: path });
					if (stopped) return;
					suffixMatches = codeLinkSuffixMatches(path, reply);
					if (suffixMatches?.unique) { openSuffixMatch(suffixMatches.unique); return; }
				} catch { /* Preserve the original missing-file notice on older backends or lookup failure. */ }
			}
			if (!stopped) {
				missingFile = error instanceof ClientError && error.code === 'not_found';
				if (missingFile) onMissing?.();
				readError = error instanceof Error ? error.message : 'Could not open this file.';
			}
		});
		return () => { stopped = true; };
	});
	$effect(() => {
		const path = filePath;
		edit = undefined; saved = false; draftError = ''; revealedPath = undefined;
		if (path) directory = parentFolder(path);
	});

	const locationPath = $derived(file.path || directory);
	const fileTitle = $derived(locationPath.split('/').at(-1) || projectName);
	const sourceName = $derived(source?.label ?? choices.find(choice => codeRootKey(choice.root) === rootKey)?.label ?? rootKey);
	const sourceSummary = $derived(sourcePresentation(source, sourceFactsSupported, sourceTasks.find(task => task.id === source?.taskId), root.kind !== 'revision'));
	const subtitle = $derived(root.kind === 'revision' ? `Pinned · ${root.commit.slice(0, 12)}` : `${source?.taskId ? `${source.taskId} · ` : ''}${sourceSummary.title || sourceName}${source?.distance ? '' : ` · ${sourceSummary.sentence}`}${sourceSummary.dirty ? ` · ${sourceSummary.dirty}` : ''}`);
	const markdownAction = $derived(!edit && preview?.kind === 'text' ? phoneActions.find(action => action.label === 'Show preview' || action.label === 'Show source') : undefined);
	const headerActions = $derived<CodeViewAction[]>([
		...(!edit && preview?.kind === 'text' ? phoneActions.filter(action => action !== markdownAction) : []),
		...(editable && !edit ? [{ label: 'Edit', run: startEdit }] : []),
		{ label: 'Show hidden', pressed: showHidden, run: () => showHidden = !showHidden },
		...(changesHref||codeTabs?.changesRailRoute ? [{label:'Changes',run:()=>codeTabs?codeTabs.selectRail('changes'):void goto(changesHref!)}] : []),
	]);
	function showDetails() { detailsOpen = true; if (sourcesEnabled && !catalog && !sourceLoading) refreshSources(); }
	function openSuffixMatch(path: string) { openedSuffixPath = path; onselect({ ...file, path },false,true); }
	function showSearch() {
		if (searchOpen) { const input = document.querySelector<HTMLInputElement>('[data-quick-open] input'); input?.focus(); input?.select(); return; }
		searchOpener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
		searchOpen = true;
	}
	function restoreSearchFocus() {
		if (searchOpener?.isConnected) searchOpener.focus();
		else (searchButton ?? closeButton)?.focus();
	}
	function selectSearchEntry(entry: FileFindEntry, line?: number) {
		if (entry.kind === 'file') { onselect({ root, path: entry.path, line },true); return; }
		directory = entry.path;
		if (phone.current) { if (file.path) pickFolder(); }
		else {
			expanded = new Set([...expanded, ...folderAncestors(entry.path)]);
			revealedFolder = entry.path;
		}
	}
	const discardMessage = 'Discard unsaved changes to this file?';
	beforeNavigate(navigation => {
		const action = guardFileNavigation(edit, navigation.from?.url ?? new URL(location.href), navigation.to?.url, navigation.willUnload);
		if (action === 'confirm' && !window.confirm(edit?.kind === 'saving'
			? 'A save is in progress. Leaving will not cancel it. Leave this file?' : discardMessage)) navigation.cancel();
	});
	$effect(() => {
		if (!hasUnfinishedFileEdit(edit)) return;
		function guardBrowserUnload(event: BeforeUnloadEvent) {
			event.preventDefault();
			event.returnValue = '';
		}
		window.addEventListener('beforeunload', guardBrowserUnload);
		return () => window.removeEventListener('beforeunload', guardBrowserUnload);
	});
	function cancelEdit() {
		if (edit?.kind === 'saving' || (hasUnfinishedFileEdit(edit) && !window.confirm(discardMessage))) return;
		if (edit?.kind === 'conflict') takeDisk();
		else edit = undefined;
	}
	function startEdit() {
		if (!editable || preview?.kind !== 'text') return;
		resume?.keepActive();
		edit = openFileEdit({ text: preview.text, hash: preview.hash });
	}
	async function save(keepMine = false) {
		if (!edit || !editable) return;
		const saving = beginFileSave(edit, keepMine);
		if (!saving) return;
		edit = saving;
		if (saving.kind !== 'saving') return;
		try {
			const reply = await client.writeFile(projectId, filePath, saving.text, saving.base.hash);
			if (edit !== saving) return;
			edit = finishFileSave(saving, reply);
			if (reply.status === 'saved') {
				result = { ...reply, text: saving.text };
				saved = true;
			}
		} catch (error) {
			if (edit === saving) edit = { ...saving, kind: 'error', message: error instanceof Error ? error.message : 'Could not save this file.' };
		}
	}
	function takeDisk() {
		const disk = edit && useDiskVersion(edit);
		if (!disk || !result) return;
		result = { ...result, ...disk, size: new TextEncoder().encode(disk.text).length };
		edit = undefined;
	}
	function tellAgent() {
		try { ontellagent(filePath); }
		catch { draftError = 'Could not save the chat draft.'; }
	}
	function pick(path: string, kept = false) { onselect({ root, path },kept); }
	function browse(path: string) { directory = path; if (file.path) pickFolder(); }
	function pickFolder() { onselect({ root, path: '' }); }
	function activate(row: FileTreeRow, kept = false) {
		if (row.entry.kind !== 'dir') { pick(row.path,kept); return; }
		if (phone.current) { directory = row.path; return; }
		if (expanded.has(row.path)) collapse(row);
		else expanded = new Set([...expanded, row.path]);
	}
	function collapse(row: FileTreeRow) { const next = new Set(expanded); next.delete(row.path); expanded = next; }
	function shortcut(event: KeyboardEvent) {
		if (tourPosition && !event.ctrlKey && !event.metaKey && !event.altKey && !(event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable=true]'))) {
			const direction = ['j', 'ArrowRight'].includes(event.key) ? 1 : ['k', 'ArrowLeft'].includes(event.key) ? -1 : 0;
			if (direction) { const neighbor = tourNeighbor(tourPosition, direction); if (neighbor) { event.preventDefault(); event.stopPropagation(); onTourStep?.(neighbor); } return; }
		}
	}
	async function copyLink(line: number, endLine: number) {
		copyStatus = await copyText(formatCodeReference({ path: file.path, line, endLine: endLine === line ? undefined : endLine, commit: root.kind === 'revision' ? root.commit : undefined })) ? 'Link copied.' : 'Could not copy the link.';
	}
</script>

{#snippet locationDetails()}
	<nav class="detail-path" aria-label="Folder breadcrumb"><span>Folder:</span><button onclick={() => { detailsOpen = false; browse(''); }}>Top</button>{#each crumbs as crumb, index}<span aria-hidden="true">›</span><button onclick={() => { detailsOpen = false; browse(crumbs.slice(0,index + 1).join('/')); }}>{crumb}</button>{/each}</nav>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (keyboard shortcuts are scoped to code) -->
<section aria-label="Files" data-project-files use:focusCodeView={autofocusSearch ? showSearch : undefined} use:captureQuickOpen={railOnly?undefined:showSearch} onkeydowncapture={shortcut} onkeydown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onclose(); } }} class="flex h-full min-h-0 w-full flex-col overflow-hidden bg-(--chat-bg)">
		{#if railOnly}<header class="rail-only-title">Browse files</header>{:else if phone.current}
			<h2 class="sr-only">{projectName} · Files</h2>
			<PhoneCodeHeader title={fileTitle} {subtitle} checkoutState={root.kind === 'revision' || source?.uncommitted === undefined ? 'neutral' : source.uncommitted ? 'dirty' : 'clean'} ondetails={showDetails} {detailsOpen} onsearch={showSearch} {onclose} closeLabel="Close files" actions={headerActions} primaryAction={markdownAction} bind:closeButton />
		{:else}<header class="files-header">
			<Button bind:ref={closeButton} size="icon" variant="ghost" aria-label="Close files" onclick={onclose}><X /></Button>
			<nav aria-label="Code view" class="tabs">{#if changesHref||codeTabs?.changesRailRoute}<button aria-current={codeTabs?.rail==='changes'?'page':undefined} onclick={()=>codeTabs?codeTabs.selectRail('changes'):void goto(changesHref!)}>Changes</button>{/if}<button aria-current={codeTabs?.rail!=='changes'&&!tour ? "page" : undefined} onclick={()=>codeTabs?.selectRail('files')}>Files</button>{#if tour}<span aria-current="page">Tours</span>{/if}</nav>
			<h2 class="min-w-0 flex-1 truncate text-sm font-semibold">{projectName}</h2>
		</header>{/if}
		{#if fallbackNote}<p class="listing-note" role="status">{fallbackNote}</p>{/if}
		<CodeSourcePicker compact={phone.current} bind:open={detailsOpen} details={locationDetails} {root} {source} {catalog} loading={sourceLoading} problem={sourceError} refresh={refreshSources} {client} {projectId} {backendId} onpick={onSource} {onworking} {oncleanup} factsSupported={sourceFactsSupported} tasks={sourceTasks} canResolve={sourcesEnabled} />
        {#if phone.current && source?.distance && root.kind !== 'revision'}
            <div class="phone-source-comparison">{sourceSummary.sentence}{#if sourceSummary.olderCodeHint}<span>{sourceSummary.olderCodeHint}</span>{/if}</div>
        {/if}
		<p class="sr-only">Browse this checkout without changing it. Control or Command P finds a file.</p>
		<div class="files-body">
			{#if tour && tourPosition && onTourStep && phone.current}<aside class="tour-rail"><TourSteps {tour} position={tourPosition} onstep={onTourStep} comparison={tourComparison} /></aside>{/if}
			{#if showRail&&(!phone.current || railOnly || (!file.path && !tour))}<aside class:reading={!!file.path && phone.current} class="file-rail" class:rail-only={railOnly} aria-label="Browse checkout" use:scrollRail>
				{#if tour && tourPosition && onTourStep}<TourSteps {tour} position={tourPosition} onstep={onTourStep} comparison={tourComparison} />{/if}
				{#if !phone.current||railOnly}<div class="rail-controls">
					<Button bind:ref={searchButton} variant="outline" class="w-full justify-start gap-2" aria-label="Go to file" aria-haspopup="dialog" aria-keyshortcuts="Control+P Meta+P" onclick={showSearch}><Search size={16} />Go to file <kbd class="ml-auto text-xs text-muted-foreground">Ctrl P</kbd></Button>
					{#if !file.path || !phone.current || railOnly}<label class="hidden-toggle"><input type="checkbox" bind:checked={showHidden} />Show hidden</label>{/if}
				</div>{/if}
				{#if !file.path || !phone.current || railOnly}
					{#if phone.current && directory}<div class="folder-back"><Button size="sm" variant="ghost" onclick={() => directory = parentFolder(directory)}>↑ Up one folder</Button><span class="truncate">{directory}</span></div>{/if}
					{#if folderError}<p class="listing-note" role="alert">Could not list this folder. <button class="underline" onclick={() => void list(phone.current ? directory : '')}>Retry</button></p>
					{:else if !currentListing}<p class="listing-note" role="status">Reading folder…</p>
					{:else if !rows.length}<p class="listing-note">This folder is empty.</p>{/if}
					{#if truncated}<p class="listing-note" role="status">Only the first 1,000 entries per folder are shown.</p>{/if}
					{#if marksIncomplete}<p class="listing-note">Some changed-here marks are unavailable.</p>{/if}
					{#if treeNote}<p class="listing-note" role="status">{treeNote}</p>{/if}
					<FileTree preserveInitialScroll={savedTree?.path === file.path && !!resume?.get(`${treeSlot}:scroll`)} revealPath={revealedFolder} {changedPaths} {changedFolders} {rows} {expanded} selected={missingFile ? '' : file.path} phone={phone.current} onactivate={activate} oncollapse={collapse} />
				{/if}
			</aside>{/if}
			{#if !railOnly&&(file.path || tour || !phone.current)}
				<section class="file-content" aria-label="Open file">
					{#if tabGroup && !phone.current}<CodeTabs {changedPaths} {root} unsaved={hasUnfinishedFileEdit(edit)} blocked={searchOpen || detailsOpen} />{/if}
					{#if file.path && (!phone.current || edit || saved)}<div class="file-heading">
						{#if !phone.current}<nav aria-label="File breadcrumb"><button onclick={() => browse('')}>Root</button>{#each crumbs as crumb, index}<span aria-hidden="true">/</span><button onclick={() => browse(crumbs.slice(0, index + 1).join('/'))}>{crumb}</button>{/each}<span aria-hidden="true">/</span><strong title={file.path}>{file.path.split('/').at(-1)}</strong></nav>{/if}
						<div class="file-edit-bar">
							{#if !phone.current}<p>{language}{#if changedPaths.has(filePath)} <span class="changed-file">Changed here</span>{/if}{#if root.kind === 'revision'} <span title={root.commit}>Pinned · {root.commit.slice(0, 12)}</span>{/if}{result ? ` · ${formatBytes(result.size)}` : ''}{#if !editable && !edit} <span>Read-only</span>{/if}</p>{/if}
							{#if edit && !conflict}
								<Button size="sm" variant="ghost" disabled={edit.kind === 'saving'} onclick={cancelEdit}>Cancel</Button>
								<Button size="sm" disabled={!editable || (edit.kind !== 'dirty' && edit.kind !== 'error')} title="Save file (Ctrl or Command S)" aria-keyshortcuts="Control+s Meta+s" onclick={() => void save()}>{edit.kind === 'saving' ? 'Saving…' : 'Save'}</Button>
							{:else if editable && !edit && !phone.current}
								<Button size="sm" variant="outline" onclick={startEdit}>Edit</Button>
							{/if}
							{#if saved && (!edit || edit.kind === 'saved' || edit.kind === 'clean')}
								<span class="saved-status" role="status">Saved</span>
								<Button size="sm" variant="outline" onclick={tellAgent}>Tell the agent</Button>
							{/if}
						</div>
					</div>{/if}
					{#if tour && tourPosition && onTourStep}<TourExplanation {tour} position={tourPosition} onstep={onTourStep} match={tourMatch} />{/if}
					{#if openedSuffixPath === file.path && preview}<p class="file-edit-note" role="status">Opened {file.path}</p>{/if}
					{#if draftError}<p class="file-edit-note" role="alert">{draftError}</p>{/if}
					{#if conflict}
						<div class="file-edit-conflict">
							<h3>File changed on disk</h3>
							<p>The file changed after it was opened. Nothing was saved. {phone.current ? '− shows the file on disk. + shows the draft.' : 'Compare the file on disk with the draft before choosing which to keep.'}</p>
							<div class="conflict-actions">
								<Button size="sm" variant="outline" onclick={takeDisk}>Use the file on disk</Button>
								<Button size="sm" disabled={!editable} onclick={() => void save(true)}>Keep mine and save again</Button>
							</div>
						</div>
						{#await loadCodeComparison() then { default: CodeComparison }}
							<CodeComparison path={filePath} beforeLabel="File on disk" afterLabel="My edits" layout={phone.current ? 'unified' : 'split'}
								before={{ content: conflict.disk.text, truncated: false }} after={{ content: conflict.text, truncated: false }} />
						{:catch}<p class="file-edit-note" role="alert">Could not load the comparison.</p>{/await}
					{:else if edit}
						{#if !editable}<p class="file-edit-note" role="alert">Saving is no longer available for this file.</p>
						{:else if edit.kind === 'error'}<p class="file-edit-note" role="alert">{edit.message}</p>{/if}
						{#await loadEditableCode() then { default: EditableCode }}
							<EditableCode path={filePath} text={edit.text} locked={edit.kind === 'saving'} onedit={text => { if (edit) edit = changeFileEdit(edit, text); }} onsave={() => void save()} />
						{:catch}<p class="file-edit-note" role="alert">Could not load the editor.</p>{/await}
					{:else if tourComparison?.current && (tourComparison.checking || tourComparison.problem)}<p class="file-note" role="status">{tourComparison.problem ? 'Could not compare this source. Refresh or choose As written.' : 'Checking the saved ranges against this source…'}</p>
					{:else if !file.path && showSavedQuote && tour && tourPosition}<div class="tour-code-pair"><TourSavedQuote step={tourPosition.step} commit={tour.commit}/><p class="file-note">No current code to show at this anchor.</p></div>
					{:else if !file.path}<p class="file-note">{tour ? "This step describes code outside the checkout." : "Choose a file from the tree or use Go to file."}</p>
					{:else if readError && suffixMatches?.paths.length}
						<div class="file-note" aria-label="Matching code links">
							<strong>Choose a matching file</strong><p>The linked path was not found at the root.</p>
							{#if suffixMatches.truncated}<p role="status">Results may be incomplete.</p>{/if}
							<div class="flex flex-col gap-2 mt-3 items-start">{#each suffixMatches.paths as path}<Button variant="outline" class="h-auto max-w-full whitespace-normal break-all text-left" onclick={() => openSuffixMatch(path)}>{path}</Button>{/each}</div>
						</div>
					{:else if readError}<div class="tour-code-pair">{#if showSavedQuote && tour && tourPosition}<TourSavedQuote step={tourPosition.step} commit={tour.commit}/>{/if}<div class="file-note" role="alert">{readError} {#if suffixMatches?.truncated}<p>Results may be incomplete.</p>{/if} <Button variant="outline" size="sm" onclick={() => retry++}>Retry</Button>{#if missingFile || folderError}<Button variant="outline" size="sm" onclick={() => onselect({root:{kind:'project'},path:file.path})}>Open in the project folder</Button>{/if}</div></div>
					{:else if !preview}<p class="file-note" role="status">Reading file…</p>
					{:else if preview.kind === 'sensitive'}<div class="tour-code-pair">{#if showSavedQuote && tour && tourPosition}<TourSavedQuote step={tourPosition.step} commit={tour.commit}/>{/if}<div class="file-note"><strong>Hidden by default</strong><p>This filename may contain sensitive material.</p><Button variant="outline" onclick={() => revealedPath = file.path}>Show</Button></div></div>
					{:else if preview.kind === 'binary'}<div class="tour-code-pair">{#if showSavedQuote && tour && tourPosition}<TourSavedQuote step={tourPosition.step} commit={tour.commit}/>{/if}<p class="file-note">Binary file · {preview.mimeType}</p></div>
					{:else if preview.kind === 'too-large'}<div class="tour-code-pair">{#if showSavedQuote && tour && tourPosition}<TourSavedQuote step={tourPosition.step} commit={tour.commit}/>{/if}<p class="file-note">Too large to preview · {formatBytes(preview.size)}</p></div>
					{:else if preview.kind === 'text'}
						{#if changedSinceOpened && !tour}<p class="file-edit-note" role="status">This file changed since it was last opened.</p>{/if}
						{#if changedAfterCheck}<p class="file-note" role="alert">Code changed since the anchors were checked. <Button size="sm" variant="outline" onclick={tourComparison?.refresh}>Refresh marks</Button></p>{/if}
						<div class="tour-code-pair">
							{#if showSavedQuote && tour && tourPosition}<TourSavedQuote step={tourPosition.step} commit={tour.commit}/>{/if}
							<div class="tour-current-code">{#if showSavedQuote}<p class="current-code-label">Current code · {changedAfterCheck ? 'not checked' : 'near saved range, not verified'}</p>{/if}
								{#key file.path}<CheckoutText bind:phoneActions {changedLines} file={displayedFile} hash={preview.hash} text={preview.text} {backendId} {projectId} {taskId} {threadId} {client} markdown={language === 'markdown'} sensitive={revealedPath === filePath} {onquote} oncopylink={(line, endLine) => void copyLink(line, endLine)} {onclose} />{/key}
							</div>
						</div>
					{:else}<p class="file-note">No text preview is available.</p>{/if}
					{#if copyStatus}<p class="sr-only" role="status">{copyStatus}</p>{/if}
				</section>
			{/if}
		</div>
		<GoToFile bind:open={searchOpen} {client} {projectId} {root} {sourceName} {quickOpenEnabled} {showHidden} {recentPaths} onselect={selectSearchEntry} restoreFocus={restoreSearchFocus} />
	</section>

<style>
 .phone-source-comparison { flex:none; padding:4px 12px 6px; border-bottom:1px solid var(--chat-border); color:var(--chat-fg-muted); background:var(--chat-surface); font-size:12px; line-height:1.4; }
 .phone-source-comparison span { display:block; color:var(--chat-warning); }
	.detail-path{display:flex;align-items:center;flex-wrap:wrap;gap:5px;font-size:13px;color:var(--chat-fg-muted)}
	.detail-path button{text-decoration:underline;color:var(--accent-2);padding:4px 0}
	@media(max-width:640px){.detail-path button{min-height:36px}}
	.file-edit-bar, .conflict-actions { display:flex; align-items:center; flex-wrap:wrap; gap:5px 8px; }
	.changed-file { color:var(--chat-warning); }
	.file-edit-bar > p { margin-inline-end:auto; }
	.file-edit-bar .saved-status { color:var(--chat-success); font-size:12px; }
	.file-edit-conflict, .file-edit-note { padding:10px 12px; border-bottom:1px solid var(--chat-border); background:var(--chat-surface-2); font-size:13px; }
	.file-edit-conflict h3 { font-weight:700; color:var(--chat-warning); }
	.file-edit-conflict p { margin:4px 0 8px; }
	@media (max-width:640px) { .file-edit-bar :global(button), .conflict-actions :global(button) { min-height:44px; } }
	.files-header { display:flex; align-items:center; gap:8px; padding:6px 10px; border-bottom:1px solid transparent; border-image:var(--chat-grad) 1; background:var(--chat-surface); }
	.tabs { display:flex; border:1px solid var(--chat-border); border-radius:8px; padding:2px; background:var(--chat-surface-2); }
	.tabs > * { padding:4px 8px; border-radius:5px; font-size:12px; }
	.tabs [aria-current] { background:var(--chat-bg); font-weight:700; }
	.files-body { flex:1; min-height:0; display:flex; }
	.tour-rail { flex:0 0 clamp(12rem,20vw,17rem); min-height:0; overflow:auto; border-inline-end:1px solid var(--chat-border); }
	.rail-only-title{font-size:13px;font-weight:650;padding:10px 12px;background:var(--chat-surface)}
	.file-rail.rail-only{flex:1;border:none}
	.file-rail { flex:0 0 clamp(13rem,23vw,18rem); min-height:0; overflow:auto; border-inline-end:1px solid var(--chat-border); background:var(--chat-surface); }
	.rail-controls { padding:8px; }
	.hidden-toggle { display:flex; align-items:center; gap:6px; min-height:28px; margin-top:2px; font-size:12px; }
	.hidden-toggle input { accent-color:var(--accent-2); }
	.tour-code-pair{display:flex;flex:1;min-height:0;min-width:0;overflow:hidden}.tour-current-code{display:flex;flex:1;flex-direction:column;min-width:0;min-height:0}.current-code-label{font-size:11px;font-weight:600;padding:5px 10px;border-bottom:1px solid var(--chat-border);color:var(--chat-warning);background:var(--chat-surface)}
	.file-content { display:flex; flex:1; flex-direction:column; min-width:0; min-height:0; }
	.file-heading { padding:5px 12px; border-bottom:1px solid var(--chat-border); }
	.file-heading nav, .folder-back { display:flex; align-items:center; gap:6px; min-width:0; overflow:auto; font:12px var(--font-mono); }
	.file-heading nav > * { flex:none; }
	.file-heading nav button { padding:4px; color:var(--chat-fg-muted); text-decoration:underline; }
	.file-heading p { color:var(--chat-fg-muted); font-size:11px; }
	.file-heading p span { margin-inline-start:4px; padding:1px 5px; border:1px solid var(--chat-border); border-radius:5px; }
	.listing-note, .file-note { padding:12px; color:var(--chat-fg-muted); }
	.file-note :global(button) { width:fit-content; margin-top:6px; }
	@media(max-width:640px) {
		.files-header { flex-wrap:wrap; }
		.files-header :global(button), .hidden-toggle, .file-heading button, .file-note :global(button) { min-height:44px; }
		.tour-code-pair{flex-direction:column}.tour-rail { flex:none; border-inline-end:0; border-bottom:1px solid var(--chat-border); }
		.files-body { flex-direction:column; } .file-rail { flex:1; border-inline-end:0; } .file-rail.reading { flex:none; overflow:visible; }
		.folder-back { padding:0 8px; } .folder-back :global(button) { min-height:44px; }
	}
</style>
