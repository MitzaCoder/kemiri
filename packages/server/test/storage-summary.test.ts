import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { link, lstat, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { measureStorage, type StorageInputs } from "../src/storage-measure.ts";
import { idleCommand, measureAtIdle, releaseDirectory, StorageMonitor } from "../src/storage-summary.ts";
import { createSetup, TestClient } from "./support.ts";

const roots: string[] = [];
afterEach(async () => {
	for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true });
});
async function fixture() {
	const root = await mkdtemp(join(tmpdir(), "storage-summary-"));
	roots.push(root);
	const dataDir = join(root, "data");
	const project = join(dataDir, "projects", "example");
	const workspace = join(project, "workspaces", "worker");
	const repo = join(root, "repo");
	await mkdir(workspace, { recursive: true });
	await mkdir(repo);
	expect(Bun.spawnSync(["git", "init", "-q", repo]).exitCode).toBe(0);
	await writeFile(join(project, "project.json"), JSON.stringify({ name: "Example", path: repo }));
	const input: StorageInputs = { dataDir, tempDir: root, disk: { freeBytes: 123, totalBytes: 456 }, workspaces: {
		[workspace]: { label: "Finished work", state: "finished", updatedAt: "2026-01-02T03:04:05Z" },
	} };
	return { root, dataDir, project, workspace, input };
}
const size = async (path: string) => (await lstat(path)).blocks * 512;
const payload = Buffer.alloc(65536, 1);

test("idle process measures file sizes, indexed versions, ignored directories and only attributable temp", async () => {
	const { root, project, dataDir, workspace, input } = await fixture();
	const releases = join(root, "releases");
	const current = join(releases, "current");
	for (const path of [current, join(dataDir, "tools"), join(dataDir, "official-agents"), join(project, "attachments"),
		join(project, "artifacts"), join(workspace, "nested", "generated", "sub")]) {
		await mkdir(path, { recursive: true });
		await writeFile(join(path, "file"), payload);
	}
	await writeFile(join(workspace, "nested", ".gitignore"), "generated/\nlocal.txt\n");
	await writeFile(join(workspace, "nested", "local.txt"), payload);
	await symlink(current, join(workspace, "outside"));
	const store = join(project, "session.sqlite");
	const backup = store + ".pre-upgrade.backup";
	const log = join(dataDir, "request-log-v3.sqlite");
	for (const path of [store, store + "-wal", backup, log]) await writeFile(path, payload);
	const artifact = { id: "file", name: "test.txt", size: 12, versions: [{ size: 9, version: 1 }, { size: 12, version: 2 }] };
	await writeFile(join(project, "artifacts", "index.json"), JSON.stringify({ artifacts: [artifact] }));
	const key = createHash("sha256").update(JSON.stringify([dataDir, "example", "file", 1])).digest("hex");
	const copy = join(root, `kemiri-artifact-read-${process.getuid?.()}-${key}`);
	await mkdir(copy);
	await writeFile(join(copy, "test.txt"), payload);
	await writeFile(join(root, "unrelated"), payload);
	expect(await releaseDirectory(current)).toBe(await realpath(releases));
	expect(await releaseDirectory(project)).toBeUndefined();
	const { summary } = await measureAtIdle({ ...input, releases }, AbortSignal.timeout(10_000));
	expect(summary).toMatchObject({ partial: false, diskFreeBytes: 123, diskTotalBytes: 456 });
	const usage = summary.projects[0]!;
	expect(usage.largestArtifacts).toEqual([{ id: artifact.id, label: artifact.name, bytes: 21 }]);
	expect(usage.totals).toMatchObject({ artifactBytes: 21, conversationBytes: await size(store) + await size(store + "-wal"),
		upgradeCopyBytes: await size(backup), temporaryBytes: await size(copy) + await size(join(copy, "test.txt")) });
	expect(usage.totals.attachmentBytes).toBeGreaterThan(0);
	const generated = join(workspace, "nested", "generated");
	expect(usage.totals.ignoredDirectoryBytes).toBe(await size(generated) + await size(join(generated, "sub")) + await size(join(generated, "sub/file")));
	expect(usage.totals.workspaceBytes).toBeLessThan(3 * payload.length);
	expect(summary.totals.requestLogBytes).toBe(await size(log));
	expect(summary.totals.agentToolBytes).toBeGreaterThan(0);
	expect(summary.totals.releaseBytes).toBeGreaterThan(0);
	expect(summary.totals.totalBytes).toBe(usage.totals.totalBytes + summary.totals.requestLogBytes + summary.totals.agentToolBytes + summary.totals.releaseBytes);
}, 15_000);

test("finished sizes survive restarts, shared inodes transfer to a surviving workspace, resumed work refreshes", async () => {
	const { input, project, workspace, root } = await fixture();
	const thread = join(project, "threads", "t", "workers", "w");
	await mkdir(thread, { recursive: true });
	await writeFile(join(thread, "shared"), payload);
	await link(join(thread, "shared"), join(workspace, "shared"));
	const first = await measureStorage(input);
	const shared = await size(join(workspace, "shared"));
	expect(first.summary.totals.workspaceBytes).toBe(shared + await size(thread) + await size(workspace));
	const cacheFile = join(root, "saved");
	await writeFile(cacheFile, Buffer.from(first.cache, "base64"));
	await rm(thread, { recursive: true });
	await writeFile(join(workspace, "new"), payload);
	const saved = await measureStorage({ ...input, cacheFile });
	expect(saved.summary.projects[0]!.workspaces).toHaveLength(1);
	expect(saved.summary.totals.workspaceBytes).toBe(shared + await size(workspace));
	const afterCleanup = await measureStorage({ ...input, cacheFile, changedWorkspaces: [workspace] });
	expect(afterCleanup.summary.totals.workspaceBytes).toBe(saved.summary.totals.workspaceBytes + await size(join(workspace, "new")));
	input.workspaces[workspace]!.state = "running";
	const resumed = await measureStorage({ ...input, cacheFile });
	expect(resumed.summary.totals.workspaceBytes).toBe(saved.summary.totals.workspaceBytes + await size(join(workspace, "new")));
});

