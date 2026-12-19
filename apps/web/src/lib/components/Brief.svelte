<script lang="ts">
	import type { Snippet } from 'svelte';

	let { tone, identity, status, title, children, actions, note }: {
		tone?: string; identity: Snippet; status?: string; title: string;
		children: Snippet; actions: Snippet; note?: string;
	} = $props();
</script>

<div class="brief {tone ?? 'task-status-todo'}">
	<div class="content">
		<header>
			<div class="identity">{@render identity()}</div>
			{#if status}
				<span class="task-status-badge" title={status}><span class="task-status-dot"></span><span class="truncate">{status}</span></span>
			{/if}
		</header>
		<p class="line-clamp-3 text-pretty text-[1.18em] leading-[1.3] font-semibold">{title}</p>
		{@render children()}
	</div>
	<footer>
		{@render actions()}
		{#if note}<span class="note">{note}</span>{/if}
	</footer>
</div>

<style>
	.brief {
		font: 400 .78125rem/1.45 var(--font-sans);
		overflow-wrap: anywhere;
		background: linear-gradient(color-mix(in oklab, var(--task-status) 10%, transparent), transparent 5.2em);
	}
	.content { display: flex; flex-direction: column; gap: .62em; padding: .95em 1.1em 1em; }
	header, .identity, footer { display: flex; align-items: center; gap: .55em; }
	.identity { flex: 1; min-width: 0; color: var(--chat-fg-muted); font-size: .92em; }
	.task-status-badge { max-width: 60%; font-size: .88em; line-height: 1.75; }
	.brief :global(.brief-meta) {
		display: flex; flex-wrap: wrap; align-items: center; gap: .1em .5em;
		font-size: .9em; color: var(--chat-fg-muted); margin-top: -.28em;
	}
	.brief :global(.brief-inset) {
		border: 1px solid var(--chat-border); border-radius: .8em; padding: .65em .75em;
		background: color-mix(in oklab, var(--chat-bg) 62%, transparent);
	}
	footer {
		flex-wrap: wrap; padding: .6em .7em .6em .8em; border-top: 1px solid var(--chat-border);
		background: color-mix(in oklab, var(--chat-surface-2) 38%, transparent);
	}
	footer :global(a) {
		display: inline-flex; align-items: center; justify-content: center; gap: .4em;
		min-height: 2.35em; padding: 0 .85em; border-radius: .65em; font-size: .96em; font-weight: 600;
		background: var(--chat-surface-2); border: 1px solid var(--chat-border);
	}
	footer :global(a:first-child) {
		color: var(--accent-2); background: color-mix(in oklab, currentColor 13%, transparent);
		border-color: color-mix(in oklab, currentColor 28%, transparent);
	}
	footer :global(a:hover) { text-decoration: underline; }
	.note { margin-left: auto; padding-right: .4em; font-size: .86em; color: var(--chat-fg-muted); }
	@media (max-width: 40rem), (pointer: coarse) {
		.brief { font-size: .90625rem; }
		footer :global(a) { flex: 1 0 auto; min-height: 44px; }
		.note { flex-basis: 100%; text-align: center; }
	}
</style>
