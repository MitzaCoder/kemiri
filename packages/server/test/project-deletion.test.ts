/** Deleting a whole project, with real files: what goes, what stays, and what every kind of interruption leaves. */
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import type { SetTimer } from "@earendil-works/pi-durable";
import type { ProjectsDeletePreviewResponse, ProjectsDeletionEvent } from "@kemiri/protocol";
import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, readdir, readFile, readlink, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { artifactCopyFolder } from "../src/artifact-copy.ts";
import { childEnvironment } from "../src/child-environment.ts";
import { erasableProjectFolder, eraseTree } from "../src/project-erase.ts";
import { createSetup, TestClient, type TestSetup } from "./support.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

const model = { provider: "faux", modelId: "faux-1" };
const exists = (path: string) => lstat(path).then(() => true, () => false);

async function run(command: string, cwd: string, ...args: string[]) {
	const identity = command === "jj" ? ["--config", "user.name=Test", "--config", "user.email=test@example.com"] : [];
	const child = Bun.spawn([command, ...identity, ...args], { cwd, env: childEnvironment(), stdout: "pipe", stderr: "pipe", timeout: 60_000 });
	const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
	expect({ code, args, stderr: code ? stderr : "" }).toEqual({ code: 0, args, stderr: "" });
	return stdout;
}

async function until(check: () => Promise<boolean> | boolean, what = "a condition", detail?: () => string) {
	for (const start = Date.now(); Date.now() - start < 30_000;) {
		if (await check()) return;
		await Bun.sleep(25);
	}
	throw new Error(`timed out waiting for ${what}${detail ? `: ${detail()}` : ""}`);
}

/** Every path below a folder with its kind, mode and contents. */
async function tree(root: string, skip: (path: string) => boolean = () => false): Promise<Record<string, string>> {
	const found: Record<string, string> = {};
	const walk = async (folder: string) => {
		for (const name of (await readdir(folder)).sort()) {
			const path = join(folder, name), key = relative(root, path), info = await lstat(path);
			if (skip(key)) continue;
			if (info.isDirectory()) { found[key] = `folder ${info.mode}`; await walk(path); }
			else if (!info.isFile() && !info.isSymbolicLink()) found[key] = "socket";
			else if (info.isSymbolicLink()) found[key] = `link ${await readlink(path)}`;
			else found[key] = `file ${info.mode} ${createHash("sha256").update(await readFile(path)).digest("hex")}`;
		}
	};
	await walk(root);
	return found;
}

async function fixture(options: Parameters<typeof createSetup>[0] = {}) {
	let now = Date.UTC(2026, 9, 30, 12);
	const timers = new Set<() => void>();
	const test: TestSetup = await createSetup({ now: () => now, boardEditDebounceMs: 60_000, projectDeletionRetryMs: 50, ...options,
		setTimer: ((fn: () => void, delay: number) => {
			if (delay === 10_000) timers.add(fn);
			return () => { timers.delete(fn); };
		}) as unknown as SetTimer });
	cleanups.push(test.cleanup);
	// The one rule of this file: never anything but the temporary data directory.
	expect(test.dataDir.startsWith(test.root)).toBe(true);
	const connect = async () => {
		const client = await TestClient.open(test.server);
		cleanups.push(async () => client.close());
		await client.hello();
		return client;
	};
	let client = await connect();
	const f = {
		test, connect,
		get client() { return client; },
		get manager() { return test.server.manager; },
		get timers() { return timers; },
		projectData: (id: string) => join(test.dataDir, "projects", id),
		async add(name: string, folder = join(test.root, name)) {
			await mkdir(folder, { recursive: true });
			if (!await exists(join(folder, "code.txt"))) await writeFile(join(folder, "code.txt"), `code of ${name}`);
			const added = await client.request({ type: "projects.add", path: folder });
			if (added.type !== "projects.add") throw new Error(JSON.stringify(added));
			await client.request({ type: "projects.configure", projectId: added.project.id, coordinatorModel: model, workerModels: [model] });
			return { id: added.project.id, folder };
		},
		async preview(projectId: string) {
			const response = await client.request({ type: "projects.deletePreview", projectId }, 60_000);
			if (response.type !== "projects.deletePreview") throw new Error(JSON.stringify(response));
			return response as ProjectsDeletePreviewResponse;
		},
		delete: (projectId: string, operationId = "op-1", from = client) => from.request({ type: "projects.delete", projectId, operationId }),
		pass() { now += 10_000; for (const fn of [...timers]) fn(); timers.clear(); },
		event: (status: string, from = client, erasing?: boolean) => from.waitFor(message => message.type === "projects.deletion" && message.status === status
			&& (erasing === undefined || message.erasing === erasing), 30_000) as Promise<ProjectsDeletionEvent>,
		async remove(projectId: string) {
			expect(await f.delete(projectId, `remove-${projectId}`)).toMatchObject({ type: "projects.delete", status: "pending" });
			f.pass();
			await client.waitFor(message => message.type === "projects.deletion" && message.projectId === projectId && message.status === "deleted" && message.erasing === false, 30_000);
		},
		async restart() { client.close(); await test.restart(); client = await connect(); },
		listed: async () => {
			const response = await client.request({ type: "projects.list" });
			if (response.type !== "projects.list") throw new Error(JSON.stringify(response));
			return response.projects.map(project => project.id);
		},
	};
	return f;
}

