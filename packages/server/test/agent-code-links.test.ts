import { expect, test } from "bun:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { agentCodeLinkSource, submittedCodeLinks, validateAgentCodeLinks } from "../src/agent-code-links.ts";
import { workerTaskProgress } from "../src/worker-task-progress.ts";
import { createSetup, TestClient } from "./support.ts";

function git(root: string, ...args: string[]): string {
	const command = Bun.spawnSync(["git", ...args], { cwd: root });
	if (command.exitCode !== 0) throw new Error(command.stderr.toString());
	return command.stdout.toString().trim();
}

const model = { provider: "faux", modelId: "faux-1" };
const boardCall = (args: Parameters<typeof fauxToolCall>[1]) => fauxAssistantMessage([fauxToolCall("board", args)], { stopReason: "toolUse" });

test("agent filing finds rendered prose, inline code and explicit links, not fenced code, URLs or bare line fragments", async () => {
	const text = "Read lib/sample.ts:2-3, `docs/recipe & notes.md:4`, [source](kemiri:code/lib/sample.ts?at=abcd#L5), <a href=\"kemiri:code/lib/other.ts#L6\">another</a>. Read caf&eacute;.ts:7. Bare :15839 and `:15839` stay plain. [external.ts:4](https://example.test).\n\n```sh\nmissing.ts:20\n```";
	expect(await submittedCodeLinks([text])).toEqual([
		{ path: "lib/sample.ts", line: 2, endLine: 3 }, { path: "docs/recipe & notes.md", line: 4 },
		{ path: "lib/sample.ts", line: 5, commit: "abcd" }, { path: "lib/other.ts", line: 6 }, { path: "café.ts", line: 7 },
	]);
	await expect(submittedCodeLinks([Array.from({ length: 101 }, (_, index) => `source-${index}.ts:1`).join(" ")])).rejects.toThrow("at most 100 distinct code links");
});

test("addresses, versions and stack positions in prose are not code links, and a column is not part of the line", async () => {
	const text = "The dev server listens on 127.0.0.1:5173 and example.com:443, [::1]:8080 and localhost:3000. Tag v0.1.0-pilot.8:3 and `1.4.4:2` or `example.com:443` ran. Failed at src/foo.ts:10:5 and `src/bar.ts:7:3`, also tools/run.sh:4-6:2.";
	expect(await submittedCodeLinks([text])).toEqual([
		{ path: "src/foo.ts", line: 10 }, { path: "src/bar.ts", line: 7 }, { path: "tools/run.sh", line: 4, endLine: 6 },
	]);
});

test("a bare filename in prose that points nowhere is not refused, but a path, inline code or explicit link still is", async () => {
	const setup = await createSetup();
	try {
		await mkdir(join(setup.projectDir, "lib"), { recursive: true });
		await writeFile(join(setup.projectDir, "lib/real.ts"), "one\ntwo");
		const source = agentCodeLinkSource(setup.projectDir, "main");
		await expect(validateAgentCodeLinks(source, ["Stack: index.ts:3:9 and other.js:12, plus lib/real.ts:2:1 and 127.0.0.1:5173."])).resolves.toBeUndefined();
		await expect(validateAgentCodeLinks(source, ["See lib/gone.ts:2."])).rejects.toThrow("Code link lib/gone.ts:2 not found");
		await expect(validateAgentCodeLinks(source, ["See `gone.ts:2`."])).rejects.toThrow("Code link gone.ts:2 not found");
		await expect(validateAgentCodeLinks(source, ["See [it](kemiri:code/gone.ts#L2)."])).rejects.toThrow("Code link gone.ts:2 not found");
	} finally { await setup.cleanup(); }
});

