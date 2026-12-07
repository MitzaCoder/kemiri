<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { projectHref, threadHref } from '#lib/backends.js';
	import { CodeReviewSession, sameReviewSource } from '#lib/code/code-review-session.svelte.js';
	import { codeRootKey } from '#lib/code/file-location.js';
	import { exactTime } from '#lib/relative-time.js';
	import { codeLineDocument, type CodeReviewSource } from '#lib/code/code-review.js';
	import type { LineReviewTarget } from '#lib/code/line-review-editor.js';
	import PhoneCodeHeader from '../files/PhoneCodeHeader.svelte';
	import PhoneCodeSheet from '../files/PhoneCodeSheet.svelte';
	import type { CodeViewAction } from '#lib/code/phone-code-actions.js';
	import { parentFolder } from '#lib/code/files-view.js';
	import PullAgentReadCard from './PullAgentReadCard.svelte';
 import PullReviewHelp from './PullReviewHelp.svelte';
	import PullDraftPanel from './PullDraftPanel.svelte';
	import PullReviewDetails from './PullReviewDetails.svelte';
	import PullReviewThreads from './PullReviewThreads.svelte';
	import CodeReviewTray from '../review/CodeReviewTray.svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import type { HarnessClient } from '@kemiri/client';
	import type { ChangedFile, ChangeRequestSource, PullReviewSource, PullReviewSnapshot, PullReviewReadFileResponse, PullDraftAnchor, PullDraftItem, PullReviewNotesResponse, PullReviewNotesRequest } from '@kemiri/protocol';
	import XIcon from '@lucide/svelte/icons/x';
	import FolderIcon from '@lucide/svelte/icons/folder';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { loadCodeComparison } from '#lib/code/load-viewer.js';
	import { changeCommitPicker, changeCounts, changeFileDisplay, changeReadProblem, pullReviewReadProblem, groupChangedFiles,
		readViewedChanges, setChangeViewed, viewedChangePrefix, refreshedWorkingSelection, workingChangeHeading, type ChangeFile, type ChangeList } from '#lib/code/project-changes.js';

	let { backendId, client, projectId, repository, source, taskTitle, rootName, taskId, sourceThreadId, onclose, onfiles, agentNotesSupported=false,pullSubmit=false,backendName="Backend" }: {
		agentNotesSupported?:boolean;pullSubmit?:boolean;backendName?:string;backendId: string; client: HarnessClient; projectId: string; repository?: boolean; source: ChangeRequestSource | PullReviewSource; rootName?: string;
		taskTitle?: string; taskId?: string; sourceThreadId?: string; onclose: () => void; onfiles?: () => void;
	} = $props();

	const working = $derived(source.kind === 'working');
	const pull = $derived(source.kind === 'pull');
	let requestedAnchor=$state.raw<PullDraftAnchor>();
	let requestedThread=$state.raw<{id:string}>();
	let pullDraftItems=$state.raw<PullDraftItem[]>([]);
	let draftOpen=$state(false);
	let pullReview = $state.raw<PullReviewSnapshot>();
	let pullMode = $state<'all' | 'since'>('all');
	let pullError = $state('');
	let pullReadError = $state('');
	let pullBusy = $state(false);
	let pullReadSlow = $state(false);
	let pullFile = $state.raw<PullReviewReadFileResponse>();
 let agentRead = $state.raw<PullReviewNotesResponse>();
 let agentBusy = $state(false);
 let helpOpen=$state(false);let explain=$state.raw<{question:string}>();
 const inlineAgentNotes = $derived(agentRead?.stale ? [] : agentRead?.read?.notes.filter(note => note.status === 'open' && note.path === selected?.path && (pullMode === 'all' || note.side === 'after')) ?? []);
 async function changeAgentNote(action: PullReviewNotesRequest['action'], noteId?: string) {
  if (source.kind !== 'pull' || !pullReview || agentBusy) return;
  agentBusy = true;
  try {
   const next = await client.pullReviewNotes({projectId, source, account:pullReview.account, version:pullReview.version, action, noteId});
   if (!agentRead || next.stale !== agentRead.stale || next.model !== agentRead.model || JSON.stringify(next.read) !== JSON.stringify(agentRead.read) || next.helpSupported!==agentRead.helpSupported || JSON.stringify(next.followUps)!==JSON.stringify(agentRead.followUps) || JSON.stringify(next.followUpVersion)!==JSON.stringify(agentRead.followUpVersion)) agentRead = next;
  }
  catch (error) { pullError = changeReadProblem(error); }
  finally { agentBusy = false; }
 }
 $effect(() => {
  if (!agentNotesSupported || !pullReview || source.kind !== 'pull') return;
  const timer = setInterval(() => void changeAgentNote('get'), 2000);
  untrack(() => void changeAgentNote('get'));
  return () => clearInterval(timer);
 });
	const reviewSource = $derived<CodeReviewSource | undefined>(source.kind === 'pull' ? undefined : source.kind === 'working' ? { kind: 'working', root: codeRootKey(source.root), name: (rootName ?? codeRootKey(source.root)).slice(0, 256) } : source);
	const review = untrack(() => reviewSource ? new CodeReviewSession(reviewSource, backendId, projectId, client, source.kind === 'task' ? source.taskId : taskId, sourceThreadId) : undefined);
	$effect(() => { review?.persist(); });
	const wide = new MediaQuery('(min-width: 641px)');
	let detailsOpen = $state(false);
	let searchOpen = $state(false);
	let fileQuery = $state('');
	let phoneActions = $state<CodeViewAction[]>([]);
	
	let preferSplit = $state(false);
	const layout = $derived(wide.current && preferSplit ? 'split' : 'unified');
	let taskList = $state.raw<ChangeList>();
	let workingList = $state.raw<ChangeList>();
	let workingError = $state('');
	let refreshing = $state(false);
	let revealedPath = $state<string>();
	let commitList = $state.raw<ChangeList>();
	let chosenCommit = $state<string>();
	let chosenPath = $state<string>();
	let file = $state.raw<ChangeFile>();
	let taskError = $state('');
	let commitError = $state('');
	let fileError = $state('');
	let attempt = $state(0);
	let viewed = $state.raw(new Set<string>());
	let opener: HTMLElement | undefined;
	let closeButton = $state<HTMLButtonElement | null>(null);
	let contentRef = $state<HTMLElement | null>(null);

	const picker = $derived(taskList ? changeCommitPicker(taskList, chosenCommit) : undefined);
	const commitHash = $derived(source.kind === 'commit' ? source.hash : picker?.commit?.hash);
	const activeSource = $derived.by((): ChangeRequestSource | undefined => {
		if (source.kind === 'working') return source;
		if (commitHash) return { kind: 'commit', hash: commitHash };
		if (source.kind === 'task' && picker?.allowAll) return source;
	});
	const list = $derived(pull ? pullReview ? { commits: pullReview.commits, files: pullMode === "since" ? pullReview.sinceFiles ?? [] : pullReview.files, truncated: pullReview.truncated } : undefined : working ? workingList : commitHash ? commitList : taskList);
	const files = $derived(list?.files ?? []);
	const counts = $derived(changeCounts(files));
	const groups = $derived(groupChangedFiles(files));
	const selected = $derived(files.find(row => row.path === chosenPath) ?? files.find(row => !row.binary) ?? files[0]);
	const selectedIndex = $derived(selected ? files.indexOf(selected) : -1);
	const prefix = $derived(activeSource && activeSource.kind !== 'working' && list ? viewedChangePrefix(backendId, projectId, activeSource, list) : '');
	function rowViewed(row: ChangedFile): boolean { return pull ? !!pullReview?.viewed.some(mark => mark.path === row.path && mark.contentHash === row.contentHash) : viewed.has(prefix + row.path); }
	const viewedCount = $derived(files.filter(rowViewed).length);
	const isViewed = $derived(selected ? rowViewed(selected) : false);
	const display = $derived(file ? changeFileDisplay(file) : undefined);
 const headerActions = $derived<CodeViewAction[]>([
		...(display?.kind === 'compare' ? phoneActions : []),
		...(review ? [{label:'Review comments',run:()=>{review?.openTray();void recheckComments();}}] : []),
		...(onfiles ? [{label:'Files',run:()=>onfiles?.()}] : []),
		...(working ? [{label:'Refresh',disabled:refreshing,run:refresh}] : []),
	]);
	const lineReview = $derived.by((): LineReviewTarget | undefined => {
		if (!review || !reviewSource || !activeSource || !selected || !file || display?.kind !== 'compare') return;
		return { session: review, source: activeSource.kind === 'working' ? reviewSource : activeSource, path: selected.path, previousPath: selected.previousPath,
			disabledSides: [...(file.before ? [] : ['before'] as const), ...(file.after ? [] : ['after'] as const)] };
	});
	/** Task ranges and working checkouts can change; full commits cannot. */
	async function recheckComments(): Promise<void> {
		if (!review || !reviewSource || source.kind !== 'task' && source.kind !== 'working') return;
		const requested = source, commentSource = reviewSource;
		const paths = [...new Set([...review.comments, ...(review.editor ? [review.editor] : [])]
			.filter(comment => sameReviewSource(comment.source, commentSource)).map(comment => comment.anchor.path))];
		if (!paths.length) return;
		let fresh: ChangeList;
		try { fresh = await client.listChanges(projectId, requested); }
		catch { return; } // A failed read is not evidence that a line disappeared.
		for (const path of paths) {
			const row = fresh.files.find(file => file.path === path || file.previousPath === path);
			if (!row && fresh.truncated) continue;
			let current: ChangeFile | undefined;
			if (row && (!row.binary || requested.kind === 'working')) {
				try { current = await client.readChangeFile(projectId, requested, row.path); }
				catch { continue; }
			}
			if (current?.sensitive) continue;
			for (const side of ['before', 'after'] as const) {
				const text = current?.[side]?.text;
				review.reconcile(commentSource, row?.path ?? path, side, text === undefined ? undefined : codeLineDocument(text), path);
			}
		}
	}

	async function draftInChat(): Promise<void> {
		if (!review) return;
		const href = review.recipient ? threadHref(backendId, projectId, review.recipient) : projectHref(backendId, projectId);
		await goto(href, { reset: false });
		requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')?.focus());
	}

	const heading = $derived(source.kind === 'pull' ? pullReview ? `#${pullReview.number} ${pullReview.title}` : 'Pull request' : source.kind === 'working' ? workingChangeHeading(rootName ?? 'Checkout', workingList, exactTime) : source.kind === 'task' ? taskTitle ?? `Task ${source.taskId}` : commitList?.commits[0]?.subject || `Commit ${source.hash.slice(0, 12)}`);
	const phoneRootName = $derived(source.kind === 'working' && source.root.kind === 'workspace' ? source.root.workspaceId : rootName ?? 'Checkout');
	const phoneHeading = $derived(working ? workingChangeHeading(phoneRootName, workingList, exactTime) : heading);
	const statusLetter = { added: 'A', modified: 'M', deleted: 'D', renamed: 'R' };

	onMount(() => { if (!working && !pull) viewed = readViewedChanges(localStorage); });

	$effect(() => {
		const requested = source, changesClient = client, id = projectId;
		attempt;
		if (requested.kind !== 'working' || repository === false) return;
		let disposed = false;
		refreshing = true;
		workingError = '';
		void changesClient.listChanges(id, requested).then(fresh => {
			if (disposed) return;
			const selection = refreshedWorkingSelection(workingList, fresh, selected?.path, viewed);
			chosenPath = selection.selected;
			viewed = selection.viewed;
			workingList = fresh;
			refreshing = false;
		}, error => {
			if (disposed) return;
			workingList = undefined;
			workingError = changeReadProblem(error);
			refreshing = false;
		});
		return () => { disposed = true; };
	});

	function refresh(): void {
		if (working) file = undefined;
		revealedPath = undefined;
		attempt++;
	}

	function chooseFile(path: string): void {
		revealedPath = undefined;
		chosenPath = path;
	}

	$effect(() => {
		const requested = source, changesClient = client, id = projectId;
		attempt;
		taskList = undefined;
		taskError = '';
		if (requested.kind !== 'task' || repository === false) return;
		let disposed = false;
		void changesClient.listChanges(id, requested).then(rows => { if (!disposed) taskList = rows; },
			error => { if (!disposed) taskError = changeReadProblem(error); });
		return () => { disposed = true; };
	});

	$effect(() => {
		const hash = commitHash, changesClient = client, id = projectId;
		attempt;
		commitList = undefined;
		commitError = '';
		if (!hash || repository === false) return;
		let disposed = false;
		void changesClient.listChanges(id, { kind: 'commit', hash }).then(rows => { if (!disposed) commitList = rows; },
			error => { if (!disposed) commitError = changeReadProblem(error); });
		return () => { disposed = true; };
	});

	$effect(() => {
		const requested = activeSource, row = selected, changesClient = client, id = projectId;
		if (pull) return;
		if (requested?.kind !== 'working') attempt;
		const reveal = row?.path === revealedPath;
		if (requested?.kind === 'working' && refreshing) return;
		file = undefined;
		fileError = '';
		if (!requested || !row) return;
		if (row.binary && requested.kind !== 'working') { file = { binary: true }; return; }
		let disposed = false;
		// The destination path is the server's lookup key for renames.
		void changesClient.readChangeFile(id, requested, row.path, reveal || undefined).then(text => { if (!disposed) file = text; },
			error => { if (!disposed) fileError = changeReadProblem(error); });
		return () => { disposed = true; };
	});

	function selectCommit(event: Event & { currentTarget: HTMLSelectElement }): void {
		chosenCommit = event.currentTarget.value || undefined;
		chosenPath = undefined;
	}

	function moveFile(step: number): void {
		const target = files[selectedIndex + step];
		if (target) chooseFile(target.path);
	}

	function fileShortcut(event: KeyboardEvent): void {
		if (event.key === 'Escape' && review?.editor) { event.preventDefault(); event.stopPropagation(); review.cancel(); return; }
		if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !(event.target instanceof HTMLElement) ||
			event.target.closest('select, input:not([type=checkbox]), textarea')) return;
		// Avoid Alt+Left/Right, the browser's Back and Forward keys.
		if (event.code === 'BracketLeft' || event.code === 'BracketRight') {
			event.preventDefault();
			moveFile(event.code === 'BracketLeft' ? -1 : 1);
		}
	}

	function toggleViewed(row: ChangedFile, checked: boolean): void {
		if (pull && pullReview && source.kind === 'pull' && row.contentHash) {
			const current = pullReview;
			void client.setPullReviewViewed({projectId,source,account:current.account,version:current.version,path:row.path,contentHash:row.contentHash,viewed:checked}).then(marks => { if (pullReview && pullReview.version.head === current.version.head && pullReview.version.base === current.version.base) pullReview = {...pullReview, viewed:marks}; }, error => {pullError=changeReadProblem(error);});
		} else if (working) { const paths = new Set(viewed); if (checked) paths.add(row.path); else paths.delete(row.path); viewed = paths; }
		else viewed = setChangeViewed(localStorage, prefix + row.path, checked, viewed);
	}
	$effect(() => {
		const requested = source, changesClient = client, id = projectId;
		attempt;
		if (requested.kind !== 'pull') return;
		let disposed = false;
		pullBusy = true; pullError = ''; pullReadError = ''; pullReadSlow = false;
		const slowTimer = setTimeout(() => { if (!disposed) pullReadSlow = true; }, 5_000);
		void untrack(() => changesClient.readPullReview(id, requested.ref)).then(result => {
			if (!disposed) pullReview = result;
		}, error => {
			if (!disposed) pullReadError = pullReviewReadProblem(error);
		}).finally(() => {
			clearTimeout(slowTimer);
			if (!disposed) { pullBusy = false; pullReadSlow = false; }
		});
		return () => { disposed = true; clearTimeout(slowTimer); };
	});
	$effect(() => {
		const requested=source, version=pullReview?.version, account=pullReview?.account, path=selected?.path, mode=pullMode;
		pullReview?.reviewed;
		const reveal=path===revealedPath; attempt;
		if(requested.kind!=='pull')return;
		file=undefined;pullFile=undefined;fileError='';
		if (!version || !account || !path) return;
		let disposed=false;
		void client.readPullReviewFile({projectId,source:requested,version,account,path,mode,reveal}).then(result=>{if(!disposed){file=result;pullFile=result;}},error=>{if(!disposed)fileError=changeReadProblem(error);});
		return ()=>{disposed=true;};
	});
	async function rememberPull() {
		if(source.kind!=='pull'||!pullReview)return;
		pullBusy=true;pullError='';
		try{pullReview=await client.rememberPullReview({projectId,source,version:pullReview.version,account:pullReview.account});}catch(error){pullError=changeReadProblem(error);}finally{pullBusy=false;}
	}
