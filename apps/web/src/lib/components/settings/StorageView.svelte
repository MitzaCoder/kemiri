<script lang="ts">
	import { page } from '$app/state';
	import { onMount, tick, untrack } from 'svelte';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { relativeTime } from '#lib/relative-time.js';
	import { ADVANCED_GROUPS, backendSettingsHref, projectAdvancedHref } from '#lib/settings.js';
	import { diskGauge, diskSize, largestEntries, projectShares, storageKinds, type StorageKind } from '#lib/storage-summary.js';
	import Banner from '../Banner.svelte';
	import Segmented from './Segmented.svelte';
	import StorageCleanup from './StorageCleanup.svelte';
	import StorageGroup from './StorageGroup.svelte';
	import WorkspaceBreakdown from './WorkspaceBreakdown.svelte';

	let { backend, projectId }: { backend: BackendConnection; projectId?: string } = $props();
	let now = $state(Date.now());
	let error = $state(false);
	let review = $state(false);
	let split = $state('kind');
	let expanded = $state<StorageKind | undefined>(untrack(() => projectId ? 'workspaceBytes' : undefined));
	const summary = $derived(backend.storageSummary);
	const project = $derived(summary?.projects.find(p => p.projectId === projectId));
	const projects = $derived(project ? [project] : summary?.projects ?? []);
	const totals = $derived(projectId ? project?.totals : summary?.totals);
	const kinds = $derived(totals ? storageKinds(totals) : []);
	const workspaceCount = $derived(projects.reduce((sum, p) => sum + p.workspaces.length, 0));
	const finishedCount = $derived(projects.reduce((sum, p) => sum + p.workspaces.filter(w => w.state === 'finished').length, 0));
	const disk = $derived(summary && totals ? diskGauge(summary, totals.totalBytes) : undefined);
	const low = $derived(backend.status?.disks?.some(disk => disk.low));
	const supported = $derived(backend.supports('storage-summary'));

	onMount(() => {
		const timer = setInterval(() => now = Date.now(), 30_000);
		return () => clearInterval(timer);
	});

	// Reads only the saved snapshot and opts the socket into pushes. Subscribe again on reconnect.
	$effect(() => {
		if (!backend.ready || !supported) return;
		let active = true;
		error = false;
		void backend.client.readStorageSummary().then(saved => {
			if (active) backend.storageSummary = saved;
		}).catch(() => { if (active) error = true; });
		return () => { active = false; };
	});

	// The Advanced page may have tried to scroll before the last group's content had a height.
	let group: HTMLDivElement;
	let anchored = false;
	$effect(() => {
		if (!projectId || !project || page.url.hash !== '#storage' || anchored) return;
		anchored = true;
		void tick().then(() => group?.scrollIntoView());
	});
</script>

