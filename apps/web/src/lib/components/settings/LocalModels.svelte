<script lang="ts">
	import SettingsGroup from './SettingsGroup.svelte';
	import SettingsRow from './SettingsRow.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { SaveState } from '#lib/save-state.svelte.js';

	let { backend }: { backend: BackendConnection } = $props();
	const status = new SaveState();
	const busy = $derived(status.status === 'saving' || !backend.ready);
	let draft = $state('');
	function change(address: string, remove: boolean) {
		void status.run(async () => {
			await backend.refreshModels({ address, remove });
			if (!remove) draft = '';
		});
	}
</script>

<SettingsGroup title="Model servers" description="Local servers appear automatically. Selecting a model sends conversation and tool data to that server.">
	{#if backend.localServers}
		{#each backend.localServers as server (server.address)}
			<SettingsRow label={server.address} hint={server.count < 0 ? 'Unavailable' : `${server.count} chat models`}>
				{#if server.automatic}
					<span class="text-sm text-muted-foreground">Automatic</span>
				{:else}
					<Button variant="outline" disabled={busy} onclick={() => change(server.address, true)}>Remove</Button>
				{/if}
			</SettingsRow>
		{/each}
		<SettingsRow label="Server address" for="model-server" {status} control="full">
			<form class="flex flex-wrap items-center gap-2" onsubmit={event => { event.preventDefault(); change(draft.trim(), false); }}>
				<Input id="model-server" class="min-w-40 flex-1" placeholder="http://computer:8080/v1" disabled={busy} bind:value={draft} />
				<Button type="submit" disabled={busy || !draft.trim()}>Add server</Button>
				<Button type="button" variant="outline" disabled={busy} onclick={() => status.run(() => backend.refreshModels())}>Refresh</Button>
			</form>
		</SettingsRow>
	{:else}
		<p>Local discovery unavailable on this computer.</p>
	{/if}
</SettingsGroup>