/** What the services outside the project's folder keep about it, written as they write it, while the backend is stopped. */
async function seedOutside(dataDir: string, id: string, checkout: string) {
	const write = async (path: string, value: unknown) => { await mkdir(dirname(join(dataDir, path)), { recursive: true }); await writeFile(join(dataDir, path), JSON.stringify(value), { mode: 0o600 }); };
	const read = async (path: string) => JSON.parse(await readFile(join(dataDir, path), "utf8").catch(() => "{}")) as Record<string, unknown>;
	const at = new Date().toISOString();
	await write("mcp/servers.json", { servers: [], approvals: [], projects: { [id]: [] } });
	await write("skills/projects.json", { [id]: { pack: null } });
	await write("skills/seen.json", { [id]: { pack: 1 } });
	await write("browser/settings.json", { version: 1, screen: { mode: "laptop" }, enabled: false, projects: { [id]: { enabled: true, roles: [] } } });
	await write("admin/requests.json", { enabled: true, failures: 0, retryAt: 0, projects: [{ projectId: id, roles: [] }], requests: [{ requestId: "r1", projectId: id, conversationId: 1, threadId: "main",
		argv: ["true"], reason: "zebra-orchard", cwd: checkout, timeoutSeconds: 1, fingerprint: "x", pins: [], createdAt: at, expiresAt: at, tries: 0, status: "ran" }] });
	await write("command-episodes.json", { version: 1, episodes: [{ id: "e1", startedAt: at, endedAt: at, commands: [{ command: "make", agent: { projectId: id, label: "zebra-orchard" } }] }] });
	await write("usage-drain-investigation.json", { version: 1, incidents: [{ id: "d1", providerLogin: "faux", label: "Faux", forecast: { limit: { name: "week" } }, deadline: Date.now() + 1e9, since: at, phase: "keep",
		spenders: [{ projectId: id, label: "zebra-orchard" }], stopTargets: [{ projectId: id }] }] });
	await write("official-agents/antigravity/" + "a".repeat(64) + ".json", { projectId: id, sessionId: "session-0123456789abcdef", cwd: checkout, modelId: "m", loginMode: "personal", turns: {} });
	await write("official-agents/antigravity/profile/store/kind/session-0123456789abcdef.db", { cwd: checkout });
	const maintenance = await read("memory-maintenance.json");
	await write("memory-maintenance.json", { ...maintenance, scopes: { ...maintenance.scopes as object, [`project:${id}`]: {} } });
	await write(`pull-review-drafts/posting-${createHash("sha256").update(JSON.stringify(id)).digest("hex")}.json`, { projectId: id });
}

