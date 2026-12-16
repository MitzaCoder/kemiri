<script lang="ts">
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import SettingsRow from './SettingsRow.svelte';

	let { computer }: { computer: BackendConnection } = $props();
	let editing = $state(false);
	let status = $state('Checking…');
	let busy = $state(false);
	let engine = $state({ url: 'http://127.0.0.1:8080/inference', model: 'whisper', responseFormat: 'json', autoOnly: false });
	const reasons: Record<string, string> = {
		not_configured: 'No speech engine configured.',
		invalid_configuration: 'Invalid engine configuration. Check URL and model.',
		engine_offline: 'Engine unreachable. Check the port and start the server.',
		engine_not_found: 'Last request: endpoint or model not found.',
		engine_timeout: 'Last request timed out.',
		engine_failed: 'Last request failed. Check the model and endpoint.'
	};
	async function check(save = false, signal = new AbortController().signal) {
		busy = true;
		try {
			const response = save ? await computer.saveEngine(engine) : await computer.transcriptionRequest(signal);
			const result = await response.json();
			if (signal.aborted) return;
			if (result.engine) engine = result.engine;
			editing = false;
			status = (save ? 'Saved. ' : '') + (reasons[result.reason ?? result.lastError] ?? `Engine reachable · ${engine.model}`);
		} catch (error) {
			if (signal.aborted) return;
			const code = (error as { status?: number }).status;
			status = code === 400 ? 'Invalid settings. Use http://127.0.0.1 and a model name.'
				: code === 404 ? 'Speech service not found. Update Kemiri.'
				: code === 401 || code === 403 ? 'Pair this browser with this computer.'
				: 'Cannot reach speech service. Check connection and sign-in.';
		} finally { if (!signal.aborted) busy = false; }
	}
	$effect(() => {
		if (!computer.ready) { status = 'Computer offline or not paired.'; busy = false; return; }
		const probe = new AbortController();
		void check(false, probe.signal);
		return () => probe.abort();
	});
</script>

<SettingsRow label={computer.name} hint={status} control="full">
	<div class="grid gap-3 text-sm">
		{#if editing}
			<p class="text-muted-foreground">Changes affect all devices using this computer.</p>
			<label>Local engine URL<input class="mt-1 w-full rounded-lg border p-2" bind:value={engine.url} /></label>
			<label>Model<input class="mt-1 w-full rounded-lg border p-2" bind:value={engine.model} /></label>
			<label>Response format
				<select class="ml-2 rounded-lg border bg-background p-2" bind:value={engine.responseFormat}>
					<option value="json">JSON</option><option value="verbose_json">Verbose JSON</option>
				</select>
			</label>
			<label><input type="checkbox" bind:checked={engine.autoOnly} /> Automatic language only</label>
		{/if}
		<div class="flex gap-4 font-medium">
			<button class="text-primary disabled:opacity-50" disabled={busy || !computer.ready} onclick={() => editing ? check(true) : editing = true}>{editing ? 'Save engine' : 'Configure engine'}</button>
			<button disabled={busy} onclick={() => { editing = false; void check(); }}>{editing ? 'Cancel' : 'Check again'}</button>
		</div>
	</div>
</SettingsRow>
