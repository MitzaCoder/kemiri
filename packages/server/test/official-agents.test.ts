import { expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { AgentDoc, configure } from "@earendil-works/pi-durable";
import { openBoard, saveTask } from "../src/board.ts";
import { WorkersDoc } from "../src/workers.ts";
import { createModels, type Message, type TranscriptContext } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { AntigravityInstaller } from "../src/antigravity-install.ts";
import { antigravityDefinition } from "../src/official-agents/antigravity.ts";
import { OfficialAgentAccounts } from "../src/official-agents/auth.ts";
import { OfficialAgentMcpBridge, type OfficialAgentMcpGrant } from "../src/official-agents/mcp-bridge.ts";
import { BRIDGE_URL_ENV, BRIDGE_TOKEN_ENV, OFFICIAL_AGENT_MCP_COMMAND, bridgeCommand } from "../src/official-agents/mcp-bridge-command.ts";
import { OfficialAgentSessions } from "../src/official-agents/provider.ts";
import { FileCredentialStore } from "../src/credentials.ts";
import type { AuthLogin, BoardDeltaEvent, InputContent, ThinkingLevel } from "@kemiri/protocol";
import { resultsParagraphWarning, wrappedReportParagraph } from "./fixtures/report-paragraph.ts";
import { createSetup, entryText, errorOf, TestClient, ViewClient } from "./support.ts";

const AGY = { provider: "antigravity", modelId: "gemini-3.8-flash" };
const FAUX = { provider: "faux", modelId: "faux-1" };
const fakeAgent = new URL("./fixtures/fake-acp.ts", import.meta.url).pathname;
const eventFile = (dataDir: string) => join(dataDir, "official-agents", "antigravity", "profile", "fake-events.jsonl");
const fixtureEvents = async (dataDir: string) => (await readFile(eventFile(dataDir), "utf8")).trim().split("\n").map(line => JSON.parse(line));
const agentDir = (dataDir: string) => join(dataDir, "official-agents", AGY.provider);
const authEvents = async (dataDir: string) => (await readFile(join(agentDir(dataDir), "fake-auth-events.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
const subscriptionProfiles = async (dataDir: string) => (await readdir(agentDir(dataDir))).filter(name => name.startsWith("subscription-"));
const setCredential = (store: FileCredentialStore) => store.modify(AGY.provider, async () => ({ type: "api_key", key: "synthetic-fixture" }));

async function workerSetup(brief: string, options: { isolated?: boolean; signedOut?: boolean; taskless?: boolean; model?: typeof AGY; thinkingLevel?: ThinkingLevel; namedModel?: string; includeImages?: boolean; log?: (message: string) => void } = {}) {
	const setup = await createSetup({ antigravityCommand: fakeAgent, ...(options.log ? { log: options.log } : {}) });
	try {
		await setCredential(setup.credentials);
		if (options.signedOut) await writeFile(join(setup.projectDir, "signed-out"), "");
		if (options.isolated) expect(await Bun.spawn(["jj", "git", "init"], { cwd: setup.projectDir, stdout: "ignore", stderr: "ignore" }).exited).toBe(0);
		const client = await TestClient.open(setup.server);
		await client.hello();
		const added = await client.request({ type: "projects.add", path: setup.projectDir });
		if (added.type !== "projects.add") throw new Error(JSON.stringify(added));
		const projectId = added.project.id;
		expect((await client.request({ type: "projects.configure", projectId, coordinatorModel: FAUX, workerModels: [{ ...(options.model ?? AGY), ...(options.thinkingLevel === undefined ? {} : { thinkingLevel: options.thinkingLevel }) }] })).type).toBe("projects.configure");
		const { runtime } = await setup.server.manager.open(projectId);
		await runtime.harness.commit(async tx => {
			const board = await openBoard(tx, runtime.conversation.id);
			for (const title of ["Read the fixture", "Unrelated task"]) {
				saveTask(board, { task: { title, description: "", acceptance: null, status: "todo", blockedBy: [], blockedReason: null, writeScopes: [] }, author: "coordinator", now: new Date().toISOString() });
			}
		}, BACKGROUND_CONTEXT);
		setup.faux.setResponses([
			fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "official", task: brief, ...(options.namedModel ? { model: options.namedModel } : {}), ...(options.includeImages ? { includeImages: true } : {}), ...(options.taskless ? {} : { taskId: "T1" }), isolation: options.isolated ? "workspace" : "shared" })], { stopReason: "toolUse" }),
			...Array.from({ length: 16 }, () => (request: TranscriptContext) => {
				const last = request.messages.at(-1);
				if (last?.role === "user" && typeof last.content === "string") {
					if (last.content === "Stop the worker.") return fauxAssistantMessage([fauxToolCall("worker_stop", { id: "official" })], { stopReason: "toolUse" });
					if (last.content === "Forget the worker.") return fauxAssistantMessage([fauxToolCall("worker_forget", { id: "official" })], { stopReason: "toolUse" });
					if (last.content.startsWith("Follow up: ")) return fauxAssistantMessage([fauxToolCall("worker_send", { id: "official", message: last.content.slice(11) })], { stopReason: "toolUse" });
					if (last.content === "Link the worker.") return fauxAssistantMessage([fauxToolCall("worker_send", { id: "official", taskId: "T2" })], { stopReason: "toolUse" });
					if (last.content === "Reassign the worker.") return fauxAssistantMessage([fauxToolCall("worker_send", { id: "official", taskId: "T2", message: "EXERCISE_MCP" })], { stopReason: "toolUse" });
				}
				return fauxAssistantMessage("Coordinator acknowledged.");
			}),
		]);
		const view = new ViewClient(client);
		await view.start(projectId);
		return { setup, client, view, projectId, submit: (content: InputContent = "Delegate.") => client.request({ type: "conversation.submit", projectId, requestId: typeof content === "string" ? content : "image-fixture", content }), cleanup: async () => { client.close(); await setup.cleanup(); } };
	} catch (error) { await setup.cleanup(); throw error; }
}

