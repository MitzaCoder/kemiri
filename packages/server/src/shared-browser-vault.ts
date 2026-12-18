import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BrowserSignedInRequest } from "@kemiri/protocol";
import { writeFileAtomicSync } from "./fs-json.ts";

export type SignInChange = NonNullable<BrowserSignedInRequest["change"]>;
export type Credentials = { username: string; password: string; authenticator?: string };
type Entry = Credentials & { rule: NonNullable<SignInChange["rule"]>; history: { at: string; taskId?: string; completed: boolean }[] };

export function exactOrigin(address: string): string {
	const url = new URL(address);
	if (url.username || url.password || !(url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) throw Error();
	return url.origin;
}

/** RFC 6238, the usual six digits, SHA-1 and 30 second period. */
export function authenticatorCode(secret: string, now = Date.now()): string {
	const key = secret.toUpperCase().replace(/\s/g, "").replace(/=+$/, "");
	if (!/^[A-Z2-7]{16,}$/.test(key)) throw Error();
	let bits = 0, pending = 0;
	const bytes = [];
	for (const char of key) {
		pending = pending << 5 | "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(char);
		bits += 5;
		if (bits >= 8) { bits -= 8; bytes.push(pending >> bits & 255); }
	}
	if (bits >= 5 || (pending & ((1 << bits) - 1))) throw Error();
	const counter = Buffer.alloc(8);
	counter.writeBigUInt64BE(BigInt(Math.floor(now / 30000)));
	const hash = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
	return String((hash.readUInt32BE(hash[19]! & 15) & 0x7fffffff) % 1000000).padStart(6, "0");
}

/** Read only for a request. Synchronous read-modify-replace prevents concurrent paired clients losing updates. */
export class SignInVault {
	readonly #file: string;
	readonly #key: string;
	constructor(directory: string, configDir: string) {
		this.#file = join(directory, "sign-ins.enc");
		this.#key = join(configDir, "browser-sign-ins.key");
	}
	#read(): Record<string, Entry> {
		if (!existsSync(this.#file)) return {};
		const data = readFileSync(this.#file);
		const decipher = createDecipheriv("aes-256-gcm", readFileSync(this.#key), data.subarray(0, 12));
		decipher.setAuthTag(data.subarray(12, 28));
		return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString());
	}
	#write(entries: Record<string, Entry>): void {
		if (!existsSync(this.#key)) writeFileAtomicSync(this.#key, randomBytes(32), { exclusive: true });
		const nonce = randomBytes(12);
		const cipher = createCipheriv("aes-256-gcm", readFileSync(this.#key), nonce);
		const encrypted = Buffer.concat([cipher.update(JSON.stringify(entries)), cipher.final()]);
		writeFileAtomicSync(this.#file, Buffer.concat([nonce, cipher.getAuthTag(), encrypted]));
	}
	list() {
		return Object.entries(this.#read()).map(([origin, entry]) => ({ origin, rule: entry.rule, history: entry.history, authenticator: !!entry.authenticator }));
	}
	get(origin: string) { return this.#read()[exactOrigin(origin)]; }
	change(change: SignInChange): void {
		const origin = exactOrigin(change.origin);
		const entries = this.#read();
		const previous = entries[origin];
		const { action, username, password, rule, authenticator } = change;
		if (action === "forget") delete entries[origin];
		else if (action === "rule" && previous && rule) previous.rule = rule;
		else if ((action === "save" || action === "remember") && username && password) {
			if (authenticator) authenticatorCode(authenticator);
			entries[origin] = { username, password, rule: rule ?? "ask", history: previous?.history ?? [], ...(authenticator ? { authenticator } : {}) };
		} else throw Error();
		this.#write(entries);
	}
	record(origin: string, completed: boolean, taskId?: string): void {
		const entries = this.#read();
		const entry = entries[origin];
		if (!entry) return;
		entry.history.unshift({ at: new Date().toISOString(), completed, ...(taskId ? { taskId } : {}) });
		this.#write(entries);
	}
}
