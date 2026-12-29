<script lang="ts">
	import { tick, untrack } from 'svelte';
	import type { BrowserWatchState } from '@kemiri/client';
	import type { BrowserInputEvent, BrowserPageEvent, BrowserTab } from '@kemiri/protocol';
	import type { SharedBrowserFeed } from '#lib/shared-browser.svelte.js';
	import { BrowserClicks, buttonsMask, modifiersOf, mouseButton, textChunks } from '#lib/browser-input.js';
	import { BrowserGestures } from '#lib/browser-gestures.js';
	import { driverName, webAddress, type Navigate, type PagePoint } from '#lib/browser-navigation.js';
	import { pictureAge, ringFor } from '#lib/shared-browser.js';
	import BrowserKeyboard from './BrowserKeyboard.svelte';
	import BrowserSteps from './BrowserSteps.svelte';

	let { feed, tab, name = '', mine = false, privatePage, desktop = false, blocked = false, hidden = false, navigate = () => {}, edit = () => {}, live = $bindable(false), stale = $bindable(false), report = () => {}, compact = false, active = true }: {
		feed: SharedBrowserFeed; tab: BrowserTab; name?:string; mine?:boolean; privatePage?:BrowserPageEvent; desktop?:boolean;
		blocked?:boolean; hidden?:boolean; navigate?:Navigate; edit?:()=>void; live?:boolean; stale?:boolean;
		report?:(error:unknown)=>void; compact?:boolean; active?:boolean;
	} = $props();
	const id = $derived(tab.tabId);
	const loaded = $derived(tab.loaded);
	const origin = $derived(tab.page?.origin || '');
	const label = $derived(`Shared page, ${origin || 'blank'}, ${driverName(tab,mine,name)} driving`);
	const cardPrivate = $derived(compact && (!!tab.control || feed.requested === id));
	let canvas = $state<HTMLCanvasElement>(), frame = $state<HTMLDivElement>(), keys = $state<BrowserKeyboard>();
	let width = $state(0), height = $state(0), pageWidth = $state(1024), pageHeight = $state(640);
	let watch = $state.raw<BrowserWatchState>({status:'attaching'});
	let drawn = $state(false), refresh = $state(0), seconds = $state(0);
	let capturedAt = 0;
	let lastPage = 0;
	$effect(() => {
		const pageId = tab.page?.pageId ?? 0;
		if (pageId !== lastPage) { resetZoom(); lastPage = pageId; }
	});
	const stream = $derived(watch.stream);
	const offline = $derived(!feed.online || watch.status === 'reconnecting');
	const matches = $derived(!tab.page || (stream?.pageId === tab.page.pageId && stream?.revision === tab.page.revision));
	const visible = $derived(drawn && !cardPrivate && (!tab.control || mine || offline) && (matches || offline) && stream?.state !== 'private');
	const ready = $derived(!offline && visible && matches && stream?.state === 'live');
	const old = $derived(stream?.state === 'stale' || watch.status === 'failed' || watch.status === 'ended');
	let local = $state<{ kind:'menu'|'paste'|'copy'; at?:PagePoint; selection?:boolean; link?:boolean; editable?:boolean }>();
	const canSend = $derived(ready && mine && !blocked && !local);
	const nativeQuestion = $derived(!!tab.standIn);
	const clipForTray = $derived(mine && (nativeQuestion || !!local));
	const scale = $derived(clipForTray ? width/pageWidth : Math.min(width/pageWidth, Math.max(height, mine ? 160 : 0)/pageHeight));
	const pictureWidth = $derived(scale*pageWidth), pictureHeight = $derived(scale*pageHeight);
	$effect(() => { live = ready; stale = old; });
	$effect(() => {
		if (!offline) return;
		const update = () => seconds = Math.max(0,Math.floor((Date.now()-capturedAt)/1000));
		update(); const timer = setInterval(update,1000); return () => clearInterval(timer);
	});
	$effect(() => {
		refresh;
		const element = canvas;
		drawn = false;
		if (!active || !element || !loaded || cardPrivate) return;
		const context = element.getContext('2d');
		if (!context) return;
		let generation = 0;
		const {watch:session,leave} = feed.pictures.join(id, async picture => {
			const token = ++generation;
			const bitmap = await createImageBitmap(new Blob([picture.jpeg as BlobPart], {type:'image/jpeg'}));
			if (token !== generation || !session.isCurrent(picture) || cardPrivate) { bitmap.close(); return; }
			if (element.width !== bitmap.width || element.height !== bitmap.height) { element.width = bitmap.width; element.height = bitmap.height; }
			context.drawImage(bitmap,0,0); bitmap.close();
			if (picture.width && picture.height) { pageWidth = picture.width; pageHeight = picture.height; }
			drawn = true; capturedAt = picture.capturedAt;
			const now = Date.now(); feed.meter.add(pictureAge(capturedAt,now)); feed.taps.drawn(capturedAt,now);
		});
		watch = session.state;
		const off = session.onState(state => {
			watch = state;
			if (state.status !== 'watching' || state.stream?.state === 'starting' || state.stream?.state === 'private') {
				generation++; invalidate();
				if (state.status !== 'reconnecting') { drawn = false; context.clearRect(0,0,element.width,element.height); }
			}
		});
		return () => { generation++; off(); leave(); };
	});
	// Use primitive dependencies: a status push, frame or changing revision isn't a resize.
	const hostname = $derived(webAddress(origin)?.hostname || '');
	$effect(() => {
		if (!mine || hidden || !width || !height || nativeQuestion || local) return;
		const size = (n:number) => Math.min(4096,Math.max(160,Math.round(n)));
		const request = { tabId:id, host:hostname, width:size(width), height:size(height), ...(desktop ? { layout:'desktop' as const } : { fit:true }) };
		let current = true;
		const timer = setTimeout(() => { void feed.client.layoutBrowser(request).catch(error => { if (current) report(error); }); },120);
		return () => { current = false; clearTimeout(timer); };
	});
	$effect(() => {
		if (!mine || blocked || offline) { untrack(invalidate); return; }
		if (ready && !local && !matchMedia('(pointer:coarse)').matches) untrack(() => {
			if (document.activeElement === document.body || !frame?.closest('[data-testid=browser-panel]')?.contains(document.activeElement)) focusPage();
		});
	});
	export function focusPage() {
		if (mine && !matchMedia('(pointer:coarse)').matches) keys?.focus();
		else frame?.focus({preventScroll:true});
	}
	function send(event:BrowserInputEvent,tap=false) {
		if (!canSend) return;
		if (event.type === 'mouse' && event.action === 'down') tappedY = event.y;
		if (tap) feed.taps.sent();
		feed.client.sendBrowserInput(id,event);
	}

	// Local zoom changes the hit transform but never the remote layout.
	let zoom = $state(1), x = $state(0), y = $state(0);
	const clamp = (n:number,min:number,max:number) => Math.max(min, Math.min(max,n));
	// A tray temporarily clips the unchanged viewport. Keep a field-sized
	// margin at the tap without changing the pan restored when it closes.
	let tappedY = $state(0);
	const canvasY = $derived.by(() => {
		if (!clipForTray) return y;
		const tap = tappedY * scale * zoom;
		const margin = Math.min(48, height / 2);
		const offset = clamp(y, margin - tap, height - margin - tap);
		return clamp(offset, Math.min(0, height - pictureHeight * zoom), 0);
	});
	export function resetZoom() { zoom = 1; x = y = tappedY = 0; }
	function pan(dx:number,dy:number) {
		const before = {x,y};
		x = clamp(x+dx, pictureWidth - pictureWidth*zoom, 0);
		y = clamp(y+dy, Math.min(0, height-pictureHeight*zoom), 0);
		return { dx:dx-(x-before.x), dy:dy-(y-before.y) };
	}
	function wheel(at:PagePoint, dx:number, dy:number, modifiers=0, tap=false) {
		const residual = pan(-dx,-dy);
		if (canSend && (residual.dx || residual.dy)) send({type:'wheel', modifiers,...at, deltaX:-residual.dx/(scale*zoom), deltaY:-residual.dy/(scale*zoom)},tap);
	}
	const gestures = new BrowserGestures({
		tap(at,count,hold) {
			if (!canSend) return;
			if (!hold) keys?.focus(true);
			send({type:'mouse',action:'move',button:0,buttons:0,modifiers:0,clickCount:0,...at});
			for (const action of ['down','up'] as const) send({type:'mouse',action,button:1,buttons:action === 'down' ? 1 : 0,modifiers:0,clickCount:count,...at},action === 'down');
			if (hold) void context('menu',at);
		},
		pan(at,dx,dy) { wheel(at,-dx,-dy); },
		zoom(from,to,factor) {
			const box = canvas?.getBoundingClientRect(); if (!box) return;
			const next = clamp(zoom*factor,1,4), ratio = next/zoom; zoom = next;
			pan(to.x-from.x+(from.x-box.left)*(1-ratio),to.y-from.y+(from.y-box.top)*(1-ratio));
		}
	});
	let clicks = new BrowserClicks();
	let pressed: (PagePoint & {button:ReturnType<typeof mouseButton>;clickCount:number}) | undefined;
	let moveFrame = 0, move:BrowserInputEvent|undefined;
	function point(e:MouseEvent) {
		const rect = canvas!.getBoundingClientRect();
		return {x:clamp((e.clientX-rect.left)*pageWidth/rect.width,0,pageWidth-1),y:clamp((e.clientY-rect.top)*pageHeight/rect.height,0,pageHeight-1)};
	}
	function down(e:PointerEvent) {
		if (compact || blocked || !ready) return;
		canvas?.setPointerCapture(e.pointerId);
		if (e.pointerType === 'touch') { gestures.down(e,point(e)); return; }
		if (!canSend) return;
		e.preventDefault(); keys?.focus();
		if (e.button === 2) { const at = point(e); tappedY = at.y; void context('menu',at); return; }
		pressed = {button:mouseButton(e.button),clickCount:clicks.press(e),...point(e)};
		send({type:'mouse',action:'down',...pressed,buttons:buttonsMask(e.buttons),modifiers:modifiersOf(e)},true);
	}
	function moving(e:PointerEvent) {
		if (e.pointerType === 'touch') { gestures.move(e); return; }
		if (!canSend || e.buttons & 2) return;
		const at = point(e); if (pressed) Object.assign(pressed,at);
		move = {type:'mouse',action:'move',button:pressed?.button ?? 0,buttons:buttonsMask(e.buttons),modifiers:modifiersOf(e),clickCount:0,...at};
		moveFrame ||= requestAnimationFrame(() => { moveFrame = 0; if (move) send(move); move = undefined; });
	}
	function up(e?:PointerEvent) {
		if (e?.pointerType === 'touch') { gestures.up(e); return; }
		if (!pressed) return;
		if (move) send(move);
		move = undefined;
		send({type:'mouse',action:'up',...pressed,...(e ? point(e) : {}),buttons:0,modifiers:e ? modifiersOf(e) : 0}); pressed = undefined;
	}
	function cancelGesture() { gestures.cancel(); up(); move = undefined; }
	function invalidate() {
		keys?.cancelComposition();
		gestures.cancel(); move = pressed = undefined; clicks = new BrowserClicks();
		contextGeneration++; local = undefined; draft = '';
	}
	$effect(() => () => { cancelAnimationFrame(moveFrame); invalidate(); });
	$effect(() => {
		const element = canvas;
		if (!element || !mine) return;
		function scroll(e:WheelEvent) {
			e.preventDefault(); if (!canSend) return;
			const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? pageHeight : 1;
			wheel(point(e),e.deltaX*unit,e.deltaY*unit,modifiersOf(e),true);
		}
		element.addEventListener('wheel',scroll,{passive:false});
		return () => element?.removeEventListener('wheel',scroll);
	});

	let contextGeneration = 0;
	let draft = $state(''), localTray = $state<HTMLDivElement>();
	$effect(() => {
		if (local) void tick().then(() => localTray?.querySelector<HTMLElement>('textarea,button')?.focus());
	});
	export function dismissLocal() {
		if (!local) return matchMedia('(pointer:coarse)').matches && keys?.blur();
		local = undefined; draft = ''; void tick().then(focusPage); return true;
	}
	export function pasteText() { local = {kind:'paste'}; draft = ''; }
	async function write(value:string) {
		const token = contextGeneration;
		try { await navigator.clipboard.writeText(value); if (token === contextGeneration) dismissLocal(); }
		catch { if (token === contextGeneration) { local = {kind:'copy'}; draft = value; void tick().then(() => localTray?.querySelector('textarea')?.select()); } }
	}
	async function context(action:'menu'|'copy'|'copyLink'|'openLink',at?:PagePoint) {
		if (!mine || !ready || !tab.page || blocked) return;
		const token = ++contextGeneration;
		try {
			const result = await feed.client.browserContext({tabId:id,pageId:tab.page.pageId,revision:tab.page.revision,action,...at});
			if (token !== contextGeneration || !mine) return;
			if (action === 'menu') { if (!result.handled) local = { kind:'menu',at,selection:result.selection,link:result.link,editable:result.editable }; }
			else if (result.text) await write(result.text);
			else if (action === 'openLink') dismissLocal();
			else report('Nothing to copy.');
		} catch (error) { if (token === contextGeneration) report(error); }
	}
	function insert() {
		const value = draft; dismissLocal();
		for (const text of textChunks(value)) send({type:'text',text},true);
	}