test("official-agent worker receives its brief in its isolated workspace and reports with ACP progress", async () => {
	const s = await workerSetup("Read the fixture and report.", { isolated: true });
	try {
		await s.submit();
		await s.view.waitForView(v => v.entries.some(entry => entryText(entry).includes("[worker official reported]")));
		const workers = await s.client.request({ type: "workers.list", projectId: s.projectId });
		if (workers.type !== "workers.list") throw new Error(JSON.stringify(workers));
		const worker = workers.workers[0]!;
		expect(worker.workspacePath).toBeTruthy();
		const transcript = new ViewClient(s.client);
		await transcript.start(s.projectId, { workerId: "official" });
		const serialized = JSON.stringify(transcript.view?.entries);
		expect(serialized).toContain("Reading a file (in progress)");
		expect(serialized).toContain("Reading a file (completed)");
		expect(serialized).toContain("Permission: approved (allow_once)");
		expect(serialized).not.toContain('"type":"toolCall"');
		expect(serialized).toContain('"totalTokens":18');
		const events = await fixtureEvents(s.setup.dataDir);
		expect(events).toContainEqual({ event: "session/new", cwd: worker.workspacePath, actualCwd: worker.workspacePath, mcpServers: ["kemiri"] });
		expect(events).toContainEqual({ event: "initialize", version: 1, sanitized: true, hasKey: true, args: ["acp", "--gemini-dir", join(s.setup.dataDir, "official-agents", "antigravity", "profile"), "--app-data-dir", "antigravity-acp"] });
		expect(events).toContainEqual({ event: "model", model: AGY.modelId });
		expect(JSON.parse(await readFile(join(s.setup.dataDir, "official-agents", "antigravity", "profile", "antigravity-acp", "settings.json"), "utf8"))).toMatchObject({ agentMode: "", enableTerminalSandbox: false, toolPermission: "always-proceed" });
		const prompt = events.find(e => e.event === "prompt").text;
		expect(prompt).toContain('You are the worker "official"');
		expect(prompt).toContain("Your first board task is T1. If reassigned, use the board task named in the new brief.");
		expect(prompt).toContain("--- User input ---\nRead the fixture and report.");
		const catalog = await s.client.request({ type: "models.list" });
		if (catalog.type !== "models.list") throw new Error(JSON.stringify(catalog));
		expect(catalog.models.find(m => m.provider === AGY.provider && m.modelId === "other")?.workerOnly).toBe(true);
		expect(catalog.providers.find(p => p.id === AGY.provider)?.officialAgent?.installedVersion).toBe("1.5.12");
	} finally { await s.cleanup(); }
}, 30_000);

test("ACP-reported Neon input, cache reads and thought tokens reach the request log at catalog rates", async () => {
	const neon = { provider: AGY.provider, modelId: "gemini-4-neon" };
	const s = await workerSetup("NEON_USAGE", { model: neon });
	try {
		await s.submit();
		await s.view.waitForView(v => v.entries.some(entry => entryText(entry).includes("[worker official reported]")));
		const requestLog = s.setup.server.requestLog!;
		await requestLog.flush();
		const row = requestLog.store.rows({ from: 0, to: Date.now() + 1, projectId: s.projectId }).find(row => row.provider === AGY.provider);
		expect(row).toMatchObject({
			model: neon.modelId, taskId: "T1", priced: true, input: 200_000, output: 100_000,
			cacheRead: 2_000_000, costInput: 0.6, costOutput: 1.5, costCacheRead: 0.3,
		});
		expect(row!.cost).toBeCloseTo(2.4);
		const catalog = await s.client.request({ type: "models.list" });
		if (catalog.type !== "models.list") throw new Error("Expected catalog");
		expect(catalog.models.find(model => model.modelId === neon.modelId)?.name).toBe("Renamed Neon from ACP");
	} finally { await s.cleanup(); }
});

test("the two-second live tick sends only the changed trail to delta clients and a full board to older clients", async () => {
 const s = await workerSetup("LIVE_TASK HOLD_TURN");
 const modern = await TestClient.open(s.setup.server);
 try {
  const { runtime } = await s.setup.server.manager.open(s.projectId);
  await runtime.harness.commit(async tx => {
   const board = await openBoard(tx, runtime.conversation.id);
   for (let index = 0; index < 120; index++) {
    saveTask(board, { task: {
     title: `Verify checkout scenario ${index + 1}`,
     description: "Exercise checkout with a saved shipping address and a gift card balance. ".repeat(8),
     acceptance: "The cart, confirmation email and order history agree on the remaining balance.",
     status: "todo", blockedBy: [], blockedReason: null, writeScopes: [],
    }, author: "coordinator", now: new Date().toISOString() });
    board.tasks.at(-1)!.report.results = "Recorded the initial balance and checked the receipts from the synthetic checkout. ".repeat(9);
   }
  }, BACKGROUND_CONTEXT);
  await modern.request({ type: "hello", protocolVersion: 1, client: { name: "test", version: "1", features: ["board-delta"] } });
  const baseline = await modern.request({ type: "board.get", projectId: s.projectId });
  if (baseline.type !== "board.get" || !baseline.stream) throw new Error("Expected a sequenced full board");
  expect(baseline.board.tasks).toHaveLength(122);
  const archived = await modern.request({ type: "board.get", projectId: s.projectId, includeArchived: true });
  expect(archived.type === "board.get" && archived.stream).toBeUndefined();
  const started = performance.now();
  await s.submit();
   const event = await s.client.waitFor(m => m.type === "board.state" && m.board.tasks.some(t =>
   t.id === "T1" && t.live?.pulse?.tool === "execute" && t.live.lines.some(line => line.kind === "auto")));
  const delta = await modern.waitFor(m => m.type === "board.delta" && m.taskLive?.some(task => task.taskId === "T1" && task.pulse?.tool === "execute") === true);
  if (event.type !== "board.state" || delta.type !== "board.delta") throw new Error("Expected both live tick formats");
  expect(performance.now() - started).toBeGreaterThanOrEqual(1_900);
  expect(event.sequence).toBeUndefined();
  const sentDeltas = modern.messages.filter((m): m is BoardDeltaEvent => m.type === "board.delta" && m.sequence <= delta.sequence);
  expect(sentDeltas.map(m => m.baseSequence)).toEqual(sentDeltas.map((_, index) => baseline.stream!.sequence + index));
  const deltaBytes = Buffer.byteLength(JSON.stringify(delta));
  const fullBytes = Buffer.byteLength(JSON.stringify(event));
  console.log(`Board live tick UTF-8 bytes: delta ${deltaBytes}; legacy full ${fullBytes}`);
  expect(deltaBytes).toBeLessThan(3_000);
  expect(fullBytes).toBeGreaterThan(150_000);
  const resync = await modern.request({ type: "board.get", projectId: s.projectId });
  expect(resync.type === "board.get" && resync.stream?.sequence).toBeGreaterThan(delta.sequence);
  expect(resync.type === "board.get" && resync.board.tasks).toHaveLength(122);
  const live = event.board.tasks.find(t => t.id === "T1")?.live;
  expect(live?.pulse?.label).toBe("Running a command");
  expect(live?.counters).toEqual({ steps: 12, filesChanged: 2, filesSaved: 0, checks: 0, commits: 0 });
  expect(live?.plan).toEqual([
   { text: "Read the checkout flow", status: "done" }, { text: "Draft gift card support", status: "doing" },
   { text: "Verify partial payments", status: "todo" },
  ]);
  expect(live?.lines.filter(line => line.kind === "fact").map(line => line.text)).toEqual(["Changed 2 files"]);
  const auto = live?.lines.find(line => line.kind === "auto");
  expect(auto?.text).toMatch(/Editing/);
  expect(auto?.evidence?.steps.some(step => step.description.includes("Editing a file"))).toBe(true);
  const transcript = new ViewClient(s.client);
  await transcript.start(s.projectId, { workerId: "official" });
  const transcriptJson = JSON.stringify(transcript.view?.entries);
  expect(transcriptJson).toContain("Running a command (in progress)");
  expect(transcriptJson).not.toContain("synthetic raw command");
  expect(transcriptJson).not.toContain("synthetic diff text");
  expect(transcript.view?.entries.some(entry => String(entry.id) === auto?.evidence?.steps.find(step => step.description.includes("Editing a file"))?.entryId)).toBe(true);
 } finally { modern.close(); await s.cleanup(); }
}, 30_000);

