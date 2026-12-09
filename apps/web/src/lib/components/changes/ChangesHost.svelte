<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import type { ProjectBoard } from '#lib/board.svelte.js';
	import type { WorkerSummary, ThreadSummary } from '@kemiri/protocol';
	import type { FilesNavigation } from '#lib/code/files-navigation.svelte.js';
	import { fileFromUrl, codeRootKey } from '#lib/code/file-location.js';
	import { changeSourceKey, changesFromUrl, changesStartFromUrl, withChanges, withChangesStart } from '#lib/code/project-changes.js';
	import { taskFromUrl } from '#lib/tasks.js';
	import { taskReviewScope, taskReviewSupported } from '#lib/code/task-code-review.js';
	import { useCodeTabNavigation } from '#lib/code/code-tab-navigation.svelte.js';
	import { codeResumeRoute } from '#lib/code/code-resume.js';
	import { withoutCodeRoute } from '#lib/code/code-tab-route.js';
	import { openWorkingChanges } from '#lib/code/working-changes-navigation.js';
	let { railOnly=false, backend, projectId, projectName, repository, board, navigation, threadId, workers = [], threads = [], chatButton, chatDockOpen = false }: {
		railOnly?:boolean; backend: BackendConnection; projectId: string; projectName: string; repository?: boolean; board?: ProjectBoard;
		navigation: FilesNavigation; threadId?: string; workers?: readonly WorkerSummary[]; threads?: readonly ThreadSummary[]; chatButton?: Snippet; chatDockOpen?: boolean;
	} = $props();
	const tabs=useCodeTabNavigation();
 const viewUrl=$derived(railOnly?tabs?.railUrl('changes',new URL(page.url.href))??new URL(withChangesStart(withoutCodeRoute(new URL(page.url.href))),page.url.href):new URL(page.url.href));
 const source = $derived(changesFromUrl(viewUrl));
	const pullRef = $derived(backend.features?.includes("pull-diffs") ? viewUrl.searchParams.get("pullReview") ?? viewUrl.searchParams.get("pull") : null);
	const sharedReview = $derived(taskReviewSupported(backend.features));
	const start = $derived(sharedReview && changesStartFromUrl(viewUrl));
	const scope = $derived(source?.kind === 'task' ? taskReviewScope(viewUrl.searchParams.get('part') ?? source.taskId, board?.tasks ?? []) : undefined);
 $effect(()=>{if(!railOnly&&sharedReview&&source?.kind==='task'&&scope?.kind==='part'&&source.taskId!==scope.taskId){const url=new URL(viewUrl.href);url.searchParams.set('changes',scope.taskId);url.searchParams.set('part',scope.partId);void goto(url.pathname+url.search+url.hash,{replace:true,reset:false,persistState:true,state:page.state});}});
	function navigateReview(href:string){if(railOnly){const route=codeResumeRoute(new URL(href,page.url.href));if(route)tabs?.setRailRoute(route);}else void goto(href,{replace:true,reset:false,persistState:true,state:page.state});}
 function selectTask(taskId:string){const scope=taskReviewScope(taskId,board?.tasks??[]);const target=new URL(withChanges(withoutCodeRoute(new URL(page.url.href)),{kind:'task',taskId:scope.taskId}),page.url.href);if(scope.kind==='part')target.searchParams.set('part',scope.partId);navigateReview(target.pathname+target.search+target.hash);}
	function openStart(){navigateReview(withChangesStart(withoutCodeRoute(new URL(page.url.href))));}
	const filesShown = $derived(!railOnly && navigation.available() && !!fileFromUrl(page.url));
	const working = $derived(source?.kind === 'working' ? source.root : undefined);
	const available = $derived(working ? backend.features?.includes('project-changes-working') : backend.features?.includes('project-changes'));
	const rootName = $derived(working?.kind === 'worker' ? workers.find(worker => worker.id === working?.workerId)?.title ?? codeRootKey(working)
		: working?.kind === 'thread' ? threads.find(thread => thread.id === working?.threadId)?.title ?? codeRootKey(working) : projectName);
	function close() {
		const url=withoutCodeRoute(new URL(page.url.href));
		const back=url.pathname+url.search+url.hash;
		// Close the view, not an arbitrary earlier code route in browser history.
		void goto(back, { replace: true, reset: false, persistState: true, state: { ...page.state, resumeCode: false } });
	}
