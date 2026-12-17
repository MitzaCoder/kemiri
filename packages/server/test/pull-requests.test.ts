import { expect, test } from "bun:test";
import { LEGACY_HARNESS_FEATURES } from "@kemiri/protocol";
import { join } from "node:path";
import { PullRequestReader } from "../src/pull-requests.ts";
import { runHostCommand } from "../src/host-commands.ts";
import { createSetup, TestClient } from "./support.ts";

const fixture = join(import.meta.dir, "fixtures", "pull-requests");
const stub = (command: string, args: readonly string[], options: { timeoutMs: number; cwd?: string }) => {
	expect(command).toBe("gh");
	expect(options.timeoutMs).toBeGreaterThan(0);
	return runHostCommand(join(fixture, "gh"), args, options);
};

test("classifies open pulls once, retains the active account, and coalesces concurrent reads", async () => {
	let reads = 0;
	const service = new PullRequestReader(async () => new Map([["example-org/bakery", ["bakery"]]]), (...args) => { reads++;
		const query = args[1].join(" ");
		expect(query).toContain("totalCommentsCount");
		expect(query).not.toMatch(/latestOpinionatedReviews|mergeStateStatus|reviewThreads|closingIssuesReferences/);
		return stub(...args); });
	const [one, two] = await Promise.all([service.read(), service.read()]);
	expect(one).toEqual(two);
	expect(one.account).toBe("sample-account");
	expect(one.error).toBeNull();
	expect(one.rows).toHaveLength(4);
	expect(one.rows.find(row => row.number === 42)).toMatchObject({ waiting: true, own: false, projectIds: ["bakery"], checks: "SUCCESS", authorName: "Sam Example", commentCount: 4 });
	expect(one.rows.find(row => row.number === 43)).toMatchObject({ waiting: false, own: true, review: "CHANGES_REQUESTED", checks: "FAILURE" });
	expect(one.rows.find(row => row.number === 44)).toMatchObject({ waiting: false, own: false });
	expect(one.rows.find(row => row.number === 45)?.projectIds).toEqual([]);
	await service.read();
	expect(reads).toBe(1);
});

test("a backend without an advertised feature list is not assumed to support pulls", () => { expect(LEGACY_HARNESS_FEATURES).not.toContain("pull-requests"); });

test("a legacy client never receives the list; a capable client reads the fake executable", async () => {
	const setup = await createSetup({ githubReviews: { run: stub } });
	const old = await TestClient.open(setup.server);
	await old.hello();
	expect((await old.request({ type: "pull-requests.list" })).type).toBe("error");
	const client = await TestClient.open(setup.server);
	await client.request({ type: "hello", protocolVersion: 1, client: { name: "test", features: ["pull-requests"] } });
	const added = await client.request({ type: "projects.add", path: setup.projectDir });
	if (added.type !== "projects.add") throw new Error("Could not create project");
	await client.request({ type: "projects.configure", projectId: added.project.id, links: { jiraSite: null, jiraProjects: [], githubRepos: ["example-org/bakery"] } });
	const result = await client.request({ type: "pull-requests.list" });
	expect(result.type).toBe("pull-requests.list");
	if (result.type === "pull-requests.list") expect(result.catalogue.rows.find(row => row.number === 42)?.projectIds).toEqual([added.project.id]);
	client.close(); old.close();
});

