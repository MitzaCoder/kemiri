<script lang="ts">
	import { openWorkingChanges } from '#lib/code/working-changes-navigation.js';
	import { readTour, tourPosition, tourFile, withTour, tourRepairMessage, type TourComparison } from '#lib/code/code-tour.js';
	import type { CodeTour, TourReanchorResponse, TourStepMatch } from '@kemiri/protocol';
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { useCodeResume } from '#lib/code/code-resume-context.js';
	import { restoreCodeRoute, type RememberedCodeTab } from '#lib/code/code-resume.js';
	import { activateCodeTab, closeCodeTabs, keepCodeTab, moveCodeTab, reopenCodeTab, type CodeTabGroup } from '#lib/code/code-tabs.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import type { WorkerSummary, ThreadSummary, CodeSource, CodeSourcesListResponse, CodeRoot } from '@kemiri/protocol';
	import { fileFromUrl, codeRootKey, parseCodeRoot, withFile } from '#lib/code/file-location.js';
	import { closeFiles, selectFileLocation, type FilesNavigation } from '#lib/code/files-navigation.svelte.js';
	import { directEditDraft, fileWritesEnabled } from '#lib/code/file-edit.js';
	import { CLEANUP_SOURCE_DRAFT, legacyCodeSources, type SourceTask } from '#lib/code/source-presentation.js';
	import { fileRootChoices } from '#lib/code/files-view.js';
	import { changesFromUrl, changesStartFromUrl, withChanges, withChangesStart } from '#lib/code/project-changes.js';
	import { taskFromUrl } from '#lib/tasks.js';
	import { draftKey } from '#lib/drafts.js';
	import { moveReviewToDraft } from '#lib/artifact-review-draft.js';
	import { projectHref, threadHref } from '#lib/backends.js';
	let { backend, projectId, projectName, repository, navigation, workers = [], threads = [], tasks = [], threadId, onquote, onTourRepairSent }: {
		backend: BackendConnection; projectId: string; projectName: string; repository?: boolean; navigation: FilesNavigation;
		workers?: readonly WorkerSummary[]; threads?: readonly ThreadSummary[]; tasks?: readonly SourceTask[]; threadId?: string; onquote?: (quote: string) => void; onTourRepairSent?: (taskId: string) => void;
	} = $props();
	const tourId = $derived(page.url.searchParams.get('tour'));
	const expandedBySource = new Map<string, ReadonlySet<string>>();
	let loadedTour = $state.raw<{ id: string; tour: CodeTour }>();
	let tourProblem = $state('');
	$effect(() => {
		const id = tourId, client = backend.client, project = projectId;
		loadedTour = undefined; tourProblem = '';
		if (!id || !navigation.available()) return;
		if (!/^[a-z0-9][a-z0-9-]{0,63}(?:~[1-9]\d*)?$/.test(id)) { tourProblem = 'Invalid tour artifact ID.'; return; }
		let cancelled = false;
		void readTour(client, project, id).then(tour => { if (!cancelled) loadedTour = { id, tour }; }, error => { if (!cancelled) tourProblem = error instanceof Error ? error.message : String(error); });
		return () => { cancelled = true; };
	});
	const tour = $derived(loadedTour?.id === tourId ? loadedTour?.tour : undefined);
	const position = $derived(tour ? tourPosition(tour, page.url.searchParams.get('step')) : undefined);
	const requestedFile = $derived(navigation.available() ? fileFromUrl(page.url) : undefined);
	const canCompareTour = $derived(backend.features?.includes('tour-reanchor') === true);
	const currentKey = $derived(canCompareTour && page.url.searchParams.has('tourCurrent') && requestedFile ? codeRootKey(requestedFile.root) : undefined);
	const currentRoot = $derived(currentKey ? parseCodeRoot(currentKey) : undefined);
	let compared = $state.raw<{ key: string; id: string; result: TourReanchorResponse }>();
	let comparisonProblem = $state('');
	let refreshTour = $state(0);
	let repairState = $state<TourComparison['repairState']>('idle');
	let repairProblem = $state('');
	let repairRequestId: string | undefined;
	$effect(() => {
		const key = currentKey, id = tourId, client = backend.client, project = projectId;
		void refreshTour;
		compared = undefined; comparisonProblem = ''; repairState = 'idle'; repairProblem = ''; repairRequestId = undefined;
		if (!key || !id) return;
		const root = parseCodeRoot(key);
		if (!root) return;
		let cancelled = false;
		void client.reanchorTour(project, id, root).then(result => { if (!cancelled) compared = { key, id, result }; }, error => { if (!cancelled) comparisonProblem = error instanceof Error ? error.message : String(error); });
		return () => { cancelled = true; };
	});
	const comparisonResult = $derived(compared?.key === currentKey && compared?.id === tourId ? compared?.result : undefined);
	const matches = $derived(new Map<string, TourStepMatch>(comparisonResult?.matches.map(match => [match.stepId, match])));
	function navigateTour(root: CodeRoot | undefined, id: string) {
		if (tour && tourId) void goto(withTour(new URL(page.url.href), tour, tourId, id, root, root && codeRootKey(root) === currentKey ? matches.get(id) : undefined), { replace: true, reset: false, persistState: true, state: page.state });
	}
	function pickStep(id: string) { navigateTour(currentRoot, id); }
	async function repairTour() {
		const result = comparisonResult, id = tourId, document = tour, root = currentRoot;
		if (!result?.taskId || !id || !document || !root || repairState === 'sending' || repairState === 'sent') return;
		repairState = 'sending'; repairProblem = '';
		repairRequestId ??= `tour-repair-${crypto.randomUUID()}`;
		try {
			await backend.client.submit(projectId, tourRepairMessage(document, id, root, result.matches), { taskId: result.taskId, whenBusy: 'steer', keepDraft: true, requestId: repairRequestId });
			if (comparisonResult === result) repairState = 'sent';
			onTourRepairSent?.(result.taskId);
		} catch (error) { if (comparisonResult === result) { repairState = 'failed'; repairProblem = error instanceof Error ? error.message : String(error); } }
	}
	const tourComparison = $derived<TourComparison>({ current: !!currentRoot, matches, checking: !!currentRoot && !comparisonResult && !comparisonProblem, problem: comparisonProblem, canCompare: canCompareTour, canRepair: !!comparisonResult?.taskId && backend.supports('conversation'), repairState, repairProblem,
		showCurrent: () => position && navigateTour({ kind: 'project' }, position.step.id), showPinned: () => position && navigateTour(undefined, position.step.id), refresh: () => refreshTour++, repair: () => void repairTour() });
	$effect(() => {
		if (!tour || !tourId || !position || !currentRoot || !comparisonResult) return;
		const href = withTour(new URL(page.url.href), tour, tourId, position.step.id, currentRoot, matches.get(position.step.id));
		if (href !== page.url.pathname + page.url.search + page.url.hash) void goto(href, { replace: true, reset: false, persistState: true, state: page.state });
	});
	let commitProblem = $state<{ requested: string; error: string }>();
	$effect(() => {
		const location = requestedFile;
		const requested = location?.commit;
		if (!requested || !location || tourId) return;
		let cancelled = false;
		commitProblem = undefined;
		void backend.client.resolveCodeSource(projectId, requested).then(source => {
			if (cancelled) return;
			if (source.root.kind !== 'revision' || !source.root.commit.startsWith(requested)) {
				commitProblem = { requested, error: 'No unique commit matches this ID.' };
				return;
			}
			// Replace the abbreviation with the immutable full ID, including in a copied browser address.
			void goto(withFile(page.url, { ...location, root: source.root, commit: undefined }), { replace: true, reset: false, persistState: true, state: page.state });
		}, error => { if (!cancelled) commitProblem = { requested, error: error instanceof Error ? error.message : 'Could not find this commit.' }; });
		return () => { cancelled = true; };
	});
	const file = $derived(tour && position ? tourFile(tour, position.step.id, currentRoot, matches.get(position.step.id)) : requestedFile?.commit ? undefined : requestedFile);
	const fileSourceKey = $derived(file ? `${backend.id}:${projectId}:${codeRootKey(file.root)}` : '');
	const taskId = $derived(taskFromUrl(page.url) ?? undefined);
	const writesEnabled = $derived(fileWritesEnabled(backend.features, backend.projects.find(project => project.id === projectId)?.allowFileWrites));
	const roots = $derived(fileRootChoices(projectName, workers, threads));
	const sourcesEnabled = $derived(backend.features?.includes('code-sources') === true);
	const sourceFactsSupported = $derived(backend.features?.includes('code-sources-facts') === true);
	const legacyCatalog = $derived<CodeSourcesListResponse>({ type: 'code.sources.list', id: 'legacy', sources: legacyCodeSources(workers, threads), truncated: false });
	let catalog = $state.raw<CodeSourcesListResponse>();
	const sourceCatalog = $derived(sourcesEnabled ? catalog : legacyCatalog);
	let sourceLoading = $state(false);
	let sourceError = $state('');
	let selectedSource = $state.raw<CodeSource>();
	let catalogGeneration = 0;
	let catalogProject = '';
	async function refreshSources() {
		const generation = ++catalogGeneration;
		sourceLoading = true; sourceError = '';
		try { const result = await backend.client.listCodeSources(projectId); if (generation === catalogGeneration) catalog = result; }
		catch (error) { if (generation === catalogGeneration) sourceError = error instanceof Error ? error.message : 'Could not read sources.'; }
		finally { if (generation === catalogGeneration) sourceLoading = false; }
	}
	$effect(() => {
		const key = `${backend.id}:${projectId}`;
		if (key !== catalogProject) { catalogProject = key; ++catalogGeneration; catalog = undefined; selectedSource = undefined; sourceLoading = false; sourceError = ''; }
		if (!sourcesEnabled || !file) { ++catalogGeneration; catalog = undefined; selectedSource = undefined; sourceLoading = false; sourceError = ''; return; }
		// Load once per opening, not whenever a file or root is selected.
		if (!untrack(() => catalog || sourceLoading || sourceError)) void refreshSources();
	});
	const source = $derived.by(() => {
		if (!file) return;
		const root = file.root;
		const key = codeRootKey(root);
		if (selectedSource && (codeRootKey(selectedSource.root) === key || (root.kind === 'revision' && selectedSource.commit === root.commit))) return sourceCatalog?.sources.find(row => row.label === selectedSource?.label && codeRootKey(row.root) === codeRootKey(selectedSource.root)) ?? selectedSource;
		return sourceCatalog?.sources.find(row => codeRootKey(row.root) === key || (root.kind === 'worker' && row.workerId === root.workerId));
	});
	const workingRoot = $derived(source && source.root.kind !== 'revision' ? source.root : file?.root);
	function cleanupSources() {
		moveReviewToDraft(localStorage, window, draftKey(backend.id, projectId), CLEANUP_SOURCE_DRAFT);
		void goto(projectHref(backend.id, projectId), { reset: false });
	}
 const resume = useCodeResume();
 let tabGroup = $state.raw(resume?.group());
 $effect(() => resume?.subscribe(() => { tabGroup=resume.group(); }));
 async function navigateGroup(group: CodeTabGroup<RememberedCodeTab>, href?: string) {
  if (!resume) return;
  const active=group.tabs.find(tab=>tab.id===group.activeTab);
  const target=href ?? restoreCodeRoute(new URL(page.url.href),active?.route) ?? withFile(page.url,{root:file?.root ?? {kind:'project'},path:''});
  if (target===page.url.pathname+page.url.search+page.url.hash) { resume.saveGroup(group); return; }
  const cancel=resume.prepareNavigation(target,group);
  try { await goto(target,{replace:true,reset:false,persistState:true,state:{...page.state,resumeCode:false,searchFiles:false}}); }
  finally { cancel(); }
 }
 function pickFile(location: NonNullable<typeof file>, kept=false, replace=false) {
  if (!resume) { void selectFileLocation(location); return; }
  resume.flushPlace();
  const href=withFile(page.url,location);
  const group=resume.group();
  const existing=group.tabs.find(tab=>tab.route.tab==='files' && !tab.route.params.some(([key])=>key==='tour') && tab.path===location.path && codeRootKey(fileFromUrl({searchParams:new URLSearchParams(tab.route.params)})?.root ?? {kind:'project'})===codeRootKey(location.root));
  if (existing && !location.line && !replace) { void navigateGroup(activateCodeTab(kept ? keepCodeTab(group,existing.id):group,existing.id)); return; }
  void navigateGroup(resume.groupForRoute(new URL(href,page.url.href),kept,group,replace ? group.activeTab : undefined),href);
 }
 function changeTabs(change: (group: CodeTabGroup<RememberedCodeTab>)=>CodeTabGroup<RememberedCodeTab>) {
  if (!resume) return;
  resume.flushPlace();
  const previous=resume.group(), next=change(previous);
  if (previous.activeTab===next.activeTab) resume.saveGroup(next);
  else void navigateGroup(next);
 }
 function pickSource(row: CodeSource, version?: CodeRoot) {
  selectedSource = row;
  const root = version ?? row.root;
  if (tour && position && canCompareTour) { navigateTour(root.kind === 'revision' && root.commit === tour.commit ? undefined : root, position.step.id); return; }
  if (version) pickFile({root,path:file?.path ?? '',line:file?.line,endLine:file?.endLine},false,true);
  else {
   resume?.keepActive();
   pickFile({ root, path: file?.path ?? '', line: file?.line, endLine: file?.endLine });
  }
 }
	const explicitChanges = $derived(changesFromUrl(page.url) || changesStartFromUrl(page.url));
	const taskReview = $derived(backend.features?.includes('task-change-sets') && backend.features.includes('task-code-review') && backend.features.includes('task-review-files'));
	let hasTaskChanges = $state(false);
	$effect(() => {
		const task = taskId;
		hasTaskChanges = false;
		if (!file || explicitChanges || taskReview || !task || !backend.features?.includes('project-changes')) return;
		let stale = false;
		void backend.client.listChanges(projectId, { kind: 'task', taskId: task }).then(list => { if (!stale) hasTaskChanges = list.commits.length > 0; }, () => {});
		return () => { stale = true; };
	});
	const changesHref = $derived(explicitChanges ? withFile(page.url) : (taskReview || hasTaskChanges) && taskId ? withChanges(new URL(withFile(page.url), page.url.href), {kind:'task',taskId}) : taskReview ? withChangesStart(new URL(withFile(page.url), page.url.href)) : undefined);
	function tellAgent(path: string) {
		const recipient = taskId ? undefined : threadId;
		moveReviewToDraft(localStorage, window, draftKey(backend.id, projectId, recipient), directEditDraft(path), taskId);
		void goto(recipient ? threadHref(backend.id, projectId, recipient) : projectHref(backend.id, projectId), { reset: false });
	}

	function quote(text: string) {
		if (onquote) { onquote(text); return; }
		const recipient = taskId ? undefined : threadId;
		moveReviewToDraft(localStorage, window, draftKey(backend.id, projectId, recipient), text.split('\n').map(line => `> ${line}`).join('\n'), taskId);
		void goto(recipient ? threadHref(backend.id, projectId, recipient) : projectHref(backend.id, projectId), { reset: false });
	}
