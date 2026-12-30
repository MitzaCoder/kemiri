import { expect, test } from "bun:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { askQuestion, emptyBoardState, openBoard, settleBrowserSettingWarnings } from "../src/board.ts";
import { browserOverrideNote, browserOverrides } from "../src/browser-overrides.ts";
import { foldLegacyEvents } from "../src/task-timeline.ts";
import { WorkerBrowserService } from "../src/worker-browser.ts";
import { createSetup, entryText, TestClient, ViewClient } from "./support.ts";

const browser = { directory: "/tmp/proof", launcher: "/tmp/proof/agent-browser", session: "local", socket: "/tmp/proof/s", allowedDomains: "localhost", proof: "/tmp/proof/files" };
const detect = (command: string) => browserOverrides(command, browser, { binary: "/tools/pinned", chromium: "/tools/chromium" });

test("launcher use, same settings, quoted examples and unrelated tools stay quiet", () => {
	for (const command of [
		`AB='${browser.launcher}'; "$AB" open http://localhost:3000; "$AB" close`,
		`timeout 30s '${browser.launcher}' --session local snapshot -i`,
		`export AGENT_BROWSER_ALLOWED_DOMAINS='localhost'; ab record start clip.webm`,
		`rg 'AGENT_BROWSER_SESSION=other' .; cat /tools/pinned; echo 'agent-browser --profile example'`,
		`bun test agent-browser.test.ts --profile a; # AGENT_BROWSER_SESSION=other`,
		`cat <<'DOC'\nAGENT_BROWSER_SESSION=example\nagent-browser --profile example\nDOC`,
		`HOME=/tmp/test TMPDIR=/tmp/test other-cli --session demo`,
	]) expect(detect(command)).toEqual([]);
});

test("manual launcher recipe, direct binary and browser flags name only settings", () => {
	expect(detect(`cat > "$RUN/ab" <<EOF
export AGENT_BROWSER_SESSION='other'
export AGENT_BROWSER_ALLOWED_DOMAINS=example.test
exec timeout 30s '/tools/pinned' "$@"
EOF`)).toEqual(["session", "allowed domains", "launcher"]);
	expect(detect(`env AGENT_BROWSER_SOCKET_DIR=/tmp/other agent-browser --session other open`)).toEqual(["socket directory", "launcher", "session"]);
	expect(detect(`CLI=/tools/pinned; "$CLI" open`)).toEqual(["launcher"]);
	expect(detect(`timeout 30s /tools/pinned open`)).toEqual(["launcher"]);
	expect(detect(`'${browser.launcher}' --profile=/tmp/other --allowed-domains example.test`)).toEqual(["profile", "allowed domains"]);
});

test("the worker's own launcher stays quiet however it is spelled", () => {
	for (const command of [
		"cd /tmp/proof && ./agent-browser open http://localhost:3000",
		"cd /tmp/proof/files; ls; ../agent-browser snapshot -i",
		"cd /tmp && cd proof && ./agent-browser close",
		"cd /tmp/proof\n./agent-browser open http://localhost:3000; ./agent-browser errors | tail -3",
		"P=/tmp/proof/files; $P/../agent-browser close",
		'D=/tmp/proof; "$D/agent-browser" open; ${D}/agent-browser close',
		"d=/tmp/proof; ab=$d/agent-browser; $ab open; $ab close",
		'AB="timeout -k 5 240 /tmp/proof/agent-browser"; $AB close >/dev/null 2>&1',
		"A=/tmp/proof/agent-browser; shot() { timeout 30s $A \"$@\"; }; shot open",
		"cd /tmp/proof && AB=./agent-browser; for id in one two; do $AB eval \"go('$id')\"; done",
		"(cd /tmp/proof; ./agent-browser open); cd /tmp/proof; ./agent-browser close",
		"cd /tmp/proof; echo $(timeout 9 ./agent-browser get url)",
		"cd /tmp/proof; bash -c './agent-browser close'",
		"cat > /tmp/proof/run.sh <<'EOF'\n#!/bin/bash\ncd /tmp/proof; ./agent-browser open\nEOF\ncd /tmp/proof; ./agent-browser close",
	]) expect({ command, found: detect(command) }).toEqual({ command, found: [] });
});