/** Fills a project with one of everything a test can make without a provider. */
async function fill(f: Awaited<ReturnType<typeof fixture>>, id: string) {
	const { runtime } = await f.manager.open(id);
	const { id: threadId } = await runtime.threads.create({ title: "Packing", area: "Pack boxes." }, "create-packing");
	const data = f.projectData(id);
	await mkdir(join(data, "memory"), { recursive: true });
	await writeFile(join(data, "memory", "boxes.md"), "---\ntitle: Boxes\n---\nBoxes are brown.\n");
	await mkdir(join(data, "attachments"), { recursive: true });
	await writeFile(join(data, "attachments", "photo.bin"), "x".repeat(5000));
	return { threadId, checkout: (await runtime.threads.record(threadId))!.checkout };
}

describe("deleting a project", () => {
	it("previews without writing, then erases the project and leaves the code and the other project as they were", async () => {
		const f = await fixture();
		const other = await f.add("other"), own = await f.add("orchard");
		await fill(f, other.id);
		await fill(f, own.id);
		const code = await tree(own.folder), otherCode = await tree(other.folder);
		const preview = await f.preview(own.id);
		expect(preview).toMatchObject({ projectId: own.id, name: "orchard", storeReadable: true, erased: { coordinators: 2, memoryNotes: 1 },
			kept: { codeFolder: own.folder, codeFolderExists: true, sameFolderProjects: [] } });
		expect(preview.blocked).toBeUndefined();
		expect(preview.erased.bytes).toBeGreaterThan(5000);
		expect(await f.listed()).toContain(own.id);
		const attachments = join(f.projectData(other.id), "attachments"), kept = await tree(attachments);
		await f.remove(own.id);
		expect(await tree(own.folder)).toEqual(code);
		expect(await tree(other.folder)).toEqual(otherCode);
		expect(await tree(attachments)).toEqual(kept);
		expect(await f.listed()).toEqual([other.id]);
		expect(await exists(join(f.test.dataDir, "deleted-projects"))).toBe(false);
		// An empty file keeps the place, so nothing late can make the folder again. The next start removes it.
		expect((await lstat(f.projectData(own.id))).size).toBe(0);
		expect((await f.client.request({ type: "threads.list", projectId: own.id }))).toMatchObject({ type: "error", error: { code: "unknown_project", message: "This project was deleted." } });
		await f.restart();
		expect(await exists(f.projectData(own.id))).toBe(false);
		expect(await f.listed()).toEqual([other.id]);
		const { runtime } = await f.manager.open(other.id);
		expect(await runtime.threads.list()).toHaveLength(2);
	}, 90_000);

	it("leaves nothing in the data directory that names or belongs to the project", async () => {
		const f = await fixture();
		// Files the backend itself makes at its first start are there before the project.
		await f.restart();
		const before = Object.keys(await tree(f.test.dataDir));
		const own = await f.add("zebra-orchard");
		const { checkout } = await fill(f, own.id);
		const outside = async () => {
			const found = await tree(f.test.dataDir, path => path.startsWith("projects"));
			const holding: string[] = [];
			for (const [path, kind] of Object.entries(found)) if (kind.startsWith("file") && (await readFile(join(f.test.dataDir, path))).includes(own.id)) holding.push(path);
			return holding;
		};
		const artifact = await f.manager.artifacts!.save({ projectId: own.id, sourcePath: join(f.projectData(own.id), "attachments", "photo.bin"), title: "zebra-orchard photo", threadId: "main", workerId: null, taskId: null });
		const copy = join(tmpdir(), artifactCopyFolder(f.test.dataDir, own.id, artifact.id, 1));
		await mkdir(copy);
		cleanups.push(() => rm(copy, { recursive: true, force: true }));
		await f.test.server.memory.write({ target: { scope: "global" }, fileId: "shared-boxes", title: "Boxes", text: "Boxes are brown.", create: true, source: { projectId: own.id, conversationId: 1, entryId: null } });
		f.test.server.requestLog!.store.insert({ at: Date.UTC(2026, 9, 30, 12), projectId: own.id, conversationId: 1, kind: "worker", threadId: "main", workerId: "zebra-orchard-worker", taskId: "T1", scheduleId: null,
			provider: "faux", model: "faux-1", stopReason: "stop", input: 10, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, output: 100, cost: 0.25, costInput: 0, costCacheRead: 0, costCacheWrite: 0, costOutput: 0,
			promptTokens: 0, idleMs: null, missTokens: 0, missCost: 0, missReason: null, wake: "user", retention: "short", changes: [], source: "live", durationMs: null } as never);
		await f.test.server.stop();
		await seedOutside(f.test.dataDir, own.id, checkout);
		await f.restart();
		expect((await outside()).length).toBeGreaterThan(9);
		expect((await f.preview(own.id)).kept.globalNotes).toBe(1);
		await f.remove(own.id);
		expect(await exists(copy)).toBe(false);
		await f.restart();
		expect(await f.test.server.memory.scope({ scope: "global" }).read("shared-boxes")).toMatchObject({ body: "Boxes are brown.", file: { source: null } });
		let left: string[] = [];
		await until(async () => (left = await outside().catch(() => ["files moved meanwhile"])).length === 0, "the rewritten files", () => left.join(", "));
		const usage = new Database(join(f.test.dataDir, "request-log-v3.sqlite"), { readonly: true });
		expect(usage.query("SELECT project_id, worker_id, task_id, cost FROM requests").all()).toEqual([{ project_id: "deleted-projects", worker_id: null, task_id: null, cost: 0.25 }]);
		usage.close();
		await f.test.server.stop();
		const after = await tree(f.test.dataDir);
		// A new entry here is a new kind of leftover: erase it in project-deletion.ts, or explain it in DESIGN.md.
		const backendOwn = /^(activity-|storage-(summary\.json|trees\.zst)$|request-log-v3\.sqlite|global(\/|$)|memory-maintenance\.json$|notifications(\/|$)|artifacts-secret$|admin(\/|$)|browser(\/|$)|mcp(\/|$)|skills(\/|$)|official-agents(\/antigravity(\/profile(\/store(\/kind)?)?)?)?$|usage-drain-investigation\.json$|command-episodes\.json$|pull-review-drafts$|auth\.|command-pids|disks\.json$)/;
		expect(Object.keys(after).filter(path => !before.includes(path) && !backendOwn.test(path))).toEqual([]);
		for (const [path, kind] of Object.entries(after)) {
			expect(path).not.toContain(own.id);
			if (!kind.startsWith("file")) continue;
			const bytes = await readFile(join(f.test.dataDir, path));
			expect({ path, holds: bytes.includes("zebra-orchard") || bytes.includes(own.id) }).toEqual({ path, holds: false });
		}
	}, 90_000);

	it("gives the same folder a new, empty project afterwards, and can delete the last one", async () => {
		const f = await fixture();
		const own = await f.add("orchard");
		await fill(f, own.id);
		await f.remove(own.id);
		expect(await f.listed()).toEqual([]);
		const again = await f.add("orchard");
		expect(again.id).not.toBe(own.id);
		expect((await f.preview(again.id)).erased).toMatchObject({ coordinators: 1, memoryNotes: 0 });
	}, 60_000);

	it("deletes closed and archived projects, one without its code folder, and one whose store cannot be opened", async () => {
		const f = await fixture();
		const closed = await f.add("closed"), archived = await f.add("archived"), missing = await f.add("missing"), broken = await f.add("broken");
		expect(await f.client.request({ type: "projects.configure", projectId: archived.id, archived: true })).not.toMatchObject({ type: "error" });
		await f.restart();
		await rm(missing.folder, { recursive: true });
		for (const name of ["session.sqlite-wal", "session.sqlite-shm"]) await rm(join(f.projectData(broken.id), name), { force: true });
		await writeFile(join(f.projectData(broken.id), "session.sqlite"), "this is not a store");
		expect((await f.preview(broken.id)).storeReadable).toBe(false);
		expect((await f.preview(missing.id)).kept.codeFolderExists).toBe(false);
		for (const { id } of [closed, archived, missing, broken]) await f.remove(id);
		expect(await f.listed()).toEqual([]);
		expect(await readFile(join(closed.folder, "code.txt"), "utf8")).toBe("code of closed");
		expect(await exists(missing.folder)).toBe(false);
	}, 90_000);
});