test("one poll feeds the schedule and catalogue, with one attention item for its task", async () => {
	const { writeFile, mkdtemp, rm } = await import("node:fs/promises");
	const { tmpdir } = await import("node:os");
	const { fauxAssistantMessage } = await import("@earendil-works/pi-ai/providers/faux");
	const root = await mkdtemp(join(tmpdir(), "pull-fixture-"));
	let now = Date.now(), reads = 0;
	try {
		await writeFile(join(root, "pull-fixture.json"), JSON.stringify({ noWaiting: true }));
		const setup = await createSetup({ now: () => now, githubReviews: { run: (command, args, options) => { if (args.includes("graphql")) reads++; return stub(command, args, { ...options, cwd: root }); } } });
		setup.faux.setResponses(Array.from({ length: 30 }, () => fauxAssistantMessage("Reviewed the menu.")));
		const client = await TestClient.open(setup.server);
		const legacy = await TestClient.open(setup.server);
		await client.request({ type: "hello", protocolVersion: 1, client: { name: "test", features: ["pull-requests", "task-state", "in-app-alerts", "request-attention", "attention-later"] } });
		await legacy.request({ type: "hello", protocolVersion: 1, client: { name: "old", features: ["in-app-alerts"] } });
		const added = await client.request({ type: "projects.add", path: setup.projectDir });
		if (added.type !== "projects.add") throw new Error("Could not create project");
		const projectId = added.project.id;
		const model = { provider: "faux", modelId: "faux-1" };
		await client.request({ type: "projects.configure", projectId, coordinatorModel: model, workerModels: [model], links: { jiraSite: null, jiraProjects: [], githubRepos: ["example-org/bakery"] } });
		await client.request({ type: "pull-requests.list" });
		const saved = await client.request({ type: "schedules.save", projectId, schedule: { title: "Review requests", brief: "Read the pull request.", spec: { kind: "github-review-requested" }, model: null, thinkingLevel: null, isolation: "shared", onReport: "record", enabled: true } });
		expect(saved.type).toBe("schedules.save");
		await setup.server.scheduleEvents.poll();
		expect(reads).toBe(1);
		await writeFile(join(root, "pull-fixture.json"), JSON.stringify({ team: true }));
		now += 120_001;
		await setup.server.scheduleEvents.poll();
		const listed = await client.request({ type: "pull-requests.list" });
		if (listed.type !== "pull-requests.list") throw new Error("No catalogue");
		expect(reads).toBe(2);
		const alert = await client.waitFor(message => message.type === "notifications.alert" && message.alert.kind === "pull_review_requested");
		expect(alert).toMatchObject({ alert: { title: "Review requested", pullRef: "https://github.com/example-org/bakery/pull/42", projectId } });
		const oldHistory = await legacy.request({ type: "notifications.recent", after: 0 });
		if (oldHistory.type !== "notifications.recent") throw new Error("No legacy history");
		expect(oldHistory.events.some(event => event.type === "alert" && event.alert.kind === "pull_review_requested")).toBe(false);
		expect(legacy.messages.some(message => message.type === "notifications.alert" && message.alert.kind === "pull_review_requested")).toBe(false);
		const board = await client.request({ type: "board.get", projectId });
		if (board.type !== "board.get") throw new Error("No board");
		const task = board.board.tasks.find(task => task.title === "Review PR: Add allergen filter")!;
		expect(task).toBeDefined();
		const moved = await client.request({ type: "board.task.save", projectId, taskId: task.id, expectedRevision: task.revision, task: { title: task.title, description: task.description, acceptance: task.acceptance, blockedBy: [], blockedReason: null, writeScopes: [], status: "review" } });
		expect(moved.type).toBe("board.task.save");
		const linked = await client.waitFor(message => message.type === "pull-requests.changed" && message.catalogue.rows.some(row => row.number === 42 && row.taskLinks?.some(link => link.taskId === task.id && link.covered)));
		expect(linked.type).toBe("pull-requests.changed");
		client.close(); legacy.close();
	} finally { await rm(root, { recursive: true, force: true }); }
}, 30_000);

test("Later is private, survives restart, rejects stale changes and returns on deadline or a new request", async () => {
	const { writeFile, mkdtemp, rm, stat } = await import("node:fs/promises");
	const { tmpdir } = await import("node:os");
	const root = await mkdtemp(join(tmpdir(), "pull-later-"));
	let now = Date.now();
	try {
		const repo = async () => new Map([["example-org/bakery", ["project"]]]);
		const run: typeof stub = (command, args, options) => stub(command, args, { ...options, cwd: root });
		const file = join(root, "later.json");
		let service = new PullRequestReader(repo, run, { now: () => now, file });
		let read = await service.read();
		let row = read.rows.find(row => row.number === 42)!;
		const input = { account: read.account!, url: row.url, attentionKey: row.attentionKey!, expectedRevision: 0, until: new Date(now + 60_000).toISOString() };
		const saved = await service.setLater(input);
		expect(saved.later?.until).toBe(input.until);
		expect((await stat(file)).mode & 0o777).toBe(0o600);
		await expect(service.setLater(input)).rejects.toThrow("changed");
		service = new PullRequestReader(repo, run, { now: () => now, file });
		read = await service.read(); row = read.rows.find(row => row.number === 42)!;
		expect(row.later?.until).toBe(input.until);
		now += 60_001;
		expect((await service.read()).rows.find(row => row.number === 42)?.later).toBeUndefined();
		row = (await service.read()).rows.find(row => row.number === 42)!;
		await service.setLater({ ...input, attentionKey: row.attentionKey!, expectedRevision: row.laterRevision!, until: new Date(now + 500_000).toISOString() });
		await writeFile(join(root, "pull-fixture.json"), JSON.stringify({ eventId: "new-request" }));
		now += 120_001;
		expect((await service.read()).rows.find(row => row.number === 42)?.later).toBeUndefined();
	} finally { await rm(root, { recursive: true, force: true }); }
});

