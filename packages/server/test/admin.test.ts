import { expect, test, afterEach } from "bun:test";
import type { Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { createHash } from "node:crypto";
import {
	chmodSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	truncateSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AdminUnsupported, hashLimit, requireGlibc, systemSudo } from "../src/admin-command.ts";
import { AdminCommands, finishedLimit } from "../src/admin.ts";
import { ToolCallDrain } from "../src/drain.ts";
import { authClient, authSetup, httpEnroll, until } from "./device-auth-test-support.ts";
import { ViewClient } from "./support.ts";

const linux = test.skipIf(process.platform !== "linux");
function fixture() {
	const dataDir = mkdtempSync(join(tmpdir(), "admin-test-"));
	afterEach(() => rmSync(dataDir, { recursive: true, force: true }));
	const path = join(dataDir, "stand-in");
	const marker = crypto.randomUUID();
	const digest = createHash("sha256").update(marker).digest("hex");
	writeFileSync(
		path,
		`#!/bin/sh
set -eu
[ "$1 $2 $3" = '-A -k --' ] || exit 1
shift 3
case "$*" in
 *skip*) ;;
 *crash*) "$SUDO_ASKPASS" ignored >&2; exit 1;;
 *) value=$("$SUDO_ASKPASS" ignored)
 if [ "$(printf %s "$value" | sha256sum | cut -d' ' -f1)" != '${digest}' ]; then
   "$SUDO_ASKPASS" second && exit 99
   exit 1
 fi;;
esac
exec "$@"`,
		{ mode: 0o700 },
	);
	return { dataDir, marker, findSudo: () => path };
}
async function seal({ publicKey, aad }: { publicKey: string; aad: string }, password: string) {
	const alg = { name: "ECDH", namedCurve: "P-256" };
	const peer = await crypto.subtle.importKey("raw", Buffer.from(publicKey, "base64"), alg, false, []);
	const key = await crypto.subtle.generateKey(alg, true, ["deriveKey"]);
	const aes = await crypto.subtle.deriveKey(
		{ name: "ECDH", public: peer },
		key.privateKey,
		{ name: "AES-GCM", length: 256 },
		false,
		["encrypt"],
	);
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const data = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv, additionalData: Buffer.from(aad) },
		aes,
		Buffer.from(password),
	);
	return Buffer.concat([
		Buffer.from(await crypto.subtle.exportKey("raw", key.publicKey)),
		iv,
		Buffer.from(data),
	]).toString("base64");
}
function scan(root: string, forbidden: string[]) {
	for (const name of readdirSync(root, { recursive: true })) {
		const path = join(root, String(name));
		if (!lstatSync(path).isFile()) continue;
		const data = readFileSync(path);
		for (const token of forbidden) expect(data.includes(token)).toBe(false);
	}
}
linux(
	"a model request and a signed-in device: only the command result returns to the model",
	async () => {
		const { findSudo, marker } = fixture();
		const log: string[] = [];
		const s = await authSetup({ findSudo, log: (m) => log.push(m) });
		const { client } = await authClient(s, await httpEnroll(s));
		const added = await client.request({ type: "projects.add", path: s.projectDir });
		if (added.type !== "projects.add") throw Error(JSON.stringify(added));
		const projectId = added.project.id,
			model = { provider: "faux", modelId: "faux-1" };
		await client.request({ type: "projects.configure", projectId, coordinatorModel: model, workerModels: [model] });
		const view = new ViewClient(client);
		await view.start(projectId);
		const requests: string[] = [];
		s.faux.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall("sudo", {
						argv: ["/bin/sh", "-c", "! read line && echo approved-output; echo diagnostic >&2; exit 9"],
						reason: "Test one command",
					}),
				],
				{ stopReason: "toolUse" },
			),
			...Array.from({ length: 5 }, () => (ctx: unknown) => {
				requests.push(JSON.stringify(ctx));
				return fauxAssistantMessage("Done");
			}),
		]);
		expect(await client.request({ type: "admin.requests.list" })).toMatchObject({ requests: [] });
		await client.request({ type: "conversation.submit", projectId, requestId: "ask", content: "Test approval" });
		await until(() => client.messages.some((m) => m.type === "admin.changed"), 10000);
		const requestId = s.server.manager.admin!.list()[0]!.requestId;
		const sheet = await client.request({ type: "admin.begin", requestId });
		if (sheet.type !== "admin.begin") throw Error(JSON.stringify(sheet));
		const sealed = await seal(sheet, marker);
		const submit = { type: "admin.submit", requestId, attempt: sheet.attempt, sealed };
		expect(await client.request({ ...submit, password: "invalid" })).toMatchObject({ type: "error" });
		expect(await client.request(submit)).toMatchObject({
			request: { status: "ran", exitCode: 9, output: "approved-output\ndiagnostic\n", used: true },
		});
		expect(await client.request(submit)).toMatchObject({ type: "error" });
		await until(() => requests.some((text) => text.includes("approved-output")), 10000);
		// The call's own record tells the owner's part of its time from the command's.
		const messages = view.view!.entries.flatMap((entry) => (entry.model ?? []) as Message[]);
		const message = messages.find((message) => message.role === "toolResult" && message.toolName === "sudo");
		if (message?.role !== "toolResult") throw Error("No sudo result");
		const { ownerWaitMs } = message.details as { ownerWaitMs: number };
		expect(ownerWaitMs).toBeGreaterThan(0);
		expect(ownerWaitMs).toBeLessThanOrEqual(message.durationMs!);
		for (const token of [marker, sealed])
			expect(JSON.stringify([client.messages, requests, log]).includes(token)).toBe(false);
		scan(s.root, [marker, sealed]);
	},
	30000,
);