describe("undo and other devices", () => {
	it("undoes on another device, and a restart inside the ten seconds cancels", async () => {
		const f = await fixture();
		const own = await f.add("orchard");
		await fill(f, own.id);
		const phone = await f.connect();
		expect(await f.delete(own.id)).toMatchObject({ status: "pending" });
		await f.event("pending", phone);
		// A device that connects now hears of it too, and a second delete does not start another.
		const late = await f.connect();
		await f.event("pending", late);
		expect(await f.delete(own.id, "op-2", phone)).toMatchObject({ type: "error", error: { code: "project_busy" } });
		expect(await phone.request({ type: "projects.undoDelete", projectId: own.id, operationId: "op-1" })).toMatchObject({ status: "cancelled" });
		await f.event("cancelled");
		f.pass();
		expect(await f.listed()).toEqual([own.id]);
		await f.delete(own.id, "op-3");
		await f.restart();
		f.pass();
		await Bun.sleep(100);
		expect(await f.listed()).toEqual([own.id]);
		expect(await exists(join(f.projectData(own.id), "session.sqlite"))).toBe(true);
		expect(await f.client.request({ type: "projects.undoDelete", projectId: own.id, operationId: "op-3" })).toMatchObject({ type: "error" });
	}, 60_000);

	it("goes on when another device archives the project meanwhile, and answers every device after it", async () => {
		const f = await fixture();
		const own = await f.add("orchard");
		const phone = await f.connect();
		await phone.request({ type: "threads.list", projectId: own.id });
		await f.delete(own.id);
		await phone.request({ type: "projects.configure", projectId: own.id, archived: true });
		f.pass();
		await f.event("deleted", phone, false);
		for (const request of [{ type: "projects.configure", archived: false }, { type: "projects.delete", operationId: "op-9" }, { type: "projects.deletePreview" }, { type: "schedules.list" }]) {
			expect(await phone.request({ ...request, projectId: own.id })).toMatchObject({ type: "error", error: { code: "unknown_project" } });
		}
		const at = phone.messages.length;
		await Bun.sleep(300);
		expect(phone.messages.slice(at).filter(message => JSON.stringify(message).includes(own.id))).toEqual([]);
	}, 60_000);

	it("keeps late writes from making the folder again", async () => {
		const f = await fixture();
		const own = await f.add("orchard");
		await fill(f, own.id);
		await f.remove(own.id);
		const folder = f.projectData(own.id);
		await expect(mkdir(join(folder, "artifacts"), { recursive: true })).rejects.toThrow();
		await expect(f.manager.open(own.id)).rejects.toThrow("This project was deleted.");
		expect(() => f.manager.store.projectDir(own.id)).toThrow("This project was deleted.");
		expect((await fetch(`${f.test.server.url}/artifacts/${own.id}/x`)).status).toBe(410);
		expect((await lstat(folder)).isFile()).toBe(true);
	}, 60_000);
});

