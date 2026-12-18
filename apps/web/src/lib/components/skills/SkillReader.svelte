<script lang="ts">
	import type { ProjectSkill, SkillMode, SkillRole, SkillsProjectTextResponse } from '@kemiri/protocol';
	import { copyText } from '#lib/clipboard.js';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import { SKILL_ROLES, costSentence, modeSentence, skillBody, skillMode, skillSource, skillTitle } from '#lib/project-skills.js';
	import SkillDial from './SkillDial.svelte';
	import SkillIcon from './SkillIcon.svelte';

	/**
	 * One skill's own page: when it is used, who uses it, where it comes from and what it says. Beside the list on a
	 * wide panel and pushed in over it on a narrow one.
	 */
	let { skill, modes, loadText, onchange, onuse, onback, notify }: {
		skill: ProjectSkill;
		modes: readonly SkillMode[];
		/** Reads the SKILL.md by name; undefined on a backend that cannot. */
		loadText?: (name: string) => Promise<SkillsProjectTextResponse>;
		onchange: (patch: { mode?: SkillMode; roles?: SkillRole[] }) => void;
		onuse?: (skill: ProjectSkill) => void;
		onback: () => void;
		notify: (message: string) => void;
	} = $props();

	const mode = $derived(skillMode(skill));
	const source = $derived(skillSource(skill));
	const usesRoles = $derived(mode === 'automatic' || mode === 'always');

	let text = $state<SkillsProjectTextResponse>();
	let failed = $state(false);
	let sequence = 0;
	$effect(() => {
		const name = skill.name;
		if (!loadText) return;
		const mine = ++sequence;
		text = undefined; failed = false;
		loadText(name).then(
			response => { if (mine === sequence) text = response; },
			() => { if (mine === sequence) failed = true; }
		);
	});

	function toggleRole(role: SkillRole) {
		const has = skill.roles.includes(role);
		if (has && skill.roles.length === 1) { notify('At least one agent keeps it. Choose Never to switch it off.'); return; }
		onchange({ roles: has ? skill.roles.filter(entry => entry !== role) : SKILL_ROLES.map(entry => entry.id).filter(entry => entry === role || skill.roles.includes(entry)) });
	}
	async function copyPath() { notify((await copyText(skill.path)) ? 'Path copied' : 'Could not copy the path'); }
</script>

