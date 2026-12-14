import { afterEach, describe, expect, it } from "bun:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import type { Registry, ToolExecutionApi } from "@earendil-works/pi-durable";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadOrCreateArtifactSecret } from "../src/artifacts.ts";
import { builtinSkillsDirectory } from "../src/builtin-skills.ts";
import { DeviceAuth, authSecret } from "../src/device-auth.ts";
import { loadOrCreateDeviceId } from "../src/device-id.ts";
import { DraftStore } from "../src/drafts.ts";
import { writeFileAtomic, writeFileAtomicSync } from "../src/fs-json.ts";
import { ManagedAppProcesses } from "../src/managed-app-process.ts";
import { McpService, mcpRoleExtension, type McpProjectBinding } from "../src/mcp.ts";
import { FileCredentialStore } from "../src/credentials.ts";
import { TerminalHost } from "../src/terminals.ts";
import { WorkerBrowserService } from "../src/worker-browser.ts";
import { fakeMcpServer } from "./mcp-support.ts";
import { authClient, authSetup, claimProof, httpEnroll } from "./device-auth-test-support.ts";
import { entryText, ViewClient } from "./support.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function running(pid: number): Promise<boolean> {
	try {
		if (process.platform === "linux") {
			const text = await readFile(`/proc/${pid}/stat`, "utf8");
			const state = text.slice(text.lastIndexOf(")") + 2).split(" ")[0];
			return state !== "Z" && state !== "X";
		}
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 3_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!(await predicate())) {
		if (Date.now() >= deadline) throw new Error("Timed out waiting for condition");
		await Bun.sleep(15);
	}
}

