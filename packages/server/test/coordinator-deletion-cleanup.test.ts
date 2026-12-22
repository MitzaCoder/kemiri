/** A deletion finishes whatever its folders hold, and nothing but git-ignored files is lost on the way. */
import { afterEach, expect, it } from "bun:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { TranscriptContext } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import type { SetTimer } from "@earendil-works/pi-durable";
import { existsSync, statSync } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { childEnvironment } from "../src/child-environment.ts";
import { RemovalDoc } from "../src/coordinator-removal.ts";
import { createSetup, TestClient, type TestSetup } from "./support.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

async function jj(cwd: string, ...args: string[]) {
	const child = Bun.spawn(["jj", "--config", "user.name=Test", "--config", "user.email=test@example.com", ...args], {
		cwd, env: childEnvironment(), stdout: "pipe", stderr: "pipe", timeout: 60_000,
	});
	const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
	expect({ code, args, stderr: code ? stderr : "" }).toEqual({ code: 0, args, stderr: "" });
	return stdout;
}

const exists = (path: string) => lstat(path).then(() => true, () => false);

async function until(check: () => Promise<boolean> | boolean) {
	for (const start = Date.now(); Date.now() - start < 30_000;) {
		if (await check()) return;
		await Bun.sleep(25);
	}
	throw new Error("timed out waiting for a condition");
}

/** A coordinator with its own checkout of a synthetic jj project, or of a plain folder with `plain`. */
async function fixture(options: { linkedData?: boolean; plain?: boolean; threadsOn?: string } = {}) {
	let now = Date.UTC(2026, 9, 30, 12);
	const timers = new Set<() => void>();
	const test: TestSetup = await createSetup({ now: () => now, boardEditDebounceMs: 60_000,
		setTimer: ((fn: () => void, delay: number) => {
			if (delay === 10_000) timers.add(fn);
			return () => { timers.delete(fn); };
		}) as unknown as SetTimer });
	cleanups.push(test.cleanup);
	if (options.linkedData) {
		// The data folder is reached through a link from before the first checkout exists.
		await test.server.stop();
		await rename(test.dataDir, `${test.dataDir}-disk`);
		await symlink(`${test.dataDir}-disk`, test.dataDir);
		await test.restart();
	}
	if (!options.plain) {
		await writeFile(join(test.projectDir, ".gitignore"), ".env\nbuild/\n");
		await jj(test.projectDir, "git", "init");
		await jj(test.projectDir, "new");
	}
	let client = await TestClient.open(test.server);
	cleanups.push(async () => client.close());
	await client.hello();
	const added = await client.request({ type: "projects.add", path: test.projectDir });
	if (added.type !== "projects.add") throw new Error(JSON.stringify(added));
	const projectId = added.project.id;
	const model = { provider: "faux", modelId: "faux-1" };
	await client.request({ type: "projects.configure", projectId, coordinatorModel: model, workerModels: [model] });
	const { runtime } = await test.server.manager.open(projectId);
	const projectData = test.server.manager.store.projectDir(projectId);
	if (options.threadsOn) {
		const elsewhere = await mkdtemp(join(options.threadsOn, "kemiri-threads-"));
		cleanups.push(() => rm(elsewhere, { recursive: true, force: true }));
		await rm(join(projectData, "threads"), { recursive: true, force: true });
		await symlink(elsewhere, join(projectData, "threads"));
	}
	const { id: threadId } = await runtime.threads.create({ title: "Packing", area: "Pack boxes." }, "create-packing");
	const checkout = (await runtime.threads.record(threadId))!.checkout;

	async function preview() {
		const response = await client.request({ type: "threads.deletePreview", projectId, threadId });
		if (response.type !== "threads.deletePreview") throw new Error(JSON.stringify(response));
		return response;
	}
	async function remove() {
		const request = { type: "threads.delete", projectId, threadId, operationId: "remove-packing" };
		expect(await client.request(request)).toMatchObject({ status: "pending" });
		now += 10_000;
		for (const fn of [...timers]) fn();
		await until(() => client.messages.some(m => m.type === "threads.deletion" && ["failed", "deleted"].includes(m.status)));
		const done = client.messages.find(m => m.type === "threads.deletion" && ["failed", "deleted"].includes(m.status));
		expect(done).toMatchObject({ status: "deleted" });
		return { pending: (done as { cleanupPending?: boolean }).cleanupPending ?? false };
	}
	/** The next backend start and project open, where a pending cleanup is retried. */
	async function reopen() {
		client.close();
		await test.restart();
		const opened = await test.server.manager.open(projectId);
		client = await TestClient.open(test.server);
		await client.hello();
		return opened.runtime;
	}
	const pendingCleanups = async (of = runtime) => (await of.harness.snapshot(RemovalDoc, of.conversation.id, BACKGROUND_CONTEXT))?.cleanup ?? [];
	/** What was moved aside, as one folder per entry. */
	const saved = async () => (await readdir(join(projectData, "saved-changes")).catch(() => [])).map(name => join(projectData, "saved-changes", name));
	const submit = (content: string) => client.request({ type: "conversation.submit", projectId, threadId, content, requestId: "start-counter" });
	const workspaces = () => jj(test.projectDir, "workspace", "list");
	/** The content of a file in the newest commit that has it. */
	const committed = (file: string) => jj(test.projectDir, "file", "show", "-r", `latest(files("${file}"))`, file);
	return { test, runtime, projectId, threadId, checkout, projectData, preview, remove, reopen, submit, pendingCleanups, saved, workspaces, committed };
}

