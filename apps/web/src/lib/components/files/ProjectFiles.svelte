<script lang="ts">
	import { beforeNavigate, goto } from '$app/navigation';
	import { loadCodeComparison, loadEditableCode } from '#lib/code/load-viewer.js';
	import { beginFileSave, canEditFile, changeFileEdit, finishFileSave, guardFileNavigation, hasUnfinishedFileEdit, openFileEdit, useDiskVersion, type FileEdit } from '#lib/code/file-edit.js';
	import { untrack } from 'svelte';
	import Search from '@lucide/svelte/icons/search';
	import { folderAncestors, isQuickOpenShortcut, loadRecentFiles, recentFilesKey, rememberRecentFile, saveRecentFiles } from '#lib/code/quick-open.js';
	import { MediaQuery } from 'svelte/reactivity';
	import { diffLines } from 'diff';
	import type { CodeRoot, CodeSource, CodeSourcesListResponse, FileFindEntry } from '@kemiri/protocol';
	import { ClientError, type HarnessClient } from '@kemiri/client';
	import X from '@lucide/svelte/icons/x';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { codeRootKey, type FileLocation } from '#lib/code/file-location.js';
	import { fileReadState, folderKey, parentFolder, treeRows, type RootChoice, type FileListing, type FileTreeRow, type ReadFile } from '#lib/code/files-view.js';
	import { codeLanguageForPath } from '#lib/code/languages.js';
	import { formatBytes } from '#lib/artifacts.js';
	import { copyText } from '#lib/clipboard.js';
	import GoToFile from './GoToFile.svelte';
	import FileTree from './FileTree.svelte';
	import CheckoutText from './CheckoutText.svelte';
	import PhoneCodeHeader from './PhoneCodeHeader.svelte';
	import PhoneCodeSheet from './PhoneCodeSheet.svelte';
	import type { CodeViewAction } from '#lib/code/phone-code-actions.js';
	import CodeSourcePicker from './CodeSourcePicker.svelte';

	let { file, client, backendId, projectId, projectName, roots, taskId, threadId, changesHref, autofocusSearch = false, onselect, onclose, onquote, linkFor, onworking, writesEnabled, ontellagent, quickOpenEnabled = false, sourcesEnabled = false, source, catalog, sourceLoading = false, sourceError, refreshSources = () => {}, onSource = () => {} }: {
		quickOpenEnabled?: boolean; sourcesEnabled?: boolean; source?: CodeSource; catalog?: CodeSourcesListResponse; sourceLoading?: boolean; sourceError?: string; refreshSources?: () => void; onSource?: (source: CodeSource, root?: CodeRoot) => void;
		file: FileLocation; client: HarnessClient; backendId: string; projectId: string; projectName: string; roots: RootChoice[];
		taskId?: string; threadId?: string; changesHref?: string; autofocusSearch?: boolean; onselect: (file: FileLocation) => void;
		onclose: () => void; onworking?: () => void; writesEnabled: boolean; ontellagent: (path: string) => void; onquote?: (quote: string) => void; linkFor: (file: FileLocation) => string;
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
	let showHidden = $state(false);
	let expanded = $state.raw(new Set<string>());
	let listings = $state.raw(new Map<string, FileListing>());
	let folderProblems = $state.raw(new Set<string>());
	const requests = new Set<string>();
	let directory = $state(untrack(() => parentFolder(file.path)));
	let revealedPath = $state<string>();
	let result = $state.raw<ReadFile>();
	let resultPath = $state<string>();
	let readError = $state('');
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

	async function list(path: string) {
		const requestedRoot = root, hidden = showHidden, key = folderKey(requestedRoot, path, hidden);
		if (requests.has(key) || listings.has(key)) return;
		requests.add(key);
		try {
			const listing = await client.listFiles(projectId, requestedRoot, path, hidden);
			listings = new Map(listings).set(key, listing);
			if (folderProblems.has(key)) { const next = new Set(folderProblems); next.delete(key); folderProblems = next; }
		} catch { folderProblems = new Set([...folderProblems, key]); }
		finally { requests.delete(key); }
	}
	$effect(() => {
		const path = phone.current ? directory : '';
		rootKey; showHidden;
		const children = phone.current ? [] : [...expanded];
		untrack(() => { void list(path); for (const folder of children) void list(folder); });
	});
	$effect(() => {
		const path = filePath, show = revealedPath === path;
		const requestedRoot = untrack(() => root);
		retry;
		result = undefined; readError = ''; copyStatus = '';
		if (!path) return;
		let stopped = false;
		void client.readFile(projectId, requestedRoot, path, show).then(row => { if (!stopped) {
				resultPath = path; result = row;
				recentPaths = rememberRecentFile(recentPaths, path);
				saveRecentFiles(recentKey, recentPaths);
			} }, error => {
			if (!stopped) readError = error instanceof Error ? error.message : 'Could not open this file.';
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
	const sourceState = $derived(root.kind === 'revision' ? source && source.root.kind !== 'revision' ? 'Last commit' : 'Revision' : source?.uncommitted === undefined ? 'State unavailable' : source.uncommitted === 0 ? 'Clean' : `${source.uncommitted} uncommitted`);
	const subtitle = $derived(`${sourceState} · ${source?.taskId ? `${source.taskId} · ` : ''}${sourceName} · ${parentFolder(locationPath) || 'Root'}`);
	const markdownAction = $derived(!edit && preview?.kind === 'text' ? phoneActions.find(action => action.label === 'Show preview' || action.label === 'Show source') : undefined);
	const headerActions = $derived<CodeViewAction[]>([
		...(!edit && preview?.kind === 'text' ? phoneActions.filter(action => action !== markdownAction) : []),
		...(editable && !edit ? [{ label: 'Edit', run: startEdit }] : []),
		{ label: 'Show hidden', pressed: showHidden, run: () => showHidden = !showHidden },
		...(changesHref ? [{ label: 'Changes', run: () => { void goto(changesHref!); } }] : []),
	]);
	function showDetails() { detailsOpen = true; if (sourcesEnabled && !catalog && !sourceLoading) refreshSources(); }
	function showSearch() {
		if (searchOpen) return;
		searchOpener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
		searchOpen = true;
	}
	function restoreSearchFocus() {
		if (searchOpener?.isConnected && searchOpener.closest('[data-project-files]')) searchOpener.focus();
		else (searchButton ?? closeButton)?.focus();
	}
	function selectSearchEntry(entry: FileFindEntry, line?: number) {
		if (entry.kind === 'file') { onselect({ root, path: entry.path, line }); return; }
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
	function pick(path: string) { onselect({ root, path }); }
	function browse(path: string) { directory = path; if (file.path) pickFolder(); }
	function pickFolder() { onselect({ root, path: '' }); }
	function activate(row: FileTreeRow) {
		if (row.entry.kind !== 'dir') { pick(row.path); return; }
		if (phone.current) { directory = row.path; return; }
		if (expanded.has(row.path)) collapse(row);
		else expanded = new Set([...expanded, row.path]);
	}
	function collapse(row: FileTreeRow) { const next = new Set(expanded); next.delete(row.path); expanded = next; }
	function shortcut(event: KeyboardEvent) {
		if (!isQuickOpenShortcut(event)) return;
		event.preventDefault(); event.stopPropagation(); showSearch();
	}
	async function copyLink(line: number) {
		copyStatus = await copyText(new URL(linkFor({ ...file, line }), location.href).href) ? 'Link copied.' : 'Could not copy the link.';
	}
</script>

{#snippet locationDetails()}
	<h3 class="detail-heading">Path</h3>
	<nav class="detail-path" aria-label="File breadcrumb"><button onclick={() => { detailsOpen = false; browse(''); }}>Root</button>{#each crumbs as crumb, index}<span aria-hidden="true">/</span><button onclick={() => { detailsOpen = false; browse(crumbs.slice(0,index + 1).join('/')); }}>{crumb}</button>{/each}{#if file.path}<span aria-hidden="true">/</span><strong>{fileTitle}</strong>{/if}</nav>
	{#if file.path}<p class="detail-facts">{language}{#if changedPaths.has(filePath)} · Changed here{/if}{result ? ` · ${formatBytes(result.size)}` : ''}{#if !editable && !edit} · Read-only{/if}</p>{/if}
{/snippet}

<Dialog.Root open onOpenChange={open => { if (!open) onclose(); }}>
	<Dialog.Content showCloseButton={false} data-project-files onkeydowncapture={shortcut}
		onOpenAutoFocus={event => { event.preventDefault(); if (autofocusSearch) showSearch(); else closeButton?.focus(); }}
		class="inset-0 flex h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 ring-0 sm:max-w-none motion-reduce:animate-none">
		{#if phone.current}
			<Dialog.Title class="sr-only">{projectName} · Files</Dialog.Title>
			<PhoneCodeHeader title={fileTitle} {subtitle} checkoutState={root.kind === 'revision' || source?.uncommitted === undefined ? 'neutral' : source.uncommitted ? 'dirty' : 'clean'} ondetails={showDetails} {detailsOpen} onsearch={showSearch} {onclose} closeLabel="Close files" actions={headerActions} primaryAction={markdownAction} bind:closeButton />
			{#if !sourcesEnabled}<PhoneCodeSheet bind:open={detailsOpen} title="Location and source">{@render locationDetails()}<h3 class="detail-heading">Looking at</h3>{#each choices as choice (codeRootKey(choice.root))}<Button variant="outline" aria-pressed={codeRootKey(choice.root) === rootKey} onclick={() => { detailsOpen = false; onselect({root:choice.root,path:''}); }}>{choice.label}</Button>{/each}{#if onworking && root.kind !== 'revision'}<Button variant="outline" onclick={() => { detailsOpen = false; onworking?.(); }}>Uncommitted changes</Button>{/if}</PhoneCodeSheet>{/if}
		{:else}<header class="files-header">
			<Button bind:ref={closeButton} size="icon" variant="ghost" aria-label="Close files" onclick={onclose}><X /></Button>
			<nav aria-label="Code view" class="tabs">{#if changesHref}<a href={changesHref}>Changes</a>{/if}<span aria-current="page">Files</span></nav>
			<Dialog.Title class="min-w-0 flex-1 truncate text-sm font-semibold">{projectName}</Dialog.Title>
			{#if !sourcesEnabled}<label><span class="sr-only">Checkout root</span><select aria-label="Checkout root" value={rootKey} onchange={event => {
				const choice = choices.find(choice => codeRootKey(choice.root) === event.currentTarget.value);
				event.currentTarget.value = rootKey;
				if (choice && codeRootKey(choice.root) !== rootKey) onselect({ root: choice.root, path: '' });
			}}>{#each choices as choice (codeRootKey(choice.root))}<option value={codeRootKey(choice.root)}>{choice.label}</option>{/each}</select></label>{/if}
			{#if !sourcesEnabled && onworking && currentListing && !folderError}<Button size="sm" variant="outline" onclick={onworking}>Uncommitted changes</Button>{/if}
		</header>{/if}
		{#if sourcesEnabled}<CodeSourcePicker compact={phone.current} bind:open={detailsOpen} details={locationDetails} {root} {source} {catalog} loading={sourceLoading} problem={sourceError} refresh={refreshSources} {client} {projectId} {backendId} onpick={onSource} {onworking} />{/if}
		<Dialog.Description class="sr-only">Browse this checkout without changing it. Control or Command P finds a file.</Dialog.Description>
		<div class="files-body">
			{#if !phone.current || !file.path}<aside class:reading={!!file.path && phone.current} class="file-rail" aria-label="Browse checkout">
				{#if !phone.current}<div class="rail-controls">
					<Button bind:ref={searchButton} variant="outline" class="w-full justify-start gap-2" aria-label="Go to file" aria-haspopup="dialog" aria-keyshortcuts="Control+P Meta+P" onclick={showSearch}><Search size={16} />Go to file <kbd class="ml-auto text-xs text-muted-foreground">Ctrl P</kbd></Button>
					{#if !file.path || !phone.current}<label class="hidden-toggle"><input type="checkbox" bind:checked={showHidden} />Show hidden</label>{/if}
				</div>{/if}
				{#if !file.path || !phone.current}
					{#if phone.current && directory}<div class="folder-back"><Button size="sm" variant="ghost" onclick={() => directory = parentFolder(directory)}>↑ Up one folder</Button><span class="truncate">{directory}</span></div>{/if}
					{#if folderError}<p class="listing-note" role="alert">Could not list this folder. <button class="underline" onclick={() => void list(phone.current ? directory : '')}>Retry</button></p>
					{:else if !currentListing}<p class="listing-note" role="status">Reading folder…</p>
					{:else if !rows.length}<p class="listing-note">This folder is empty.</p>{/if}
					{#if truncated}<p class="listing-note" role="status">Only the first 1,000 entries per folder are shown.</p>{/if}
					{#if marksIncomplete}<p class="listing-note">Some changed-here marks are unavailable.</p>{/if}
					<FileTree revealPath={revealedFolder} {changedPaths} {changedFolders} {rows} {expanded} selected={file.path} phone={phone.current} onactivate={activate} oncollapse={collapse} />
				{/if}
			</aside>{/if}
			{#if file.path}
				<section class="file-content" aria-label="Open file">
					{#if !phone.current || edit || saved}<div class="file-heading">
						{#if !phone.current}<nav aria-label="File breadcrumb"><button onclick={() => browse('')}>Root</button>{#each crumbs as crumb, index}<span aria-hidden="true">/</span><button onclick={() => browse(crumbs.slice(0, index + 1).join('/'))}>{crumb}</button>{/each}<span aria-hidden="true">/</span><strong title={file.path}>{file.path.split('/').at(-1)}</strong></nav>{/if}
						<div class="file-edit-bar">
							{#if !phone.current}<p>{language}{#if changedPaths.has(filePath)} <span class="changed-file">Changed here</span>{/if}{result ? ` · ${formatBytes(result.size)}` : ''}{#if !editable && !edit} <span>Read-only</span>{/if}</p>{/if}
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
					{:else if readError}<div class="file-note" role="alert">{readError} <Button variant="outline" size="sm" onclick={() => retry++}>Retry</Button></div>
					{:else if !preview}<p class="file-note" role="status">Reading file…</p>
					{:else if preview.kind === 'sensitive'}<div class="file-note"><strong>Hidden by default</strong><p>This filename may contain sensitive material.</p><Button variant="outline" onclick={() => revealedPath = file.path}>Show</Button></div>
					{:else if preview.kind === 'binary'}<p class="file-note">Binary file · {preview.mimeType}</p>
					{:else if preview.kind === 'too-large'}<p class="file-note">Too large to preview · {formatBytes(preview.size)}</p>
					{:else if preview.kind === 'text'}{#key file.path}<CheckoutText bind:phoneActions {changedLines} {file} hash={preview.hash} text={preview.text} {backendId} {projectId} {taskId} {threadId} {client} markdown={language === 'markdown'} {onquote} oncopylink={line => void copyLink(line)} {onclose} />{/key}
					{:else}<p class="file-note">No text preview is available.</p>{/if}
					{#if copyStatus}<p class="sr-only" role="status">{copyStatus}</p>{/if}
				</section>
			{:else if !phone.current}<div class="file-content file-note">Choose a file from the tree or use Go to file.</div>{/if}
		</div>
		<GoToFile bind:open={searchOpen} {client} {projectId} {root} {sourceName} {quickOpenEnabled} {showHidden} {recentPaths} onselect={selectSearchEntry} restoreFocus={restoreSearchFocus} />
	</Dialog.Content>
</Dialog.Root>

<style>
	.detail-heading{font-size:12px;font-weight:650;color:var(--chat-fg-muted)}
	.detail-path{display:flex;align-items:center;flex-wrap:wrap;gap:5px;font:12px var(--font-mono)}
	.detail-path button{min-height:44px;text-decoration:underline;color:var(--accent-2)}
	.detail-facts{font-size:12px;color:var(--chat-fg-muted);padding-bottom:6px}
	.file-edit-bar, .conflict-actions { display:flex; align-items:center; flex-wrap:wrap; gap:5px 8px; }
	.changed-file { color:var(--chat-warning); }
	.file-edit-bar > p { margin-inline-end:auto; }
	.file-edit-bar .saved-status { color:var(--chat-success); font-size:12px; }
	.file-edit-conflict, .file-edit-note { padding:10px 12px; border-bottom:1px solid var(--chat-border); background:var(--chat-surface-2); font-size:13px; }
	.file-edit-conflict h3 { font-weight:700; color:var(--chat-warning); }
	.file-edit-conflict p { margin:4px 0 8px; }
	@media (max-width:640px) { .file-edit-bar :global(button), .conflict-actions :global(button) { min-height:44px; } }
	.files-header { display:flex; align-items:center; gap:8px; padding:6px 10px; border-bottom:1px solid transparent; border-image:var(--chat-grad) 1; background:var(--chat-surface); }
	.files-header select { max-width:min(35vw,20rem); min-height:34px; padding:0 8px; border:1px solid var(--chat-border); border-radius:7px; background:var(--chat-bg); font-size:12px; }
	.tabs { display:flex; border:1px solid var(--chat-border); border-radius:8px; padding:2px; background:var(--chat-surface-2); }
	.tabs > * { padding:4px 8px; border-radius:5px; font-size:12px; }
	.tabs [aria-current] { background:var(--chat-bg); font-weight:700; }
	.files-body { flex:1; min-height:0; display:flex; }
	.file-rail { flex:0 0 clamp(13rem,23vw,18rem); min-height:0; overflow:auto; border-inline-end:1px solid var(--chat-border); background:var(--chat-surface); }
	.rail-controls { padding:8px; }
	.hidden-toggle { display:flex; align-items:center; gap:6px; min-height:28px; margin-top:2px; font-size:12px; }
	.hidden-toggle input { accent-color:var(--accent-2); }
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
		.files-header { flex-wrap:wrap; } .files-header > label { width:100%; } .files-header select { max-width:100%; width:100%; min-height:44px; }
		.files-header :global(button), .hidden-toggle, .file-heading button, .file-note :global(button) { min-height:44px; }
		.files-body { flex-direction:column; } .file-rail { flex:1; border-inline-end:0; } .file-rail.reading { flex:none; overflow:visible; }
		.folder-back { padding:0 8px; } .folder-back :global(button) { min-height:44px; }
	}
</style>