test("a taskless official worker keeps ACP plans in its thinking", async () => {
 const s = await workerSetup("Read the fixture and report.", { taskless: true });
 try {
  await s.submit();
  await s.view.waitForView(v => v.entries.some(entry => entryText(entry).includes("[worker official reported]")));
  const transcript = new ViewClient(s.client);
  await transcript.start(s.projectId, { workerId: "official" });
  expect(JSON.stringify(transcript.view?.entries)).toContain("Plan: Read fixture (in_progress)");
 } finally { await s.cleanup(); }
}, 30_000);

async function watchHeld(s: Awaited<ReturnType<typeof workerSetup>>) {
	// Wait on a coordinator view event before watching the worker's live progress, not on a timer or process poll.
	await s.view.waitForView(v => v.entries.some(entry => entry.kind === "pi.tool-result"));
	const transcript = new ViewClient(s.client);
	await transcript.start(s.projectId, { workerId: "official" });
	await transcript.waitForView(v => JSON.stringify(v).includes("Permission: approved"));
}

async function waitForLogin(client: TestClient, loginId: string, status: AuthLogin["status"]): Promise<AuthLogin> {
	const event = await client.waitFor(m => m.type === "credentials.login" && m.login.id === loginId && m.login.status === status);
	if (event.type !== "credentials.login") throw new Error("Expected an OAuth login event");
	return event.login;
}

async function startSubscription(client: TestClient) {
	const start = await client.request({ type: "credentials.loginStart", providerId: AGY.provider });
	if (start.type !== "credentials.loginStart") throw new Error("Expected Antigravity to offer OAuth");
	return waitForLogin(client, start.login.id, "prompt");
}

async function signInWithFakeCode(client: TestClient) {
	const login = await startSubscription(client);
	const link = login.events.find(event => event.type === "auth_url");
	if (!link || !login.prompt) throw new Error("Expected a browser link and code prompt");
	expect(login.prompt.type).toBe("manual_code");
	const value = `synthetic-${new URL(link.url).searchParams.get("state")}`;
	expect((await client.request({ type: "credentials.loginAnswer", loginId: login.id, promptId: login.prompt.id, value })).type).toBe("credentials.loginAnswer");
	const completed = await waitForLogin(client, login.id, "succeeded");
	expect(completed.events.some(event => event.type === "auth_url")).toBe(false);
	return { value, url: link.url };
}

async function authType(client: TestClient) {
	const result = await client.request({ type: "models.list" });
	if (result.type !== "models.list") throw new Error("Expected a model catalog");
	const provider = result.providers.find(p => p.id === AGY.provider);
	expect(provider?.oauth).toMatchObject({ name: "Google AI subscription", isSubscription: true });
	return provider?.authType;
}

test("switching Antigravity sign-in cancels the old process and the same worker uses the newly selected account", async () => {
	const logs: string[] = [];
	const s = await workerSetup("HOLD_TURN", { log: message => logs.push(message) });
	try {
		expect(await authType(s.client)).toBe("api_key");
		await s.submit();
		await watchHeld(s);
		const { value, url } = await signInWithFakeCode(s.client);
		expect(await authType(s.client)).toBe("oauth");
		expect(await fixtureEvents(s.setup.dataDir)).toContainEqual({ event: "cancel" });
		const profiles = await subscriptionProfiles(s.setup.dataDir);
		expect(profiles).toHaveLength(1);
		const profile = join(agentDir(s.setup.dataDir), profiles[0]!);
		const privateToken = await readFile(join(profile, "fake-native-auth"), "utf8");
		expect(JSON.parse(await readFile(s.setup.credentials.path, "utf8"))).toEqual({ [AGY.provider]: {
			type: "oauth", access: "", refresh: "", expires: Number.MAX_SAFE_INTEGER, nativeProfile: profiles[0]!.slice(13),
		} });
		expect((await stat(profile)).mode & 0o777).toBe(0o700);
		await s.view.waitForView(v => v.entries.some(e => entryText(e).startsWith("[worker official failed:")));
		await s.submit("Follow up: FAIL_REFRESH");
		await s.view.waitForView(v => v.entries.some(e => entryText(e).includes("Sign in again under Settings")));
		const apiKey = `synthetic-${crypto.randomUUID()}`;
		expect((await s.client.request({ type: "credentials.set", providerId: AGY.provider, apiKey })).type).toBe("credentials.set");
		expect(await authType(s.client)).toBe("api_key");
		expect(await subscriptionProfiles(s.setup.dataDir)).toHaveLength(0);
		await s.submit("Follow up: Report with the API key.");
		await s.view.waitForView(v => v.entries.some(e => entryText(e).startsWith("[worker official reported]")));
		const events = await authEvents(s.setup.dataDir);
		expect(events.filter(e => e.event === "open")).toEqual([
			{ event: "open", mode: "gemini-api-key", usesSelectedAuth: true },
			{ event: "open", mode: "oauth-personal", usesSelectedAuth: true },
			{ event: "open", mode: "gemini-api-key", usesSelectedAuth: true },
		]);
		expect(events).toContainEqual({ event: "logout", method: "oauth-personal", hadNativeAuth: true });
		expect(events.some(e => e.event === "authenticate")).toBe(false);
		const retained = [JSON.stringify(logs), JSON.stringify(s.view.view?.entries), JSON.stringify(events), JSON.stringify(await fixtureEvents(s.setup.dataDir))].join("\n");
		for (const secret of [value, url, privateToken, apiKey]) expect(retained.includes(secret)).toBe(false);
	} finally { await s.cleanup(); }
}, 30_000);

test("Antigravity sign-out calls native logout and removes the profile and marker", async () => {
	const setup = await createSetup({ antigravityCommand: fakeAgent });
	const client = await TestClient.open(setup.server);
	try {
		await client.hello();
		await signInWithFakeCode(client);
		expect(await client.request({ type: "credentials.delete", providerId: AGY.provider })).toMatchObject({ type: "credentials.delete", deleted: true });
		expect(await setup.credentials.read(AGY.provider)).toBeUndefined();
		expect(await authType(client)).toBeUndefined();
		expect(await subscriptionProfiles(setup.dataDir)).toHaveLength(0);
		expect(await authEvents(setup.dataDir)).toContainEqual({ event: "logout", method: "oauth-personal", hadNativeAuth: true });
	} finally { client.close(); await setup.cleanup(); }
});

test("Antigravity sign-in reports a recognized rejection without exposing output or the submitted code", async () => {
	const logs: string[] = [];
	const setup = await createSetup({ antigravityCommand: fakeAgent, log: message => logs.push(message) });
	const client = await TestClient.open(setup.server);
	try {
		await client.hello();
		const login = await startSubscription(client);
		const value = "synthetic-rejected-code";
		await client.request({ type: "credentials.loginAnswer", loginId: login.id, promptId: login.prompt!.id, value });
		const failed = await waitForLogin(client, login.id, "failed");
		expect(failed.error).toContain("Google rejected it (invalid_grant)");
		const published = JSON.stringify({ failed, logs });
		expect(published).not.toContain(value);
		expect(published).not.toContain("synthetic-do-not-log");
		expect(published).not.toContain("error_description");
		expect(await authType(client)).toBeUndefined();
	} finally { client.close(); await setup.cleanup(); }
});