test("optional sign-in offers no tool or device controls", async () => {
	const s = await authSetup({ auth: { mode: "optional" } });
	const { client } = await authClient(s);
	expect(s.server.manager.admin).toBeUndefined();
	expect((await client.request({ type: "admin.requests.list" })).type).toBe("error");
});
const agent = { projectId: "p", conversationId: 1, threadId: "main" };
linux(
	"expiry, replay, changed files, session binding, skip, drain, refusal and crash diagnostics",
	async () => {
		const { dataDir, findSudo, marker } = fixture();
		let now = Date.now();
		const seen: string[] = [];
		const drain = new ToolCallDrain({ log: () => {} });
		const options = {
			dataDir,
			findSudo,
			now: () => now,
			drain,
			changed: (r: unknown) => seen.push(JSON.stringify(r)),
			wake: async (_: unknown, m: string) => {
				seen.push(m);
			},
		};
		let admin = new AdminCommands(options);
		afterEach(() => admin.close());
		const ask = async (arg: string) => {
			await admin.ask(agent, { argv: ["/bin/sh", "-c", 'echo "$1"', "test", arg], reason: "test" }, dataDir, false);
			return admin.list()[0]!.requestId;
		};
		const submit = async (id: string, value: string = marker) => {
			const s = await admin.begin(id, "device");
			return admin.submit(id, "device", s.attempt, await seal(s, value));
		};
		const waiting = admin.ask(agent, { argv: ["/bin/sh", "-c", "true"], reason: "Test waiting" }, dataDir, true);
		await until(() => admin.list().length > 0);
		const first = admin.list()[0]!.requestId;
		expect(admin.waitOf(agent.projectId, agent.conversationId)).toMatchObject({ kind: "approval", text: "your approval of an administrator command" });
		admin.close();
		expect(JSON.parse(await waiting).status).toBe("waiting");
		admin = new AdminCommands(options);
		admin.recover();
		expect(admin.list()[0]?.requestId).toBe(first);
		now += 86400000;
		expect(admin.list()[0]?.status).toBe("expired");
		const id = await ask("skip");
		const sheet = await admin.begin(id, "device");
		const sealed = await seal(sheet, marker);
		await expect(admin.submit(id, "other", sheet.attempt, sealed)).rejects.toThrow();
		drain.drain();
		await expect(admin.submit(id, "device", sheet.attempt, sealed)).rejects.toThrow();
		drain.end();
		expect(await admin.submit(id, "device", sheet.attempt, sealed)).toMatchObject({
			status: "ran",
			used: false,
			output: "skip\n",
		});
		const tamper = await ask("sealed");
		const challenge = await admin.begin(tamper, "device");
		expect(
			(await admin.submit(tamper, "device", challenge.attempt, await seal({ ...challenge, aad: "different" }, marker)))
				.status,
		).toBe("interrupted");
		const file = join(dataDir, "pin");
		writeFileSync(file, "a");
		const pin = await ask(file);
		writeFileSync(file, "b");
		expect((await submit(pin)).status).toBe("file_changed");
		const crash = await ask("crash");
		expect((await submit(crash)).status).toBe("waiting");
		admin.deny(crash);
		const wrong = await ask("bad");
		expect((await submit(wrong, "invalid")).tries).toBe(1);
		expect((await submit(wrong, "invalid")).tries).toBe(2);
		await expect(admin.begin(wrong, "device")).rejects.toThrow();
		now += 61000;
		expect((await submit(wrong, "invalid")).status).toBe("could_not_sign_in");
		const pending = await ask("pending");
		await admin.begin(pending, "device");
		admin.revoke("device");
		expect(admin.list()[0]?.status).toBe("unavailable");
		await ask("disabled");
		admin.set(false);
		expect(admin.list()[0]?.status).toBe("unavailable");
		expect(JSON.stringify(seen).includes(marker)).toBe(false);
		scan(dataDir, [marker, sealed]);
	},
	20000,
);

