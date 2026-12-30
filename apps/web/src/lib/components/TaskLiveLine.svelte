<script lang="ts">
	import type { BoardLiveLine } from '@kemiri/protocol';
	import { exactTime, relativeTime } from '#lib/relative-time.js';

	let { line, now, arrived = false }: { line: BoardLiveLine; now: number; arrived?: boolean } = $props();
</script>

<li class="live-line" class:arrived data-live-line={line.id} data-kind={line.kind}>
	<time datetime={line.at} title={exactTime(line.at)}>{relativeTime(line.at, now)}</time>
	<p>{line.text}</p>
</li>

<style>
	.live-line { overflow-wrap: anywhere; font-size: 0.9375rem; line-height: 1.45; }
	time { display: block; font-size: 0.8125rem; color: var(--chat-fg-muted); }
	.live-line:not([data-kind='result']) p { color: var(--chat-fg-muted); }
	@media (prefers-reduced-motion: no-preference) {
		.arrived { animation: live-arrival 1.6s ease-out; }
		@keyframes live-arrival { from { background: var(--chat-surface-2); } to { background: transparent; } }
	}
</style>
