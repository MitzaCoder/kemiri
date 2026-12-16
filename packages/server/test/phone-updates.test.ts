import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PhoneUpdates, phoneUpdateRoute } from "../src/phone-updates.ts";
import { authSetup, httpEnroll } from "./device-auth-test-support.ts";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

const built = "a".repeat(40);
const promoted = "b".repeat(40);
const signer = "c".repeat(64);
const bytes = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);
const sha = createHash("sha256").update(bytes).digest("hex");

/** The directory layout `deploy/candidate.sh` leaves behind, with synthetic names. */
async function kept(overrides: { build?: string; checksum?: string; apk?: Uint8Array; latest?: string | null } = {}) {
	const dir = await mkdtemp(join(tmpdir(), "phone-updates-"));
	roots.push(dir);
	await mkdir(join(dir, promoted));
	await writeFile(join(dir, promoted, "app.apk"), overrides.apk ?? bytes);
	await writeFile(join(dir, promoted, "build"), overrides.build ?? `${built} ${signer} com.example.app 1000008 0.1.0-pilot.8\n`);
	await writeFile(join(dir, promoted, "checksum"), overrides.checksum ?? `${sha}  app.apk\n`);
	await writeFile(join(dir, promoted, "committed-at"), "1780000000\n");
	if (overrides.latest !== null) await writeFile(join(dir, "latest"), `${overrides.latest ?? promoted}\n`);
	return dir;
}

test("routes only the exact metadata and APK paths", () => {
	expect(phoneUpdateRoute("/phone-update")).toEqual({ kind: "offer" });
	expect(phoneUpdateRoute(`/phone-update/${promoted}/app.apk`)).toEqual({ kind: "apk", commit: promoted });
	for (const path of ["/phone-update/", "/phone-update/../x/app.apk", `/phone-update/${promoted}/other.apk`, "/phone-update/HEAD/app.apk", `/phone-update/${promoted}/app.apk/x`])
		expect(phoneUpdateRoute(path)).toBeNull();
});

test("offers the newest kept APK with its recorded facts", async () => {
	const updates = new PhoneUpdates({ dir: await kept() });
	expect(await updates.current()).toEqual({
		schemaVersion: 1, commit: built, builtAt: 1780000000, packageName: "com.example.app", versionCode: 1000008, versionName: "0.1.0-pilot.8",
		size: 1000, sha256: sha, signerSha256: signer, path: `/phone-update/${promoted}/app.apk`,
	});
});

test("offers nothing when the kept entry is missing, damaged or from another signer", async () => {
	expect(await new PhoneUpdates({ dir: await kept({ latest: null }) }).current()).toBeNull();
	expect(await new PhoneUpdates({ dir: await kept({ latest: "../../etc" }) }).current()).toBeNull();
	expect(await new PhoneUpdates({ dir: await kept({ latest: "d".repeat(40) }) }).current()).toBeNull();
	expect(await new PhoneUpdates({ dir: await kept({ checksum: `${"0".repeat(64)}  app.apk\n` }) }).current()).toBeNull();
	expect(await new PhoneUpdates({ dir: await kept({ build: `${built} nothex com.example.app 1 1.0\n` }) }).current()).toBeNull();
	expect(await new PhoneUpdates({ dir: await kept({ build: `${built} ${signer} bad/package 1 1.0\n` }) }).current()).toBeNull();
	expect(await new PhoneUpdates({ dir: await kept(), signerSha256: "e".repeat(64) }).current()).toBeNull();
	expect(await new PhoneUpdates({ dir: await kept(), signerSha256: signer.toUpperCase() }).current()).not.toBeNull();
	expect(() => new PhoneUpdates({ dir: "/unused", signerSha256: "short" })).toThrow();
});