const twoMegabytes = new Uint8Array(2 * 1024 * 1024).fill(7);

it("keeps the whole folder when a new file is too large for jj", async () => {
	const t = await fixture();
	await writeFile(join(t.checkout, "recording.bin"), twoMegabytes);
	await writeFile(join(t.checkout, "notes.txt"), "Twelve boxes\n");
	await writeFile(join(t.checkout, ".env"), "SAMPLE=1\n");
	expect((await t.preview()).erased.ignoredFiles).toBe(true);
	expect(await t.remove()).toEqual({ pending: false });
	const [kept, ...others] = await t.saved();
	expect(others).toEqual([]);
	expect((await stat(join(kept!, "recording.bin"))).size).toBe(twoMegabytes.length);
	expect(await readFile(join(kept!, ".env"), "utf8")).toBe("SAMPLE=1\n");
	expect(await t.committed("notes.txt")).toBe("Twelve boxes\n");
	expect(await exists(t.checkout)).toBe(false);
	expect(await t.workspaces()).not.toContain("harness-thread-");
	expect(await t.pendingCleanups()).toEqual([]);
}, 90_000);

it("erases ignored files, commits the rest and follows no link out of the folder", async () => {
	const t = await fixture();
	await writeFile(join(t.checkout, "notes.txt"), "Twelve boxes\n");
	await writeFile(join(t.checkout, ".env"), "SAMPLE=1\n");
	await mkdir(join(t.checkout, "build"));
	await symlink(t.test.projectDir, join(t.checkout, "build", "project"));
	expect((await t.preview()).erased.ignoredFiles).toBe(true);
	expect(await t.remove()).toEqual({ pending: false });
	expect(await exists(t.checkout)).toBe(false);
	expect(await t.saved()).toEqual([]);
	expect(await t.committed("notes.txt")).toBe("Twelve boxes\n");
	expect(await readFile(join(t.test.projectDir, "README.md"), "utf8")).toBe("# test project\n");
}, 90_000);

it("keeps a folder with untracked files where jj's automatic tracking is off", async () => {
	const t = await fixture();
	await jj(t.test.projectDir, "config", "set", "--repo", "snapshot.auto-track", "none()");
	await writeFile(join(t.checkout, "notes.txt"), "Never tracked\n");
	expect(await t.remove()).toEqual({ pending: false });
	const [kept] = await t.saved();
	expect(await readFile(join(kept!, "notes.txt"), "utf8")).toBe("Never tracked\n");
	expect(await exists(t.checkout)).toBe(false);
}, 90_000);

it("finishes when the data folder is reached through a symbolic link", async () => {
	const t = await fixture({ linkedData: true });
	await writeFile(join(t.checkout, "notes.txt"), "Twelve boxes\n");
	expect(await t.remove()).toEqual({ pending: false });
	expect(await exists(t.checkout)).toBe(false);
	expect(await t.saved()).toEqual([]);
	expect(await t.committed("notes.txt")).toBe("Twelve boxes\n");
	expect(await t.pendingCleanups()).toEqual([]);
}, 90_000);

// A linked `threads` folder can be on another disk than `saved-changes`, where a rename fails.
const otherDisk = "/dev/shm";
const onOtherDisk = existsSync(otherDisk) && statSync(otherDisk).dev !== statSync(tmpdir()).dev;

it.skipIf(!onOtherDisk)("copies a folder it must keep from another disk", async () => {
	const t = await fixture({ threadsOn: otherDisk });
	await writeFile(join(t.checkout, "recording.bin"), twoMegabytes);
	expect(await t.remove()).toEqual({ pending: false });
	const [kept] = await t.saved();
	expect((await stat(join(kept!, "recording.bin"))).size).toBe(twoMegabytes.length);
	expect(await exists(t.checkout)).toBe(false);
}, 90_000);