test("a validation that runs out of time lets the filing through instead of refusing it", async () => {
	const setup = await createSetup();
	try {
		await mkdir(join(setup.projectDir, "lib"), { recursive: true });
		await writeFile(join(setup.projectDir, "lib/real.ts"), "one\ntwo");
		const source = agentCodeLinkSource(setup.projectDir, "main");
		await expect(validateAgentCodeLinks(source, ["See lib/real.ts:2 and lib/gone.ts:9."], { timeoutMs: 0 })).resolves.toBeUndefined();
	} finally { await setup.cleanup(); }
});

test("agent code links use exact source paths, line bounds and pinned commits, reporting every failure together", async () => {
	const setup = await createSetup();
	try {
		const root = setup.projectDir;
		const checkout = join(setup.root, "thread-checkout");
		await mkdir(join(root, "module", "nested"), { recursive: true });
		await mkdir(join(checkout, "module", "nested"), { recursive: true });
		await writeFile(join(root, "module/nested/sample.ts"), "one\ntwo\nthree\nfour");
		await writeFile(join(checkout, "module/nested/sample.ts"), "one\ntwo");
		git(root, "init", "-q"); git(root, "add", "."); git(root, "-c", "user.name=Example", "-c", "user.email=example@example.test", "commit", "-qm", "Fixture");
		const commit = git(root, "rev-parse", "HEAD");
		const source = agentCodeLinkSource(root, "sample", checkout);
		await expect(validateAgentCodeLinks(source, ["module/nested/sample.ts:1-2", `module/nested/sample.ts:4@${commit.slice(0, 12)}`])).resolves.toBeUndefined();
		try {
			await validateAgentCodeLinks(source, ["nested/sample.ts:1", "module/nested/sample.ts:3", "`missing.ts:1`"]);
			throw new Error("Expected refusal");
		} catch (error) {
			const message = (error as Error).message;
			expect(message).toContain("Code link nested/sample.ts:1 not found in thread sample's checkout");
			expect(message).toContain("Code link module/nested/sample.ts:3 goes past the end of the file (2 lines)");
			expect(message).toContain("Code link missing.ts:1 not found");
			expect(message).toContain("Use the full path from the project root");
		}
		await expect(validateAgentCodeLinks(agentCodeLinkSource(root, "main"), ["module/nested/sample.ts:4"])).resolves.toBeUndefined();
	} finally { await setup.cleanup(); }
});