</script>
{#if pullRef && !filesShown}
	{#await import('./ProjectChanges.svelte') then { default: ProjectChanges }}
		{#key `${backend.id}:${projectId}:${pullRef}`}
			<ProjectChanges {railOnly} routeUrl={viewUrl} {chatDockOpen} backendId={backend.id} client={backend.client} {projectId} source={{kind:'pull',ref:pullRef}} agentNotesSupported={backend.features?.includes("pull-review-notes")} pullSubmit={backend.features?.includes("pull-review-submit")} backendName={backend.name} onfiles={navigation.available()?()=>tabs?tabs.selectRail('files'):void navigation.open():undefined} onquickopen={navigation.available() ? root => void navigation.open('', undefined, true, root) : undefined} onclose={close}/>
		{/key}
	{/await}
{:else if start && !filesShown}
	{#await import('./TaskChangesStart.svelte') then { default: TaskChangesStart }}
		<TaskChangesStart {railOnly} client={backend.client} {projectId} {projectName} {board} onclose={close} ontask={selectTask}
			onquickopen={navigation.available() ? () => void navigation.open('', undefined, true) : undefined} onfiles={navigation.available() ? () => tabs?tabs.selectRail('files'):void navigation.open() : undefined}
			onworking={backend.features?.includes('project-changes-working') && navigation.root().kind !== 'revision' && repository !== false ? () => railOnly?navigateReview(withChanges(withoutCodeRoute(new URL(page.url.href)),{kind:'working',root:navigation.root()})):void openWorkingChanges(navigation.root()) : undefined} />
	{:catch}<div class="fixed inset-x-0 top-0 z-[60] bg-(--chat-surface) p-4" role="alert">Could not load Changes. <button class="underline" onclick={close}>Close</button></div>{/await}
{:else if source && !filesShown}
	{#if available && sharedReview && source.kind === 'task' && scope}
		{#await import('./TaskChangesReview.svelte') then { default: TaskChangesReview }}
			{#key `${backend.id}:${projectId}:${JSON.stringify(scope)}`}
				<TaskChangesReview {railOnly} routeUrl={viewUrl} {chatButton} {chatDockOpen} backendId={backend.id} client={backend.client} {projectId} {scope} {board} onclose={close} onstart={openStart} onselecttask={selectTask}
					onquickopen={navigation.available() ? () => void navigation.open('', undefined, true) : undefined} onfiles={navigation.available() ? () => tabs?tabs.selectRail('files'):void navigation.open() : undefined} />
			{/key}
		{:catch}<div class="fixed inset-x-0 top-0 z-[60] bg-(--chat-surface) p-4" role="alert">Could not load task review. <button class="underline" onclick={close}>Close</button></div>{/await}
	{:else if available}
		{#await import('./ProjectChanges.svelte') then { default: ProjectChanges }}
			{#key `${backend.id}:${projectId}:${changeSourceKey(source)}`}
				<ProjectChanges {railOnly} routeUrl={viewUrl} {chatDockOpen} backendId={backend.id} client={backend.client} {projectId} repository={working?.kind === 'project' || !working ? repository : undefined} {source} {rootName}
					taskId={taskFromUrl(page.url) ?? undefined} sourceThreadId={working?.kind === 'thread' ? working.threadId : threadId}
					taskTitle={source.kind === 'task' ? board?.task(source.taskId)?.title : undefined} onclose={close}
					onquickopen={navigation.available() ? root => void navigation.open('', undefined, true, root) : undefined} onfiles={navigation.available() ? () => tabs?tabs.selectRail('files'):void navigation.open('', undefined, false, working) : undefined} />
			{/key}
		{:catch}
			<div class="fixed inset-x-0 top-0 z-[60] flex items-center justify-between bg-(--chat-surface) p-4" role="alert">Could not load Changes. <button type="button" class="underline" onclick={close}>Close</button></div>
		{/await}
	{:else if working && backend.features !== undefined}
		<div class="fixed inset-x-0 top-0 z-[60] flex items-center justify-between bg-(--chat-surface) p-4" role="status">Uncommitted changes are not available on this backend. <button type="button" class="underline" onclick={close}>Close</button></div>
	{/if}
{/if}