it("saves the edits of a checkout that a rewrite left stale", async () => {
	const t = await fixture();
	const name = `harness-thread-${t.threadId}`;
	await writeFile(join(t.test.projectDir, "landed.txt"), "Landed elsewhere\n");
	await jj(t.test.projectDir, "status");
	await jj(t.test.projectDir, "rebase", "-r", `${name}@`, "-d", "@");
	await writeFile(join(t.checkout, "notes.txt"), "Written after the rewrite\n");
	expect(await t.remove()).toEqual({ pending: false });
	expect(await exists(t.checkout)).toBe(false);
	expect(await t.committed("notes.txt")).toBe("Written after the rewrite\n");
}, 90_000);

it("completes an already stuck deletion at the next project open", async () => {
	const t = await fixture();
	await writeFile(join(t.checkout, "recording.bin"), twoMegabytes);
	// Stands in for any earlier stop: nothing can be moved aside while a file has the private area's name.
	await writeFile(join(t.projectData, "saved-changes"), "");
	expect(await t.remove()).toEqual({ pending: true });
	expect(await t.pendingCleanups()).toHaveLength(1);
	await rm(join(t.projectData, "saved-changes"));
	const runtime = await t.reopen();
	expect(await t.pendingCleanups(runtime)).toEqual([]);
	const [kept] = await t.saved();
	expect((await stat(join(kept!, "recording.bin"))).size).toBe(twoMegabytes.length);
	expect(await exists(t.checkout)).toBe(false);
}, 90_000);

it("completes when jj no longer lists the workspace", async () => {
	const t = await fixture();
	await writeFile(join(t.checkout, "notes.txt"), "Not snapshotted yet\n");
	await jj(t.test.projectDir, "workspace", "forget", `harness-thread-${t.threadId}`);
	expect(await t.remove()).toEqual({ pending: false });
	const [kept] = await t.saved();
	expect(await readFile(join(kept!, "notes.txt"), "utf8")).toBe("Not snapshotted yet\n");
}, 90_000);

it("completes when a read-only folder stops the removal", async () => {
	const t = await fixture();
	const cache = join(t.checkout, "build", "cache");
	await mkdir(cache, { recursive: true });
	await writeFile(join(cache, "module"), "cached");
	await chmod(cache, 0o500);
	try {
		expect(await t.remove()).toEqual({ pending: false });
		expect(await exists(t.checkout)).toBe(false);
		expect(await t.saved()).toHaveLength(1);
	} finally {
		for (const kept of await t.saved()) await chmod(join(kept, "build", "cache"), 0o700).catch(() => undefined);
	}
}, 90_000);

it("moves a link that stands where the checkout was, never what it points at", async () => {
	const t = await fixture();
	await rm(t.checkout, { recursive: true });
	await symlink(t.test.projectDir, t.checkout);
	expect(await t.remove()).toEqual({ pending: false });
	const [kept] = await t.saved();
	expect((await lstat(kept!)).isSymbolicLink()).toBe(true);
	expect(await readFile(join(t.test.projectDir, "README.md"), "utf8")).toBe("# test project\n");
}, 90_000);

it("keeps a worker's folder that jj cannot save and removes the others", async () => {
	const t = await fixture();
	const model = (request: TranscriptContext) => {
		const last = request.messages.findLast(message => message.role !== "system");
		return last?.role === "user" && JSON.stringify(last.content).includes("Start the counter.")
			? fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "counter", task: "Count the boxes.", title: "Count", isolation: "workspace" })], { stopReason: "toolUse" })
			: fauxAssistantMessage("Done.");
	};
	t.test.faux.setResponses(Array.from({ length: 30 }, () => model));
	const conversation = await t.runtime.threads.conversation(t.threadId);
	await t.submit("Start the counter.");
	const worker = async () => Object.values((await t.runtime.workers.state(BACKGROUND_CONTEXT, conversation.id)).workers)[0];
	await until(async () => (await worker())?.status === "idle");
	await conversation.waitForIdle(BACKGROUND_CONTEXT);
	const workspace = (await worker())!.workspacePath!;
	await writeFile(join(workspace, "recording.bin"), twoMegabytes);
	expect(await t.remove()).toEqual({ pending: false });
	const [kept, ...others] = await t.saved();
	expect(others).toEqual([]);
	expect(await exists(join(kept!, "recording.bin"))).toBe(true);
	expect(await exists(workspace)).toBe(false);
	expect(await exists(t.checkout)).toBe(false);
}, 90_000);

it("warns of no ignored files where the folders are moved aside whole", async () => {
	const t = await fixture({ plain: true });
	await writeFile(join(t.checkout, ".env"), "SAMPLE=1\n");
	expect((await t.preview()).erased.ignoredFiles).toBe(false);
	expect(await t.remove()).toEqual({ pending: false });
	const [kept] = await t.saved();
	expect(await readFile(join(kept!, ".env"), "utf8")).toBe("SAMPLE=1\n");
}, 90_000);