describe("MCP idle disk writes and approval cleanup", () => {
	const TOKEN = "synthetic-mcp-hygiene-token";

	async function createMcpFixture() {
		const root = await mkdtemp(join(tmpdir(), "kemiri-mcp-hygiene-"));
		cleanups.push(() => rm(root, { recursive: true, force: true }));
		const fake = fakeMcpServer(TOKEN);
		cleanups.push(fake.close);

		let now = 1_700_000_000_000;
		const credentials = new FileCredentialStore(join(root, "credentials.json"));
		const mcp = new McpService(root, credentials, () => now);
		cleanups.push(() => mcp.close());
		await mcp.open();

		await mcp.add({ serverId: "notion", name: "Synthetic Notion", url: fake.url });
		await mcp.setToken("notion", TOKEN);
		await mcp.refresh("notion");

		let installCount = 0;
		const tools = new Map<string, { tools?: readonly { name: string; execute: Function }[] }>();
		const questions = new Map<string, string | undefined>();
		let seq = 0;
		const binding: McpProjectBinding = {
			projectId: "proj-1",
			registry: {
				install(ext: { name: string; tools?: readonly { name: string; execute: Function }[] }) {
					installCount += 1;
					tools.set(ext.name, ext);
				},
			} as unknown as Registry,
			role: () => "coordinator",
			thread: async () => "main",
			board: {
				request: async () => {
					const id = `Q${++seq}`;
					questions.set(id, undefined);
					return id;
				},
				answer: async (id) => questions.get(id),
				withdraw: async (id) => {
					questions.set(id, "withdrawn");
				},
			},
		};
		const unbind = mcp.bind(binding);
		cleanups.push(async () => unbind());
		await mcp.setProject("proj-1", [{ serverId: "notion", enabled: true, roles: ["coordinator"] }]);
		const writeTool = () =>
			tools.get(mcpRoleExtension("coordinator").name)!.tools!.find((t) => t.name.endsWith("__write_page"))!;

		return {
			root,
			mcp,
			fake,
			questions,
			writeTool,
			getInstallCount: () => installCount,
			advance: (ms: number) => {
				now += ms;
			},
		};
	}

	it("deletes consumed approvals, avoids republishing on approval-only updates, and does not touch disk while idle", async () => {
		const { mcp, questions, writeTool, getInstallCount, advance } = await createMcpFixture();

		const installsBeforeApproval = getInstallCount();
		// 1. Request and consume an Approve once approval.
		const first = await writeTool().execute({ page: "one" }, { conversationId: 1, callId: "c1" } as ToolExecutionApi, BACKGROUND_CONTEXT);
		expect(JSON.stringify(first)).toContain("approval requested (Q1)");
		expect(getInstallCount()).toBe(installsBeforeApproval);

		questions.set("Q1", "Approve once");
		await mcp.applyAnswer("proj-1", "Q1", "Approve once");
		expect(getInstallCount()).toBe(installsBeforeApproval);

		const approved = await writeTool().execute({ page: "one" }, { conversationId: 1, callId: "c2" } as ToolExecutionApi, BACKGROUND_CONTEXT);
		expect(JSON.stringify(approved)).toContain("synthetic result");
		expect(getInstallCount()).toBe(installsBeforeApproval);

		// 2. Request another approval and let it expire and withdraw.
		const second = await writeTool().execute({ page: "two" }, { conversationId: 1, callId: "c3" } as ToolExecutionApi, BACKGROUND_CONTEXT);
		expect(JSON.stringify(second)).toContain("approval requested (Q2)");
		advance(8 * 24 * 60 * 60_000);
		await mcp.pruneApprovals();
		expect(questions.get("Q2")).toBe("withdrawn");
		expect(getInstallCount()).toBe(installsBeforeApproval);

		// Consumed and withdrawn approvals must be deleted from servers.json, not accumulated forever.
		const stored = JSON.parse(await readFile(mcp.path, "utf8")) as { approvals: unknown[] };
		expect(stored.approvals).toEqual([]);

		// 3. Idle pruneApprovals and unrelated applyAnswer must not touch servers.json or republish extensions.
		const beforeStat = await stat(mcp.path);
		const beforeInstalls = getInstallCount();
		await Bun.sleep(20);
		await mcp.pruneApprovals();
		await mcp.applyAnswer("proj-1", "Q999", "Approve once");
		const afterStat = await stat(mcp.path);
		expect(afterStat.ino).toBe(beforeStat.ino);
		expect(afterStat.mtimeMs).toBe(beforeStat.mtimeMs);
		expect(getInstallCount()).toBe(beforeInstalls);
	});

	it("purges legacy consumed approvals on first prune and stays silent on subsequent idle prunes", async () => {
		const { root, mcp, getInstallCount } = await createMcpFixture();
		const current = JSON.parse(await readFile(mcp.path, "utf8")) as { approvals: unknown[] };
		current.approvals.push({
			projectId: "proj-1",
			conversationId: 1,
			serverId: "notion",
			tool: "write_page",
			hash: "abc",
			questionId: "Q-legacy",
			expires: 1,
			consumed: true,
		});
		await writeFile(mcp.path, JSON.stringify(current, null, "\t") + "\n", { mode: 0o600 });

		const reopened = new McpService(root, new FileCredentialStore(join(root, "credentials.json")));
		cleanups.push(() => reopened.close());
		await reopened.open();
		const installsBefore = getInstallCount();
		await reopened.pruneApprovals();

		const cleaned = JSON.parse(await readFile(mcp.path, "utf8")) as { approvals: unknown[] };
		expect(cleaned.approvals).toEqual([]);
		expect(getInstallCount()).toBe(installsBefore);

		const beforeIdle = await stat(mcp.path);
		await Bun.sleep(20);
		await reopened.pruneApprovals();
		const afterIdle = await stat(mcp.path);
		expect(afterIdle.ino).toBe(beforeIdle.ino);
		expect(afterIdle.mtimeMs).toBe(beforeIdle.mtimeMs);
	});
});