for (const action of ["cancel", "timeout", "save key"] as const) test(`Antigravity ${action} ends an unanswered native login without saving a marker`, async () => {
	const setup = await createSetup({ antigravityCommand: fakeAgent, ...(action === "timeout" ? { logins: { idleTimeoutMs: 1_500 } } : {}) });
	const client = await TestClient.open(setup.server);
	try {
		await client.hello();
		const login = await startSubscription(client);
		const pid = (await authEvents(setup.dataDir)).find(event => event.event === "login-started").pid as number;
		if (action === "cancel") expect((await client.request({ type: "credentials.loginCancel", loginId: login.id })).type).toBe("credentials.loginCancel");
		if (action === "save key") expect((await client.request({ type: "credentials.set", providerId: AGY.provider, apiKey: `synthetic-${crypto.randomUUID()}` })).type).toBe("credentials.set");
		const finished = await waitForLogin(client, login.id, action === "timeout" ? "failed" : "cancelled");
		if (action === "timeout") expect(finished.error).toContain("timed out");
		expect(finished.events.some(event => event.type === "auth_url")).toBe(false);
		expect(await authType(client)).toBe(action === "save key" ? "api_key" : undefined);
		// Deletion is serialized behind the native process cleanup, even after the UI has seen cancel.
		expect((await client.request({ type: "credentials.delete", providerId: AGY.provider })).type).toBe("credentials.delete");
		expect(await subscriptionProfiles(setup.dataDir)).toHaveLength(0);
		expect(() => process.kill(pid, 0)).toThrow();
	} finally { client.close(); await setup.cleanup(); }
}, 10_000);

async function bridgeStatus(grant: OfficialAgentMcpGrant | undefined, useWrongToken = false) {
	if (!grant) throw new Error("No fixture bridge was granted");
	const env = Object.fromEntries(grant.server.env.map(({ name, value }) => [name, value]));
	const response = await fetch(env[BRIDGE_URL_ENV]!, {
		method: "POST", headers: { authorization: `Bearer ${useWrongToken ? "0".repeat(64) : env[BRIDGE_TOKEN_ENV]}`, "content-type": "application/json" },
		body: '{"method":"tools/list"}', signal: AbortSignal.timeout(5000), proxy: "", redirect: "error",
	});
	await response.body?.cancel();
	return response.status;
}

function observeBridgeGrant() {
	return spyOn(OfficialAgentMcpBridge.prototype, "grant");
}

