<script lang="ts">
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	let { backend, about = false }: { backend: BackendConnection; about?: boolean } = $props();
	const update = $derived(backend.status?.selfUpdate);
	let report = $state('');
	let feedback = $state('');
	let busy = $state(false);
	async function request(allowVersion?: string) {
		feedback = '';
		busy = true;
		try {
			const response = await backend.client.request({ type: 'server.updates.set', ...(allowVersion ? { allowVersion } : { previewReport: true }) });
			if (response.type !== 'server.updates.set') throw new Error();
			if (allowVersion && backend.status) backend.status = { ...backend.status, updates: response.updates };
			else if (response.report) report = response.report;
			else feedback = 'Run kemiri bug-report on the computer.';
		} catch { feedback = 'Could not reach this computer. Reconnect and try again.'; }
		finally { busy = false; }
	}
	async function copy() {
		try { await navigator.clipboard.writeText(report); feedback = 'Copied'; }
		catch { feedback = 'Select and copy the text above.'; }
	}
</script>

<div class="flex flex-col items-start gap-2 rounded-lg bg-(--chat-bg-subtle) p-3 text-sm">
	{#if about}
		{#each Object.entries(backend.status?.updates?.failedVersions ?? {}) as [tag, failure] (tag)}
			<p>Skipped {tag} · {failure.code}</p>
			<Button size="sm" variant="outline" disabled={busy} onclick={() => request(tag)}>Allow {tag} again</Button>
		{/each}
	{:else if update}
		<!-- Too little disk space is no fault of the new version; the supervisor's message says what to do. -->
		<p role="status" class="text-xs leading-relaxed">{#if update.message.startsWith('Not enough free disk space')}{update.message}{:else}{update.toVersion} didn’t work. Kemiri returned to {update.fromVersion}, the last working version. Your data is safe.{/if}</p>
	{/if}
	<Button size="sm" variant="outline" disabled={busy} onclick={() => request()}>Create bug report</Button>
	{#if !report && feedback}<p role="status">{feedback}</p>{/if}
</div>
<Dialog.Root open={!!report} onOpenChange={open => { if (!open) { report = ''; feedback = ''; } }}>
	<Dialog.Content class="max-h-[90dvh] overflow-auto sm:max-w-lg">
		<Dialog.Header>
			<Dialog.Title>Review bug report</Dialog.Title>
			<Dialog.Description>Nothing sent. Opening an issue shares this text with GitHub.</Dialog.Description>
		</Dialog.Header>
		<pre class="rounded-lg border p-3 text-xs leading-relaxed whitespace-pre-wrap select-text">{report}</pre>
		<div class="flex flex-wrap items-center gap-4 text-sm">
			<Button onclick={copy}>Copy</Button>
			<a class="underline" download="kemiri-report.md" href={`data:text/markdown;charset=utf-8,${encodeURIComponent(report)}`}>Save</a>
			<a class="underline" target="_blank" rel="noreferrer" href={`https://github.com/MitzaCoder/kemiri/issues/new?title=Update%20failure&body=${encodeURIComponent(report)}`}>Open GitHub issue</a>
		</div>
		{#if feedback}<p role="status">{feedback}</p>{/if}
	</Dialog.Content>
</Dialog.Root>
