<script lang="ts">
	import type { ServerStatus } from '@kemiri/protocol';
	import { lowDisks } from '@kemiri/client';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { formatBytes } from '#lib/artifacts.js';
	import { Button } from '#lib/components/ui/button/index.js';

	/**
	 * A low disk is one amber row inside More actions, with a dot on the button itself; it no longer takes room in the
	 * chat. The harness warns and never blocks, so the row says what is low and how much is free.
	 */
	let { status, settingsHref, onpick }: { status: ServerStatus | null | undefined; settingsHref?: string; onpick?: () => void } = $props();
	const low = $derived(lowDisks(status));
</script>

{#each low as disk (disk.path)}
	<Button variant="ghost" size="sm" class="h-8 w-full justify-start gap-2 px-2 font-normal" href={settingsHref} onclick={onpick} data-disk-warning
		title="Builds and new workspaces may fail.{settingsHref ? ' Open storage.' : ''}">
		<TriangleAlertIcon class="size-4 text-(--chat-warning)" />
		<span class="min-w-0 flex-1 truncate text-left">{disk.label} disk is low</span>
		<small class="shrink-0 text-xs text-(--chat-fg-muted)">{formatBytes(disk.freeBytes)} free</small>
	</Button>
{/each}
