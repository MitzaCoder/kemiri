<script lang="ts">
  import type { MarketplaceRegistration, SkillsMarketplaceRequest } from '@kemiri/protocol';
  import type { BackendConnection } from '#lib/harness.svelte.js';
  import Banner from '#lib/components/Banner.svelte';
  import SettingsGroup from './SettingsGroup.svelte';
  import StatusChip from './StatusChip.svelte';
  import Switch from './Switch.svelte';

  let { backend, projectId }: { backend: BackendConnection; projectId: string } = $props();
  let marketplaces = $state<MarketplaceRegistration[]>([]);
  let adding = $state(false);
  let repository = $state('');
  let ref = $state('');
  let editingRef = $state<string | null>(null);
  let review = $state<string | null>(null);
  let rollback = $state<string | null>(null);
  let busy = $state(false);
  let error = $state('');
  let sequence = 0;
  const pinned = (ref: string) => /^[a-f0-9]{40}$/i.test(ref);
  async function run(action: SkillsMarketplaceRequest['action'], fields: Partial<SkillsMarketplaceRequest> = {}) {
    const requestSequence = ++sequence;
    if (action !== 'list') busy = true;
    error = '';
    try {
      const response = await backend.client.skillsMarketplace({ projectId, action, ...fields });
      if (requestSequence !== sequence) return;
      if (review && marketplaces.find(m => m.id === review)?.candidateId !== response.marketplaces.find(m => m.id === review)?.candidateId) review = null;
      marketplaces = response.marketplaces;
      if (action === 'add') { adding = false; repository = ''; ref = ''; }
      if (action === 'ref') editingRef = null;
      if (action === 'approve') review = null;
      if (action === 'rollback') { rollback = null; review = null; }
    } catch (failure) {
      if (requestSequence === sequence) error = failure instanceof Error ? failure.message : 'Marketplace request failed.';
    } finally { if (action !== 'list') busy = false; }
  }
  $effect(() => { if (backend.connection.status === 'ready') void run('list'); });
  $effect(() => backend.client.onProjectSkillsChanged(event => {
    if (event.projectId === projectId && !busy) void run('list');
  }));
</script>

