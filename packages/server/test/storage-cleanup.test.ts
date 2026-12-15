import { expect, test } from "bun:test";
import { copyFile, mkdir, writeFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { artifactCopyFolder } from "../src/artifact-copy.ts";
import { finishedForWeek } from "../src/storage-build-cleanup.ts";
import { StorageCleanup } from "../src/storage-cleanup.ts";
import { DAY } from "../src/storage-cleanup-files.ts";
import { createSetup, TestClient } from "./support.ts";

test("both worker inactivity and closure must be known and at least seven days old", () => {
	const now = Date.now();
	const then = (days: number) => new Date(now - days * DAY).toISOString();
	const worker = { taskId: "T1", status: "idle" as const, updatedAt: then(8) };
	const task = { id: "T1", status: "done" as const, settledAt: then(8) };
	expect(finishedForWeek(worker, task, now)).toBe(true);
	expect(finishedForWeek({ ...worker, updatedAt: then(6) }, task, now)).toBe(false);
	expect(finishedForWeek(worker, { ...task, settledAt: then(6) }, now)).toBe(false);
	expect(finishedForWeek(worker, { ...task, settledAt: null }, now)).toBe(false);
	expect(finishedForWeek(worker, { ...task, status: "todo" }, now)).toBe(false);
	expect(finishedForWeek({ ...worker, status: "running" }, task, now)).toBe(false);
	expect(finishedForWeek({ ...worker, status: "done", taskId: null }, undefined, now)).toBe(false);
});

test("review and confirmation are scoped, single use and fail closed for altered, linked and unowned temp copies", async () => {
	const setup = await createSetup();
	try {
		const { manager } = setup.server;
		const project = await manager.store.add(setup.projectDir);
		const tempDir = join(setup.root, "temp");
		const copies: string[] = [], originals: string[] = [];
		for (const name of ["one.txt", "two.txt", "edit.txt", "linked.txt"]) {
			const sourcePath = join(setup.projectDir, name);
			await writeFile(sourcePath, name);
			const artifact = await manager.artifacts.save({ projectId: project.id, sourcePath, threadId: "main", workerId: null, taskId: null });
			const dir = join(tempDir, artifactCopyFolder(setup.dataDir, project.id, artifact.id));
			await mkdir(dir, { recursive: true, mode: 0o700 });
			const path = join(dir, name);
			originals.push(manager.artifacts.filePath(artifact));
			if (name === "linked.txt") await symlink(sourcePath, path);
			else await copyFile(sourcePath, path);
			copies.push(path);
		}
		await writeFile(copies[2]!, "personal");
		const unknown = join(tempDir, "kemiri-artifact-read-unknown");
		await writeFile(unknown, "mine");
		let now = Date.now() + 6 * DAY;
		const logs: string[] = [];
		const options = { manager, tempDir, signal: AbortSignal.timeout(30_000), now: () => now, log: (msg: string) => logs.push(msg) };
		const cleanup = new StorageCleanup(options);
		expect((await cleanup.review()).entries).toBeEmpty();
		now += 2 * DAY;
		await writeFile(join(setup.dataDir, "storage-cleanup-settings.json"), '{"automatic":true}');
		await cleanup.runIfEnabled();
		const first = await cleanup.review();
		expect(first.automaticAvailable).toBe(false);
		expect(first.automatic).toBe(false);
		expect(first.entries.map(entry => entry.path).sort()).toEqual(copies.slice(0, 2).sort());
		await expect(cleanup.apply({ reviewId: first.reviewId, itemIds: [unknown] })).rejects.toThrow();
		const expired = await cleanup.review(project.id);
		now += 16 * 60_000;
		await expect(cleanup.apply({ reviewId: expired.reviewId, itemIds: [expired.entries[0]!.id] })).rejects.toThrow();
		const review = await cleanup.review(project.id);
		const request = { reviewId: review.reviewId, itemIds: [review.entries.find(entry => entry.path === copies[0])!.id] };
		await expect(new StorageCleanup(options).apply(request)).rejects.toThrow();
		const result = await cleanup.apply(request);
		expect(result.removed).toEqual(request.itemIds);
		await expect(cleanup.apply(request)).rejects.toThrow();
		expect(await Bun.file(copies[0]!).exists()).toBe(false);
		expect(await Bun.file(copies[1]!).exists()).toBe(true);
		const stale = await cleanup.review();
		await writeFile(copies[1]!, "new edits");
		expect((await cleanup.apply({ reviewId: stale.reviewId, itemIds: [stale.entries[0]!.id] })).refused).toHaveLength(1);
		for (const file of [...copies.slice(1), ...originals, unknown]) expect(await Bun.file(file).exists()).toBe(true);
		expect(logs.some(message => message.includes("removed"))).toBe(true);
		expect(logs.some(message => message.includes("kept"))).toBe(true);
	} finally { await setup.cleanup(); }
});

test("wire review never enables automatic cleanup or accepts unreviewed IDs", async () => {
	const setup = await createSetup();
	const client = await TestClient.open(setup.server);
	try {
		await client.hello();
		const review = await client.request({ type: "storage.cleanup.review" });
		if (review.type !== "storage.cleanup.review") throw new Error("Review unavailable");
		expect(review.automaticAvailable).toBe(false);
		expect(await client.request({ type: "storage.cleanup.apply", reviewId: review.reviewId, itemIds: [], automatic: true })).toMatchObject({ type: "error" });
		expect(await client.request({ type: "storage.cleanup.apply", reviewId: review.reviewId, itemIds: ["../../file"] })).toMatchObject({ type: "error" });
	} finally { client.close(); await setup.cleanup(); }
});

test("temporary copy cleanup works under a symlinked temp root while still refusing symlinked copies", async () => {
	const setup = await createSetup();
	try {
		const { manager } = setup.server;
		const project = await manager.store.add(setup.projectDir);
		const realTemp = join(setup.root, "private-temp");
		const linkedTemp = join(setup.root, "var-temp");
		await mkdir(realTemp, { mode: 0o700 });
		await symlink(realTemp, linkedTemp);
		const sourceA = join(setup.projectDir, "clean.txt");
		const sourceB = join(setup.projectDir, "linked-dir.txt");
		await writeFile(sourceA, "clean-body");
		await writeFile(sourceB, "linked-body");
		const artA = await manager.artifacts.save({ projectId: project.id, sourcePath: sourceA, threadId: "main", workerId: null, taskId: null });
		const artB = await manager.artifacts.save({ projectId: project.id, sourcePath: sourceB, threadId: "main", workerId: null, taskId: null });
		const dirA = join(realTemp, artifactCopyFolder(setup.dataDir, project.id, artA.id));
		await mkdir(dirA, { mode: 0o700 });
		const copyA = join(dirA, "clean.txt");
		await copyFile(sourceA, copyA);
		const outside = join(setup.root, "outside");
		await mkdir(outside, { mode: 0o700 });
		await copyFile(sourceB, join(outside, "linked-dir.txt"));
		await symlink(outside, join(realTemp, artifactCopyFolder(setup.dataDir, project.id, artB.id)));
		const cleanup = new StorageCleanup({ manager, tempDir: linkedTemp, signal: AbortSignal.timeout(10_000), now: () => Date.now() + 8 * DAY, log: () => {} });
		const review = await cleanup.review(project.id);
		expect(review.entries.map(entry => entry.path)).toEqual([copyA]);
		const applied = await cleanup.apply({ reviewId: review.reviewId, itemIds: [review.entries[0]!.id] });
		expect(applied.removed).toHaveLength(1);
		expect(await Bun.file(copyA).exists()).toBe(false);
		expect(await Bun.file(join(outside, "linked-dir.txt")).exists()).toBe(true);
	} finally { await setup.cleanup(); }
});