linux("project roles gate new requests and removing a role withdraws a pending approval", async () => {
	const { dataDir, findSudo } = fixture();
	const options = {
		dataDir,
		findSudo,
		drain: new ToolCallDrain({ log: () => {} }),
		changed: () => {},
		wake: async () => {},
	};
	const admin = new AdminCommands(options);
	const input = { argv: ["/bin/sh", "-c", "true"], reason: "example" };
	const worker = { ...agent, role: "workers" as const };
	await admin.ask(worker, input, dataDir, false, undefined, "call-1");
	expect(admin.list()[0]?.status).toBe("waiting");
	admin.set(undefined, { projectId: "p", roles: ["coordinator"] });
	expect(admin.list()[0]?.status).toBe("unavailable");
	admin.close();
	const reopened = new AdminCommands(options);
	expect(reopened.list()[0]?.callId).toBe("call-1");
	expect(await reopened.ask(worker, input, dataDir, false)).toBe("Administrator commands unavailable.");
	await reopened.ask({ ...worker, role: "coordinator" }, input, dataDir, false);
	expect(reopened.list()[0]?.status).toBe("waiting");
	reopened.close();
});

linux("private live tail stays off disk and out of agent messages; Stop reaps detached children", async () => {
	const { dataDir, findSudo, marker } = fixture();
	const notices: string[] = [];
	const admin = new AdminCommands({ dataDir, findSudo, drain: new ToolCallDrain({log: () => {}}),
		changed: () => {}, wake: async (_, message) => { notices.push(message); } });
	afterEach(() => admin.close());
	const secret = crypto.randomUUID();
	await admin.ask(agent, {argv:["/bin/sh", "-c", 'setsid sleep 30 & echo $!; read line < value; echo "$line"; exit 0'], reason:"example"}, dataDir, false);
	writeFileSync(join(dataDir,"value"), secret);
	const r = admin.list()[0]!;
	const sheet = await admin.begin(r.requestId, "device");
	const done = admin.submit(r.requestId, "device", sheet.attempt, await seal(sheet,marker),true);
	await until(() => !!r.output?.includes(secret), 4000);
	const pid = Number(r.output!.split("\n")[0]);
	expect(pid).toBeGreaterThan(1);
	process.kill(pid,0);
	await admin.stop(r.requestId);
	expect((await done).status).toBe("stopped");
	expect(() => process.kill(pid,0)).toThrow();
	expect(notices.join()).not.toContain(secret);
	expect(notices.join()).toContain('"exitCode":0');
	scan(join(dataDir,"admin"),[secret]);
});

linux("same socket can stop a pending submit; exit 124 is not a timeout", async () => {
	const { findSudo, marker } = fixture();
	const setup = await authSetup({ findSudo });
	const { client } = await authClient(setup, await httpEnroll(setup));
	const admin = setup.server.manager.admin!;
	await client.request({ type: "admin.requests.list" });
	for (const [command, status] of [["exit 124", "ran"], ["sleep 5", "timed_out"], ["echo live; sleep 6", "stopped"]] as const) {
		await admin.ask(agent, { argv: ["/bin/sh", "-c", command], reason: "test", timeoutSeconds: status === "timed_out" ? 1 : 8 }, setup.projectDir, false);
		const requestId = admin.list()[0]!.requestId;
		const sheet = await client.request({ type: "admin.begin", requestId });
		if (sheet.type !== "admin.begin") throw Error();
		const done = client.request({ type: "admin.submit", requestId, attempt: sheet.attempt, sealed: await seal(sheet,marker) });
		if (status === "stopped") {
			await until(() => client.messages.some(m => m.type === "admin.changed" && m.request.output === "live\n"));
			expect(await client.request({ type: "admin.stop", requestId })).toMatchObject({ type: "admin.stop" });
		}
		expect(await done).toMatchObject({request: {status}});
	}
},15000);