test("the summary reports saved keep reasons without carrying them over to a new run", async () => {
	const { input, project, workspace } = await fixture();
	const checkedAt = "2026-02-01T10:00:00Z";
	const reason = "Work is not proven on main.";
	await writeFile(join(project, "workspace-cleanup.json"), JSON.stringify({ checkedAt, kept: [{ id: "worker:main/worker", reason }] }));
	const { summary } = await measureStorage(input);
	expect(summary.projects[0]?.cleanupCheckedAt).toBe(checkedAt);
	expect(summary.projects[0]?.workspaces[0]?.keepReason).toBe(reason);
	input.workspaces[workspace]!.updatedAt = "2026-02-02T10:00:00Z";
	expect((await measureStorage(input)).summary.projects[0]?.workspaces[0]?.keepReason).toBeUndefined();
});

test("a folder timeout is partial and does not lose the following stores", async () => {
	const { input, project } = await fixture();
	await writeFile(join(project, "session.sqlite"), payload);
	const { summary } = await measureStorage({ ...input, folderTimeoutMs: 0 });
	expect(summary.partial).toBe(true);
	expect(summary.projects[0]?.partial).toBe(true);
	expect(summary.totals.conversationBytes).toBeGreaterThan(0);
	expect(summary.totals.workspaceBytes).toBe(0);
	expect(idleCommand("darwin", { exists: path => path === "/usr/sbin/taskpolicy", which: name => name === "nice" ? name : null })).toEqual(["/usr/sbin/taskpolicy", "-b", "nice", "-n", "19"]);
	expect(idleCommand("darwin", { exists: () => false, which: () => "/opt/bin/taskpolicy" })).toEqual(["/opt/bin/taskpolicy", "-b", "nice", "-n", "19"]);
	expect(idleCommand("darwin", { exists: () => false, which: name => name === "nice" ? name : null })).toEqual(["nice", "-n", "19"]);
	for (const os of ["darwin", "linux"] as const) expect(idleCommand(os, { exists: () => false, which: () => null })).toEqual([]);
	expect(idleCommand("linux").slice(-3)).toEqual(["nice", "-n", "19"]);
});

test("passes never overlap, timeout and shutdown stop the child, and the previous summary opens without measuring", async () => {
	const { input, dataDir } = await fixture();
	let calls = 0;
	let stopped = 0;
	const monitor = new StorageMonitor({ dataDir, inputs: async () => input, log: () => {}, onChange: () => {}, timeoutMs: 100,
		measure: async (_, signal) => {
			calls++;
			return new Promise((_, reject) => signal.addEventListener("abort", () => { stopped++; reject(signal.reason); }));
		} });
	const saved = await measureStorage(input);
	await writeFile(join(dataDir, "storage-summary.json"), JSON.stringify(saved.summary));
	await monitor.start();
	expect(monitor.summary).toEqual(saved.summary);
	expect(calls).toBe(0);
	await Promise.all([monitor.refresh(), monitor.refresh()]);
	expect(calls).toBe(1);
	expect(stopped).toBe(1);
	void monitor.refresh();
	await Bun.sleep(1);
	await monitor.stop();
	await monitor.refresh();
	expect(stopped).toBe(2);
	expect(calls).toBe(2);
	expect(monitor.summary).toEqual(saved.summary);
});

test("storage.summary returns immediately, then receives the measured snapshot as a push", async () => {
	const setup = await createSetup({ disks: { read: async () => ({ device: 1, totalBytes: 456, freeBytes: 123 }) } });
	const client = await TestClient.open(setup.server);
	try {
		const hello = await client.hello();
		expect(hello.type === "hello" && hello.features?.includes("storage-summary")).toBe(true);
		expect(await client.request({ type: "storage.summary" })).toMatchObject({ type: "storage.summary", summary: null });
		await setup.server.storageMonitor.refresh();
		const event = await client.waitFor(message => message.type === "storage.summary.changed", 3000);
		if (event.type !== "storage.summary.changed") throw new Error("Missing summary");
		expect(event.summary.diskFreeBytes).toBe(123);
		expect(await client.request({ type: "storage.summary" })).toMatchObject({ type: "storage.summary", summary: event.summary });
		expect(await Bun.file(join(setup.server.dataDir, "storage-summary.json")).json()).toEqual(event.summary);
	} finally { client.close(); await setup.cleanup(); }
}, 15_000);

test("a disposable tree-cache write failure does not prevent saving or publishing storage-summary.json", async () => {
	const { input, dataDir } = await fixture();
	await mkdir(join(dataDir, "storage-trees.zst"), { recursive: true });
	const measured = await measureStorage(input);
	const published: unknown[] = [];
	const logs: string[] = [];
	const monitor = new StorageMonitor({
		dataDir, inputs: async () => input, log: msg => logs.push(msg), onChange: summary => published.push(summary),
		measure: async () => ({ summary: measured.summary, cache: Buffer.from("cache-bytes").toString("base64") }),
	});
	await monitor.refresh();
	expect(monitor.summary).toEqual(measured.summary);
	expect(published).toEqual([measured.summary]);
	expect(await Bun.file(join(dataDir, "storage-summary.json")).json()).toEqual(measured.summary);
	expect(logs.some(msg => msg.includes("tree cache"))).toBe(true);
});
