<script lang="ts">
	import type { BrowserWatchState } from '@kemiri/client';
	import type { BrowserTab } from '@kemiri/protocol';
	import type { ProjectBoard } from '#lib/board.svelte.js';
	import type { SharedBrowserFeed } from '#lib/shared-browser.svelte.js';
	import { pictureAge, pillFor, ringFor } from '#lib/shared-browser.js';
	import GlobeIcon from '@lucide/svelte/icons/globe';

	/**
	 * One tab's live page: JPEG pictures from the backend drawn on a canvas, a ring that says who is driving, and one pill
	 * at the bottom for every state. Watching only: input comes in the take-over stage.
	 */
	let { feed, tab, board, maxWidth, compact = false, active = true }: {
		feed: SharedBrowserFeed;
		tab: BrowserTab;
		board?: ProjectBoard;
		/** The widest picture to ask for; by default the view's own width in device pixels, at most the page's 1024. */
		maxWidth?: number;
		/** A small picture for a chat card: no pill, no ring. */
		compact?: boolean;
		/** Watch only while true (a card scrolled out of view lets go of its stream). */
		active?: boolean;
	} = $props();

	let canvas = $state<HTMLCanvasElement>();
	let width = $state(0);
	/**
	 * Ask for what the view can show, so a narrow panel or a phone is not sent more than it draws, and ask again when the
	 * view grows into a wider step (the panel expanded), so the picture is sharp and not stretched.
	 */
	const STEPS = [320, 480, 640, 800, 1024];
	const wanted = $derived(maxWidth ?? (STEPS.find(step => step >= (width || 640) * Math.min(globalThis.devicePixelRatio || 1, 2)) ?? 1024));
	let watch = $state<BrowserWatchState>({ status: 'attaching' });
	let drawn = $state(false);
	let answering = $state(false);
	let answerError = $state<string>();
	/** Never, Allow this time, Always: the server sends them as once, always, never. */
	const askOrder = (options: readonly string[]) => [options[2], options[0], options[1]].filter((option): option is string => option !== undefined);
	const pill = $derived(pillFor(tab));
	/** In a narrow view the question does not fit on the picture: it sits under it instead. */
	const docked = $derived(pill.kind === 'ask' && width > 0 && width < 480);
	const ring = $derived(ringFor(tab));
	const question = $derived(tab.ask ? board?.board?.questions.find(row => row.id === tab.ask!.questionId && row.status === 'open') : undefined);

	$effect(() => {
		const element = canvas;
		const tabId = tab.tabId;
		const askFor = wanted;
		if (!element || !active || !tab.loaded) return;
		const context = element.getContext('2d');
		if (!context) return;
		const session = feed.client.watchBrowserTab(tabId, {
			maxWidth: askFor,
			onPicture: async picture => {
				const bitmap = await createImageBitmap(new Blob([picture.jpeg as BlobPart], { type: 'image/jpeg' }));
				if (element.width !== bitmap.width || element.height !== bitmap.height) { element.width = bitmap.width; element.height = bitmap.height; }
				context.drawImage(bitmap, 0, 0);
				bitmap.close();
				drawn = true;
				feed.meter.add(pictureAge(picture.capturedAt, Date.now()));
			}
		});
		watch = session.state;
		const off = session.onState(state => { watch = state; });
		return () => { off(); void session.stop(); };
	});

	async function answer(option: string): Promise<void> {
		if (!question || !board || answering) return;
		answering = true;
		answerError = undefined;
		try { await board.answer(question.id, question.revision, option); }
		catch (error) { answerError = error instanceof Error ? error.message : String(error); }
		finally { answering = false; }
	}

	async function stop(resume = false): Promise<void> {
		try { await feed.stop(tab.tabId, resume); } catch (error) { answerError = error instanceof Error ? error.message : String(error); }
	}

	const waitingText = $derived(
		!tab.loaded ? 'This tab is not open right now. It opens again when the agent uses it.'
			: watch.status === 'failed' ? (watch.error ?? 'The picture is not available.')
			: watch.status === 'reconnecting' ? 'Reconnecting to the browser…'
			: 'Connecting to the browser…'
	);
</script>

