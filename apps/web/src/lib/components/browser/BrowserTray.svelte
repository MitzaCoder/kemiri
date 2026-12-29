<script lang="ts">
	import type { BrowserTab } from '@kemiri/protocol';
	import type { SharedBrowserFeed } from '#lib/shared-browser.svelte.js';
	import type { ProjectBoard } from '#lib/board.svelte.js';
	import { untrack } from 'svelte';
	import BrowserStandIn from './BrowserStandIn.svelte';
	let { feed, board, tab, mine, downloads, restore, report }: {
		feed: SharedBrowserFeed; board?: ProjectBoard; tab: BrowserTab; mine: boolean; downloads: boolean;
		restore: () => void; report: (cause: unknown) => void;
	} = $props();
	let prompt = $state<BrowserStandIn>();
	export function cancel() { if (!prompt) return false; prompt.cancel(); return true; }
	const documentAddress = $derived(`${tab.page?.pageId}:${feed.page?.url ?? tab.page?.origin}`);
	let hiddenTransfers = $state<string[]>([]);
	const files = $derived(mine ? (tab.downloads ?? []).filter(file => downloads || !hiddenTransfers.includes(file.id)) : []);
	// The initial notice belongs to the page. Unclaimed files stay in Downloads.
	let lastAddress: string | undefined;
	$effect(() => {
		if (lastAddress !== undefined && lastAddress !== documentAddress) hiddenTransfers = untrack(() => tab.downloads?.map(file => file.id) ?? []);
		lastAddress = documentAddress;
	});
	const standIn = $derived(mine && !downloads ? tab.standIn : undefined);
	const standInId = $derived(standIn?.id);
	$effect(() => {
		if (standInId === undefined) return;
		return () => { if (!untrack(() => standInId)) queueMicrotask(restore); };
	});
	const obstacle = $derived(tab.obstacle);
	const question = $derived(tab.ask ? board?.board?.questions.find(row => row.id === tab.ask!.questionId && row.status === 'open') : undefined);
	let busy = $state(false), answering = $state(false);
	let answerError = $state<string>();
	const titles = { approve: 'Sign in?', manual: 'Sign in by hand', private: 'Signing in privately…', code: 'Enter the six-digit code', remember: 'Remember this sign-in?' };
	async function reply(action: 'approve' | 'code' | 'remember' | 'cancel', value?: string) {
		if (!tab.signIn || busy) return;
		const { origin, token } = tab.signIn;
		busy = true;
		answerError = undefined;
		try { await feed.client.getBrowserSignedIn({ origin, token, action, ...(value ? { code: value } : {}) }); }
		catch { answerError = 'Could not answer this sign-in request.'; }
		finally { busy = false; }
	}
	async function answer(option: string): Promise<void> {
		if (!question || !board || answering) return;
		answering = true;
		answerError = undefined;
		try { await board.answer(question.id, question.revision, option); }
		catch (error) { answerError = error instanceof Error ? error.message : String(error); }
		finally { answering = false; }
	}

	async function saveDownload(id: string, name: string): Promise<void> {
		try {
			const file = await feed.client.takeBrowserDownload(tab.tabId, id);
			if (file.data === undefined) return;
			const bytes = Uint8Array.from(atob(file.data), char => char.charCodeAt(0));
			const url = URL.createObjectURL(new Blob([bytes]));
			const link = document.createElement('a');
			link.href = url; link.download = name || file.name;
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 10_000);
		} catch (error) { report(error); }
	}
	const dropDownload = (id: string) => void feed.client.takeBrowserDownload(tab.tabId, id, true).catch(report);
	const size = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n/1024)} KB` : `${(n/1048576).toFixed(1)} MB`;
</script>
{#if downloads || standIn || tab.signIn || tab.ask || files.length || (obstacle && obstacle.kind !== 'never')}
	<section aria-label="Page controls" class:downloads>
		<div class="tray">
			{#if downloads}<h3>Downloads</h3>
			{:else if standIn}
				{#key standIn.id}<BrowserStandIn bind:this={prompt} {feed} {tab} {standIn}/>{/key}
			{:else if tab.signIn}
				{@const phase = tab.signIn.phase}
				<h4><span class="orb wait"></span>{titles[phase]}</h4>
				<b class="origin">{tab.signIn.origin}</b>
				{#if phase === 'remember'}
					<p>Save it encrypted on this computer and ask before using it again?</p>
				{:else}
					<p>The agent is paused and can’t see the page.</p>
				{/if}
				{#if phase === 'code'}
					<form class="row" onsubmit={event => { event.preventDefault(); const value = String(new FormData(event.currentTarget).get("code")); event.currentTarget.reset(); void reply('code', value); }}>
						<input name="code" type="password" aria-label="Six-digit code" pattern={"[0-9]{6}"} maxlength="6" required inputmode="numeric" autocomplete="one-time-code" placeholder="······" />
						<button class="br-btn primary" disabled={busy}>Continue</button>
					</form>
				{/if}
				<div class="row">
					<button class="br-btn" disabled={busy} onclick={() => void reply('cancel')}>{phase === 'remember' ? 'Not now' : phase === 'private' || phase === 'code' ? 'Cancel and close tab' : 'Cancel'}</button>
					{#if phase === 'approve' || phase === 'remember'}
						<button class="br-btn primary" disabled={busy} onclick={() => void reply(phase)}>{phase === 'remember' ? 'Save' : 'Sign in'}</button>
					{/if}
				</div>
			{:else if tab.ask}
				<h3>Allow {tab.ask.host}?</h3>
				<p>{tab.label} wants to open this site. Allow only sites trusted for this work.</p>
				{#if question}
					{#each tab.ask.options as option}
						<button class="br-btn" disabled={answering} onclick={() => answer(option)}>{option}</button>
					{/each}
				{:else}The question is in the answers.{/if}
			{:else if obstacle?.kind === 'verification'}Site check · {obstacle.host} needs a person. The agent can’t continue.
			{:else if obstacle?.kind === 'rateLimit'}Too many requests · {obstacle.host}
			{:else if obstacle?.kind === 'refused'}Access refused · {obstacle.host}
			{/if}
			{#if answerError}<p role="alert">{answerError}</p>{/if}
			{#if !standIn}
				{#each files as file (file.id)}
					<div class="row" data-testid="browser-download">
						<span>{file.name} · {size(file.received)}{file.total ? ` / ${size(file.total)}` : ''}</span>
						<span role="status">{file.state === 'failed' ? file.reason === 'tooLarge' ? 'Too large · 16 MB limit' : 'Failed' : file.state === 'ready' ? 'Ready' : 'Downloading…'}</span>
						{#if file.state === 'ready'}<button class="br-btn primary" onclick={() => saveDownload(file.id,file.name)}>Save</button>{/if}
						<button class="br-btn" onclick={() => dropDownload(file.id)}>{file.state === 'ready' ? 'Discard' : file.state === 'failed' ? 'Dismiss' : 'Cancel'}</button>
					</div>
				{:else}{#if downloads}No downloads.{/if}{/each}
			{/if}
		</div>
	</section>
{/if}
<style>
	section { flex:none; overflow:auto; max-height:50%; border-top:1px solid var(--tone-border); background:var(--tone-surface); padding:12px }
	section.downloads { flex:1; max-height:none }
	.tray { max-width:480px; margin:auto; display:grid; grid-template-columns:minmax(0,1fr); gap:8px; overflow-wrap:anywhere }
	.tray .br-btn { white-space:normal; height:auto; min-height:var(--target) }
	.row { display:flex; flex-wrap:wrap; gap:8px; align-items:center }
	input { padding:8px; font-size:16px; background:var(--tone-bg); border-radius:10px }
</style>
