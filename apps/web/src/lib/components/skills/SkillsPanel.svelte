<script lang="ts">
	import type { ProjectSkill } from '@kemiri/protocol';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { LEGACY_SKILL_MODES, SKILL_MODES, SKILL_MODE_LABEL, filterSkills, groupSkillsBySource, promptTokens, skillCounts, skillMode, skillSource, skillTitle, tokensText, type SkillFilter } from '#lib/project-skills.js';
	import type { ProjectSkills } from '#lib/project-skills.svelte.js';
	import SkillIcon from './SkillIcon.svelte';
	import SkillReader from './SkillReader.svelte';
	import SkillSources from './SkillSources.svelte';

	/**
	 * The Skills tab: every skill the project's agents could use, grouped by where it comes from, with its own page
	 * beside the list on a wide panel and pushed in over it on a narrow one. Sources holds the folders and marketplaces.
	 */
	let { backend, projectId, skills, onuse }: {
		backend: BackendConnection; projectId: string; skills: ProjectSkills;
		/** Puts a skill in the next message; omitted where there is no message box to put it in. */
		onuse?: (skill: ProjectSkill) => void;
	} = $props();

	$effect(() => { skills.ensure(); });
	const snapshot = $derived(skills.snapshot);
	const modes = $derived(backend.supports('skill-modes') ? SKILL_MODES : LEGACY_SKILL_MODES);
	const canRead = $derived(backend.supports('skill-modes'));

	let view = $state<'skills' | 'sources'>('skills');
	let query = $state('');
	let filter = $state<SkillFilter>('all');
	let sourceKey = $state<string | null>(null);
	let selected = $state<string | null>(null);
	let show = $state<'list' | 'detail'>('list');
	let rootWidth = $state(0);
	const wide = $derived(rootWidth >= 620);

	const visible = $derived(filterSkills(snapshot.skills, query, filter, sourceKey));
	const groups = $derived(groupSkillsBySource(visible));
	const counts = $derived(skillCounts(snapshot.skills));
	const current = $derived(snapshot.skills.find(skill => skill.name === selected && !skill.marketplace?.removed));
	const cost = $derived(promptTokens(snapshot.skills));
	const chips = $derived<{ key: SkillFilter; label: string; icon?: 'never' | 'command' | 'automatic' | 'always' }[]>([
		{ key: 'all', label: 'All' },
		...modes.map(mode => ({ key: mode as SkillFilter, label: SKILL_MODE_LABEL[mode], icon: mode })),
		{ key: 'new', label: 'New' }
	]);
	const sourceLabel = $derived(sourceKey === null ? '' : snapshot.skills.map(skillSource).find(source => source.key === sourceKey)?.label ?? '');

	// A wide panel always has a page open beside the list.
	$effect(() => { if (wide && current === undefined && visible.length > 0) selected = visible[0]!.name; });

	function open(skill: ProjectSkill) { selected = skill.name; show = 'detail'; }
	function showSource(key: string) { sourceKey = key; filter = 'all'; query = ''; view = 'skills'; show = 'list'; }

	let toastText = $state('');
	let toastOn = $state(false);
	let toastTimer: ReturnType<typeof setTimeout> | undefined;
	function notify(message: string) {
		toastText = message; toastOn = true;
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => { toastOn = false; }, 2400);
	}
	$effect(() => () => clearTimeout(toastTimer));
</script>

