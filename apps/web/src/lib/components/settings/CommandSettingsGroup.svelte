<script lang="ts">
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { SaveState } from '#lib/save-state.svelte.js';
	import SettingsGroup from './SettingsGroup.svelte';
	import SettingsRow from './SettingsRow.svelte';
	import Switch from './Switch.svelte';

	let { backend }: { backend: BackendConnection } = $props();
	const lowerSave = new SaveState();
	const alertsSave = new SaveState();

	async function setLower(on: boolean): Promise<void> {
		await lowerSave.run(() => backend.setLowerCommandPriority(on));
	}

	async function setAlerts(on: boolean): Promise<void> {
		await alertsSave.run(() => backend.setCommandMemoryAlerts(on));
	}
</script>

{#if backend.lowerCommandPriority !== undefined || backend.commandMemoryAlerts !== undefined}
	<SettingsGroup title="Commands">
		{#if backend.lowerCommandPriority !== undefined}
			<SettingsRow
				label="Lower priority for agent commands"
				hint="Give other apps more CPU time when busy. Turn off to run new commands at normal priority."
				for="lower-command-priority"
				control="auto"
				status={lowerSave}
			>
				<Switch
					id="lower-command-priority"
					checked={backend.lowerCommandPriority}
					disabled={!backend.ready || lowerSave.status === 'saving'}
					onchange={(on) => void setLower(on)}
				/>
			</SettingsRow>
		{/if}
		{#if backend.commandMemoryAlerts !== undefined}
			<SettingsRow
				label="Memory alerts from commands"
				hint="Notify once when memory is low and agent commands use a significant share."
				for="command-memory-alerts"
				control="auto"
				status={alertsSave}
			>
				<Switch
					id="command-memory-alerts"
					checked={backend.commandMemoryAlerts}
					disabled={!backend.ready || alertsSave.status === 'saving'}
					onchange={(on) => void setAlerts(on)}
				/>
			</SettingsRow>
		{/if}
	</SettingsGroup>
{/if}
