<!-- What a worker runs this moment. Its own component, so the seconds redraw nothing else. -->
<script lang="ts">
	import type { BoardLivePulse } from '@kemiri/protocol';
	import { pulseElapsed } from '#lib/task-live.js';

	let { pulse }: { pulse: BoardLivePulse } = $props();
	let now = $state(Date.now());
	const elapsed = $derived(pulseElapsed(pulse.since, now));
	$effect(() => {
		const timer = setInterval(() => { now = Date.now(); }, 1000);
		return () => clearInterval(timer);
	});
</script>

<p class="text-sm text-(--chat-fg-muted) tabular-nums [overflow-wrap:anywhere]">{pulse.label}{#if elapsed}<span aria-hidden="true">, {elapsed}</span>{/if}</p>
