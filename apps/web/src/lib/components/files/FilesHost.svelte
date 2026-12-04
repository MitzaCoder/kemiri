<script lang="ts">
	import { openWorkingChanges } from '#lib/code/working-changes-navigation.js';
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import type { WorkerSummary, ThreadSummary, CodeSource, CodeSourcesListResponse, CodeRoot } from '@kemiri/protocol';
	import { fileFromUrl, codeRootKey, withFile } from '#lib/code/file-location.js';
	import { closeFiles, selectFileLocation, type FilesNavigation } from '#lib/code/files-navigation.svelte.js';
	import { directEditDraft, fileWritesEnabled } from '#lib/code/file-edit.js';
	import { CLEANUP_SOURCE_DRAFT, legacyCodeSources, type SourceTask } from '#lib/code/source-presentation.js';
	import { fileRootChoices } from '#lib/code/files-view.js';
	import { changesFromUrl, changesStartFromUrl, withChanges, withChangesStart } from '#lib/code/project-changes.js';
	import { taskFromUrl } from '#lib/tasks.js';
	import { draftKey } from '#lib/drafts.js';
	import { moveReviewToDraft } from '#lib/artifact-review-draft.js';
	import { projectHref, threadHref } from '#lib/backends.js';
	let { backend, projectId, projectName, repository, navigation, workers = [], threads = [], tasks = [], threadId, onquote }: {
		backend: BackendConnection; projectId: string; projectName: string; repository?: boolean; navigation: FilesNavigation;
		workers?: readonly WorkerSummary[]; threads?: readonly ThreadSummary[]; tasks?: readonly SourceTask[]; threadId?: string; onquote?: (quote: string) => void;
	} = $props();
	const file = $derived(navigation.available() ? fileFromUrl(page.url) : undefined);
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
	function pickSource(row: CodeSource, version?: CodeRoot) {
		selectedSource = row;
		void selectFileLocation({ root: version ?? row.root, path: version ? file?.path ?? '' : '' });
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
{#if file}
	{#await import('./ProjectFiles.svelte') then {default: ProjectFiles}}
		{#key `${backend.id}:${projectId}:${codeRootKey(file.root)}`}
			<ProjectFiles {file} client={backend.client} backendId={backend.id} {projectId} {projectName} {roots} {taskId} {threadId} {writesEnabled} ontellagent={tellAgent}
				{changesHref} quickOpenEnabled={backend.features?.includes('files-quick-open') === true} {sourcesEnabled} {sourceFactsSupported} sourceTasks={tasks} catalog={sourceCatalog} {source} {sourceLoading} {sourceError} {refreshSources} onSource={pickSource} onworking={backend.features?.includes('project-changes-working') && workingRoot && workingRoot.kind !== 'revision' && (workingRoot.kind !== 'project' || repository !== false) ? () => void openWorkingChanges(workingRoot!) : undefined} oncleanup={backend.supports('conversation') ? cleanupSources : undefined} autofocusSearch={page.state.searchFiles === true} onselect={file => void selectFileLocation(file)} onclose={closeFiles} onquote={quote} linkFor={file => withFile(page.url, file)} />
		{/key}
	{:catch}<div class="fixed inset-x-0 top-0 z-[60] bg-(--chat-surface) p-3" role="alert">Could not load Files. <button class="underline" onclick={closeFiles}>Close</button></div>{/await}
{/if}