linux("manual terminal waits for run and forwards literal argv once without returning output", async () => {
	const {dataDir, findSudo} = fixture();
	const notices: string[] = [];
	const admin = new AdminCommands({dataDir,findSudo,drain:new ToolCallDrain({log:()=>{}}),changed:()=>{},wake:async (_,message)=>{notices.push(message)}});
	afterEach(()=>admin.close());
	const argv = ["/bin/sh", "-c", "printf 'manual-result:%s' \"$1\"", "test", "$(false)\n' ; *"];
	writeFileSync(findSudo(), '#!/bin/sh\nshift 2\nexec "$@"');
	await admin.ask(agent,{argv,reason:"example"},dataDir,false);
	const id = admin.list()[0]!.requestId;
	const {command,cwd} = await admin.terminal(id);
	await expect(admin.terminal(id)).rejects.toThrow();
	const run = (input:string) => Bun.spawnSync(command,{cwd,stdin:Buffer.from(input)}).stdout.toString();
	expect(run("\n")).not.toContain("manual-result:$(false)");
	expect(run("run\n\n")).toContain("manual-result:"+argv[4]);
	expect(notices.join()).toContain('"status":"terminal"');
	expect(notices.join()).not.toContain('"output":');
});

// Root can read every file, so these cannot be staged when the tests run as root.
const unprivileged = test.skipIf(process.platform !== "linux" || process.getuid?.() === 0);
function commands() {
	const stub = fixture();
	const options = {
		dataDir: stub.dataDir,
		findSudo: stub.findSudo,
		drain: new ToolCallDrain({ log: () => {} }),
		changed: () => {},
		wake: async () => {},
	};
	const admin = new AdminCommands(options);
	afterEach(() => admin.close());
	const ask = (argv: string[], conversationId = 1) =>
		admin.ask({ ...agent, conversationId }, { argv, reason: "example" }, stub.dataDir, false);
	const run = async (id: string) => {
		const sheet = await admin.begin(id, "device");
		return admin.submit(id, "device", sheet.attempt, await seal(sheet, stub.marker));
	};
	return { ...stub, options, admin, ask, run };
}

unprivileged(
	"files only root can read reach the sheet, pinned by identity, size and times",
	async () => {
		const { dataDir, admin, ask, run } = commands();
		const file = join(dataDir, "secret"),
			program = join(dataDir, "root-program"),
			closed = join(dataDir, "closed"),
			link = join(dataDir, "link");
		writeFileSync(file, "before", { mode: 0o000 });
		writeFileSync(program, "#!/bin/sh\n", { mode: 0o001 });
		mkdirSync(closed);
		symlinkSync(join(closed, "key"), link);
		chmodSync(closed, 0o000);
		afterEach(() => existsSync(closed) && chmodSync(closed, 0o700));
		const argv = ["/bin/sh", "-c", "true", "secret", "closed/key", "link", "restart"];
		await ask(argv);
		const first = admin.list()[0]!;
		expect(first.pins.map((pin) => [pin.path, pin.unchecked])).toEqual([
			["/bin/sh", undefined],
			[file, "unreadable"],
			[join(closed, "key"), "hidden"],
			[link, "hidden"],
		]);
		expect(first.pins[1]).toMatchObject({ sha256: "", size: 6, stamp: expect.any(String) });
		expect(first.pins[3]!.realPath).toBe(join(closed, "key"));
		expect((await run(first.requestId)).status).toBe("ran");

		// The same size again: only the times show the rewrite.
		await ask(argv);
		chmodSync(file, 0o600);
		writeFileSync(file, "after!");
		chmodSync(file, 0o000);
		expect((await run(admin.list()[0]!.requestId)).status).toBe("file_changed");

		admin.deny((await ask([program])) && admin.list()[0]!.requestId);
		expect(admin.list()[0]!.pins[0]).toMatchObject({ path: program, unchecked: "unreadable" });

		// Run from inside a closed folder, a flag is still only a flag.
		chmodSync(closed, 0o400);
		await admin.ask(agent, { argv: ["ls", "-la", "key"], cwd: closed, reason: "example" }, dataDir, false);
		expect(admin.list()[0]!.pins.map((pin) => pin.path).slice(1)).toEqual([join(closed, "key")]);
	},
	20000,
);

