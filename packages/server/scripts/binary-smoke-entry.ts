/** Test-only executable, never released: real coordinator/tools with a deterministic local model. */
import assert from "node:assert/strict";
import { applySelfUpdate } from "../../../scripts/installed-supervisor.ts";
import { LedgerWriter, readLedger } from "../src/update-ledger.ts";
import { assessLedger, restoreStores } from "../src/update-restore.ts";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { openSessionStorage, setSessionUpgradeObserver } from "../src/session-schema.ts";
import { openNodeSqliteReadOnly, setSqlite354SimulationForTests } from "../src/sqlite-readonly.ts";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { applyImmutable, type Op } from "@earendil-works/chord/delta";
import { createModels } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import type { ConversationView, ServerMessage } from "@kemiri/protocol";
import { loadServerEnv, resolvedServerConfig } from "../src/server-env.ts";
import { configureServerSettings } from "../src/server-settings.ts";
import { packagedResources } from "../src/packaged-resources.ts";
import { createCodemodeSandbox } from "../src/codemode.ts";
import { createPackagedPhotonImages } from "../src/binary-images.ts";
import { syntheticPdf } from "./pdf-fixture.ts";

const deadline = setTimeout(() => { console.error("Binary smoke deadline exceeded"); process.exit(1); }, 60_000);
configureServerSettings(loadServerEnv());
const config = resolvedServerConfig();
console.log(`Smoke PID: ${process.pid}\nSmoke paths: ${JSON.stringify(config)}`);
assert.equal(Bun.which("bun"), null, "Bun must not be on the runtime PATH");
const { FileCredentialStore } = await import("../src/credentials.ts");
const { startServer } = await import("../src/server.ts");
const projectDir = join(config.dataDir, "synthetic-project");
await mkdir(projectDir, { recursive: true });
await writeFile(join(projectDir, "README.md"), "# binary smoke fixture\n");
const credentials = new FileCredentialStore(join(config.dataDir, "credentials.json"));
const models = createModels({ credentials });
const faux = fauxProvider();
models.setProvider(faux.provider);
// The two built-in skill commands, run as an agent runs them: by the paths in its skill list, through its own shell.
const page = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(
	"<title>Smoke page</title><article><h1>Smoke page</h1><p>The binary skill page probe sentence is on this local page, long enough to extract.</p></article>",
	{ headers: { "content-type": "text/html" } }) });
// A project's own Bun settings must not run inside a skill command.
await writeFile(join(projectDir, "bunfig.toml"), 'preload = ["./preload.ts"]\n');
await writeFile(join(projectDir, "preload.ts"), 'console.log("PROJECT_PRELOAD_RAN")\n');
let skillOutput: string | undefined;
function skillShell(prompt: string): string {
	const command = (skill: string, name: string) => {
		const location = new RegExp(`<location>([^<]*)/${skill}/SKILL\\.md</location>`).exec(prompt)?.[1];
		assert.ok(location, `No ${skill} skill in the prompt`);
		return `'${location.replaceAll("&apos;", "'")}/${skill}/${name}'`;
	};
	const search = command("internet-search", "kemiri-web-search"), reader = command("url-to-markdown", "kemiri-read-url");
	return [
		"command -v bun || echo NO_BUN_ON_PATH",
		`${search} --help`, `${reader} --help`, `${reader} --doctor`,
		`${reader} --allow-private ${page.url.href} --find "skill page probe"`,
		`${search} 'no key is set, so nothing is sent' 2>&1`,
		'echo "AGENT_BUN_BE_BUN=${BUN_BE_BUN-unset}"',
	].join("\n");
}
faux.setResponses(Array.from({ length: 40 }, () => request => {
	const last = request.messages.findLast(message => message.role !== "system");
	const text = typeof last?.content === "string" ? last.content : JSON.stringify(last?.content);
	if (last?.role === "toolResult") {
		if (text.includes("NO_BUN_ON_PATH")) skillOutput = text;
		return fauxAssistantMessage("Tool finished.");
	}
	if (text?.includes("SKILLS_PROBE")) return fauxAssistantMessage([
		// JSON turns the prompt into one string whatever its shape; undo only its newlines for the pattern above.
		fauxToolCall("bash", { command: skillShell(JSON.stringify(request.messages).replaceAll("\\n", "\n")) }),
	], { stopReason: "toolUse" });
	if (text?.includes("CODEMODE_PROBE")) return fauxAssistantMessage([
		fauxToolCall("codemode", { code: 'const readme = await tools.read({path:"README.md"}); return {readme, sum:6*7};' }),
	], { stopReason: "toolUse" });
	if (text?.includes("WORKER_PROBE")) return fauxAssistantMessage([
		fauxToolCall("worker_spawn", { id: "reader", title: "Read synthetic fixture", task: "Read the synthetic fixture and report BINARY_WORKER_DONE.", isolation: "shared" }),
	], { stopReason: "toolUse" });
	if (text?.includes("Read the synthetic fixture")) return fauxAssistantMessage("## Report\nOutcome: done BINARY_WORKER_DONE\nFiles changed: none");
	return fauxAssistantMessage("Coordinator turn complete.");
}));
const server = await startServer({
	dataDir: config.dataDir, configDir: config.configDir, agentDir: config.agentDir, claudeDir: config.claudeDir,
	hostname: "127.0.0.1", port: 0, models, credentials, webDir: "embedded", auth: { mode: "off" },
	terminals: false, notifications: { fcmKeyFile: null, relayEndpoint: null },
});
const socket = new WebSocket(server.url.replace("http", "ws") + "/ws");
const pending = new Map<string, (message: ServerMessage) => void>();
let sequence = 0;
let view: ConversationView | undefined;
const changes = new Set<() => void>();
socket.addEventListener("message", event => {
	const message = JSON.parse(String(event.data)) as ServerMessage;
	if (message.type === "conversation.view" && view) view = applyImmutable(view as never, message.ops as unknown as Op[]) as unknown as ConversationView;
	const id = (message as { id?: string }).id;
	if (id) pending.get(id)?.(message);
	for (const changed of changes) changed();
});
await new Promise<void>((resolve, reject) => {
	socket.addEventListener("open", () => resolve(), { once: true });
	socket.addEventListener("error", () => reject(new Error("WebSocket failed")), { once: true });
});
async function rpc(message: Record<string, unknown>): Promise<any> {
	const id = `smoke-${++sequence}`;
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`RPC timeout: ${message.type}`)), 15_000);
		pending.set(id, response => {
			clearTimeout(timer); pending.delete(id);
			if (response.type === "error") reject(new Error(JSON.stringify(response)));
			else resolve(response);
		});
		socket.send(JSON.stringify({ ...message, id }));
	});
}
async function waitForView(predicate: (text: string) => boolean): Promise<void> {
	if (predicate(JSON.stringify(view))) return;
	await new Promise<void>((resolve, reject) => {
		const changed = () => {
			if (!predicate(JSON.stringify(view))) return;
			clearTimeout(timer); changes.delete(changed); resolve();
		};
		const timer = setTimeout(() => { changes.delete(changed); reject(new Error("Transcript timeout")); }, 20_000);
		changes.add(changed);
	});
}

