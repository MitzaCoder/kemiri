<script lang="ts">
	import { taskDisplayToneClass, taskDisplayWords } from '#lib/tasks.js';
	import type { BoardTask } from '@kemiri/protocol';

	let { id, task, href, prefix, onclick, fresh = false }: {
		id: string; task?: BoardTask; href: string; prefix?: 'Now' | 'From'; onclick: (event: MouseEvent) => void; fresh?: boolean;
	} = $props();
	const status = $derived(task ? taskDisplayWords(task) : undefined);
</script>

<!-- One calm line: a dot, the title in normal type, and "<Now/From> T41 · Done" at the end. -->
<a {href} {onclick} data-no-task-preview title={task ? `${id} ${task.title} · ${status}` : id} class:fresh
	class="task-row grid min-h-10 grid-cols-[1.125rem_minmax(0,1fr)_auto] items-center gap-2 rounded-xl px-2.5 text-sm text-(--chat-fg) hover:bg-(--chat-surface) {task ? taskDisplayToneClass(task) : ''}">
	<span class="flex justify-center">{#if task}<span class="task-status-dot" aria-hidden="true"></span>{/if}</span>
	<span class="truncate">{task ? task.title : id}</span>
	<span class="text-xs whitespace-nowrap text-(--chat-fg-muted)">{prefix ? `${prefix} ` : ''}<span class="font-mono">{id}</span>{status ? ` · ${status}` : ''}</span>
</a>

<style>
	.task-row { transition: background-color .25s; }
	@media (prefers-reduced-motion: no-preference) {
		.fresh { animation: task-row-in .55s cubic-bezier(.2, .75, .2, 1) both; }
	}
	@keyframes task-row-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
</style>
