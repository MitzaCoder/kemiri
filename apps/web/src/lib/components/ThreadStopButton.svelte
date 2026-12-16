<script lang="ts">
	import CircleStopIcon from '@lucide/svelte/icons/circle-stop';
	import { Button } from './ui/button/index.js';
	import ThreadStopDialog from './ThreadStopDialog.svelte';
	import type { ProjectThreads } from '#lib/threads.svelte.js';
	import type { ThreadSummary } from '@kemiri/protocol';
	let { thread, threads, class: className = 'h-6 px-2 text-xs' }: { thread: ThreadSummary; threads: ProjectThreads; class?: string } = $props();
	let open = $state(false);
</script>
<Button variant="ghost" size="sm" class={className} onclick={() => open = true}><CircleStopIcon data-icon="inline-start" />Stop</Button>
<ThreadStopDialog {thread} {threads} bind:open />
