<script lang="ts">
	import { onMount } from 'svelte';
	import { ClientError } from '@kemiri/client';
	import type { ProjectsDeletePreviewResponse } from '@kemiri/protocol';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { runningText } from '#lib/project-delete.js';
	import Banner from './Banner.svelte';
	import ProjectDeletePreview from './ProjectDeletePreview.svelte';
	import { Button } from './ui/button/index.js';
	import * as Dialog from './ui/dialog/index.js';
	import { Spinner } from './ui/spinner/index.js';

	/** Asks before a project is deleted. The preview only informs: the server checks everything again. */
	let { backend, project, onclose }: {
		backend: BackendConnection; project: { id: string; name: string; path: string };
		/** `started`: the ten seconds of Undo have begun. */
		onclose: (started: boolean) => void;
	} = $props();
	let preview = $state.raw<ProjectsDeletePreviewResponse>();
	let failure = $state('');
	let error = $state('');
	let pending = $state(false);
	const operationId = crypto.randomUUID();
	const running = $derived(preview ? runningText(preview) : '');
	const codeGone = $derived(preview?.kept.codeFolderExists === false);

	async function check(): Promise<void> {
		failure = '';
		try { preview = await backend.client.previewProjectDeletion(project.id); }
		catch (cause) {
			failure = cause instanceof ClientError && cause.code === 'unknown_request' ? `${backend.name} needs a newer Kemiri to delete a project.`
				: cause instanceof Error ? cause.message : String(cause);
		}
	}
	onMount(() => { void check(); });
	// Another device was faster: its countdown is on this screen too.
	$effect(() => { if (!pending && backend.projectDeletions.of(project.id)) onclose(true); });

	async function confirm(): Promise<void> {
		pending = true;
		error = '';
		try { await backend.projectDeletions.start(project.id, operationId); onclose(true); }
		catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
		finally { pending = false; }
	}
</script>

<Dialog.Root open onOpenChange={open => { if (!open && !pending) onclose(false); }}>
	<Dialog.Content class="flex max-h-[92dvh] flex-col gap-3 p-4 sm:max-w-lg max-sm:top-auto max-sm:bottom-0 max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none max-sm:pb-[max(1rem,env(safe-area-inset-bottom))]"
		onEscapeKeydown={event => { if (pending) event.preventDefault(); }} onInteractOutside={event => { if (pending) event.preventDefault(); }}>
		<Dialog.Header class="text-left">
			<Dialog.Title class="pr-8 wrap-anywhere">{preview?.blocked ? `${project.name} cannot be deleted now` : `Delete ${project.name} forever?`}</Dialog.Title>
			<Dialog.Description class={preview?.blocked ? 'sr-only' : undefined}>{#if preview?.blocked}Nothing was changed.{:else}This removes the project from {backend.name} and from your devices. <strong>After 10 seconds it cannot be undone.</strong>{/if}</Dialog.Description>
		</Dialog.Header>
		<div class="min-h-0 flex-1 overflow-y-auto border-t border-(--chat-border) pt-3 text-[13px] leading-snug" aria-busy={!preview && !failure}>
			{#if preview?.blocked}
				<Banner tone="warning">{preview.blocked}</Banner>
			{:else if preview}
				<ProjectDeletePreview {preview} computer={backend.name} />
			{:else if failure}
				<Banner tone="error">{failure}</Banner>
				<Button class="mt-2" variant="outline" size="sm" onclick={() => void check()}>Try again</Button>
			{:else}
				<p class="flex min-h-24 items-center justify-center gap-2 text-(--chat-fg-muted)" role="status"><Spinner role="presentation" aria-hidden="true" class="motion-reduce:animate-none" />Checking what would be deleted…</p>
			{/if}
		</div>
		<p class="border-t border-(--chat-border) pt-3 text-[13px] leading-snug wrap-anywhere">
			{#if codeGone}The code folder <code class="font-mono text-xs">{project.path}</code> is no longer there. Nothing else is touched.
			{:else}<strong>Your code in <code class="font-mono text-xs">{project.path}</code> stays as it is.</strong>{/if}
		</p>
		{#if error}<p class="text-[13px] text-(--chat-danger)" role="alert">{error}</p>{/if}
		<div class="flex justify-end gap-2">
			<Button variant="outline" class="max-sm:h-11" disabled={pending} onclick={() => onclose(false)}>{preview?.blocked ? 'Close' : 'Cancel'}</Button>
			{#if !preview?.blocked}
				<Button class="max-sm:h-11 max-sm:flex-1" variant="destructive" disabled={pending || !preview} onclick={() => void confirm()}>{running ? 'Stop and delete' : 'Delete forever'}</Button>
			{/if}
		</div>
	</Dialog.Content>
</Dialog.Root>
