import { browserOverrides } from "./browser-overrides.ts";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, lstat, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, basename, relative, isAbsolute } from "node:path";
import { AgentBrowserInstaller } from "./agent-browser-install.ts";
import { findBrowserExecutable } from "./agent-browser.ts";
import { type BrowserGraphics, browserGraphics, graphicsFlags, onlyWithCard } from "./browser-graphics.ts";
import { childEnvironment } from "./child-environment.ts";
import { writeFileAtomic, writeJsonFile } from "./fs-json.ts";
import { serverSettings } from "./server-settings.ts";

export type UnsavedProof = { directory: string; names: string[]; total: number };
/** Bounded, quoted names keep file names from injecting lines into steering or reports. */
export function unsavedProofList(proof: UnsavedProof): string {
	return proof.names.map(name => JSON.stringify(name)).join(", ") + (proof.total > proof.names.length ? `, and ${proof.total - proof.names.length} more` : "");
}

export type WorkerBrowserAvailability = { binary: string; chromium: string } | string;
/** `card`: the graphics card this worker's browser draws on for its whole life; absent means the processor. */
export type WorkerBrowser = { directory: string; launcher: string; session: string; proof: string; socket: string; allowedDomains: string; card?: string };
const quote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;
const siteGuidance = "For public sites use browser_* tools if available, or url-to-markdown for reading. Report sites you need but cannot reach; do not start another browser.";
function drawsOn(browser: WorkerBrowser): string {
	if (process.platform !== "linux") return "";
	return `It draws 3D on ${browser.card ? `the graphics card ${browser.card}` : "the processor"}; take before and after pictures of a task on the same one, and retake a picture made on the other. `;
}
export function workerBrowserInstructions(browser: WorkerBrowser | string): string {
	if (typeof browser === "string") return `Browser unavailable: ${browser}`;
	return `Local browser: use ${browser.launcher} as ab for UI checks and proof on pages you serve here. Session: ${browser.session}. Proof folder: ${browser.proof}. Local by design: ${browser.allowedDomains}. ${drawsOn(browser)}${siteGuidance} Never use a real profile or auto-connect. The harness closes this browser when the worker ends; proof stays until forget.`;
}
/** On Linux a small script in the worker's own folder, so that an agent's browser flags cannot choose a graphics card. */
function workerBrowserExecutable(chromium: string, browser: WorkerBrowser): string {
	return process.platform === "linux" ? join(browser.directory, "chromium") : chromium;
}
function chromiumOnGraphics(chromium: string, browser: WorkerBrowser): string {
	const command = browser.card ? onlyWithCard(browser.card, [chromium]) : [chromium];
	// The desktop's own screen would hand the browser an open handle to the desktop's graphics card.
	const desktop = childEnvironment().DISPLAY;
	return `#!/bin/sh\nunset WAYLAND_DISPLAY\n${desktop ? `if [ "$DISPLAY" = ${quote(desktop)} ]; then unset DISPLAY; fi\n` : ""}exec ${command.map(quote).join(" ")} "$@" ${graphicsFlags(browser).join(" ")}\n`;
}
async function writeLauncher(binary: string, chromium: string, browser: WorkerBrowser, notice?: string): Promise<void> {
	if (process.platform === "linux") await writeFileAtomic(workerBrowserExecutable(chromium, browser), chromiumOnGraphics(chromium, browser), 0o700);
	await writeFileAtomic(browser.launcher, workerBrowserLauncher(binary, chromium, browser, notice), 0o700);
}
export function workerBrowserLauncher(binary: string, chromium: string, browser: WorkerBrowser, notice?: string): string {
	return `#!/bin/sh\n# Local UI checks and proof only. Domain not allowed? Wrong browser for that site.\n# ${siteGuidance}\n${Object.entries({ HOME: join(browser.directory, "home"), AGENT_BROWSER_SESSION: browser.session,
		AGENT_BROWSER_SOCKET_DIR: browser.socket, AGENT_BROWSER_EXECUTABLE_PATH: workerBrowserExecutable(chromium, browser),
		AGENT_BROWSER_NO_VERSION_CHECK: "1", AGENT_BROWSER_ALLOWED_DOMAINS: browser.allowedDomains,
		TMPDIR: join(browser.directory, "tmp"), BROWSER_PROOF_DIR: browser.proof }).map(([key, value]) => `export ${key}=${quote(value)}`).join("\n")}\n${notice ? `printf '%s\\n' ${quote(notice)} >&2\n` : ""}exec ${quote(binary)} "$@"\n`;
}

