<script lang="ts">
	import SettingsGroup from './SettingsGroup.svelte';
	import SettingsRow from './SettingsRow.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { SaveState } from '#lib/save-state.svelte.js';

	let { backend }: { backend: BackendConnection } = $props();
	const providerId = 'brave-search';
	const stored = $derived(backend.credentials.some(credential => credential.providerId === providerId));
	const status = new SaveState();
	const busy = $derived(status.status === 'saving' || !backend.ready);
	let draft = $state('');
	let confirmClear = $state(false);

	function save(event: SubmitEvent) {
		event.preventDefault();
		const value = draft.trim();
		if (busy || !value) return;
		draft = '';
		void status.run(() => backend.saveCredential(providerId, value));
	}

	function clear() {
		if (!confirmClear) { confirmClear = true; return; }
		confirmClear = false;
		draft = '';
		void status.run(() => backend.removeCredential(providerId));
	}
</script>

<SettingsGroup title="Web search" description="Agents use Brave Search on this computer. Clearing the saved key restores any key from the environment or file.">
	<SettingsRow label="Brave Search API key" for="brave-key" chip={stored ? 'Saved' : 'Not saved'} {status} control="full">
		<form class="flex flex-wrap items-center gap-2" onsubmit={save}>
			<Input id="brave-key" class="min-w-40 flex-1 max-sm:h-11" type="password" autocomplete="off" spellcheck="false"
				placeholder={stored ? 'Replace saved key' : 'Paste an API key'} disabled={busy} bind:value={draft}
				oninput={() => { confirmClear = false; status.reset(); }} />
			<Button variant="outline" type="submit" disabled={busy || !draft.trim()}>{stored ? 'Replace key' : 'Save key'}</Button>
			{#if stored}
				<Button variant="outline" class="text-destructive" type="button" disabled={busy} onclick={clear}>{confirmClear ? 'Confirm clear' : 'Clear key'}</Button>
			{/if}
		</form>
	</SettingsRow>
</SettingsGroup>