<div class="wrap">
<div class="view" bind:clientWidth={width} class:compact data-ring={compact ? 'none' : ring} data-testid="browser-view" data-tab={tab.tabId}>
	<canvas bind:this={canvas} class="picture" class:drawn aria-label={`Live view of ${tab.host || 'a blank page'}`}></canvas>
	{#if !drawn}
		<div class="waiting" role="status">
			<GlobeIcon class="size-5" />
			<span>{waitingText}</span>
		</div>
	{/if}
	{#if !compact && !docked}
		{@render pillBody()}
	{/if}
</div>
{#if !compact && docked}{@render pillBody()}{/if}
</div>

{#snippet pillBody()}
		<div class="pill" class:docked data-kind={pill.kind} role="status" aria-live="polite">
			{#if pill.kind === 'ask'}
				<h4><span class="orb wait"></span>{pill.title}</h4>
				<p>
					{tab.label} wants to open this site. Nobody has decided about it yet. A page can try to steer an agent, so allow only sites you trust for this work.
				</p>
				<div class="row">
					{#if question && tab.ask}
						{#each askOrder(tab.ask.options) as option, index (option)}
							<button class="btn" class:solid={index === 1} class:quiet={index === 0} disabled={answering} onclick={() => void answer(option)}>
								{option}
							</button>
						{/each}
					{:else}
						<span class="muted">The question is in the answers.</span>
					{/if}
				</div>
				{#if answerError}<p class="error" role="alert">{answerError}</p>{/if}
			{:else}
				<span class="orb" class:live={pill.orb === 'live'} class:you={pill.orb === 'stopped' || pill.orb === 'idle'}></span>
				<span class="t">{pill.title}{#if pill.detail} <em>· {pill.detail}</em>{/if}</span>
				{#if pill.kind === 'work'}
					<button class="btn" onclick={() => void stop()}>Stop</button>
				{:else if pill.kind === 'stopped'}
					<button class="btn solid" onclick={() => void stop(true)}>Let it carry on</button>
				{/if}
			{/if}
		</div>
{/snippet}

<style>
	.wrap { width: 100%; display: flex; flex-direction: column; gap: 8px; }
	.view { position: relative; width: 100%; aspect-ratio: 1280 / 800; border-radius: 14px; overflow: hidden; background: var(--chat-surface-2); isolation: isolate; box-shadow: 0 0 0 1px var(--tone-border); transition: box-shadow 0.5s; font-size: 12.5px; }
	.view.compact { border-radius: 9px; }
	.picture { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: #fff; opacity: 0; transition: opacity 0.2s; }
	.picture.drawn { opacity: 1; }
	.waiting { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 6px; padding: 12px; text-align: center; color: var(--chat-fg-muted); font-size: 11.5px; }
	@property --a { syntax: '<angle>'; inherits: false; initial-value: 0deg; }
	.view::before { content: ''; position: absolute; inset: 0; border-radius: inherit; padding: 2px; z-index: 5; pointer-events: none; opacity: 0; transition: opacity 0.5s; background: conic-gradient(from var(--a), #22d3ee, #6366f1, #d946ef, #fb923c, #22d3ee); -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0); mask-composite: exclude; animation: turn 9s linear infinite; }
	@keyframes turn { to { --a: 360deg; } }
	.view[data-ring='agent'] { box-shadow: 0 0 0 1px transparent, 0 0 34px -8px rgb(99 102 241 / 0.5); }
	.view[data-ring='agent']::before { opacity: 0.95; }
	.view[data-ring='wait'] { box-shadow: 0 0 0 2px color-mix(in srgb, var(--tone-warning) 70%, transparent), 0 0 30px -8px color-mix(in srgb, var(--tone-warning) 60%, transparent); }
	.view[data-ring='stopped'] { box-shadow: 0 0 0 1px var(--tone-border-strong); }
	.pill { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); z-index: 7; display: flex; align-items: center; gap: 9px; padding: 6px 6px 6px 13px; border-radius: 22px; max-width: calc(100% - 20px); background: color-mix(in srgb, var(--tone-bg) 80%, transparent); -webkit-backdrop-filter: blur(16px) saturate(1.5); backdrop-filter: blur(16px) saturate(1.5); border: 1px solid var(--tone-border); box-shadow: 0 10px 30px -10px rgb(0 0 0 / 0.35); color: var(--tone-fg); white-space: nowrap; }
	.pill .t { overflow: hidden; text-overflow: ellipsis; min-width: 0; padding: 5px 0; }
	.pill .t em { font-style: normal; color: var(--tone-fg-muted); }
	.pill[data-kind='ask'] { flex-direction: column; align-items: stretch; gap: 8px; padding: 14px; border-radius: 20px; white-space: normal; width: min(330px, calc(100% - 20px)); }
	.pill h4 { margin: 0; font-size: 13.5px; display: flex; gap: 8px; align-items: center; }
	.pill p { margin: 0; color: var(--tone-fg-muted); font-size: 12.5px; }
	.pill p.error { color: var(--tone-danger); }
	.pill .row { display: flex; gap: 4px; justify-content: flex-end; flex-wrap: wrap; }
	.pill.docked[data-kind='ask'] { position: static; transform: none; width: auto; max-width: none; box-shadow: none; background: var(--tone-surface); -webkit-backdrop-filter: none; backdrop-filter: none; }
	.pill .muted { color: var(--tone-fg-muted); }
	.btn { border: 0; background: transparent; color: var(--tone-primary); font-weight: 600; font-size: 12.5px; padding: 6px 12px; border-radius: 999px; white-space: nowrap; cursor: pointer; }
	.btn:hover:not(:disabled) { background: color-mix(in srgb, var(--tone-primary) 12%, transparent); }
	.btn.solid { background: var(--tone-primary); color: var(--tone-primary-fg); }
	.btn.solid:hover:not(:disabled) { filter: brightness(1.08); background: var(--tone-primary); }
	.btn.quiet { color: var(--tone-fg-muted); font-weight: 500; }
	.btn:disabled { opacity: 0.5; cursor: default; }
	.orb { width: 10px; height: 10px; border-radius: 50%; flex: none; background: radial-gradient(circle at 30% 30%, #a5f3fc, #6366f1 55%, #d946ef); box-shadow: 0 0 10px rgb(99 102 241 / 0.55); }
	.orb.live { animation: breathe 2.4s ease-in-out infinite; }
	.orb.wait { background: var(--tone-warning); box-shadow: 0 0 10px color-mix(in srgb, var(--tone-warning) 60%, transparent); animation: breathe 1.6s ease-in-out infinite; }
	.orb.you { background: var(--tone-fg-muted); box-shadow: none; }
	@keyframes breathe { 50% { opacity: 0.45; transform: scale(0.82); } }
	@media (prefers-reduced-motion: reduce) { .view::before, .orb { animation: none !important; } }
</style>