type OwnedProcess = { pid: number; parent: number; identity: string; command: string; environment: string };
async function processList(): Promise<OwnedProcess[]> {
	if (process.platform === "linux") {
		const processes = await Promise.all((await readdir("/proc")).filter(name => /^\d+$/.test(name)).map(async name => {
			try {
				const [stat, command, environment] = await Promise.all([readFile(`/proc/${name}/stat`, "utf8"), readFile(`/proc/${name}/cmdline`, "utf8"), readFile(`/proc/${name}/environ`, "utf8")]);
				const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
				return { pid: Number(name), parent: Number(fields[1]), identity: fields[19]!, command: command.replace(/\0/g, " "), environment };
			} catch { return undefined; }
		}));
		return processes.filter((entry): entry is OwnedProcess => entry !== undefined);
	}
	// macOS has no /proc. lstart guards PID reuse; eww retains inherited session environment.
	const ps = Bun.spawn(["ps", "eww", "-axo", "pid=,ppid=,lstart=,command="], { env: childEnvironment(), stdout: "pipe", stderr: "ignore" });
	const timer = setTimeout(() => ps.kill("SIGKILL"), 1500);
	try {
		return (await new Response(ps.stdout).text()).split("\n").flatMap(line => {
			const match = line.match(/^\s*(\d+)\s+(\d+)\s+(.{24})\s+(.*)$/);
			return match ? [{ pid: Number(match[1]), parent: Number(match[2]), identity: match[3]!, command: match[4]!, environment: match[4]!.replace(/ /g, "\0") + "\0" }] : [];
		});
	} finally { clearTimeout(timer); }
}
function sessionOwned(entry: OwnedProcess, browser: WorkerBrowser): boolean {
	return (entry.environment.includes(`AGENT_BROWSER_SOCKET_DIR=${browser.socket}\0`) &&
		entry.environment.includes(`HOME=${join(browser.directory, "home")}\0`)) ||
		new RegExp(`(?:^| )--user-data-dir(?:=| )${join(browser.directory, "tmp", "agent-browser-chrome-").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^ ]+(?: |$)`).test(entry.command);
}

/** Captures daemon descendants BEFORE close; environment ownership finds reparented Chromium after crashes. */
export async function closeWorkerBrowser(browser: WorkerBrowser): Promise<void> {
	const before = await processList();
	let daemonPid = 0;
	try { daemonPid = Number((await readFile(join(browser.socket, `${browser.session}.pid`), "utf8")).trim()); } catch { /* No daemon yet. */ }
	// Prioritize the known daemon, but a pid file alone never authorizes a signal.
	const roots = before.filter(entry => sessionOwned(entry, browser));
	roots.sort((left, right) => Number(right.pid === daemonPid) - Number(left.pid === daemonPid));
	const owned = new Map(roots.map(entry => [entry.pid, entry]));
	for (const parent of roots) for (const entry of before) {
		if (entry.parent === parent.pid && !owned.has(entry.pid)) { owned.set(entry.pid, entry); roots.push(entry); }
	}
	// Don't run close on an unused session: the CLI may start a daemon just to answer it.
	if (owned.size === 0) return;
	const close = Bun.spawn([browser.launcher, "close"], { env: childEnvironment(), stdout: "ignore", stderr: "ignore" });
	const timer = setTimeout(() => close.kill("SIGKILL"), 1500);
	try { await close.exited; } finally { clearTimeout(timer); }
	for (const entry of await processList()) if (sessionOwned(entry, browser)) owned.set(entry.pid, entry);
	for (const signal of ["SIGTERM", "SIGKILL"] as const) {
		for (const current of await processList()) {
			const original = owned.get(current.pid);
			if (original && original.identity === current.identity && current.pid !== process.pid) {
				try { process.kill(current.pid, signal); } catch { /* Already gone. */ }
			}
		}
	}
}

type WorkerBrowserInstaller = Pick<AgentBrowserInstaller, "ensure"> & Partial<Pick<AgentBrowserInstaller, "findInstalled">>;

