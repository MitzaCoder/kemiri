import { expect, test } from "bun:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { browserOverrides } from "../src/browser-overrides.ts";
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

test("worker bash runs, reports the reminder and delivers one nonblocking warning with its report", async () => {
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
			if (text === "Check menu") return fauxAssistantMessage([fauxToolCall("bash", { command: "export AGENT_BROWSER_ALLOWED_DOMAINS=example.test; echo ran" })], { stopReason: "toolUse" });
			if (last?.role === "toolResult" && last.toolName === "bash") result = text ?? "";
			return fauxAssistantMessage("Done.");
		}));
		const view = new ViewClient(client);
		await view.start(projectId);
		await client.request({ type: "conversation.submit", projectId, requestId: "menu", content: "Delegate" });
		const reported = await view.waitForView(view => view.entries.some(entry => entryText(entry).startsWith("[worker menu reported]")), 10_000);
		expect(result).toContain("ran");
		expect(result).toContain("Browser override (allowed domains)");
		expect(reported.entries.map(entryText).join("\n")).toContain("[Harness] Already warned the owner:");
		const { questions } = await runtime.board.state();
		expect(questions).toHaveLength(1);
		expect(questions[0]).toMatchObject({ kind: "warning", threadId: "main", taskId: "T1", blocksWork: false });
		expect(questions[0]!.text).toContain("allowed domains");
		expect(questions[0]!.text).not.toContain("example.test");
		const worker = (await runtime.workers.list()).workers[0]!;
		await setup.server.manager.browsers.cleanup(projectId, worker.conversationId, true);
	} finally { client.close(); await setup.cleanup(); }
}, 20_000);