test("board answer and report tools refuse invalid citations atomically in the actual coordinator thread", async () => {
	const setup = await createSetup({ boardEditDebounceMs: 60_000 });
	const client = await TestClient.open(setup.server);
	try {
		await client.hello();
		const root = setup.projectDir;
		await mkdir(join(root, "module/nested"), { recursive: true });
		await writeFile(join(root, "module/nested/sample.ts"), "one\ntwo\nthree");
		git(root, "init", "-q"); git(root, "add", "."); git(root, "-c", "user.name=Example", "-c", "user.email=example@example.test", "commit", "-qm", "Fixture");
		const commit = git(root, "rev-parse", "HEAD");
		const { id: projectId } = await setup.server.manager.store.add(root);
		expect(await client.request({ type: "projects.configure", projectId, coordinatorModel: model })).toMatchObject({ type: "projects.configure" });
		const { runtime } = await setup.server.manager.open(projectId);
		const thread = await runtime.threads.create({ title: "Sample", area: "Example files.", model }, "sample-thread");
		const record = (await runtime.threads.record(thread.id))!;
		await mkdir(join(record.checkout, "module/nested"), { recursive: true });
		await writeFile(join(record.checkout, "module/nested/sample.ts"), "one\ntwo");
		const conversation = (await runtime.threads.conversation(thread.id))!;
		const task = await client.request({ type: "board.task.save", projectId, task: { title: "Sample report", description: "", acceptance: null, status: "todo", blockedBy: [], blockedReason: null, writeScopes: [] } });
		if (task.type !== "board.task.save") throw new Error("Could not create task");
		let sequence = 0;
		async function run(args: Parameters<typeof fauxToolCall>[1]) {
			let toolResult = "";
			setup.faux.setResponses([boardCall(args), context => {
				toolResult = JSON.stringify(context.messages.findLast(message => message.role === "toolResult"));
				return fauxAssistantMessage("Finished the attempt.");
			}]);
			expect(await client.request({ type: "conversation.submit", projectId, threadId: thread.id, requestId: `filing-${++sequence}`, content: "File this example." })).toMatchObject({ type: "conversation.submit" });
			await conversation.waitForIdle(BACKGROUND_CONTEXT);
			return toolResult;
		}
		const suffix = await client.request({ type: "files.find", projectId, root: { kind: "thread", threadId: thread.id }, query: "", suffixPath: "nested/sample.ts" });
		expect(suffix).toMatchObject({ suffixMatch: true, entries: [{ path: "module/nested/sample.ts" }], matchCount: 1 });
		const refused = await run({ action: "answer", title: "Broken example", answer: "Read nested/sample.ts:1 and module/nested/sample.ts:3." });
		expect(refused).toContain("Code link nested/sample.ts:1 not found");
		expect(refused).toContain("Code link module/nested/sample.ts:3 goes past the end");
		expect(await client.request({ type: "answers.list", projectId })).toMatchObject({ answers: [] });
		const valid = `Read module/nested/sample.ts:2 and module/nested/sample.ts:3@${commit.slice(0, 12)}.`;
		expect(await run({ action: "answer", title: "Valid example", answer: valid })).toContain("Filed A1");
		expect(await client.request({ type: "answers.list", projectId })).toMatchObject({ answers: [{ id: "A1", answer: valid, coordinatorId: thread.id }] });
		const report = await run({ action: "write_report", id: task.task.id, summary: "Read module/missing.ts:1.", blocks: {
			results: [{ kind: "outcome", text: "Read [source](kemiri:code/module/nested/sample.ts#L9)." }],
			steps: [{ kind: "step", text: "Review module/report.ts:2", copyText: "ignored-command.ts:99" }],
		}, checks: [{ name: "Review", result: "failed", note: "See module/check.ts:1." }] });
		for (const label of ["module/missing.ts:1", "module/nested/sample.ts:9", "module/report.ts:2", "module/check.ts:1"]) expect(report).toContain(`Code link ${label}`);
		expect(report).not.toContain("ignored-command.ts:99");
		const saved = (await runtime.board.get()).tasks.find(item => item.id === task.task.id)!;
		expect(saved.report.summary).toBeUndefined();
		expect(saved.report.blocks).toBeUndefined();
		expect(await run({ action: "write_report", id: task.task.id, blocks: { results: [{ kind: "outcome", text: "Read [source](kemiri:code/module/nested/sample.ts#L2)." }] } })).toContain("Rewrote the report");
		const worker = await workerTaskProgress({ addResult: "Read module/missing.ts:1." }, { harness: runtime.harness, mainId: runtime.conversation.id, context: BACKGROUND_CONTEXT,
			scope: { taskId: task.task.id, threadId: thread.id, workerId: "sample" }, taskLive: false, key: "worker-refusal",
			codeLinkSource: agentCodeLinkSource(root, thread.id, record.checkout), commit: () => { throw new Error("Unexpected commit"); } });
		expect(worker).toMatchObject({ isError: true, output: [{ text: expect.stringContaining("Code link module/missing.ts:1 not found") }] });
		// Plain chat still answers; the harness must not copy broken citations into saved Answers either.
		setup.faux.setResponses([fauxAssistantMessage("Read module/missing.ts:1.")]);
		await client.request({ type: "conversation.submit", projectId, threadId: thread.id, requestId: "chat-only", content: "Where are the notes?" });
		await conversation.waitForIdle(BACKGROUND_CONTEXT);
		expect(await client.request({ type: "answers.list", projectId })).toMatchObject({ answers: [{ id: "A1" }] });
	} finally { client.close(); await setup.cleanup(); }
}, 30_000);
