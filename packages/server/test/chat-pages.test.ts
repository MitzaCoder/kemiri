import { afterEach, describe, expect, test } from "bun:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ArtifactsChatPagesChangedEvent, ThreadSummary } from "@kemiri/protocol";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createArtifactExtension } from "../src/artifact-tools.ts";
import { ArtifactStore, type ArtifactSaveInput } from "../src/artifacts.ts";
import { ChatPages, type FinishedJob } from "../src/chat-pages.ts";
import type { Project } from "../src/projects.ts";
import { createSetup, TestClient } from "./support.ts";

const cleanups: (() => unknown)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

async function fixture() {
	const root = await mkdtemp(join(tmpdir(), "chat-pages-"));
	cleanups.push(() => rm(root, { recursive: true, force: true }));
	let clock = Date.parse("2026-01-10T09:00:00.000Z");
	const jobs: FinishedJob[] = [];
	const store: ArtifactStore = new ArtifactStore({ dataDir: root, now: () => clock, onChange: event => pages.artifactsChanged(event.projectId) });
	const pages = new ChatPages({ artifacts: store, finishedJobs: async () => jobs, log: message => { throw new Error(message); },
		taskTitles: async (_, ids) => new Map([...ids].map(id => [id, `Title of ${id}`])) });
	const events: ArtifactsChatPagesChangedEvent[] = [];
	const listener = (event: ArtifactsChatPagesChangedEvent) => { events.push(event); };
	return {
		root, store, pages, jobs, events, listener,
		at: (time: string) => { clock = Date.parse(`2026-01-10T${time}:00.000Z`); },
		save: async (name: string, input: Partial<ArtifactSaveInput> = {}) => {
			const sourcePath = join(root, "source", name);
			await Bun.write(sourcePath, `<h1>Garden</h1><p>Plants grow best in the morning light.</p><h2>Soil</h2>`);
			return store.save({ projectId: "p", sourcePath, threadId: "main", workerId: null, taskId: null, ...input });
		},
		list: async (threadId = "main", range: object = {}) => (await pages.list({ projectId: "p", threadId, ...range })).pages,
		next: async (count: number) => {
			for (let tries = 0; tries < 200 && events.length < count; tries++) await Bun.sleep(5);
			expect(events).toHaveLength(count);
			return events.at(-1)!;
		},
	};
}
const iso = (time: string) => `2026-01-10T${time}:00.000Z`;

describe("which files a chat shows", () => {
	test("pages count by themselves, other files only with the sign, and a held page does not", async () => {
		const { save, list, at } = await fixture();
		const page = await save("garden.html", { title: "Garden", taskId: "T1", note: "A note" });
		await save("notes.md");
		await save("template.html", { showInChat: false });
		at("09:05");
		const report = await save("report.md", { showInChat: true, note: "**Three** things the owner should read. More." });
		const [lifted, shown, ...rest] = await list();
		expect(rest).toEqual([]);
		expect(shown).toEqual({
			id: `${page.id}~1`, artifactId: page.id, version: 1, latestVersion: 1, at: iso("09:00"), savedAt: iso("09:00"),
			title: "Garden", sentence: "Plants grow best in the morning light.", headings: ["Soil"],
			name: "garden.html", kind: "text", mimeType: "text/html", size: page.size, durationSeconds: null,
			picture: { width: 1200, height: 675 }, workerId: null, taskId: "T1", taskTitle: "Title of T1", group: "task:T1", pinned: false, job: null,
		});
		expect(lifted).toMatchObject({ artifactId: report.id, title: "report.md", sentence: "Three things the owner should read.", headings: [],
			picture: null, taskId: null, taskTitle: null, group: `page:${report.id}` });
	});

	test("a new version keeps the sign, and false on the newest takes every version back", async () => {
		const { save, list } = await fixture();
		await save("report.md");
		await save("report.md", { showInChat: true });
		const third = await save("report.md");
		expect(third.showInChat).toBe(true);
		expect((await list()).map(page => page.version)).toEqual([3, 2]);
		await save("template.html", { showInChat: false });
		expect((await save("template.html")).showInChat).toBe(false);
		await save("garden.html");
		expect(await list()).toHaveLength(3);
		await save("garden.html", { showInChat: false });
		expect(await list()).toHaveLength(2);
		await save("garden.html", { showInChat: true });
		expect((await list()).map(page => `${page.name} ${page.version}`)).toContain("garden.html 3");
		expect(await list()).toHaveLength(4); // Version 1 is back, version 2 was held back itself.
	});

	test("a version belongs to the chat that saved it and to the task that made it", async () => {
		const { save, list, at } = await fixture();
		const first = await save("garden.html", { taskId: "T1", title: "Garden" });
		at("10:00");
		await save("garden.html", { taskId: "T2", threadId: "design", continueArtifactId: first.id, title: null });
		expect(await list()).toMatchObject([{ version: 1, latestVersion: 2, taskId: "T1" }]);
		expect(await list("design")).toMatchObject([{ id: `${first.id}~2`, title: "Garden", version: 2, latestVersion: 2, taskId: "T2", group: "task:T2", at: iso("10:00") }]);
	});

	test("both signs come from the tool", async () => {
		const { store, list } = await fixture();
		const root = await mkdtemp(join(tmpdir(), "chat-pages-project-"));
		cleanups.push(() => rm(root, { recursive: true, force: true }));
		const tool = createArtifactExtension({ store, project: () => ({ id: "p", path: root }) as Project, workspaceDirs: [], workerIdOf: async () => null })
			.tools!.find(tool => tool.name === "artifact_save")!;
		let id = 0;
		const api = { conversationId: 1, agent: async () => ({ cwd: root }), now: () => ++id, memo: async (_: string, value: string) => value };
		for (const name of ["a.html", "b.html", "c.txt", "d.txt"]) await writeFile(join(root, name), "<p>Text");
		for (const args of [{ path: "a.html" }, { path: "b.html", showInChat: false }, { path: "c.txt" }, { paths: ["d.txt"], showInChat: true }]) {
			expect(await tool.execute(args, api as never, BACKGROUND_CONTEXT)).not.toHaveProperty("isError");
		}
		expect((await list()).map(page => page.name).sort()).toEqual(["a.html", "d.txt"]);
	});
});

