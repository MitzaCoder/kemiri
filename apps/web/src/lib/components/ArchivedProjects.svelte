<script lang="ts">
	import ArchiveRestoreIcon from '@lucide/svelte/icons/archive-restore';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';
	import { projectHref } from '#lib/backends.js';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { archivedHeading, archivedProjects } from '#lib/projects.js';

	/**
	 * One backend's archived projects: a collapsed "Archived (N)" toggle (nothing when there are none, or the backend
	 * cannot archive), and under it each project as a link that still opens it, with an Unarchive button that puts it
	 * back as it was.
	 */
	let {
		backend,
		forceOpen = false,
		onnavigate
	}: {
		backend: BackendConnection;
		/** Keep it open, e.g. because the page shows one of these projects. */
		forceOpen?: boolean;
		/** Called when a project is opened from here, so a drawer can close. */
		onnavigate?: () => void;
	} = $props();

	const archived = $derived(backend.supports('project-archive') ? archivedProjects(backend.projects) : []);
	let toggled = $state(false);
	const open = $derived(toggled || forceOpen);
	let busyId = $state<string | undefined>(undefined);
	let error = $state<string | undefined>(undefined);

	async function unarchive(projectId: string): Promise<void> {
		busyId = projectId;
		error = undefined;
		try {
			await backend.configureProject(projectId, { archived: false });
		} catch (failure) {
			error = failure instanceof Error ? failure.message : String(failure);
		} finally {
			busyId = undefined;
		}
	}
</script>

{#if archived.length > 0}
	<div class="archived" data-archived-projects>
		<button
			type="button"
			class="archive-toggle"
			aria-expanded={open}
			aria-label={archivedHeading(archived.length)}
			onclick={() => (toggled = !toggled)}
		>
			<span class="chev{open ? ' open' : ''}" aria-hidden="true"><ChevronRightIcon size={14} /></span>
			<span>Archived</span>
			<span class="count">{archived.length}</span>
		</button>
		{#if open}
			<ul class="archived-list">
				{#each archived as project (project.id)}
					<li class="archive-item">
						<a
							href={projectHref(backend.id, project.id)}
							onclick={() => onnavigate?.()}
							class="archive-link"
							title="{project.name} is archived. Open it."
						>
							{project.name}
						</a>
						<Button
							variant="ghost"
							size="icon-xs"
							class="archive-restore"
							disabled={busyId !== undefined}
							onclick={() => void unarchive(project.id)}
							aria-label="Unarchive {project.name}"
							title="Unarchive"
						>
							{#if busyId === project.id}<Spinner />{:else}<ArchiveRestoreIcon />{/if}
						</Button>
					</li>
				{/each}
			</ul>
			{#if error}
				<p class="error" role="alert">{error}</p>
			{/if}
		{/if}
	</div>
{/if}

<style>
	.archived { display: flex; flex-direction: column; }
	.archive-toggle {
		display: flex; align-items: center; gap: 6px; min-height: calc(var(--sb-crow, 28px) - 2px);
		padding: 0 8px; border-radius: 8px; text-align: left;
		font-size: var(--sb-small, 11.5px); color: var(--chat-fg-muted); transition: background 120ms;
	}
	.archive-toggle:hover { background: var(--chat-surface-2); }
	.archive-toggle:focus-visible { outline: 2px solid var(--accent-2); outline-offset: -2px; }
	.chev { display: grid; place-items: center; width: 14px; height: 14px; flex: none; color: var(--chat-fg-subtle); transition: transform 150ms; }
	.chev.open { transform: rotate(90deg); }
	.count { color: var(--chat-fg-subtle); font-variant-numeric: tabular-nums; }
	.archived-list { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
	.archive-item { display: flex; align-items: center; min-height: calc(var(--sb-crow, 28px) - 2px); padding: 0 2px 0 28px; }
	.archive-link {
		flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
		padding: 2px 0; border-radius: 6px;
		font-size: calc(var(--sb-name, 13px) - .5px); font-weight: 400; color: var(--chat-fg-muted);
	}
	.archive-link:hover { color: var(--chat-fg); }
	.archive-link:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 0; }
	.archive-item :global(.archive-restore) { flex: none; width: 22px; height: 22px; color: var(--chat-fg-subtle); }
	.error { padding: 2px 8px; font-size: 10.5px; line-height: 16px; color: var(--chat-danger); overflow-wrap: anywhere; }
	@media (prefers-reduced-motion: reduce) { .chev, .archive-toggle { transition: none; } }
</style>