describe("a stop at any moment after the record", () => {
	/** A finished project folder and the record a deletion would have written, with the backend stopped. */
	async function stopped() {
		const f = await fixture();
		const other = await f.add("other"), own = await f.add("orchard");
		await fill(f, own.id);
		const code = await tree(own.folder);
		await f.test.server.stop();
		const aside = join(f.test.dataDir, "deleted-projects", own.id);
		const record = JSON.stringify({ version: 1, id: own.id, name: "orchard", path: own.folder, operationId: "op-1", at: new Date().toISOString(),
			apps: [], workerIds: [], lastConversationId: 9, repos: [], unusedRepos: [] });
		return { f, own, other, code, aside, folder: f.projectData(own.id), record };
	}
	type Stopped = Awaited<ReturnType<typeof stopped>>;
	const finishes = async ({ f, own, other, code, folder }: Stopped) => {
		await f.restart();
		expect(await f.listed()).toEqual([other.id]);
		await until(async () => !await exists(join(f.test.dataDir, "deleted-projects")), "the erase");
		await f.restart();
		expect(await exists(folder)).toBe(false);
		expect(await f.listed()).toEqual([other.id]);
		expect(await tree(own.folder)).toEqual(code);
	};
	const steps: Record<string, (s: Stopped) => Promise<void>> = {
		"the record was written": async s => { await mkdir(s.aside, { recursive: true }); await writeFile(join(s.aside, "record.json"), s.record); },
		"the folder was moved": async s => { await steps["the record was written"]!(s); await rename(s.folder, join(s.aside, "files")); },
		"the empty file took its place": async s => { await steps["the folder was moved"]!(s); await writeFile(s.folder, ""); },
		"a late write made the folder again, so files are erased in place": async s => { await steps["the folder was moved"]!(s); await mkdir(s.folder); await writeFile(join(s.folder, "late.txt"), "late"); },
		"half of the files were erased": async s => { await steps["the empty file took its place"]!(s); await rm(join(s.aside, "files", "project.json")); await rm(join(s.aside, "files", "session.sqlite")); },
		"all files were erased": async s => { await steps["the empty file took its place"]!(s); await rm(join(s.aside, "files"), { recursive: true }); },
		"the record was erased": async s => { await rm(s.folder, { recursive: true }); await writeFile(s.folder, ""); await mkdir(s.aside, { recursive: true }); },
		"the disk lost the record but kept the move": async s => { await steps["the folder was moved"]!(s); await writeFile(join(s.aside, "record.json"), ""); },
	};
	for (const [name, step] of Object.entries(steps)) it(`finishes when ${name}`, async () => {
		const s = await stopped();
		await step(s);
		await finishes(s);
	}, 90_000);

	it("keeps the project when only the place for the record was made", async () => {
		const s = await stopped();
		await mkdir(s.aside, { recursive: true });
		await writeFile(join(s.aside, "record.json.1.tmp"), "{");
		await s.f.restart();
		expect((await s.f.listed()).sort()).toEqual([s.own.id, s.other.id].sort());
	}, 60_000);
});

