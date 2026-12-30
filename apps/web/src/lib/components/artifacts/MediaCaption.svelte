<script lang="ts">
	import InfoIcon from '@lucide/svelte/icons/info';
	import type { HarnessClient } from '@kemiri/client';
	import type { Artifact } from '@kemiri/protocol';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import { formatBytes, formatMediaDuration, savedByLabel } from '#lib/artifacts.js';
	import { tagsOf } from '#lib/media-gallery.js';
	import { exactTime, relativeTime } from '#lib/relative-time.js';
	import { fileKindWords, noteOf, type TaskFile } from '#lib/task-files.js';
	import DiscussButton from './DiscussButton.svelte';
	import { tick } from 'svelte';
	import TagEditor from './TagEditor.svelte';

	/**
	 * Under a file in the viewer: its name, what it is and for which part, its note, Discuss, and Details and tags for the
	 * rest. `artifact` is the picture and version shown now, which of a pair may be the before.
	 */
	let { file, artifact, half, client, partName, taskTags, projectTags, canEditTags, busy, problem, detailsOpen = $bindable(false), onedit, onstartedit, ondelete, ondiscuss }: {
		file: TaskFile;
		artifact: Artifact;
		/** Of a pair, the one that Delete takes. */
		half?: 'before' | 'after';
		client: HarnessClient;
		partName?: string;
		/** Tags used on this task's files, then the project's, for the editor's completion. */
		taskTags: readonly string[];
		projectTags: readonly string[];
		canEditTags: boolean;
		busy: boolean;
		problem?: string;
		detailsOpen?: boolean;
		onedit: (tags: string[]) => void;
		/** The tag editor opened (the parent may read the project's tags for completion now). */
		onstartedit: () => void;
		ondelete: () => void;
		ondiscuss: () => void;
	} = $props();

	let editing = $state(false);
	let confirming = $state(false);
	// A tag change gives a new row of the same file, and the editor stays open for the next tag.
	const shownId = $derived(artifact.id);
	$effect(() => {
		void shownId;
		editing = false;
		confirming = false;
	});
	$effect(() => { if (editing) onstartedit(); });

	let editButton = $state<HTMLButtonElement>();
	async function closeEditor(): Promise<void> {
		editing = false;
		await tick();
		editButton?.focus({ preventScroll: true });
	}

	const tags = $derived(tagsOf(artifact));
	const note = $derived(noteOf(artifact));
	const size = $derived([artifact.size >= 0 ? formatBytes(artifact.size) : '', formatMediaDuration(artifact.durationSeconds)].filter(Boolean).join(', '));
</script>

<div class="caption" data-media-caption>
	<h3 data-caption-title>{file.title}</h3>
	{#if note}<div class="note"><Markdown source={note} class="report-md" /></div>{/if}
	<p class="origin">{fileKindWords(file)}{#if partName}{' '}from “{partName}”{/if}</p>
	<div class="actions">
		<DiscussButton {artifact} {client} onclose={ondiscuss} />
		<button type="button" class="details-toggle" aria-expanded={detailsOpen} aria-controls="file-details" onclick={() => { detailsOpen = !detailsOpen; }}><InfoIcon class="size-3.5" aria-hidden="true" /> Details and tags</button>
	</div>
	{#if detailsOpen}
		<div id="file-details" class="details">
			<dl>
				<div><dt>Saved</dt><dd><time datetime={artifact.createdAt} title={exactTime(artifact.createdAt)}>{relativeTime(artifact.createdAt, Date.now())}</time>, {savedByLabel(artifact)}</dd></div>
				{#if size}<div><dt>Size</dt><dd>{size}</dd></div>{/if}
				<div><dt>File</dt><dd class="break-all">{artifact.name}{#if artifact.sourcePath}<CopyButton text={artifact.sourcePath} label="Copy the path it was saved from" class="ml-1 align-middle" />{/if}</dd></div>
				<div><dt>Tags</dt><dd>
					{#if editing && canEditTags}
						<TagEditor {tags} task={taskTags} project={projectTags} {busy} {problem} onchange={onedit} onclose={() => void closeEditor()} />
					{:else}
						{tags.join(', ') || (canEditTags ? '' : 'None')}
						{#if canEditTags}<button bind:this={editButton} type="button" class="text-action" onclick={() => { editing = true; }} data-edit-tags>{tags.length ? 'Edit' : 'Add tags'}</button>{/if}
					{/if}
				</dd></div>
			</dl>
			{#if problem && !editing}<p role="alert" class="problem">{problem}</p>{/if}
			{#if confirming}
				<p class="confirm">Delete {half ? `the ${half} picture, ` : ''}{artifact.name}{half ? ',' : ''} from the backend? This cannot be undone.
					<button type="button" class="text-action" onclick={() => { confirming = false; }}>Keep it</button>
					<button type="button" class="text-action danger" disabled={busy} onclick={ondelete} data-confirm-delete>Delete</button></p>
			{:else}<button type="button" class="text-action danger" onclick={() => { confirming = true; }}>Delete{half ? ` the ${half}` : ''}…</button>{/if}
		</div>
	{/if}
</div>

<style>
	.caption { display: grid; gap: 0.3rem; min-width: 0; width: 100%; max-width: 60rem; margin-inline: auto; }
	h3 { font-weight: 650; line-height: 1.35; overflow-wrap: anywhere; }
	.origin, .note { font-size: 0.875rem; line-height: 1.45; color: var(--chat-fg-muted); }
	.note { max-width: 42rem; max-height: 6rem; overflow-y: auto; }
	.note :global(.md) { font-size: inherit; line-height: inherit; }
	.note :global(.md > *) { margin-block: 0; }
	.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 0.5rem; margin-inline-start: -0.5rem; }
	.details-toggle { display: inline-flex; align-items: center; gap: 0.375rem; min-height: 1.75rem; padding-inline: 0.5rem; border-radius: 0.375rem; font-size: 0.875rem; font-weight: 500; color: var(--accent-2); }
	.details-toggle:hover { background: var(--chat-surface-2); }
	.details { display: grid; justify-items: start; gap: 0.4rem; font-size: 0.875rem; }
	dl { display: grid; gap: 0.25rem; width: 100%; }
	dl > div { display: grid; grid-template-columns: 4rem minmax(0, 1fr); gap: 0.75rem; }
	dt { color: var(--chat-fg-muted); }
	.text-action { color: var(--accent-2); font-weight: 550; margin-inline-start: 0.35rem; }
	.details > .text-action { margin-inline-start: 0; }
	.text-action:hover { text-decoration: underline; }
	.danger, .problem { color: var(--chat-danger); }
	button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; border-radius: 0.25rem; }
	@media (pointer: coarse) { .details-toggle, .actions :global(button), .text-action { min-height: 2.75rem; } }
</style>