linux(
	"large files are read in pieces, and past the limit only identity, size and times are pinned",
	async () => {
		const { dataDir, admin, ask, run } = commands();
		const large = join(dataDir, "large"),
			huge = join(dataDir, "huge");
		writeFileSync(large, "");
		truncateSync(large, hashLimit);
		writeFileSync(huge, "");
		truncateSync(huge, hashLimit + 1);
		let ticks = 0;
		const timer = setInterval(() => ticks++, 5);
		await ask(["/bin/sh", "-c", "true", large, huge]);
		clearInterval(timer);
		expect(ticks).toBeGreaterThan(5);
		const r = admin.list()[0]!;
		expect(r.pins[1]!.sha256).toHaveLength(64);
		expect(r.pins[2]).toMatchObject({ sha256: "", unchecked: "too_large", size: hashLimit + 1 });
		truncateSync(huge, hashLimit + 2);
		expect((await run(r.requestId)).status).toBe("file_changed");
	},
	60000,
);

linux("a file that takes time to read allows no second ask, and a stop withdraws the first", async () => {
	const { dataDir, admin, ask } = commands();
	const large = join(dataDir, "large");
	writeFileSync(large, "");
	truncateSync(large, 32 * 1024 * 1024);
	const first = ask(["/bin/sh", "-c", "true", large]);
	expect(await ask(["/bin/sh", "-c", "true"])).toBe("Already waiting for approval.");
	admin.withdraw("p", 1);
	expect(await first).toBe("Administrator commands unavailable.");
	expect(admin.list()).toEqual([]);
});

linux("the history keeps the latest finished requests and every unfinished one", async () => {
	const { dataDir, options, admin, ask } = commands();
	await ask(["/bin/sh", "-c", "true"], 2);
	const pending = admin.list()[0]!.requestId;
	await ask(["/bin/sh", "-c", "true"]);
	const oldest = admin.list()[0]!.requestId;
	admin.deny(oldest);
	for (let i = 0; i < finishedLimit; i++) {
		await Bun.sleep(1);
		await ask(["/bin/sh", "-c", "true"]);
		admin.deny(admin.list()[0]!.requestId);
	}
	const ids = admin.list().map((r) => r.requestId);
	expect(ids).toHaveLength(finishedLimit + 1);
	expect(ids).toContain(pending);
	expect(ids).not.toContain(oldest);
	const reopened = new AdminCommands(options);
	afterEach(() => reopened.close());
	expect(reopened.list().map((r) => r.requestId)).toEqual(ids);
	expect(readdirSync(join(dataDir, "admin"))).toEqual(["requests.json"]);
});

linux("an empty or damaged history is kept aside, approves nothing and leaves commands off", async () => {
	for (const damaged of ["", '{"enabled":true,"requ', "{}", '{"enabled":true,"requests":[null]}', "null"]) {
		const { dataDir, options } = commands();
		const file = join(dataDir, "admin", "requests.json");
		mkdirSync(join(dataDir, "admin"), { recursive: true });
		writeFileSync(file, damaged);
		const admin = new AdminCommands(options);
		admin.recover();
		expect(admin.list()).toEqual([]);
		expect(admin.enabled).toBe(false);
		expect(admin.settings()).toMatchObject({ enabled: false, notice: expect.stringContaining("damaged") });
		const aside = readdirSync(join(dataDir, "admin")).find((name) => name.startsWith("requests.json.damaged-"))!;
		expect(readFileSync(join(dataDir, "admin", aside), "utf8")).toBe(damaged);
		await expect(admin.begin("lost", "device")).rejects.toThrow();
		admin.close();
		// Still off after a restart, until someone turns it on.
		const reopened = new AdminCommands(options);
		expect(reopened.settings()).toMatchObject({ enabled: false, notice: expect.any(String) });
		expect(reopened.set(true).notice).toBeUndefined();
		expect(reopened.enabled).toBe(true);
		reopened.close();
	}
});

linux("an empty history file does not stop the backend from starting", async () => {
	const { findSudo } = fixture();
	const setup = await authSetup({ findSudo });
	mkdirSync(join(setup.dataDir, "admin"), { recursive: true });
	writeFileSync(join(setup.dataDir, "admin", "requests.json"), "");
	await setup.restart();
	expect(setup.server.manager.admin!.settings().enabled).toBe(false);
});

linux("macOS and Linux without glibc say that administrator commands are unavailable", () => {
	expect(() => systemSudo("darwin")).toThrow("Administrator commands work on Linux only in this release.");
	expect(() => requireGlibc("libc.so.missing")).toThrow("need a Linux system with glibc");
	requireGlibc();
	const { options } = commands();
	const message = "Administrator commands work on Linux only in this release.";
	const admin = new AdminCommands({
		...options,
		findSudo: () => {
			throw new AdminUnsupported(message);
		},
	});
	expect(admin.settings()).toMatchObject({ unavailable: message });
	expect(admin.enabled).toBe(false);
	admin.close();
});
