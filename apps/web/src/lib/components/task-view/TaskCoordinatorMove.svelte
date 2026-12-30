<!-- Moves a task to another coordinator. It draws only the picker; the page asks it who holds the task now. -->
<script lang="ts">
	import type { BoardTask } from '@kemiri/protocol';
	import type { ProjectBoard } from '#lib/board.svelte.js';
	import { hasMultipleTaskCoordinators, useCoordinatorTaskView } from '#lib/coordinator-task-view.js';
	import { taskCoordinator } from '#lib/coordinators.js';
	import TaskCoordinatorPicker from '../TaskCoordinatorPicker.svelte';

	let { task, board }: { task: BoardTask; board: ProjectBoard | undefined } = $props();
	const getTaskView = useCoordinatorTaskView();
	const view = $derived.by(() => {
		const current = getTaskView?.();
		return current && hasMultipleTaskCoordinators(current) ? current : undefined;
	});
	let picked = $state<BoardTask>();
	export function coordinatorName(): string | undefined {
		return view && (view.roster.find(row => row.id === taskCoordinator(task))?.title ?? taskCoordinator(task));
	}
	export function canMove(): boolean { return !!view && !!board && !task.archived; }
	export function openPicker(): void { if (canMove()) picked = task; }
</script>

{#if view && board && picked?.id === task.id}
	<TaskCoordinatorPicker task={picked} {board} roster={view.roster} onclose={() => picked = undefined} />
{/if}
