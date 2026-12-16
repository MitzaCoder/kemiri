import { expect, test } from 'bun:test';
import { speechComputer, insertSpeech, pcmWav } from '../src/lib/chat/dictation.ts';

test('dictation writes a canonical 16 kHz mono WAV with signed, clipped samples', async () => {
	const blob = pcmWav(new Float32Array([-2, -0.5, 0, 0.5, 2]), 120);
	expect(blob.type).toBe('audio/wav');
	const bytes = Buffer.from(await blob.arrayBuffer());
	expect(bytes.subarray(0, 44).toString('hex')).toBe('524946462e00000057415645666d74201000000001000100803e0000007d000002001000646174610a000000');
	expect([44, 46, 48, 50, 52].map(offset => bytes.readInt16LE(offset))).toEqual([-32768, -16384, 0, 16384, 32767]);
});

test('no upload of empty or silently truncated audio', () => {
	expect(() => pcmWav(new Float32Array(), 1)).toThrow();
	expect(() => pcmWav(new Float32Array(16001), 1)).toThrow();
	expect(pcmWav(new Float32Array(16000), 1).size).toBe(32044);
});

test('speech insertion keeps the draft around the cursor or selection', () => {
	expect(insertSpeech('First last', 6, 6, 'middle')).toEqual({ text: 'First middle last', caret: 12 });
	expect(insertSpeech('Salut X!', 6, 7, 'lume')).toEqual({ text: 'Salut lume!', caret: 10 });
	expect(insertSpeech('Hello', 5, 5, 'again')).toEqual({ text: 'Hello again', caret: 11 });
	expect(insertSpeech('Line\n', 5, 5, 'Încă o linie')).toEqual({ text: 'Line\nÎncă o linie', caret: 17 });
});

test('all projects probe and record through the selected connection, never a fallback', () => {
	const computers = ['desk', 'vm', 'laptop'].map(name => ({ url: `https://${name}.example.org` }));
	const desk = computers[0]!;
	for (const project of computers) {
		expect(speechComputer(project, computers, '')).toBe(project);
		expect(speechComputer(project, computers, desk.url)).toBe(desk);
		expect(speechComputer(project, computers.slice(1), desk.url)).toBeUndefined();
	}
});