test("postponing a PR through the wire clears its current review alert and publishes the Later row", async () => {
	const setup = await createSetup({ githubReviews: { run: stub } });
	const client = await TestClient.open(setup.server);
	await client.request({ type: "hello", protocolVersion: 1, client: { name: "test", features: ["pull-requests", "in-app-alerts"] } });
	const added = await client.request({ type: "projects.add", path: setup.projectDir });
	if (added.type !== "projects.add") throw new Error("No project");
	await client.request({ type: "projects.configure", projectId: added.project.id, links: { jiraSite: null, jiraProjects: [], githubRepos: ["example-org/bakery"] } });
	const listed = await client.request({ type: "pull-requests.list" });
	if (listed.type !== "pull-requests.list") throw new Error("No list");
	const row = listed.catalogue.rows.find(row => row.number === 42)!;
	const alert = await client.waitFor(message => message.type === "notifications.alert" && message.alert.kind === "pull_review_requested");
	if (alert.type !== "notifications.alert") throw new Error("No alert");
	const input = { account: listed.catalogue.account!, url: row.url, attentionKey: row.attentionKey!, expectedRevision: row.laterRevision! };
	const saved = await client.request({ type: "pull-requests.later", ...input, until: new Date(Date.now() + 60_000).toISOString() });
	if (saved.type !== "pull-requests.later") throw new Error("No Later reply");
	expect(saved.catalogue.rows.find(row => row.number === 42)?.later).toEqual(saved.later!);
	await client.waitFor(message => message.type === "notifications.resolved" && message.tags.includes(alert.alert.tag));
	const returned = await client.request({ type: "pull-requests.later", ...input, expectedRevision: saved.revision, until: null });
	expect(returned).toMatchObject({ type: "pull-requests.later", later: null });
	client.close();
});

test("no project links means no GitHub searches, even with a listener and a schedule", async () => {
	let calls = 0;
	const repos = new Map<string,string[]>();
	const reader = new PullRequestReader(async () => repos, (...args) => { calls++; return stub(...args); });
	reader.subscribe(() => {});
	await reader.read();
	await reader.readReviews();
	expect(calls).toBe(0);
	repos.set("example-org/bakery", ["project"]);
	expect((await reader.read()).account).toBe("sample-account");
	repos.clear();
	reader.invalidate();
	expect((await reader.read()).rows).toEqual([]);
	expect(reader.needsYouCount()).toBe(0);
	expect(calls).toBe(1);
});

test("the backend polling switch also stops the shared scheduled read", async () => {
	const previous = process.env.KEMIRI_PULL_REQUEST_POLLING;
	try {
		process.env.KEMIRI_PULL_REQUEST_POLLING = "off";
		let calls = 0;
		const reader = new PullRequestReader(async () => new Map([["example-org/bakery", ["project"]]]), (...args) => { calls++; return stub(...args); });
		await reader.read();
		await reader.readReviews();
		expect(calls).toBe(0);
	} finally {
		if (previous === undefined) delete process.env.KEMIRI_PULL_REQUEST_POLLING;
		else process.env.KEMIRI_PULL_REQUEST_POLLING = previous;
	}
});

test("a missing gh is not a GitHub login error", async () => {
	const reader = new PullRequestReader(async () => new Map([["example-org/bakery", ["project"]]]), async () => ({ exitCode:null, missing:true, stdout:"", stderr:"" }));
	expect((await reader.read()).error).toBe("gh is not installed on this backend");
	expect(await reader.readReviews()).toEqual({ ok:false, message:"gh is not installed on this backend" });
});

test("doctor lists missing gh as optional without blocking setup", async () => {
	const { writeFile, mkdtemp, rm } = await import("node:fs/promises");
	const { tmpdir } = await import("node:os");
	const root = await mkdtemp(join(tmpdir(), "doctor-gh-"));
	try {
		await writeFile(join(root, ".aiki-managed"), "aiki-installer-v1");
		await writeFile(join(root, ".aiki-install.json"), JSON.stringify({ root, config:root, data:root, version:"ref-test" }));
		await writeFile(join(root, "server.env"), "");
		const doctor = Bun.spawnSync([process.execPath, join(import.meta.dir, "../../../scripts/aiki.ts"), "doctor"], {
			env: { HOME: root, PATH: root, KEMIRI_INSTALL_DIR: root }, timeout: 10_000,
		});
		expect(doctor.exitCode).toBe(0);
		expect(doctor.stdout.toString()).toMatch(/gh: missing .*optional GitHub/);
	} finally { await rm(root, { recursive: true, force: true }); }
});
