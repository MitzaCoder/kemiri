<script lang="ts">
	import Bot from '@lucide/svelte/icons/bot';
	import Hammer from '@lucide/svelte/icons/hammer';
	import Check from '@lucide/svelte/icons/check';
	import { WORK_QUESTION, workOption } from '#lib/chat-work.js';

	let { title, direct, compact = false, disabled = false, onchange }: {
		title: string;
		direct: boolean;
		compact?: boolean;
		disabled?: boolean;
		onchange: (direct: boolean) => void;
	} = $props();
</script>

<div role="group" aria-label={WORK_QUESTION} class="grid min-w-0 grid-cols-2 gap-2" class:compact>
	{#each [false, true] as buildsHere}
		{@const option = workOption(title, buildsHere)}
		<button type="button" {disabled} aria-pressed={direct === buildsHere} onclick={() => onchange(buildsHere)}>
			{#if !compact}
				{#if buildsHere}<Hammer class="mt-0.5 size-4 shrink-0" aria-hidden="true" />{:else}<Bot class="mt-0.5 size-4 shrink-0" aria-hidden="true" />{/if}
			{/if}
			<span class="min-w-0 flex-1 wrap-anywhere">
				<span class="block font-semibold">{option.label}</span>
				{#if !compact}<span class="mt-0.5 block text-xs text-(--chat-fg-muted)">{option.hint}</span>{/if}
			</span>
			{#if direct === buildsHere}<Check class="mt-0.5 size-4 shrink-0" aria-hidden="true" />{/if}
		</button>
	{/each}
</div>

<style>
	button {
		display: flex; align-items: flex-start; gap: .45rem;
		border: 1px solid var(--chat-border); border-radius: .65rem;
		padding: .6rem; font-size: .8125rem; text-align: left;
	}
	button:hover { background: var(--chat-surface-2); }
	button[aria-pressed='true'] {
		border-color: var(--accent-2); color: var(--accent-2);
		background: color-mix(in srgb, var(--accent-2) 9%, transparent);
	}
	button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; }
	.compact button { padding: .5rem .7rem; align-items: center; }
	@media (max-width: 420px) { button { gap: .25rem; padding: .5rem; } }
</style>
