<script lang="ts">
	import type { Snippet } from 'svelte';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	let { target, label, children }: { target?: string; label: Snippet; children: Snippet } = $props();
	let open = $derived(!!target);
	function toggle(event: MouseEvent) {
		(event.currentTarget as HTMLElement).dispatchEvent(new CustomEvent('preserve-transcript-position', { bubbles: true }));
		open = !open;
	}
</script>

<button type="button" class="group inline-flex min-h-7 min-w-0 max-w-full items-center gap-1.5 rounded text-left text-xs text-(--chat-fg-muted) hover:text-(--chat-fg)" aria-expanded={open} onclick={toggle}>
	{@render label()}
	<ChevronRight class="size-3.5 shrink-0 transition-transform group-aria-expanded:rotate-90" />
</button>
{#if open}
	<div class="flex w-full min-w-0 flex-col gap-3 border-l border-(--chat-border) pl-3 text-base text-(--chat-fg)">
		{@render children()}
	</div>
{/if}