<div class="read" class:withText={!!loadText} data-skill-reader={skill.name}>
	<button type="button" class="back" onclick={onback}><SkillIcon name="back" size={15} />Skills</button>
	<div class="detail">
		<h3>{skillTitle(skill.name)}{#if skill.isNew}<span class="tag">New</span>{/if}</h3>
		<p class="when">{skill.description}</p>

		<SkillDial {modes} value={mode} label="When {skillTitle(skill.name)} is used" onchange={next => onchange({ mode: next })} />
		<p class="modeline" aria-live="polite"><b>{modeSentence(skill, mode)}</b> {costSentence(skill)}</p>

		{#if usesRoles && modes.length > 2}
			<div class="sect">
				<p class="lab">Who uses it</p>
				<div class="pills">
					{#each SKILL_ROLES as role (role.id)}
						<button type="button" class="pill" aria-pressed={skill.roles.includes(role.id)} onclick={() => toggleRole(role.id)}>{role.label}</button>
					{/each}
				</div>
			</div>
		{/if}

		<div class="sect">
			<p class="lab">Where it comes from</p>
			<div class="from">
				<span class="ico"><SkillIcon name={source.icon} size={15} /></span>
				<div class="grow">
					<p><strong>{source.label}</strong> · {source.place}</p>
					{#if skill.marketplace}<p class="sub">{skill.marketplace.plugin} {skill.marketplace.version} · {skill.marketplace.commit.slice(0, 7)}</p>{/if}
					<div class="path">
						<code>{skill.path}</code>
						<button type="button" class="icon-btn" aria-label="Copy the path" title="Copy the path" onclick={copyPath}><SkillIcon name="copy" size={13} /></button>
					</div>
					{#each skill.hides as hidden (hidden)}<p class="sub">Also in <code class="plain">{hidden.replace(/\/SKILL\.md$/, '')}</code>. This copy wins.</p>{/each}
				</div>
			</div>
		</div>
	</div>

	{#if loadText}
		<div class="sect instructions">
			<p class="lab"><span>What it says</span></p>
			{#if text}
				<div class="md"><Markdown source={skillBody(text.text)} />{#if text.truncated}<p class="sub">Shortened to the first 256 KiB.</p>{/if}</div>
				{#if text.files.length > 0}<div class="files" aria-label="Other files in the skill">{#each text.files as file (file)}<span>{file}</span>{/each}</div>{/if}
			{:else if failed}
				<p class="sub">The file could not be read.</p>
			{:else}
				<p class="sub" role="status">Reading…</p>
			{/if}
		</div>
	{/if}

	{#if onuse && (mode === 'command' || mode === 'automatic')}
		<div class="acts"><button type="button" class="pill quiet" onclick={() => onuse(skill)}>Use in this chat</button></div>
	{/if}
</div>

<style>
	.read h3 { font-size: 19px; letter-spacing: -0.01em; margin: 6px 0 2px; overflow-wrap: anywhere; font-weight: 650; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	.when { color: var(--muted); font-size: 13.5px; margin: 0 0 14px; overflow-wrap: anywhere; }
	.back { display: inline-flex; align-items: center; gap: 4px; color: var(--muted); font-weight: 600; height: 32px; margin-left: -6px; padding: 0 8px 0 2px; border-radius: 999px; cursor: pointer; }
	.back:hover { color: var(--fg); }
	.tag { font-size: 10.5px; font-weight: 600; padding: 1px 7px; border-radius: 999px; background: color-mix(in srgb, var(--primary) 16%, transparent); color: var(--ptext); }
	.modeline { margin: 8px 2px 0; color: var(--muted); font-size: 12.5px; min-height: 2.9em; }
	.modeline b { color: var(--fg); font-weight: 500; }
	.sect { margin-top: 12px; }
	.lab { font-size: 10.5px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); margin: 0 2px 6px; display: flex; justify-content: space-between; align-items: baseline; }
	.pills { display: flex; flex-wrap: wrap; gap: 4px; }
	.pill { height: 28px; padding: 0 11px; border-radius: 999px; font-size: 12px; color: var(--muted); background: color-mix(in srgb, var(--fg) 5%, transparent); transition: background 0.2s, color 0.2s; display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
	.pill[aria-pressed='true'] { background: color-mix(in srgb, var(--primary) 16%, transparent); color: var(--ptext); }
	.pill.quiet { background: none; color: var(--ptext); font-weight: 600; padding: 0 8px; }
	.pill.quiet:hover { background: color-mix(in srgb, var(--primary) 12%, transparent); }
	.from { display: flex; gap: 9px; align-items: flex-start; padding: 0 2px; }
	.from .ico { width: 28px; height: 28px; border-radius: 9px; display: grid; place-items: center; background: color-mix(in srgb, var(--fg) 6%, transparent); color: var(--muted); flex: none; }
	.from .grow { min-width: 0; flex: 1; }
	.from p { margin: 0; }
	.from strong { font-weight: 600; }
	.sub { color: var(--muted); font-size: 12px; margin: 0; }
	.path { display: flex; align-items: center; gap: 4px; margin-top: 3px; min-width: 0; }
	code { font: 11.5px/1.5 var(--font-mono, ui-monospace, monospace); color: var(--muted); overflow-wrap: anywhere; min-width: 0; }
	code.plain { font-size: 11.5px; }
	.icon-btn { width: 26px; height: 26px; display: grid; place-items: center; border-radius: 8px; color: var(--muted); flex: none; transition: background 0.2s, color 0.2s; cursor: pointer; }
	.icon-btn:hover { background: color-mix(in srgb, var(--fg) 7%, transparent); color: var(--fg); }
	.md { font-size: 12.5px; color: var(--fg); padding: 10px 12px; border-radius: 12px; background: color-mix(in srgb, var(--fg) 4%, transparent); overflow: hidden; }
	.md :global(h1), .md :global(h2), .md :global(h3), .md :global(h4), .md :global(h5), .md :global(h6) { font-size: 12.5px; line-height: 1.45; font-weight: 650; margin: 0.9em 0 0.55em; color: var(--fg); background: none; -webkit-text-fill-color: currentColor; }
	.md :global(> :first-child), .md :global(> div > :first-child) { margin-top: 0; }
	.md :global(p), .md :global(li), .md :global(blockquote) { font-size: 12.5px; line-height: 1.45; }
	.md :global(p), .md :global(ul), .md :global(ol) { margin: 0 0 0.55em; }
	.md :global(ul), .md :global(ol) { padding-left: 1.25em; }
	.md :global(li) { margin: 0.15em 0; }
	.md :global(li > p) { margin: 0; }
	.md :global(code) { font-size: 11.5px; }
	.files { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
	.files span { font: 11.5px var(--font-mono, ui-monospace, monospace); color: var(--muted); padding: 2px 8px; border-radius: 999px; background: color-mix(in srgb, var(--fg) 5%, transparent); }
	.acts { display: flex; flex-wrap: wrap; gap: 2px; margin: 12px -6px 0; }
	@container (min-width: 620px) { .back { display: none; } }
	.md :global(p), .md :global(li), .when { max-width: 84ch; }
	@container (min-width: 1270px) {
		.withText {
			display: grid;
			grid-template-columns: clamp(340px, 33%, 440px) minmax(0, 1fr);
			grid-template-rows: auto 1fr;
			column-gap: 24px;
			align-items: start;
		}
		.instructions { grid-column: 2; grid-row: 1 / 3; margin-top: 8px; }
	}
	@media (prefers-reduced-motion: reduce) { .pill, .icon-btn { transition: none; } }
</style>
