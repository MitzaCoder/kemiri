<script lang="ts">
	import type { MarketplaceRegistration, ProjectSkill, SkillsMarketplaceRequest } from '@kemiri/protocol';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { agoText, lineDiff } from '#lib/skill-diff.js';
	import { skillSource, type SkillSourceInfo } from '#lib/project-skills.js';
	import SkillIcon from './SkillIcon.svelte';

	/**
	 * Where skills come from: the folders the backend reads and the GitHub marketplaces attached to this project, with
	 * every marketplace action (add, attach, check, pin, review, approve, roll back). A source opens the skills it
	 * brings in the list.
	 */
	let { backend, projectId, skills, onshow, notify }: {
		backend: BackendConnection; projectId: string; skills: readonly ProjectSkill[];
		onshow: (sourceKey: string) => void; notify: (message: string) => void;
	} = $props();

	const supportsMarketplace = $derived(backend.supports('skills-marketplace'));
	let marketplaces = $state<MarketplaceRegistration[]>([]);
	let open = $state<string | null>(null);
	let adding = $state(false);
	let repository = $state('');
	let ref = $state('');
	let editingRef = $state<string | null>(null);
	let review = $state<string | null>(null);
	let history = $state<string | null>(null);
	let rollback = $state<string | null>(null);
	let busy = $state(false);
	let error = $state('');
	let sequence = 0;
	const pinned = (value: string) => /^[a-f0-9]{40}$/i.test(value);

	async function run(action: SkillsMarketplaceRequest['action'], fields: Partial<SkillsMarketplaceRequest> = {}) {
		const requestSequence = ++sequence;
		if (action !== 'list') busy = true;
		error = '';
		try {
			const response = await backend.client.skillsMarketplace({ projectId, action, ...fields });
			if (requestSequence !== sequence) return;
			if (review && marketplaces.find(m => m.id === review)?.candidateId !== response.marketplaces.find(m => m.id === review)?.candidateId) review = null;
			marketplaces = response.marketplaces;
			if (action === 'add') { adding = false; repository = ''; ref = ''; open = response.marketplaces.at(-1)?.id ?? open; }
			if (action === 'ref') editingRef = null;
			if (action === 'approve') { review = null; notify('Approved. Used from the next message.'); }
			if (action === 'rollback') { rollback = null; review = null; history = null; notify('Restored the earlier version.'); }
			if (action === 'sync') notify(response.marketplaces.find(m => m.id === fields.marketplaceId)?.candidateId ? 'A newer version is ready to review.' : 'Checked. Nothing newer.');
		} catch (failure) {
			if (requestSequence === sequence) error = failure instanceof Error ? failure.message : 'The marketplace request failed.';
		} finally { if (action !== 'list') busy = false; }
	}
	$effect(() => { if (supportsMarketplace && backend.connection.status === 'ready') void run('list'); });
	$effect(() => backend.client.onProjectSkillsChanged(event => { if (event.projectId === projectId && !busy && supportsMarketplace) void run('list'); }));

	const ROWS: { title: string; note?: string; sources: SkillSourceInfo[] }[] = [
		{ title: 'This project', sources: (['harness', 'pi', 'claude', 'agents'] as const).map(source => skillSource({ origin: 'project', source })) },
		{ title: 'Built in', sources: [skillSource({ origin: 'builtin', source: 'harness' })] },
		{ title: 'Every project', note: 'the first folder wins a shared name', sources: (['harness', 'pi', 'claude', 'agents'] as const).map(source => skillSource({ origin: 'global', source })) },
	];
	const countOf = (key: string) => skills.filter(skill => !skill.marketplace?.removed && skillSource(skill).key === key).length;
	const skillsOf = (market: MarketplaceRegistration) => skills.filter(skill => !skill.marketplace?.removed && skill.marketplace?.marketplace === market.name).length;
	function marketState(market: MarketplaceRegistration): { text: string; tone: 'warn' | 'ok' | 'bad' | 'muted' } {
		if (market.error) return { text: 'Check failed', tone: 'bad' };
		if (market.candidateId) return { text: market.approvedCommit ? 'Update to review' : 'Ready to review', tone: 'warn' };
		return market.attached ? { text: 'Up to date', tone: 'ok' } : { text: 'Not attached', tone: 'muted' };
	}
</script>