function incompatibleSchemaPatterns(schema: unknown, path: string): { path: string; pattern: string }[] {
	if (typeof schema !== "object" || schema === null) return [];
	return Object.entries(schema).flatMap(([key, value]) => {
		const memberPath = `${path}/${key}`;
		if (key !== "pattern" || typeof value !== "string") return incompatibleSchemaPatterns(value, memberPath);
		// Compile with JS and reject common RE2-incompatible tokens without a Go test dependency.
		// Tokenize escapes first so a literal backslash cannot be mistaken for a backreference.
		const tokens = value.match(/\\[\s\S]|\(\?(?:[=!]|<[=!])/g) ?? [];
		const incompatible = { path: memberPath, pattern: value };
		if (tokens.some(token => token.startsWith("(?") || /\\[1-9cku]/.test(token))) return [incompatible];
		try { new RegExp(value, "u"); } catch { return [incompatible]; }
		return [];
	});
}

test("official workers lazily discover tools and can update only their own task and retain only files inside the workspace", async () => {
	const s = await workerSetup("EXERCISE_MCP", { isolated: true });
	const grants = observeBridgeGrant();
	try {
		await s.submit();
		await s.view.waitForView(v => v.entries.some(entry => entryText(entry).includes("[worker official reported]")));
		const events = await fixtureEvents(s.setup.dataDir);
		const expectedTools = ["app_list", "app_publish", "app_start", "app_stop", "app_unpublish", "artifact_save", "task_progress"];
		expect(events).toContainEqual({ event: "mcp-tools", tools: expectedTools });
		expect(events.findIndex(event => event.event === "mcp-tools")).toBeGreaterThan(events.findIndex(event => event.event === "prompt"));
		expect(events.findIndex(event => event.event === "mcp-call")).toBeGreaterThan(events.findIndex(event => event.event === "mcp-tools"));
		const schemas = events.find(event => event.event === "mcp-tool-schemas")?.tools as { name: string; inputSchema: unknown }[] | undefined;
		expect(schemas?.map(tool => tool.name).sort()).toEqual(expectedTools);
		expect(schemas?.flatMap(tool => incompatibleSchemaPatterns(tool.inputSchema, tool.name))).toEqual([]);
		const calls = Object.fromEntries(events.filter(e => e.event === "mcp-call").map(e => [e.label, e]));
		for (const label of ["spoof-progress", "unlisted", "outside", "symlink", "spoof-artifact"]) expect(calls[label]?.failed).toBe(true);
		for (const label of ["outside", "symlink"]) expect(calls[label]?.content[0].text).toContain("must resolve inside");
		for (const label of ["progress", "artifact", "revision"]) expect(calls[label]?.failed).toBe(false);
		expect(calls.progress?.content[0].text).toBe(`Updated the report of T1 (report r1; milestone "Fixture reached the bridge" saved).\n${resultsParagraphWarning}`);
		const { runtime } = await s.setup.server.manager.open(s.projectId);
		const state = await runtime.board.state();
		expect(state.tasks[0]?.report.results).toBe(`- ${wrappedReportParagraph}`);
		expect(state.tasks[1]?.report.results).toBe("");
		const checkpoint = (await runtime.board.history("T1")).find(entry => entry.label === "Fixture reached the bridge");
		expect(checkpoint?.by).toMatchObject({ author: "worker", threadId: "main", workerId: "official" });
		const artifacts = await s.setup.server.artifacts.list(s.projectId);
		expect(artifacts).toHaveLength(1);
		expect(artifacts[0]).toMatchObject({ taskId: "T1", threadId: "main", workerId: "official", tags: ["phone", "web", "after"], version: 2, showInChat: true });
		expect(await readFile(s.setup.server.artifacts.filePath(artifacts[0]!), "utf8")).toBe("Second proof");
		const grant = grants.mock.results[0]?.value as OfficialAgentMcpGrant | undefined;
		expect(await bridgeStatus(grant, true)).toBe(403);
		expect(await bridgeStatus(grant)).toBe(200);
	} finally { grants.mockRestore(); await s.cleanup(); }
}, 30_000);

test("reassigning an official worker reloads its native session with a grant for the new task", async () => {
	const s = await workerSetup("Read the fixture.", { isolated: true });
	const grants = observeBridgeGrant();
	try {
		await s.submit();
		await s.view.waitForView(v => v.entries.some(entry => entryText(entry).includes("[worker official reported]")));
		const original = grants.mock.results[0]?.value as OfficialAgentMcpGrant | undefined;
		expect(await bridgeStatus(original)).toBe(200);
		await s.submit("Reassign the worker.");
		await s.view.waitForView(v => v.entries.filter(entry => entryText(entry).startsWith("[worker official reported]")).length === 2);
		const events = await fixtureEvents(s.setup.dataDir);
		expect(events.filter(e => e.event === "session/new")).toHaveLength(1);
		expect(events.filter(e => e.event === "session/load")).toHaveLength(1);
		expect(await bridgeStatus(original)).toBe(403);
		const { runtime } = await s.setup.server.manager.open(s.projectId);
		const { tasks } = await runtime.board.state();
		expect(tasks.find(task => task.id === "T1")?.report.results).toBe("");
		expect(tasks.find(task => task.id === "T2")?.report.results).toBe(`- ${wrappedReportParagraph}`);
		expect(await s.setup.server.artifacts.list(s.projectId)).toMatchObject([{ taskId: "T2" }]);
	} finally { grants.mockRestore(); await s.cleanup(); }
}, 30_000);

test("a live official grant follows the assigned task without restarting the agent", async () => {
	const s = await workerSetup("HOLD_TURN", { taskless: true });
	const grants = observeBridgeGrant();
	try {
		await s.submit();
		await watchHeld(s);
		const scope = grants.mock.calls[0]![0];
		const progress = () => scope.call("task_progress", { addResult: "Reading the fixture." }, crypto.randomUUID(), new AbortController().signal);
		expect((await progress()).isError).toBe(true);
		await s.submit("Link the worker.");
		await s.view.waitForView(v => v.entries.some(entry => entry.kind === "pi.tool-result" && JSON.stringify(entry).includes("Linked worker")));
		expect(await scope.isCurrent()).toBe(true);
		expect((await progress()).isError).not.toBe(true);
		const { runtime } = await s.setup.server.manager.open(s.projectId);
		expect((await runtime.board.state()).tasks[1]!.report.results).toBe("- Reading the fixture.");
		expect(grants).toHaveBeenCalledTimes(1);
	} finally { grants.mockRestore(); await s.cleanup(); }
}, 30_000);

test("an unassigned official worker gets artifact and app tools but loses its grant when forgotten", async () => {
	const s = await workerSetup("Read the fixture.", { taskless: true });
	const grants = observeBridgeGrant();
	try {
		await s.submit();
		await s.view.waitForView(v => v.entries.some(entry => entryText(entry).includes("[worker official reported]")));
		expect(await fixtureEvents(s.setup.dataDir)).toContainEqual({ event: "mcp-tools", tools: ["app_list", "app_publish", "app_start", "app_stop", "app_unpublish", "artifact_save", "task_progress"] });
		const grant = grants.mock.results[0]?.value as OfficialAgentMcpGrant | undefined;
		expect(await bridgeStatus(grant)).toBe(200);
		await s.submit("Forget the worker.");
		await s.view.waitForView(v => v.entries.some(entry => entry.kind === "pi.tool-result" && JSON.stringify(entry).includes('Forgot worker')));
		expect(await bridgeStatus(grant)).toBe(403);
	} finally { grants.mockRestore(); await s.cleanup(); }
}, 30_000);

test("the MCP bridge uses the executable directly for a compiled backend", () => {
	expect(bridgeCommand("/tmp/kemiri", "/$bunfs/root/kemiri")).toEqual({ command: "/tmp/kemiri", args: [OFFICIAL_AGENT_MCP_COMMAND] });
});

test("worker stop sends ACP cancel and rejects permission requests during teardown", async () => {
	const s = await workerSetup("HOLD_TURN");
	const grants = observeBridgeGrant();
	try {
		await s.submit();
		await watchHeld(s);
		const grant = grants.mock.results[0]?.value as OfficialAgentMcpGrant | undefined;
		expect(await bridgeStatus(grant)).toBe(200);
		await s.submit("Stop the worker.");
		await s.view.waitForView(v => v.entries.some(entry => entry.kind === "pi.tool-result" && JSON.stringify(entry).includes('Stopped worker')));
		expect(await fixtureEvents(s.setup.dataDir)).toContainEqual({ event: "late-permission", selection: { outcome: "cancelled" } });
		expect(await bridgeStatus(grant)).toBe(403);
	} finally { grants.mockRestore(); await s.cleanup(); }
}, 30_000);

test("a peek at an official worker reports an unread message, without guessing about its command", async () => {
	const s = await workerSetup("HOLD_TURN");
	try {
		await s.submit();
		await watchHeld(s);
		await s.submit("Follow up: Skip the build.");
		await s.view.waitForView(v => v.entries.some(entry => entry.kind === "pi.tool-result" && JSON.stringify(entry).includes("Sent to worker")));
		const { runtime } = await s.setup.server.manager.open(s.projectId);
		const text = (await runtime.workers.peek("official", Date.now() + 5 * 60_000))!.text;
		expect(text).toMatch(/\nYour message queued 5m \ds ago is unread until this run ends\.\n/);
		expect(text).not.toMatch(/has run for|printed/);
	} finally { await s.cleanup(); }
}, 30_000);

test("a backend restart reloads the session and sends a continuation, not the original brief", async () => {
	const s = await workerSetup("HOLD_TURN");
	try {
		await s.submit();
		await watchHeld(s);
		const nextClient = await TestClient.open(await s.setup.restart());
		try {
			await nextClient.hello();
			const view = new ViewClient(nextClient);
			await view.start(s.projectId);
			await view.waitForView(v => v.entries.some(entry => entryText(entry).includes("[Kemiri was interrupted and resumed this turn.]")));
			const events = await fixtureEvents(s.setup.dataDir);
			expect(events).toContainEqual({ event: "session/load", cwd: s.setup.projectDir, actualCwd: s.setup.projectDir, sessionId: "fake-acp-session", mcpServers: ["kemiri"] });
			const prompts = events.filter(e => e.event === "prompt").map(e => e.text);
			expect(events.filter(e => e.event === "mcp-tools")).toHaveLength(2);
			expect(prompts).toHaveLength(2);
			expect(prompts[0]).toContain("HOLD_TURN");
			expect(prompts[1]).toMatch(/^Kemiri restarted while you worked\./);
			expect(prompts[1]).not.toContain("HOLD_TURN");
			expect(s.setup.models.getModel(AGY.provider, "other")?.name).toBe("Another model");
			const transcript = new ViewClient(nextClient);
			await transcript.start(s.projectId, { workerId: "official" });
			const entries = transcript.view?.entries.filter(entry => entry.kind === "pi.tool-result");
			expect(entries?.map(entry => JSON.stringify(entry))).toEqual([
				expect.stringContaining("Reading a file (in progress)"), expect.stringContaining("Reading a file (completed)"),
			]);
		} finally { nextClient.close(); }
	} finally { await s.cleanup(); }
}, 30_000);

for (const mode of ["signed-out", "died"] as const) test(`worker reports ${mode} with a readable reason`, async () => {
	const s = await workerSetup(mode === "died" ? "DIE_DURING_TURN" : "Read the fixture.", { signedOut: mode === "signed-out" });
	const grants = observeBridgeGrant();
	try {
		await s.submit();
		const expected = mode === "died" ? "agent process died" : "Settings → Accounts and API keys";
		await s.view.waitForView(v => v.entries.some(entry => entryText(entry).startsWith("[worker official failed:") && entryText(entry).includes(expected)));
		const board = await s.client.request({ type: "board.get", projectId: s.projectId });
		if (board.type !== "board.get") throw new Error(JSON.stringify(board));
		expect(board.board.tasks.find(task => task.id === "T1")).toMatchObject({ status: "blocked", blockedReason: expect.stringContaining(expected) });
		expect(await bridgeStatus(grants.mock.results[0]?.value as OfficialAgentMcpGrant | undefined)).toBe(403);
	} finally { grants.mockRestore(); await s.cleanup(); }
}, 30_000);

test("project configuration refuses a worker-only coordinator or report-audit model", async () => {
	const s = await workerSetup("Read the fixture.");
	try {
		for (const change of [{ coordinatorModel: AGY }, { reportAudit: { mode: "model" as const, model: AGY, dailyTokens: 65_000 } }]) {
			expect(errorOf(await s.client.request({ type: "projects.configure", projectId: s.projectId, ...change })).message).toContain("only in worker conversations");
		}
	} finally { await s.cleanup(); }
});

test("a journal replays done and failed turns without prompting twice", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "official-journal-"));
	const credentials = new FileCredentialStore(join(dataDir, "credentials.json"));
	const definition = antigravityDefinition(dataDir, fakeAgent);
	await setCredential(credentials);
	async function turn(sessionId: string, text: string) {
		const sessions = new OfficialAgentSessions(dataDir, credentials);
		try {
			const models = createModels({ credentials });
			models.setProvider(sessions.provider(definition));
			const message: Message = { role: "user", content: text, timestamp: 1 };
			sessions.tag(message, { projectId: "fake", conversationId: 1, turnId: "one-turn", cwd: dataDir });
			return await models.completeSimple(models.getModel(AGY.provider, AGY.modelId)!, { messages: [message] }, { sessionId });
		} finally { await sessions.close(); }
	}
	try {
		for (const [sessionId, text, stopReason] of [["done", "Report.", "stop"], ["failed", "DIE_DURING_TURN", "error"]]) {
			const first = await turn(sessionId!, text!);
			const replay = await turn(sessionId!, text!);
			expect(replay.stopReason).toBe(stopReason! as "stop" | "error");
			expect(replay.content).toEqual(first.content.filter(block => block.type === "text"));
			expect(replay.errorMessage).toEqual(first.errorMessage);
		}
		expect((await fixtureEvents(dataDir)).filter(event => event.event === "prompt")).toHaveLength(2);
		const dir = join(dataDir, "official-agents", "antigravity");
		for (const file of (await readdir(dir)).filter(name => name.endsWith(".json"))) expect((await stat(join(dir, file))).mode & 0o777).toBe(0o600);
	} finally { await rm(dataDir, { recursive: true, force: true }); }
});

