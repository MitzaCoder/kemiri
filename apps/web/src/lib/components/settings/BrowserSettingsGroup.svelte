<script lang="ts">
	import { BROWSER_SCREENS, type BrowserScreen, type McpRole } from '@kemiri/protocol';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { useSharedBrowser } from '#lib/shared-browser.svelte.js';
	import { BROWSER_ROLES, BROWSER_ROLE_LABELS, SAME_USER_LIMIT } from '#lib/shared-browser.js';
	import SettingsGroup from './SettingsGroup.svelte';
	import SettingsRow from './SettingsRow.svelte';

	/**
	 * The shared browser's switch for this computer, and which projects and roles get its tools. Off until the owner turns
	 * it on, and then still off for every project until each one is chosen.
	 */
	let { backend }: { backend: BackendConnection } = $props();
	const browser = useSharedBrowser(() => backend.connection.status === 'ready' ? { client: backend.client } : undefined);
	const feed = $derived(browser.current);
	const status = $derived(feed?.status);
	let busy = $state(false);
	let error = $state<string>();

	async function run(work: () => Promise<void>): Promise<void> {
		busy = true;
		error = undefined;
		try { await work(); } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); } finally { busy = false; }
	}
	const screens = Object.keys(BROWSER_SCREENS) as BrowserScreen[];
	const setting = (projectId: string) => status?.projects.find(entry => entry.projectId === projectId);
	function toggleRole(projectId: string, role: McpRole): Promise<void> {
		const current = setting(projectId);
		const roles = current?.roles.includes(role) ? current.roles.filter(entry => entry !== role) : [...(current?.roles ?? []), role];
		return run(() => feed!.setProject(projectId, roles.length > 0, roles));
	}
</script>

<SettingsGroup title="Shared browser">
	<SettingsRow label="Let agents use a browser you can watch" for="shared-browser-switch"
		hint="One Chromium with its own lasting profile runs on this computer. Each agent task gets a tab, and you watch it in the Browser tab beside the chat.">
		<button id="shared-browser-switch" type="button" role="switch" aria-checked={status?.enabled === true}
			disabled={!status || busy || (!status.available && !status.enabled)} class="switch"
			onclick={() => void run(() => feed!.setEnabled(!status!.enabled))}>
			<span class="track" aria-hidden="true"><span class="thumb"></span></span>
			{status?.enabled ? 'On' : 'Off'}
		</button>
		{#snippet below()}
			{#if status && !status.available && status.reason}<p role="alert" class="note warn">{status.reason}</p>{/if}
			{#if status?.available && status.headed !== undefined}
				{#if status.headed}
					<p class="note">Normal browser on a hidden screen</p>
				{:else}
					<p class="note warn">Headless browser · No hidden screen. Some sites may refuse access.</p>
				{/if}
			{/if}
			{#if status?.enabled && status.running && status.chromium}<p class="note">Running: {status.chromium}</p>{/if}
			{#if status?.enabled && status.running && status.graphics}
				{#if status.graphics.card}<p class="note">Draws 3D on the graphics card: {status.graphics.name ?? 'chosen card'} ({status.graphics.card})</p>
				{:else if status.graphics.problem}<p class="note warn">{status.graphics.problem}</p>
				{:else}<p class="note">Draws 3D on the processor</p>{/if}
			{/if}
			<p class="note">{SAME_USER_LIMIT}</p>
			{#if error}<p role="alert" class="note warn">{error}</p>{/if}
		{/snippet}
	</SettingsRow>
	{#if status?.screen}
		<SettingsRow label="Screen size" hint="Changing the size restarts the shared browser for all projects. Tabs and sign-ins stay." control="full">
			<div class="roles" role="group" aria-label="Screen size">
				{#each screens as screen (screen)}
					{@const preset = BROWSER_SCREENS[screen]}
					<button type="button" aria-pressed={status.screen === screen} disabled={busy} onclick={() => void run(() => feed!.setScreen(screen))}>
						{preset.label} · {preset.width} × {preset.height}
					</button>
				{/each}
			</div>
		</SettingsRow>
	{/if}
	{#if status?.enabled}
		{#each backend.projects as project (project.id)}
			{@const current = setting(project.id)}
			<SettingsRow label={project.name} hint={current?.enabled ? 'These agents get the browser tools.' : 'Off for this project.'} control="full">
				<div class="roles" role="group" aria-label={`Who gets the browser in ${project.name}`}>
					{#each BROWSER_ROLES as role (role)}
						<button type="button" aria-pressed={current?.roles.includes(role) === true} disabled={busy} onclick={() => void toggleRole(project.id, role)}>{BROWSER_ROLE_LABELS[role]}</button>
					{/each}
				</div>
			</SettingsRow>
		{/each}
	{/if}
</SettingsGroup>

<style>
	.switch { display: inline-flex; align-items: center; gap: 8px; min-height: 2.5rem; border: 0; background: transparent; color: var(--chat-fg); font: inherit; cursor: pointer; }
	.switch:disabled { opacity: 0.5; cursor: default; }
	.track { width: 2.25rem; height: 1.25rem; border-radius: 999px; background: var(--chat-surface-2); border: 1px solid var(--chat-border-strong); position: relative; transition: background 0.2s; }
	.thumb { position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: var(--chat-fg-muted); transition: transform 0.2s, background 0.2s; }
	.switch[aria-checked='true'] .track { background: color-mix(in oklab, var(--accent-2) 35%, var(--chat-surface-2)); }
	.switch[aria-checked='true'] .thumb { transform: translateX(1rem); background: var(--accent-2); }
	.note { margin: 6px 0 0; font-size: 0.8125rem; color: var(--chat-fg-muted); }
	.note.warn { color: var(--chat-warning); white-space: pre-line; }
	.roles { display: flex; gap: 6px; flex-wrap: wrap; }
	.roles button { border: 1px solid var(--chat-border); background: var(--chat-surface); color: var(--chat-fg-muted); border-radius: 999px; padding: 4px 12px; font-size: 0.8125rem; cursor: pointer; min-height: 2rem; }
	.roles button[aria-pressed='true'] { color: var(--chat-fg); border-color: var(--accent-2); background: color-mix(in oklab, var(--accent-2) 14%, transparent); font-weight: 600; }
	@media (max-width: 640px) { .roles button, .switch { min-height: 2.75rem; } }
</style>