function checkStore(path: string, version: number) {
	const db = openNodeSqliteReadOnly(path);
	try {
		assert.equal(db.prepare("PRAGMA quick_check").get()?.quick_check, "ok");
		assert.equal(db.prepare("SELECT version FROM durable_schema").get()?.version, version);
		assert.equal(db.prepare("SELECT kind FROM tasks WHERE id=1").get()?.kind, version === 2 ? '"smoke"' : "smoke");
	} finally { db.close(); }
}

let stopped = false;
try {
	assert.equal((await rpc({ type: "hello", protocolVersion: 1 })).type, "hello");
	const status = await rpc({ type: "server.status" });
	assert.equal(status.status.release.name, packagedResources.release?.name);
	const { project } = await rpc({ type: "projects.add", path: projectDir });
	const model = { provider: "faux", modelId: "faux-1" };
	await rpc({ type: "projects.configure", projectId: project.id, coordinatorModel: model, workerModels: [model] });
	view = (await rpc({ type: "conversation.watch", projectId: project.id })).view;
	const upload = await fetch(`${server.url}/attachments/${project.id}?name=smoke.pdf`, { method: "POST", headers: { "content-type": "application/pdf" }, body: syntheticPdf(["BINARY_PDF_TEXT_PROBE"]) as BodyInit });
	assert.equal(upload.status, 200);
	const pdfFile = await upload.json() as { id: string };
	await rpc({ type: "conversation.submit", projectId: project.id, requestId: "pdf", content: "Review the PDF", fileIds: [pdfFile.id] });
	await waitForView(text => text.includes("BINARY_PDF_TEXT_PROBE") && text.includes("text extracted; the original is at"));
	console.log("PASS: compiled PDF upload, page count and bounded text fallback");
	await rpc({ type: "conversation.submit", projectId: project.id, requestId: "skills", content: "SKILLS_PROBE" });
	await waitForView(text => text.includes("AGENT_BUN_BE_BUN=") && text.includes("Tool finished."));
	for (const expected of ["NO_BUN_ON_PATH", "Usage: kemiri-web-search", "Usage: kemiri-read-url", `Bun ${Bun.version}; HTML`,
		"The binary skill page probe sentence", "http_status: 200", "No Brave Search API key is set", "AGENT_BUN_BE_BUN=unset"]) {
		assert.ok(skillOutput?.includes(expected), `Skill commands: missing ${JSON.stringify(expected)} in ${skillOutput}`);
	}
	assert.ok(!skillOutput!.includes("PROJECT_PRELOAD_RAN"), "A skill command ran the project's bunfig.toml preload");
	console.log("PASS: built-in search and page reader commands run in an agent shell without Bun");
	await rpc({ type: "conversation.submit", projectId: project.id, requestId: "code", content: "CODEMODE_PROBE" });
	await waitForView(text => text.includes("Script completed") && text.includes("binary smoke fixture") && text.includes("42"));
	await rpc({ type: "conversation.submit", projectId: project.id, requestId: "worker", content: "WORKER_PROBE" });
	await waitForView(text => text.includes("[worker reader reported]") && text.includes("BINARY_WORKER_DONE"));
	const { workers } = await rpc({ type: "workers.list", projectId: project.id });
	assert.equal(workers[0].failure, null);
	assert.match(workers[0].lastReport, /Outcome: done/);
	const sandbox = createCodemodeSandbox();
	try {
		const runaway = await sandbox.execute("while (true) {}", { timeoutMs: 100 });
		assert.equal(runaway.ok, false);
		const next = await sandbox.execute("return 42", { timeoutMs: 5000 });
		assert.equal(next.ok && next.value, 42, JSON.stringify(next));
	} finally { await sandbox.close(); }
	const restartedSandbox = createCodemodeSandbox();
	try { assert.equal((await restartedSandbox.execute("return 43")).ok, true); }
	finally { await restartedSandbox.close(); }
	// A synthetic 4x4 24-bit BMP forces real decode, scaling and PNG encoding in the image thread.
	const bmp = Buffer.alloc(102, 0xff);
	bmp.fill(0, 0, 54); bmp.write("BM"); bmp.writeUInt32LE(102, 2); bmp.writeUInt32LE(54, 10);
	bmp.writeUInt32LE(40, 14); bmp.writeInt32LE(4, 18); bmp.writeInt32LE(4, 22);
	bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28); bmp.writeUInt32LE(48, 34);
	const prepared = await createPackagedPhotonImages().prepare(bmp, "image/bmp", { maxWidth: 2, maxHeight: 2, maxBytes: 10000 });
	assert.equal(prepared?.mimeType, "image/png");
	assert.deepEqual(prepared?.resized?.to, { width: 2, height: 2 });
	console.log("PASS: coordinator, codemode tool/read, worker report, QuickJS timeout/recovery/recreation, Photon thread decode/resize");

	const legacy = join(config.dataDir, "legacy");
	await mkdir(legacy);
	const { store } = server.manager;
	const { id } = await store.add(legacy);
	const paged = store.sessionPath(id);
	await copyFile(process.env.SMOKE_STORE!, paged);
	setSqlite354SimulationForTests({ strictReadOnlyShm: true, rejectExistingVacuumTarget: true });
	assert.equal((await rpc({ type: "conversation.page", projectId: id, limit: 1 })).type, "conversation.page");
	checkStore(paged, 3);
	// First page creates durable board records. Only a separate no-write upgrade can safely auto-restore.
	const data = join(config.dataDir, "rollback");
	await mkdir(join(data, "projects/legacy"), { recursive: true });
	const path = join(data, "projects/legacy/session.sqlite");
	await copyFile(process.env.SMOKE_STORE!, path);
	const state = { schemaVersion: 1, enabled: true, disabledReason: null, attempt: "smoke", phase: "restarting",
		fromVersion: "v0.1.0-pilot.8", toVersion: packagedResources.release!.name, notesUrl: "", agents: 0, message: "" } as const;
	const ledger = new LedgerWriter(data, state.attempt, state.toVersion);
	const phases: string[] = [];
	let starts = 0;
	await applySelfUpdate({
		state, publish: event => phases.push(event.phase),
		activate: async () => setSessionUpgradeObserver(event => ledger.record(event)),
		start: () => { starts++; },
		stop: async () => {
			if (!starts) return;
			socket.close();
			await server.stop();
			stopped = true;
		},
		health: async () => {
			if (starts === 2) { checkStore(path, 2); return true; }
			await (await openSessionStorage(path)).close(BACKGROUND_CONTEXT);
			checkStore(path, 3);
			return false;
		},
		failureReason: () => "injected after migration",
		rollback: async reason => {
			assert.equal(reason, "injected after migration");
			const saved = readLedger(data)!;
			assert.equal(assessLedger(saved).lossless, true);
			checkStore(saved.stores[0]!.backup, 2);
			assert.deepEqual(restoreStores(saved.stores, data, join(data, "quarantine")), [path]);
		},
	});
	assert.deepEqual(phases, ["checking", "rolled_back"]);
	assert.equal(starts, 2);
	console.log("PASS: rollback after schema 2 migration and conversation.page restored the synthetic row");
} finally {
	socket.close();
	page.stop(true);
	if (!stopped) await server.stop();
	clearTimeout(deadline);
}
