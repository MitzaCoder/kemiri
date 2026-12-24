<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import type { BoardTask } from '@kemiri/protocol';
	import { hasMultipleTaskCoordinators, useCoordinatorTaskView } from '#lib/coordinator-task-view.js';
	import { taskCoordinator } from '#lib/coordinators.js';
	import type { ProjectBoard } from '#lib/board.svelte.js';
	import CoordinatorMark from './CoordinatorMark.svelte';
	import TaskCoordinatorPicker from './TaskCoordinatorPicker.svelte';
	let { task, board, compact }: { task: BoardTask; board: ProjectBoard | undefined; compact: boolean } = $props();
	const getTaskView = useCoordinatorTaskView();
	const view = $derived.by(() => {
		const current = getTaskView?.();
		return current && hasMultipleTaskCoordinators(current) ? current : undefined;
	});
	const owner = $derived(view?.roster.find(row => row.id === taskCoordinator(task)));
	const label = $derived(owner?.title ?? taskCoordinator(task));
	let picked = $state<BoardTask>();
	export function canMove(): boolean { return !!view && !!board && !task.archived; }
	export function openPicker(): void { if (canMove()) picked = task; }
</script>
{#if view && board}
	<div class="task-coordinator min-w-0 max-w-full">
		{#if !task.archived}
			<button class={compact ? 'task-meta-chip' : 'flex min-h-11 max-w-full items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium text-(--chat-fg-muted) hover:bg-(--chat-surface-2)'} aria-label={`Move to coordinator · ${label}`} title={`Move to coordinator · ${label}`} onclick={openPicker}>
				{#if owner}<CoordinatorMark thread={owner} />{/if}
				<span class="truncate">{label}</span>
				<ChevronDownIcon class="size-3 shrink-0" aria-hidden="true" />
			</button>
		{:else}<span class="block truncate text-xs" class:task-meta-chip={compact}>{label}</span>{/if}
	</div>
	{#if picked && picked.id === task.id}<TaskCoordinatorPicker task={picked} {board} roster={view.roster} onclose={() => picked = undefined} />{/if}
{/if}
