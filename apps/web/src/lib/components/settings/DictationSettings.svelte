<script lang="ts">
	import { harness } from '#lib/harness.svelte.js';
	import SettingsGroup from './SettingsGroup.svelte';
	import SettingsRow from './SettingsRow.svelte';
	import Combobox from './Combobox.svelte';
	import EngineSettings from './EngineSettings.svelte';

	let failed = $state(false);
	function choose(url: string) {
		try { harness.chooseSpeechComputer(url); failed = false; }
		catch { failed = true; }
	}
</script>

<SettingsGroup title="Dictation" description="Choose where this browser sends audio for all projects.">
	<SettingsRow label="Speech server" for="speech-server">
		<Combobox id="speech-server" options={[
			{ value: '', label: 'Each project’s computer' },
			...harness.backends.map(({ name, url }) => ({ value: url, label: name, description: url }))
		]} value={harness.speechUrl} onchange={choose} placeholder="Computer removed · choose another" />
		{#if failed}<p role="alert">Could not save this choice in browser storage.</p>{/if}
	</SettingsRow>
	{#each harness.backends as computer (computer)}
		{#if !harness.speechUrl || harness.speechUrl === computer.url}
			<EngineSettings {computer} />
		{/if}
	{/each}
</SettingsGroup>
