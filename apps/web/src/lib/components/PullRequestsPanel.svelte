<script lang="ts">
	import { withoutCodeRoute } from '#lib/code/code-tab-route.js';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import type { PullRequestRow, RefDetails } from '@kemiri/protocol';
	import GitPullRequest from '@lucide/svelte/icons/git-pull-request';
	let { backend, projectId, selectedRef }: { backend: BackendConnection; projectId: string; selectedRef: string | null } = $props();
	const catalogue = $derived(backend.pullRequests);
	const rows = $derived(catalogue?.rows.filter(row => row.projectIds.includes(projectId)) ?? []);
	const others = $derived(catalogue?.rows.filter(row => row.projectIds.length === 0) ?? []);
	let query = $state('');
	let selected = $state<PullRequestRow>();
	let details = $state<Extract<RefDetails, { kind: 'pull' }>>();
	let error = $state('');
	let opening = 0;
	async function open(ref: string) {
		if (backend.features?.includes('pull-diffs')) { const url=withoutCodeRoute(new URL(page.url.href)); url.searchParams.set('pullReview',ref); void goto(url.pathname+url.search+url.hash,{reset:false,persistState:true,state:page.state}); return; }
		const request = ++opening;
		error = ''; selected = undefined; details = undefined;
		const matches = rows.filter(row => row.url.toLowerCase() === ref.toLowerCase() || `#${row.number}` === ref || `${row.repo.split('/')[1]}#${row.number}` === ref);
		if (matches.length === 1) { selected = matches[0]; return; }
		try {
			const result = await backend.client.readRefDetails(projectId, ref);
			if (request !== opening) return;
			if (result?.kind === 'pull') details = result;
			else error = 'No pull request found. Try its GitHub URL.';
		} catch { if (request === opening) error = 'Could not open pull request.'; }
	}
	$effect(() => { if (selectedRef && !backend.features?.includes("pull-diffs")) void open(selectedRef); });
	function checks(row: PullRequestRow): string {
		return row.checks === 'SUCCESS' ? 'Checks pass' : row.checks === 'FAILURE' || row.checks === 'ERROR' ? 'Checks failing' : row.checks ? 'Checks pending' : 'No checks';
	}
	function age(at: string): string {
		const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(at)) / 60000));
		return minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.floor(minutes / 60)} h ago` : `${Math.floor(minutes / 1440)} d ago`;
	}
	const groups = $derived([
		{ name: 'Waiting for your review', rows: rows.filter(row => row.waiting) },
		{ name: 'Yours', rows: rows.filter(row => row.own && !row.waiting) },
		{ name: 'All open', rows: rows.filter(row => !row.own && !row.waiting) }
	]);
</script>
<div class="min-h-0 flex-1 overflow-y-auto p-3 space-y-4 text-sm" aria-label="Pull requests">
	<div class="flex items-start justify-between gap-2">
		<div><h2 class="font-semibold">Pull requests</h2><p class="text-xs text-(--chat-fg-muted)">GitHub · {catalogue?.account ?? 'Not connected'} · {backend.name}</p>
		{#if catalogue?.checkedAt}<p class="text-xs text-(--chat-fg-muted)">Checked {age(catalogue.checkedAt)}</p>{/if}</div>
		<button class="rounded-md border border-(--chat-border) px-2 py-1 text-xs" onclick={() => void backend.refreshPullRequests()}>Refresh</button>
	</div>
	<form class="flex gap-2" onsubmit={(event) => { event.preventDefault(); void open(query.trim()); }}>
		<input class="min-w-0 flex-1 rounded-md border border-(--chat-border) bg-(--chat-surface) p-2 text-xs" bind:value={query} placeholder="Paste a PR link or type #123" aria-label="Pull request link or number" required />
		<button class="rounded-md border border-(--chat-border) px-3 text-xs">Open</button>
	</form>
	{#if catalogue?.error}<p role="status" class="text-xs text-(--chat-warning)">{catalogue.error} Last results are shown.</p>{/if}
	{#if catalogue?.truncated}<p class="text-xs text-(--chat-fg-muted)">Showing the most recently updated requests. More are on GitHub.</p>{/if}
	{#if error}<p role="alert" class="text-xs text-(--chat-warning)">{error}</p>{/if}
	{#if selected || details}
		{@const pr = selected ?? details!}
		<section class="rounded-xl border border-(--chat-border) bg-(--chat-surface) p-3 space-y-2">
			<div class="flex justify-between gap-2"><h3 class="font-semibold">#{pr.number} {pr.title}</h3><button class="text-xs" onclick={() => { selected = undefined; details = undefined; }}>Close</button></div>
			<p class="text-xs text-(--chat-fg-muted)">{pr.repo} · {pr.author ?? 'Unknown'} · {pr.headBranch} → {pr.baseBranch}</p>
			<p class="text-xs">+{pr.additions} −{pr.deletions} · {pr.changedFiles} files</p>
			{#if selected}<p class="text-xs">{checks(selected)} · {selected.review?.replaceAll('_', ' ').toLowerCase() ?? 'No review decision'}</p><p class="whitespace-pre-wrap break-words text-xs">{selected.description || 'No description'}</p>{/if}
			{#if details?.checks}<p class="text-xs">{details.checks.passed} passed · {details.checks.failing} failing · {details.checks.running} running</p>{/if}
			<a class="text-(--accent-2) underline text-xs" href={pr.url} target="_blank" rel="noreferrer">Open on GitHub ↗</a>
		</section>
	{/if}
	{#each groups as group (group.name)}
		<section><h3 class="mb-2 flex justify-between font-semibold text-xs">{group.name}<span class="text-(--chat-fg-muted)">{group.rows.length}</span></h3>
			<div class="rounded-xl border border-(--chat-border) divide-y divide-(--chat-border) bg-(--chat-surface)">
				{#each group.rows as row (row.url)}
					<button class="flex w-full items-start gap-2 p-3 text-left hover:bg-(--chat-surface-2)" onclick={() => void open(row.url)}>
						<GitPullRequest size={18} class="mt-0.5 shrink-0 text-(--accent-2)" />
						<span class="min-w-0 space-y-1"><span class="block font-medium break-words">#{row.number} {row.title}</span><span class="block text-xs text-(--chat-fg-muted)">{row.author ?? 'Unknown'} · {row.headBranch} · {age(row.updatedAt)}</span><span class="block text-xs">{checks(row)}{row.review ? ` · ${row.review.replaceAll('_', ' ').toLowerCase()}` : ''}{row.draft ? ' · Draft' : ''}{row.later ? ' · Later' : ''}{row.taskLinks?.find(link => link.projectId === projectId) ? ` · ${row.taskLinks.find(link => link.projectId === projectId)!.taskId}` : ''}</span></span>
					</button>
				{:else}<p class="p-3 text-xs text-(--chat-fg-muted)">None</p>{/each}
			</div>
		</section>
	{/each}
	{#if others.length}<section><h3 class="font-semibold text-xs mb-2">Other repositories · {others.length}</h3>{#each others as row (row.url)}<a class="block rounded-lg border border-(--chat-border) p-3 text-xs mb-2" href={row.url} target="_blank" rel="noreferrer">{row.repo} #{row.number} · {row.title} ↗</a>{/each}</section>{/if}
</div>