describe("what may be erased", () => {
	it("refuses code inside the project's data, data inside the code, and links", async () => {
		const f = await fixture();
		const data = f.test.dataDir, own = await f.add("orchard");
		await expect(erasableProjectFolder(data, own.id, join(f.projectData(own.id), "workspaces"), [])).rejects.toThrow();
		await expect(erasableProjectFolder(data, own.id, own.folder, [join(f.projectData(own.id), "attachments")])).rejects.toThrow();
		await expect(erasableProjectFolder(data, own.id, f.test.root, [])).rejects.toThrow();
		const linked = join(f.test.root, "linked-code");
		await symlink(f.projectData(own.id), linked);
		await expect(erasableProjectFolder(data, own.id, linked, [])).rejects.toThrow();
		for (const id of ["..", ".", "", "a/b"]) await expect(erasableProjectFolder(data, id, own.folder, [])).rejects.toThrow();
		await symlink(own.folder, join(data, "projects", "a-link"));
		await expect(erasableProjectFolder(data, "a-link", join(f.test.root, "nowhere"), [])).rejects.toThrow();
		expect(await readFile(join(own.folder, "code.txt"), "utf8")).toBe("code of orchard");
	}, 60_000);

	it("erases links without following them, and folders nobody may write to", async () => {
		const f = await fixture();
		const own = await f.add("orchard"), outside = join(f.test.root, "outside");
		await mkdir(join(outside, "deep"), { recursive: true });
		await writeFile(join(outside, "deep", "keep.txt"), "keep");
		const inside = join(f.projectData(own.id), "attachments");
		await mkdir(join(inside, "locked"), { recursive: true });
		await writeFile(join(inside, "locked", "file"), "x");
		await symlink(outside, join(inside, "way-out"));
		await symlink(own.folder, join(inside, "code"));
		await chmod(join(inside, "locked"), 0o500);
		await f.remove(own.id);
		expect(await readFile(join(outside, "deep", "keep.txt"), "utf8")).toBe("keep");
		expect(await readFile(join(own.folder, "code.txt"), "utf8")).toBe("code of orchard");
	}, 60_000);

	it("stops erasing between two files when it is told to", async () => {
		const f = await fixture();
		const folder = join(f.test.root, "many");
		await mkdir(folder);
		await writeFile(join(folder, "a"), "");
		await eraseTree(folder, AbortSignal.abort()).catch(() => undefined);
		expect(await exists(join(folder, "a"))).toBe(true);
	}, 60_000);

	it("says that nothing was deleted when the record cannot be written", async () => {
		const f = await fixture();
		const own = await f.add("orchard");
		await fill(f, own.id);
		await writeFile(join(f.test.dataDir, "deleted-projects"), "in the way");
		await f.delete(own.id);
		f.pass();
		expect((await f.event("failed")).problem).toContain("Nothing was deleted");
		expect(await f.listed()).toEqual([own.id]);
		expect(await f.client.request({ type: "threads.list", projectId: own.id })).toMatchObject({ type: "threads.list" });
	}, 60_000);
});