test("undecided paths, reads of help and names that are not run stay quiet", () => {
	for (const command of [
		'"$TOOLS/agent-browser" open', "$(dirname $x)/agent-browser open", "cd $WHERE; ./agent-browser open", "/tmp/other/agent-browser open",
		"/tools/pinned --help | head", "B=/tools/pinned; $B snapshot --help", "agent-browser --version",
		"command -v agent-browser; which agent-browser; ls -l /tools/pinned", "CHECK_BROWSER=/tools/pinned bun test",
		"agent-browser() { true; }", "PATH=/tmp/proof:$PATH agent-browser open",
		"SESSION=$(date +%s); /tmp/proof/agent-browser --session $SESSION open",
	]) expect({ command, found: detect(command) }).toEqual({ command, found: [] });
});

test("only what clearly is another copy of the browser tool is found", () => {
	for (const command of [
		"/tools/pinned open", 'T=/tools/pinned; "$T" open', "agent-browser open http://localhost:3000",
		"npx --yes agent-browser open", "bunx agent-browser@1.0 open", "node_modules/.bin/agent-browser open",
		"$ROOT/node_modules/.bin/agent-browser open", "/work/node_modules/@tool/cli/bin/agent-browser open",
		"~/data/tools/agent-browser/1.0-linux/agent-browser open", 'B="$HOME/data/tools/agent-browser/1.0/agent-browser"; $B open',
		'AB="timeout 240 /data/tools/agent-browser/1.0/agent-browser"; $AB open',
	]) expect({ command, found: detect(command) }).toEqual({ command, found: ["launcher"] });
	expect(detect("./agent-browser --profile /tmp/other open")).toEqual(["profile"]);
});

test("the note says what was used in one plain sentence", () => {
	expect(browserOverrideNote("menu", ["launcher"])).toBe("Worker menu used another copy of the browser tool instead of the one Kemiri gave it.");
	expect(browserOverrideNote("menu", ["session", "launcher", "profile"])).toBe("Worker menu used another copy of the browser tool instead of the one Kemiri gave it, with its own session and profile.");
	expect(browserOverrideNote("menu", ["session", "allowed domains"])).toBe("Worker menu changed these settings of the browser Kemiri gave it: session and allowed domains.");
	// A worker's name must not turn its note into a failure of the task.
	const label = browserOverrideNote("fix-failed-oven", ["launcher"]);
	expect(foldLegacyEvents("T1", [{ at: "2026-01-01T10:00:00.000Z", kind: "milestone", label }], [])).toMatchObject([{ label, outcome: "recorded" }]);
});

