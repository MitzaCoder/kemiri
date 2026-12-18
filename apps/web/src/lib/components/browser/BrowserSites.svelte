<script lang="ts">
	import type { BrowserStatus } from '@kemiri/protocol';
	import type { SharedBrowserFeed } from '#lib/shared-browser.svelte.js';
	import { SAME_USER_LIMIT, SITE_RULES, SITE_RULE_HINTS, SITE_RULE_LABELS } from '#lib/shared-browser.js';
	import ShieldIcon from '@lucide/svelte/icons/shield';
	import { onMount } from 'svelte';

	/** Each site's rule: Never, Ask first or Always. A site nobody decided about asks first. */
	let { feed, status }: { feed: SharedBrowserFeed; status: BrowserStatus } = $props();
	let draft = $state('');
	let error = $state<string>();
	let busy = $state(false);

	async function set(host: string, rule: Parameters<SharedBrowserFeed['setSite']>[1]): Promise<void> {
		busy = true;
		error = undefined;
		try { await feed.setSite(host, rule); } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); } finally { busy = false; }
	}
	async function add(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const host = draft.trim();
		if (!host) return;
		await set(host, 'ask');
		if (!error) draft = '';
	}
	/** Sites that hold sign-ins in the browser's lasting profile, with how many cookies. Names and counts only. */
	let signedIn = $state<Awaited<ReturnType<SharedBrowserFeed['signedIn']>>>();
	const rules = { ask: 'Ask me, then sign in', manual: 'I sign in', auto: 'Sign in on its own' };
	type Rule = keyof typeof rules;
	let adding = $state(false);
	let authenticator = $state(false);
	let saveError = $state<string>();
	async function update(change: Parameters<SharedBrowserFeed['client']['getBrowserSignedIn']>[0]) {
		busy = true;
		saveError = undefined;
		try {
			signedIn = await feed.client.getBrowserSignedIn(change);
			if (change?.action === 'save') adding = false;
		} catch { saveError = 'Could not save this change. Check the HTTPS address and any authenticator key.'; }
		finally { busy = false; }
	}
	function save(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
		event.preventDefault();
		const data = new FormData(event.currentTarget);
		event.currentTarget.reset();
		const field = (name: string) => String(data.get(name) ?? '');
		void update({ action: 'save', origin: field('origin'), username: field('username'), password: field('password'),
			rule: field('rule') as Rule, ...(data.has('authenticator') ? { authenticator: field('authenticator') } : {}) });
	}
	let clearing = $state<string>();
	let confirming = $state<string>();
	async function loadSignedIn(): Promise<void> {
		try { signedIn = await feed.signedIn(); } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
	}
	async function signOut(host: string): Promise<void> {
		clearing = host; error = undefined;
		try { await feed.clearSite(host); confirming = undefined; await loadSignedIn(); } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); } finally { clearing = undefined; }
	}
	onMount(() => { void loadSignedIn(); });
	// The list follows the browser: it is read again when the browser starts or a tab changes site.
	$effect(() => { status.running; status.tabs.map(tab => tab.host).join(); void loadSignedIn(); });
	const colour = (host: string): string => `hsl(${[...host].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 360, 7)} 55% 38%)`;
</script>

