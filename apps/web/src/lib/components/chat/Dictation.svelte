<script lang="ts">
	import { onDestroy } from 'svelte';
	import LoaderIcon from '@lucide/svelte/icons/loader-circle';
	import SquareIcon from '@lucide/svelte/icons/square';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { normalizeRecording } from '#lib/chat/dictation.js';

	let { backend, empty, snapshot, insert }: {
		backend: BackendConnection;
		empty: boolean;
		snapshot: () => { revision: number; start: number; end: number };
		insert: (speech: string, selection: ReturnType<typeof snapshot>) => void;
	} = $props();

	type Capability = { available: boolean; languages: string[]; maxSeconds: number };
	let capability = $state<Capability>();
	let phase = $state<'idle' | 'asking' | 'recording' | 'sending' | 'tidying' | 'failed' | 'changed' | 'notice'>('idle');
	let elapsed = $state(0);
	let language = $state('auto');
	let notice = $state('');
	let transcript = '';
	let pendingRaw = '';
	let rawSpeech = $state('');
	$effect(() => { if (empty) rawSpeech = ''; });
	function insertTake(at: ReturnType<typeof snapshot>) {
		insert(transcript, at);
		rawSpeech = pendingRaw;
		discard();
	}
	let selection: ReturnType<typeof snapshot>;
	let controller: AbortController | undefined;
	let recorder: MediaRecorder | undefined;
	let timer: ReturnType<typeof setInterval> | undefined;
	let recording: Blob | undefined;
	let requestId: string | undefined;

	$effect(() => {
		const connection = backend;
		capability = undefined;
		if (!connection.ready) return;
		const probe = new AbortController();
		void connection.transcriptionRequest(probe.signal).then(response => response.json()).then((result: Capability) => {
			if (!probe.signal.aborted && result.available && result.languages?.includes('auto')) {
				capability = result;
				if (!result.languages.includes(language)) language = 'auto';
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
	}
	function discard() {
		controller?.abort();
		requestId = undefined;
		releaseMic();
		recording = undefined;
		transcript = '';
		pendingRaw = '';
		phase = 'idle';
	}
	onDestroy(discard);
	function explain(message: string) {
		discard();
		notice = message;
		phase = 'notice';
	}

	let limit = 0;
	export async function start() {
		if (!capability || phase !== 'idle') return;
		if (!window.isSecureContext) return explain('Open Kemiri over HTTPS to use the microphone.');
		if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !window.OfflineAudioContext)
			return explain('This browser does not support voice recording.');
		language = 'auto';
		selection = snapshot();
		limit = capability.maxSeconds;
		const take = new AbortController();
		controller = take;
		phase = 'asking';
		let stream: MediaStream | undefined;
		try {
			stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
			if (take.signal.aborted) { stream.getTracks().forEach(track => track.stop()); return; }
			const mic = new MediaRecorder(stream);
			recorder = mic;
			const chunks: Blob[] = [];
			mic.ondataavailable = event => chunks.push(event.data);
			mic.onerror = () => { if (!take.signal.aborted) explain('Recording interrupted. Please try again.'); };
			mic.onstop = () => {
				if (take.signal.aborted) return;
				if (phase !== 'sending') return explain('Microphone disconnected. Please try again.');
				recording = new Blob(chunks, { type: mic.mimeType });
				void upload();
			};
			mic.start();
			const started = performance.now();
			elapsed = 0;
			phase = 'recording';
			timer = setInterval(() => {
				const seconds = (performance.now() - started) / 1000;
				elapsed = Math.floor(seconds);
				if (seconds >= limit - 0.5) stop();
			}, 100);
		} catch (error) {
			stream?.getTracks().forEach(track => track.stop());
			if (!take.signal.aborted) explain(error instanceof DOMException && error.name === 'NotAllowedError'
				? 'Microphone blocked. Allow microphone access in browser settings.' : 'Cannot open the microphone. Check the input device.');
		}
	}
	function stop() {
		phase = 'sending';
		releaseMic();
	}
	async function upload() {
		if (!recording || !controller) return;
		const id = crypto.randomUUID();
		requestId = id;
		const signal = controller.signal;
		phase = 'sending';
		try {
			const wav = await normalizeRecording(recording, limit);
			if (signal.aborted) return;
			const response = await backend.transcriptionRequest(signal, { requestId: id, language, wav });
			if (!signal.aborted && id === requestId && response.headers.get('X-Kemiri-Tidying') === '1') phase = 'tidying';
			const result = await response.json();
			if (signal.aborted || id !== requestId) return;
			if (result.requestId !== id || typeof result.text !== 'string' || !result.text.trim()) throw new Error();
			recording = undefined;
			transcript = result.text.trim();
			pendingRaw = typeof result.original === 'string' ? result.original.trim() : '';
			if (selection.revision !== snapshot().revision) { phase = 'changed'; return; }
			insertTake(selection);
		} catch {
			if (!signal.aborted && id === requestId) phase = 'failed';
		}
	}
</script>

<svelte:window onpagehide={discard} />
{#if phase === 'idle' && rawSpeech}
	<details class="mx-3 mt-2 text-xs text-(--chat-fg-muted)">
		<summary class="cursor-pointer py-2">Tidied · <span class="closed">Show original</span><span class="open">Hide original</span></summary>
		<p class="max-h-28 overflow-auto whitespace-pre-wrap break-words text-(--chat-fg)">{rawSpeech}</p>
	</details>
{:else if phase !== 'idle'}
	<div class="mx-2 mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl bg-(--chat-surface-2) px-3 py-1 text-xs text-(--chat-fg)" role="group" aria-label="Dictation">
		{#if phase === 'recording'}
			<span class="flex items-center gap-1.5 font-medium tabular-nums"><span class="size-2 rounded-full bg-(--chat-danger)"></span>Recording {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</span>
			{#if capability && capability.languages.length > 1}
				<select aria-label="Spoken language" bind:value={language} class="max-w-24 bg-transparent py-2">
					{#each capability.languages as code}
						<option value={code}>{code === 'ro' ? 'Romanian' : code === 'en' ? 'English' : code === 'auto' ? 'Auto' : code.toUpperCase()}</option>
					{/each}
				</select>
			{/if}
		{:else if phase === 'asking' || phase === 'sending' || phase === 'tidying'}
			<span role="status" class="flex items-center gap-2"><LoaderIcon class="size-4 motion-safe:animate-spin" />{phase === 'asking' ? 'Waiting for microphone…' : phase === 'tidying' ? 'Tidying…' : 'Transcribing…'}</span>
		{:else}
			<span role="status" class="min-w-24 flex-1">{phase === 'changed' ? 'Draft changed. Insert at cursor?' : phase === 'failed' ? 'Could not transcribe.' : notice}</span>
		{/if}
		<div class="ml-auto flex items-center gap-2">
			<button type="button" class="min-h-9 px-1 text-(--chat-fg-muted) hover:text-(--chat-fg)" onclick={discard}>{phase === 'notice' ? 'Dismiss' : phase === 'asking' ? 'Cancel' : 'Discard'}</button>
			{#if phase === 'recording'}
				<button type="button" class="action" onclick={stop}><SquareIcon class="size-3 fill-current" /> Stop</button>
			{:else if phase === 'failed'}
				<button type="button" class="action" onclick={upload}>Retry</button>
			{:else if phase === 'changed'}
				<button type="button" class="action" onclick={() => insertTake(snapshot())}>Insert</button>
			{/if}
		</div>
	</div>
{/if}

<style>
	details[open] .closed, details:not([open]) .open { display: none; }
	.action { display: flex; align-items: center; gap: .375rem; min-height: 2rem; padding: 0 .75rem; border-radius: 2rem; background: var(--chat-fg); color: var(--chat-bg); font-weight: 600; }
</style>