test("first sign-in launches fake agy from a verified tar larger than 256 MiB", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "official-install-large-"));
	try {
		const padding = 256 * 1024 * 1024;
		const tar = Buffer.alloc(padding + 2560);
		const launcher = `#!/bin/sh\n[ "$1" = --version ] && { printf '1.5.12\\n'; exit; }\nexec bun '${fakeAgent}' "$@"\n`;
		tar.write("antigravity");
		tar.write(Buffer.byteLength(launcher).toString(8).padStart(11, "0") + "\0", 124);
		tar[156] = 48;
		tar.write(launcher, 512);
		tar.write("other-member", 1024);
		tar.write(padding.toString(8).padStart(11, "0") + "\0", 1024 + 124);
		tar[1024 + 156] = 48;
		const archive = gzipSync(tar, { level: 1 });
		const release = { url: "https://example.com/agy.tar.gz", sha512: createHash("sha512").update(archive).digest("hex") };
		const installer = new AntigravityInstaller({ dataDir, platform: "linux_amd64", pin: { version: "1.5.12", platforms: { linux_amd64: release } },
			fetch: Object.assign(async () => new Response(new Uint8Array(archive)), fetch) });
		const credentials = new FileCredentialStore(join(dataDir, "credentials.json"));
		const definition = antigravityDefinition(dataDir);
		const accounts = new OfficialAgentAccounts({ directory: agentDir(dataDir), credentials,
			definition: { ...definition, install: () => installer.ensure() }, stopWorkers: async () => {}, log: () => {} });
		let authorizationUrl: string | undefined;
		expect(await installer.installedVersion()).toBeNull();
		const marker = await accounts.login({ signal: AbortSignal.timeout(10_000),
			notify: event => { if (event.type === "auth_url") authorizationUrl = event.url; },
			prompt: async prompt => {
				if (!authorizationUrl || prompt.type !== "manual_code") throw new Error("Missing fake agy login prompt");
				return `synthetic-${new URL(authorizationUrl).searchParams.get("state")}`;
			},
		});
		expect(await installer.installedVersion()).toBe("1.5.12");
		expect(await credentials.read(AGY.provider)).toEqual(marker);
		expect(await authEvents(dataDir)).toContainEqual({ event: "login-finished" });
	} finally { await rm(dataDir, { recursive: true, force: true }); }
}, 15_000);

test("the pin verifies SHA-512 before installing the one executable from its archive", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "official-install-"));
	try {
		const launcher = "#!/bin/sh\nprintf '0.0.1\\n'\n";
		const tar = Buffer.alloc(2048);
		tar.write("antigravity");
		tar.write(Buffer.byteLength(launcher).toString(8).padStart(11, "0") + "\0", 124);
		tar[156] = 48;
		tar.write(launcher, 512);
		const archive = gzipSync(tar);
		const sha512 = createHash("sha512").update(archive).digest("hex");
		const release = { url: "https://example.com/agy.tar.gz", sha512 };
		const options = { dataDir, platform: "linux_amd64", fetch: (async () => new Response(new Uint8Array(archive))) as unknown as typeof fetch };
		const bad = new AntigravityInstaller({ ...options, pin: { version: "0.0.1", platforms: { linux_amd64: { ...release, sha512: "0".repeat(128) } } } });
		await expect(bad.ensure()).rejects.toThrow("SHA-512 mismatch");
		expect(await bad.installedVersion()).toBeNull();
		const installer = new AntigravityInstaller({ ...options, pin: { version: "0.0.1", platforms: { linux_amd64: release } } });
		const binary = await installer.ensure();
		expect(await readFile(binary, "utf8")).toBe(launcher);
		const wrongVersion = new AntigravityInstaller({ ...options, pin: { version: "0.0.2", platforms: { linux_amd64: release } } });
		await expect(wrongVersion.ensure()).rejects.toThrow("version check");
		expect(await wrongVersion.installedVersion()).toBeNull();
		expect(await readFile(binary, "utf8")).toBe(launcher);
		expect(await installer.installedVersion()).toBe("0.0.1");
		expect((await stat(binary)).mode & 0o777).toBe(0o755);
	} finally { await rm(dataDir, { recursive: true, force: true }); }
});

