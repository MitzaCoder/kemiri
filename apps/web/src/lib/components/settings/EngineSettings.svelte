<script lang="ts">
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { modelKey, modelOptions, providerName } from '#lib/models.js';
	import { withoutWorkerOnly } from '#lib/official-agents.js';
	import Combobox from './Combobox.svelte';
	import SettingsRow from './SettingsRow.svelte';

	let { computer }: { computer: BackendConnection } = $props();
	let editing = $state(false);
	let status = $state('Checking…');
	let busy = $state(false);
	// Neutral defaults: nothing assumes a particular engine, language or cleanup model.
	const blank = { url: '', model: '', responseFormat: 'verbose_json', autoOnly: true, autoLanguages: undefined as string[] | undefined, tidy: false, tidySecondsPer100Words: 4, tidyProvider: '', tidyModel: '' };
	let engine = $state({ ...blank });
	const names = new Intl.DisplayNames('en', { type: 'language' });
	let languageOptions = $state<string[]>([]);
	const selected = $derived(engine.autoLanguages ?? []);
	const available = $derived(languageOptions.filter(code => !selected.includes(code))
		.map(code => ({ value: code, label: names.of(code) ?? code }))
		.sort((a, b) => a.label.localeCompare(b.label)));
	const complete = $derived((engine.autoOnly || selected.length >= 2) && engine.url.trim() !== '' && engine.model.trim() !== '' && (!engine.tidy || engine.tidyModel.trim() !== ''));
	const validSeconds = $derived(Number.isInteger(engine.tidySecondsPer100Words) && engine.tidySecondsPer100Words >= 1 && engine.tidySecondsPer100Words <= 10);
	const options = $derived([
		{ value: '', label: 'Local model on speech server' },
		...modelOptions(withoutWorkerOnly(computer.models), computer.providers)
	]);
	const destination = $derived(engine.tidyProvider
		? `Text goes to ${providerName(computer.providers, engine.tidyProvider)} · ${engine.tidyModel}. Audio stays on ${computer.name}.`
		: `Text and audio stay on ${computer.name}.`);
	function chooseModel(key: string) {
		const entry = computer.models.find(model => modelKey(model) === key);
		if (key && !entry) return;
		engine.tidyProvider = entry?.provider ?? '';
		engine.tidyModel = entry?.modelId ?? '';
	}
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
			const response = save ? await computer.saveEngine({ ...engine, autoLanguages: selected.length >= 2 ? selected : undefined, tidySecondsPer100Words: validSeconds ? engine.tidySecondsPer100Words : 4 }) : await computer.transcriptionRequest(signal);
			const result = await response.json();
			if (signal.aborted) return;
			languageOptions = [...new Set<string>([...(result.languageOptions ?? []), ...(result.engine?.autoLanguages ?? [])])];
			if (result.engine) engine = { ...blank, ...result.engine };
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
			<label>Local engine URL<input class="mt-1 w-full rounded-lg border p-2" placeholder="http://127.0.0.1:8080/inference" bind:value={engine.url} /></label>
			<label>Model<input class="mt-1 w-full rounded-lg border p-2" placeholder="Model name your engine expects" bind:value={engine.model} /></label>
			<label>Response format
				<select class="ml-2 rounded-lg border bg-background p-2" bind:value={engine.responseFormat}>
					<option value="json">JSON</option><option value="verbose_json">Verbose JSON</option>
				</select>
			</label>
			<label><input type="checkbox" bind:checked={engine.autoOnly} /> Automatic language only</label>
			{#if engine.autoOnly}
				<p class="text-muted-foreground">Auto-only engines cannot limit detection to selected languages.</p>
			{:else}
				<div class="grid gap-2">
					<p class="font-medium">Dictation languages</p>
					<p class="text-muted-foreground">{engine.responseFormat === 'json'
						? 'JSON cannot limit Auto. Choose at least two languages for the recording menu only.'
						: 'Choose at least two languages. Auto will use only these. More languages can slow down retries.'}</p>
					<div class="flex flex-wrap gap-2">
						{#each selected as code (code)}
							<button class="rounded-full border bg-background px-3 py-2" aria-label={`Remove ${names.of(code)}`}
								onclick={() => engine.autoLanguages = selected.filter(item => item !== code)}>{names.of(code)} ×</button>
						{/each}
					</div>
					<Combobox id={`language-${computer.id}`} aria-label="Add language" options={available} value=""
						onchange={code => engine.autoLanguages = [...selected, code]} placeholder="Add language…" searchPlaceholder="Search languages…" />
				</div>
			{/if}
			<label><input type="checkbox" bind:checked={engine.tidy} /> Tidy dictation</label>
			{#if engine.tidy}
				<Combobox id={`tidy-${computer.id}`} aria-label="Cleanup model" {options} value={engine.tidyProvider ? `${engine.tidyProvider}/${engine.tidyModel}` : ''}
					onchange={chooseModel} placeholder="Choose a cleanup model…" searchPlaceholder="Search models or providers…" />
				{#if !engine.tidyProvider}
					<label>Local cleanup model<input class="mt-1 w-full rounded-lg border p-2" placeholder="Model name on the speech server" bind:value={engine.tidyModel} /></label>
				{/if}
				<label>Cleanup seconds per 100 words
					<input type="number" min="1" max="10" required class="ml-2 w-20 rounded-lg border bg-background p-2" bind:value={engine.tidySecondsPer100Words} />
					<span class="mt-1 block text-muted-foreground">1–10 seconds, plus 2 seconds to start. Maximum 30 seconds total.</span>
				</label>
			{/if}
		{/if}
		{#if editing || engine.tidyProvider}
			<p class="text-muted-foreground">{engine.tidy ? destination : 'Dictation cleanup is off.'}</p>
		{/if}
		<div class="flex gap-4 font-medium">
			<button class="text-primary disabled:opacity-50" disabled={busy || !computer.ready || (editing && (!complete || (engine.tidy && !validSeconds)))} onclick={() => editing ? check(true) : editing = true}>{editing ? 'Save engine' : 'Configure engine'}</button>
			<button disabled={busy} onclick={() => { editing = false; void check(); }}>{editing ? 'Cancel' : 'Check again'}</button>
		</div>
	</div>
</SettingsRow>
