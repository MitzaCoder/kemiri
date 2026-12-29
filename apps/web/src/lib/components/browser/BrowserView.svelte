<script lang="ts">
	import type { BrowserWatchState } from '@kemiri/client';
	import type { BrowserTab } from '@kemiri/protocol';
	import type { ProjectBoard } from '#lib/board.svelte.js';
	import type { SharedBrowserFeed } from '#lib/shared-browser.svelte.js';
	import { BrowserClicks, buttonsMask, keyInput, modifiersOf, mouseButton, pagePoint, textChunks } from '#lib/browser-input.js';
	import { heldBy, pictureAge, pillFor, ringFor } from '#lib/shared-browser.js';
	import GlobeIcon from '@lucide/svelte/icons/globe';
	import BrowserStandIn from './BrowserStandIn.svelte';

	/**
	 * One tab's live page: JPEG pictures from the backend drawn on a canvas, a ring that says who is driving, and one pill
	 * at the bottom for every state. The pill's Take over gives this client the tab: pointer, wheel, keys, pasted and composed
	 * text go to the page, the agent waits, and what the page asks natively (dialogs, drop-downs, files) is answered in
	 * stand-ins drawn here. Hand back gives the tab to the agent again.
	 */
	let { feed, tab, board, compact = false, active = true }: {
		feed: SharedBrowserFeed;
		tab: BrowserTab;
		board?: ProjectBoard;
		/** A small picture for a chat card: no pill, no ring. */
		compact?: boolean;
		/** Watch only while true (a card scrolled out of view lets go of its stream). */
		active?: boolean;
	} = $props();

	let canvas = $state<HTMLCanvasElement>();
	let width = $state(0);
	let watch = $state<BrowserWatchState>({ status: 'attaching' });
	let drawn = $state(false);
	let answering = $state(false);
	let answerError = $state<string>();
	/** Never, Allow this time, Always: the server sends them as once, always, never. */
	const askOrder = (options: readonly string[]) => [options[2], options[0], options[1]].filter((option): option is string => option !== undefined);
	const holder = $derived(feed.client.browserHolder);
	const pill = $derived(pillFor(tab, holder));
	const mine = $derived(!compact && heldBy(tab, holder));
	const standIn = $derived(mine ? tab.standIn : undefined);
	const downloads = $derived(mine ? (tab.downloads ?? []) : []);
	let confirmSteal = $state(false);
	let pageSize = $state({ width: 1024, height: 640 });
	let keys = $state<HTMLTextAreaElement>();
	let busy = $state(false);
	/** In a narrow view the question does not fit on the picture: it sits under it instead. */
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
	const docked = $derived((tab.signIn || pill.kind === 'ask' || standIn !== undefined) && width > 0 && width < 480);
	const ring = $derived(ringFor(tab));
	const question = $derived(tab.ask ? board?.board?.questions.find(row => row.id === tab.ask!.questionId && row.status === 'open') : undefined);

	// Titles, locations and control change without replacing the watched tab.
	const tabId = $derived(tab.tabId);
	const loaded = $derived(tab.loaded);
	let quickWatch = $state(false);
	$effect(() => {
		const element = canvas;
		drawn = false;
		if (!element || !active || !loaded) return;
		const context = element.getContext('2d');
		if (!context) return;
		let generation = 0;
		quickWatch = false;
		const { watch: session, leave } = feed.pictures.join(tabId, async picture => {
			const frame = ++generation;
			const bitmap = await createImageBitmap(new Blob([picture.jpeg as BlobPart], { type: 'image/jpeg' }));
			if (frame !== generation) { bitmap.close(); return; }
			if (element.width !== bitmap.width || element.height !== bitmap.height) { element.width = bitmap.width; element.height = bitmap.height; }
			context.drawImage(bitmap, 0, 0);
			bitmap.close();
			drawn = true;
			if (picture.width > 0 && picture.height > 0 && (picture.width !== pageSize.width || picture.height !== pageSize.height)) pageSize = { width: picture.width, height: picture.height };
			const now = Date.now();
			// Removing the hidden ring loses a paint tick on slower links. Only
			// opt in after seeing a live frame less than two display ticks old.
			if (now >= picture.capturedAt && now - picture.capturedAt < 30) quickWatch = true;
			feed.meter.add(pictureAge(picture.capturedAt, now));
			feed.taps.drawn(picture.capturedAt, now);
		});
		watch = session.state;
		const off = session.onState(state => {
			watch = state;
			if (state.status !== 'watching') { generation++; drawn = false; quickWatch = false; }
		});
		return () => { generation++; off(); leave(); };
	});

	async function answer(option: string): Promise<void> {
		if (!question || !board || answering) return;
		answering = true;
		answerError = undefined;
		try { await board.answer(question.id, question.revision, option); }
		catch (error) { answerError = error instanceof Error ? error.message : String(error); }
		finally { answering = false; }
	}

	async function takeOver(steal = false): Promise<void> {
		if (busy) return;
		busy = true; answerError = undefined; confirmSteal = false;
		try {
			const result = await feed.client.takeOverBrowserTab(tab.tabId, 'this browser', steal);
			if (!result.granted) confirmSteal = true;
			else queueMicrotask(() => keys?.focus());
		} catch (error) { answerError = error instanceof Error ? error.message : String(error); } finally { busy = false; }
	}
	async function handBack(): Promise<void> {
		if (busy) return;
		busy = true; answerError = undefined;
		try { await feed.client.handBackBrowserTab(tab.tabId); } catch (error) { answerError = error instanceof Error ? error.message : String(error); } finally { busy = false; }
	}

	// After a pop-up is answered the keyboard goes back to the page.
	$effect(() => { if (mine && standIn === undefined) queueMicrotask(() => keys?.focus({ preventScroll: true })); });

	// --- input -------------------------------------------------------------------------------------------------
	const clicks = new BrowserClicks();
	let pressed: { button: ReturnType<typeof mouseButton>; clickCount: number; x: number; y: number } | undefined;
	let moveFrame = 0;
	let lastMove: { x: number; y: number; buttons: number; modifiers: number } | undefined;
	let touch: { y: number; x: number; moved: boolean; at: { x: number; y: number } } | undefined;
	const send = (event: Parameters<typeof feed.client.sendBrowserInput>[1], tap = false): void => {
		if (tap) feed.taps.sent();
		feed.client.sendBrowserInput(tab.tabId, event);
	};
	function pointOf(event: { clientX: number; clientY: number }): { x: number; y: number } | undefined {
		const rect = canvas?.getBoundingClientRect();
		return rect ? pagePoint({ x: event.clientX - rect.left, y: event.clientY - rect.top }, { width: rect.width, height: rect.height }, pageSize) : undefined;
	}
	function pointerDown(event: PointerEvent): void {
		if (!mine) return;
		canvas?.setPointerCapture(event.pointerId);
		keys?.focus({ preventScroll: true });
		const point = pointOf(event);
		if (event.pointerType === 'touch') { touch = { y: event.clientY, x: event.clientX, moved: false, at: point ?? { x: 0, y: 0 } }; return; }
		if (!point) return;
		event.preventDefault();
		pressed = { button: mouseButton(event.button), clickCount: clicks.press(event), ...point };
		send({ type: 'mouse', action: 'down', ...pressed, buttons: buttonsMask(event.buttons), modifiers: modifiersOf(event) }, true);
	}
	function pointerUp(event: PointerEvent): void {
		if (!mine) return;
		const point = pointOf(event);
		if (touch) {
			// A tap is a click where it began; a drag already scrolled the page.
			const tapped = !touch.moved;
			const at = touch.at;
			touch = undefined;
			if (tapped) {
				send({ type: 'mouse', action: 'move', button: 0, buttons: 0, modifiers: 0, clickCount: 0, ...at });
				send({ type: 'mouse', action: 'down', button: 1, buttons: 1, modifiers: 0, clickCount: 1, ...at }, true);
				send({ type: 'mouse', action: 'up', button: 1, buttons: 0, modifiers: 0, clickCount: 1, ...at });
			}
			return;
		}
		releasePointer(event, point);
	}
	function releasePointer(event?: PointerEvent, point?: { x: number; y: number }) {
		touch = undefined;
		if (!pressed) return;
		lastMove = undefined;
		if (mine) send({ type: 'mouse', action: 'up', ...pressed, ...point, buttons: 0, modifiers: event ? modifiersOf(event) : 0 });
		pressed = undefined;
	}
	function pointerMove(event: PointerEvent): void {
		if (!mine) return;
		if (touch) {
			const dy = event.clientY - touch.y;
			const dx = event.clientX - touch.x;
			if (!touch.moved && Math.hypot(dx, dy) < 6) return;
			touch.moved = true;
			touch.y = event.clientY; touch.x = event.clientX;
			const rect = canvas?.getBoundingClientRect();
			const scale = rect ? Math.max(0.1, Math.min(rect.width / pageSize.width, rect.height / pageSize.height)) : 1;
			send({ type: 'wheel', modifiers: 0, ...touch.at, deltaX: -dx / scale, deltaY: -dy / scale });
			return;
		}
		const point = pointOf(event);
		if (!point) return;
		if (pressed) Object.assign(pressed, point);
		lastMove = { ...point, buttons: buttonsMask(event.buttons), modifiers: modifiersOf(event) };
		moveFrame ||= requestAnimationFrame(() => {
			moveFrame = 0;
			const move = lastMove;
			lastMove = undefined;
			if (move) send({ type: 'mouse', action: 'move', button: move.buttons & 1 ? 1 : move.buttons & 2 ? 3 : move.buttons & 4 ? 2 : 0, buttons: move.buttons, modifiers: move.modifiers, clickCount: 0, x: move.x, y: move.y });
		});
	}
	$effect(() => {
		const element = canvas;
		if (!element || !mine) return;
		// Not passive: the wheel belongs to the page while this client holds it, and must not scroll the panel.
		const wheel = (event: WheelEvent): void => {
			const point = pointOf(event);
			if (!point) return;
			event.preventDefault();
			const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pageSize.height : 1;
			send({ type: 'wheel', modifiers: modifiersOf(event), ...point, deltaX: event.deltaX * unit, deltaY: event.deltaY * unit }, true);
		};
		element.addEventListener('wheel', wheel, { passive: false });
		return () => element.removeEventListener('wheel', wheel);
	});
	function keyDown(event: KeyboardEvent): void {
		const input = keyInput(event, 'down');
		if (!input) return;
		event.preventDefault();
		send(input, true);
	}
	function keyUp(event: KeyboardEvent): void {
		const input = keyInput(event, 'up');
		if (!input) return;
		event.preventDefault();
		send(input);
	}
	let composing = false;
	function compositionUpdate(event: CompositionEvent): void {
		composing = true;
		send({ type: 'composition', text: event.data ?? '', start: (event.data ?? '').length, end: (event.data ?? '').length }, true);
	}
	function compositionEnd(event: CompositionEvent): void {
		composing = false;
		if (!event.data) send({ type: "composition", text: "", start: 0, end: 0 });
		else for (const chunk of textChunks(event.data)) send({ type: "text", text: chunk }, true);
		if (keys) keys.value = '';
	}
	/** Text a virtual keyboard or a method editor commits without key events. */
	function textInput(event: Event): void {
		if (composing || (event as InputEvent).isComposing || !keys) return;
		const text = keys.value;
		keys.value = '';
		for (const chunk of textChunks(text)) send({ type: 'text', text: chunk }, true);
	}
	function paste(event: ClipboardEvent): void {
		const text = event.clipboardData?.getData('text/plain') ?? '';
		event.preventDefault();
		for (const chunk of textChunks(text)) send({ type: 'text', text: chunk }, true);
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
		} catch (error) { answerError = error instanceof Error ? error.message : String(error); }
	}
	const dropDownload = (id: string) => void feed.client.takeBrowserDownload(tab.tabId, id, true).catch(() => undefined);
	const closePopup = () => void feed.client.closeBrowserPopup(tab.tabId).catch(error => { answerError = error instanceof Error ? error.message : String(error); });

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

