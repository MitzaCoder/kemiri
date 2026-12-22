import { expect, test } from 'bun:test';
import { createECDH, createDecipheriv, createHash } from 'node:crypto';
import { literal, sealPassword, uncheckedReason, verifyChallenge } from '../src/lib/admin-commands.js';

const details = { argv: ['/bin/echo', 'two words'], reason: 'example', cwd: '/tmp', timeoutSeconds: 10, pins: [] };
const fingerprint = createHash('sha256').update(JSON.stringify(details)).digest('hex');
const request = {
	...details,
	fingerprint,
	requestId: 'r',
	threadId: 'main',
	projectId: 'p',
	conversationId: 1,
	tries: 0,
	status: 'waiting' as const,
	createdAt: '',
	expiresAt: '',
};
const peer = createECDH('prime256v1');
const challenge = {
	type: 'admin.begin' as const,
	id: 'b',
	attempt: 'once',
	computer: 'host',
	user: 'sam',
	expiresAt: '',
	publicKey: peer.generateKeys('base64'),
	aad: JSON.stringify(['r', fingerprint, 'device', 1, 'once']),
};

test('literal argv has boundaries even around empty arguments and direction controls', () => {
	expect(['a', 'two words', '', '\n', '\u202e'].map(literal)).toEqual(['a', '"two words"', '""', '"\\n"', '"\\u202e"']);
});
test('reject changes to the displayed command, session or attempt', async () => {
	await verifyChallenge(request, challenge, 'device');
	await expect(verifyChallenge({ ...request, cwd: '/' }, challenge, 'device')).rejects.toThrow();
	await expect(verifyChallenge(request, challenge, 'other')).rejects.toThrow();
	await expect(verifyChallenge({ ...request, tries: 1 }, challenge, 'device')).rejects.toThrow();
});
test('the sheet says why a file was not checked', () => {
	const pin = { path: '/etc/demo', realPath: '/etc/demo', uid: 0, mode: 0o440, sha256: '', size: 2_100_000_000, stamp: '1' };
	expect(uncheckedReason({ ...pin, unchecked: 'unreadable' })).toStartWith('Only root can read it.');
	expect(uncheckedReason({ ...pin, unchecked: 'too_large' })).toStartWith('Too large to check (2.1 GB).');
	expect(uncheckedReason({ ...pin, unchecked: 'hidden' })).toBe(
		'Inside a folder only root can open. Nothing about it is checked.',
	);
});
test('the helper can open the web envelope and input bytes are wiped on success or error', async () => {
	const bytes = new TextEncoder().encode('synthetic');
	const sealed = Buffer.from(await sealPassword(challenge, bytes), 'base64');
	expect(bytes.every((b) => !b)).toBe(true);
	const key = peer.computeSecret(sealed.subarray(0, 65));
	const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(65, 77));
	decipher.setAAD(Buffer.from(challenge.aad));
	decipher.setAuthTag(sealed.subarray(-16));
	expect(Buffer.concat([decipher.update(sealed.subarray(77, -16)), decipher.final()]).toString()).toBe('synthetic');
	for (const invalid of ['a\n', 'a\r', 'a\0', 'a'.repeat(255)]) {
		const data = new TextEncoder().encode(invalid);
		await expect(sealPassword(challenge, data)).rejects.toThrow();
		expect(data.every((b) => !b)).toBe(true);
	}
});
