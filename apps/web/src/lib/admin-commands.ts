import type { AdminRequest, ServerMessage } from '@kemiri/protocol';
import type { ClientRequest, HarnessClient } from '@kemiri/client';
import { formatBytes } from './artifacts.ts';

type AdminMessage = Extract<ClientRequest, { type: `admin.${string}` }>;
export type Challenge = Extract<ServerMessage, { type: 'admin.begin' }>;
export type AdminSettings = Extract<ServerMessage, { type: 'admin.settings.get' }>['settings'];

export async function adminRequest<T extends AdminMessage['type']>(
	client: HarnessClient,
	message: AdminMessage & { type: T },
) {
	const response = await client.request(message);
	if (response.type === 'error') throw Error(response.error.message);
	if (response.type !== message.type) throw Error('Unexpected response.');
	return response as Extract<ServerMessage, { type: T }>;
}

// JSON quoting makes argument boundaries, control characters and empty arguments visible.
export function literal(text: string) {
	return /^[a-zA-Z0-9_./:=,+@%-]+$/.test(text)
		? text
		: JSON.stringify(text).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** What the sheet says about a file whose contents are not pinned. */
export function uncheckedReason(pin: AdminRequest['pins'][number]) {
	if (pin.unchecked === 'hidden') return 'Inside a folder only root can open. Nothing about it is checked.';
	const why =
		pin.unchecked === 'unreadable'
			? 'Only root can read it.'
			: `Too large to check${pin.size ? ` (${formatBytes(pin.size)})` : ''}.`;
	return `${why} Before running, Kemiri only checks it is the same file, with the same size and times.`;
}

const encoder = new TextEncoder();
export async function verifyChallenge(r: AdminRequest, sheet: Challenge, session: string) {
	const { argv, reason, cwd, timeoutSeconds, pins } = r;
	const bytes = encoder.encode(JSON.stringify({ argv, reason, cwd, timeoutSeconds, pins }));
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	const fingerprint = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
	if (
		!session ||
		fingerprint !== r.fingerprint ||
		sheet.aad !== JSON.stringify([r.requestId, fingerprint, session, r.tries + 1, sheet.attempt])
	)
		throw Error('Approval no longer matches this command or device.');
}

// Takes ownership of password bytes. No JS string, password or key goes into a store.
export async function sealPassword(sheet: Challenge, password: Uint8Array<ArrayBuffer>) {
	try {
		if (!password.length || password.length > 254 || password.some((b) => b === 0 || b === 10 || b === 13))
			throw Error('Invalid password format.');
		const curve = { name: 'ECDH', namedCurve: 'P-256' };
		const peer = await crypto.subtle.importKey(
			'raw',
			Uint8Array.from(atob(sheet.publicKey), (c) => c.charCodeAt(0)),
			curve,
			false,
			[],
		);
		const pair = await crypto.subtle.generateKey(curve, false, ['deriveKey']);
		const key = await crypto.subtle.deriveKey(
			{ name: 'ECDH', public: peer },
			pair.privateKey,
			{ name: 'AES-GCM', length: 256 },
			false,
			['encrypt'],
		);
		const iv = crypto.getRandomValues(new Uint8Array(12));
		const ciphertext = await crypto.subtle.encrypt(
			{ name: 'AES-GCM', iv, additionalData: encoder.encode(sheet.aad) },
			key,
			password,
		);
		const point = await crypto.subtle.exportKey('raw', pair.publicKey);
		return btoa(String.fromCharCode(...new Uint8Array(point), ...iv, ...new Uint8Array(ciphertext)));
	} finally {
		password.fill(0);
	}
}
