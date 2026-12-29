<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { BROWSER_FILE_BYTES, type BrowserStandIn, type BrowserTab } from '@kemiri/protocol';
	import type { SharedBrowserFeed } from '#lib/shared-browser.svelte.js';

	/**
	 * The page's own pop-ups the picture does not show, drawn here instead: a page dialog, a file chooser, a drop-down, a
	 * date, time or colour picker, a suggestion list and a site's sign-in prompt. Everything the page said is drawn as text.
	 */
	let { feed, tab, standIn }: { feed: SharedBrowserFeed; tab: BrowserTab; standIn: BrowserStandIn } = $props();

	let busy = $state(false);
	let error = $state<string>();
	let promptText = $state('');
	let pickerValue = $state('');
	let username = $state('');
	let password = $state('');
	

	let panel = $state<HTMLDivElement>();
	let files = $state<File[]>([]);
	const id = $derived(standIn.id);
	$effect(() => {
		id;
		const current = untrack(() => standIn);
		error = undefined; username = ''; password = ''; files = [];
		promptText = current.kind === 'dialog' ? (current.defaultPrompt ?? '') : '';
		pickerValue = current.kind === 'picker' ? current.value : '';
		void tick().then(() => {
			if (current.kind === 'datalist') return; // Keep typing into the field while suggestions change.
			const defaultAction = current.kind === 'dialog' && current.dialogType !== 'beforeunload' ? 'input,.solid' : 'input,button:enabled';
			const first = panel?.querySelector<HTMLElement>('[aria-selected=true]:enabled') ?? panel?.querySelector<HTMLElement>(defaultAction);
			first?.focus();
			if (current.kind === 'dialog' && first instanceof HTMLInputElement) first.select();
		});
		function suggestions(event: KeyboardEvent) {
			if (current.kind !== 'datalist' || event.isComposing || !(event.target instanceof HTMLElement) || !event.target.matches('.keys')) return;
			if (event.key === 'Escape') cancel();
			else if (event.key === 'ArrowDown') panel?.querySelector<HTMLButtonElement>('[role=option]')?.focus();
			else return;
			event.preventDefault(); event.stopPropagation();
		}
		function outside(event: PointerEvent) {
			if (event.target instanceof Node && !panel?.contains(event.target) && (current.kind === 'select' || current.kind === 'datalist')) cancel();
		}
		document.addEventListener('pointerdown', outside, true);
		document.addEventListener('keydown', suggestions, true);
		return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', suggestions, true); };
	});

	export function cancel() {
		if (standIn.kind === 'dialog') void answerDialog(standIn.dialogType === 'alert');
		else if (standIn.kind === 'file') void run(() => feed.client.uploadBrowserFiles(tab.tabId, standIn.id));
		else if (standIn.kind === 'auth') void signIn(true);
		else void choose(undefined);
	}
	function setPicker() {
		const input = panel?.querySelector('input');
		if (input && !input.validity.valid) { error = input.validationMessage; return; }
		void choose(pickerValue);
	}
	let prefix = '', lastKey = 0;
	function keyboard(e: KeyboardEvent) {
		if (e.isComposing || !panel) return;
		const options = [...panel.querySelectorAll<HTMLButtonElement>('[role=option]:enabled')];
		const index = options.indexOf(e.target as HTMLButtonElement);
		if (e.key === 'Escape') cancel();
		else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
			if (standIn.kind === 'dialog') void answerDialog(standIn.dialogType !== 'beforeunload');
			else if (standIn.kind === 'auth' && username) void signIn(false);
			else if (standIn.kind === 'picker') setPicker();
			else return;
		} else if (index >= 0) {
			const target = { Home:0, End:options.length-1, ArrowUp:Math.max(0,index-1), ArrowDown:Math.min(options.length-1,index+1) }[e.key];
			if (target !== undefined) options[target]?.focus();
			else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey) {
				prefix = (e.timeStamp - lastKey < 600 ? prefix : '') + e.key.toLowerCase(); lastKey = e.timeStamp;
				options.find(o => o.textContent?.trim().toLowerCase().startsWith(prefix))?.focus();
			} else return;
		} else return;
		e.preventDefault(); e.stopPropagation();
	}

	async function run(action: () => Promise<unknown>): Promise<void> {
		if (busy) return;
		busy = true; error = undefined;
		try { await action(); } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); } finally { busy = false; }
	}
	const answerDialog = (accept: boolean) => run(() => feed.client.answerBrowserDialog(tab.tabId, standIn.id, accept, accept && standIn.kind === 'dialog' && standIn.dialogType === 'prompt' ? promptText : undefined));
	const choose = (value: string | undefined) => run(() => feed.client.answerBrowserStandIn(tab.tabId, standIn.id, value));
	const signIn = (cancel: boolean) => run(() => feed.client.answerBrowserAuth(tab.tabId, standIn.id, cancel ? undefined : { username, password }));

	function toBase64(file: File): Promise<string> {
		return new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onerror = () => reject(new Error('That file could not be read'));
			reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
			reader.readAsDataURL(file);
		});
	}
	function upload(): Promise<void> {
		return run(async () => {
			if (files.length > (standIn.kind === 'file' && standIn.multiple ? 20 : 1)) throw new Error('Too many files.');
			if (files.length === 0) return;
			const total = files.reduce((sum, file) => sum + file.size, 0);
			if (total > BROWSER_FILE_BYTES) throw new Error(`That is ${(total / 1_048_576).toFixed(1)} MB. The most that can be sent to the browser is ${BROWSER_FILE_BYTES / 1_048_576} MB at a time.`);
			await feed.client.uploadBrowserFiles(tab.tabId, standIn.id, await Promise.all(files.map(async file => ({ name: file.name, data: await toBase64(file) }))));
		});
	}
	const dialogTitle = { alert: 'This page says', confirm: 'This page asks', prompt: 'This page asks', beforeunload: 'Leave this page?' } as const;
	const groups = $derived(standIn.kind === 'select' ? standIn.options : []);
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div bind:this={panel} onkeydown={keyboard} class="standin" data-testid="browser-standin" data-kind={standIn.kind} role={standIn.kind === 'datalist' ? 'listbox' : 'dialog'} aria-label="The page is asking">
	{#if standIn.kind === 'dialog'}
		<h4>{standIn.origin || dialogTitle[standIn.dialogType]}</h4>
		<p class="msg">{standIn.message || (standIn.dialogType === 'beforeunload' ? 'Changes you made may not be saved.' : '')}</p>
		{#if standIn.dialogType === 'prompt'}
			<!-- svelte-ignore a11y_autofocus -->
			<input class="field" bind:value={promptText} aria-label="Your answer" />
		{/if}
		<div class="row">
			{#if standIn.dialogType !== 'alert'}<button class="btn quiet" disabled={busy} onclick={() => void answerDialog(false)}>{standIn.dialogType === 'beforeunload' ? 'Stay' : 'Cancel'}</button>{/if}
			<button class="btn solid" disabled={busy} onclick={() => void answerDialog(true)}>{standIn.dialogType === 'beforeunload' ? 'Leave' : 'OK'}</button>
		</div>
	{:else if standIn.kind === 'file'}
		<h4>Choose files · {standIn.multiple ? 'Up to 20 files' : 'One file'}, 16 MB total</h4>
		<p class="msg">Choose from this device. {standIn.multiple ? 'They are' : 'It is'} sent to the browser and removed when you hand the page back.</p>
		<input class="field" type="file" multiple={standIn.multiple} onchange={e => files = [...(e.currentTarget.files ?? [])]} aria-label="Choose from this device" />
		{#each files as file}<span>{file.name} · {file.size.toLocaleString()} bytes</span>{/each}
		<div class="row">
			<button class="btn quiet" disabled={busy} onclick={() => void run(() => feed.client.uploadBrowserFiles(tab.tabId, standIn.id))}>Cancel</button>
			<button class="btn solid" disabled={busy || !files.length} onclick={() => void upload()}>Upload</button>
		</div>
	{:else if standIn.kind === 'select'}
		<h4>{standIn.label?.split(groups[0]?.label || '\0')[0]?.trim() || 'Choose one'}</h4>
		<div class="options" role="listbox" aria-label={standIn.label || 'Options'}>
			{#each groups as option, index (index)}
				{#if option.group && option.group !== groups[index - 1]?.group}<span class="group">{option.group}</span>{/if}
				<button role="option" aria-selected={String(index) === standIn.selected} class="opt" class:on={String(index) === standIn.selected} disabled={busy || option.disabled} onclick={() => void choose(option.value)}>{option.label || '(empty)'}{#if String(index) === standIn.selected}<span aria-hidden="true">✓</span>{/if}</button>
			{/each}
		</div>
		<div class="row"><button class="btn quiet" disabled={busy} onclick={() => void choose(undefined)}>Cancel</button></div>
	{:else if standIn.kind === 'picker'}
		<h4>{standIn.label || (standIn.input === 'color' ? 'Choose a colour' : 'Choose a value')}</h4>
		<input class="field" type={standIn.input} bind:value={pickerValue} min={standIn.min} max={standIn.max} step={standIn.step} aria-label={standIn.label || standIn.input} />
		<div class="row">
			<button class="btn quiet" disabled={busy} onclick={() => void choose(undefined)}>Cancel</button>
			<button class="btn quiet" disabled={busy} onclick={() => void choose('')}>Clear</button>
			<button class="btn solid" disabled={busy} onclick={setPicker}>Set</button>
		</div>
	{:else if standIn.kind === 'datalist'}
		<div class="options suggest">
			{#each standIn.options as option (option.value)}
				<button role="option" aria-selected="false" class="opt" disabled={busy} onpointerdown={event => event.preventDefault()} onclick={() => void choose(option.value)}>{option.value}{#if option.label}<small>{option.label}</small>{/if}</button>
			{/each}
		</div>
	{:else if standIn.kind === 'auth'}
		<h4>{standIn.proxy ? 'A proxy asks you to sign in' : 'This site asks you to sign in'}</h4>
		<p class="msg">{standIn.origin}{#if standIn.realm} · {standIn.realm}{/if}. What you type goes to that address only and is not kept.</p>
		<!-- svelte-ignore a11y_autofocus -->
		<input class="field" bind:value={username} placeholder="User name" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="User name" />
		<input class="field" type="password" bind:value={password} placeholder="Password" autocomplete="off" aria-label="Password" />
		<div class="row">
			<button class="btn quiet" disabled={busy} onclick={() => void signIn(true)}>Cancel</button>
			<button class="btn solid" disabled={busy || !username} onclick={() => void signIn(false)}>Sign in</button>
		</div>
	{/if}
	{#if error}<p class="error" role="alert">{error}</p>{/if}
</div>

<style>
	.standin { display: grid; gap: 8px; padding: 14px; border-radius: 20px; background: color-mix(in srgb, var(--tone-bg) 92%, transparent); -webkit-backdrop-filter: blur(16px) saturate(1.5); backdrop-filter: blur(16px) saturate(1.5); border: 1px solid var(--tone-border); box-shadow: 0 10px 30px -10px rgb(0 0 0 / 0.35); color: var(--tone-fg); font-size: 12.5px; max-height: 100%; overflow: auto; min-width: 0; }
	h4 { margin: 0; font-size: 13.5px; }
	.msg { margin: 0; color: var(--tone-fg-muted); white-space: pre-wrap; overflow-wrap: anywhere; }
	.field { border: 0; border-radius: 10px; background: var(--tone-surface-2); color: var(--tone-fg); padding: 8px 10px; font-size:16px; min-width: 0; width: 100%; box-sizing: border-box; }
	.row { display: flex; gap: 4px; justify-content: flex-end; flex-wrap: wrap; }
	.options { display: grid; gap: 2px; max-height: 240px; overflow: auto; }
	.options.suggest { max-height: 150px; }
	.group { padding: 6px 10px 2px; color: var(--tone-fg-muted); font-size: 11px; font-weight: 600; }
	.opt { min-height:max(40px,var(--target,36px)); align-items:center; border: 0; background: transparent; text-align: left; padding: 7px 10px; border-radius: 10px; color: var(--tone-fg); font: inherit; cursor: pointer; display: flex; justify-content: space-between; gap: 8px; }
	.opt small { color: var(--tone-fg-muted); }
	.opt:hover:not(:disabled) { background: var(--tone-surface); }
	.opt.on { background: color-mix(in srgb, var(--tone-primary) 14%, transparent); font-weight: 600; }
	.opt:disabled { opacity: 0.45; cursor: default; }
	.btn { border: 0; background: transparent; color: var(--tone-primary); font-weight: 600; font-size: 12.5px; padding: 6px 12px; border-radius: 999px; white-space: nowrap; cursor: pointer; }
	.btn:hover:not(:disabled) { background: color-mix(in srgb, var(--tone-primary) 12%, transparent); }
	.btn.solid { background: var(--tone-primary); color: var(--tone-primary-fg); }
	.btn.solid:hover:not(:disabled) { filter: brightness(1.08); background: var(--tone-primary); }
	.btn.quiet { color: var(--tone-fg-muted); font-weight: 500; }
	.btn:disabled { opacity: 0.5; cursor: default; }
	.error { margin: 0; color: var(--tone-danger); }
	:global(.tray) .standin { background:transparent; padding:0; border:0; box-shadow:none; border-radius:0; font-size:14px; grid-template-columns:minmax(0,1fr) }
	:global(.tray) .btn { min-height:var(--target); font-size:inherit }
</style>