const ownerFile = "kemiri-browser-owner.json";

// A shared temp directory can contain other installs and retained proof. Missing or
// unreadable metadata is not evidence that a launcher is abandoned.
export async function sweepOrphanLaunchers(temp: string, log: (message: string) => void): Promise<void> {
	for (const name of await readdir(temp)) {
		if (!/^kab-[A-Za-z0-9]{6}$/.test(name)) continue;
		const directory = join(temp, name);
		try {
			const info = await lstat(directory);
			if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077)) continue;
			const marker = join(directory, ownerFile);
			if (!(await lstat(marker)).isFile()) continue;
			const { dataDir, pid } = JSON.parse(await readFile(marker, "utf8"));
			if (typeof dataDir !== "string" || !isAbsolute(dataDir) || !Number.isSafeInteger(pid) || pid <= 0) continue;
			try { await lstat(dataDir); continue; }
			catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") continue; }
			// Even a temporarily missing data mount must not cost a running worker its proof.
			try { process.kill(pid, 0); continue; }
			catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") continue; }
			await rm(directory, { recursive: true, force: true });
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") log(`agent-browser orphan cleanup: ${error}`);
		}
	}
}

export class WorkerBrowserService {
	readonly ready: Promise<void>;
	readonly #installer: WorkerBrowserInstaller;
	readonly #closing = new Map<string, Promise<void>>();
	readonly #proofWrites = new Map<string, Promise<void>>();
	readonly #resumed = new Map<string, Promise<void>>();
	readonly #root: string;
	#verified: Exclude<WorkerBrowserAvailability, string> | undefined;
	#graphics: BrowserGraphics | undefined;
	#ensuring: Promise<WorkerBrowserAvailability> | undefined;
	readonly #preparing = new Map<string, Promise<{ browser: WorkerBrowser | string; key: string }>>();
	readonly #creationKeys = new Map<string, string>();
	constructor(readonly options: { dataDir: string; log: (message: string) => void; installer?: WorkerBrowserInstaller;
		findBrowser?: () => string | null; command?: () => string | undefined; allowedDomains?: string }) {
		this.#installer = options.installer ?? new AgentBrowserInstaller({ dataDir: options.dataDir });
		this.#root = join(options.dataDir, "tools", "browser-workers");
		this.ready = Promise.all([
			this.#sweep().catch(error => options.log(`agent-browser startup cleanup: ${error}`)),
			this.#discoverInstalledBrowser().catch(error => options.log(`agent-browser startup discovery: ${error}`)),
		]).then(() => undefined);
	}
	/** Read the backend's verified availability without a filesystem probe or install. */
	readonly availableCommand = (): string | null => this.#verified?.binary ?? null;
	#findChromium(): string | null { return (this.options.findBrowser ?? findBrowserExecutable)(); }
	#commandOverride(): string | undefined {
		return (this.options.command ?? (() => serverSettings.KEMIRI_AGENT_BROWSER_COMMAND))()?.trim();
	}
	#resolveOverride(command: string): string | null { return Bun.which(command, { PATH: childEnvironment().PATH ?? "" }); }
	async #discoverInstalledBrowser(): Promise<void> {
		const chromium = this.#findChromium();
		if (!chromium) return;
		const override = this.#commandOverride();
		const binary = override ? this.#resolveOverride(override) : await this.#installer.findInstalled?.();
		if (binary) this.#verified = { binary, chromium };
	}
	#key(projectId: string, conversationId: number | string): string { return createHash("sha256").update(JSON.stringify([projectId, conversationId])).digest("hex"); }
	async #recordOwner(directory: string): Promise<void> {
		await writeJsonFile(join(directory, ownerFile), { dataDir: await realpath(this.options.dataDir), pid: process.pid }, 0o600);
	}
	async #read(key: string, pruneMissing = false): Promise<WorkerBrowser | undefined> {
		try {
			const browser: WorkerBrowser = JSON.parse(await readFile(join(this.#root, `${key}.json`), "utf8"));
			// The private index may outlive temp files; never follow a foreign replacement at startup.
			if (dirname(browser.directory) !== tmpdir() || !basename(browser.directory).startsWith("kab-") ||
				browser.launcher !== join(browser.directory, "agent-browser") || browser.socket !== join(browser.directory, "s") ||
				browser.proof !== join(browser.directory, "proof")) return undefined;
			const info = await lstat(browser.directory).catch(async error => {
				if (pruneMissing && error.code === "ENOENT") await rm(join(this.#root, `${key}.json`), { force: true });
				throw error;
			});
			if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid?.()) return undefined;
			return browser;
		} catch { return undefined; }
	}
	async sweep(): Promise<void> { await this.ready; await this.#sweep(); }
	async forgetAll(): Promise<void> { await this.ready; await this.#sweep(true); }
	async #sweep(forget = false): Promise<void> {
		await mkdir(this.#root, { recursive: true, mode: 0o700 });
		for (const name of await readdir(this.#root)) if (/^[a-f0-9]{64}\.json$/.test(name)) await this.#cleanup(name.slice(0, -5), forget, true);
	}
	/** Call outside durable commits. Success is verified once per backend process; later spawns retry failures. */
	ensureReady(): Promise<WorkerBrowserAvailability> {
		if (this.#verified && this.#graphics) return Promise.resolve(this.#verified);
		if (!this.#ensuring) this.#ensuring = this.#ensureReady().then(async ready => {
			// Not part of startup discovery: a chosen card is tried by drawing on it, which takes a few seconds.
			if (typeof ready !== "string") this.#graphics = await browserGraphics(ready.chromium, this.options.log);
			return ready;
		}).finally(() => { this.#ensuring = undefined; });
		return this.#ensuring;
	}
	async #ensureReady(): Promise<WorkerBrowserAvailability> {
		await this.ready;
		if (this.#verified) return this.#verified;
		const chromium = this.#findChromium();
		if (!chromium) return "no Chromium or Chrome found; install one or set KEMIRI_BROWSER_EXECUTABLE.";
		try {
			const override = this.#commandOverride();
			const binary = override ? this.#resolveOverride(override) : await this.#installer.ensure();
			if (!binary) throw new Error("KEMIRI_AGENT_BROWSER_COMMAND is not executable");
			return this.#verified = { binary, chromium };
		} catch (error) { return this.#setupFailure(error); }
	}
	#setupFailure(error: unknown): string {
		const reason = `agent-browser setup failed: ${error instanceof Error ? error.message : error}`;
		this.options.log(reason);
		return reason;
	}
	/** Only settled readiness and quick local files here: never await discovery, installation, hashing or a sweep. */
	async prepare(projectId: string, conversationId: number, availability: WorkerBrowserAvailability, creationId: string = String(conversationId)): Promise<WorkerBrowser | string> {
		if (typeof availability === "string") return availability;
		const key = this.#key(projectId, conversationId);
		// A commit retry can allocate a different conversation ID. Reuse the spawn call's directory and rebind its index.
		const creationKey = this.#key(projectId, creationId);
		const pending = this.#preparing.get(creationKey);
		const preparation = (async () => {
			const previous = await pending;
			if (previous && typeof previous.browser !== "string" && await this.#read(previous.key)) {
				if (previous.key !== key) {
					await writeJsonFile(join(this.#root, `${key}.json`), previous.browser, 0o600);
					await rm(join(this.#root, `${previous.key}.json`), { force: true });
					this.#resumed.delete(previous.key);
					this.#creationKeys.delete(previous.key);
				}
				this.#resumed.set(key, Promise.resolve());
				this.#creationKeys.set(key, creationKey);
				return { browser: previous.browser, key };
			}
			const browser = await this.#prepare(key, availability);
			if (typeof browser !== "string") this.#creationKeys.set(key, creationKey);
			return { browser, key };
		})().catch(error => ({ browser: this.#setupFailure(error), key }));
		this.#preparing.set(creationKey, preparation);
		return (await preparation).browser;
	}
	async #prepare(key: string, { binary, chromium }: Exclude<WorkerBrowserAvailability, string>): Promise<WorkerBrowser | string> {
		try {
			const existing = await this.#read(key);
			if (existing) return existing;
			const directory = await mkdtemp(join(tmpdir(), "kab-"));
			const browser: WorkerBrowser = { directory, launcher: join(directory, "agent-browser"), session: `w-${key.slice(0, 16)}`,
				socket: join(directory, "s"), proof: join(directory, "proof"),
				allowedDomains: this.options.allowedDomains ?? (serverSettings.KEMIRI_BROWSER_ALLOWED_DOMAINS?.trim() || "localhost,127.0.0.1,[::1],::1"),
				...(this.#graphics?.card ? { card: this.#graphics.card } : {}) };
			try {
				await this.#recordOwner(directory);
				for (const name of ["home", "s", "proof", "tmp"]) await mkdir(join(directory, name), { mode: 0o700 });
				await writeLauncher(binary, chromium, browser);
				await writeJsonFile(join(this.#root, `${key}.json`), browser, 0o600);
			} catch (error) { await rm(directory, { recursive: true, force: true }); throw error; }
			this.#resumed.set(key, Promise.resolve());
			return browser;
		} catch (error) { return this.#setupFailure(error); }
	}
	async wait(projectId: string, conversationId: number): Promise<void> {
		const key = this.#key(projectId, conversationId);
		await this.ready;
		await this.#closing.get(key);
		// A resumed durable worker keeps its launcher path/instructions, but not an obsolete release's binary.
		let resumed = this.#resumed.get(key);
		if (!resumed) {
			resumed = this.#resume(key);
			this.#resumed.set(key, resumed);
		}
		await resumed;
	}
	async #resume(key: string): Promise<void> {
		const browser = await this.#read(key);
		if (!browser) return;
		const availability = await this.ensureReady(); // Called from run boundaries, never from a durable commit.
		if (typeof availability === "string") {
			const reason = workerBrowserInstructions(availability);
			this.options.log(`agent-browser resume: ${reason}`);
			// Fail closed rather than running the preceding release's pin. Retry at a later spawn/restart, not each prompt.
			await writeFileAtomic(browser.launcher, `#!/bin/sh\nprintf '%s\\n' ${quote(reason)} >&2\nexit 1\n`, 0o700).catch(() => undefined);
		} else {
			// A worker keeps what it started with, so its pictures stay comparable. Only a card that is no longer chosen or
			// no longer draws moves it to the processor, for good, and its launcher says so.
			let notice: string | undefined;
			if (browser.card && browser.card !== this.#graphics?.card) {
				notice = `This browser drew 3D on the graphics card ${browser.card} before. It now draws on the processor. Take earlier pictures again before you compare.`;
				this.options.log(`agent-browser resume: ${browser.session} no longer has the graphics card ${browser.card} and draws on the processor`);
				delete browser.card;
				await writeJsonFile(join(this.#root, `${key}.json`), browser, 0o600).catch(error => this.options.log(`agent-browser resume: ${error}`));
			}
			await writeLauncher(availability.binary, availability.chromium, browser, notice)
				.catch(error => this.options.log(`agent-browser resume: ${error}`));
		}
	}
	/** What the command changes about the worker's browser, and the launcher it should use. */
	async overrides(projectId: string, conversationId: number, command: string): Promise<{ settings: string[]; launcher: string } | undefined> {
		if (!/agent-browser|AGENT_BROWSER_|BROWSER_PROOF_DIR|--(?:allowed-domains|session|profile|executable-path|auto-connect|cdp)/.test(command)
			&& !(this.#verified && command.includes(this.#verified.binary))) return undefined;
		const browser = await this.#read(this.#key(projectId, conversationId));
		if (!browser) return undefined;
		const available = this.#verified && { ...this.#verified, chromium: workerBrowserExecutable(this.#verified.chromium, browser) };
		const settings = browserOverrides(command, browser, available);
		return settings.length ? { settings, launcher: browser.launcher } : undefined;
	}
	/** A scoped artifact root, not the rest of the browser's private directory. */
	async proofDirectory(projectId: string, conversationId: number): Promise<string | undefined> {
		const browser = await this.#read(this.#key(projectId, conversationId));
		if (browser) return join(await realpath(browser.directory), "proof");
	}
	/** Save real-path receipts separately from retained artifact versions, so deletion/pruning cannot undo a save. */
	async recordSavedProof(projectId: string, conversationId: number, source: string): Promise<void> {
		const key = this.#key(projectId, conversationId);
		const write = (this.#proofWrites.get(key) ?? Promise.resolve()).catch(() => {}).then(async () => {
			const browser = await this.#read(key);
			if (!browser) return;
			const [directory, path] = await Promise.all([realpath(browser.proof), realpath(source)]);
			const name = relative(directory, path);
			if (!name || name === ".." || name.startsWith("../") || isAbsolute(name)) return;
			const receipt = join(browser.directory, "saved-proof.json");
			const saved = await this.#savedProof(browser);
			saved.add(path);
			await writeJsonFile(receipt, [...saved], 0o600);
		});
		this.#proofWrites.set(key, write);
		try { await write; } finally { if (this.#proofWrites.get(key) === write) this.#proofWrites.delete(key); }
	}
	async #savedProof(browser: WorkerBrowser): Promise<Set<string>> {
		try { return new Set(JSON.parse(await readFile(join(browser.directory, "saved-proof.json"), "utf8")) as string[]); }
		catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Set(); throw error; }
	}
	/** Read only: never follow symlinks or save proof automatically. Missing folders are ordinary. */
	async unsavedProof(projectId: string, conversationId: number): Promise<UnsavedProof | undefined> {
		const key = this.#key(projectId, conversationId);
		await this.#proofWrites.get(key);
		const browser = await this.#read(key);
		if (!browser) return undefined;
		try {
			const info = await lstat(browser.proof);
			if (!info.isDirectory() || info.isSymbolicLink()) return undefined;
			const directory = await realpath(browser.proof);
			const saved = await this.#savedProof(browser);
			const names: string[] = [];
			let total = 0;
			const walk = async (folder: string) => {
				const entries = await readdir(folder, { withFileTypes: true });
				entries.sort((a, b) => a.name.localeCompare(b.name));
				for (const entry of entries) {
					if (entry.name.startsWith(".")) continue;
					const path = join(folder, entry.name);
					if (entry.isDirectory() && !["tmp", "temp", "scratch"].includes(entry.name)) await walk(path);
					else if (entry.isFile() && !saved.has(await realpath(path))) {
						total++;
						if (names.length < 20) names.push(relative(directory, path));
					}
				}
			};
			await walk(directory);
			return total === 0 ? undefined : { directory, names, total };
		} catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
	}
	cleanup(projectId: string, conversationId: number, forget = false): Promise<void> {
		return this.#cleanup(this.#key(projectId, conversationId), forget);
	}
	/** The index holds hashes of project and conversation, so find this project's by trying its conversation numbers. */
	async forgetProject(projectId: string, lastConversationId: number): Promise<void> {
		await this.ready;
		const keys = new Set((await readdir(this.#root).catch(() => [])).flatMap(name => /^[a-f0-9]{64}\.json$/.test(name) ? [name.slice(0, -5)] : []));
		for (let id = 0; id <= lastConversationId && keys.size; id++) {
			if (id % 1_000 === 999) await Bun.sleep(1);
			const key = this.#key(projectId, id);
			if (keys.delete(key)) await this.#cleanup(key, true);
		}
	}
	#cleanup(key: string, forget: boolean, sweep = false): Promise<void> {
		const pending = this.#closing.get(key) ?? Promise.resolve();
		const cleanup = pending.then(async () => {
			const browser = await this.#read(key, sweep);
			if (browser) {
				if (sweep && !forget) await this.#recordOwner(browser.directory);
				let timer: ReturnType<typeof setTimeout> | undefined;
				try {
					await Promise.race([closeWorkerBrowser(browser), new Promise<never>((_, reject) => {
						timer = setTimeout(() => reject(new Error("worker browser cleanup timed out (6s); retained directory for retry")), 6000);
					})]);
				} finally { clearTimeout(timer); }
				await rm(join(browser.directory, "tmp"), { recursive: true, force: true });
				await mkdir(join(browser.directory, "tmp"), { mode: 0o700 });
				if (forget) await rm(browser.directory, { recursive: true, force: true });
			}
			if (forget) {
				await rm(join(this.#root, `${key}.json`), { force: true });
				this.#resumed.delete(key);
				const creationKey = this.#creationKeys.get(key);
				if (creationKey !== undefined) {
					this.#creationKeys.delete(key);
					this.#preparing.delete(creationKey);
				}
			}
		}).catch(error => this.options.log(`agent-browser cleanup: ${error}`));
		this.#closing.set(key, cleanup);
		void cleanup.finally(() => { if (this.#closing.get(key) === cleanup) this.#closing.delete(key); });
		return cleanup;
	}
}
