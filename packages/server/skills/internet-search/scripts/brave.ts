import { dlopen } from 'bun:ffi';
import { constants, openSync, fstatSync, writeSync, closeSync } from 'node:fs';
import { STATUS_CODES } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

// Share the original CLI's advisory lock across isolated homes and temporary directories.
const libc = dlopen(process.platform === 'darwin' ? 'libSystem.B.dylib' : 'libc.so.6', {
	flock: { args: ['i32','i32'], returns: 'i32' },
});
async function pacedRequest(lock: string, request: Request) {
	const fd = openSync(lock, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
	try {
		const { signal } = request;
		while (libc.symbols.flock(fd, 2 | 4) !== 0) await sleep(50, undefined, { signal }); // LOCK_EX | LOCK_NB
		const info = fstatSync(fd);
		if (!info.isFile() || info.uid !== process.getuid!() || info.nlink !== 1 || info.mode & 0o077) throw Error('Unsafe Brave pacing file');
		const delay = Math.min(1100, 1100 + info.mtimeMs - Date.now());
		if (info.size && delay > 0) await sleep(delay, undefined, { signal });
		writeSync(fd, new Uint8Array([1]), 0, 1, 0);
		return await fetch(request);
	} finally { closeSync(fd); }
}

export async function requestBrave(params: URLSearchParams, key: string,
	lock = `/tmp/brave-search-${process.getuid!()}.lock`, endpoint = 'https://api.search.brave.com/res/v1/web/search') {
	const signal = AbortSignal.timeout(30000);
	for (let attempt = 0; ; attempt++) {
		let response: Response, body: string;
		try {
			response = await pacedRequest(lock, new Request(`${endpoint}?${params}`, {
				signal, redirect: 'manual', headers: { Accept: 'application/json', 'X-Subscription-Token': key },
			}));
			body = await response.text();
		} catch { throw Error('Brave request failed or timed out'); }
		function windowValue(name: string, index: number) {
			const field = response.headers.get(name)?.split(',')[index]?.trim();
			return field && /^\d+$/.test(field) ? Number(field) : -1;
		}
		const remaining = windowValue('X-RateLimit-Remaining', 1), limit = windowValue('X-RateLimit-Limit', 1);
		if (remaining >= 0 && remaining * 10 < limit) console.error(`Brave monthly quota: ${remaining} of ${limit} requests left.`);
		if (response.ok) return body;
		let code: unknown;
		try { code = JSON.parse(body)?.error?.code; } catch { /* Do not echo errors from the server. */ }
		if (response.status === 429 && code === 'RATE_LIMITED' && remaining !== 0 && attempt < 3) {
			const seconds = Math.max(1, windowValue('X-RateLimit-Reset', 0), windowValue('Retry-After', 0));
			if (seconds <= 30) {
				await sleep(seconds * 1000 + Math.random() * 200, undefined, { signal });
				continue;
			}
		}
		const reason = typeof code === 'string' && ['RATE_LIMITED','QUOTA_LIMITED','USAGE_LIMIT_EXCEEDED','CREDIT_EXHAUSTED'].includes(code) ? code : STATUS_CODES[response.status] ?? 'Request failed';
		throw Error(`Brave HTTP ${response.status}: ${reason}`);
	}
}
