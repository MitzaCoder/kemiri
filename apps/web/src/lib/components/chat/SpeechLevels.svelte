<script lang="ts">
	let { levels, live, busy }: { levels: number[]; live: boolean; busy: boolean } = $props();
	const id = $props.id();
	let width = $state(0);
	const count = $derived(Math.floor(width / 4));
	// Use the latest samples while recording and a peak envelope of the whole take afterwards.
	const bars = $derived.by(() => {
		if (live) return levels.slice(-count);
		return Array.from({ length: count }, (_, i) => {
			const step = levels.length / count;
			return Math.max(0, ...levels.slice(Math.floor(i * step), Math.ceil((i + 1) * step)));
		});
	});
</script>

<svg bind:clientWidth={width} class:live class:busy class:mini={!live && !busy} role="img" aria-label="Sound level" height="28">
	<defs>
		<linearGradient id={id} gradientUnits="userSpaceOnUse" x2="100%">
			<stop stop-color="var(--accent-1)" stop-opacity={live ? 0 : 1} />
			<stop offset="30%" stop-color="var(--accent-2)" />
			<stop offset="100%" stop-color="var(--accent-3)" />
		</linearGradient>
	</defs>
	{#key live}
		<g stroke={'url(#' + id + ')'} stroke-width="2.5" stroke-linecap="round">
			{#each bars as amplitude, i}
				{@const x = width - 2 - (bars.length - i - 1) * 4}
				<line x1={x} x2={x} y1={14 - amplitude * 12} y2={14 + amplitude * 12 + .1} />
			{/each}
		</g>
	{/key}
</svg>

<style>
	svg { flex: 1 1 0; width: 0; min-width: 0; opacity: .9; }
	.mini { flex: 0 0 72px; filter: grayscale(1); opacity: .5; }
	@container (max-width: 400px) { .mini { display: none; } }
	@media (prefers-reduced-motion: no-preference) {
		.live g { animation: scroll 120ms linear infinite; }
		.busy { mask: linear-gradient(90deg, #0005 30%, black 50%, #0005 70%) 100% / 300%; animation: shimmer 2.2s linear infinite; }
		.busy g { animation: settle .42s ease-out; }
	}
	@keyframes scroll { to { transform: translateX(-4px); } }
	@keyframes shimmer { to { mask-position: 0%; } }
	@keyframes settle { from { opacity: 0; } }
</style>
