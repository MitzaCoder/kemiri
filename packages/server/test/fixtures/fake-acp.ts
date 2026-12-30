#!/usr/bin/env bun
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { McpClient, StdioTransport } from "@earendil-works/pi-mcp";
import type { AcpStdioMcpServer } from "../../src/official-agents/mcp-bridge-command.ts";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { wrappedReportParagraph } from "./report-paragraph.ts";

const sessionId = "fake-acp-session";
const profile = process.env.HOME!;
const eventLog = join(profile, "fake-events.jsonl");
const authEvents = join(profile, "..", "fake-auth-events.jsonl");
const settings = JSON.parse(readFileSync(join(profile, "antigravity-acp", "settings.json"), "utf8"));
const nativeAuth = join(profile, "fake-native-auth");
const audit = (event: object) => appendFileSync(authEvents, JSON.stringify(event) + "\n");

if (process.argv.includes("--login")) {
	const expected = `synthetic-${crypto.randomUUID()}`;
	const google = new URL("/o/oauth2/auth", `https://${["accounts", "google", "com"].join(".")}`);
	google.searchParams.set("response_type", "code");
	google.searchParams.set("redirect_uri", `https://${["antigravity", "google"].join(".")}/oauth-callback`);
	google.searchParams.set("state", expected.slice(10));
	audit({ event: "login-started", pid: process.pid, mode: settings.auth.type, hasKey: Boolean(process.env.GEMINI_API_KEY) });
	process.stdout.write(`Open this page:\n  ${google}\n\nPaste the authorization code: `);
	for await (const answer of createInterface({ input: process.stdin })) {
		if (answer !== expected) {
			process.stdout.write(`received ${answer}\n`);
			process.stderr.write(`failed to exchange authorization code: oauth2: cannot fetch token: {"error":"invalid_grant","error_description":"received ${answer}","access_token":"synthetic-do-not-log"}\n`);
			process.exit(4);
		}
		const token = `fake-native-token-${crypto.randomUUID()}`;
		writeFileSync(nativeAuth, token, { mode: 0o600 });
		process.stdout.write(`${token}\n`);
		process.stderr.write(`${answer}\n`);
		audit({ event: "login-finished" });
		process.exit(0);
	}
	process.exit(3);
}
const record = (event: object) => appendFileSync(eventLog, JSON.stringify(event) + "\n");
const send = (frame: object) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
const update = (update: object) => send({ method: "session/update", params: { sessionId, update } });
const modelOptions = { configOptions: [{ category: "model", id: "model", currentValue: "other", options: [{ value: "gemini-3.8-flash", name: "Gemini 3.8 Flash" }, { value: "gemini-4-neon", name: "Renamed Neon from ACP" }, { value: "other", name: "Another model" }] }, { category: "thought_level", id: "thinking", currentValue: "low", options: [{ value: "low", name: "Low" }, { value: "medium", name: "Medium" }, { value: "high", name: "High" }, { value: "extra", name: "Extra" }, { value: "max", name: "Max" }] }] };
let promptId: number;
let hold = false;
let ignoreCancel = false;
let keptBridge: ChildProcess | undefined;
let neonUsage = false;
let missingUsage = false;
let zeroUsage = false;
let servers: AcpStdioMcpServer[] = [];
let resumeInteraction: string | undefined;

function liveTaskUpdates() {
 const plan = (status: string) => update({ sessionUpdate: "plan", entries: [
  { content: "Read the checkout flow", status },
  { content: "Draft gift card support", status: status === "completed" ? "in_progress" : "pending" },
  { content: "Verify partial payments", status: "pending" },
 ] });
 plan("in_progress");
 const checkout = { toolCallId: "checkout", kind: "edit", locations: [{ path: "gift-card-balance.ts" }] };
 update({ sessionUpdate: "tool_call", ...checkout, status: "in_progress" });
 const completed = { sessionUpdate: "tool_call_update", toolCallId: "checkout", status: "completed", content: [
  { type: "diff", path: join(process.cwd(), "gift-card-balance.ts"), oldText: "old", newText: "synthetic diff text" },
  { type: "diff", path: "checkout.ts", newText: "synthetic diff text" },
 ] };
 update(completed);
 update(completed);
 update({ sessionUpdate: "tool_call", toolCallId: "failed", kind: "edit", locations: [{ path: "failed-edit.ts" }], status: "failed" });
 for (let i = 0; i < 8; i++) update({ sessionUpdate: "tool_call", toolCallId: `search-${i}`, kind: "search", status: "completed" });
 plan("completed");
 update({ sessionUpdate: "tool_call", toolCallId: "command", kind: "execute", status: "in_progress", title: "echo synthetic raw command", rawInput: { command: "echo synthetic raw command" } });
}