<div class="sources" data-skill-sources>
	{#each ROWS as group (group.title)}
		<p class="group-h">{group.title}{#if group.note}<span>{group.note}</span>{/if}</p>
		{#each group.sources as source (source.key)}
			{@const count = countOf(source.key)}
			<button type="button" class="src" disabled={count === 0} onclick={() => onshow(source.key)}>
				<span class="ico"><SkillIcon name={source.icon} size={15} /></span>
				<span class="mid"><strong>{source.label}</strong><small>{source.folder}</small></span>
				<span class="n">{count}{#if count > 0}<SkillIcon name="chev" size={13} />{/if}</span>
			</button>
		{/each}
	{/each}

	{#if supportsMarketplace}
		<p class="group-h">From GitHub</p>
		{#if error}<p class="alert" role="alert">{error}</p>{/if}
		{#each marketplaces as market (market.id)}
			{@const tag = marketState(market)}
			<div class="market" class:open={open === market.id}>
				<button type="button" class="src" aria-expanded={open === market.id} onclick={() => { open = open === market.id ? null : market.id; }}>
					<span class="ico"><SkillIcon name="cloud" size={15} /></span>
					<span class="mid"><strong>{market.name ?? market.repository}</strong><small>github.com/{market.repository} · {market.ref || 'Default branch'}</small></span>
					<span class="n"><span class="tag {tag.tone}">{tag.text}</span></span>
				</button>
				<div class="fold"><div>
					<div class="inner">
						{#if market.error}<p class="alert">{market.error}. Approved skills stay as they were.</p>{/if}
						{#if market.candidateId}
							<div class="kv"><span>{market.changes.length} {market.changes.length === 1 ? 'file' : 'files'} changed</span><button type="button" class="pill solid" onclick={() => { review = market.id; }}>Review</button></div>
						{/if}
						<div class="kv"><span>In use</span><code>{market.approvedCommit ? market.approvedCommit.slice(0, 12) : 'Nothing approved yet'}{pinned(market.ref) ? ' · pinned' : ''}</code></div>
						{#if market.checkedAt}<div class="kv"><span>Checked</span><span>{agoText(market.checkedAt)}</span></div>{/if}
						{#if market.owner}<div class="kv"><span>Owner</span><span>{market.owner}</span></div>{/if}
						<div class="kv"><span id="daily-{market.id}">Check daily</span>
							<button type="button" class="sw" role="switch" aria-labelledby="daily-{market.id}" aria-checked={market.dailyCheck} disabled={busy} onclick={() => void run('daily-check', { marketplaceId: market.id, dailyCheck: !market.dailyCheck })}></button>
						</div>
						{#if market.approvedPlugins.length}
							<div class="kv plugins"><span>Plugins in use</span><span>{market.approvedPlugins.map(plugin => plugin.plugin).join(', ')}</span></div>
						{/if}
						{#if editingRef === market.id}
							<form class="form" onsubmit={event => { event.preventDefault(); void run('ref', { marketplaceId: market.id, ref }); }}>
								<label>Branch, tag or full commit<input bind:value={ref} placeholder="Default branch" /></label>
								<div class="acts"><button type="submit" class="pill solid" disabled={busy}>Fetch version</button><button type="button" class="pill quiet" onclick={() => { editingRef = null; }}>Cancel</button></div>
							</form>
						{/if}
						<div class="acts">
							<button type="button" class="pill quiet" disabled={busy} onclick={() => void run('sync', { marketplaceId: market.id })}>Check now</button>
							<button type="button" class="pill quiet" disabled={busy} onclick={() => { editingRef = market.id; ref = market.ref; }}>Change version</button>
							{#if market.history.length}<button type="button" class="pill quiet" onclick={() => { history = history === market.id ? null : market.id; }}>History</button>{/if}
							{#if skillsOf(market) > 0}<button type="button" class="pill quiet" onclick={() => onshow(`github:${market.name}`)}>Show skills</button>{/if}
							<button type="button" class="pill quiet" disabled={busy} onclick={() => void run(market.attached ? 'detach' : 'attach', { marketplaceId: market.id })}>{market.attached ? 'Detach' : 'Attach'}</button>
						</div>
						{#if history === market.id}
							<div class="history">
								<p class="sub">Restore a version you approved before, without fetching or reviewing again. It applies to every project this source is attached to.</p>
								{#each market.history as snapshot (snapshot.snapshotId)}
									<div class="kv"><code>{snapshot.commit.slice(0, 12)}</code>
										{#if rollback === snapshot.snapshotId}
											<span class="acts"><button type="button" class="pill solid" disabled={busy} onclick={() => void run('rollback', { marketplaceId: market.id, snapshotId: snapshot.snapshotId })}>Restore</button><button type="button" class="pill quiet" onclick={() => { rollback = null; }}>Cancel</button></span>
										{:else}<button type="button" class="pill quiet" disabled={busy} onclick={() => { rollback = snapshot.snapshotId; }}>Roll back</button>{/if}
									</div>
								{/each}
							</div>
						{/if}
						{#if market.notices.length}<details class="notices"><summary>Plugin parts that are not used</summary><ul>{#each market.notices as notice (notice)}<li>{notice}</li>{/each}</ul></details>{/if}
					</div>
				</div></div>
			</div>
		{/each}
		<button type="button" class="src" onclick={() => { adding = !adding; }}>
			<span class="ico"><SkillIcon name="plus" size={15} /></span>
			<span class="mid"><strong>Add from GitHub</strong><small>Nothing is used until you approve it</small></span>
		</button>
		{#if adding}
			<form class="form add" onsubmit={event => { event.preventDefault(); void run('add', { repository, ref }); }}>
				<label>GitHub address or owner/repo<input required bind:value={repository} placeholder="example/studio-skills" /></label>
				<label>Branch, tag or commit (optional)<input bind:value={ref} placeholder="Default branch" /></label>
				<p class="sub">It is attached to this project. The skills are fetched with the backend's GitHub login and held for your review.</p>
				<div class="acts"><button type="submit" class="pill solid" disabled={busy}>{busy ? 'Fetching…' : 'Fetch and review'}</button><button type="button" class="pill quiet" onclick={() => { adding = false; }}>Cancel</button></div>
			</form>
		{/if}
	{/if}
	<p class="foot">A skill is a folder with a SKILL.md file. Put one in any folder above and it appears here.</p>
</div>

{#each marketplaces.filter(market => market.id === review && market.candidateId) as market (market.id)}
	<div class="sheet" role="dialog" aria-label="Review the update" aria-modal="true">
		<header><h3>{market.approvedCommit ? 'Update from' : 'New source'} {market.name ?? market.repository}</h3><button type="button" class="icon-btn" aria-label="Close" onclick={() => { review = null; }}><SkillIcon name="x" size={15} /></button></header>
		<div class="body">
			<p class="lead">{market.approvedCommit ? `${market.approvedCommit.slice(0, 7)} → ` : ''}{market.candidateCommit?.slice(0, 7)}. Your agents keep the current version until you approve. Approving applies it to the {market.projects.length} attached {market.projects.length === 1 ? 'project' : 'projects'}.</p>
			{#each market.candidatePlugins as plugin (plugin.plugin)}
				<p class="sub">{plugin.plugin} · github.com/{plugin.repository}{plugin.path ? ` · ${plugin.path}` : ''} · <code>{plugin.commit.slice(0, 7)}</code></p>
			{/each}
			{#each market.changes as change (change.path)}
				<div class="diff"><b>{change.before === undefined ? 'Added' : change.after === undefined ? 'Removed' : 'Changed'}</b> · {change.path}
					{#if change.before !== undefined && change.after !== undefined}
						<pre>{#each lineDiff(change.before, change.after) as line, index (index)}<span class={line.kind}>{line.kind === 'add' ? '+ ' : line.kind === 'del' ? '− ' : '  '}{line.text}</span>{/each}</pre>
					{:else if change.after !== undefined}<pre><span class="add">{change.after}</span></pre>
					{:else if change.before !== undefined}<pre><span class="del">{change.before}</span></pre>{/if}
				</div>
			{/each}
			<p class="foot">Skills can ask agents to run code. Read the changes before you approve.</p>
		</div>
		<footer>
			<button type="button" class="pill quiet" onclick={() => { review = null; }}>Keep current</button>
			<button type="button" class="pill solid" disabled={busy} onclick={() => void run('approve', { marketplaceId: market.id, candidateId: market.candidateId })}>Approve</button>
		</footer>
	</div>
{/each}

<style>
	.sources { padding: 0 12px 18px; }
	.group-h { display: flex; align-items: baseline; gap: 6px; margin: 0; padding: 16px 10px 2px; font-size: 10.5px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
	.group-h span { font-weight: 500; letter-spacing: 0; text-transform: none; font-size: 11.5px; }
	.src { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 10px; align-items: center; width: 100%; padding: 8px 10px; border-radius: 14px; text-align: left; transition: background 0.2s; cursor: pointer; }
	.src:hover:not(:disabled) { background: color-mix(in srgb, var(--fg) 4%, transparent); }
	.src:disabled { cursor: default; opacity: 0.7; }
	.ico { width: 28px; height: 28px; border-radius: 9px; display: grid; place-items: center; background: color-mix(in srgb, var(--fg) 6%, transparent); color: var(--muted); }
	.mid strong { font-weight: 600; display: block; }
	.mid small { display: block; font-size: 11.5px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.n { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; display: flex; align-items: center; gap: 6px; }
	.tag { font-size: 10.5px; font-weight: 600; padding: 1px 7px; border-radius: 999px; background: color-mix(in srgb, var(--primary) 16%, transparent); color: var(--ptext); white-space: nowrap; }
	.tag.ok { background: color-mix(in srgb, var(--ok) 15%, transparent); color: var(--ok); }
	.tag.warn { background: color-mix(in srgb, var(--warn) 16%, transparent); color: var(--warn); }
	.tag.bad { background: color-mix(in srgb, var(--bad) 15%, transparent); color: var(--bad); }
	.tag.muted { background: color-mix(in srgb, var(--fg) 8%, transparent); color: var(--muted); }
	.market { border-radius: 14px; transition: background 0.25s; }
	.market.open { background: var(--surface); }
	.fold { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 0.34s var(--ease); }
	.market.open .fold { grid-template-rows: 1fr; }
	.fold > div { min-height: 0; overflow: hidden; }
	.inner { padding: 2px 12px 12px 48px; }
	.kv { display: flex; justify-content: space-between; gap: 12px; padding: 5px 0; font-size: 12.5px; align-items: center; }
	.kv > span:first-child { color: var(--muted); }
	.kv code { font: 11.5px var(--font-mono, ui-monospace, monospace); }
	.plugins span:last-child { text-align: right; overflow-wrap: anywhere; }
	.sw { width: 34px; height: 20px; border-radius: 999px; background: color-mix(in srgb, var(--fg) 16%, transparent); position: relative; transition: background 0.25s; flex: none; cursor: pointer; }
	.sw::after { content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform 0.28s var(--ease); box-shadow: 0 1px 2px rgb(0 0 0 / 0.25); }
	.sw[aria-checked='true'] { background: var(--primary); }
	.sw[aria-checked='true']::after { transform: translateX(14px); }
	.acts { display: flex; flex-wrap: wrap; gap: 2px; margin: 12px -6px 0; }
	.pill { height: 28px; padding: 0 11px; border-radius: 999px; font-size: 12px; display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
	.pill:disabled { opacity: 0.5; cursor: default; }
	.pill.quiet { color: var(--ptext); font-weight: 600; padding: 0 8px; }
	.pill.quiet:hover:not(:disabled) { background: color-mix(in srgb, var(--primary) 12%, transparent); }
	.pill.solid { background: var(--primary); color: var(--primary-foreground, #fff); font-weight: 600; }
	.sub { color: var(--muted); font-size: 12px; margin: 4px 0; }
	.foot { margin: 16px 10px 0; font-size: 11.5px; color: var(--muted); }
	.alert { margin: 6px 10px; padding: 8px 10px; border-radius: 10px; font-size: 12px; color: var(--bad); background: color-mix(in srgb, var(--bad) 10%, transparent); }
	.form { display: grid; gap: 8px; padding: 6px 10px 2px; font-size: 12px; color: var(--muted); }
	.form.add { margin: 4px 0; border-radius: 14px; background: var(--surface); padding: 12px; }
	.form input { display: block; width: 100%; margin-top: 3px; height: 34px; border-radius: 10px; padding: 0 10px; background: var(--bg); color: var(--fg); border: 1px solid color-mix(in srgb, var(--fg) 12%, transparent); font: inherit; }
	.form .acts { margin: 4px -6px 0; }
	.notices { font-size: 12px; color: var(--muted); margin-top: 8px; }
	.notices ul { margin: 4px 0 0; padding-left: 1.2em; }
	.history { margin-top: 8px; }
	.sheet { position: absolute; inset: 0; z-index: 5; background: var(--bg); display: flex; flex-direction: column; animation: slide 0.38s var(--ease); }
	@keyframes slide { from { transform: translateY(100%); } }
	.sheet header { display: flex; align-items: center; gap: 8px; padding: 12px 12px 4px 16px; }
	.sheet header h3 { margin: 0; font-size: 14px; flex: 1; font-weight: 650; }
	.sheet .body { flex: 1; overflow-y: auto; padding: 4px 16px 12px; }
	.sheet footer { display: flex; gap: 6px; justify-content: flex-end; padding: 10px 14px 14px; }
	.lead { margin: 0; color: var(--muted); }
	.icon-btn { width: 26px; height: 26px; display: grid; place-items: center; border-radius: 8px; color: var(--muted); cursor: pointer; }
	.diff { border-radius: 12px; background: var(--surface); padding: 10px 12px; margin-top: 10px; font-size: 12px; }
	.diff pre { margin: 8px 0 0; font: 11.5px/1.55 var(--font-mono, ui-monospace, monospace); white-space: pre-wrap; overflow-wrap: anywhere; }
	.diff pre span { display: block; border-radius: 5px; padding: 0 6px; }
	.diff .del { background: color-mix(in srgb, var(--bad) 13%, transparent); }
	.diff .add { background: color-mix(in srgb, var(--ok) 14%, transparent); }
	@media (prefers-reduced-motion: reduce) { .fold, .sw, .sw::after, .sheet { transition: none; animation: none; } }
</style>