for (const [brief, reported] of [["MISSING_USAGE", false], ["ZERO_USAGE", true]] as const) test(`ACP turn distinguishes ${brief} from measured token counts`, async () => {
 const s = await workerSetup(brief, { model: { provider: "antigravity", modelId: "gemini-4-neon" } });
 try {
  await s.submit();
  await s.view.waitForView(v => v.entries.some(entry => entryText(entry).includes("[worker official reported]")));
  const transcript = new ViewClient(s.client);
  await transcript.start(s.projectId, { workerId: "official" });
  expect(JSON.stringify(transcript.view?.entries)).toContain(`"tokenCountsReported":${reported}`);
  const requestLog = s.setup.server.requestLog!;
  await requestLog.flush();
  expect(requestLog.store.rows({ from: 0, to: Date.now() + 1, projectId: s.projectId }).find(row => row.provider === AGY.provider)).toMatchObject({ input: 0, output: 0, priced: reported });
 } finally { await s.cleanup(); }
}, 30_000);

async function waitAcpQuestion(client: TestClient, projectId: string, text: string) {
 const deadline = Date.now() + 10_000;
 while (Date.now() < deadline) {
  const board = await client.request({ type: "board.get", projectId });
  if (board.type === "board.get") {
   const question = board.board.questions.find(question => question.status === "open" && question.text.includes(text));
   if (question) return question;
  }
  await Bun.sleep(100);
 }
 throw new Error("ACP question did not reach the board");
}

for (const action of ["jj git fetch", "jj new main@origin", "task_progress", "external edit"]) test(`ACP approves ${action} without a board question`, async () => {
 const s = await workerSetup(`REQUEST_PERMISSION ${action}`, { isolated: true });
 try {
  await s.submit();
  await s.view.waitForView(v => v.entries.some(entry => entryText(entry).includes("[worker official reported]")));
  expect(await fixtureEvents(s.setup.dataDir)).toContainEqual({ event: "permission", selection: { outcome: "selected", optionId: "once" } });
  expect(await s.client.request({ type: "board.get", projectId: s.projectId })).toMatchObject({ type: "board.get", board: { questions: [] } });
 } finally { await s.cleanup(); }
}, 30_000);

test("a forwarded subagent form reaches the owner and returns the native choice; subagent activity is visible", async () => {
 const s = await workerSetup("ASK_FORM");
 try {
  await s.submit();
  const question = await waitAcpQuestion(s.client, s.projectId, "Antigravity subagent asks");
  expect(question.options).toEqual(["Small change", "Broad change", "Decline this form", "Cancel this form"]);
  const live = await s.client.waitFor(message => message.type === "board.state" && message.board.tasks.some(task => task.id === "T1" && task.live?.pulse?.label === "Subagent working"));
  expect(live.type).toBe("board.state");
  expect(await s.client.request({ type: "board.question.answer", projectId: s.projectId, questionId: question.id, expectedRevision: question.revision, answer: "Small change" })).toMatchObject({ type: "board.question.answer" });
  await s.view.waitForView(v => v.entries.some(entry => entryText(entry).includes("[worker official reported]")));
  expect(await fixtureEvents(s.setup.dataDir)).toContainEqual({ event: "form-answer", result: { action: "accept", content: { approach: "small" } } });
 } finally { await s.cleanup(); }
}, 30_000);

test("a native question is withdrawn when its worker stops", async () => {
 const s = await workerSetup("ASK_FORM");
 try {
  await s.submit();
  const question = await waitAcpQuestion(s.client, s.projectId, "Which approach should the fixture use?");
  await s.submit("Stop the worker.");
  const { runtime } = await s.setup.server.manager.open(s.projectId);
  const deadline = Date.now() + 10_000;
  while ((await runtime.board.state()).questions.find(row => row.id === question.id)?.status === "open" && Date.now() < deadline) await Bun.sleep(100);
  expect((await runtime.board.state()).questions.find(row => row.id === question.id)?.status).toBe("withdrawn");
 } finally { await s.cleanup(); }
}, 30_000);

test("a loose Antigravity name starts the canonical model with the requested High thinking", async () => {
	const model = { provider: "antigravity", modelId: "gemini-4-neon" };
	const s = await workerSetup("Read the fixture.", { model, namedModel: "google-antigravity/gemini-neon-4-high" });
	try {
		await s.submit();
		const view = await s.view.waitForView(v => v.entries.some(entry => entryText(entry).includes("[worker official reported]")));
		const result = view.entries.filter(entry => entry.kind === "pi.tool-result").map(entryText).join("\n");
		expect(result).toContain('Started worker "official" on antigravity/gemini-4-neon');
		expect(result).not.toContain("not one of the project's worker models");
		const events = await fixtureEvents(s.setup.dataDir);
		expect(events).toContainEqual({ event: "model", model: "gemini-4-neon" });
		expect(events).toContainEqual({ event: "thinking", level: "high" });
	} finally { await s.cleanup(); }
}, 30_000);

test("an idle worker saved on a removed -high model ID is moved to the base model with High thinking before its next turn", async () => {
	const s = await workerSetup("Read the fixture.", { model: { provider: "antigravity", modelId: "gemini-4-neon" } });
	try {
		await s.submit();
		await s.view.waitForView(v => v.entries.some(entry => entryText(entry).includes("[worker official reported]")));
		const { runtime } = await s.setup.server.manager.open(s.projectId);
		// What the previous release stored for this worker: the -high alias in both the worker list and its conversation.
		await runtime.harness.commit(async tx => {
			const doc = await tx.doc(WorkersDoc, runtime.conversation.id);
			const worker = doc.workers.official!;
			worker.model = { provider: "antigravity", modelId: "gemini-4-neon-high" };
			worker.thinkingLevel = null;
			await configure(tx, worker.conversationId as never, { model: worker.model });
		}, BACKGROUND_CONTEXT);
		await Bun.write(eventFile(s.setup.dataDir), "");
		await s.submit("Follow up: Report again.");
		await s.view.waitForView(v => v.entries.filter(entry => entryText(entry).includes("[worker official reported]")).length >= 2);
		const workers = await s.client.request({ type: "workers.list", projectId: s.projectId });
		if (workers.type !== "workers.list") throw new Error(JSON.stringify(workers));
		expect(workers.workers[0]).toMatchObject({ model: { provider: "antigravity", modelId: "gemini-4-neon" }, thinkingLevel: "high" });
		expect((await runtime.harness.snapshot(AgentDoc, workers.workers[0]!.conversationId as never, BACKGROUND_CONTEXT))?.model).toMatchObject({ provider: "antigravity", modelId: "gemini-4-neon" });
	} finally { await s.cleanup(); }
}, 30_000);