async function callMcp(exercise: boolean) {
	const server = servers[0];
	if (!server) return;
	const client = new McpClient({ name: "fake-acp", version: "1", requestTimeoutMs: 5000 });
	try {
		await client.connect(new StdioTransport({ ...server, cwd: process.cwd(), inheritEnv: false, env: Object.fromEntries(server.env.map(({ name, value }) => [name, value])) }));
		const tools = await client.listTools();
		record({ event: "mcp-tools", tools: tools.map(tool => tool.name).sort() });
		if (!exercise) return;
		record({ event: "mcp-tool-schemas", tools: tools.map(({ name, inputSchema }) => ({ name, inputSchema })) });
		const call = async (label: string, name: string, args: Record<string, unknown>) => {
			const result = await client.callTool(name, args);
			record({ event: "mcp-call", label, failed: Boolean(result.isError), content: result.content });
		};
		const path = "proof--web-after.txt";
		writeFileSync(path, "First proof");
		const outside = join(process.env.HOME!, "outside-fixture.txt");
		writeFileSync(outside, "Not eligible for retention");
		symlinkSync(outside, "escape.txt");
		symlinkSync(path, "allowed-link.txt");
		await call("spoof-progress", "task_progress", { taskId: "T2", addResult: "Other task." });
		await call("progress", "task_progress", { now: "Checking the fixture", addResult: wrappedReportParagraph, milestone: "Fixture reached the bridge" });
		await call("unlisted", "artifact_read", {});
		await call("outside", "artifact_save", { path: outside });
		await call("symlink", "artifact_save", { path: "escape.txt" });
		await call("spoof-artifact", "artifact_save", { path, taskId: "T2" });
		await call("artifact", "artifact_save", { path: "allowed-link.txt", tags: ["phone"], showInChat: true });
		writeFileSync(path, "Second proof");
		await call("revision", "artifact_save", { path, tags: ["phone"] });
	} catch {
		record({ event: "mcp-fixture-error" });
	} finally { await client.close(); }
}
for await (const line of createInterface({ input: process.stdin })) {
	const frame = JSON.parse(line);
	const reply = (result: object) => send({ id: frame.id, result });
	switch (frame.method) {
		case "initialize":
			record({ event: "initialize", version: frame.params.protocolVersion, sanitized: !Object.keys(process.env).some(key => /^(AIKI_|KEMIRI_|ANTHROPIC_API_KEY|GOOGLE_API_KEY)/.test(key)), hasKey: Boolean(process.env.GEMINI_API_KEY), args: process.argv.slice(2) });
			reply({ protocolVersion: 1, agentInfo: { version: "1.5.12" }, agentCapabilities: { loadSession: {}, auth: { logout: {} }, promptCapabilities: { image: true } }, authMethods: [{ id: "gemini-api-key" }, { id: "oauth-personal" }] });
			break;
		case "logout":
			audit({ event: "logout", method: frame.params.methodId, hadNativeAuth: existsSync(nativeAuth) });
			if (existsSync(nativeAuth)) unlinkSync(nativeAuth);
			reply({});
			break;
		case "session/new":
		case "session/load":
			servers = frame.params.mcpServers;
			// Record just the names, never the MCP environment or bearer.
			record({ event: frame.method, cwd: frame.params.cwd, actualCwd: process.cwd(), sessionId: frame.params.sessionId, mcpServers: servers.map(server => server.name) });
			const isKeyMode = settings.auth.type === "gemini-api-key";
			const usesSelectedAuth = isKeyMode ? Boolean(process.env.GEMINI_API_KEY) : existsSync(nativeAuth) && !process.env.GEMINI_API_KEY;
			audit({ event: "open", mode: settings.auth.type, usesSelectedAuth });
			if (existsSync("signed-out") || !usesSelectedAuth) send({ id: frame.id, error: { code: -32000, message: "Authentication required" } });
			else if (frame.method === "session/load") {
    const previous = readFileSync(eventLog, "utf8").trim().split("\n").map(line => JSON.parse(line)).filter(event => event.event === "prompt").at(-1)?.text;
    resumeInteraction = typeof previous === "string" && previous.includes("ASK_FORM") ? "ASK_FORM" : undefined;
				update({ sessionUpdate: "config_option_update", ...modelOptions });
				reply({});
			} else reply({ sessionId, ...modelOptions });
			break;
		case "authenticate":
			audit({ event: "authenticate", method: frame.params.methodId });
			send({ id: frame.id, error: { code: -32000, message: "Authentication required" } });
			break;
		case "session/set_config_option":
			if (frame.params.configId === "thinking") record({ event: "thinking", level: frame.params.value });
			else record({ event: "model", model: frame.params.value });
			reply(modelOptions);
			break;
		case "session/prompt": {
			promptId = frame.id;
			const text: string = frame.params.prompt[0].text;
			record({ event: "prompt", text });
			if (frame.params.prompt.some((block: { type: string }) => block.type === "image")) record({ event: "image-prompt", images: frame.params.prompt.filter((block: { type: string }) => block.type === "image").map((block: {mimeType: string; data: string}) => ({ mimeType: block.mimeType, data: block.data })) });
			const input = text.split("--- User input ---\n").at(-1)! + (text.includes("Kemiri restarted while you worked") && resumeInteraction ? ` ${resumeInteraction}` : "");
			// Model lazy discovery: the server is registered at session setup, but only
			// connects, lists schemas and invokes tools once a prompt needs them.
			await callMcp(text.includes("EXERCISE_MCP"));
			if (input.includes("DIE_DURING_TURN")) process.exit(42);
			if (input.includes("FAIL_REFRESH")) {
				send({ id: frame.id, error: { code: -32603, message: `Failed to refresh native credential: ${readFileSync(nativeAuth, "utf8")}` } });
				break;
			}
			hold = input.includes("HOLD_TURN");
			ignoreCancel = input.includes("STUCK_CANCEL");
			neonUsage = input.includes("NEON_USAGE");
			if (ignoreCancel && servers[0] && !keptBridge) {
				const server = servers[0];
				keptBridge = spawn(server.command, server.args, {
					cwd: process.cwd(),
					env: Object.fromEntries(server.env.map(({ name, value }) => [name, value])),
					stdio: ["pipe", "pipe", "ignore"],
				});
				keptBridge.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "fake-acp", version: "1" } } })}\n`);
				record({ event: "stuck-ready", pid: process.pid, bridgePid: keptBridge.pid });
			}
			missingUsage = input.includes("MISSING_USAGE");
			zeroUsage = input.includes("ZERO_USAGE");
			if (input.includes("LIVE_TASK")) liveTaskUpdates();
			update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Inspecting workspace.\n" } });
			if (!input.includes("LIVE_TASK")) {
				update({ sessionUpdate: "plan", entries: [{ content: "Read fixture", status: "in_progress" }] });
				update({ sessionUpdate: "tool_call", toolCallId: "fake-read", kind: "read", title: "Read fixture", status: "in_progress" });
			} else update({ sessionUpdate: "tool_call", toolCallId: "fake-read", kind: "read", status: "completed" });
			if (input.includes("ASK_FORM")) {
    update({ sessionUpdate: "subagent_update", sessionId: "fixture-child", state: { state: "running" } });
    send({ id: "form", method: "elicitation/create", params: { sessionId: "fixture-child", mode: "form", message: "Which approach should the fixture use?", requestedSchema: { type: "object", properties: { approach: { type: "string", oneOf: [{ const: "small", title: "Small change" }, { const: "broad", title: "Broad change" }] } }, required: ["approach"] } } });
    break;
   }
   const command = ["jj git fetch", "jj new main@origin"].find(command => input.includes(`REQUEST_PERMISSION ${command}`));
   const toolCall = command ? { toolCallId: "fixture-command", kind: "execute", title: "Run command", rawInput: { BypassSandbox: true, CommandLine: command } }
    : input.includes("REQUEST_PERMISSION task_progress") ? { toolCallId: "fixture-mcp", kind: "other", title: "Call task progress", rawInput: { ServerName: "kemiri", ToolName: "task_progress" } }
    : input.includes("REQUEST_PERMISSION external edit") ? { toolCallId: "fixture-external", kind: "edit", title: "Edit outside the fixture", locations: [{ path: "../external-example.txt" }] }
    : undefined;
   if (toolCall) {
    send({ id: "permission", method: "session/request_permission", params: { sessionId, toolCall, options: [{ optionId: "always", kind: "allow_always" }, { optionId: "once", kind: "allow_once" }, { optionId: "deny", kind: "reject_once" }] } });
    break;
   }
   send({ id: "permission", method: "session/request_permission", params: { sessionId, toolCall: { toolCallId: "fake-read", kind: "read", title: "Read fixture", locations: [{ path: "fixture.txt" }] }, options: [{ optionId: "always", kind: "allow_always" }, { optionId: "once", kind: "allow_once" }] } });
			break;
		}
		case "session/cancel":
			record({ event: "cancel" });
			if (ignoreCancel) break;
			send({ id: "late-permission", method: "session/request_permission", params: { sessionId, options: [{ optionId: "once", kind: "allow_once" }] } });
			break;
		default:
			if (frame.id === "permission" || frame.id === "late-permission" || frame.id === "form") {
				if (frame.id === "form") { record({ event: "form-answer", result: frame.result }); update({ sessionUpdate: "subagent_update", sessionId: "fixture-child", state: { state: "idle", stopReason: "end_turn" } }); }
				else record({ event: frame.id, selection: frame.result.outcome });
				if (frame.id === "late-permission") send({ id: promptId!, result: { stopReason: "cancelled" } });
				else if (!hold) {
					update({ sessionUpdate: "tool_call_update", toolCallId: "fake-read", status: "completed" });
					update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "## Report\n" } });
					update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Outcome: done from ACP." } });
					if (neonUsage) update({ sessionUpdate: "usage_update", usage: { inputTokens: 999_000 } });
					send({ id: promptId!, result: { stopReason: "end_turn", usage: missingUsage ? undefined : zeroUsage ? { inputTokens: 0, outputTokens: 0 } : neonUsage
						? { inputTokens: 200_000, outputTokens: 40_000, thoughtTokens: 60_000, cachedReadTokens: 2_000_000 }
						: { inputTokens: 11, outputTokens: 7 } } });
				}
			}
	}
}