<section class="skills" aria-label="Skills" bind:clientWidth={rootWidth} data-skills-panel>
	<div class="bar">
		<div class="views" role="tablist" aria-label="Skills views">
			{#each [['skills', 'Skills'], ['sources', 'Sources']] as const as [id, name] (id)}
				<button type="button" role="tab" aria-selected={view === id} onclick={() => { view = id; }}>{name}</button>
			{/each}
		</div>
		{#if view === 'skills'}
			<label class="search"><SkillIcon name="search" size={14} />
				<input type="search" placeholder="Search skills" aria-label="Search skills" bind:value={query} />
			</label>
		{/if}
	</div>

	{#if !snapshot.loaded}
		<p class="empty" role="status">{snapshot.error || 'Loading skills…'}</p>
	{:else if view === 'sources'}
		<div class="scroll"><SkillSources {backend} {projectId} skills={snapshot.skills} onshow={showSource} {notify} /></div>
	{:else}
		<div class="split" data-show={show}>
			<div class="pane list" aria-label="Skills list">
				<div class="legend" role="group" aria-label="Show">
					{#each chips as chip (chip.key)}
						{#if chip.key !== 'new' || counts.new > 0 || filter === 'new'}
							<button type="button" class="chip" class:words={chip.key === 'all' || chip.key === 'new'} aria-pressed={filter === chip.key} title={chip.label} aria-label={chip.label} onclick={() => { filter = filter === chip.key ? 'all' : chip.key; }}>
								{#if chip.icon}<SkillIcon name={chip.icon} size={13} />{/if}<span class="lbl">{chip.label}</span><b>{counts[chip.key]}</b>
							</button>
						{/if}
					{/each}
					{#if sourceKey}<button type="button" class="chip words" aria-pressed="true" onclick={() => { sourceKey = null; }}><span class="lbl">From {sourceLabel}</span><SkillIcon name="x" size={12} /></button>{/if}
				</div>
				{#each groups as group (group.source.key)}
					<p class="group-h">{group.source.label}<span>{group.source.place.toLowerCase()}</span></p>
					{#each group.skills as skill (skill.name)}
						{@const mode = skillMode(skill)}
						<article class="row" class:sel={selected === skill.name && (wide || show === 'detail')} data-mode={mode} data-skill={skill.name}>
							<button type="button" class="row-top" aria-current={selected === skill.name} onclick={() => open(skill)}>
								<span class="mi" title={SKILL_MODE_LABEL[mode]}><SkillIcon name={mode} size={13} /></span>
								<span class="name"><span>{skillTitle(skill.name)}</span>{#if skill.isNew}<span class="tag">New</span>{/if}</span>
								<span class="chev"><SkillIcon name="chev" size={13} /></span>
								<span class="sr-only">{SKILL_MODE_LABEL[mode]}</span>
							</button>
						</article>
					{/each}
				{:else}
					<p class="empty">{snapshot.skills.length ? 'No skills match.' : 'No skills found on this backend or in this project.'}</p>
				{/each}
				{#if snapshot.skills.length > 0 && snapshot.skills.some(skill => skill.tokens !== undefined)}
					<p class="foot">The skills agents can see add about <b>{tokensText(cost)}</b> tokens to every request. A change applies from each chat’s next message.</p>
				{/if}
			</div>
			<div class="pane read" aria-label="Skill">
				{#if current}
					{#key current.name}
						<div class="page"><SkillReader skill={current} {modes} loadText={canRead ? name => skills.text(name) : undefined} {notify}
							onchange={patch => skills.change(current.name, patch)} onuse={onuse} onback={() => { show = 'list'; }} /></div>
					{/key}
				{:else}
					<p class="empty">Choose a skill to read it.</p>
				{/if}
			</div>
		</div>
	{/if}
	{#if snapshot.error && snapshot.loaded}<p class="err" role="alert">{snapshot.error}</p>{/if}
	<p class="toast" class:on={toastOn} role="status">{toastText}</p>
</section>

<style>
	.skills { --bg: var(--chat-bg); --surface: var(--chat-surface); --surface2: var(--chat-surface-2); --fg: var(--chat-fg); --muted: var(--chat-fg-muted); --primary: var(--tone-primary);
		--ptext: light-dark(#4f46e5, #a5b4fc); --ok: light-dark(#047857, #34d399); --warn: light-dark(#b45309, #fbbf24); --bad: light-dark(#be123c, #fb7185); --ease: cubic-bezier(0.3, 0.75, 0.25, 1);
		position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; overflow: hidden; container-type: inline-size; font-size: 13px; line-height: 1.45; color: var(--fg); }
	.skills :where(button) { font: inherit; color: inherit; border: 0; background: none; padding: 0; cursor: pointer; -webkit-tap-highlight-color: transparent; }
	.bar { display: flex; align-items: center; gap: 10px; padding: 8px 12px 8px 12px; flex: none; }
	.views { display: flex; gap: 2px; flex: none; }
	.views button { padding: 5px 10px; border-radius: 999px; color: var(--muted); font-weight: 600; transition: background 0.2s, color 0.2s; }
	.views button[aria-selected='true'] { color: var(--fg); background: var(--surface); }
	.search { flex: 1; min-width: 0; display: flex; align-items: center; gap: 7px; padding: 0 10px; height: 32px; border-radius: 999px; background: var(--surface); color: var(--muted); transition: background 0.2s; }
	.search:focus-within { background: var(--surface2); }
	.search input { flex: 1; min-width: 0; border: 0; background: none; outline: 0; font: inherit; color: var(--fg); }
	.search input::placeholder { color: var(--muted); }
	.scroll { flex: 1; min-height: 0; overflow-y: auto; }
	.split { display: grid; grid-template-columns: 50% 50%; grid-template-rows: minmax(0, 1fr); flex: 1; min-height: 0; width: 200%; transition: transform 0.38s var(--ease); }
	.split[data-show='detail'] { transform: translateX(-50%); }
	.pane { min-width: 0; height: 100%; overflow-y: auto; padding: 0 12px 18px; scrollbar-width: thin; }
	.pane.read { padding: 8px 18px 24px; }
	.legend { display: flex; gap: 2px; padding: 0 2px 6px; overflow-x: auto; scrollbar-width: none; }
	.legend::-webkit-scrollbar { display: none; }
	.chip { flex: none; display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 9px; border-radius: 999px; color: var(--muted); font-size: 12px; transition: background 0.2s, color 0.2s; }
	.chip .lbl { max-width: 0; overflow: hidden; white-space: nowrap; opacity: 0; transition: max-width 0.3s var(--ease), opacity 0.2s; }
	.chip[aria-pressed='true'] { background: color-mix(in srgb, var(--primary) 16%, transparent); color: var(--ptext); }
	.chip[aria-pressed='true'] .lbl, .chip.words .lbl { max-width: 110px; opacity: 1; }
	.chip b { font-weight: 600; font-variant-numeric: tabular-nums; }
	.chip:hover { color: var(--fg); }
	.group-h { display: flex; align-items: baseline; gap: 6px; margin: 0; padding: 16px 10px 2px; font-size: 10.5px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
	.group-h span { font-weight: 500; letter-spacing: 0; text-transform: none; font-size: 11.5px; }
	.row { border-radius: 14px; transition: background 0.25s; }
	.row:hover { background: color-mix(in srgb, var(--fg) 4%, transparent); }
	.row.sel { background: var(--surface); }
	.row-top { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 8px; padding: 0 10px; min-height: 38px; width: 100%; text-align: left; }
	.mi { width: 24px; height: 24px; border-radius: 999px; display: grid; place-items: center; background: color-mix(in srgb, var(--primary) 16%, transparent); color: var(--ptext); transition: background 0.25s, color 0.25s; }
	.row[data-mode='never'] .mi { background: color-mix(in srgb, var(--fg) 8%, transparent); color: var(--muted); }
	.row[data-mode='always'] .mi { background: var(--primary); color: var(--bg); }
	.row[data-mode='never'] .name > span:first-child { opacity: 0.55; }
	.name { display: flex; align-items: center; gap: 7px; min-width: 0; font-weight: 600; }
	.name > span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; transition: opacity 0.25s; }
	.tag { flex: none; font-size: 10.5px; font-weight: 600; padding: 1px 7px; border-radius: 999px; background: color-mix(in srgb, var(--primary) 16%, transparent); color: var(--ptext); }
	.chev { color: var(--muted); opacity: 0.6; }
	.foot { margin: 16px 10px 0; font-size: 11.5px; color: var(--muted); }
	.foot b { color: var(--fg); font-weight: 600; font-variant-numeric: tabular-nums; }
	.empty { padding: 28px 10px; color: var(--muted); text-align: center; }
	.err { margin: 0 12px 8px; padding: 8px 10px; border-radius: 10px; font-size: 12px; color: var(--bad); background: color-mix(in srgb, var(--bad) 10%, transparent); }
	.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
	.page { animation: arrive 0.26s ease-out; }
	@keyframes arrive { from { opacity: 0; transform: translateY(6px); } }
	.toast { position: absolute; left: 50%; bottom: 18px; transform: translate(-50%, 14px); opacity: 0; pointer-events: none; background: var(--fg); color: var(--bg); font-size: 12px; font-weight: 500; padding: 7px 14px; border-radius: 999px; max-width: calc(100% - 24px); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; transition: transform 0.3s var(--ease), opacity 0.25s; z-index: 6; margin: 0; }
	.toast.on { transform: translate(-50%, 0); opacity: 1; }
	@container (min-width: 620px) {
		.split { width: 100%; grid-template-columns: 270px minmax(0, 1fr); transform: none !important; }
		.pane.list { background: color-mix(in srgb, var(--fg) 2.5%, transparent); }
		.chev { display: none; }
		.scroll { padding: 0 max(12px, calc((100% - 640px) / 2)); }
	}
	@media (max-width: 440px) { .pane.read { padding-inline: 14px; } }
	@media (prefers-reduced-motion: reduce) { .split, .toast, .chip .lbl, .page { transition: none; animation: none; } }
</style>
