<script lang="ts">
	import type { BrowserPage } from '@kemiri/protocol';
	import { webAddress, type Navigate } from '#lib/browser-navigation.js';
	import { tick } from 'svelte';
	import Back from '@lucide/svelte/icons/arrow-left';
	import Forward from '@lucide/svelte/icons/arrow-right';
	import Reload from '@lucide/svelte/icons/rotate-cw';
	import Cancel from '@lucide/svelte/icons/x';
	import Lock from '@lucide/svelte/icons/lock';
	import Warning from '@lucide/svelte/icons/triangle-alert';
	import Info from '@lucide/svelte/icons/info';
	import More from '@lucide/svelte/icons/ellipsis';

	let { page, url, mine, privatePath, short, narrow, navigate, details, menu, all, count, editing = $bindable(false) }: {
		page: BrowserPage; url: string; mine: boolean; privatePath: boolean; short: boolean; narrow: boolean;
		navigate: Navigate; details: () => void; menu: () => void; all: () => void; count: number; editing?: boolean;
	} = $props();
	const site = $derived(webAddress(page.origin));
	const loading = $derived(page.load === 'loading');
	const Icon = $derived(page.security === 'secure' ? Lock : page.security === 'insecure' ? Warning : Info);
	let draft = $state('');
	let error = $state(false);
	let input = $state<HTMLInputElement>();
	let wasDriving = false;
	$effect(() => { if (!mine && wasDriving) cancel(); wasDriving = mine; });
	function cancel() { editing = error = false; draft = ''; input?.blur(); }
	export function edit(blank = false) {
		draft = blank ? '' : url;
		editing = true;
		input?.focus();
		void tick().then(() => input?.select());
	}
	function go() {
		const address = webAddress(draft);
		if (!address) { error = true; return; }
		cancel(); navigate('go', undefined, address.href);
	}
</script>
<form class="address" onsubmit={event => { event.preventDefault(); if (mine) go(); }}>
	{#if !editing}
		{#if short}<button type="button" class="br-icon" aria-label="All tabs" title="All tabs" onclick={all}><b class="br-count">{count}</b></button>{/if}
		<button type="button" class="br-icon" disabled={!mine || !page.canBack} title={mine ? 'Back' : 'Take over to browse'} aria-label="Back" onclick={() => navigate('back')}><Back/></button>
		{#if !short && !narrow}<button type="button" class="br-icon" disabled={!mine || !page.canForward} title="Forward" aria-label="Forward" onclick={() => navigate('forward')}><Forward/></button>{/if}
		{#if !short}<button type="button" class="br-icon" disabled={!mine} title={loading ? 'Cancel loading' : 'Reload'} aria-label={loading ? 'Cancel loading' : 'Reload'} onclick={() => navigate(loading ? 'cancel' : 'reload')}>{#if loading}<Cancel/>{:else}<Reload/>{/if}</button>{/if}
	{/if}
	<div class="field" class:editing>
		{#if !editing}
			<button class="br-icon" type="button" aria-label="Site details" title={page.security === 'insecure' ? 'Not secure' : 'Site details'} onclick={details}><Icon size={15}/></button>
			<div class="display" dir="ltr"><bdi>{site?.protocol === 'http:' ? 'http://' : ''}{site?.host || (mine ? 'Enter address' : 'New tab')}</bdi><span>{privatePath ? ' · Private path' : url.startsWith(page.origin) ? url.slice(page.origin.length).replace(/^\/$/, '') : ''}</span></div>
		{/if}
		<input bind:this={input} aria-label="Address" title={mine ? 'Address' : 'Take over to browse'} readonly={!mine} bind:value={draft} dir="ltr" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="url" enterkeyhint="go" onfocus={() => { if (!editing) edit(); }} oninput={() => error = false} onblur={cancel} onkeydown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); } }}/>
	</div>
	{#if editing}<button type="button" class="br-btn" onpointerdown={e => e.preventDefault()} onclick={cancel}>Cancel</button>
	{:else if short}<button type="button" class="br-icon" title="More" aria-label="More" onclick={menu}><More/></button>{/if}
</form>
{#if error}<p role="alert">Enter an HTTP or HTTPS address without credentials.</p>
{:else if loading}<p role="status">Loading {page.pendingHost || site?.host || 'page'}…</p>{/if}
<style>
	.address { display:flex; align-items:center; flex:none; height:var(--address-height); padding:0 4px; border-bottom:1px solid var(--tone-border); }
	.field { flex:1; position:relative; display:flex; min-width:0; align-items:center; border-radius:10px; height:calc(var(--address-height) - 10px); background:var(--tone-surface); }
	.field.editing { outline:2px solid var(--tone-primary); }
	.display { min-width:0; flex:1; display:flex; padding-right:8px; color:var(--tone-fg-muted); }
	bdi, span, p { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
	bdi { color:var(--tone-fg); font-weight:600; flex-shrink:0; max-width:100%; }
	input { position:absolute; inset:0 0 0 var(--target); width:calc(100% - var(--target)); background:transparent; min-width:0; outline:none; font-size:16px; }
	.editing input { inset:0; width:100%; padding:0 10px; }
	p { padding:2px 12px; position:relative; flex:none; color:var(--tone-fg-muted); }
	p[role=alert] { color:var(--tone-danger); }
	p[role=status]::before { content:''; position:absolute; top:0; left:0; width:35%; height:2px; background:var(--tone-primary); }
	@media(prefers-reduced-motion:no-preference){p[role=status]::before{animation:loading 1s linear infinite alternate}}
	@keyframes loading { to { transform:translateX(185%); } }
</style>