test("startup moves idle workers on a removed -high model ID to the base model", async () => {
	const s = await workerSetup("Read the fixture.", { model: { provider: "antigravity", modelId: "gemini-4-neon" } });
	try {
		await s.submit();
		await s.view.waitForView(v => v.entries.some(entry => entryText(entry).includes("[worker official reported]")));
		const { runtime } = await s.setup.server.manager.open(s.projectId);
		await runtime.harness.commit(async tx => {
			const worker = (await tx.doc(WorkersDoc, runtime.conversation.id)).workers.official!;
			worker.model = { provider: "antigravity", modelId: "gemini-4-neon-high" };
			await configure(tx, worker.conversationId as never, { model: worker.model });
		}, BACKGROUND_CONTEXT);
		await runtime.workers.migrateLegacyWorkerModels();
		const worker = (await runtime.workers.state()).workers.official!;
		expect(worker).toMatchObject({ model: { provider: "antigravity", modelId: "gemini-4-neon" }, thinkingLevel: "high" });
		expect((await runtime.harness.snapshot(AgentDoc, worker.conversationId as never, BACKGROUND_CONTEXT))?.model).toMatchObject({ modelId: "gemini-4-neon" });
	} finally { await s.cleanup(); }
}, 30_000);

test("plain Neon uses the separate Extra thinking option and replaces the bootstrap catalog", async () => {
 const s = await workerSetup("Read the fixture.", { model: { provider: "antigravity", modelId: "gemini-4-neon" }, thinkingLevel: "xhigh" });
 try {
  await s.submit();
  await s.view.waitForView(v => v.entries.some(entry => entryText(entry).includes("[worker official reported]")));
  const events = await fixtureEvents(s.setup.dataDir);
  expect(events).toContainEqual({ event: "model", model: "gemini-4-neon" });
  expect(events).toContainEqual({ event: "thinking", level: "extra" });
  expect(events.findIndex(event => event.event === "model")).toBeLessThan(events.findIndex(event => event.event === "thinking"));
  const catalog = await s.client.request({ type: "models.list" });
  if (catalog.type !== "models.list") throw new Error("Expected catalog");
  expect(catalog.models.filter(model => model.provider === "antigravity").map(model => model.modelId).sort()).toEqual(["gemini-3.8-flash", "gemini-4-neon", "other"]);
  expect(catalog.models.find(model => model.modelId === "gemini-4-neon")).toMatchObject({ input: ["text", "image"], thinkingLevels: ["low", "medium", "high", "xhigh", "max"] });
 } finally { await s.cleanup(); }
}, 30_000);

test("the owner can forward a pasted image in a worker brief through native ACP image content", async () => {
 const s = await workerSetup("Describe this fixture image.", { includeImages: true });
 try {
  const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";
  await s.submit([{ type: "text", text: "Include this image in the worker brief." }, { type: "image", mimeType: "image/png", data }]);
  await s.view.waitForView(v => v.entries.some(entry => entryText(entry).includes("[worker official reported]")));
  expect(await fixtureEvents(s.setup.dataDir)).toContainEqual({ event: "image-prompt", images: [{ mimeType: "image/png", data }] });
 } finally { await s.cleanup(); }
}, 30_000);


test("an unanswered native form survives backend restart and the same turn consumes its answer once", async () => {
 const s = await workerSetup("ASK_FORM", { isolated: true });
 let reopened: TestClient | undefined;
 try {
  await s.submit();
  const before = await waitAcpQuestion(s.client, s.projectId, "Which approach should the fixture use?");
  const server = await s.setup.restart();
  reopened = await TestClient.open(server);
  await reopened.hello();
  const view = new ViewClient(reopened);
  await view.start(s.projectId);
  const resumed = await waitAcpQuestion(reopened, s.projectId, "Which approach should the fixture use?");
  expect(resumed.id).toBe(before.id);
  expect(await reopened.request({ type: "board.question.answer", projectId: s.projectId, questionId: resumed.id, expectedRevision: resumed.revision, answer: "Small change" })).toMatchObject({ type: "board.question.answer" });
  await view.waitForView(v => v.entries.some(entry => entryText(entry).includes("[worker official reported]")));
  const events = await fixtureEvents(s.setup.dataDir);
  expect(events.filter(event => event.event === "form-answer" && event.result?.action === "accept")).toEqual([{ event: "form-answer", result: { action: "accept", content: { approach: "small" } } }]);
 } finally { reopened?.close(); await s.cleanup(); }
}, 30_000);

function pidAlive(pid: number): boolean {
	try { process.kill(pid, 0); return true; } catch { return false; }
}

async function waitForStuckReady(dataDir: string): Promise<{ pid: number; bridgePid: number }> {
	const deadline = Date.now() + 10_000;
	while (Date.now() < deadline) {
		try {
			const ready = (await fixtureEvents(dataDir)).find(event => event.event === "stuck-ready") as { pid?: number; bridgePid?: number } | undefined;
			if (typeof ready?.pid === "number" && typeof ready?.bridgePid === "number") return { pid: ready.pid, bridgePid: ready.bridgePid };
		} catch { /* Event file not created yet. */ }
		await Bun.sleep(50);
	}
	throw new Error("Timed out waiting for stuck ACP fixture");
}

test("server shutdown kills an official-agent process tree that ignores session/cancel within the shutdown deadline", async () => {
	const logs: string[] = [];
	const s = await workerSetup("HOLD_TURN STUCK_CANCEL", { log: message => logs.push(message) });
	let pids: { pid: number; bridgePid: number } | undefined;
	try {
		await s.submit();
		pids = await waitForStuckReady(s.setup.dataDir);
		expect(pidAlive(pids.pid)).toBe(true);
		expect(pidAlive(pids.bridgePid)).toBe(true);

		await s.setup.server.stop({ timeoutMs: 1_500 });

		expect(logs.some(line => line.includes("shutdown timed out"))).toBe(false);
		expect(pidAlive(pids.pid)).toBe(false);
		expect(pidAlive(pids.bridgePid)).toBe(false);
	} finally {
		if (pids) {
			try { process.kill(-pids.pid, "SIGKILL"); } catch { /* already gone */ }
			try { process.kill(pids.bridgePid, "SIGKILL"); } catch { /* already gone */ }
		}
		await s.cleanup();
	}
}, 20_000);

test("server shutdown kills official-agent process trees even when an earlier teardown phase hangs", async () => {
	const logs: string[] = [];
	const s = await workerSetup("HOLD_TURN STUCK_CANCEL", { log: message => logs.push(message) });
	let pids: { pid: number; bridgePid: number } | undefined;
	const originalCloseAll = s.setup.server.manager.closeAll.bind(s.setup.server.manager);
	try {
		await s.submit();
		pids = await waitForStuckReady(s.setup.dataDir);
		expect(pidAlive(pids.pid)).toBe(true);
		expect(pidAlive(pids.bridgePid)).toBe(true);

		s.setup.server.manager.closeAll = () => new Promise<void>(() => {});
		await s.setup.server.stop({ timeoutMs: 400 });

		expect(pidAlive(pids.pid)).toBe(false);
		expect(pidAlive(pids.bridgePid)).toBe(false);
	} finally {
		s.setup.server.manager.closeAll = originalCloseAll;
		await originalCloseAll();
		if (pids) {
			try { process.kill(-pids.pid, "SIGKILL"); } catch { /* already gone */ }
			try { process.kill(pids.bridgePid, "SIGKILL"); } catch { /* already gone */ }
		}
		await s.cleanup();
	}
}, 20_000);