</script>

<svelte:window onblur={cancelGesture}/>
<div class="stage" class:compact class:hidden bind:clientWidth={width} bind:clientHeight={height} data-testid="browser-view" data-tab={tab.tabId}>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="frame" bind:this={frame} tabindex={compact ? undefined : -1} role="group" aria-label={label} data-ring={compact ? 'none' : ringFor(tab)} style:height={`${Math.min(height,pictureHeight)}px`}>
		<canvas bind:this={canvas} class:visible class:drawn={visible} class:dim={offline || old} style:width={`${pictureWidth}px`} style:height={`${pictureHeight}px`} style:transform={`translate(${x}px,${canvasY}px) scale(${zoom})`} aria-label={label}
			onpointerdown={down} onpointermove={moving} onpointerup={up} onpointercancel={cancelGesture} onlostpointercapture={e => { if (e.pointerType !== 'touch') up(); }} oncontextmenu={e => { if (mine) e.preventDefault(); }}></canvas>
		{#if mine}<BrowserKeyboard bind:this={keys} page={privatePage} {send} {navigate} {edit} copy={() => context('copy')} leave={() => frame?.focus()} {label} enabled={!offline && !old && !blocked && !local}/>{/if}
		{#if !visible || offline || old}
			<div class="waiting" role="status">
				{#if cardPrivate || stream?.state === 'private'}Private page
				{:else if !loaded}This tab is not open right now.
				{:else if offline}Reconnecting{visible ? ` · Last picture ${seconds}s ago` : ''}
				{:else if old}Old picture{#if !compact}<button class="br-btn" onclick={() => refresh++}>Refresh</button>{/if}
				{:else}Connecting…{/if}
			</div>
		{/if}
	</div>
	{#if !compact && !mine && height-pictureHeight >= 96 && zoom === 1}<BrowserSteps {tab}/>{/if}
</div>
{#if mine && local && !hidden}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div class="local" role="region" aria-label="Edit page" bind:this={localTray} onkeydown={e => { if (e.key === 'Escape') { e.stopPropagation(); dismissLocal(); } }}>
		{#if local.kind === 'menu'}
			{#if local.selection}<button class="br-btn" onclick={() => context('copy',local?.at)}>Copy selection</button>{/if}
			{#if local.link}<button class="br-btn" onclick={() => context('copyLink',local?.at)}>Copy link</button><button class="br-btn" onclick={() => context('openLink',local?.at)}>Open in new tab</button>{/if}
			{#if local.editable}<button class="br-btn" onclick={pasteText}>Paste text</button>{/if}
		{:else}
			<textarea aria-label={local.kind === 'copy' ? 'Selected text' : 'Paste text'} autocomplete="off" readonly={local.kind === 'copy'} bind:value={draft}></textarea>
			{#if local.kind === 'paste'}<button class="br-btn" onclick={insert}>Paste</button>{:else}<button class="br-btn" onclick={() => write(draft)}>Copy</button>{/if}
		{/if}
		<button class="br-btn" onclick={dismissLocal}>Cancel</button>
	</div>
{/if}
<style>
	.stage { display:flex; flex:1; min-height:0; flex-direction:column; overflow:hidden }
	.stage.hidden { display:none }
	.stage.compact { width:100%; aspect-ratio:8/5; border-radius:9px; font-size:11px; pointer-events:none }
	.frame { flex:none; position:relative; overflow:hidden; display:flex; justify-content:center; background:var(--tone-surface); isolation:isolate }
	.frame[data-ring=agent] { box-shadow:0 0 0 2px var(--tone-success) }
	.frame[data-ring=wait] { box-shadow:0 0 0 2px var(--tone-warning) }
	canvas { visibility:hidden; transform-origin:0 0; max-width:none; flex:none; touch-action:none; user-select:none; -webkit-touch-callout:none }
	.visible {visibility:visible}
	.dim { opacity:.2 }
	.waiting { position:absolute; inset:0; display:grid; place-content:center; text-align:center; pointer-events:none }
	.waiting button { pointer-events:auto }
	.local { display:flex; flex-wrap:wrap; justify-content:center; padding:12px; max-height:50%; overflow:auto; background:var(--tone-surface); border-top:1px solid var(--tone-border) }
	textarea { flex-basis:100%; padding:8px; background:var(--tone-bg); font-size:16px }
</style>
