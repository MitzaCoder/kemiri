<script lang="ts">
	import { taskDisplayToneClass, taskDisplayWords } from '#lib/tasks.js';
	import type { BoardTask } from '@kemiri/protocol';

	let { id, task, href, showTitle = false, prefix, onclick }: {
		id: string; task?: BoardTask; href: string; showTitle?: boolean; prefix?: 'Now' | 'From'; onclick: (event: MouseEvent) => void;
	} = $props();
	const status = $derived(task ? taskDisplayWords(task) : undefined);
</script>

<a {href} {onclick} data-no-task-preview title={task ? `${id} ${task.title} · ${status}` : id}
	class="inline-flex max-w-full items-center gap-1.5 rounded-md bg-(--chat-surface-2)/65 px-1.5 py-0.5 text-[0.6875rem] text-(--chat-fg-muted) hover:bg-(--chat-surface-2) hover:text-(--chat-fg) {task ? taskDisplayToneClass(task) : ''}">
	{#if task}<span class="task-status-dot" aria-hidden="true"></span>{/if}
	<span class="truncate">{prefix ? `${prefix} ` : ''}<span class="font-mono font-medium">{id}</span>{showTitle && task ? ` ${task.title}` : ''}{status ? ` · ${status}` : ''}</span>
</a>