</script>

{#snippet delta(additions: number, deletions: number)}
	<span class="delta" aria-label={`${additions} added, ${deletions} removed`}>
		<span class="text-(--chat-success)">+{additions}</span> <span class="text-(--chat-danger)">−{deletions}</span>
	</span>
{/snippet}

{#snippet fileNavigation()}
	<Button size="icon" variant="ghost" disabled={selectedIndex <= 0} aria-label="Previous file" title="Previous file (Alt+[)" aria-keyshortcuts="Alt+[" onclick={() => moveFile(-1)}><ChevronLeftIcon /></Button>
	<Button size="icon" variant="ghost" disabled={selectedIndex < 0 || selectedIndex >= files.length - 1} aria-label="Next file" title="Next file (Alt+])" aria-keyshortcuts="Alt+]" onclick={() => moveFile(1)}><ChevronRightIcon /></Button>
{/snippet}

<Dialog.Root open onOpenChange={open => { if (!open) onclose(); }}>
	<Dialog.Content showCloseButton={false} bind:ref={contentRef} data-project-changes onkeydown={fileShortcut}
		onOpenAutoFocus={event => { opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined; event.preventDefault(); closeButton?.focus(); }}
		onCloseAutoFocus={event => { if (opener?.isConnected && !contentRef?.contains(opener)) { event.preventDefault(); opener.focus(); } }}
		class="changes-dialog inset-0 flex h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 ring-0 sm:max-w-none motion-reduce:animate-none motion-reduce:transition-none">
		{#if !wide.current}
			<Dialog.Title class="sr-only">{heading} · Changes</Dialog.Title>
			<PhoneCodeHeader title={selected?.path.split('/').at(-1) ?? 'Changes'} subtitle={`${selected?.status ?? 'Changes'} · ${working ? phoneRootName : source.kind === 'task' ? source.taskId : pull ? 'Pull request' : 'Commit'} · ${selected ? parentFolder(selected.path) || 'Root' : ''}`} checkoutState={working ? 'dirty' : 'neutral'} ondetails={() => detailsOpen = true} {detailsOpen} onsearch={() => { fileQuery = ''; searchOpen = true; }} {onclose} closeLabel="Close changes" actions={headerActions} bind:closeButton />
			<PhoneCodeSheet bind:open={detailsOpen} title="Change details">
				<p class="font-semibold">{phoneHeading}</p>{#if pullReview}<PullReviewDetails review={pullReview}/>{/if}{#if list}<p>{counts.files} files · {@render delta(counts.additions, counts.deletions)}</p>{/if}
				{#if selected}<p class="font-mono text-xs">{selected.previousPath ? `${selected.previousPath} → ` : ''}{selected.path}</p><p>{selected.status} · {@render delta(selected.additions,selected.deletions)}</p>{/if}
				{#if source.kind === 'task' && taskList?.commits.length && picker}<label>Commit to review<select class="commit-picker w-full" value={picker.commit?.hash ?? ''} onchange={selectCommit}>{#if picker.allowAll}<option value="">All commits</option>{/if}{#each taskList.commits as commit (commit.hash)}<option value={commit.hash}>{commit.hash.slice(0,8)} · {commit.subject || 'Untitled commit'}</option>{/each}</select></label>{:else if source.kind === 'commit'}<code>{source.hash}</code>{/if}
				{#if working}<Button variant="outline" disabled={refreshing} onclick={refresh}>Refresh</Button>{/if}
			</PhoneCodeSheet>
			<PhoneCodeSheet bind:open={searchOpen} title="Go to file"><input class="file-query" aria-label="Filter changed files" placeholder="Filter changed files…" bind:value={fileQuery}/><p class="text-xs text-(--chat-fg-muted)">{viewedCount} of {files.length} viewed</p>{#each groups as group (group.folder)}{@const matches = group.entries.filter(({file})=>file.path.toLowerCase().includes(fileQuery.toLowerCase()))}{#if matches.length}<h3 class="font-semibold text-xs">{group.folder || 'Root'}</h3>{#each matches as {file:row} (row.path)}<div class="flex items-center gap-2"><Button variant="outline" class="flex-1 min-w-0 justify-start whitespace-normal text-left" aria-current={selected?.path===row.path ? 'true':undefined} onclick={()=>{chooseFile(row.path);searchOpen=false;}}>{row.path} {@render delta(row.additions,row.deletions)}</Button><label class="sheet-viewed"><input type="checkbox" aria-label={`Viewed ${row.path}`} checked={rowViewed(row)} onchange={event=>toggleViewed(row,event.currentTarget.checked)}/></label></div>{/each}{/if}{/each}</PhoneCodeSheet>
		{:else}<header class="changes-header" class:working-header={working}>
			<Button bind:ref={closeButton} size="icon" variant="ghost" aria-label="Close changes" title="Close changes (Escape)" onclick={onclose}><XIcon /></Button>
			<div class="changes-title">
				<div class="flex min-w-0 items-center gap-2">
					<nav aria-label="Code view" class="view-label"><span aria-current="page">{pull ? "Pull request" : "Changes"}</span>{#if onfiles}<button onclick={onfiles}>Files</button>{/if}</nav>
					{#if source.kind === 'task' && taskTitle}<span class="task-id-chip shrink-0">{source.taskId}</span>{/if}
					<Dialog.Title class={working ? 'text-sm font-semibold' : 'truncate text-sm font-semibold'} title={heading}>{heading}</Dialog.Title>
				</div>
				{#if list}
					<p class="summary" aria-live="polite">{source.kind === 'task' && taskList ? `${taskList.commits.length} ${taskList.commits.length === 1 ? 'commit' : 'commits'} · ` : ''}{counts.files}{list.truncated ? '+' : ''} {counts.files === 1 ? 'file' : 'files'} · {@render delta(counts.additions, counts.deletions)}</p>
				{/if}
			</div>
			<div class="changes-options">
				{#if pull}<Button size="sm" variant="outline" onclick={()=>detailsOpen=true}>Details</Button>{/if}
				{#if working}<Button size="sm" variant="outline" disabled={refreshing} onclick={refresh}>{refreshing ? 'Refreshing…' : 'Refresh'}</Button>{/if}
				{#if source.kind === 'task' && taskList?.commits.length && picker}
					<label class="min-w-0">
						<span class="sr-only">Commit to review</span>
						<select value={picker.commit?.hash ?? ''} onchange={selectCommit} class="commit-picker">
							{#if picker.allowAll}<option value="">All commits</option>{/if}
							{#each taskList.commits as commit (commit.hash)}<option value={commit.hash}>{commit.hash.slice(0, 8)} · {commit.subject || 'Untitled commit'}</option>{/each}
						</select>
					</label>
				{:else if source.kind === 'commit'}
					<code class="px-2 text-xs text-(--chat-fg-muted)" title={source.hash}>{source.hash.slice(0, 12)}</code>
				{/if}
				{#if wide.current && files.length}
					<div class="layout-picker" role="group" aria-label="Diff layout">
						<Button size="sm" variant="ghost" aria-pressed={layout === 'unified'} onclick={() => preferSplit = false}>Unified</Button>
						<Button size="sm" variant="ghost" aria-pressed={layout === 'split'} onclick={() => preferSplit = true}>Split</Button>
					</div>
				{/if}
			</div>
		</header>{/if}
		{#if pull}
			{#if wide.current}<PhoneCodeSheet bind:open={detailsOpen} title="Pull request details">{#if pullReview}<PullReviewDetails review={pullReview}/>{/if}</PhoneCodeSheet>{/if}
			<div class="flex flex-wrap items-center gap-1 border-b border-(--chat-border) px-2 py-1">
				<Button size="sm" variant={pullMode==='all' ? "secondary" : "ghost"} aria-pressed={pullMode==='all'} onclick={()=>{pullMode='all';chosenPath=undefined;}}>All changes</Button>
				<Button size="sm" variant={pullMode==='since' ? "secondary" : "ghost"} disabled={!pullReview?.reviewed} aria-pressed={pullMode==='since'} onclick={()=>{pullMode='since';chosenPath=undefined;}}>Since my review</Button>
				<Button size="sm" variant="outline" disabled={pullBusy} onclick={refresh}>Refresh</Button>
 {#if agentRead?.helpSupported}<Button size="sm" variant="outline" aria-pressed={helpOpen} onclick={()=>helpOpen=!helpOpen}>Ask about pull request</Button>{/if}
				<Button size="sm" variant="outline" disabled={pullBusy||!pullReview||!!pullReview.error||!!pullReadError} onclick={()=>void rememberPull()}>Remember version</Button>
			</div>
			{#if pullSubmit && pullReview && source.kind==='pull'}<PullDraftPanel {client} {projectId} {source} review={pullReview} {backendName} path={selected?.path} file={pullFile} mode={pullMode} {requestedAnchor} {requestedThread} bind:open={draftOpen} bind:draftItems={pullDraftItems} onposted={refresh}/>{/if}
			{#if agentRead && pullReview}<PullAgentReadCard response={agentRead} busy={agentBusy} canStart={!pullReview.error && ['OPEN','DRAFT'].includes(pullReview.state)} onstart={()=>void changeAgentNote('start')} onfile={path=>{pullMode='all';chooseFile(path);}}/>{/if}
			{#if pullError}<p class="change-notice" role="alert">{pullError}</p>{/if}
			{#if pullReview && (pullReadError || pullReview.error)}<div class="empty-state" role="alert"><p>{pullReadError ? `${pullReadError} Showing the last read version.` : pullReview.error}</p><Button size="sm" variant="outline" disabled={pullBusy} onclick={refresh}>Retry</Button></div>{/if}
			{#if pullReview && pullReadSlow}<p class="change-notice" role="status">Still fetching pull request changes…</p>{/if}
			{#if pullReview?.reviewed}<p class="change-notice">Private review remembered {exactTime(pullReview.reviewed.at)}. Nothing is posted to GitHub.</p>{/if}
		{/if}
		<Dialog.Description class="sr-only">Read-only changes in this project. Alt plus left or right bracket changes file. Alt plus Up or Down moves between changes in the diff.</Dialog.Description>
		{#if picker?.reason}<p class="change-notice" role="status">{picker.reason}</p>{/if}
		{#if repository === false && !pull}
			<p class="empty-state" role="status">This project has no Git repository to review.</p>
		{:else if taskError || commitError || workingError}
			<div class="empty-state" role="alert"><p>{taskError || commitError || workingError}</p><Button size="sm" variant="outline" onclick={refresh}>Retry</Button></div>
		{:else if taskList && !taskList.commits.length}
			<p class="empty-state" role="status">No commits have been attributed to this task yet.</p>
		{:else if pull && pullReadError && !list}
			<div class="empty-state" role="alert"><p>{pullReadError}</p><Button size="sm" variant="outline" onclick={refresh}>Retry</Button></div>
		{:else if !list}
			<p class="empty-state" role="status">{pull ? pullReadSlow ? 'Still fetching pull request changes… Large repositories can take a few minutes.' : 'Fetching pull request changes…' : 'Reading changes…'}</p>
		{:else if !files.length || !selected}
			<p class="empty-state" role="status">{working ? 'No uncommitted changes' : pull ? 'No file changes in this comparison.' : `No file changes in this ${commitHash ? 'commit' : 'task range'}.`}</p>
		{:else}
			{#if list.truncated}<p class="change-notice" role="status">Showing the first {files.length} changed files. Totals are for these files only.</p>{/if}
			<div class="review-body">
				{#if wide.current}
					<nav class="file-rail" aria-label="Changed files">
						<div class="file-rail-heading"><span>Changed files</span><span>{viewedCount} of {files.length} viewed</span></div>
						{#each groups as group (group.folder)}
							<section class="file-group" aria-label={group.folder || 'Project root'}>
								<h3><FolderIcon size={14} aria-hidden="true" />{group.folder || '(project root)'}</h3>
								<ul>
									{#each group.entries as { file: row, name, index } (row.path)}
										<li class:current={selectedIndex === index}>
											<button class="file-select" aria-current={selectedIndex === index ? 'true' : undefined} title={row.path} onclick={() => chooseFile(row.path)}
												aria-label={`${name}, ${row.status}, ${row.additions} added, ${row.deletions} removed${row.binary ? ', binary' : ''}`}>
												<span class="status-tile" data-status={row.status} aria-hidden="true">{statusLetter[row.status]}</span>
												<span class="file-name">{name}</span>
												{@render delta(row.additions, row.deletions)}
											</button>
											<input type="checkbox" class="viewed-checkbox" aria-label={`Viewed ${name}`} checked={rowViewed(row)} onchange={event => toggleViewed(row, event.currentTarget.checked)} />
										</li>
									{/each}
								</ul>
							</section>
						{/each}
					</nav>
				{/if}
				<section class="file-review" aria-label="Selected file changes">
					{#if !wide.current}<div class="phone-file-row">
						<Button size="icon" variant="ghost" disabled={selectedIndex <= 0} aria-label="Previous file" title="Previous file (Alt+[)" aria-keyshortcuts="Alt+[" onclick={() => moveFile(-1)}><ChevronLeftIcon /></Button>
						<span>File {selectedIndex + 1} of {files.length} · {@render delta(selected.additions,selected.deletions)}</span><label class="viewed-option"><input type="checkbox" checked={isViewed} onchange={event => toggleViewed(selected!,event.currentTarget.checked)}/>Viewed</label>
						<Button size="icon" variant="ghost" disabled={selectedIndex >= files.length - 1} aria-label="Next file" title="Next file (Alt+])" aria-keyshortcuts="Alt+]" onclick={() => moveFile(1)}><ChevronRightIcon /></Button>
					</div>{:else}<div class="file-header">
						<div class="file-path" aria-live="polite" title={selected.path}>
							{#if selected.previousPath}<span class="text-(--chat-fg-muted)">{selected.previousPath} → </span>{/if}{selected.path}
							<span class="file-position">File {selectedIndex + 1} of {files.length} · {@render delta(selected.additions, selected.deletions)}</span>
						</div>
						<div class="file-actions">
							<label class="viewed-option"><input type="checkbox" checked={isViewed} onchange={event => toggleViewed(selected!, event.currentTarget.checked)} />Viewed</label>
							<div class="file-navigation" role="group" aria-label="Navigate files">{@render fileNavigation()}</div>
						</div>
					</div>{/if}
					{#if pullMode==='since' && pullReview?.sinceFiles?.find(row=>row.path===selected?.path)?.replayConflict}<p class="change-notice">The earlier version conflicts with the new base. Showing the full old and new file.</p>{/if}
					{#if fileError}
						<div class="empty-state" role="alert"><p>{fileError}</p><Button size="sm" variant="outline" onclick={refresh}>Retry</Button></div>
					{:else if !display}
						<p class="empty-state" role="status">Reading file…</p>
					{:else if display.kind === 'sensitive'}
						<div class="empty-state"><p>Hidden by default. This diff may contain sensitive material.</p><Button size="sm" variant="outline" onclick={() => revealedPath = selected?.path}>Show</Button></div>
					{:else if display.kind === 'binary'}
						<p class="empty-state" role="status">This is a binary or non-text file. There is no text diff to show.</p>
					{:else if display.kind === 'patch'}
						<p class="change-notice" role="status">This file is too large to compare. {display.patch ? display.truncated ? 'Showing a truncated patch.' : 'Showing the plain patch.' : 'No patch is available.'}</p>
						{#if display.patch}
							<!-- svelte-ignore a11y_no_noninteractive_tabindex (the scrollable patch needs keyboard focus) -->
							<pre class="plain-patch" tabindex="0" role="region" aria-label="Plain patch">{display.patch}</pre>
						{/if}
					{:else if display.kind === 'text'}
						<p class="change-notice" role="status">This file exceeds the interactive viewer limit. Showing the file sides as plain text.</p>
						<div class="plain-sides">
							<!-- svelte-ignore a11y_no_noninteractive_tabindex (the scrollable text needs keyboard focus) -->
							<pre class="plain-patch" tabindex="0" role="region" aria-label="Before">{display.before}</pre>
							<!-- svelte-ignore a11y_no_noninteractive_tabindex (the scrollable text needs keyboard focus) -->
							<pre class="plain-patch" tabindex="0" role="region" aria-label="After">{display.after}</pre>
						</div>
					{:else}
						{#key selected.path}
							{#await loadCodeComparison()}
								<p class="empty-state" role="status">Opening diff…</p>
							{:then { default: CodeComparison }}
								<CodeComparison onExplain={agentRead?.helpSupported&&pullMode==='all'&&!pullFile?.sensitive?question=>{explain={question};helpOpen=true;}:undefined} pullAgentNotes={inlineAgentNotes} onAgentNote={(id,action)=>void changeAgentNote(action,id)} pullDrafts={pullSubmit&&pullMode==='all'?pullDraftItems.filter(item=>item.kind==='line'&&item.anchor.path===selected?.path):undefined} onPullAnchor={pullSubmit && pullMode==='all' ? anchor=>{requestedAnchor=anchor;draftOpen=true;} : undefined} onPullReply={pullSubmit ? thread=>{requestedThread={id:thread};draftOpen=true;} : undefined} pullThreads={pullFile?.threads} phoneHeader bind:phoneActions path={selected.path} {layout} {lineReview} beforeLabel="Before" afterLabel="After" before={{ content: display.before, truncated: false }} after={{ content: display.after, truncated: false }} />
							{:catch}
								<p class="empty-state" role="alert">Could not load the diff viewer. Reload the app to try again.</p>
							{/await}
						{/key}
					{/if}
				{#if pullFile}<PullReviewThreads threads={pullFile.threads.filter(row=>row.line===null || display?.kind!=="compare")} title="Earlier threads"/>{/if}
				</section>
				{#if agentRead?.helpSupported&&pullReview&&source.kind==='pull'}<PullReviewHelp {client} {projectId} {source} review={pullReview} notes={agentRead} canDraft={pullSubmit} wide={wide.current} bind:open={helpOpen} {explain} onrefresh={next=>{pullReview=next;}}/>{/if}
				{#if review}<CodeReviewTray compactPhone session={review} onrecheck={recheckComments} ondraft={() => void draftInChat()} inlineEditor={!!lineReview && !!review.editor && sameReviewSource(lineReview.source, review.editor.source) && lineReview.path === review.editor.anchor.path} />{/if}
			</div>
		{/if}
		{#if agentRead?.helpSupported&&pullReview&&source.kind==='pull'&&!files.length}<div class="review-body"><PullReviewHelp {client} {projectId} {source} review={pullReview} notes={agentRead} canDraft={pullSubmit} wide={wide.current} bind:open={helpOpen} {explain} onrefresh={next=>{pullReview=next;}}/></div>{/if}
		{#if review && (!files.length || !selected) && (review.comments.length || review.editor)}<CodeReviewTray compactPhone session={review} onrecheck={recheckComments} ondraft={() => void draftInChat()} />{/if}
	</Dialog.Content>
</Dialog.Root>

<style>
	.changes-header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: max(6px, env(safe-area-inset-top)) max(10px, env(safe-area-inset-right)) 7px max(10px, env(safe-area-inset-left)); border-bottom: 1px solid transparent; border-image: var(--chat-grad) 1; background: var(--chat-surface); }
	.changes-title { min-width: 0; flex: 1; }
	.view-label { border: 1px solid var(--chat-border); background: var(--chat-surface-2); border-radius: 7px; padding: 3px 7px; font-size: .75rem; font-weight: 600; }
	.view-label { display:flex; gap:8px; align-items:center; }
	.view-label button { color:var(--chat-fg-muted); }
	.view-label button:hover { text-decoration:underline; }
	.summary, .file-position { margin-top: 1px; color: var(--chat-fg-muted); font-size: 12px; }
	.changes-options { display: flex; gap: 8px; align-items: center; min-width: 0; }
	.commit-picker, .layout-picker { max-width: min(32vw, 20rem); background: var(--chat-surface-2); border: 1px solid var(--chat-border); border-radius: 7px; }
	.commit-picker { min-height: 34px; padding: 0 6px; }
	.layout-picker { display: flex; padding: 2px; }
	.layout-picker :global(button[aria-pressed='true']) { background: var(--chat-bg); box-shadow: inset 0 0 0 1px var(--chat-border); }
	.review-body { min-height: 0; flex: 1; display: flex; }
	.file-rail { flex: 0 0 clamp(13rem, 23vw, 18rem); overflow: auto; border-inline-end: 1px solid var(--chat-border); padding: 10px 8px; background: var(--chat-surface); }
	.file-rail-heading { display: flex; justify-content: space-between; gap: 4px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .02em; padding: 3px 4px 8px; color: var(--chat-fg-muted); }
	.file-group h3 { display: flex; align-items: center; gap: 6px; padding: 6px 5px; font-size: 12px; overflow-wrap: anywhere; color: var(--chat-fg-muted); }
	.file-group li { display: flex; align-items: center; margin-bottom: 1px; border-radius: 7px; padding-inline-end: 8px; }
	.file-group li:hover, .file-group li.current { background: var(--chat-surface-2); }
	.file-group li.current { box-shadow: inset 2px 0 var(--accent-2); }
	.file-select { flex: 1; min-width: 0; display: flex; align-items: center; gap: 7px; padding: 6px 8px; min-height: 34px; border-radius: 7px; text-align: left; font-size: 12px; }
	.file-name { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.status-tile { color: var(--chat-warning); background: color-mix(in oklab, currentColor 15%, transparent); width: 1.25rem; height: 1.25rem; text-align: center; line-height: 1.25rem; border-radius: 5px; font-size: 10px; font-weight: 700; }
	.status-tile[data-status='added'] { color: var(--chat-success); }
	.status-tile[data-status='deleted'] { color: var(--chat-danger); }
	.status-tile[data-status='renamed'] { color: var(--accent-2); }
	.delta { font-family: var(--font-mono); white-space: nowrap; font-size: 11px; }
	.viewed-checkbox, .viewed-option input { accent-color: var(--accent-2); }
	.file-review { display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; }
	.file-header { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 0 8px; background: var(--chat-bg); border-bottom: 1px solid var(--chat-border); }
	.file-path { font: 600 12px var(--font-mono); min-width: 0; overflow-wrap: anywhere; padding: 5px; }
	.file-position { display: block; font: 11px var(--font-sans); }
	.file-actions, .file-navigation { display: flex; align-items: center; }
	.file-actions { gap: 4px; }
	.viewed-option { display: flex; align-items: center; gap: 4px; font-size: 12px; }
	.empty-state { color: var(--chat-fg-muted); padding: 20px; }
	.empty-state :global(button) { margin-top: 8px; }
	.change-notice { margin: 0; padding: 7px 12px; border-bottom: 1px solid var(--chat-border); background: var(--chat-surface-2); color: var(--chat-fg-muted); font-size: 12px; }
	.plain-patch { overflow: auto; margin: 0; padding: 14px; font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
	.plain-sides { overflow: auto; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
	@media (max-width: 640px) {
		.working-header { display:grid; grid-template-columns:auto minmax(0,1fr) auto; column-gap:8px; }
		.working-header > :global(button) { grid-area:1 / 1; }
		.working-header .changes-title, .working-header .changes-title > div { display:contents; }
		.working-header .view-label { grid-area:1 / 2; justify-self:start; }
		.working-header .changes-options { grid-area:1 / 3; }
		.working-header :global([data-slot="dialog-title"]), .working-header .summary { grid-column:1 / -1; }
		.working-header .changes-options :global(button) { min-height:44px; }
		.changes-header { gap: 4px; }
		.changes-options:has(select) { flex: 1 0 100%; padding-inline-start: 4px; }
		.commit-picker { max-width: 90vw; min-height: 44px; }
		.file-header { flex-wrap: wrap; gap: 0; }
		.file-path { flex: 1; }
		.viewed-option { min-height: 44px; }
		.file-navigation :global(button), .changes-header > :global(button) { min-width: 44px; min-height: 44px; }
		.plain-sides { grid-template-columns: minmax(0, 1fr); }
		.review-body { flex-direction:column; }
		.phone-file-row { display:flex; align-items:center; justify-content:space-between; gap:4px; padding:0 4px; border-bottom:1px solid var(--chat-border); font-size:12px; color:var(--chat-fg-muted); }
		.phone-file-row :global(button) { min-height:44px; min-width:44px; }
		.sheet-viewed { display:grid; place-items:center; width:44px; min-height:44px; flex:none; }
		.sheet-viewed input { accent-color:var(--accent-2); }
		.file-query { min-height:44px; border:1px solid var(--chat-border); border-radius:7px; padding:6px 9px; font-size:16px; }
	}
</style>
