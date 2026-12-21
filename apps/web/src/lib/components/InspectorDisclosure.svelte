<script lang="ts">
	import { kinds } from '#lib/inspector.js';
	import type { Snippet } from 'svelte';
	let {
		title,
		size,
		kind,
		counts,
		children,
	}: { title: string; size?: number; kind?: string; counts?: number[]; children: Snippet } = $props();
	let open = $state(false);
</script>

<details bind:open>
	<summary class:counts={!!counts}>
		<span>
			{#if kind}<i style:background={kinds.find((k) => k[0] === kind)?.[2]}></i>{/if}{title}
		</span>{#if size !== undefined}<small>{size.toLocaleString()} B</small>{/if}{#if counts}{#each counts as count}<b>
					{count || '–'}
				</b>{/each}{/if}
	</summary>
	{#if open}{@render children()}{/if}
</details>

<style>
	small {
		font-size: 12px;
		color: var(--muted);
	}
	summary:hover {
		color: var(--accent);
		background: var(--hover);
	}
	details {
		border-top: 1px solid var(--rule);
	}
	summary {
		display: grid;
		align-items: center;
		gap: 6px;
		grid-template-columns: minmax(0, 1fr) auto;
		padding: 12px 6px 12px 16px;
		position: relative;
		cursor: pointer;
	}
	summary > span {
		display: flex;
		gap: 8px;
		align-items: center;
		overflow-wrap: anywhere;
	}
	summary::before {
		content: '›';
		position: absolute;
		left: 4px;
		color: var(--muted);
	}
	details[open] > summary::before {
		transform: rotate(90deg);
	}
	i {
		display: inline-block;
		width: 8px;
		height: 8px;
		flex-shrink: 0;
		border-radius: 2px;
	}
	.counts {
		grid-template-columns: var(--columns);
		text-align: right;
	}
	.counts span:first-child {
		text-align: left;
	}
</style>