test("worker bash runs, reminds the worker and leaves one quiet line in the activity", async () => {
	const setup = await createSetup({ createBrowsers: dataDir => new WorkerBrowserService({
		dataDir, log: () => {}, findBrowser: () => "/tools/chromium", command: () => undefined,
		installer: { ensure: async () => "/tools/pinned" },
	}) });
	const client = await TestClient.open(setup.server);
	try {
		await client.hello();
		const added = await client.request({ type: "projects.add", path: setup.projectDir });
		if (added.type !== "projects.add") throw new Error("add failed");
		const projectId = added.project.id;
		await client.request({ type: "projects.configure", projectId, name: "Bakery", coordinatorModel: { provider: "faux", modelId: "faux-1" }, workerModels: [{ provider: "faux", modelId: "faux-1" }] });
		const { runtime } = await setup.server.manager.open(projectId);
		await runtime.board.saveTask({ task: { title: "Check the menu page", description: "Check the bakery menu.", acceptance: null, status: "todo", blockedBy: [], blockedReason: null, writeScopes: [] } }, "coordinator");
		let result = "";
		setup.faux.setResponses(Array.from({ length: 12 }, () => async request => {
			const last = request.messages.findLast(message => message.role !== "system");
			const content = last && "content" in last ? last.content : undefined;
			const text = typeof content === "string" ? content : content?.flatMap(block => block.type === "text" ? [block.text] : []).join("");
			if (text === "Delegate") return fauxAssistantMessage([fauxToolCall("worker_spawn", { id: "menu", taskId: "T1", task: "Check menu" })], { stopReason: "toolUse" });
			if (text === "Check menu") return fauxAssistantMessage([fauxToolCall("bash", { command: "export AGENT_BROWSER_ALLOWED_DOMAINS=example.test; echo ran; true || agent-browser open example.test" })], { stopReason: "toolUse" });
			if (last?.role === "toolResult" && last.toolName === "bash") result = text ?? "";
			return fauxAssistantMessage("Done.");
		}));
		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "menu", content: "Delegate" });
		const reported = await view.waitForView(view => view.entries.some(entry => entryText(entry).startsWith("[worker menu reported]")), 10_000);
		expect(result).toContain("ran");
		expect(result).toContain("Browser override (allowed domains, launcher). Run /");
		expect(result).toMatch(/Run \S+\/agent-browser instead/);
		const note = "Worker menu used another copy of the browser tool instead of the one Kemiri gave it, with its own allowed domains.";
		expect(reported.entries.map(entryText).join("\n")).toContain(`[Harness] For information, nothing to do: ${note}`);
		expect((await runtime.board.state()).questions).toEqual([]);
		const { entries, groups } = await runtime.board.timeline("T1", undefined, true);
		expect(entries.filter(entry => entry.label === note)).toMatchObject([{ kind: "milestone", by: { author: "harness" } }]);
		expect(groups!.flatMap(group => group.entries).filter(entry => entry.label === note)).toMatchObject([{ kind: "milestone", group: "work", outcome: "recorded" }]);
		expect(groups!.map(group => group.label)).not.toContain(note);
		// Nothing about it stops the task from closing.
		const task = (await runtime.board.state()).tasks[0]!;
		await runtime.board.saveTask({ taskId: "T1", expectedRevision: task.revision, task: { title: task.title, description: task.description, acceptance: null, status: "done", blockedBy: [], blockedReason: null, writeScopes: [] } }, "user");
		expect((await runtime.board.state()).tasks[0]!.status).toBe("done");

		// An open warning from an earlier version is closed once when the board opens, without a message to anyone.
		const old = await runtime.harness.commit(async tx => askQuestion(await openBoard(tx, runtime.conversation.id as ConversationId), {
			kind: "warning", text: "Worker menu used its own browser settings (launcher). Kemiri let the command run.", options: [], taskId: "T1", now: "2026-01-01T10:00:00.000Z", blocksWork: false,
		}), BACKGROUND_CONTEXT);
		const requests = setup.faux.state.callCount;
		await runtime.board.ensureDocument();
		const settled = (await runtime.board.state()).questions.find(question => question.id === old.id)!;
		expect(settled).toMatchObject({ status: "answered", revision: 2 });
		await runtime.board.ensureDocument();
		expect((await runtime.board.state()).questions.find(question => question.id === old.id)).toEqual(settled);
		expect(setup.faux.state.callCount).toBe(requests);
		const worker = (await runtime.workers.list()).workers[0]!;
		await setup.server.manager.browsers.cleanup(projectId, worker.conversationId, true);
	} finally { client.close(); await setup.cleanup(); }
}, 20_000);

test("only open warnings with exactly the old text are closed", () => {
	const state = emptyBoardState();
	const ask = (kind: "warning" | "question", text: string) => askQuestion(state, { kind, text, options: [], taskId: null, now: "2026-01-01T10:00:00.000Z" });
	const old = "Worker menu used its own browser settings (launcher, session). Kemiri let the command run.";
	ask("warning", old); ask("question", old); ask("warning", `${old} Look at it.`); ask("warning", "The oven is too hot.");
	settleBrowserSettingWarnings(state, "2026-01-02T10:00:00.000Z");
	expect(state.questions.map(question => question.status)).toEqual(["answered", "open", "open", "open"]);
	expect(state.questions[0]).toMatchObject({ answeredAt: "2026-01-02T10:00:00.000Z", revision: 2 });
});
