const sampleRate = 16_000;

/** Canonical PCM WAV. Reject rather than truncate a recording beyond the advertised limit. */
export function pcmWav(samples: Float32Array, maxSeconds: number): Blob {
	if (!samples.length || samples.length > sampleRate * maxSeconds) throw new RangeError('Recording outside duration limit');
	const bytes = new ArrayBuffer(44 + samples.length * 2);
	const view = new DataView(bytes);
	function tag(offset: number, value: string) {
		new Uint8Array(bytes, offset, value.length).set(new TextEncoder().encode(value));
	}
	tag(0, 'RIFF');
	view.setUint32(4, bytes.byteLength - 8, true);
	tag(8, 'WAVEfmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	tag(36, 'data');
	view.setUint32(40, samples.length * 2, true);
	for (let i = 0; i < samples.length; i++) {
		const sample = Math.min(1, Math.max(-1, samples[i]!));
		view.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
	}
	return new Blob([bytes], { type: 'audio/wav' });
}

export async function normalizeRecording(recording: Blob, maxSeconds: number): Promise<Blob> {
	// Decode the complete container only after Stop. The decoder resamples to the context rate.
	const decoded = await new OfflineAudioContext(1, 1, sampleRate).decodeAudioData(await recording.arrayBuffer());
	const mono = new Float32Array(decoded.length);
	for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
		const samples = decoded.getChannelData(channel);
		for (let i = 0; i < samples.length; i++) mono[i] = mono[i]! + samples[i]! / decoded.numberOfChannels;
	}
	return pcmWav(mono, maxSeconds);
}

export function insertSpeech(body: string, start: number, end: number, speech: string) {
	const before = body.slice(0, start);
	const after = body.slice(end);
	const prefix = /\S$/u.test(before) && !/^[,.;:!?]/u.test(speech) ? ' ' : '';
	const suffix = /^[^\s,.;:!?]/u.test(after) ? ' ' : '';
	const inserted = before + prefix + speech;
	return { text: inserted + suffix + after, caret: inserted.length };
}

/** A removed choice must never silently send a take to the project computer. */
export function speechComputer<T extends { url: string }>(project: T, computers: T[], selected: string): T | undefined {
	return selected ? computers.find(computer => computer.url === selected) : project;
}
