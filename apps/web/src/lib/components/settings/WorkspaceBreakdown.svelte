<script lang="ts">
	import type { ProjectStorageUsage } from '@kemiri/protocol';
	import { relativeTime } from '#lib/relative-time.js';
	import { diskSize, workspaceRows } from '#lib/storage-summary.js';

	let { projects, computer, now }: { projects: ProjectStorageUsage[]; computer: boolean; now: number } = $props();
	const rows = $derived(workspaceRows(projects));
	const filters = ['all', 'finished', 'idle', 'running'] as const;
	let filter = $state<typeof filters[number]>('all');
	let limit = $state(5);
	const visible = $derived(filter === 'all' ? rows : rows.filter(row => row.state === filter));
</script>

<div class="flex flex-wrap gap-1.5 py-2" role="group" aria-label="Workspace status">
	{#each filters as option}
		{@const count = option === 'all' ? rows.length : rows.filter(row => row.state === option).length}
		{#if count || filter === option}
			<button class="min-h-8 rounded-full border border-(--chat-border) bg-card px-3 text-xs capitalize aria-pressed:bg-foreground aria-pressed:text-background max-sm:min-h-11"
				aria-pressed={option === filter} onclick={() => { filter = option; limit = 5; }}>{option} {count}</button>
		{/if}
	{/each}
</div>
{#each visible.slice(0, limit) as row (`${row.projectId}:${row.id}`)}
	<div class="border-t border-(--chat-border) py-3 text-sm">
		<div class="flex justify-between gap-3 font-semibold">
			<span class="wrap-anywhere">{row.label}</span><span class="shrink-0 tabular-nums">{diskSize(row.bytes)}</span>
		</div>
		<p class="text-xs leading-5 text-muted-foreground">
			{#if computer}{row.projectName} · {/if}{row.id.startsWith('thread:') ? 'Background job' : 'Worker'}
			· {row.state === 'running' ? `updated ${relativeTime(row.updatedAt, now)}` : row.state === 'unknown' ? 'status unavailable' : `${row.state} · updated ${relativeTime(row.updatedAt, now)}`}
		</p>
		<div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
			{#if row.state === 'running'}
				<span class="rounded-full bg-primary/10 px-2 py-1 font-semibold text-primary">Running</span>
			{:else if row.keepReason}
				<span class="rounded-lg bg-amber-500/10 px-2 py-1 font-medium text-amber-800 dark:text-amber-300">Kept: {row.keepReason}</span>
			{:else if row.id.startsWith('thread:')}
				<span>Kept until archived</span>
			{:else}
				<span class="text-muted-foreground">No recent cleanup decision</span>
			{/if}
			{#if row.ignoredDirectoryBytes}
				<span class="text-muted-foreground">{diskSize(row.ignoredDirectoryBytes)} in ignored folders</span>
			{/if}
		</div>
	</div>
{/each}
{#if !visible.length}<p class="py-3 text-sm text-muted-foreground">No matching workspaces.</p>{/if}
{#if limit < visible.length}
	<button class="min-h-11 text-sm font-medium text-primary" onclick={() => limit += 50}>Show {Math.min(50, visible.length - limit)} more, largest first</button>
{/if}
