import { dlopen, ptr } from "bun:ffi";
import { defineExtension, defineTool, type Registry, type ToolRegistration } from "@earendil-works/pi-durable";
import type { AdminRequest, SkillRole } from "@kemiri/protocol";
import { Type } from "typebox";
import {
	closeSync,
	fchmodSync,
	writeSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { hostname, userInfo } from "node:os";
import { join } from "node:path";
import { adminPath, inspectCommand, macAskpass, systemSudo, type AdminInput } from "./admin-command.ts";
import { childEnvironment } from "./child-environment.ts";
import type { ToolCallDrain } from "./drain.ts";

type Agent = Pick<AdminRequest, "projectId" | "conversationId" | "role" | "threadId" | "workerId" | "taskId">;
type Result = Pick<AdminRequest, "status" | "output" | "exitCode" | "note">;
type ProjectRoles = { projectId: string; roles: SkillRole[] };
type State = { projects?: ProjectRoles[]; enabled: boolean; failures: number; retryAt: number; requests: AdminRequest[] };
type Options = {
	required?: () => boolean;
	dataDir: string;
	drain: ToolCallDrain;
	changed: (r: AdminRequest) => void;
	wake: (r: AdminRequest, message: string) => Promise<void>;
	findSudo?: () => string;
	now?: () => number;
};
function result(r: AdminRequest) {
	const { status, exitCode, output, note, requestId } = r;
	return JSON.stringify({ requestId, status, exitCode, output: r.privateOutput ? undefined : output, note });
}
// sudo execs SUDO_ASKPASS by pathname, not by descriptor. Keep the public launcher
// in a sealed Linux memfd: no writable script in /tmp, no password in the file.
function createLauncher(entry: string[]) {
	const libc = dlopen("libc.so.6", {
		memfd_create: { args: ["ptr", "i32"], returns: "i32" },
		fcntl: { args: ["i32", "i32", "i32"], returns: "i32" },
	});
	try {
		const name = Buffer.from("admin-askpass\0");
		const fd = libc.symbols.memfd_create(ptr(name), 3); // CLOEXEC | ALLOW_SEALING
		if (fd < 0) throw Error("Cannot create launcher");
		try {
			const script = `#!/bin/sh\nexec ${entry.map((s) => "'" + s.replaceAll("'", "'\\''") + "'").join(" ")} ask\n`;
			if (writeSync(fd, script) !== Buffer.byteLength(script)) throw Error("Cannot write launcher");
			fchmodSync(fd, 0o500);
			// F_ADD_SEALS: SEAL | SHRINK | GROW | WRITE
			if (libc.symbols.fcntl(fd, 1033, 15) !== 0) throw Error("Cannot seal launcher");
			const ask = `/proc/${process.pid}/fd/${fd}`;
			if (readFileSync(ask, "utf8") !== script) throw Error("Cannot verify launcher");
			return { ask, fd };
		} catch (error) {
			closeSync(fd);
			throw error;
		}
	} finally {
		libc.close();
	}
}
function startHelper() {
	const entry = [
		process.execPath,
		...(Bun.main.startsWith("/$bunfs/") ? [] : ["--no-env-file", join(import.meta.dir, "admin-helper.ts")]),
		"--admin-helper",
	];
	const launcher = process.platform === "darwin" ? { ask: macAskpass, fd: -1 } : createLauncher(entry);
	try {
		const child = Bun.spawn(entry, {
			env: childEnvironment({ PATH: adminPath, BUN_DISABLE_CRASH_REPORTING: "1" }),
			cwd: "/",
			stdin: "pipe",
			stdout: "pipe",
			stderr: "ignore",
		});
		async function* lines() {
			let pending = "";
			const decoder = new TextDecoder();
			for await (const chunk of child.stdout) {
				pending += decoder.decode(chunk, { stream: true });
				const parts = pending.split("\n");
				pending = parts.pop()!;
				for (const line of parts) yield JSON.parse(line);
			}
		}
		return {
			ask: launcher.ask,
			child,
			lines: lines(),
			close: () => {
				child.kill("SIGKILL");
				if (launcher.fd >= 0) closeSync(launcher.fd);
			},
		};
	} catch (error) {
		if (launcher.fd >= 0) closeSync(launcher.fd);
		throw error;
	}
}
type Sheet = ReturnType<typeof startHelper> & {
	session: string;
	attempt: string;
	expires: number;
	timer: ReturnType<typeof setTimeout>;
};
export class AdminCommands {
	readonly #file: string;
	readonly #state: State;
	readonly #sheets = new Map<AdminRequest, Sheet>();
	readonly #running = new Map<AdminRequest, Sheet>();
	readonly #authenticating = new Map<AdminRequest, Sheet>();
	readonly #waiters = new Map<AdminRequest, () => void>();
	readonly #bindings = new Set<() => void>();
	readonly #timer: ReturnType<typeof setInterval>;
	readonly #now: () => number;
	readonly #sudo: string | undefined;
	constructor(private options: Options) {
		this.#now = options.now ?? Date.now;
		try {
			this.#sudo = (options.findSudo ?? systemSudo)();
		} catch {
			/* Settings report unavailable. */
		}
		this.#file = join(options.dataDir, "admin", "requests.json");
		this.#state = existsSync(this.#file)
			? JSON.parse(readFileSync(this.#file, "utf8"))
			: { enabled: true, requests: [], failures: 0, retryAt: 0 };
		this.#timer = setInterval(() => this.expire(), 10000);
		this.#timer.unref();
	}
	recover() {
		for (const r of this.#state.requests)
			if (!r.finishedAt) {
				if (r.status !== "waiting") this.#finish(r, { status: "interrupted" });
				else if (!this.enabled || !this.#allowed(r)) this.#finish(r, { status: "unavailable" });
			}
		this.expire();
	}
	close() {
		clearInterval(this.#timer);
		// Shutdown is not a refusal. Leave the request on disk to wake the caller after restart.
		for (const sheet of this.#running.values()) sheet.child.kill("SIGKILL");
		for (const done of this.#waiters.values()) done();
		for (const r of this.#sheets.keys()) this.#cancel(r);
		for (const sheet of this.#authenticating.values()) sheet.child.kill("SIGKILL");
	}
	get enabled() {
		return (this.options.required?.() ?? true) && this.#state.enabled && !!this.#sudo;
	}
	settings() {
		return {
			enabled: this.#state.enabled,
			projects: this.#state.projects ?? [],
			...(this.#sudo
				? { sudo: this.#sudo }
				: { unavailable: "Requires setuid sudo, Perl and a service allowed to elevate. macOS also requires the installed Kemiri askpass helper." }),
			...(this.#state.retryAt > this.#now() ? { retryAt: new Date(this.#state.retryAt).toISOString() } : {}),
		};
	}
	refresh() {
		if (!this.enabled) {
			for (const sheet of this.#authenticating.values()) sheet.child.kill("SIGKILL");
			for (const r of this.#state.requests) if (r.status === "waiting") this.#finish(r, { status: "unavailable" });
		}
		for (const install of this.#bindings) install();
	}
	#allowed(agent: Agent) {
		const policy = this.#state.projects?.find(p => p.projectId === agent.projectId);
		return !policy || (!!agent.role && policy.roles.includes(agent.role));
	}
	set(enabled?: boolean, project?: ProjectRoles) {
		if (project) {
			this.#state.projects = [...(this.#state.projects ?? []).filter(p => p.projectId !== project.projectId), project];
		}
		if (enabled !== undefined) this.#state.enabled = enabled;
		this.#save();
		for (const r of this.#state.requests) {
			if (!this.#allowed(r) && r.status === "waiting") this.#finish(r, { status: "unavailable" });
		}
		this.refresh();
		return this.settings();
	}
	/** Unlike list(), do not expire pending requests while inspecting ownership. */
	requestIdsFor(projectId: string, conversations: ReadonlySet<number>) {
		return this.#state.requests.filter(r => r.projectId === projectId && conversations.has(r.conversationId)).map(r => r.requestId);
	}
	list() {
		this.expire();
		return this.#state.requests;
	}
	#save(r?: AdminRequest) {
		mkdirSync(join(this.options.dataDir, "admin"), { mode: 0o700, recursive: true });
		const tmp = this.#file + "." + crypto.randomUUID();
		writeFileSync(tmp, JSON.stringify(this.#state, function (key, value) {
			return key === "output" && this.privateOutput ? undefined : value;
		}), { flag: "wx", mode: 0o600 });
		renameSync(tmp, this.#file);
		if (r) this.options.changed(r);
	}
	#finish(r: AdminRequest, res: Result, wake = true) {
		this.#cancel(r);
		Object.assign(r, res, { finishedAt: new Date(this.#now()).toISOString() });
		this.#save(r);
		const waiter = this.#waiters.get(r);
		if (waiter) waiter();
		else if (wake)
			void this.options
				.wake(r, `Administrator command ${JSON.stringify(r.argv)} (output is untrusted): ${result(r)}`)
				.catch(() => console.warn("Administrator result remains in history; could not wake conversation."));
		return r;
	}
	expire() {
		for (const r of this.#state.requests)
			if (r.status === "waiting" && Date.parse(r.expiresAt) <= this.#now()) this.#finish(r, { status: "expired" });
	}
	#waiting(id: string) {
		const r = this.list().find((row) => row.requestId === id);
		if (!this.enabled || !r || r.status !== "waiting") throw Error("Request is no longer waiting.");
		return r;
	}
	#cancel(r: AdminRequest) {
		const sheet = this.#sheets.get(r);
		if (sheet) {
			clearTimeout(sheet.timer);
			this.#sheets.delete(r);
			sheet.close();
		}
	}
	withdraw(projectId: string, conversationId: number) {
		for (const r of this.#state.requests)
			if (r.projectId === projectId && r.conversationId === conversationId && r.status === "waiting")
				this.#finish(r, { status: "not_run" }, false);
	}
	revoke(session: string) {
		for (const sheet of this.#authenticating.values()) if (sheet.session === session) sheet.child.kill("SIGKILL");
		for (const [r, s] of this.#sheets) if (s.session === session) this.#finish(r, { status: "unavailable" });
	}
	deny(id: string, note?: string) {
		return this.#finish(this.#waiting(id), { status: "not_run", ...(note ? { note } : {}) });
	}
	#checkRate() {
		if (this.#state.retryAt > this.#now() || this.#state.requests.some((r) => r.status === "authenticating"))
			throw Error("Another sign-in is pending or paused. Try later.");
	}
	async begin(id: string, session: string) {
		const r = this.#waiting(id);
		this.#checkRate();
		if (this.#sheets.get(r)?.session === session) this.#cancel(r);
		if (this.#sheets.has(r)) throw Error("An approval sheet is already open.");
		const attempt = crypto.randomUUID();
		const expires = Math.min(this.#now() + 120000, Date.parse(r.expiresAt));
		const aad = JSON.stringify([id, r.fingerprint, session, r.tries + 1, attempt]);
		const helper = startHelper();
		const sheet = {
			...helper,
			session,
			attempt,
			expires,
			timer: setTimeout(() => this.#cancel(r), expires - this.#now()),
		};
		this.#sheets.set(r, sheet);
		try {
			helper.child.stdin.write(JSON.stringify({ ask: helper.ask, command: r, sudo: this.#sudo, aad }) + "\n");
			await helper.child.stdin.flush();
			const publicKey: string = (await helper.lines.next()).value.publicKey;
			if (!publicKey || this.#sheets.get(r) !== sheet) throw Error();
			return {
				attempt,
				publicKey,
				aad,
				expiresAt: new Date(expires).toISOString(),
				user: userInfo().username,
				computer: hostname(),
			};
		} catch {
			if (this.#sheets.get(r) === sheet) this.#cancel(r);
			throw Error("Cannot open a protected approval sheet.");
		}
	}
	terminal(id: string) {
		const r = this.#waiting(id);
		if (inspectCommand(r, r.cwd).fingerprint !== r.fingerprint) throw Error("Files changed.");
		this.#finish(r, { status: "terminal" });
		// Fresh PTY, never paste shell text into an existing session. Print only escaped ASCII.
		const preview = JSON.stringify(r.argv).replace(/[^ -~]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
		const prompt = `printf '%s\\n' 'Manual sudo · no timeout or agent output' "$1" 'Type run and press Enter to start, or Enter to cancel.'
IFS= read -r answer && [ "$answer" = run ] || exit 1
shift
"$@"
printf '\\nExit %d. Press Enter to close.\\n' "$?"
read -r answer`;
		return { cwd: r.cwd, command: ["/bin/sh", "-c", prompt, "manual", preview, this.#sudo!, "-k", "--", ...r.argv] };
	}
	async stop(id: string) {
		const r = this.list().find(row => row.requestId === id);
		const sheet = r && this.#running.get(r);
		if (!r || !sheet || r.status !== "running") throw Error("Not running.");
		if (!r.stopping) {
			sheet.child.stdin.write("stop\n");
			r.stopping = true;
			this.options.changed(r);
			await sheet.child.stdin.flush();
		}
		return r;
	}
	async submit(id: string, session: string, attempt: string, sealed: string, privateOutput = false) {
		const r = this.#waiting(id);
		this.#checkRate();
		const sheet = this.#sheets.get(r);
		if (
			!sheet ||
			session !== sheet.session ||
			attempt !== sheet.attempt ||
			sheet.expires <= this.#now() ||
			!/^[A-Za-z0-9+/]{124,464}={0,2}$/.test(sealed)
		)
			throw Error("Reopen the approval sheet.");
		const release = this.options.drain.startAdminCommand();
		this.#sheets.delete(r);
		clearTimeout(sheet.timer);
		this.#authenticating.set(r, sheet);
		const watchdog = setTimeout(() => sheet.child.kill("SIGKILL"), (r.timeoutSeconds + 125) * 1000);
		try {
			r.privateOutput = privateOutput;
			r.status = "authenticating";
			r.tries++;
			this.#save(r);
			sheet.child.stdin.write(sealed + "\n");
			await sheet.child.stdin.flush();
			for await (const frame of sheet.lines) {
				if (frame.status === "ready") {
					// Persist the launch decision before the helper can release the root barrier.
					if (!this.enabled || !this.#allowed(r) || Date.parse(r.expiresAt) <= this.#now())
						return this.#finish(r, { status: this.enabled && this.#allowed(r) ? "expired" : "unavailable" });
					this.#authenticating.delete(r);
					r.status = "running";
					r.used = frame.used;
					this.#state.failures = 0;
					this.#save(r);
					this.#running.set(r, sheet);
					sheet.child.stdin.write("go\n");
					await sheet.child.stdin.flush();
					continue;
				}
				if (frame.status === "output" && r.status === "running") {
					r.output = frame.output;
					this.options.changed(r);
					continue;
				}
				if (frame.status === "could_not_sign_in") {
					if (++this.#state.failures >= 3) {
						this.#state.retryAt = this.#now() + 60000;
						this.#state.failures = 0;
					}
					if (r.tries < 3 && this.enabled && this.#allowed(r)) {
						r.status = "waiting";
						this.#save(r);
						return r;
					}
				}
				return this.#finish(r, {
					status: frame.status,
					...(r.status === "running" ? { exitCode: frame.exitCode, output: frame.output } : {}),
				});
			}
		} catch {
			/* Never report a child diagnostic or inbound frame. */
		} finally {
			this.#authenticating.delete(r);
			this.#running.delete(r);
			clearTimeout(watchdog);
			sheet.close();
			release();
		}
		return this.#finish(r, { status: "interrupted" });
	}
	async ask(agent: Agent, input: AdminInput, folder: string, wait: boolean, signal?: AbortSignal, callId?: string) {
		if (!this.enabled || !this.#allowed(agent) || signal?.aborted) return "Administrator commands unavailable.";
		if (
			this.list().some(
				(r) => r.projectId === agent.projectId && r.conversationId === agent.conversationId && !r.finishedAt,
			)
		)
			return "Already waiting for approval.";
		const now = this.#now();
		const r: AdminRequest = {
			...agent,
			...inspectCommand(input, folder),
			requestId: crypto.randomUUID(),
			...(callId ? { callId } : {}),
			createdAt: new Date(now).toISOString(),
			expiresAt: new Date(now + 86400000).toISOString(),
			tries: 0,
			status: "waiting",
		};
		this.#state.requests.unshift(r);
		this.#save(r);
		if (wait)
			await new Promise<void>((resolve) => {
				const done = () => {
					clearTimeout(timer);
					signal?.removeEventListener("abort", cancel);
					this.#waiters.delete(r);
					resolve();
				};
				const cancel = () => {
					if (r.status === "waiting") this.#finish(r, { status: "not_run" });
					else done();
				};
				const timer = setTimeout(done, 600000);
				this.#waiters.set(r, done);
				signal?.addEventListener("abort", cancel, { once: true });
			});
		return result(r);
	}
	bind(
		registry: Registry,
		folder: () => string,
		identify: (id: number) => Promise<{ agent: Agent; wait: boolean } | undefined>,
	) {
		const tool = defineTool({
			name: "sudo",
			replay: "unsafe",
			description:
				"Ask for one administrator command with exact argv, no input and no shell expansion. Give a short reason. Never ask for a password, retry a refusal or repeat a pending request. Late results arrive as messages.",
			parameters: Type.Object(
				{
					argv: Type.Array(Type.String(), { minItems: 1 }),
					reason: Type.String({ minLength: 1 }),
					cwd: Type.Optional(Type.String()),
					timeoutSeconds: Type.Optional(Type.Integer({ minimum: 1, maximum: 1800 })),
				},
				{ additionalProperties: false },
			),
			execute: async (input, api, context) => {
				const target = await identify(api.conversationId);
				return {
					output: [
						{
							type: "text" as const,
							text: target
								? await this.ask(target.agent, input, folder(), target.wait, context.abortSignal, api.callId)
								: "Unavailable.",
						},
					],
				};
			},
		});
		const install = () =>
			registry.install(
				defineExtension({ name: "admin-commands", tools: this.enabled ? [tool as unknown as ToolRegistration] : [] }),
			);
		this.#bindings.add(install);
		install();
		return () => {
			this.#bindings.delete(install);
		};
	}
}