<div class="sites" data-testid="browser-sites">
	{#each status.sites as site (site.host)}
		<details class="srow">
			<summary>
				<span class="fav" style:background={colour(site.host)}>{site.host[0]?.toUpperCase()}</span>
				<span class="n"><b>{site.host}</b><small>{SITE_RULE_HINTS[site.rule]}</small></span>
				<span class="st">{SITE_RULE_LABELS[site.rule]}</span>
			</summary>
			<div class="sbody">
				<div class="seg" role="group" aria-label={`Rule for ${site.host}`}>
					{#each SITE_RULES as rule (rule)}
						<button aria-pressed={site.rule === rule} disabled={busy} onclick={() => void set(site.host, rule)}>{SITE_RULE_LABELS[rule]}</button>
					{/each}
				</div>
				<div class="line"><button class="btn" disabled={busy} onclick={() => void set(site.host, null)}>Forget this rule</button></div>
			</div>
		</details>
	{:else}
		<p class="empty">No site has a rule yet, so every site asks first.</p>
	{/each}
	<section class="signed" aria-label="Saved sign-ins">
		<h5>Saved sign-ins</h5>
		<p class="hint">Encrypted on this computer. Only the exact address can use a sign-in. Saving doesn’t allow agents onto a site.</p>
		{#each signedIn?.saved ?? [] as entry (entry.origin)}
			<details class="srow">
				<summary>
					<span class="fav" style:background={colour(entry.origin)}>{new URL(entry.origin).hostname[0]?.toUpperCase()}</span>
					<span class="n"><b>{entry.origin}</b><small>{rules[entry.rule]}{entry.authenticator ? ' · Authenticator saved' : ''}</small></span>
					<span class="st">Manage</span>
				</summary>
				<div class="sbody">
					<label>When signed out
						<select disabled={busy} value={entry.rule} onchange={event => void update({action: 'rule', origin: entry.origin, rule: event.currentTarget.value as Rule})}>
							{#each Object.entries(rules) as [value, label]}<option {value}>{label}</option>{/each}
						</select>
					</label>
					<b>Sign-in activity</b>
					{#each entry.history as item}
						<small>{new Date(item.at).toLocaleString()} · {item.taskId ?? 'Agent'} · {item.completed ? 'Submitted' : 'Interrupted'}</small>
					{:else}<small>No sign-ins yet.</small>{/each}
					<div class="line"><button class="btn danger" disabled={busy} onclick={() => void update({ action: 'forget', origin: entry.origin })}>Forget sign-in</button></div>
				</div>
			</details>
		{/each}
		<details class="srow" bind:open={adding} ontoggle={event => { if (!event.currentTarget.open) authenticator = false; }}>
			<summary><b class="add">+ Save a sign-in</b></summary>
			{#if adding}
				<form class="sadd" onsubmit={save} autocomplete="off">
					<label>Website address<input name="origin" type="url" placeholder="https://tessera.example" required /></label>
					<label>Username or email<input name="username" autocapitalize="off" spellcheck="false" required /></label>
					<label>Password<input name="password" type="password" autocomplete="new-password" required /></label>
					<label>When signed out
						<select name="rule">{#each Object.entries(rules) as [value, label]}<option {value}>{label}</option>{/each}</select>
					</label>
					<label class="line"><input type="checkbox" bind:checked={authenticator} />Save an authenticator key</label>
					{#if authenticator}
						<small class="warning">This puts both factors on one computer. Anyone who can read the key and vault can sign in without a phone.</small>
						<label>Authenticator key (Base32)<input name="authenticator" type="password" required autocomplete="new-password" /></label>
					{:else}<small>Kemiri will ask for a code if the site needs one.</small>{/if}
					<div class="line"><button class="btn solid" type="submit" disabled={busy}>Save</button></div>
				</form>
			{/if}
		</details>
		{#if saveError}<p class="error" role="alert">{saveError}</p>{/if}
	</section>
	<section class="signed" aria-label="Signed in" data-testid="browser-signed-in">
		<h5>Signed in</h5>
		<p class="hint">Sign-ins last in the browser's own profile on this backend, so the agent carries on signed in. Sign out and clear removes a site's cookies and saved page data, not saved passwords.</p>
		{#if signedIn && !signedIn.running}
			<p class="empty">The browser is not running. Its sign-ins are kept and show here once it starts.</p>
		{:else}
			{#each signedIn?.sites ?? [] as site (site.host)}
				<div class="sline">
					<span class="fav" style:background={colour(site.host)}>{site.host[0]?.toUpperCase()}</span>
					<span class="n"><b>{site.host}</b><small>{site.cookies} {site.cookies === 1 ? 'cookie' : 'cookies'}</small></span>
					{#if confirming === site.host}
						<button class="btn" disabled={clearing !== undefined} onclick={() => (confirming = undefined)}>Keep</button>
						<button class="btn danger" disabled={clearing !== undefined} onclick={() => void signOut(site.host)}>{clearing === site.host ? 'Clearing…' : 'Sign out and clear'}</button>
					{:else}
						<button class="btn" onclick={() => (confirming = site.host)}>Sign out and clear</button>
					{/if}
				</div>
			{:else}
				<p class="empty">No site holds a sign-in yet.</p>
			{/each}
		{/if}
	</section>
	<form class="sadd" onsubmit={add}>
		<label for="browser-site-add">Add a site</label>
		<div class="line">
			<input id="browser-site-add" bind:value={draft} placeholder="example.com" autocomplete="off" autocapitalize="off" spellcheck="false" />
			<button class="btn solid" type="submit" disabled={busy || !draft.trim()}>Ask first</button>
		</div>
		<small>A rule covers the site and everything under it. Change it after adding.</small>
	</form>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	<p class="sfoot"><ShieldIcon class="size-3.5 shrink-0" /><span>{SAME_USER_LIMIT}</span></p>
</div>

<style>
	.sites { display: flex; flex-direction: column; gap: 2px; padding: 4px 2px 0; font-size: 12.5px; overflow: auto; min-height: 0; flex: 1; }
	.srow { border-radius: 14px; }
	.srow[open] { background: var(--tone-surface); }
	.srow summary { list-style: none; display: flex; gap: 10px; align-items: center; padding: 9px 10px; cursor: pointer; border-radius: 14px; }
	.srow summary::-webkit-details-marker { display: none; }
	.srow summary:hover { background: var(--tone-surface); }
	.fav { width: 26px; height: 26px; border-radius: 8px; display: grid; place-items: center; font-weight: 700; font-size: 12px; color: #fff; flex: none; }
	.n { min-width: 0; flex: 1; }
	.n b { display: block; font-size: 13px; overflow: hidden; text-overflow: ellipsis; }
	.n small { color: var(--tone-fg-muted); font-size: 11.5px; }
	.st { font-size: 11.5px; color: var(--tone-fg-muted); white-space: nowrap; }
	.sbody { padding: 2px 12px 12px 46px; display: grid; gap: 10px; }
	.seg { display: inline-flex; gap: 2px; padding: 2px; border-radius: 14px; background: var(--tone-surface-2); justify-self: start; flex-wrap: wrap; }
	.seg button { border: 0; background: transparent; padding: 4px 11px; border-radius: 12px; font-size: 12px; color: var(--tone-fg-muted); white-space: nowrap; cursor: pointer; }
	.seg button[aria-pressed='true'] { background: var(--tone-bg); color: var(--tone-fg); box-shadow: 0 1px 2px rgb(0 0 0 / 0.12); }
	.line { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
	.btn { border: 0; background: transparent; color: var(--tone-primary); font-weight: 600; font-size: 12.5px; padding: 6px 12px; border-radius: 999px; cursor: pointer; margin-left: -6px; }
	.btn:hover:not(:disabled) { background: color-mix(in srgb, var(--tone-primary) 12%, transparent); }
	.btn.solid { background: var(--tone-primary); color: var(--tone-primary-fg); margin-left: 0; }
	.btn:disabled { opacity: 0.5; cursor: default; }
	.sadd { display: grid; gap: 6px; padding: 10px 12px 12px 12px; }
	.sadd label { color: var(--tone-fg-muted); font-size: 11.5px; }
	.sadd small { color: var(--tone-fg-muted); font-size: 11.5px; }
	.add { color: var(--tone-primary); }
	.signed label:not(.line) { display: grid; gap: 4px; min-width: 0; }
	.signed .sadd { gap: 11px; }
	.sadd .warning { color: var(--tone-danger); }
	.sadd input[type='checkbox'] { flex: none; accent-color: var(--tone-primary); }
	select, .sadd input { border: 0; border-radius: 10px; background: var(--tone-surface-2); color: var(--tone-fg); padding: 8px 10px; font: inherit; flex: 1; min-width: 0; }
	.signed { display: grid; gap: 2px; padding: 8px 2px 4px; }
	.signed h5 { margin: 0; padding: 0 10px; font-size: 12px; color: var(--tone-fg-muted); font-weight: 600; }
	.hint { margin: 0; padding: 2px 10px 6px; color: var(--tone-fg-muted); font-size: 11.5px; }
	.sline { display: flex; gap: 10px; align-items: center; padding: 6px 10px; border-radius: 14px; flex-wrap: wrap; }
	.sline:hover { background: var(--tone-surface); }
	.btn.danger { color: var(--tone-danger); }
	.empty { color: var(--tone-fg-muted); padding: 10px; margin: 0; }
	.error { color: var(--tone-danger); padding: 0 12px; margin: 0; }
	.sfoot { margin: auto 0 0; padding: 10px; color: var(--tone-fg-muted); font-size: 11.5px; display: flex; gap: 6px; align-items: flex-start; }
</style>
