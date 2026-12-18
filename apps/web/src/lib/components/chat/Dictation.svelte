<script module lang="ts">
	type Phase = 'idle' | 'asking' | 'recording' | 'sending' | 'tidying' | 'failed' | 'changed' | 'notice' | 'kept' | 'discarded';
	// Never retain a composer, field selection or live microphone in the session cache.
	class Take {
		phase = $state<Phase>('idle');
		language = $state('auto');
		elapsed = $state(0);
		levels = $state<number[]>([]);
		limit = 0;
		audio?: Promise<Blob>;
		transcript = $state('');
		original = '';
		undoUntil = 0;
	}
	const saved = new Map<string, Take>();
	function clock(seconds: number) { return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`; }
</script>

<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import Trash from '@lucide/svelte/icons/trash-2';
	import X from '@lucide/svelte/icons/x';
	import SpeechLevels from './SpeechLevels.svelte';
	import LoaderIcon from '@lucide/svelte/icons/loader-circle';
	import SquareIcon from '@lucide/svelte/icons/square';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { normalizeRecording } from '#lib/chat/dictation.js';

	let { backend, draftKey, empty, snapshot, insert }: {
		backend: BackendConnection;
		draftKey?: string;
		empty: boolean;
		snapshot: () => { revision: number; start: number; end: number };
		insert: (speech: string, selection: ReturnType<typeof snapshot>) => void;
	} = $props();

	type Capability = { available: boolean; languages: string[]; maxSeconds: number };
	let capability = $state<Capability>();
	const key = untrack(() => JSON.stringify([backend.url, draftKey]));
	let take = $state(saved.get(key) ?? new Take());
	saved.delete(key);
	let phase = $derived(take.phase);
	let busy = $derived(phase === 'sending' || phase === 'tidying');
	let left = $derived(take.limit - take.elapsed);
	let silent = $state(false);
	let notice = $state('');
	let rawSpeech = $state('');
	let selection: ReturnType<typeof snapshot> | undefined;
	let request: AbortController | undefined;
	let recorder: MediaRecorder | undefined;
	let context: AudioContext | undefined;
	let timer: ReturnType<typeof setInterval> | undefined;
	let expiry: ReturnType<typeof setTimeout> | undefined;
	$effect(() => { if (empty) rawSpeech = ''; });
	function insertTake(at: ReturnType<typeof snapshot>) {
		insert(take.transcript, at);
		rawSpeech = take.original;
		reset();
	}
	$effect(() => {
		const connection = backend;
		capability = undefined;
		if (!connection.ready) return;
		const probe = new AbortController();
		void connection.transcriptionRequest(probe.signal).then(response => response.json()).then((result: Capability) => {
			if (!probe.signal.aborted && result.available && result.languages?.includes('auto')) {
				capability = result;
			}
		}).catch(() => { /* An older or unconfigured backend has no mic. */ });
		return () => probe.abort();
	});
	export function available() { return !!capability && phase === 'idle'; }
	function releaseMic() {
		clearInterval(timer);
		if (recorder && recorder.state !== 'inactive') recorder.stop();
		recorder?.stream.getTracks().forEach(track => track.stop());
		recorder = undefined;
		void context?.close();
		context = undefined;
	}
	function reset() {
		request?.abort();
		clearTimeout(expiry);
		releaseMic();
		take = new Take();
	}
	function interrupt() {
		if (phase === 'asking') return reset();
		if (phase !== 'recording') return;
		take.phase = 'kept';
		releaseMic();
	}
	onDestroy(() => {
		interrupt();
		request?.abort();
		clearTimeout(expiry);
		if (busy) take.phase = 'kept';
		if (!take.audio && !take.transcript) return;
		saved.set(key, take);
		if (phase === 'discarded') expireSaved(key, take);
	});
	function expireSaved(id: string, value: Take) {
		setTimeout(() => { if (saved.get(id) === value && value.phase === 'discarded' && Date.now() >= value.undoUntil) saved.delete(id); }, value.undoUntil - Date.now());
	}
	function scheduleExpiry() {
		const ms = take.undoUntil - Date.now();
		if (ms <= 0) reset();
		else expiry = setTimeout(reset, ms);
	}
	if (untrack(() => phase) === 'discarded') scheduleExpiry();
	function discard() {
		if (phase === 'asking') return reset();
		request?.abort();
		releaseMic();
		take.phase = 'discarded';
		take.undoUntil = Date.now() + 10000;
		scheduleExpiry();
	}
	function undo() {
		if (Date.now() >= take.undoUntil) return reset();
		clearTimeout(expiry);
		take.phase = take.transcript ? 'changed' : 'kept';
	}
	function explain(message: string) {
		reset();
		notice = message;
		take.phase = 'notice';
	}
	function monitor(stream: MediaStream) {
		context = new AudioContext();
		const analyser = context.createAnalyser();
		context.createMediaStreamSource(stream).connect(analyser);
		const samples = new Float32Array(analyser.fftSize);
		return () => {
			analyser.getFloatTimeDomainData(samples);
			let sum = 0;
			for (const sample of samples) sum += sample * sample;
			return Math.sqrt(sum / samples.length);
		};
	}
	export async function start() {
		if (!capability || phase !== 'idle') return;
		if (!window.isSecureContext) return explain('Open Kemiri over HTTPS to use the microphone.');
		if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !window.OfflineAudioContext)
			return explain('This browser does not support voice recording.');
		selection = snapshot();
		take.limit = capability.maxSeconds;
		const { signal } = request = new AbortController();
		take.phase = 'asking';
		let stream: MediaStream | undefined;
		try {
			stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
			if (signal.aborted) { stream.getTracks().forEach(track => track.stop()); return; }
			const mic = recorder = new MediaRecorder(stream);
			const chunks: Blob[] = [];
			mic.ondataavailable = event => chunks.push(event.data);
			const interrupted = () => { if (recorder === mic) interrupt(); };
			mic.onerror = interrupted;
			for (const track of stream.getAudioTracks()) {
				track.onmute = interrupted;
				track.onended = interrupted;
			}
			take.audio = new Promise(resolve => {
				mic.onstop = () => {
					interrupted();
					resolve(new Blob(chunks, { type: mic.mimeType }));
				};
			});
			let level: (() => number) | undefined;
			try { level = monitor(stream); } catch { /* Metering must not prevent capture. */ }
			mic.start(500);
			const started = performance.now();
			let lastSound = started;
			silent = false;
			take.phase = 'recording';
			timer = setInterval(() => {
				const now = performance.now();
				const seconds = (now - started) / 1000;
				take.elapsed = Math.floor(seconds);
				if (level) {
					const rms = level();
					if (rms > .004) lastSound = now;
					silent = now - lastSound >= 3000;
					take.levels.push(Math.min(1, Math.sqrt(6 * rms)));
				}
				if (seconds >= take.limit - .5) stop();
			}, 120);
		} catch (error) {
			stream?.getTracks().forEach(track => track.stop());
			if (!signal.aborted) explain(error instanceof DOMException && error.name === 'NotAllowedError'
				? 'Microphone blocked. Allow microphone access in browser settings.' : 'Cannot open the microphone. Check the input device.');
		}
	}
	function stop() {
		releaseMic();
		void upload();
	}
	async function upload() {
		if (!take.audio || busy) return;
		const id = crypto.randomUUID();
		const { signal } = request = new AbortController();
		take.phase = 'sending';
		try {
			const recording = await take.audio;
			if (signal.aborted) return;
			if (!recording.size) return explain('No audio captured. Check the microphone and try again.');
			const wav = await normalizeRecording(recording, take.limit);
			if (signal.aborted) return;
			const response = await backend.transcriptionRequest(signal, { requestId: id, language: take.language, wav });
			if (!signal.aborted && response.headers.get('X-Kemiri-Tidying') === '1') take.phase = 'tidying';
			const result = await response.json();
			if (signal.aborted) return;
			if (result.requestId !== id || typeof result.text !== 'string' || !result.text.trim()) throw new Error();
			take.audio = undefined;
			take.transcript = result.text.trim();
			take.original = typeof result.original === 'string' ? result.original.trim() : '';
			if (!selection || selection.revision !== snapshot().revision) { take.phase = 'changed'; return; }
			insertTake(selection);
		} catch {
			if (!signal.aborted) take.phase = 'failed';
		}
	}
</script>

<svelte:window onpagehide={interrupt} />
<svelte:document onvisibilitychange={() => { if (document.hidden) interrupt(); }} />
{#if phase === 'idle' && rawSpeech}
	<details class="mx-3 mt-2 text-xs text-(--chat-fg-muted)">
		<summary class="cursor-pointer py-2">Tidied · <span class="closed">Show original</span><span class="open">Hide original</span></summary>
		<p class="max-h-28 overflow-auto whitespace-pre-wrap break-words text-(--chat-fg)">{rawSpeech}</p>
	</details>
{:else if phase !== 'idle'}
	<div class="bar" role="group" aria-label="Dictation">
		{#if phase === 'notice'}
			<span role="status">{notice}</span><button class="action" onclick={reset} type="button">OK</button>
		{:else if phase === 'discarded'}
			<span role="status">{take.transcript ? 'Transcript' : 'Recording'} discarded.</span>
			<button class="action" onclick={undo} type="button">Undo</button>
			<i class="drain" style:animation-delay="{take.undoUntil - Date.now() - 10000}ms"></i>
		{:else}
			<button class="ghost" type="button" aria-label={phase === 'asking' ? 'Cancel' : 'Discard'} onclick={discard}>
				{#if phase === 'asking' || phase === 'changed'}<X size={17} />{:else}<Trash size={17} />{/if}
			</button>
			{#if phase === 'recording' || busy || phase === 'failed' || phase === 'kept'}
				<SpeechLevels levels={take.levels} live={phase === 'recording'} {busy} />
			{/if}
			{#if phase === 'recording'}
				{#if silent}<strong role="alert" class="warn">Can't hear you</strong>{/if}
				{#if capability && capability.languages.length > 1}
					<select aria-label="Spoken language" bind:value={take.language}>
						{#each capability.languages as code}
							<option value={code}>{code === 'ro' ? 'Romanian' : code === 'en' ? 'English' : code === 'auto' ? 'Auto' : code.toUpperCase()}</option>
						{/each}
					</select>
				{/if}
				<b class:warn={left <= 15}><i></i>{left <= 15 ? clock(left) + ' left' : clock(take.elapsed)}</b>
				<button type="button" aria-label="Stop" class="action stop" onclick={stop}><SquareIcon class="size-3 fill-current" /><span>Stop</span></button>
			{:else if busy}
				<small role="status">{phase === 'tidying' ? 'Tidying…' : 'Transcribing…'}</small>
				<div class="ghost"><LoaderIcon class="size-5 text-accent-2 motion-safe:animate-spin" /></div>
			{:else if phase === 'asking'}
				<span role="status">Waiting for microphone…</span>
			{:else if phase === 'changed'}
				<span role="status">Draft changed. <small>Insert at cursor?</small></span>
				<button type="button" class="action" onclick={() => insertTake(snapshot())}>Insert</button>
			{:else}
				<span role="status">{phase === 'failed' ? 'Could not transcribe.' : 'Recording kept.'} <small>{phase === 'failed' ? 'Recording kept.' : clock(take.elapsed)}</small></span>
				<button type="button" class="action" onclick={upload}>{phase === 'failed' ? 'Retry' : 'Transcribe'}</button>
			{/if}
		{/if}
	</div>
{/if}

<style>
	details[open] .closed, details:not([open]) .open { display: none; }
	.bar { container-type:inline-size; display:flex; position:relative; gap:6px; align-items:center; margin:6px 6px 0; padding:4px; background:var(--chat-surface-2); color:var(--chat-fg); border-radius:24px; font-size:13px; line-height:1.3; }
	.ghost, .action { display:flex; flex:none; align-items:center; justify-content:center; height:36px; border-radius:99px; }
	.ghost { width:36px; color:var(--chat-fg-muted); }
	button.ghost:hover { color:var(--chat-danger); }
	.action { gap:7px; padding:0 15px; background:var(--chat-fg); color:var(--chat-bg); font-weight:600; }
	.bar > span { flex:1; padding:3px 2px; }
	.bar > span:first-child { padding-left:14px; }
	small,select { color:var(--chat-fg-muted); font:inherit; }
	select { height:36px; width:auto; field-sizing:content; max-width:76px; min-width:36px; background:transparent; }
	option { background:var(--chat-surface); }
	.warn { color:color-mix(in oklab,var(--chat-warning) 68%,var(--chat-fg)); }
	b { display:flex; align-items:center; gap:6px; white-space:nowrap; padding-right:4px; font-variant-numeric:tabular-nums; }
	b i { width:7px; height:7px; border-radius:50%; background:var(--chat-danger); }
	.drain { position:absolute; bottom:3px; left:18px; right:18px; height:2px; background:currentColor; opacity:.28; transform-origin:left; }
	@container (max-width:400px) {
		.stop span { display:none; }
		.stop { width:36px; padding:0; }
		select { max-width:58px; }
	}
	@media (prefers-reduced-motion:no-preference) {
		.bar { animation:enter .3s ease-out; }
		b i { animation:pulse 1.8s ease-in-out infinite; }
		.drain { animation:drain 10s linear forwards; }
		.action:active { transform:scale(.96); }
	}
	@keyframes enter { from { opacity:0; transform:translateY(5px); } }
	@keyframes pulse { 50% { opacity:.4; } }
	@keyframes drain { to { transform:scaleX(0); } }
</style>