test("a background job brings its pages with the first report after the save", async () => {
	const { save, list, at, jobs, pages, listener, next } = await fixture();
	await save("garden.html", { threadId: "job", taskId: "T1" });
	await pages.list({ projectId: "p", threadId: "main" }, listener);
	expect(await list("job")).toMatchObject([{ at: iso("09:00"), job: null }]);
	expect(await list()).toEqual([]);
	const summary = { id: "job", title: "Garden study", kind: "job", parentThreadId: "main", finishedAt: iso("09:30") } as ThreadSummary;
	jobs.push({ threadId: "job", title: "Garden study", parentThreadId: "main", finishes: [iso("09:30")] });
	pages.threadsChanged("p", [summary]);
	const brought = { at: iso("09:30"), savedAt: iso("09:00"), group: `job:job:${iso("09:30")}`, job: { threadId: "job", title: "Garden study" } };
	expect(await next(1)).toMatchObject({ threadId: "main", pages: [brought], removed: [] });
	at("10:00");
	await save("soil.html", { threadId: "job" });
	expect(await list()).toMatchObject([brought]); // Saved while the job works again, not reported yet.
	jobs[0] = { ...jobs[0]!, finishes: [iso("09:30"), iso("10:30")] };
	expect(await list()).toMatchObject([{ name: "soil.html", at: iso("10:30") }, brought]);
	expect(await list("other")).toEqual([]);
});

test("ranges and pages of a long chat fit together", async () => {
	const { save, list, at, pages, jobs } = await fixture();
	for (let hour = 10; hour < 20; hour++) { at(`${hour}:00`); await save(`page-${hour}.html`); }
	expect((await list("main", { since: iso("17:00") })).map(page => page.name)).toEqual(["page-19.html", "page-18.html", "page-17.html"]);
	expect((await list("main", { since: iso("15:00"), before: iso("17:00") })).map(page => page.name)).toEqual(["page-16.html", "page-15.html"]);
	for (const name of ["x", "y", "z"]) await save(`${name}.html`, { threadId: "job" });
	jobs.push({ threadId: "job", title: "Job", parentThreadId: "main", finishes: [iso("20:00")] });
	const seen: string[] = [];
	let before: string | null = null;
	const sizes: number[] = [];
	do {
		const answer: Awaited<ReturnType<ChatPages["list"]>> = await pages.list({ projectId: "p", threadId: "main", limit: 2, ...(before ? { before } : {}) });
		sizes.push(answer.pages.length);
		seen.push(...answer.pages.map(page => page.id));
		before = answer.nextBefore;
	} while (before);
	expect(sizes).toEqual([3, 2, 2, 2, 2, 2]);
	expect(new Set(seen).size).toBe(13);
	await expect(list("main", { since: "yesterday" })).rejects.toThrow("Not a time");
});