<div class="storage flex min-w-0 flex-col gap-4" id={projectId ? ADVANCED_GROUPS.storage : undefined} bind:this={group}>
	{#if projectId}
		<div class="flex items-center justify-between gap-2 px-1">
			<h3 class="text-xs font-semibold tracking-wide text-(--chat-fg-subtle) uppercase">Storage</h3>
			<a class="text-sm font-medium text-primary hover:underline" href={backendSettingsHref(backend.id, 'storage')}>This computer ›</a>
		</div>
	{/if}
	{#if !supported}
		<Banner tone="info">This computer does not report storage by kind yet.</Banner>
	{:else}
		{#if error}<Banner tone="error">Could not read the latest storage summary.</Banner>
		{:else if !backend.ready}<p role="status" class="text-sm text-muted-foreground">Waiting for a connection to {backend.name}…</p>{/if}
		{#if summary && totals}
			<section class="rounded-2xl border border-(--chat-border) bg-card p-4 sm:p-5" class:low aria-label="Disk use">
				<div class="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
					<div>
						<p class="text-3xl font-bold tracking-tight tabular-nums sm:text-4xl">{diskSize(totals.totalBytes)}</p>
						<p class="mt-1 text-[0.8125rem] text-muted-foreground">{project ? `used by ${project.name}` : 'used by Kemiri on this computer'}</p>
					</div>
					<time class="text-xs leading-6 text-muted-foreground" datetime={summary.measuredAt} title={new Date(summary.measuredAt).toLocaleString()}>Measured {relativeTime(summary.measuredAt, now)}</time>
				</div>
				{#if low}<p class="mt-2 text-sm font-semibold text-amber-800 dark:text-amber-300">Disk almost full</p>{/if}
				{#if kinds.length}
					<div class="mt-4 flex h-4 gap-px overflow-hidden rounded-full" role="img" aria-label="Storage by kind: {kinds.map(row => `${row.label} ${diskSize(row.bytes)}`).join(', ')}">
						{#each kinds as row (row.kind)}
							<span style:flex={row.bytes} style:background={row.color} title="{row.label} · {diskSize(row.bytes)}"></span>
						{/each}
					</div>
				{/if}
				{#if disk}
					{#if disk.other !== null}
						<div class="mt-2 flex h-1.5 overflow-hidden rounded-full bg-background ring-1 ring-foreground/10" aria-hidden="true">
							<span class="bg-primary" style:flex={totals.totalBytes}></span><span class="bg-foreground/20" style:flex={disk.other}></span><span style:flex={disk.free}></span>
						</div>
					{/if}
					<div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs leading-5 text-muted-foreground">
						{#if disk.other !== null}
							<span><i class="bg-primary"></i>{project ? 'This project' : 'Kemiri'} {diskSize(totals.totalBytes)}</span>
							<span><i class="bg-foreground/20"></i>Other files {diskSize(disk.other)}</span>
						{/if}
						<span><i class="bg-background ring-1 ring-foreground/20"></i>Free {diskSize(disk.free)} of {diskSize(disk.total)}</span>
					</div>
				{/if}
			</section>
			{#if project?.partial ?? summary.partial}<Banner tone="warning">Some folders could not be measured. Totals may be low.</Banner>{/if}
		{/if}
		{#if backend.supports('storage-cleanup')}
			{#key backend.id}
				<StorageCleanup {backend} {projectId} onRemoved={() => review = false} />
			{/key}
		{/if}
		{#if summary && totals}
			{#if !projectId}
				<Segmented options={[{ value: 'kind', label: 'By kind' }, { value: 'project', label: 'By project' }]} value={split} onchange={value => split = value}
					label="Group storage" compact class="w-fit max-sm:grid-cols-2" />
			{/if}
			{#if !kinds.length}<p class="text-sm text-muted-foreground">No storage recorded.</p>
			{:else if split === 'project'}
				<div class="rows">
					{#each projectShares(summary) as share (share.projectId)}
						{#if share.projectId}
							<a class="row" href={projectAdvancedHref(backend.id, share.projectId, 'storage')}>
								<strong class="flex-1 wrap-anywhere">{share.label}</strong><strong>{diskSize(share.bytes)}</strong><ChevronRight class="size-4 shrink-0" />
							</a>
						{:else}
							<div class="row"><div class="flex-1"><strong>{share.label}</strong><p class="hint">Tools, releases, request logs and other shared files.</p></div><strong class="shrink-0">{diskSize(share.bytes)}</strong><span class="size-4"></span></div>
						{/if}
					{/each}
				</div>
			{:else}
				<div class="rows">
					{#each kinds as row (row.kind)}
						{@const open = expanded === row.kind}
						{@const hasItems = row.kind === 'workspaceBytes' || row.kind === 'artifactBytes' || row.kind === 'upgradeCopyBytes'}
						{@const canExpand = hasItems || (!projectId && projects.some(p => p.totals[row.kind] > 0))}
						{#snippet category()}
							<i style:background={row.color}></i>
							<span class="min-w-0 flex-1">
								<strong>{row.label}</strong>
								<span class="hint">
									{#if row.kind === 'workspaceBytes'}
										{workspaceCount} working {workspaceCount === 1 ? 'copy' : 'copies'}, {finishedCount} finished.
										{#if totals.ignoredDirectoryBytes}{diskSize(totals.ignoredDirectoryBytes)} in ignored folders.{/if}
									{:else}{row.hint}{/if}
								</span>
							</span>
							<strong class="shrink-0">{diskSize(row.bytes)}</strong>
						{/snippet}
						<div class:open>
							{#if canExpand}
								<button class="row" aria-expanded={open} onclick={() => expanded = open ? undefined : row.kind}>
									{@render category()}<ChevronRight class="size-4 shrink-0 text-muted-foreground {open ? 'rotate-90' : ''}" />
								</button>
							{:else}<div class="row">{@render category()}<span class="size-4"></span></div>{/if}
							{#if open && canExpand}
								<div class="border-t border-(--chat-border) px-4 sm:pr-11 sm:pl-10">
									{#if row.kind === 'workspaceBytes'}
										<WorkspaceBreakdown {projects} computer={!projectId} {now} />
										<p class="hint pb-3">Ignored folders can include dependencies and build output. Finishing a task alone does not make its workspace safe to remove.</p>
									{:else if row.kind === 'artifactBytes' || row.kind === 'upgradeCopyBytes'}
										{#each largestEntries(projects, row.kind) as entry (`${entry.projectId}:${entry.id}`)}
											<div class="detail"><span class="min-w-0 wrap-anywhere">{entry.label}{#if !projectId}<span class="hint">{entry.projectName}</span>{/if}</span><strong>{diskSize(entry.bytes)}</strong></div>
										{:else}<p class="hint py-3">No individual sizes were recorded.</p>{/each}
									{:else if !projectId}
										{#each projectShares(summary, row.kind) as share (share.projectId)}
											<div class="detail">{#if share.projectId}<a class="text-primary hover:underline" href={projectAdvancedHref(backend.id, share.projectId, 'storage')}>{share.label}</a>{:else}{share.label}{/if}<strong>{diskSize(share.bytes)}</strong></div>
										{/each}
									{/if}
								</div>
							{/if}
						</div>
					{/each}
				</div>
			{/if}
			<div class="text-xs leading-5 text-muted-foreground">
				<p>Sizes are approximate. Shared files count once.</p>
				{#if project?.cleanupCheckedAt}<p>Automatic workspace cleanup last checked {relativeTime(project.cleanupCheckedAt, now)}.</p>{/if}
			</div>
			{#if projectId && backend.supports('storage') && totals.workspaceBytes}
				{#if review}<StorageGroup {backend} {projectId} review />
				{:else}<button class="min-h-11 self-start rounded-xl border border-(--chat-border) bg-card px-4 text-sm font-medium" onclick={() => review = true}>Check finished workspaces for cleanup</button>{/if}
			{/if}
		{:else if backend.ready && !error}
			<p role="status" class="text-sm text-muted-foreground">{summary === undefined ? 'Loading storage…' : 'No measurement yet. Storage will update automatically.'}</p>
		{/if}
	{/if}
</div>

<style>
	.storage { font-variant-numeric: tabular-nums; overflow-wrap: anywhere; scroll-margin-top: 1rem; }
	.low { border-color: var(--color-amber-500); background: color-mix(in oklab, var(--color-amber-500) 8%, var(--card)); }
	i { display: inline-block; flex: none; width: .56rem; height: .56rem; border-radius: .15rem; margin-right: .38rem; }
	.rows { background: var(--card); border: 1px solid var(--chat-border); border-radius: 1rem; overflow: hidden; }
	.rows > :not(:first-child), .detail + .detail { border-top: 1px solid var(--chat-border); }
	.row, .detail { display: flex; align-items: center; gap: .65rem; padding: .9rem 1rem; font-size: .875rem; width: 100%; text-align: left; }
	.row i { margin: 0; }
	.row strong, .detail strong { font-weight: 600; }
	.detail { justify-content: space-between; padding-inline: 0; }
	.detail strong { white-space: nowrap; }
	.open, button.row:hover, a.row:hover { background: color-mix(in oklab, var(--accent-2) 6%, var(--card)); }
	.row:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
	.hint { display: block; font-size: .78rem; line-height: 1.5; color: var(--muted-foreground); }
	@media (max-width: 40rem) {
		.row { padding: .8rem .7rem; gap: .45rem; align-items: baseline; }
		.row .hint { margin-right: -5.3rem; padding-top: .2rem; }
	}
</style>