describe("Atomic state file writes", () => {
	it("writeFileAtomic and writeFileAtomicSync support atomic replacement, exclusive create, and strict modes", async () => {
		const dir = await mkdtemp(join(tmpdir(), "kemiri-atomic-helper-"));
		cleanups.push(() => rm(dir, { recursive: true, force: true }));

		const asyncFile = join(dir, "nested", "async.txt");
		await writeFileAtomic(asyncFile, "first\n", { mode: 0o600, exclusive: true });
		const firstStat = await stat(asyncFile);
		expect(firstStat.mode & 0o777).toBe(0o600);
		await expect(writeFileAtomic(asyncFile, "second\n", { mode: 0o600, exclusive: true })).rejects.toThrow();
		expect(await readFile(asyncFile, "utf8")).toBe("first\n");

		await writeFileAtomic(asyncFile, "replaced\n", 0o700);
		const replacedStat = await stat(asyncFile);
		expect(replacedStat.ino).not.toBe(firstStat.ino);
		expect(replacedStat.mode & 0o777).toBe(0o700);
		expect(await readFile(asyncFile, "utf8")).toBe("replaced\n");

		const syncFile = join(dir, "nested", "sync.bin");
		writeFileAtomicSync(syncFile, Buffer.from([1, 2, 3, 4]), { mode: 0o600, exclusive: true });
		const syncStat = await stat(syncFile);
		expect(syncStat.mode & 0o777).toBe(0o600);
		expect(() => writeFileAtomicSync(syncFile, Buffer.from([9, 9]), { mode: 0o600, exclusive: true })).toThrow();
		expect([...(await readFile(syncFile))]).toEqual([1, 2, 3, 4]);

		writeFileAtomicSync(syncFile, Buffer.from([5, 6, 7]), 0o600);
		const syncReplacedStat = await stat(syncFile);
		expect(syncReplacedStat.ino).not.toBe(syncStat.ino);
		expect([...(await readFile(syncFile))]).toEqual([5, 6, 7]);
		expect((await readdir(join(dir, "nested"))).filter((name) => name.includes(".tmp"))).toEqual([]);
	});

	it("recovers cleanly if auth.delivery-key is truncated and creates it atomically with 0600", async () => {
		const dir = await mkdtemp(join(tmpdir(), "kemiri-auth-key-"));
		cleanups.push(() => rm(dir, { recursive: true, force: true }));
		const keyFile = join(dir, "auth.delivery-key");

		// Simulate a mid-write crash that left an empty key file.
		await writeFile(keyFile, Buffer.alloc(0), { mode: 0o644 });
		const auth = new DeviceAuth(dir, { mode: "required" });
		cleanups.push(async () => auth.close());

		const info = await stat(keyFile);
		expect(info.size).toBe(32);
		expect(info.mode & 0o777).toBe(0o600);
		expect((await readdir(dir)).filter((name) => name.includes(".tmp"))).toEqual([]);

		// Issuing a pairing claim exercises AES-256-GCM with the recovered key.
		const grant = auth.bootstrap(true);
		const claim = await auth.redeem(
			{ grantId: grant.requestId, secret: grant.secret, ...claimProof("Synthetic", "web") },
			"loopback",
			true,
			true,
		);
		expect(claim.credentials?.sessionToken).toBeTruthy();
		expect(authSecret("aiki_t1")).toMatch(/^aiki_t1\./);
	});

	it("creates artifact secrets, device IDs, and draft attachments atomically with 0600 mode", async () => {
		const dir = await mkdtemp(join(tmpdir(), "kemiri-state-atomic-"));
		cleanups.push(() => rm(dir, { recursive: true, force: true }));

		const secretPath = join(dir, "artifacts-secret");
		await writeFile(secretPath, "truncated", { mode: 0o644 });
		const beforeSecret = await stat(secretPath);
		const secret = await loadOrCreateArtifactSecret(dir);
		const afterSecret = await stat(secretPath);
		expect(secret.length).toBe(32);
		expect(afterSecret.ino).not.toBe(beforeSecret.ino);
		expect(afterSecret.mode & 0o777).toBe(0o600);

		const devicePath = join(dir, "device-id");
		await writeFile(devicePath, "bad", { mode: 0o644 });
		const beforeDevice = await stat(devicePath);
		const deviceId = await loadOrCreateDeviceId(devicePath);
		const afterDevice = await stat(devicePath);
		expect(deviceId).toMatch(/^[0-9a-f-]{36}$/i);
		expect(afterDevice.ino).not.toBe(beforeDevice.ino);
		expect(afterDevice.mode & 0o777).toBe(0o600);

		const drafts = new DraftStore({ dataDir: dir });
		const attachment = await drafts.putAttachment("proj-1", "image/png", Buffer.from("synthetic-png").toString("base64"), "demo.png");
		const attachmentPath = join(dir, "projects", "proj-1", "draft-attachments", `${attachment.id}.png`);
		expect((await stat(attachmentPath)).mode & 0o777).toBe(0o600);
		expect((await readdir(join(dir, "projects", "proj-1", "draft-attachments"))).filter((name) => name.includes(".tmp"))).toEqual([]);
	});

	it("replaces worker browser launcher atomically (new inode) on resume and leaves no temp files", async () => {
		const root = await mkdtemp(join(tmpdir(), "kemiri-wb-atomic-"));
		cleanups.push(() => rm(root, { recursive: true, force: true }));
		const binaryA = join(root, "bin-a");
		const binaryB = join(root, "bin-b");
		await writeFile(binaryA, "#!/bin/sh\necho a\n", { mode: 0o755 });
		await writeFile(binaryB, "#!/bin/sh\necho b\n", { mode: 0o755 });

		const serviceA = new WorkerBrowserService({
			dataDir: root,
			log: () => {},
			installer: { ensure: async () => binaryA },
			findBrowser: () => "/opt/fixture/chromium",
			command: () => undefined,
		});
		const browser = await serviceA.prepare("project", 1, await serviceA.ensureReady());
		if (typeof browser === "string") throw new Error(browser);
		cleanups.push(() => serviceA.cleanup("project", 1, true));

		const beforeStat = await stat(browser.launcher);
		expect(beforeStat.mode & 0o777).toBe(0o700);

		const serviceB = new WorkerBrowserService({
			dataDir: root,
			log: () => {},
			installer: { ensure: async () => binaryB },
			findBrowser: () => "/opt/fixture/chromium",
			command: () => undefined,
		});
		await serviceB.ready;
		await serviceB.wait("project", 1);

		const afterStat = await stat(browser.launcher);
		expect(afterStat.mode & 0o777).toBe(0o700);
		// Atomic rename replaces the directory entry with a fresh inode instead of truncating in place.
		expect(afterStat.ino).not.toBe(beforeStat.ino);
		expect(await readFile(browser.launcher, "utf8")).toContain(binaryB);
		expect((await readdir(browser.directory)).filter((name) => name.includes(".tmp"))).toEqual([]);
	});

	it("writes the harness zellij config atomically with 0600 mode", async () => {
		const root = await mkdtemp(join(tmpdir(), "kemiri-term-cfg-"));
		cleanups.push(() => rm(root, { recursive: true, force: true }));
		const fakeZellij = join(root, "zellij");
		await writeFile(fakeZellij, "#!/bin/sh\necho 'zellij 0.42.0'\n", { mode: 0o755 });
		const configFile = join(root, "config", "zellij.kdl");

		const host = new TerminalHost({
			multiplexer: "zellij",
			zellij: fakeZellij,
			survive: "off",
			configFile,
			env: { HOME: root, PATH: process.env.PATH },
		});
		const avail = await host.availability();
		expect(avail.available).toBe(true);

		const info = await stat(configFile);
		expect(info.mode & 0o777).toBe(0o600);
		expect((await readdir(join(root, "config"))).filter((name) => name.includes(".tmp"))).toEqual([]);
	});

	it("repairs builtin skill files atomically (new inode) rather than truncating in place", async () => {
		const root = await mkdtemp(join(tmpdir(), "kemiri-skill-atomic-"));
		cleanups.push(() => rm(root, { recursive: true, force: true }));
		const source = join(root, "src");
		const skillDir = join(source, "demo");
		const configDir = join(root, "cfg");
		await Bun.write(join(skillDir, "SKILL.md"), "original content\n");

		const materialized = builtinSkillsDirectory(configDir, source);
		const target = join(materialized, "demo", "SKILL.md");
		// Corrupt the materialized copy in place; re-running must replace it via atomic rename (new inode).
		await writeFile(target, "corrupted\n", { mode: 0o600 });
		const beforeStat = await stat(target);

		builtinSkillsDirectory(configDir, source);
		const afterStat = await stat(target);
		expect(afterStat.ino).not.toBe(beforeStat.ino);
		expect(afterStat.mode & 0o777).toBe(0o600);
		expect(await readFile(target, "utf8")).toBe("original content\n");
	});
});

