<script lang="ts">
	import { onMount } from 'svelte';
	import type { InspectorRequest, InspectorResponse } from '@kemiri/protocol';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	let {
		backend,
		target,
		recordingId,
	}: { backend: BackendConnection; target: NonNullable<InspectorRequest['target']>; recordingId: number } = $props();
	let wire = $state.raw<InspectorResponse['wire']>(),
		error = $state(''),
		copied = $state('');
	async function load(reveal = false) {
		copied = '';
		try {
			wire = (await backend.client.inspector({ target: { ...target, wire: { recordingId, reveal } } })).wire;
		} catch (e) {
			error = String(e);
		}
	}
	onMount(() => {
		void load();
	});
	async function copy() {
		if (!wire) return;
		try {
			await navigator.clipboard.writeText(wire.text);
			copied = 'Copied';
		} catch {
			copied = 'Select text to copy';
		}
	}
</script>

{#if error}<p role="alert">{error}</p>
{:else if wire}
	<section aria-label="Wire verification">
		<div class="check" class:failed={!wire.match}>
			<b>
				{wire.missing
					? 'Image unavailable · cannot verify'
					: !wire.match
						? 'Hash mismatch'
						: wire.http
							? '✓ Matches what was sent'
							: '✓ Matches the body Kemiri built'}
			</b>
			<p>
				{wire.http
					? 'Checked against the full HTTP body before formatting and masking.'
					: 'The transport may send a shortened follow-up or socket frames. This check covers the full body before transport.'}
			</p>
			<details><summary>SHA-256 · {wire.digest.slice(0, 12)}…</summary><code>{wire.digest}</code></details>
		</div>
		<details>
			<summary>Cache marks · {wire.marks.length}　Retention · {wire.retention}</summary>
			{#each wire.marks as path}<code>{path}</code>{:else}No explicit cache marks.{/each}
		</details>
		<details>
			<summary>Provider settings</summary>
			<pre>{wire.settings}</pre>
		</details>
		<div class="controls">
			<b>Body · JSON</b>
			{#if wire.masked}<button onclick={() => load(true)}>Reveal</button>{/if}
			<button onclick={copy}>{copied || (wire.masked ? 'Copy masked' : 'Copy JSON')}</button>
		</div>
		{#if wire.images}<p>Images shown by reference · {wire.images}</p>{/if}
		<pre>{wire.text}</pre>
	</section>
{:else}<p>Checking the recorded body…</p>{/if}

<style>
	section {
		font-size: 13px;
		overflow-wrap: anywhere;
		min-width: 0;
	}
	.check {
		color: light-dark(#196047, #94debd);
		background: color-mix(in srgb, currentColor 8%, transparent);
		border-radius: 12px;
		padding: 12px 14px;
	}
	.failed {
		color: var(--chat-warning);
	}
	p,
	code {
		font-size: 12px;
		margin: 4px 0;
		display: block;
	}
	.controls {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 10px 0;
	}
	.controls b {
		margin-right: auto;
	}
	summary,
	button {
		cursor: pointer;
		padding: 7px 0;
	}
	button,
	pre {
		background: var(--chat-surface-2);
		border-radius: 8px;
		padding: 7px 10px;
		font-size: 12px;
	}
	section > details {
		border-bottom: 1px solid var(--rule);
		padding: 4px 0;
	}
	pre {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		max-height: 62vh;
		overflow: auto;
		padding: 14px;
	}
</style>
