/**
 * Serves the newest checked private phone APK that the deploy kept (`deploy/candidate.sh`, `deploy/phone-apk.sh`).
 * The deploy publishes `<dir>/<commit>/{app.apk,build,checksum,committed-at}` and points `<dir>/latest` at the newest
 * promoted commit. Everything here is read-only: nothing is built, signed or installed on the host.
 *
 * Only backends whose private configuration names that directory advertise the `phone-updates` feature. The caller
 * authenticates the device before any method here runs.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

/** What the phone needs to decide, before it downloads anything. Every field is also checked on the phone. */
export type PhoneUpdateOffer = {
	schemaVersion: 1;
	/** The commit the APK was built from. */
	commit: string;
	/** Commit time in epoch seconds: the order builds of the same version code are compared by. */
	builtAt: number;
	packageName: string;
	versionCode: number;
	versionName: string;
	size: number;
	sha256: string;
	/** SHA-256 of the signing certificate, lowercase hex, as `apksigner` recorded when the deploy checked the build. */
	signerSha256: string;
	/** Same-origin path, relative to the backend. */
	path: string;
};

export type PhoneUpdatesOptions = {
	dir: string;
	/** When set, an APK from any other signer is never offered. */
	signerSha256?: string;
};

const COMMIT = /^[0-9a-f]{40,64}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const PACKAGE = /^[a-zA-Z0-9_.]+$/;
const MAX_APK_BYTES = 512 * 1024 * 1024;

export function phoneUpdatesDirectory(env: Readonly<Record<string, string | undefined>>): string | undefined {
	const dir = env.KEMIRI_PHONE_UPDATES_DIR?.trim();
	return dir ? dir : undefined;
}

export class PhoneUpdates {
	readonly #dir: string;
	readonly #signer: string | undefined;
	/** Hashing a 30 MB file for every check is wasteful; the key changes whenever the file does. */
	readonly #hashes = new Map<string, string>();

	constructor(options: PhoneUpdatesOptions) {
		this.#dir = options.dir;
		const signer = options.signerSha256?.trim().toLowerCase();
		if (signer !== undefined && signer !== "" && !HEX64.test(signer)) throw new Error("KEMIRI_PHONE_UPDATES_SIGNER_SHA256 must be 64 hex digits");
		this.#signer = signer || undefined;
	}

	/** The offer for the newest kept commit, or null when nothing complete and consistent is kept. */
	async current(): Promise<PhoneUpdateOffer | null> {
		let commit: string;
		try { commit = (await readFile(join(this.#dir, "latest"), "utf8")).trim(); } catch { return null; }
		return this.offer(commit);
	}

	async offer(commit: string): Promise<PhoneUpdateOffer | null> {
		if (!COMMIT.test(commit)) return null;
		const base = join(this.#dir, commit);
		try {
			const [build, checksum, committedAt, info] = await Promise.all([
				readFile(join(base, "build"), "utf8"), readFile(join(base, "checksum"), "utf8"),
				readFile(join(base, "committed-at"), "utf8"), stat(join(base, "app.apk")),
			]);
			const [built, signer, packageName, code, versionName] = build.trim().split(/\s+/);
			const sha256 = checksum.trim().split(/\s+/)[0]?.toLowerCase();
			const versionCode = Number(code);
			const builtAt = Number(committedAt.trim());
			if (!info.isFile() || info.size <= 0 || info.size > MAX_APK_BYTES || !built || !COMMIT.test(built) || !signer || !HEX64.test(signer) ||
				!packageName || !PACKAGE.test(packageName) || !Number.isSafeInteger(versionCode) || versionCode <= 0 ||
				!versionName || !sha256 || !HEX64.test(sha256) || !Number.isSafeInteger(builtAt) || builtAt <= 0) return null;
			if (this.#signer !== undefined && signer !== this.#signer) return null;
			// Never serve bytes that differ from what the deploy checked.
			const key = `${commit}:${info.size}:${info.mtimeMs}:${sha256}`;
			let actual = this.#hashes.get(key);
			if (actual === undefined) {
				actual = await hashFile(join(base, "app.apk"));
				this.#hashes.clear();
				this.#hashes.set(key, actual);
			}
			if (actual !== sha256) return null;
			return { schemaVersion: 1, commit: built, builtAt, packageName, versionCode, versionName, size: info.size, sha256, signerSha256: signer, path: `/phone-update/${commit}/app.apk` };
		} catch { return null; }
	}

	/** Serves one kept APK, honoring a single `Range` so an interrupted download can resume. */
	async serve(request: Request, commit: string): Promise<Response> {
		const offer = await this.offer(commit);
		if (!offer) return Response.json({ error: { code: "not_found" } }, { status: 404, headers: { "cache-control": "no-store" } });
		const headers: Record<string, string> = {
			"cache-control": "no-store", "content-type": "application/vnd.android.package-archive", "accept-ranges": "bytes",
			"x-content-type-options": "nosniff", etag: `"${offer.sha256}"`,
		};
		let start = 0;
		let end = offer.size - 1;
		let status = 200;
		const range = request.headers.get("range");
		if (range !== null) {
			const parsed = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
			const ifRange = request.headers.get("if-range");
			if (ifRange !== null && ifRange !== headers.etag) { /* The entity changed: send all of it. */ }
			else if (parsed && (parsed[1] !== "" || parsed[2] !== "")) {
				if (parsed[1] === "") { start = Math.max(0, offer.size - Number(parsed[2])); }
				else { start = Number(parsed[1]); if (parsed[2] !== "") end = Math.min(end, Number(parsed[2])); }
				if (!(start <= end) || start >= offer.size) return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${offer.size}` } });
				status = 206;
				headers["content-range"] = `bytes ${start}-${end}/${offer.size}`;
			}
		}
		headers["content-length"] = String(end - start + 1);
		if (request.method === "HEAD") return new Response(null, { status, headers });
		return new Response(Bun.file(join(this.#dir, commit, "app.apk")).slice(start, end + 1), { status, headers });
	}
}

async function hashFile(path: string): Promise<string> {
	const hash = createHash("sha256");
	for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
	return hash.digest("hex");
}

/** Maps a request path to the commit it names; `current` for the metadata route, null when it is not ours. */
export function phoneUpdateRoute(pathname: string): { kind: "offer" } | { kind: "apk"; commit: string } | null {
	if (pathname === "/phone-update") return { kind: "offer" };
	const match = /^\/phone-update\/([0-9a-f]{40,64})\/app\.apk$/.exec(pathname);
	return match ? { kind: "apk", commit: match[1]! } : null;
}