describe("workspaces", () => {
	it("tells what is not landed, forgets only this project's workspaces, and keeps the commits", async () => {
		const f = await fixture();
		const folder = join(f.test.root, "orchard");
		await mkdir(join(folder, "part"), { recursive: true });
		await writeFile(join(folder, "code.txt"), "code");
		await writeFile(join(folder, "part", "code.txt"), "code");
		await run("jj", folder, "git", "init");
		await run("jj", folder, "commit", "-m", "start");
		await run("jj", folder, "bookmark", "create", "main", "-r", "@-");
		await run("jj", folder, "workspace", "add", "--name", "mine", join(f.test.root, "mine"));
		const own = await f.add("orchard", folder);
		// A second project in a folder below the first shares its repository.
		const nested = await f.add("part", join(folder, "part"));
		const { checkout } = await fill(f, own.id);
		await writeFile(join(checkout, "done.txt"), "done");
		await run("jj", checkout, "commit", "-m", "finished but not landed");
		const commit = (await run("jj", checkout, "log", "--no-graph", "-r", "@-", "-T", "commit_id")).trim();
		await writeFile(join(checkout, "open.txt"), "open");
		await run("jj", checkout, "status");
		const preview = await f.preview(own.id);
		expect(preview.kept.sameFolderProjects).toEqual(["part"]);
		expect(preview.workspaces).toHaveLength(1);
		expect(preview.workspaces[0]).toMatchObject({ kind: "coordinator", label: "Packing", state: "uncommitted", uncommittedFiles: 1, unlandedCommits: 1 });
		const files = await tree(folder, path => path === ".jj" || path === ".git");
		await f.remove(own.id);
		expect(await tree(folder, path => path === ".jj" || path === ".git")).toEqual(files);
		const left = (await run("jj", folder, "workspace", "list", "-T", 'name ++ "\\n"')).trim().split("\n").sort();
		expect(left).toEqual(["default", "mine"]);
		expect((await run("jj", folder, "log", "--no-graph", "-r", commit, "-T", "description")).trim()).toBe("finished but not landed");
		expect(await f.listed()).toEqual([nested.id]);
	}, 120_000);
});