<SettingsGroup title="Marketplaces" description="Shared on this backend. Attach explicitly to this project.">
  <div class="space-y-3 p-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="text-xs text-muted-foreground">Review before applying</p>
      <button class="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground" disabled={busy} onclick={() => { adding = !adding; if (adding) { repository = ""; ref = ""; editingRef = null; } }}>{adding ? 'Cancel' : '+ Add marketplace'}</button>
    </div>
    {#if error}<Banner tone="error">{error}</Banner>{/if}
    {#if adding}
      <form class="space-y-3 rounded-lg border border-border p-3" onsubmit={event => { event.preventDefault(); void run('add', { repository, ref }); }}>
        <label class="block text-sm">GitHub URL or owner/repo<input required bind:value={repository} placeholder="example/studio-skills" class="mt-1 w-full rounded-lg border border-input bg-background p-2" /></label>
        <label class="block text-sm">Branch, tag or commit (optional)<input bind:value={ref} placeholder="Default branch" class="mt-1 w-full rounded-lg border border-input bg-background p-2" /></label>
        <p class="text-xs text-muted-foreground">Attach to this project. Fetch skills for review using the backend's GitHub login. No plugin components are installed.</p>
        <button type="submit" disabled={busy} class="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">{busy ? 'Fetching…' : 'Fetch & review'}</button>
      </form>
    {/if}
    {#each marketplaces as marketplace (marketplace.id)}
      <div class="space-y-2 rounded-lg border border-border p-3">
        <div class="flex flex-wrap items-center gap-2"><h3 class="text-sm font-semibold">{marketplace.name ?? marketplace.repository}</h3><StatusChip tone={marketplace.attached ? 'info' : 'muted'}>{marketplace.attached ? 'Attached' : 'Not attached'}</StatusChip></div>
        <p class="text-xs text-muted-foreground">github.com/{marketplace.repository} · {marketplace.ref || 'Default branch'}</p>
        {#if marketplace.owner}<p class="text-xs text-muted-foreground">Declared owner: {marketplace.owner}</p>{/if}
        <p class="text-xs">{pinned(marketplace.ref) && marketplace.ref.toLowerCase() === marketplace.approvedCommit ? 'Pinned commit' : 'Commit in use'}: <code class="break-all">{marketplace.approvedCommit ?? 'Not approved'}</code></p>
        {#if marketplace.checkedAt}<p class="text-xs text-muted-foreground">Checked {new Date(marketplace.checkedAt).toLocaleString()}</p>{/if}
        {#if marketplace.error}<Banner tone="warning">{marketplace.error}. Approved skills unchanged.</Banner>{/if}
        <div class="flex flex-wrap gap-2 text-sm">
          <button class="rounded-lg border border-border px-3 py-2" disabled={busy} onclick={() => void run(marketplace.attached ? 'detach' : 'attach', { marketplaceId: marketplace.id })}>{marketplace.attached ? 'Detach' : 'Attach'}</button>
          <button class="rounded-lg border border-border px-3 py-2" disabled={busy} onclick={() => void run('sync', { marketplaceId: marketplace.id })}>Sync now</button>
          <button class="rounded-lg border border-border px-3 py-2" disabled={busy} onclick={() => { adding = false; editingRef = marketplace.id; ref = marketplace.ref; }}>Change ref / pin</button>
        </div>
        {#if editingRef === marketplace.id}
          <form class="space-y-2" onsubmit={event => { event.preventDefault(); void run('ref', { marketplaceId: marketplace.id, ref }); }}>
            <label class="block text-sm">Branch, tag or full commit<input bind:value={ref} placeholder="Default branch" class="mt-1 w-full rounded-lg border border-input bg-background p-2" /></label>
            <div class="flex flex-wrap gap-2"><button type="submit" disabled={busy} class="rounded-lg border border-border px-3 py-2 text-sm">Fetch ref</button><button type="button" disabled={busy} class="rounded-lg border border-border px-3 py-2 text-sm" onclick={() => { editingRef = null; }}>Cancel</button></div>
          </form>
        {/if}
        <div class="flex items-center justify-between gap-2 rounded-lg bg-muted/30 p-2">
          <div><p class="text-sm font-medium">Daily check</p><p class="text-xs text-muted-foreground">Sync now works even when off.</p></div>
          <Switch label="Daily check for {marketplace.name ?? marketplace.repository}" checked={marketplace.dailyCheck} disabled={busy} onchange={dailyCheck => void run('daily-check', { marketplaceId: marketplace.id, dailyCheck })} />
        </div>
        {#if marketplace.approvedPlugins.length}
          <div class="space-y-1 text-xs"><p class="font-semibold">Plugins in use</p>
            {#each marketplace.approvedPlugins as plugin (plugin.plugin)}
              <div class="rounded border border-border p-2"><p class="font-medium">{plugin.plugin}</p><p class="break-all text-muted-foreground">github.com/{plugin.repository}{plugin.path ? ` · ${plugin.path}` : ''}</p><code class="break-all">{plugin.commit}</code></div>
            {/each}
          </div>
        {/if}
        {#if marketplace.notices.length}<details class="text-xs text-muted-foreground" open><summary>Plugin components and unsupported sources</summary><ul class="mt-2 space-y-1">{#each marketplace.notices as notice}<li>{notice}</li>{/each}</ul></details>{/if}
        {#if marketplace.history.length}
          <details class="space-y-2 rounded-lg border border-border p-2 text-xs">
            <summary class="cursor-pointer font-medium text-sm">Approved history · {marketplace.history.length}</summary>
            <p class="text-muted-foreground">Restore a previously approved snapshot without fetching or reviewing again. Applies to all attached projects.</p>
            {#each marketplace.history as snapshot (snapshot.snapshotId)}
              <div class="space-y-1 rounded border border-border p-2">
                <p>Catalogue <code class="break-all">{snapshot.commit.slice(0, 12)}</code></p>
                {#each snapshot.plugins.filter(plugin => plugin.remote) as plugin}<p class="break-all text-muted-foreground">{plugin.plugin} · {plugin.repository} · {plugin.commit.slice(0, 12)}</p>{/each}
                {#if rollback === snapshot.snapshotId}
                  <p>Restore these approved skills? Pending changes will be cleared.</p>
                  <div class="flex flex-wrap gap-2"><button disabled={busy} class="rounded border border-border px-2 py-1 font-medium" onclick={() => void run('rollback', { marketplaceId: marketplace.id, snapshotId: snapshot.snapshotId })}>Confirm rollback</button><button class="rounded border border-border px-2 py-1" onclick={() => rollback = null}>Cancel</button></div>
                {:else}
                  <button disabled={busy} class="rounded border border-border px-2 py-1" onclick={() => rollback = snapshot.snapshotId}>Rollback</button>
                {/if}
              </div>
            {/each}
          </details>
        {/if}
        {#if marketplace.candidateId}
          <div class="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
            <p class="text-sm font-medium">{marketplace.approvedCommit ? 'Update pending' : 'Initial review'} · {marketplace.changes.length} {marketplace.changes.length === 1 ? 'file' : 'files'}</p>
            <p class="text-xs text-muted-foreground">Candidate <code class="break-all">{marketplace.candidateCommit}</code>. Current skills unchanged.</p>
            <button class="rounded-lg border border-border px-3 py-2 text-sm" onclick={() => review = review === marketplace.id ? null : marketplace.id}>{review === marketplace.id ? 'Close review' : 'Review changes'}</button>
            {#if review === marketplace.id}
              <p class="text-xs text-muted-foreground">Approval applies this exact snapshot to {marketplace.projects.length} attached project(s). Review instructions and supporting files; skills can ask agents to run code.</p>
              {#if marketplace.candidatePlugins.length}
                <div class="space-y-1 text-xs"><p class="font-semibold">Candidate plugin sources</p>
                  {#each marketplace.candidatePlugins as plugin (plugin.plugin)}
                    <div class="rounded border border-border p-2"><p class="font-medium">{plugin.plugin}</p><p class="break-all text-muted-foreground">github.com/{plugin.repository}{plugin.path ? ` · ${plugin.path}` : ''}</p><code class="break-all">{plugin.commit}</code></div>
                  {/each}
                </div>
              {/if}
              {#each marketplace.changes as change (change.path)}
                <details class="rounded-lg border border-border p-2 text-xs" open={change.path.endsWith('SKILL.md')}>
                  <summary class="cursor-pointer font-medium">{change.before === undefined ? 'Added' : change.after === undefined ? 'Removed' : 'Changed'} · {change.path}</summary>
                  {#if change.before !== undefined}<p class="mt-2 font-semibold">− Before</p><pre class="whitespace-pre-wrap break-all rounded bg-background p-2">{change.before}</pre>{/if}
                  {#if change.after !== undefined}<p class="mt-2 font-semibold">+ After</p><pre class="whitespace-pre-wrap break-all rounded bg-background p-2">{change.after}</pre>{/if}
                </details>
              {/each}
              <div class="flex flex-wrap gap-2"><button class="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground" disabled={busy} onclick={() => void run('approve', { marketplaceId: marketplace.id, candidateId: marketplace.candidateId })}>Approve snapshot</button><button class="rounded-lg border border-border px-3 py-2 text-sm" onclick={() => review = null}>Keep current</button></div>
            {/if}
          </div>
        {/if}
      </div>
    {/each}
    {#if busy}<p role="status" class="text-xs text-muted-foreground">Working…</p>{/if}
  </div>
</SettingsGroup>
