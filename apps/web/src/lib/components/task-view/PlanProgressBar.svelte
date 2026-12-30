<script lang="ts">
	import { livePlanProgress, type BoardLivePlanStep } from '@kemiri/protocol';

	let { plan, quiet = false, wide = false }: { plan: readonly BoardLivePlanStep[]; quiet?: boolean; wide?: boolean } = $props();
</script>

<span class="plan-progress" class:quiet class:wide>
	<span class="bar" aria-hidden="true">{#each plan as step}<i data-status={step.status}></i>{/each}</span>
	<span class="words">{livePlanProgress(plan)}<span class="sr-only"> steps done</span></span>
</span>

<style>
	.plan-progress { display: flex; align-items: center; gap: 0.65rem; min-width: 0; color: var(--chat-fg-muted); font-size: 0.8125rem; font-variant-numeric: tabular-nums; }
	.bar { display: inline-flex; flex: none; gap: 3px; width: 8.25rem; height: 5px; }
	.wide .bar { flex: 0 1 22rem; height: 6px; }
	i { flex: 1; border-radius: 2px; background: var(--chat-border-strong); }
	i[data-status='done'] { background: var(--chat-success); }
	i[data-status='doing'] { background: var(--task-status-working); }
	.quiet i[data-status='doing'] { background: var(--chat-warning); }
	.words { white-space: nowrap; }
	@container task-sheet (max-width: 40rem) { .plan-progress:not(.wide) .bar { width: 6.5rem; } }
</style>
