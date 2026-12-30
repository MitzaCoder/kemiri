<script lang="ts">
	import CheckIcon from '@lucide/svelte/icons/check';
	import type { BoardLivePlanStep } from '@kemiri/protocol';

	let { plan, quiet = false }: { plan: readonly BoardLivePlanStep[]; quiet?: boolean } = $props();
	const statusLabels = { done: 'Done', doing: 'In progress', todo: 'To do' };
</script>

<ol role="list" aria-label="Plan steps" class:quiet>
	{#each plan as step}
		<li data-status={step.status} aria-current={step.status === 'doing' ? 'step' : undefined}>
			<span class="step-mark" aria-hidden="true">{#if step.status === 'done'}<CheckIcon size={15} />{:else}<i></i>{/if}</span>
			<span><span class="sr-only">{statusLabels[step.status]}: </span>{step.text}</span>
		</li>
	{/each}
</ol>

<style>
	ol { display: grid; gap: 0.35rem; line-height: 1.45; }
	li { display: grid; grid-template-columns: 1.125rem minmax(0, 1fr); gap: 0.6rem; color: var(--chat-fg-muted); overflow-wrap: anywhere; }
	.step-mark { display: grid; place-items: center; height: 1.45em; color: var(--chat-success); }
	i { width: 0.5625rem; height: 0.5625rem; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--chat-fg-subtle); }
	li[data-status='doing'] { color: var(--chat-fg); font-weight: 600; }
	li[data-status='doing'] i { background: var(--task-status-working); box-shadow: none; }
	.quiet li[data-status='doing'] i { background: var(--chat-warning); }
</style>
