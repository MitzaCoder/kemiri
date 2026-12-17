<script lang="ts">
 import { useCodeDock } from '#lib/code/code-dock.js';
 const dock = useCodeDock();
 import { page } from "$app/state";
 import CodeTabs from '../files/CodeTabs.svelte';
 import { useCodeTabNavigation } from '#lib/code/code-tab-navigation.svelte.js';
 import { diffTabFromUrl, diffTabHref } from '#lib/code/code-tab-route.js';
 import { useCodeChips,hiddenCodePath } from "#lib/code/code-chips.js";
 import type { CodeContextAnchor } from "@kemiri/protocol";
	import { onMount, untrack } from 'svelte';
	import { Text } from '@codemirror/state';
	import { useCodeResume, initialResume, resumeScroll } from '#lib/code/code-resume-context.js';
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
	import PullOverviewPage from './PullOverviewPage.svelte';
	import PullBarActions from './PullBarActions.svelte';
	import PullMoreMenu from './PullMoreMenu.svelte';
	import { createPullOverview } from './pull-overview.svelte.js';
	import { glanceParts, ordinal, readingLabel, readingOrderRanks, readingStart } from '#lib/code/pull-reading.js';
	import PullReviewThreads from './PullReviewThreads.svelte';
	import PullPhoneBar from './PullPhoneBar.svelte';
	import PullPhoneDock from './PullPhoneDock.svelte';
	import type { PullDockState } from './PullDraftPanel.svelte';
	import { projectAdvancedHref } from '#lib/settings.js';
	import { copyText } from '#lib/clipboard.js';
	import { codeRangeChip } from '#lib/code/code-chips.js';
	import CodeReviewTray from '../review/CodeReviewTray.svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import type { HarnessClient } from '@kemiri/client';
	import type { CodeRoot, ChangedFile, ChangeRequestSource, PullReviewSource, PullReviewSnapshot, PullReviewReadFileResponse, PullDraftAnchor, PullDraftItem, PullReviewNotesResponse, PullReviewNotesRequest } from '@kemiri/protocol';
	import XIcon from '@lucide/svelte/icons/x';
	import ChangedFileTree from './ChangedFileTree.svelte';
	import ChangedFileListResize from './ChangedFileListResize.svelte';
	import { orderChangedFiles } from '#lib/code/changed-file-tree.js';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import SparklesIcon from '@lucide/svelte/icons/sparkles';
	import CheckIcon from '@lucide/svelte/icons/check';
	import { captureQuickOpen } from '#lib/code/quick-open.js';
	import { focusCodeView } from '#lib/code/code-chat.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { slide } from 'svelte/transition';
	import { loadCodeComparison } from '#lib/code/load-viewer.js';
	import { changeCommitPicker, changeCounts, changeFileDisplay, changeReadProblem, pullReviewReadProblem,
		readViewedChanges, setChangeViewed, viewedChangePrefix, refreshedWorkingSelection, workingChangeHeading, type ChangeFile, type ChangeList } from '#lib/code/project-changes.js';

	let { railOnly=false, routeUrl, backendId, client, projectId, repository, source, taskTitle, rootName, taskId, sourceThreadId, onclose, onfiles, onquickopen, agentNotesSupported=false,pullSubmit=false,backendName="Backend" , chatDockOpen = false }: {
		railOnly?:boolean;routeUrl?:URL;agentNotesSupported?:boolean;pullSubmit?:boolean;backendName?:string;backendId: string; client: HarnessClient; projectId: string; repository?: boolean; source: ChangeRequestSource | PullReviewSource; rootName?: string;
		taskTitle?: string; taskId?: string; sourceThreadId?: string; onclose: () => void; onfiles?: () => void; onquickopen?: (root?: CodeRoot) => void;
		chatDockOpen?: boolean;
	} = $props();

	const resume = useCodeResume();
	const tabs=useCodeTabNavigation();
	const viewUrl=$derived(routeUrl??new URL(page.url.href));
	const linkedDiff=$derived(diffTabFromUrl(viewUrl));
	const resumeSlot = untrack(() => `changes:${JSON.stringify(source)}`);
	const remembered = initialResume<{query:string;hideViewed:boolean;width:number;collapsed:string[];split:boolean;mode:'all'|'since';commit?:string;path?:string} | undefined>(resume, resumeSlot, undefined);
	const scrollRail = resumeScroll(resume, `${resumeSlot}:scroll`);
	const working = $derived(source.kind === 'working');
	const pull = $derived(source.kind === 'pull');
	let requestedAnchor=$state.raw<PullDraftAnchor>();
	let requestedThread=$state.raw<{id:string}>();
	let pullDraftItems=$state.raw<PullDraftItem[]>([]);
	let draftOpen=$state(false);
	let pullReview = $state.raw<PullReviewSnapshot>();
	const overview = createPullOverview(() => client, () => projectId, () => pullReview);
	let pullMode = $state<'all' | 'since'>(untrack(()=>linkedDiff?.mode==='since'||(!linkedDiff&&remembered?.mode==='since')?'since':'all'));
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
  if (railOnly || !agentNotesSupported || !pullReview || source.kind !== 'pull') return;
  const timer = setInterval(() => void changeAgentNote('get'), 2000);
  untrack(() => void changeAgentNote('get'));
  return () => clearInterval(timer);
 });
	const reviewSource = $derived<CodeReviewSource | undefined>(source.kind === 'pull' ? undefined : source.kind === 'working' ? { kind: 'working', root: codeRootKey(source.root), name: (rootName ?? codeRootKey(source.root)).slice(0, 256) } : source);
	const review = untrack(() => reviewSource ? new CodeReviewSession(reviewSource, backendId, projectId, client, source.kind === 'task' ? source.taskId : taskId, sourceThreadId) : undefined);
	$effect(() => { if(!railOnly)review?.persist(); });
	const wide = new MediaQuery('(min-width: 641px)');
	/** The Quiet bar and dock design: a phone-width pull request review. Wide screens keep the overview band and toolbar. */
	const phonePull = $derived(pull && !wide.current);
	let dockState = $state.raw<PullDockState>();
	/** The wide pull request opens on a pinned Overview tab. The address decides: no diff in it means Overview. */
	const pullStartedSlot = untrack(() => source.kind === 'pull' ? `pull-started:${source.ref}` : '');
	let pullStarted = $state(untrack(() => !!pullStartedSlot && !!resume?.get<boolean>(pullStartedSlot)));
	// A pull request already started reopens in the code, where the reader left off; the Overview is for the first visit.
	let pendingResume = $state(untrack(() => source.kind === 'pull' && !linkedDiff && pullStarted));
	const overviewMode = $derived(pull && wide.current && !!tabs);
	const overviewShown = $derived(overviewMode && !linkedDiff && !pendingResume);
	$effect(() => { if (linkedDiff) { pendingResume = false; if (pull && !railOnly) pullStarted = true; } });
	$effect(() => { if (pullStartedSlot && pullStarted) resume?.set(pullStartedSlot, true); });
	let pickedLine = $state<number>();
	let barHidden = $state(false);
	let tabsOpen = $state(false);
	let tabCount = $state(0);
	let phoneSection = $state<HTMLElement>();
	let focusFileFilter = $state(false);
	// Scrolling down in the code tucks the bar and the notices away; scrolling up brings them back. The dock stays.
	$effect(() => {
		const section = phoneSection;
		if (!section || !phonePull || matchMedia('(prefers-reduced-motion: reduce)').matches && false) return;
		const last = new WeakMap<EventTarget, number>();
		const onscroll = (event: Event) => {
			const el = event.target;
			if (!(el instanceof HTMLElement) || !el.matches('.cm-scroller, .plain-patch')) return;
			const y = el.scrollTop, before = last.get(el) ?? y;
			if (y > before + 4 && y > 44) barHidden = true; else if (y < before - 4 || y < 8) barHidden = false;
			last.set(el, y);
		};
		section.addEventListener('scroll', onscroll, true);
		return () => section.removeEventListener('scroll', onscroll, true);
	});
	$effect(() => { selected?.path; pullMode; untrack(() => { barHidden = false; pickedLine = undefined; }); });
	let detailsOpen = $state(false);
	let searchOpen = $state(false);
	let fileQuery = $state(remembered?.query ?? '');
	let hideViewed = $state(remembered?.hideViewed ?? false);
	let fileListWidth = $state(remembered?.width ?? 240);
	let collapsedFolders = $state.raw(new Set<string>(Array.isArray(remembered?.collapsed) ? remembered.collapsed : []));
	let phoneActions = $state<CodeViewAction[]>([]);
	
	let preferSplit = $state(remembered?.split ?? false);
	let diffWidth = $state(0);
	const layout = $derived(wide.current && preferSplit && (!chatDockOpen || !diffWidth || diffWidth >= 720) ? 'split' : 'unified');
	let taskList = $state.raw<ChangeList>();
	let workingList = $state.raw<ChangeList>();
	let workingError = $state('');
	let refreshing = $state(false);
	let revealedPath = $state<string>();
	let commitList = $state.raw<ChangeList>();
	let chosenCommit = $state<string | undefined>(untrack(()=>linkedDiff?.commitHash ?? remembered?.commit));
	let chosenPath = $state<string | undefined>(untrack(()=>linkedDiff?.path ?? remembered?.path));
	let file = $state.raw<ChangeFile>();
	let taskError = $state('');
	let commitError = $state('');
	let fileError = $state('');
	let attempt = $state(0);
	let viewed = $state.raw(new Set<string>());

	let closeButton = $state<HTMLButtonElement | null>(null);
	

	const picker = $derived(taskList ? changeCommitPicker(taskList, chosenCommit) : undefined);
	const commitHash = $derived(source.kind === 'commit' ? source.hash : picker?.commit?.hash);
	const activeSource = $derived.by((): ChangeRequestSource | undefined => {
		if (source.kind === 'working') return source;
		if (commitHash) return { kind: 'commit', hash: commitHash };
		if (source.kind === 'task' && picker?.allowAll) return source;
	});
	const list = $derived(pull ? pullReview ? { commits: pullReview.commits, files: pullMode === "since" ? pullReview.sinceFiles ?? [] : pullReview.files, truncated: pullReview.truncated } : undefined : working ? workingList : commitHash ? commitList : taskList);
	const files = $derived(orderChangedFiles(list?.files ?? [], row => row.path));
	const counts = $derived(changeCounts(files));
	/** The pre-read's order, once it is ready and not out of date. */
	const readOrder = $derived(agentRead?.read?.status === 'ready' && !agentRead.stale ? agentRead.read.risks : []);
	const ranks = $derived(readingOrderRanks(readOrder.map(risk => risk.path)));
	const treeGroups = $derived([{key: 'changes', entries: files.map(file => ({key:file.path,file,viewed:rowViewed(file),rank:pull?ranks.get(file.path):undefined}))}]);
	const selected = $derived(overviewShown ? undefined : files.find(row => row.path === chosenPath) ?? (tabs && linkedDiff ? undefined : files.find(row => !row.binary) ?? files[0]));
 const missingDiff=$derived(!!tabs&&!!linkedDiff&&!!list&&!selected);
 function rowHref(path:string){return diffTabHref(new URL(viewUrl.href),{path,...(source.kind==='task'&&commitHash?{commitHash}:{}),...(pull?{mode:pullMode}:{})});}
 $effect(()=>{const row=selected;if(tabs&&!railOnly&&row&&!linkedDiff){const href=rowHref(row.path);untrack(()=>void tabs.openDiff(href));}});
 $effect(()=>{if(tabs&&list){const url=new URL(viewUrl.href),rows=files.map(row=>({href:rowHref(row.path),viewed:rowViewed(row),deleted:row.status==='deleted'}));untrack(()=>tabs.publishDiffMarks(url,rows));}});
 $effect(()=>{if(!railOnly&&(review?.editor || draftOpen && requestedAnchor))untrack(()=>resume?.keepActive());});
	const selectedIndex = $derived(selected ? files.indexOf(selected) : -1);
	$effect(() => {
		resume?.set(resumeSlot, {query:fileQuery, hideViewed, width:fileListWidth, collapsed:[...collapsedFolders].slice(-200),split:preferSplit,mode:pullMode,commit:chosenCommit,path:selected?.path ?? chosenPath});
		
	});
	const prefix = $derived(activeSource && activeSource.kind !== 'working' && list ? viewedChangePrefix(backendId, projectId, activeSource, list) : '');
	function rowViewed(row: ChangedFile): boolean { return pull ? !!pullReview?.viewed.some(mark => mark.path === row.path && mark.contentHash === row.contentHash) : viewed.has(prefix + row.path); }
	const isViewed = $derived(selected ? rowViewed(selected) : false);
	const display = $derived(file ? changeFileDisplay(file) : undefined);
 const pullBarActions = $derived<CodeViewAction[]>([
		{label:'About this pull request',disabled:!pullReview,run:()=>detailsOpen=true},
		{label:'Since my review',pressed:pullMode==='since',disabled:pullMode!=='since'&&!pullReview?.reviewed,run:()=>choosePullMode(pullMode==='since'?'all':'since')},
		...phoneActions.filter(action=>action.label==='Wrap lines'),
		{label:'Refresh',disabled:pullBusy,run:refresh},
		...(tabCount?[{label:`Open files · ${tabCount}`,run:()=>tabsOpen=true}]:[]),
		{label:'Remember this version',disabled:pullBusy||!pullReview||!!pullReview.error||!!pullReadError,run:()=>void rememberPull()},
	]);
 const headerActions = $derived<CodeViewAction[]>([
		...(display?.kind === 'compare' ? phoneActions : []),
		...(review ? [{label:'Review comments',run:()=>{review?.openTray();void recheckComments();}}] : []),
		...(onfiles ? [{label:'Files',run:()=>onfiles?.()}] : []),
		...(working ? [{label:'Refresh',disabled:refreshing,run:refresh}] : []),
	]);
	const chips = useCodeChips();
	/** Wide pull request top bar: the glance line, Ask and Review, Layout and More. */
	const pullHeader = $derived(pull && wide.current && !!pullReview);
	const glance = $derived(pullReview ? glanceParts({ state: overview.state, checks: overview.checks, review: overview.reviewShort,
		additions: overview.pr?.additions ?? counts.additions, deletions: overview.pr?.deletions ?? counts.deletions, files: overview.pr?.changedFiles ?? counts.files }) : undefined);
	const dockNow = $derived(dock?.current?.());
	function askAboutPull() { if (dockNow?.open && dockNow.tab === 'chat') { dock?.close(); helpOpen = false; } else { helpOpen = true; dock?.open('chat'); } }
	function openReviewPanel() { if (dockNow?.open && dockNow.tab === 'review') dock?.close(); else dockState?.openReview(); }
	const moreItems = $derived<{ label: string; hint?: string; disabled?: boolean; href?: string; run?: () => void }[]>([
		{ label: 'Refresh', disabled: pullBusy, run: refresh },
		{ label: 'Remember this version', hint: pullReview?.reviewed ? `Last remembered ${exactTime(pullReview.reviewed.at)}` : 'Not remembered yet', disabled: pullBusy || !pullReview || !!pullReview.error || !!pullReadError, run: () => void rememberPull() },
		...(overviewMode ? [{ label: 'About this pull request', run: toggleOverview }] : []),
		...(pullReview ? [{ label: 'Open on GitHub ↗', href: pullReview.url }] : []),
	]);
	/** What the pre-read says about the open file, for the file line: where it comes in the order and why. */
	const fileRead = $derived.by(() => {
		if (!pull || !selected || !agentRead?.helpSupported || agentRead.read?.status !== 'ready' || agentRead.stale) return undefined;
		const index = readOrder.findIndex(risk => risk.path === selected.path);
		return index >= 0 ? { label: `Read this ${ordinal(index + 1)}`, why: readOrder[index]!.reason } : { label: 'Low risk', why: 'The agent left no notes here.' };
	});
	/** Everything that needs saying about this pull request, shown as one line above the code and only while it applies. */
	const wideNotices = $derived.by(() => {
		const rows: { text: string; alert?: boolean; retry?: boolean }[] = [];
		if (!pull || !wide.current) return rows;
		if (pullError) rows.push({ text: pullError, alert: true });
		if (dockState?.error) rows.push({ text: dockState.error, alert: true });
		if (pullReview && (pullReadError || pullReview.error)) rows.push({ text: pullReadError ? `${pullReadError} Showing the last read version.` : pullReview.error!, alert: true, retry: true });
		if (pullReview && pullReadSlow) rows.push({ text: 'Still fetching pull request changes…' });
		if (list?.truncated) rows.push({ text: `Showing the first ${files.length} changed files. Totals are for these files only.` });
		if (selected && pullMode === 'since' && pullReview?.sinceFiles?.find(row => row.path === selected.path)?.replayConflict) rows.push({ text: 'The earlier version conflicts with the new base. Showing the full old and new file.' });
		return rows;
	});
	const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
 const chipSource = $derived<CodeContextAnchor['source'] | undefined>(source.kind === 'pull' ? (pullMode === 'all' && agentRead?.helpSupported && !file?.sensitive && revealedPath !== selected?.path && selected && !hiddenCodePath(selected.path) ? source : undefined) : activeSource?.kind === 'commit' ? {kind:'commit',commit:activeSource.hash} : activeSource?.kind === 'working' ? activeSource : activeSource?.kind === 'task' ? {kind:'part',taskId:activeSource.taskId,partId:activeSource.taskId} : undefined);
 $effect(() => { const diff=linkedDiff; if(diff){chosenPath=diff.path;revealedPath=undefined;if(source.kind==='task')chosenCommit=diff.commitHash;if(pull)pullMode=diff.mode==='since'?'since':'all';} });
 $effect(() => {
  if (railOnly||!chips?.enabled()) return;
  chips.openFile(selected && file && chipSource && !file.sensitive && revealedPath !== selected.path && !hiddenCodePath(selected.path) ? {path:selected.path,source:chipSource} : undefined);
  return () => chips.openFile();
 });
 const lineReview = $derived.by((): LineReviewTarget | undefined => {
		if (!review || !reviewSource || !activeSource || !selected || !file || display?.kind !== 'compare') return;
		return { session: review, source: activeSource.kind === 'working' ? reviewSource : activeSource, path: selected.path, previousPath: selected.previousPath,
			disabledSides: [...(file.before ? [] : ['before'] as const), ...(file.after ? [] : ['after'] as const)], sideHashes: { before: file.before?.hash, after: file.after?.hash } };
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

	onMount(() => { if (!working && !pull) viewed = readViewedChanges(localStorage); });
	const workingViewedSlot=untrack(()=>`working-viewed:${JSON.stringify(source)}`);
	$effect(()=>{if(working&&workingList){const marks=workingList.files.filter(row=>viewed.has(row.path)&&row.contentHash).map(row=>({path:row.path,hash:row.contentHash}));resume?.set(workingViewedSlot,{base:workingList.baseCommit,marks});}});

	$effect(() => {
		const requested = source, changesClient = client, id = projectId;
		attempt;
		if (requested.kind !== 'working' || repository === false) return;
		let disposed = false;
		refreshing = true;
		workingError = '';
		void changesClient.listChanges(id, requested).then(fresh => {
			if (disposed) return;
			const selection = refreshedWorkingSelection(workingList, fresh, selected?.path ?? chosenPath, viewed);
			chosenPath = linkedDiff?.path ?? selection.selected;
   const saved=resume?.get<{base:string|null;marks:{path:string;hash:string}[]}>(workingViewedSlot);
   viewed = saved && saved.base===fresh.baseCommit ? new Set(fresh.files.filter(row=>saved.marks.some(mark=>mark.path===row.path&&mark.hash===row.contentHash)).map(row=>row.path)) : selection.viewed;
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

	function chooseFile(path: string, push = false): void {
		revealedPath = undefined;
		if(tabs){void tabs.openDiff(rowHref(path), push);return;}
		chosenPath = path;
	}
	/** Back to the Overview: the address loses its diff, so Back and Forward move between the Overview and the code. */
	function showOverview(): void {
		const url = new URL(viewUrl.href);
		for (const key of ['diffPath','diffLine','diffSide','diffBefore','diffAfter','diffCommit']) url.searchParams.delete(key);
		void goto(url.pathname + url.search + url.hash, { replace: false, reset: false, persistState: true, state: page.state });
	}
	const lastFile = $derived(files.find(row => row.path === chosenPath));
	/** The Overview button and the line under the title do the same thing: show the Overview, or return to the code. */
	function toggleOverview(): void {
		if (overviewShown) { const target = lastFile ?? files.find(row => !row.binary) ?? files[0]; if (target) chooseFile(target.path, true); }
		else showOverview();
	}
	function startReading(): void {
		const path = lastFile && pullStarted ? lastFile.path : readingStart(readOrder.map(risk => risk.path), files);
		if (path) chooseFile(path, true);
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
		if (railOnly || !requested || !row || tabs && !linkedDiff) return;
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
  if(tabs){const url=new URL(viewUrl.href);for(const key of ['diffPath','diffLine','diffSide','diffBefore','diffAfter','diffCommit'])url.searchParams.delete(key);if(chosenCommit)url.searchParams.set('diffCommit',chosenCommit);void tabs.openHref(url.pathname+url.search+url.hash);}
 }

	function moveFile(step: number): void {
		const target = files[selectedIndex + step];
		if (target) chooseFile(target.path);
	}

	function quickOpen() {
		if (onquickopen) {
			if (review?.editor) { review.openTray(); return; }
			const commit = pullReview?.version.head ?? commitHash;
			onquickopen(source.kind === 'working' ? source.root : commit ? { kind: 'revision', commit } : undefined);
		} else if (!wide.current) searchOpen = true;
		else document.querySelector<HTMLInputElement>('[data-project-changes] input[aria-label="Filter changed files"]')?.focus();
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

	function choosePullMode(mode:'all'|'since'){pullMode=mode;chosenPath=undefined;if(tabs){const url=new URL(viewUrl.href);for(const key of ['diffPath','diffLine','diffSide','diffBefore','diffAfter','diffCommit'])url.searchParams.delete(key);url.searchParams.set('diffMode',mode);void tabs.openHref(url.pathname+url.search+url.hash);}}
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
		if (railOnly || !version || !account || !path || tabs && !linkedDiff) return;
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

{#snippet pullModeSwitch()}
	<div class="mode-switch" role="group" aria-label="Which changes" data-pull-files>
		<button aria-pressed={pullMode === 'all'} onclick={() => choosePullMode('all')}>All changes</button>
		<button aria-pressed={pullMode === 'since'} disabled={!pullReview?.reviewed} onclick={() => choosePullMode('since')}>Since my review</button>
	</div>
{/snippet}

{#snippet fileNavigation()}
	<Button size="icon" variant="ghost" disabled={selectedIndex <= 0} aria-label="Previous file" title="Previous file (Alt+[)" aria-keyshortcuts="Alt+[" onclick={() => moveFile(-1)}><ChevronLeftIcon /></Button>
	<Button size="icon" variant="ghost" disabled={selectedIndex < 0 || selectedIndex >= files.length - 1} aria-label="Next file" title="Next file (Alt+])" aria-keyshortcuts="Alt+]" onclick={() => moveFile(1)}><ChevronRightIcon /></Button>
{/snippet}

{#if railOnly}<section class="rail-only-changes" aria-label="Browse changes"><header><strong>{heading}</strong><Button size="sm" variant="ghost" onclick={refresh}>Refresh</Button></header>{#if list}<ChangedFileTree groups={treeGroups} selectedKey={selected?.path} bind:query={fileQuery} bind:hideViewed bind:collapsed={collapsedFolders} onselect={chooseFile} onviewed={(entry,checked)=>toggleViewed(entry.file,checked)}/>{:else}<p class="empty-state">{workingError||taskError||commitError||pullReadError||'Reading changes…'}</p>{/if}</section>{:else}
<!-- svelte-ignore a11y_no_noninteractive_element_interactions (keyboard shortcuts are scoped to code) -->
<section aria-label="Changes" data-project-changes bind:this={phoneSection} use:focusCodeView use:captureQuickOpen={quickOpen} onkeydown={event => { fileShortcut(event); if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onclose(); } }} class="changes-dialog relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-(--chat-bg)" class:phone-pull={phonePull}>
		{#if !wide.current}
			<h2 class="sr-only">{heading} · Changes</h2>
			{#if phonePull}
				<PullPhoneBar title={selected?.path.split('/').at(-1) ?? 'Pull request'} position={pullReview ? `#${pullReview.number} · ${selected ? `${selectedIndex + 1} of ${files.length}` : `${files.length} files`}` : 'Pull request'} added={selected?.additions} removed={selected?.deletions} sinceReview={pullMode === 'since'}
					hidden={barHidden && !chatDockOpen} filesEnabled={files.length > 0} onback={onclose} onfiles={() => { fileQuery = ''; searchOpen = true; }} onsearch={() => { fileQuery = ''; searchOpen = true; focusFileFilter = true; }}
					actions={pullBarActions} bind:tabsOpen bind:tabCount bind:closeButton />
			{:else}
			<PhoneCodeHeader title={selected?.path.split('/').at(-1) ?? 'Changes'} subtitle={`${selected?.status ?? 'Changes'} · ${working ? phoneRootName : source.kind === 'task' ? source.taskId : pull ? 'Pull request' : 'Commit'} · ${selected ? parentFolder(selected.path) || 'Root' : ''}`} checkoutState={working ? 'dirty' : 'neutral'} ondetails={() => detailsOpen = true} {detailsOpen} onsearch={() => { fileQuery = ''; searchOpen = true; }} {onclose} closeLabel="Close changes" actions={headerActions} bind:closeButton />
			{/if}
			<PhoneCodeSheet bind:open={detailsOpen} title={phonePull ? 'About this pull request' : 'Change details'}>
				<p class="font-semibold">{phoneHeading}</p>{#if pullReview}<PullReviewDetails {client} {projectId} review={pullReview}/>{/if}{#if list}<p>{counts.files} files · {@render delta(counts.additions, counts.deletions)}</p>{/if}
				{#if selected}<p class="font-mono text-xs">{selected.previousPath ? `${selected.previousPath} → ` : ''}{selected.path}</p><p>{selected.status} · {@render delta(selected.additions,selected.deletions)}</p>{/if}
				{#if source.kind === 'task' && taskList?.commits.length && picker}<label>Commit to review<select class="commit-picker w-full" value={picker.commit?.hash ?? ''} onchange={selectCommit}>{#if picker.allowAll}<option value="">All commits</option>{/if}{#each taskList.commits as commit (commit.hash)}<option value={commit.hash}>{commit.hash.slice(0,8)} · {commit.subject || 'Untitled commit'}</option>{/each}</select></label>{:else if source.kind === 'commit'}<code>{source.hash}</code>{/if}
				{#if working}<Button variant="outline" disabled={refreshing} onclick={refresh}>Refresh</Button>{/if}
			</PhoneCodeSheet>
			<PhoneCodeSheet bind:open={searchOpen} title={phonePull ? 'Files' : 'Go to file'} onfocus={phonePull && focusFileFilter ? () => { focusFileFilter = false; document.querySelector<HTMLInputElement>('[role="dialog"] input[aria-label="Filter changed files"]')?.focus(); } : undefined}>{#if phonePull}<div class="pull-mode" role="group" aria-label="Which changes" data-pull-files><button aria-pressed={pullMode === 'all'} onclick={() => choosePullMode('all')}>All changes</button><button aria-pressed={pullMode === 'since'} disabled={!pullReview?.reviewed} onclick={() => choosePullMode('since')}>Since my review</button></div>{/if}<ChangedFileTree restoreSelection={!!remembered} groups={treeGroups} selectedKey={selected?.path} bind:query={fileQuery} bind:hideViewed bind:collapsed={collapsedFolders} onselect={path=>{chooseFile(path);searchOpen=false;}} onviewed={(entry,checked)=>toggleViewed(entry.file,checked)}/></PhoneCodeSheet>
		{:else}<header class="changes-header" class:working-header={working} class:pull-header={pullHeader}>
			<Button bind:ref={closeButton} size="icon" variant="ghost" aria-label="Close changes" title="Close changes (Escape)" onclick={onclose}><XIcon /></Button>
			{#if pullHeader && pullReview && glance}
				<h2 class="sr-only">{heading} · Changes</h2>
				<nav aria-label="Code view" class="view-label"><button aria-current={tabs?.rail!=='files'?'page':undefined} onclick={()=>tabs?.selectRail('changes')}>Pull request</button>{#if onfiles}<button aria-current={tabs?.rail==='files'?'page':undefined} onclick={onfiles}>Files</button>{/if}</nav>
				<button class="glance" type="button" disabled={!overviewMode} aria-expanded={overviewShown} aria-label={`${heading}. ${glance.state}. Checks ${glance.checks}. ${glance.review}. ${glance.size}. ${overviewShown ? 'Back to the code' : 'Show the overview'}`} title="About this pull request" onclick={toggleOverview} data-pull-glance>
					<span class="g1"><span class="muted">#{pullReview.number}</span> {pullReview.title}</span>
					<span class="g2"><b>{glance.state}</b><i>·</i><span class:bad={overview.failing}>Checks {glance.checks}</span><i>·</i><span>{glance.review}</span>{#if glance.size}<i>·</i><span>{glance.size}</span>{/if}<ChevronRightIcon size={12} class={overviewShown ? 'chev up' : 'chev'}/></span>
				</button>
				<span class="grow"></span>
				<PullBarActions showAsk={!!agentRead?.helpSupported} askPressed={!!dockNow?.open && dockNow.tab === 'chat'} askDot={!!dockNow?.attention && !dockNow.open} onask={askAboutPull}
					review={dockState} reviewPressed={!!dockNow?.open && dockNow.tab === 'review'} onreview={openReviewPanel}/>
				{#if files.length}
					<div class="layout-picker" role="group" aria-label="Diff layout">
						<Button size="sm" variant="ghost" aria-pressed={layout === 'unified'} onclick={() => preferSplit = false}>Unified</Button>
						<Button size="sm" variant="ghost" aria-pressed={layout === 'split'} onclick={() => preferSplit = true}>Split</Button>
					</div>
				{/if}
				<PullMoreMenu items={moreItems}/>
			{:else}
			<div class="changes-title">
				<div class="flex min-w-0 items-center gap-2">
					<nav aria-label="Code view" class="view-label"><button aria-current={tabs?.rail!=='files'?'page':undefined} onclick={()=>tabs?.selectRail('changes')}>{pull ? "Pull request" : "Changes"}</button>{#if onfiles}<button aria-current={tabs?.rail==='files'?'page':undefined} onclick={onfiles}>Files</button>{/if}</nav>
					{#if source.kind === 'task' && taskTitle}<span class="task-id-chip shrink-0">{source.taskId}</span>{/if}
					<h2 class={working ? 'text-sm font-semibold' : 'truncate text-sm font-semibold'} title={heading}>{heading}</h2>
				</div>
				{#if list}
					<p class="summary" aria-live="polite">{source.kind === 'task' && taskList ? `${taskList.commits.length} ${taskList.commits.length === 1 ? 'commit' : 'commits'} · ` : ''}{counts.files}{list.truncated ? '+' : ''} {counts.files === 1 ? 'file' : 'files'} · {@render delta(counts.additions, counts.deletions)}</p>
				{/if}
			</div>
			<div class="changes-options">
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
			{/if}
		</header>{/if}
		{#if pull}
			<div class="pull-top" class:phone={phonePull} class:collapsed={barHidden && !chatDockOpen}><div class="pull-top-inner">{#if phonePull}<div class="bar-space"></div>{/if}
			{#if pullSubmit && pullReview && source.kind==='pull'}<PullDraftPanel {client} {projectId} {source} review={pullReview} {backendName} path={selected?.path} file={pullFile} mode={pullMode} {requestedAnchor} {requestedThread} bind:open={draftOpen} bind:draftItems={pullDraftItems} onposted={refresh} phone={phonePull} bind:dockState onsettings={()=>void goto(projectAdvancedHref(backendId,projectId,'tickets'))}/>{/if}
			{#if phonePull}
			{#if agentRead && pullReview}<PullAgentReadCard response={agentRead} busy={agentBusy} canStart={!pullReview.error && ['OPEN','DRAFT'].includes(pullReview.state)} onstart={()=>void changeAgentNote('start')} onfile={path=>{pullMode='all';chooseFile(path);}} phone path={selected?.path} fileCount={files.length} onopen={()=>dock?.open('chat')}/>{/if}
			{#if pullError}<p class="change-notice" role="alert">{pullError}</p>{/if}
			{#if pullReview && (pullReadError || pullReview.error)}<div class="empty-state" role="alert"><p>{pullReadError ? `${pullReadError} Showing the last read version.` : pullReview.error}</p><Button size="sm" variant="outline" disabled={pullBusy} onclick={refresh}>Retry</Button></div>{/if}
			{#if pullReview && pullReadSlow}<p class="change-notice" role="status">Still fetching pull request changes…</p>{/if}
			{#if pullReview?.reviewed}<p class="change-notice">Private review remembered {exactTime(pullReview.reviewed.at)}. Nothing is posted to GitHub.</p>{/if}
			{/if}
			</div></div>
		{/if}
		<p class="sr-only">Read-only changes in this project. Alt plus left or right bracket changes file. Alt plus Up or Down moves between changes in the diff.</p>
		{#if picker?.reason}<p class="change-notice" role="status">{picker.reason}</p>{/if}
		{#if wide.current&&tabs&&(!list||!files.length||!!taskError||!!commitError||!!workingError)}<CodeTabs blocked={detailsOpen||searchOpen}/>{/if}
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
		{:else if missingDiff}<section class="file-review" aria-label="Selected file changes">{#if wide.current&&files.length}<CodeTabs blocked={detailsOpen||searchOpen}/>{/if}<p class="empty-state" role="status">This file is no longer part of this change. <Button variant="outline" size="sm" onclick={()=>tabs?.close([tabs.active?.id??''])}>Close tab</Button></p></section>
		{:else if !files.length || !selected && !overviewShown}
			<p class="empty-state" role="status">{working ? 'No uncommitted changes' : pull ? 'No file changes in this comparison.' : `No file changes in this ${commitHash ? 'commit' : 'task range'}.`}</p>
		{:else}
			{#if list.truncated && !(pull && wide.current)}<p class="change-notice" role="status">Showing the first {files.length} changed files. Totals are for these files only.</p>{/if}
			<div class="review-body">
				{#if wide.current&&(!tabs||tabs.rail==='changes')}
					<aside id="changed-files-list" class="file-rail" use:scrollRail style:--file-list-width={`${fileListWidth}px`}><ChangedFileTree restoreSelection={!!remembered} groups={treeGroups} selectedKey={selected?.path} bind:query={fileQuery} bind:hideViewed bind:collapsed={collapsedFolders} onselect={path=>chooseFile(path,overviewShown)} onviewed={(entry,checked)=>toggleViewed(entry.file,checked)} header={pull?pullModeSwitch:undefined}/></aside>
					<ChangedFileListResize bind:width={fileListWidth}/>
				{/if}
				<section class="file-review" aria-label="Selected file changes" bind:clientWidth={diffWidth}>
     {#if wide.current&&tabs}<CodeTabs blocked={detailsOpen||searchOpen||draftOpen||!!review?.editor} overview={overviewMode?{selected:overviewShown,onselect:()=>{if(!overviewShown)showOverview();}}:undefined}/>{/if}
					{#if wideNotices.length}<p class="change-notice notice-line" class:alert={wideNotices[0]?.alert} role={wideNotices[0]?.alert?'alert':'status'} title={wideNotices.map(row=>row.text).join('\n')} transition:slide={{duration:reducedMotion()?0:260}}><span class="notice-text">{wideNotices[0]!.text}{wideNotices.length>1?` · and ${wideNotices.length-1} more`:''}</span>{#if wideNotices[0]?.retry}<button class="notice-retry" disabled={pullBusy} onclick={refresh}>Retry</button>{/if}</p>{/if}
					{#if overviewShown && pullReview}
						{@const current = pullReview}
						<PullOverviewPage review={current} {overview} started={pullStarted} fileName={lastFile?.path.split('/').at(-1)} onstart={startReading}>
							{#snippet agent()}{#if agentRead}<PullAgentReadCard response={agentRead} busy={agentBusy} canStart={!current.error && ['OPEN','DRAFT'].includes(current.state)} onstart={()=>void changeAgentNote('start')} onfile={path=>{pullMode='all';chooseFile(path,true);}} fileCount={files.length}/>{/if}{/snippet}
						</PullOverviewPage>
					{:else if selected}
					<div class="code-pane" class:pull-code={overviewMode}>
					{#if phonePull}{:else if !wide.current}<div class="phone-file-row">
						<Button size="icon" variant="ghost" disabled={selectedIndex <= 0} aria-label="Previous file" title="Previous file (Alt+[)" aria-keyshortcuts="Alt+[" onclick={() => moveFile(-1)}><ChevronLeftIcon /></Button>
						<span>File {selectedIndex + 1} of {files.length} · {@render delta(selected.additions,selected.deletions)}</span><label class="viewed-option"><input type="checkbox" checked={isViewed} onchange={event => toggleViewed(selected!,event.currentTarget.checked)}/>Viewed</label>
						<Button size="icon" variant="ghost" disabled={selectedIndex >= files.length - 1} aria-label="Next file" title="Next file (Alt+])" aria-keyshortcuts="Alt+]" onclick={() => moveFile(1)}><ChevronRightIcon /></Button>
					</div>{:else}<div class="file-header" class:pull-file={pull}>
						<div class="file-path" aria-live="polite" title={selected.path}>
							<span class="path-line">{#if selected.previousPath}<span class="text-(--chat-fg-muted)">{selected.previousPath} → </span>{/if}{#if pull}<span class="path-dir">{selected.path.slice(0, selected.path.length - (selected.path.split('/').at(-1)?.length ?? 0))}</span><b>{selected.path.split('/').at(-1)}</b>{:else}{selected.path}{/if}</span>
							<span class="file-position">File {selectedIndex + 1} of {files.length} · {@render delta(selected.additions, selected.deletions)}{#if fileRead}<span class="sep">·</span><button class="rank" type="button" data-file-rank title="Open the pre-read in the chat" onclick={()=>{helpOpen=true;dock?.open('chat');}}><SparklesIcon size={12}/>{fileRead.label}</button><span class="why" title={fileRead.why}>{fileRead.why}</span>{/if}</span>
						</div>
						<div class="file-actions">
							<label class="viewed-option" class:pull-viewed={pull}><input type="checkbox" checked={isViewed} onchange={event => toggleViewed(selected!, event.currentTarget.checked)} />{#if pull}<span class="tick" aria-hidden="true"><CheckIcon size={11} strokeWidth={3.4}/></span>{/if}Viewed</label>
							<div class="file-navigation" role="group" aria-label="Navigate files">{@render fileNavigation()}</div>
						</div>
					</div>{/if}
					{#if !(pull && wide.current) && pullMode==='since' && pullReview?.sinceFiles?.find(row=>row.path===selected?.path)?.replayConflict}<p class="change-notice">The earlier version conflicts with the new base. Showing the full old and new file.</p>{/if}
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
								<CodeComparison {chipSource} sensitive={revealedPath===selected.path} onExplain={agentRead?.helpSupported&&pullMode==='all'&&!pullFile?.sensitive&&revealedPath!==selected.path&&!hiddenCodePath(selected.path)?question=>{explain={question};helpOpen=true;}:undefined} pullAgentNotes={inlineAgentNotes} onAgentNote={(id,action)=>void changeAgentNote(action,id)} pullDrafts={pullSubmit&&pullMode==='all'?pullDraftItems.filter(item=>item.kind==='line'&&item.anchor.path===selected?.path):undefined} onPullAnchor={pullSubmit && pullMode==='all' && !phonePull ? anchor=>{requestedAnchor=anchor;draftOpen=true;} : undefined} explainPills={phonePull&&!!agentRead?.helpSupported&&pullMode==='all'} {pickedLine} onPickLine={phonePull?line=>pickedLine=pickedLine===line?undefined:line:undefined} onPullReply={pullSubmit ? thread=>{requestedThread={id:thread};draftOpen=true;} : undefined} onPullComment={pullSubmit && pullMode==='all' && !phonePull && wide.current ? anchor=>dockState?.openComment(anchor) : undefined} pullCommentDisabled={!dockState?.canComment} pullThreads={pullFile?.threads} phoneHeader bind:phoneActions path={selected.path} {layout} {lineReview} beforeLabel="Before" afterLabel="After" before={{ content: display.before, truncated: false }} after={{ content: display.after, truncated: false }} />
							{:catch}
								<p class="empty-state" role="alert">Could not load the diff viewer. Reload the app to try again.</p>
							{/await}
						{/key}
					{/if}
				{#if pullFile}<PullReviewThreads threads={pullFile.threads.filter(row=>row.line===null || display?.kind!=="compare")} title="Earlier threads"/>{/if}
					</div>
					{/if}
				</section>
				{#if agentRead?.helpSupported&&pullReview&&source.kind==='pull'}<PullReviewHelp {client} {projectId} {source} review={pullReview} notes={agentRead} canDraft={pullSubmit} wide={wide.current} bind:open={helpOpen} {explain} onrefresh={next=>{pullReview=next;}} onfile={path=>{pullMode='all';chooseFile(path);}} onstart={()=>void changeAgentNote('start')} {agentBusy}/>{/if}
				{#if review}<CodeReviewTray inCodeDock compactPhone session={review} onrecheck={recheckComments} ondraft={() => void draftInChat()} inlineEditor={!!lineReview && !!review.editor && sameReviewSource(lineReview.source, review.editor.source) && lineReview.path === review.editor.anchor.path} />{/if}
			</div>
		{/if}
		{#if agentRead?.helpSupported&&pullReview&&source.kind==='pull'&&!files.length}<div class="review-body"><PullReviewHelp {client} {projectId} {source} review={pullReview} notes={agentRead} canDraft={pullSubmit} wide={wide.current} bind:open={helpOpen} {explain} onrefresh={next=>{pullReview=next;}} onfile={path=>{pullMode='all';chooseFile(path);}} onstart={()=>void changeAgentNote('start')} {agentBusy}/></div>{/if}
		{#if review && (!files.length || !selected)}<CodeReviewTray inCodeDock compactPhone session={review} onrecheck={recheckComments} ondraft={() => void draftInChat()} />{/if}
		{#if phonePull && pullReview && selected && !chatDockOpen}
			<PullPhoneDock index={selectedIndex} total={files.length} viewed={isViewed} viewedDisabled={pullBusy} onprev={() => moveFile(-1)} onnext={() => moveFile(1)} onviewed={checked => toggleViewed(selected!, checked)}
				onask={() => dock?.open('chat')} review={dockState} onreview={() => dockState?.openReview()} onundo={() => dockState?.undo()}
				line={pickedLine && display?.kind === 'compare' ? { number: pickedLine, canComment: !!pullSubmit && pullMode === 'all' && !!dockState?.canComment, canAsk: !!chipSource && !!chips?.enabled() } : undefined}
				oncomment={() => { const text = pullFile?.after?.text.split(/\r\n|\r|\n/)[(pickedLine ?? 1) - 1] ?? ''; if (pickedLine && selected) dockState?.openComment({ path: selected.path, side: 'after', startLine: pickedLine, endLine: pickedLine, quote: text }); pickedLine = undefined; }}
				onaskline={() => { if (!pickedLine || !selected || !chipSource || !pullFile?.after) return; if (hiddenCodePath(selected.path) && !window.confirm('Attach selected lines from this hidden file to the chat?')) return; chips?.ask([codeRangeChip(Text.of(pullFile.after.text.split(/\r\n?|\n/)), selected.path, chipSource, 'after', pickedLine, pickedLine, pullFile.after.hash)]); pickedLine = undefined; }}
				oncopy={() => { if (pickedLine && selected) void copyText(`${selected.path}:${pickedLine}-${pickedLine}`); pickedLine = undefined; }} onclearline={() => pickedLine = undefined} />
		{/if}
	</section>{/if}

<style>
 .rail-only-changes{height:100%;overflow:auto;background:var(--chat-surface);min-width:0}.rail-only-changes header{display:flex;align-items:center;gap:4px;padding:8px;font-size:12px;border-bottom:1px solid var(--chat-border)}.rail-only-changes header strong{flex:1}
	.changes-header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: max(6px, env(safe-area-inset-top)) max(10px, env(safe-area-inset-right)) 7px max(10px, env(safe-area-inset-left)); border-bottom: 1px solid transparent; border-image: var(--chat-grad) 1; background: var(--chat-surface); }
	.changes-title { min-width: 0; flex: 1; }
	.view-label { border: 1px solid var(--chat-border); background: var(--chat-surface-2); border-radius: 7px; padding: 3px 7px; font-size: .75rem; font-weight: 600; }
	.view-label { display:flex; gap:8px; align-items:center; }
	.view-label button { color:var(--chat-fg-muted); border-radius:4px; padding:2px 4px; white-space:nowrap; }.view-label button[aria-current]{color:var(--chat-fg);background:var(--chat-bg)}
	.view-label button:hover { text-decoration:underline; }
	.summary, .file-position { margin-top: 1px; color: var(--chat-fg-muted); font-size: 12px; }
	.changes-options { display: flex; gap: 8px; align-items: center; min-width: 0; }
	.commit-picker, .layout-picker { max-width: min(32vw, 20rem); background: var(--chat-surface-2); border: 1px solid var(--chat-border); border-radius: 7px; }
	.commit-picker { min-height: 34px; padding: 0 6px; }
	.layout-picker { display: flex; padding: 2px; }
	.layout-picker :global(button[aria-pressed='true']) { background: var(--chat-bg); box-shadow: inset 0 0 0 1px var(--chat-border); }
	.pull-header { flex-wrap: nowrap; gap: 8px; min-height: 54px; padding-block: 0; }
	.glance { flex: 0 1 auto; min-width: 0; display: grid; gap: 1px; padding: 4px 8px; border-radius: 10px; text-align: left; transition: background .18s; }
	.glance:hover:not(:disabled) { background: var(--chat-surface-2); }
	.glance:disabled { cursor: default; }
	.glance .g1 { font-size: 13.5px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.glance .g1 .muted { color: var(--chat-fg-muted); font-weight: 600; }
	.glance .g2 { display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--chat-fg-muted); white-space: nowrap; overflow: hidden; }
	.glance .g2 i { font-style: normal; opacity: .5; flex: none; }
	.glance .g2 > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	.glance .g2 > span:last-of-type { flex: none; }
	.glance .g2 b { color: var(--accent-2); font-weight: 650; }
	.glance .g2 .bad { color: var(--chat-danger); }
	.glance .g2 :global(.chev) { flex: none; opacity: 0; transition: opacity .2s, transform .3s cubic-bezier(.2,.8,.2,1); }
	.glance:hover:not(:disabled) .g2 :global(.chev) { opacity: 1; }
	.glance .g2 :global(.chev.up) { opacity: 1; transform: rotate(180deg); }
	.grow { flex: 1; min-width: 0; }
	.mode-switch { display: flex; gap: 2px; padding: 2px; border-radius: 10px; background: var(--chat-surface-2); }
	.mode-switch button { flex: 1; min-height: 26px; padding: 0 6px; border-radius: 8px; font: 600 11.5px var(--font-sans); color: var(--chat-fg-muted); white-space: nowrap; transition: background .2s, color .2s; }
	.mode-switch button[aria-pressed='true'] { background: var(--chat-bg); color: var(--chat-fg); box-shadow: 0 1px 2px rgb(0 0 0 / .1); }
	.mode-switch button:disabled { opacity: .4; }
	.notice-line { display: flex; align-items: center; gap: 8px; flex: none; overflow: hidden; }
	.notice-line.alert { color: var(--chat-warning); }
	.notice-text { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.notice-retry { flex: none; font-weight: 650; color: var(--accent-2); }
	.code-pane { display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; }
	.code-pane.pull-code { animation: code-in .36s cubic-bezier(.2,.8,.2,1) both; }
	@keyframes code-in { from { opacity: 0; transform: translateY(10px); } }
	@media (prefers-reduced-motion: reduce) { .code-pane.pull-code { animation-duration: .01ms; } }
	.file-header.pull-file { padding: 4px 10px 2px 16px; border-bottom: 0; }
	.pull-file .file-path { display: grid; gap: 1px; padding: 0; overflow-wrap: normal; }
	.pull-file .path-line { color: var(--chat-fg-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.pull-file .path-line b { color: var(--chat-fg); font-weight: 650; }
	.pull-file .file-position { display: flex; align-items: center; gap: 6px; margin: 0; overflow: hidden; white-space: nowrap; }
	.file-position .sep { opacity: .6; }
	.file-position .rank { display: inline-flex; align-items: center; gap: 4px; font-weight: 650; color: var(--agent-tone, #c026d3); font-size: 11.5px; }
	.file-position .rank:hover { text-decoration: underline; }
	.file-position .why { overflow: hidden; text-overflow: ellipsis; }
	.pull-viewed { position: relative; gap: 6px; height: 30px; padding: 0 9px 0 7px; border-radius: 10px; font-weight: 600; color: var(--chat-fg-muted); transition: color .25s, background .18s; cursor: pointer; }
	.pull-viewed:hover { background: var(--chat-surface-2); }
	.pull-viewed input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
	.pull-viewed .tick { display: grid; place-items: center; width: 17px; height: 17px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--chat-fg-muted) 65%, transparent); color: transparent; transition: background .28s, box-shadow .28s, color .2s, transform .28s cubic-bezier(.3,1.6,.5,1); }
	.pull-viewed:has(input:checked) { color: var(--chat-fg); }
	.pull-viewed:has(input:checked) .tick { background: var(--chat-success); box-shadow: inset 0 0 0 1.5px var(--chat-success); color: var(--chat-bg); transform: scale(1.06); }
	.pull-viewed:has(input:focus-visible) { outline: 2px solid var(--accent-2); outline-offset: 1px; }
	.review-body { min-height: 0; flex: 1; display: flex; }
	.file-rail { flex: 0 0 min(var(--file-list-width), 48vw); overflow: auto; background: var(--chat-surface); }
	.delta { font-family: var(--font-mono); white-space: nowrap; font-size: 11px; }
	.viewed-option input { accent-color: var(--accent-2); }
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
	.pull-top, .pull-top-inner { display: contents; }
	.pull-top.phone { display: grid; grid-template-rows: 1fr; flex: none; transition: grid-template-rows .34s cubic-bezier(.2,.8,.2,1); }
	.pull-top.phone.collapsed { grid-template-rows: 0fr; }
	.pull-top.phone > .pull-top-inner { display: block; min-height: 0; overflow: hidden; }
	.bar-space { height: calc(48px + env(safe-area-inset-top)); }
	@media (prefers-reduced-motion: reduce) { .pull-top.phone { transition-duration: .01ms; } }
	.pull-mode { display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: var(--chat-surface-2); }
	.pull-mode button { flex: 1; min-height: 40px; border-radius: 999px; font: 600 12.5px var(--font-sans); color: var(--chat-fg-muted); transition: background .2s, color .2s; }
	.pull-mode button[aria-pressed='true'] { background: var(--chat-bg); color: var(--chat-fg); }
	.pull-mode button:disabled { opacity: .4; }
	@media (max-width: 640px) {
		.phone-pull .review-body { padding-bottom: 0; }
		.phone-pull :global(.cm-scroller) { padding-bottom: calc(84px + env(safe-area-inset-bottom)); }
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
	}
</style>