<svelte:window onblur={() => releasePointer()} />
<div class="wrap">
<div class="view" style:aspect-ratio={`${pageSize.width} / ${pageSize.height}`} bind:clientWidth={width} class:compact class:mine class:quickWatch data-ring={compact ? 'none' : ring} data-testid="browser-view" data-tab={tab.tabId}>
	<canvas
		bind:this={canvas}
		class="picture"
		class:drawn
		aria-label={`Live view of ${tab.host || 'a blank page'}`}
		onpointerdown={pointerDown}
		onpointerup={pointerUp}
		onpointercancel={() => releasePointer()}
		onlostpointercapture={() => releasePointer()}
		onpointermove={pointerMove}
		oncontextmenu={event => { if (mine) event.preventDefault(); }}
	></canvas>
	{#if mine}
		<textarea
			bind:this={keys}
			class="keys"
			aria-label="Type into the page"
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			rows="1"
			onkeydown={keyDown}
			onkeyup={keyUp}
			oninput={textInput}
			oncompositionstart={() => (composing = true)}
			oncompositionupdate={compositionUpdate}
			oncompositionend={compositionEnd}
			onpaste={paste}
		></textarea>
	{/if}
	{#if !drawn}
		<div class="waiting" role="status">
			<GlobeIcon class="size-5" />
			<span>{waitingText}</span>
		</div>
	{/if}
	{#if standIn && !docked}
		<div class="slot">{@render standInBody(standIn)}</div>
	{/if}
	{#if !compact && !docked}
		{@render pillBody()}
	{/if}
</div>
{#if standIn && docked}<div class="dockslot">{@render standInBody(standIn)}</div>{/if}
{#if !compact && docked}{@render pillBody()}{/if}
{#if mine && tab.popup}
	<div class="chip" data-testid="browser-popup">
		<span>A page opened a window{tab.popup.host ? `: ${tab.popup.host}` : ''}. You are working in it.</span>
		<button class="btn" onclick={closePopup}>Close window</button>
	</div>
{/if}
{#each downloads as download (download.id)}
	<div class="chip" data-testid="browser-download">
		<span>{download.name} · {download.state === 'downloading' ? 'downloading…' : download.state === 'ready' ? 'ready' : 'did not finish'}</span>
		{#if download.state === 'ready'}<button class="btn solid" onclick={() => void saveDownload(download.id, download.name)}>Save to this device</button>{/if}
		{#if download.state !== 'downloading'}<button class="btn quiet" onclick={() => dropDownload(download.id)}>Drop</button>{/if}
	</div>
{/each}
</div>

{#snippet standInBody(entry: NonNullable<typeof standIn>)}
	<BrowserStandIn {feed} {tab} standIn={entry} />
{/snippet}

{#snippet pillBody()}
		<div class="pill" class:docked data-kind={tab.signIn ? 'ask' : pill.kind} role="status" aria-live="polite">
			{#if tab.signIn}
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
						<button class="btn solid" disabled={busy}>Continue</button>
					</form>
				{/if}
				<div class="row">
					<button class="btn quiet" disabled={busy} onclick={() => void reply('cancel')}>{phase === 'remember' ? 'Not now' : phase === 'private' || phase === 'code' ? 'Cancel and close tab' : 'Cancel'}</button>
					{#if phase === 'approve' || phase === 'manual'}
						<button class="btn" disabled={busy} onclick={() => void takeOver()}>Take over</button>
					{/if}
					{#if phase === 'approve' || phase === 'remember'}
						<button class="btn solid" disabled={busy} onclick={() => void reply(phase)}>{phase === 'remember' ? 'Save' : 'Sign in'}</button>
					{/if}
				</div>
				{#if answerError}<p class="error" role="alert">{answerError}</p>{/if}
			{:else if pill.kind === 'ask'}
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
				<span class="orb" class:live={pill.orb === 'live'} class:you={pill.orb === 'stopped' || pill.orb === 'idle'} class:mine={pill.orb === 'you'}></span>
				<span class="t">{pill.title}{#if pill.detail} <em>· {pill.detail}</em>{/if}</span>
				{#if pill.kind === 'work'}
					<button class="btn" onclick={() => void stop()}>Stop</button>
				{:else if pill.kind === 'stopped'}
					<button class="btn" onclick={() => void stop(true)}>Let it carry on</button>
				{/if}
				{#if pill.kind === 'mine'}
					<button class="btn solid" disabled={busy} onclick={() => void handBack()}>Hand back</button>
				{:else if pill.kind === 'other' || confirmSteal}
					{#if confirmSteal}
						<button class="btn quiet" onclick={() => (confirmSteal = false)}>No</button>
						<button class="btn solid" disabled={busy} onclick={() => void takeOver(true)}>Take over from {tab.control?.label ?? 'it'}?</button>
					{:else}
						<button class="btn solid" disabled={busy} onclick={() => void takeOver(true)}>Take over</button>
					{/if}
				{:else if tab.loaded && !compact}
					<button class="btn solid" disabled={busy} onclick={() => void takeOver()} data-testid="browser-takeover">Take over</button>
				{/if}
				{#if answerError}<span class="pill-error" role="alert">{answerError}</span>{/if}
			{/if}
		</div>
{/snippet}

<style>
	.wrap { width: 100%; display: flex; flex-direction: column; gap: 8px; }
	.view { position: relative; width: 100%; border-radius: 14px; overflow: hidden; background: var(--chat-surface-2); isolation: isolate; box-shadow: 0 0 0 1px var(--tone-border); transition: box-shadow 0.5s; font-size: 12.5px; }
	.view.compact { border-radius: 9px; }
	.picture { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: #fff; opacity: 0; transition: opacity 0.2s; }
	.picture.drawn { opacity: 1; }
	.view.mine .picture { cursor: default; touch-action: none; }
	.view.mine { box-shadow: 0 0 0 2px color-mix(in srgb, var(--tone-success) 70%, transparent); }
	.keys { position: absolute; left: 0; top: 0; width: 1px; height: 1px; opacity: 0; padding: 0; border: 0; resize: none; pointer-events: none; z-index: 1; }
	.slot { position: absolute; left: 50%; top: 10px; transform: translateX(-50%); z-index: 8; width: min(360px, calc(100% - 20px)); max-height: calc(100% - 78px); display: grid; }
	.dockslot { display: grid; }
	.chip { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 6px 6px 6px 12px; border-radius: 14px; background: var(--tone-surface); font-size: 12px; color: var(--tone-fg-muted); }
	.chip span { min-width: 0; overflow-wrap: anywhere; }
	.waiting { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 6px; padding: 12px; text-align: center; color: var(--chat-fg-muted); font-size: 11.5px; }
	@property --a { syntax: '<angle>'; inherits: false; initial-value: 0deg; }
	.view::before { content: ''; position: absolute; inset: 0; border-radius: inherit; padding: 2px; z-index: 5; pointer-events: none; opacity: 0; transition: opacity 0.5s; background: conic-gradient(from var(--a), #22d3ee, #6366f1, #d946ef, #fb923c, #22d3ee); -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0); mask-composite: exclude; }
	.view:not(.quickWatch)::before, .view[data-ring='agent']::before { animation: turn 9s linear infinite; }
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
	.pill input { border: 1px solid var(--tone-border); background: var(--tone-surface-2); color: var(--tone-fg); border-radius: 12px; font-size: 16px; letter-spacing: 5px; text-align: center; padding: 6px; flex: 1; min-width: 110px; width: 120px; }
	.origin { overflow-wrap: anywhere; }
	.pill .muted { color: var(--tone-fg-muted); }
	.pill-error { color: var(--tone-danger); }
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
	.orb.mine { background: var(--tone-success); box-shadow: 0 0 10px color-mix(in srgb, var(--tone-success) 60%, transparent); }
	@keyframes breathe { 50% { opacity: 0.45; transform: scale(0.82); } }
	@media (prefers-reduced-motion: reduce) { .view::before, .orb { animation: none !important; } }
</style>