test("changes are pushed to the chats that asked, with only what is different", async () => {
	const { save, at, store, pages, events, listener, next } = await fixture();
	await pages.list({ projectId: "p", threadId: "main" }, listener);
	const first = await save("garden.html");
	expect(await next(1)).toMatchObject({ type: "artifacts.chatPages.changed", projectId: "p", threadId: "main", pages: [{ id: `${first.id}~1` }], removed: [] });
	await save("other.png");
	await save("elsewhere.html", { threadId: "design" });
	at("10:00");
	await save("garden.html");
	expect((await next(2)).pages).toMatchObject([{ version: 1, latestVersion: 2 }, { version: 2, latestVersion: 2 }]);
	await store.update("p", first.id, { pinned: true });
	expect((await next(3)).pages).toMatchObject([{ version: 1, pinned: true }, { version: 2, pinned: true }]);
	await store.update("p", first.id, { pinned: false });
	await next(4);
	for (let version = 3; version <= 21; version++) await save("garden.html");
	for (let tries = 0; tries < 200 && !events.some(event => event.removed.length); tries++) await Bun.sleep(5);
	expect(events.flatMap(event => event.removed)).toEqual([`${first.id}~1`]);
	await store.delete("p", first.id);
	for (let tries = 0; tries < 200 && events.at(-1)!.pages.length; tries++) await Bun.sleep(5);
	expect(events.at(-1)).toMatchObject({ pages: [], removed: expect.arrayContaining([`${first.id}~2`, `${first.id}~21`]) });
	const count = events.length;
	pages.forget(listener);
	await save("after.html");
	await Bun.sleep(30);
	expect(events).toHaveLength(count);
});

test("a large project is read once, and only the listed pages are opened", async () => {
	const { root, store, list, save } = await fixture();
	const dir = join(root, "projects", "p", "artifacts");
	const row = (index: number, name: string) => ({ id: `row-${index}`, projectId: "p", name, title: null, note: null, kind: name.endsWith("png") ? "image" : "text",
		mimeType: name.endsWith("png") ? "image/png" : "text/html", size: 50, durationSeconds: null, threadId: "main", workerId: null, taskId: null,
		sourcePath: `/example/${name}`, createdAt: new Date(Date.parse("2026-01-01T00:00:00.000Z") + index * 60_000).toISOString() });
	const rows = Array.from({ length: 10_400 }, (_, index) => row(index, index % 80 === 0 ? "page.html" : "shot.png"));
	await mkdir(dir, { recursive: true });
	const index = join(dir, "index.json");
	await writeFile(index, JSON.stringify({ version: 1, artifacts: rows }));
	const pages = rows.filter(row => row.name === "page.html");
	for (const page of pages) await Bun.write(join(dir, page.id, page.name), "<h1>Page</h1>");
	expect(await list("main", { limit: 5 })).toHaveLength(5);
	const opened = async () => (await Promise.all(pages.map(page => readdir(join(dir, page.id))))).filter(files => files.length > 1).length;
	expect(await opened()).toBe(5);
	// Without the right to read the index again, the next answers come from memory.
	await chmod(index, 0o000);
	expect(await list("main", { limit: 5 })).toHaveLength(5);
	expect(await list("other")).toEqual([]);
	await chmod(index, 0o600);
	await save("new.html");
	await chmod(index, 0o000);
	expect((await list("main", { limit: 1 }))[0]!.name).toBe("new.html");
	await chmod(index, 0o600);
	// Another process replaced the index.
	await rm(index);
	await writeFile(index, JSON.stringify({ version: 1, artifacts: [] }));
	expect(await list()).toEqual([]);
	expect(await store.chatPageRows("never-used")).toEqual([]);
});

test("only connections that asked hear about it, and an older backend says it does not know", async () => {
	const setup = await createSetup();
	cleanups.push(setup.cleanup);
	const [asking, silent] = [await TestClient.open(setup.server), await TestClient.open(setup.server)];
	cleanups.push(() => { asking.close(); silent.close(); });
	expect(await asking.hello()).toMatchObject({ features: expect.arrayContaining(["chat-pages"]) });
	await silent.hello();
	const added = await asking.request({ type: "projects.add", path: setup.projectDir });
	if (added.type !== "projects.add") throw new Error(JSON.stringify(added));
	const projectId = added.project.id;
	expect(await asking.request({ type: "artifacts.chatPages", projectId, threadId: "main" })).toMatchObject({ pages: [], nextBefore: null });
	const sourcePath = join(setup.projectDir, "page.html");
	await writeFile(sourcePath, "<h1>Page</h1>");
	const saved = await setup.server.artifacts.save({ projectId, sourcePath, threadId: "main", workerId: null, taskId: null });
	expect(await asking.waitFor(message => message.type === "artifacts.chatPages.changed")).toMatchObject({ projectId, threadId: "main", pages: [{ artifactId: saved.id }] });
	await silent.waitFor(message => message.type === "artifacts.changed");
	expect((await silent.request({ type: "artifacts.list", projectId })).type).toBe("artifacts.list");
	expect(silent.messages.some(message => message.type === "artifacts.chatPages.changed")).toBe(false);

	const older = await createSetup({ features: ["projects", "artifacts"] });
	cleanups.push(older.cleanup);
	const client = await TestClient.open(older.server);
	cleanups.push(() => client.close());
	await client.hello();
	expect(await client.request({ type: "artifacts.chatPages", projectId: "p", threadId: "main" })).toMatchObject({ type: "error", error: { code: "unknown_request" } });
}, 30_000);
