<script lang="ts">
	import type { BrowserTab } from '@kemiri/protocol';
	import Check from '@lucide/svelte/icons/check';
	let { tab }: { tab: BrowserTab } = $props();
	let now = $state(Date.now());
	$effect(() => { const timer = setInterval(() => now = Date.now(), 1000); return () => clearInterval(timer); });
	function age(at: string) {
		const seconds = Math.round((now - Date.parse(at)) / 1000);
		return seconds < 1 ? 'Now' : seconds < 60 ? `${seconds}s ago` : seconds < 3600 ? `${Math.floor(seconds/60)}m ago` : new Date(at).toLocaleTimeString();
	}
</script>
<section>
	<h3>Recent steps</h3>
	{#each [...tab.steps].reverse() as step}
		<div>{#if step.state === 'done'}<Check size={14}/>{:else}●{/if}<span>{step.text}</span><time datetime={step.at}>{step.state === 'now' ? 'Now' : age(step.at)}</time></div>
	{:else}No recent steps.{/each}
</section>
<style>
	section { flex:1; overflow:auto; min-height:0; padding:12px 16px; }
	div {display:flex; align-items:center; gap:12px; min-height:32px; border-bottom:1px solid var(--tone-border)}
	span { flex:1; overflow-wrap:anywhere; }
	time { color:var(--tone-fg-muted); font-size:12px; }
</style>
