<script lang="ts">
	import CheckIcon from '@lucide/svelte/icons/check';
	import type { TaskFamily } from '../task-families.js';

	let { parts, taskHref, onopentask }: {
		parts: NonNullable<TaskFamily['doneParts']>;
		taskHref: (id: string) => string;
		onopentask?: (id: string) => void;
	} = $props();
	const previewCount = 3;
	let showAll = $state(false);
</script>

{#each showAll ? parts : parts.slice(0, previewCount) as part (part.id)}
	<li>
		<a href={taskHref(part.id)} onclick={() => onopentask?.(part.id)}
			class="flex items-center gap-2 rounded-lg px-3 py-2 text-xs text-(--chat-fg-muted) hover:bg-(--chat-surface-2) hover:text-(--chat-fg)">
			<CheckIcon class="size-3.5 shrink-0 text-(--chat-success)" aria-hidden="true" />
			<span class="[overflow-wrap:anywhere]"><span class="sr-only">Done: </span>{part.title}</span>
		</a>
	</li>
{/each}
{#if parts.length > previewCount}
	<li>
		<button type="button" class="rounded-lg px-3 py-2 text-xs text-(--accent-2) hover:bg-(--chat-surface-2)"
			aria-expanded={showAll} onclick={() => showAll = !showAll}>
			{showAll ? 'Show fewer done parts' : `Show ${parts.length - previewCount} more done ${parts.length === previewCount + 1 ? 'part' : 'parts'}`}
		</button>
	</li>
{/if}