describe("Connection queued submission cleanup and managed app timeout kill", () => {
	it("removes settled queued submissions so revoke() does not replay abortSubmission on them", async () => {
		const setup = await authSetup();
		cleanups.push(setup.cleanup);
		const credentials = await httpEnroll(setup);
		const target = await authClient(setup, credentials);
		cleanups.push(async () => target.client.close());
		const observer = await authClient(setup, await httpEnroll(setup));
		cleanups.push(async () => observer.client.close());

		const added = await observer.client.request({ type: "projects.add", path: setup.projectDir });
		if (added.type !== "projects.add") throw new Error("project add failed");
		const projectId = added.project.id;
		await observer.client.request({
			type: "projects.configure",
			projectId,
			coordinatorModel: { provider: "faux", modelId: "faux-1" },
		});

		let releaseFirst!: () => void;
		const firstStarted = new Promise<void>((resolve) => {
			const gate = new Promise<void>((done) => {
				releaseFirst = done;
			});
			setup.faux.setResponses([
				async () => {
					resolve();
					await gate;
					return fauxAssistantMessage("first done");
				},
				fauxAssistantMessage("queued done"),
			]);
		});

		const view = new ViewClient(observer.client);
		await view.start(projectId);

		await target.client.request({ type: "conversation.submit", projectId, requestId: "req-1", content: "First turn" });
		await firstStarted;

		const queued = await target.client.request({
			type: "conversation.submit",
			projectId,
			requestId: "req-2",
			content: "Queued follow-up",
		});
		expect(queued.type).toBe("conversation.submit");
		if (queued.type !== "conversation.submit") throw new Error("submit failed");
		expect(queued.status).toBe("queued");

		releaseFirst();
		await view.waitForView((v) => v.entries.some((e) => entryText(e).includes("queued done")));

		// Give the settlement waiter a tick to prune the map entry.
		await Bun.sleep(50);

		const { runtime } = await setup.server.manager.open(projectId);
		const abortedIds: unknown[] = [];
		const originalAbort = runtime.harness.abortSubmission.bind(runtime.harness);
		runtime.harness.abortSubmission = ((id: unknown, ...rest: unknown[]) => {
			abortedIds.push(id);
			return (originalAbort as (...args: unknown[]) => Promise<unknown>)(id, ...rest);
		}) as typeof runtime.harness.abortSubmission;

		// Revoking the session after the queued submission settled must not call abortSubmission for it.
		const revoked = await observer.client.request({ type: "auth.devices.revoke", sessionId: credentials.sessionId });
		expect(revoked.type).toBe("auth.devices.revoke");
		await Bun.sleep(50);
		expect(abortedIds).toEqual([]);
	}, 20_000);

	it("kills the entire process group on ManagedAppProcesses.launch() timeout, leaving no orphan children", async () => {
		const root = await mkdtemp(join(tmpdir(), "kemiri-managed-timeout-"));
		cleanups.push(() => rm(root, { recursive: true, force: true }));
		const childPidFile = join(root, "grandchild.pid");
		const fakeScope = join(root, "fake-scope");
		await writeFile(
			fakeScope,
			`#!/bin/sh
sleep 300 &
echo $! > "${childPidFile}"
sleep 300
`,
			{ mode: 0o755 },
		);

		const processes = new ManagedAppProcesses(root, async () => fakeScope, 400);
		const appId = "11111111-1111-4111-8111-111111111111";
		let grandchildPid = 0;
		try {
			await expect(processes.launch(appId, "echo never", root)).rejects.toThrow();
			await waitFor(() => Bun.file(childPidFile).exists(), 1_000);
			grandchildPid = Number((await readFile(childPidFile, "utf8")).trim());
			expect(grandchildPid).toBeGreaterThan(1);
			await waitFor(async () => !(await running(grandchildPid)), 1_500);
		} finally {
			if (grandchildPid > 1) {
				try {
					process.kill(grandchildPid, "SIGKILL");
				} catch {
					/* Already dead. */
				}
			}
		}
	}, 15_000);
});
