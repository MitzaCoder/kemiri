<script lang="ts">
	import { untrack } from 'svelte';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { adminRequest, type AdminSettings } from '#lib/admin-commands.js';
	import SettingsGroup from './SettingsGroup.svelte';
	import SettingsRow from './SettingsRow.svelte';
	import Switch from './Switch.svelte';
	import AdminCard from '../AdminCard.svelte';
	let { backend }: { backend: BackendConnection } = $props();
	const roles = ['coordinator', 'workers', 'background'] as const;
	const labels = { coordinator: 'Coordinators', workers: 'Workers', background: 'Background jobs' };
	let settings = $state.raw<AdminSettings>();
	let busy = $state(false),
		error = $state('');
	const available = $derived(backend.authSessionId && backend.connection.features?.includes('admin-commands'));
	async function update(change?: { enabled?: boolean; project?: AdminSettings['projects'][number] }) {
		busy = true;
		error = '';
		try {
			const response = change
				? await adminRequest(backend.client, { type: 'admin.settings.set', ...change })
				: await adminRequest(backend.client, { type: 'admin.settings.get' });
			settings = response.settings;
		} catch {
			error = 'Cannot read or save administrator settings.';
		} finally {
			busy = false;
		}
	}
	$effect(() => {
		if (available) untrack(() => void update());
	});
</script>
<SettingsGroup title="Administrator commands">
 {#if !available}
  <p>Unavailable. Requires a supported backend with required device sign-in.</p>
 {:else if settings}
  <SettingsRow label="Let agents ask to run commands as administrator" hint="Each command needs a password. Turning this off withdraws pending requests." control="auto" for="allow-admin">
   <Switch id="allow-admin" checked={settings.enabled && !settings.unavailable} disabled={busy || !!settings.unavailable} onchange={enabled=>void update({enabled})}/>
  </SettingsRow>
  {#if settings.notice}<p class="warn" role="alert">{settings.notice}</p>{/if}
  <p>{settings.unavailable ?? `Ready · ${settings.sudo}`}</p>
  <p>Root can change anything on {backend.name}. Agents run as the same computer user as Kemiri. Read every command before approving.</p>
  {#if settings.enabled && !settings.unavailable}
   <p><b>Who may ask, per project</b></p>
   {#each backend.projects.filter(p=>!p.archived) as project (project.id)}
    {@const selected=settings.projects.find(p=>p.projectId===project.id)?.roles ?? [...roles]}
    <details><summary>{project.name} · {selected.map(r=>labels[r]).join(', ') || 'Nobody'}</summary>
     {#each roles as role}
      <label><input type="checkbox" disabled={busy} checked={selected.includes(role)} onchange={event=>void update({project:{projectId:project.id,roles:event.currentTarget.checked?[...selected,role]:selected.filter(r=>r!==role)}})}/> {labels[role]}</label>
     {/each}
    </details>
   {/each}
  {/if}
  <details><summary>History · {backend.adminRequests.length}</summary>
   {#each backend.adminRequests as request (request.requestId)}<AdminCard {backend} {request}/>{/each}
  </details>
 {/if}
 {#if error}<button onclick={()=>update()}>{error} Retry</button>{/if}
</SettingsGroup>
<style>
 p,details,button{padding:8px 14px;font-size:13px;color:var(--chat-fg-muted)} summary,label{cursor:pointer;color:var(--chat-fg);padding:5px 0} label{display:block;padding:9px} input{margin-right:5px} .warn{color:color-mix(in srgb,var(--chat-warning) 68%,var(--chat-fg))}
</style>