</script>
{#if tourId && !tour}
	<div class="p-4 text-sm" role={tourProblem ? 'alert' : 'status'}>{tourProblem || 'Reading tour…'} <Button onclick={closeFiles}>Close</Button></div>
{:else if requestedFile?.commit && !file}
	<Dialog.Root open onOpenChange={open => { if (!open) closeFiles(); }}>
		<Dialog.Content>
			<Dialog.Title>Open pinned code</Dialog.Title>
			<Dialog.Description>{requestedFile.path} · {requestedFile.commit}</Dialog.Description>
			{#if commitProblem?.requested === requestedFile.commit}
				<p role="alert">Could not open commit: {commitProblem.error}</p>
			{:else}<p role="status">Finding commit…</p>{/if}
			<Button onclick={closeFiles}>Close files</Button>
		</Dialog.Content>
	</Dialog.Root>
{:else if file}
	{#await import('./ProjectFiles.svelte') then {default: ProjectFiles}}
		{#key fileSourceKey}
			{@const sourceKey = fileSourceKey}
			<ProjectFiles {tabGroup} onActivateTab={id => changeTabs(group=>activateCodeTab(group,id))} onKeepTab={id => changeTabs(group=>keepCodeTab(group,id))} onCloseTabs={ids => changeTabs(group=>closeCodeTabs(group,ids))} onMoveTab={(id,index) => changeTabs(group=>moveCodeTab(group,id,index))} onReopenTab={() => changeTabs(group=>reopenCodeTab(group))} rememberedExpanded={expandedBySource.get(sourceKey)} onExpansionChange={folders => expandedBySource.set(sourceKey, folders)} {tour} {tourComparison} tourPosition={position} onTourStep={pickStep} {file} client={backend.client} backendId={backend.id} {projectId} {projectName} {roots} {taskId} {threadId} writesEnabled={writesEnabled && !tour} ontellagent={tellAgent}
				{changesHref} quickOpenEnabled={backend.features?.includes('files-quick-open') === true} {sourcesEnabled} {sourceFactsSupported} sourceTasks={tasks} catalog={sourceCatalog} {source} {sourceLoading} {sourceError} {refreshSources} onSource={pickSource} onworking={backend.features?.includes('project-changes-working') && workingRoot && workingRoot.kind !== 'revision' && (workingRoot.kind !== 'project' || repository !== false) ? () => void openWorkingChanges(workingRoot!) : undefined} oncleanup={backend.supports('conversation') ? cleanupSources : undefined} autofocusSearch={page.state.searchFiles === true} onselect={pickFile} onclose={closeFiles} onquote={quote} />
		{/key}
	{:catch}<div class="fixed inset-x-0 top-0 z-[60] bg-(--chat-surface) p-3" role="alert">Could not load Files. <button class="underline" onclick={closeFiles}>Close</button></div>{/await}
{/if}