test("serves the bytes, a range and a resumed tail, and refuses impossible ranges", async () => {
	const updates = new PhoneUpdates({ dir: await kept() });
	const get = (headers: Record<string, string> = {}, method = "GET") => updates.serve(new Request("http://localhost/x", { method, headers }), promoted);
	const whole = await get();
	expect(whole.status).toBe(200);
	expect(whole.headers.get("accept-ranges")).toBe("bytes");
	expect(new Uint8Array(await whole.arrayBuffer())).toEqual(bytes);
	const part = await get({ range: "bytes=100-199" });
	expect(part.status).toBe(206);
	expect(part.headers.get("content-range")).toBe("bytes 100-199/1000");
	expect(new Uint8Array(await part.arrayBuffer())).toEqual(bytes.slice(100, 200));
	const tail = await get({ range: "bytes=900-" });
	expect(tail.headers.get("content-range")).toBe("bytes 900-999/1000");
	expect(new Uint8Array(await tail.arrayBuffer())).toEqual(bytes.slice(900));
	expect(new Uint8Array(await (await get({ range: "bytes=-10" })).arrayBuffer())).toEqual(bytes.slice(990));
	expect((await get({ range: "bytes=1000-" })).status).toBe(416);
	expect((await get({ range: "bytes=5-2" })).status).toBe(416);
	expect((await get({ range: "bytes=0-4", "if-range": '"other"' })).status).toBe(200);
	const head = await get({}, "HEAD");
	expect(head.headers.get("content-length")).toBe("1000");
	expect(await head.text()).toBe("");
	expect((await updates.serve(new Request("http://localhost/x"), "d".repeat(40))).status).toBe(404);
});

test("refuses to serve bytes that differ from the checked checksum", async () => {
	const updates = new PhoneUpdates({ dir: await kept({ checksum: `${"1".repeat(64)}  app.apk\n` }) });
	expect((await updates.serve(new Request("http://localhost/x"), promoted)).status).toBe(404);
});

test("the backend gates the offer and the APK by device sign-in and advertises the feature only when configured", async () => {
	const dir = await kept();
	const s = await authSetup({ phoneUpdates: { dir } });
	const credentials = await httpEnroll(s);
	const apkUrl = `${s.server.url}/phone-update/${promoted}/app.apk`;
	const signal = () => AbortSignal.timeout(4000);
	for (const url of [`${s.server.url}/phone-update`, apkUrl]) {
		const anonymous = await fetch(url, { signal: signal() });
		expect(anonymous.status).toBe(401);
		expect(await anonymous.json()).toMatchObject({ error: { code: "auth_required" } });
		expect((await fetch(url, { headers: { authorization: "Bearer aiki_s1.not-a-session" }, signal: signal() })).status).toBe(401);
		expect((await fetch(url, { headers: { authorization: `Bearer ${credentials.accessToken}`, origin: "https://evil.example.net" }, signal: signal() })).status).toBe(403);
		expect((await fetch(url, { method: "POST", headers: { authorization: `Bearer ${credentials.accessToken}` }, signal: signal() })).status).toBe(405);
	}
	const headers = { authorization: `Bearer ${credentials.accessToken}` };
	const offer = await fetch(`${s.server.url}/phone-update`, { headers, signal: signal() });
	expect(offer.status).toBe(200);
	expect(offer.headers.get("cache-control")).toBe("no-store");
	expect(await offer.json()).toMatchObject({ offer: { commit: built, sha256: sha, size: 1000, path: `/phone-update/${promoted}/app.apk` } });
	const apk = await fetch(apkUrl, { headers: { ...headers, range: "bytes=10-19" }, signal: signal() });
	expect(apk.status).toBe(206);
	expect(new Uint8Array(await apk.arrayBuffer())).toEqual(bytes.slice(10, 20));
	// Its commit is kept, so only a name that exists answers; a path walk never leaves the directory.
	expect((await fetch(`${s.server.url}/phone-update/${"d".repeat(40)}/app.apk`, { headers, signal: signal() })).status).toBe(404);
	expect((await fetch(`${s.server.url}/phone-update/..%2f..%2fetc/app.apk`, { headers, signal: signal() })).status).not.toBe(200);
	expect(s.server.features).toContain("phone-updates");
	await s.cleanup();
	const plain = await authSetup({ phoneUpdates: false });
	const other = await httpEnroll(plain);
	expect(plain.server.features).not.toContain("phone-updates");
	expect((await fetch(`${plain.server.url}/phone-update`, { headers: { authorization: `Bearer ${other.accessToken}` }, signal: signal() })).status).toBe(404);
});
