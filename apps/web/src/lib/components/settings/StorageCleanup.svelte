<script lang="ts">
	import Archive from '@lucide/svelte/icons/archive';
	import FolderCog from '@lucide/svelte/icons/folder-cog';
	import Files from '@lucide/svelte/icons/files';
	import type { CleanupReviewResponse } from '@kemiri/protocol';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { diskSize } from '#lib/storage-summary.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Spinner } from '#lib/components/ui/spinner/index.js';

	let { backend, projectId, onRemoved }: { backend: BackendConnection; projectId?: string; onRemoved: () => void } = $props();
	const kinds = {
		build: { label: 'Build folders', icon: FolderCog },
		backup: { label: 'Upgrade backups', icon: Archive },
		temporary: { label: 'Temporary copies', icon: Files }
	} as const;
	let open = $state(false);
	let busy = $state(false);
	let review = $state<CleanupReviewResponse>();
	let automatic = $state(false);
	let chosen = $state<string[]>([]);
	let notice = $state('');
	const selected = $derived(review?.entries.filter(entry => chosen.includes(entry.id)) ?? []);
	const total = $derived(selected.reduce((bytes, entry) => bytes + entry.bytes, 0));
	const settingChanged = $derived(review?.automaticAvailable && automatic !== review.automatic);

	async function load() {
		busy = true;
		notice = '';
		try {
			review = await backend.client.reviewStorageCleanup(projectId);
			chosen = review.entries.map(entry => entry.id);
			automatic = review.automatic;
			open = true;
		} catch (error) {
			notice = error instanceof Error ? error.message : 'Could not check storage.';
		} finally { busy = false; }
	}

	async function apply() {
		if (!review || busy || (!selected.length && !settingChanged)) return;
		busy = true;
		try {
			const result = await backend.client.applyStorageCleanup(review.reviewId, chosen, settingChanged ? automatic : undefined);
			notice = result.removed.length ? `Removed ${result.removed.length}. Freed ${diskSize(result.freedBytes)}.` : 'Nothing was removed.';
			if (settingChanged) notice += ' Automatic cleanup setting saved.';
			for (const item of result.refused) notice += ` Kept ${review.entries.find(entry => entry.id === item.id)?.label}: ${item.reason}`;
			if (result.removed.length) {
				onRemoved();
				if (backend.supports('server-status')) void backend.refreshServerStatus();
			}
		} catch (error) {
			notice = error instanceof Error ? error.message : 'Could not confirm cleanup. Review again.';
		} finally {
			busy = false;
			open = false;
		}
	}
</script>

<section class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4 sm:p-5" aria-label="Storage cleanup">
	<div class="min-w-48 flex-1">
		<h3 class="text-sm font-semibold">Free up space</h3>
		<p class="mt-1 text-xs text-muted-foreground" role="status">{notice || (busy ? 'Checking files and task history. This can take a few minutes…' : 'Review build folders, upgrade backups and temporary copies.')}</p>
	</div>
	<Button variant="outline" disabled={!backend.ready || busy} onclick={load}>{#if busy}<Spinner />{/if} Review and free up</Button>
</section>

<Dialog.Root bind:open>
	<Dialog.Content class="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl" showCloseButton={!busy} escapeKeydownBehavior={busy ? 'ignore' : 'close'} interactOutsideBehavior={busy ? 'ignore' : 'close'}>
		<Dialog.Header class="gap-1.5 border-b px-5 py-4 pr-11 text-left">
			<Dialog.Title>Review cleanup</Dialog.Title>
			<Dialog.Description>{review?.entries.length ? 'Untick anything to keep. Check ignored folders for local data.' : 'No files qualify for cleanup right now.'}</Dialog.Description>
		</Dialog.Header>
		<div class="min-h-0 overflow-y-auto overscroll-contain px-5">
			{#each Object.entries(kinds) as [kind, group]}
				{@const entries = review?.entries.filter(item => item.kind === kind) ?? []}
				{#if entries.length}
					<section class="py-3 not-last:border-b">
						<h3 class="mb-1 flex items-center gap-2 text-xs font-semibold text-muted-foreground"><group.icon class="size-4" />{group.label}</h3>
						{#each entries as entry (entry.id)}
							<label class="-mx-2 flex cursor-pointer items-start gap-3 rounded-lg px-2 py-2 hover:bg-muted">
								<input type="checkbox" class="mt-0.5 size-4 shrink-0 accent-primary" value={entry.id} bind:group={chosen} disabled={busy} />
								<span class="flex min-w-0 flex-1 flex-col gap-1 wrap-anywhere">
									<span class="flex items-start justify-between gap-2 font-medium"><span>{entry.label}</span><span class="shrink-0 tabular-nums">{diskSize(entry.bytes)}</span></span>
									<span class="text-xs text-muted-foreground">{entry.project} · {entry.reason}</span>
									<span class="font-mono text-[0.6875rem] text-muted-foreground">{entry.path}</span>
								</span>
							</label>
						{/each}
					</section>
				{/if}
			{/each}
		</div>
		<div class="space-y-3 border-t bg-muted/40 px-5 py-4">
			<p class="text-xs text-muted-foreground">Conversations and saved artifacts stay. Only selected items that still qualify will be removed.</p>
			{#if review?.automaticAvailable}
				<label class="flex items-center gap-2 text-xs"><input type="checkbox" bind:checked={automatic} disabled={busy} />Automatically remove all qualifying items on this computer in future</label>
			{/if}
			<div class="flex flex-wrap items-center justify-end gap-2">
				<Button variant="ghost" disabled={busy} onclick={() => open = false}>Cancel</Button>
				<Button disabled={busy || !backend.ready || (!selected.length && !settingChanged)} onclick={apply}>
					{#if busy}<Spinner /> Checking…{:else if selected.length}Free up {diskSize(total)}{:else if settingChanged}Save setting{:else}Free up space{/if}
				</Button>
			</div>
		</div>
	</Dialog.Content>
</Dialog.Root>
