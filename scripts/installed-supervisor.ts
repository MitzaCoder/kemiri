import { existsSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { SelfUpdateState } from "../packages/protocol/src/server-status.ts";
import { childEnvironment } from "../packages/server/src/child-environment.ts";
import { readSelfUpdate, writeSelfUpdate } from "../packages/server/src/self-update.ts";

export type Installation = { root: string; config: string; data: string; launcher: string; version: string; channel?: "pilot" | "stable"; release?: string };
export function atomicLink(root: string, name: string, target: string): void {
	const temporary = join(root, `.${name}-${process.pid}`);
	rmSync(temporary, { force: true }); symlinkSync(target, temporary); renameSync(temporary, join(root, name));
}
export function atomicInstallation(installation: Installation): void {
	const path = join(installation.root, ".aiki-install.json");
	const temporary = `${path}.incoming-${process.pid}`;
	writeFileSync(temporary, JSON.stringify(installation, null, 2), { mode: 0o600 }); renameSync(temporary, path);
}
function selectCurrentRelease(installation: Installation, selected: string): void {
	const version = readFileSync(join(selected, ".ready"), "utf8").trim();
	atomicLink(installation.root, "current", selected);
	installation.version = version;
	if (basename(selected) === version) delete installation.release;
	else installation.release = basename(selected);
	atomicInstallation(installation);
}

/** Restore both links, including an installation which had no rollback target. */
export function selectRetainedRelease(installation: Installation, selected: string, previous?: string): void {
	selectCurrentRelease(installation, selected);
	if (previous) atomicLink(installation.root, "previous", previous);
	else rmSync(join(installation.root, "previous"), { force: true });
}

export function collectUnusedReleases(root: string): void {
	// Compare physical paths on both sides, even if an ancestor of root is a symlink.
	const releases = realpathSync(join(root, "releases"));
	const keep = new Set([realpathSync(join(root, "current"))]);
	if (existsSync(join(root, "previous"))) keep.add(realpathSync(join(root, "previous")));
	for (const name of readdirSync(releases)) {
		const release = join(releases, name);
		if (!keep.has(release) && existsSync(join(release, ".ready"))) rmSync(release, { recursive: true, force: true });
	}
}

export type SelfUpdateOutcome = "completed" | "interrupted";

type Transaction = {
	state: SelfUpdateState;
	publish: (state: SelfUpdateState) => void;
	stop: () => Promise<void>;
	activate: () => Promise<void>;
	start: () => void;
	health: () => Promise<boolean>;
	rollback: () => Promise<void>;
	isStopping?: () => boolean;
};
/** Restart boundary is injected so health/activation failures can be tested without touching a service. */
export async function applySelfUpdate(transaction: Transaction): Promise<SelfUpdateOutcome> {
	const { state, publish } = transaction;
	const stopping = () => transaction.isStopping?.() ?? false;
	try {
		await transaction.stop();
		if (stopping()) return "interrupted";
		await transaction.activate();
		if (stopping()) return "interrupted";
		publish({ ...state, phase: "checking", message: "Checking the new release…" });
		if (stopping()) return "interrupted";
		transaction.start();
		const healthy = await transaction.health();
		if (healthy) {
			publish({ ...state, phase: "succeeded", agents: 0, message: `Updated to ${state.toVersion}` });
			return "completed";
		}
		if (stopping()) {
			await transaction.stop();
			return "interrupted";
		}
		throw new Error("New release did not pass its owner-socket health check within 30 seconds");
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		await transaction.stop();
		try {
			await transaction.rollback();
			if (stopping()) {
				publish({ ...state, phase: "rolled_back", message: `Update failed, rolled back: ${reason}` });
				return "completed";
			}
			transaction.start();
			const healthy = await transaction.health();
			if (healthy || stopping()) {
				if (!healthy) await transaction.stop();
				publish({ ...state, phase: "rolled_back", message: `Update failed, rolled back: ${reason}` });
				return "completed";
			}
			publish({ ...state, phase: "failed", message: `Rollback selected the old release but it is not healthy: ${reason}` });
			return "completed";
		} catch (rollbackError) {
			publish({ ...state, phase: "failed", message: `Update and rollback failed: ${reason}; ${String(rollbackError)}` });
			return "completed";
		}
	}
}

type RecoveryJournal = {
	installation: Installation;
	selected: string;
	previous?: string;
	candidate: string;
	state: SelfUpdateState;
	resume?: boolean;
	resumed?: boolean;
};

function writeRecovery(path: string, recovery: RecoveryJournal): void {
	const temporary = `${path}.incoming-${process.pid}`;
	writeFileSync(temporary, JSON.stringify(recovery), { mode: 0o600 });
	renameSync(temporary, path);
}

function validCandidateRelease(candidate: string, version: string): boolean {
	try {
		return /^v?[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$/.test(version) &&
			readFileSync(join(candidate, ".ready"), "utf8").trim() === version;
	} catch {
		return false;
	}
}

export type PidFileState =
	| { state: "missing" }
	| { state: "invalid"; raw: string }
	| { state: "dead"; pid: number }
	| { state: "alive"; pid: number };

export function inspectPidFile(path: string): PidFileState {
	if (!existsSync(path)) return { state: "missing" };
	const raw = readFileSync(path, "utf8").trim();
	const pid = Number(raw);
	if (!Number.isSafeInteger(pid) || pid < 1) return { state: "invalid", raw };
	try {
		process.kill(pid, 0);
		return { state: "alive", pid };
	} catch (error) {
		// EPERM means a process owned by another user has this PID; never treat it as dead.
		if ((error as NodeJS.ErrnoException).code === "EPERM") return { state: "alive", pid };
		return { state: "dead", pid };
	}
}

export async function probeServerHealth(
	dataDir: string,
	options: { expectedVersion?: string; timeoutMs?: number } = {},
): Promise<boolean> {
	const timeoutMs = options.timeoutMs ?? 2_000;
	try {
		const response = await fetch("http://localhost/", {
			unix: join(dataDir, "auth.sock"),
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ args: ["health-check", JSON.stringify({ type: "server.status", id: "supervisor-health" })] }),
			signal: AbortSignal.timeout(timeoutMs),
		});
		const answer = await response.json() as { answer?: { type?: string; status?: { updates?: { installedVersion?: string } } } };
		if (!response.ok || answer.answer?.type !== "server.status") return false;
		if (options.expectedVersion !== undefined) {
			return answer.answer.status?.updates?.installedVersion === options.expectedVersion;
		}
		return true;
	} catch {
		return false;
	}
}

export async function inspectInstallationStatus(installation: Installation): Promise<{
	supervisor: PidFileState;
	server: PidFileState;
	healthy: boolean;
}> {
	const supervisor = inspectPidFile(join(installation.root, "supervisor.pid"));
	const server = inspectPidFile(join(installation.root, "server.pid"));
	const healthy = await probeServerHealth(installation.data, { timeoutMs: 2_000 });
	return { supervisor, server, healthy };
}

export type ProcessInfo = {
	argv?: readonly string[];
	command?: string;
	env?: Readonly<Record<string, string>>;
};

function readProcessInfo(pid: number): ProcessInfo | undefined {
	if (process.platform === "linux") {
		try {
			const raw = readFileSync(`/proc/${pid}/cmdline`, "utf8");
			const argv = raw.split("\0").slice(0, -1);
			if (argv.length === 0) return undefined;
			let env: Record<string, string> | undefined;
			try {
				const rawEnv = readFileSync(`/proc/${pid}/environ`, "utf8");
				for (const entry of rawEnv.split("\0")) {
					const setting = /^(KEMIRI_INSTALL_DIR|AIKI_INSTALL_DIR|KEMIRI_UPDATE_CHILD|AIKI_UPDATE_CHILD)=(.*)$/.exec(entry);
					if (setting) (env ??= {})[setting[1]!] = setting[2]!;
				}
			} catch { /* Ignore unreadable environ (e.g. different user or permissions). */ }
			return { argv, env };
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (code === "ENOENT" || code === "ESRCH") return undefined;
			/* Fall through to ps only if /proc is unavailable. */
		}
	}
	try {
		const result = Bun.spawnSync(["ps", "-ww", "-p", String(pid), "-o", "command="], { env: childEnvironment(), stdout: "pipe", stderr: "ignore" });
		if (result.exitCode !== 0) return undefined;
		const text = new TextDecoder().decode(result.stdout).trim();
		return text.length > 0 ? { command: text } : undefined;
	} catch {
		return undefined;
	}
}

function canonicalPaths(path: string): string[] {
	const paths = [path];
	try {
		const resolved = realpathSync(path);
		if (resolved !== path) paths.push(resolved);
	} catch { /* Path may not exist yet or be unreadable. */ }
	return paths.filter(entry => entry.length > 0);
}

/** Only exact installed start commands qualify. Linux additionally exposes the role in the launcher environment. */
export function looksLikeKemiriProcess(
	info: ProcessInfo | string | undefined,
	installation: Installation,
	role?: "supervisor" | "server",
): boolean {
	if (!info) return false;
	const { argv, command, env }: ProcessInfo = typeof info === "string" ? { command: info } : info;
	const roots = canonicalPaths(installation.root);
	if (argv && role) {
		const root = env?.KEMIRI_INSTALL_DIR || env?.AIKI_INSTALL_DIR;
		if (!root || !canonicalPaths(root).some(path => roots.includes(path))) return false;
		const isServer = (env?.KEMIRI_UPDATE_CHILD ?? env?.AIKI_UPDATE_CHILD) === "1";
		if (isServer !== (role === "server")) return false;
	}

	// Keep /proc argument boundaries. ps only supplies a string, so match whole paths including spaces.
	const separator = argv ? "\0" : " ";
	const line = argv?.join(separator) ?? command;
	const subcommand = separator + "start";
	if (!line?.endsWith(subcommand)) return false;
	const entry = line.slice(0, -subcommand.length);
	for (const launcher of canonicalPaths(installation.launcher)) {
		if (entry === launcher || entry === "/bin/sh" + separator + launcher) return true;
	}
	return roots.some(path => {
		const root = RegExp.escape(path);
		const release = root + "/(?:current|releases/[a-zA-Z0-9._-]+)";
		const bun = "(?:(?:/[^\\s\\0]+/)?bun|" + root + "/runtime/bun-[0-9.]+/bin/bun)";
		return new RegExp("^" + release + "/(?:kemiri|aiki)$").test(entry) ||
			new RegExp("^" + bun + separator + release + "/scripts/aiki\\.ts$").test(entry);
	});
}

function removePidFileIfMatches(path: string, pid: number): void {
	try {
		if (readFileSync(path, "utf8").trim() === String(pid)) rmSync(path, { force: true });
	} catch { /* Already removed or replaced. */ }
}

function isSelfUpdateInProgress(root: string, maxAgeMs: number): boolean {
	const now = Date.now();
	const recoveryPath = join(root, "self-update-recovery.json");
	try {
		if (existsSync(recoveryPath) && now - statSync(recoveryPath).mtimeMs <= maxAgeMs) return true;
	} catch { /* Ignore transient stat errors. */ }
	const state = readSelfUpdate(root);
	if (state?.phase === "restarting" || state?.phase === "checking") {
		try {
			const statePath = join(root, "self-update.json");
			if (now - statSync(statePath).mtimeMs <= maxAgeMs) return true;
		} catch { /* Ignore transient stat errors. */ }
	}
	return false;
}

async function terminateProcess(pid: number, graceMs = 5_000, confirmIdentity?: () => boolean): Promise<boolean> {
	if (confirmIdentity && !confirmIdentity()) return false;
	try { process.kill(pid, "SIGTERM"); }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ESRCH") return true;
		return false;
	}
	const deadline = Date.now() + graceMs;
	while (Date.now() < deadline) {
		try { process.kill(pid, 0); }
		catch (error) { if ((error as NodeJS.ErrnoException).code === "ESRCH") return true; }
		await Bun.sleep(50);
	}
	if (confirmIdentity && !confirmIdentity()) return false;
	try { process.kill(pid, "SIGKILL"); }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ESRCH") return true;
		return false;
	}
	const killDeadline = Date.now() + 2_000;
	while (Date.now() < killDeadline) {
		try { process.kill(pid, 0); }
		catch (error) { if ((error as NodeJS.ErrnoException).code === "ESRCH") return true; }
		await Bun.sleep(50);
	}
	return false;
}

async function yieldToActiveSupervisor(
	pid: number,
	lock: string,
	installation: Installation,
	graceMs: number,
	updateActiveWindowMs: number,
	log: (message: string) => void,
): Promise<boolean> {
	const deadline = Date.now() + Math.max(0, graceMs);
	while (true) {
		if (await probeServerHealth(installation.data, { timeoutMs: Math.min(1_000, Math.max(200, graceMs)) })) {
			log(`Kemiri: service manager restarted supervisor (PID ${pid}); server is healthy.`);
			return true;
		}
		if (isSelfUpdateInProgress(installation.root, updateActiveWindowMs)) {
			throw new Error("Kemiri's supervisor is already running (self-update in progress)");
		}
		const current = inspectPidFile(lock);
		if (current.state === "dead" || current.state === "missing") return false;
		if (current.state === "invalid") {
			throw new Error("Invalid supervisor.pid; inspect the installation before removing it");
		}
		if (Date.now() >= deadline) {
			throw new Error(`Kemiri's supervisor is already running (PID ${current.pid})`);
		}
		await Bun.sleep(Math.min(200, Math.max(10, deadline - Date.now())));
	}
}

export type SupervisorOptions = {
	pollIntervalMs?: number;
	initialBackoffMs?: number;
	maxBackoffMs?: number;
	stableRunMs?: number;
	healthIntervalMs?: number;
	healthGraceMs?: number;
	healthTimeoutMs?: number;
	unresponsiveFailures?: number;
	stopTimeoutMs?: number;
	healthCheckTimeoutMs?: number;
	existingSupervisorGraceMs?: number;
	log?: (message: string) => void;
};

/** Keeps the service's main PID alive across switches and respawns a dead or unresponsive server. */
export async function superviseInstallation(
	installation: Installation,
	env: Readonly<Record<string, string | undefined>>,
	options: SupervisorOptions = {},
): Promise<void> {
	const { root } = installation;
	const pollIntervalMs = options.pollIntervalMs ?? 250;
	const initialBackoffMs = options.initialBackoffMs ?? 1_000;
	const maxBackoffMs = options.maxBackoffMs ?? 30_000;
	const stableRunMs = options.stableRunMs ?? 60_000;
	const healthIntervalMs = options.healthIntervalMs ?? 10_000;
	const healthGraceMs = options.healthGraceMs ?? 30_000;
	const healthTimeoutMs = options.healthTimeoutMs ?? 5_000;
	const unresponsiveFailures = options.unresponsiveFailures ?? 7;
	const stopTimeoutMs = options.stopTimeoutMs ?? 20_000;
	const healthCheckTimeoutMs = options.healthCheckTimeoutMs ?? 30_000;
	const existingSupervisorGraceMs = options.existingSupervisorGraceMs ?? healthGraceMs;
	const updateActiveWindowMs = stopTimeoutMs + healthCheckTimeoutMs;
	const log = options.log ?? ((message: string) => console.error(message));

	const lock = join(root, "supervisor.pid");
	const serverPidPath = join(root, "server.pid");
	const existing = inspectPidFile(lock);
	if (existing.state === "invalid") {
		throw new Error("Invalid supervisor.pid; inspect the installation before removing it");
	}
	if (existing.state === "dead" || (existing.state === "alive" && existing.pid === process.pid)) {
		removePidFileIfMatches(lock, existing.pid);
	} else if (existing.state === "alive") {
		let healthy = await probeServerHealth(installation.data, { timeoutMs: Math.min(2_000, Math.max(200, existingSupervisorGraceMs)) });
		if (healthy) {
			throw new Error("Kemiri's supervisor is already running");
		}
		// Reject a recycled non-Kemiri PID or an active self-update immediately instead of waiting or killing it.
		const initialCheck = inspectPidFile(lock);
		if (initialCheck.state === "alive" && initialCheck.pid !== process.pid) {
			const info = readProcessInfo(initialCheck.pid);
			if (!looksLikeKemiriProcess(info, installation, "supervisor")) {
				throw new Error(
					`supervisor.pid points to live PID ${initialCheck.pid}, which does not look like Kemiri; inspect before removing ${lock}`,
				);
			}
			if (isSelfUpdateInProgress(root, updateActiveWindowMs)) {
				throw new Error("Kemiri's supervisor is already running (self-update in progress)");
			}
		}
		if (!healthy && existingSupervisorGraceMs > 0) {
			const graceDeadline = Date.now() + existingSupervisorGraceMs;
			while (!healthy && Date.now() < graceDeadline) {
				const current = inspectPidFile(lock);
				if (current.state !== "alive" || current.pid === process.pid) break;
				if (isSelfUpdateInProgress(root, updateActiveWindowMs)) {
					throw new Error("Kemiri's supervisor is already running (self-update in progress)");
				}
				await Bun.sleep(Math.min(200, Math.max(10, graceDeadline - Date.now())));
				healthy = await probeServerHealth(installation.data, { timeoutMs: 1_000 });
			}
		}
		const rechecked = inspectPidFile(lock);
		if (rechecked.state === "dead" || (rechecked.state === "alive" && rechecked.pid === process.pid)) {
			removePidFileIfMatches(lock, rechecked.pid);
		} else if (rechecked.state === "missing") {
			// Already gone.
		} else if (rechecked.state === "invalid") {
			throw new Error("Invalid supervisor.pid; inspect the installation before removing it");
		} else if (healthy) {
			throw new Error("Kemiri's supervisor is already running");
		} else if (isSelfUpdateInProgress(root, updateActiveWindowMs)) {
			throw new Error("Kemiri's supervisor is already running (self-update in progress)");
		} else {
			// Existing supervisor is alive, but its server is dead or unresponsive after the full startup grace window.
			const info = readProcessInfo(rechecked.pid);
			if (!looksLikeKemiriProcess(info, installation, "supervisor")) {
				throw new Error(
					`supervisor.pid points to live PID ${rechecked.pid}, which does not look like Kemiri; inspect before removing ${lock}`,
				);
			}
			log(`Kemiri: supervisor (PID ${rechecked.pid}) is running but the server is not responding; replacing the wedged supervisor.`);
			const terminated = await terminateProcess(
				rechecked.pid,
				Math.min(stopTimeoutMs, 5_000),
				() => looksLikeKemiriProcess(readProcessInfo(rechecked.pid), installation, "supervisor"),
			);
			if (!terminated) {
				throw new Error(`Could not stop unresponsive supervisor (PID ${rechecked.pid}); inspect before restarting`);
			}
			// If a user service manager (launchd/systemd) immediately respawned a supervisor, yield to it and NEVER touch server.pid.
			const afterStop = inspectPidFile(lock);
			if (afterStop.state === "alive" && afterStop.pid !== rechecked.pid) {
				const handedOver = await yieldToActiveSupervisor(afterStop.pid, lock, installation, existingSupervisorGraceMs, updateActiveWindowMs, log);
				if (handedOver) return;
			} else if (afterStop.state === "invalid") {
				throw new Error("Invalid supervisor.pid; inspect the installation before removing it");
			}
			const lockNow = inspectPidFile(lock);
			if (lockNow.state === "dead" && lockNow.pid === rechecked.pid) {
				removePidFileIfMatches(lock, rechecked.pid);
			}
		}
	}

	// Claim supervisor.pid atomically BEFORE touching any orphaned server.pid so a concurrent service-manager respawn can never lose its server child.
	try {
		writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST") {
			const raced = inspectPidFile(lock);
			if (raced.state === "alive" && raced.pid !== process.pid) {
				const handedOver = await yieldToActiveSupervisor(raced.pid, lock, installation, existingSupervisorGraceMs, updateActiveWindowMs, log);
				if (handedOver) return;
				removePidFileIfMatches(lock, raced.pid);
				writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
			} else {
				throw error;
			}
		} else {
			throw error;
		}
	}
	const recoveryPath = join(root, "self-update-recovery.json");
	let child: ReturnType<typeof Bun.spawn> | undefined;
	let childDead = false;
	let childExitReason = "";
	let childStartedAt = 0;
	let childEverHealthy = false;
	let consecutiveHealthFailures = 0;
	let lastHealthProbeAt = 0;
	let backoffMs = initialBackoffMs;
	let stopping = false;

	const childEnv = { ...childEnvironment(), KEMIRI_INSTALL_DIR: root, KEMIRI_UPDATE_CHILD: "1", ...(env.KEMIRI_PORT ? { KEMIRI_PORT: env.KEMIRI_PORT } : {}) };
	const isChildDead = (proc: ReturnType<typeof Bun.spawn> | undefined = child): boolean => {
		if (!proc) return true;
		// Bun leaves exitCode === null when a child is terminated by a signal (e.g. SIGKILL), setting signalCode instead.
		return proc.exitCode !== null || proc.signalCode !== null || (proc === child && childDead);
	};
	const sleepInterruptible = async (ms: number): Promise<void> => {
		const deadline = Date.now() + ms;
		while (!stopping) {
			const remaining = deadline - Date.now();
			if (remaining <= 0) return;
			await Bun.sleep(Math.min(pollIntervalMs, remaining));
		}
	};
	const start = () => {
		// Only our stopped child can leave this file; never remove a live process's lock.
		const serverState = inspectPidFile(serverPidPath);
		if (serverState.state === "alive") throw new Error("Another server is running in this installation");
		if (serverState.state === "dead" || serverState.state === "invalid") rmSync(serverPidPath, { force: true });
		child = Bun.spawn([installation.launcher, "start"], { env: childEnv, stdin: "ignore", stdout: "inherit", stderr: "inherit" });
		childDead = false;
		childExitReason = "";
		childStartedAt = Date.now();
		childEverHealthy = false;
		consecutiveHealthFailures = 0;
		lastHealthProbeAt = childStartedAt;
		const spawned = child;
		void spawned.exited.then((code) => {
			if (child === spawned) {
				childDead = true;
				childExitReason = spawned.signalCode ? `signal ${spawned.signalCode}` : `code ${code}`;
			}
		});
	};
	const stop = async () => {
		if (!child || isChildDead(child)) return;
		const target = child;
		try { target.kill("SIGTERM"); } catch { /* Already exited. */ }
		const timeout = setTimeout(() => { try { target.kill("SIGKILL"); } catch { /* Already exited. */ } }, stopTimeoutMs);
		try { await target.exited; } finally { clearTimeout(timeout); }
	};
	const health = async () => {
		const deadline = Date.now() + healthCheckTimeoutMs;
		const selected = JSON.parse(readFileSync(join(root, ".aiki-install.json"), "utf8")) as Installation;
		while (!stopping && Date.now() < deadline) {
			if (isChildDead(child)) return false;
			if (await probeServerHealth(installation.data, { expectedVersion: selected.version, timeoutMs: 1_500 })) return true;
			if (stopping) return false;
			await sleepInterruptible(250);
		}
		return false;
	};
	const runSelfUpdate = async (recovery: RecoveryJournal): Promise<SelfUpdateOutcome> => {
		const { installation: old, selected, candidate, state } = recovery;
		const outcome = await applySelfUpdate({
			state,
			publish: next => {
				// Only a healthy switch advances the rollback target. The journal still covers a crash here.
				if (next.phase === "succeeded") atomicLink(root, "previous", selected);
				writeSelfUpdate(root, next);
			},
			stop,
			activate: async () => { selectCurrentRelease({ ...old }, candidate); },
			start,
			health,
			rollback: async () => { selectRetainedRelease({ ...old }, selected, recovery.previous); },
			isStopping: () => stopping,
		});
		if (outcome === "interrupted") {
			if (!recovery.resumed) writeRecovery(recoveryPath, { ...recovery, resume: true });
			return outcome;
		}
		rmSync(recoveryPath, { force: true });
		if (readSelfUpdate(root)?.phase === "succeeded") collectUnusedReleases(root);
		backoffMs = initialBackoffMs;
		return outcome;
	};
	const shutdown = () => { stopping = true; void stop(); };
	process.on("SIGINT", shutdown); process.on("SIGTERM", shutdown);
	try {
		// The previous supervisor may have died without stopping its child. Only the lock owner may recover it.
		const staleServer = inspectPidFile(serverPidPath);
		if (staleServer.state === "alive") {
			const serverInfo = readProcessInfo(staleServer.pid);
			if (!looksLikeKemiriProcess(serverInfo, installation, "server")) {
				throw new Error(
					`server.pid points to live PID ${staleServer.pid}, which does not look like Kemiri; inspect before removing ${serverPidPath}`,
				);
			}
			const stopped = await terminateProcess(
				staleServer.pid,
				stopTimeoutMs,
				() => looksLikeKemiriProcess(readProcessInfo(staleServer.pid), installation, "server"),
			);
			if (!stopped) {
				throw new Error(`Could not stop orphaned server (PID ${staleServer.pid}); inspect before restarting`);
			}
		}
		let childStarted = false;
		// Recovery journal predates activation. Clean shutdown during switch resumes once; abrupt kill rolls back.
		if (existsSync(recoveryPath)) {
			const recovery = JSON.parse(readFileSync(recoveryPath, "utf8")) as RecoveryJournal;
			if (recovery.resume && existsSync(recovery.selected) && validCandidateRelease(recovery.candidate, recovery.state.toVersion)) {
				const resumedRecovery: RecoveryJournal = { ...recovery, resume: false, resumed: true };
				writeRecovery(recoveryPath, resumedRecovery);
				const outcome = await runSelfUpdate(resumedRecovery);
				childStarted = outcome === "completed";
			} else {
				selectRetainedRelease(recovery.installation, recovery.selected, recovery.previous);
				writeSelfUpdate(root, { ...recovery.state, phase: "rolled_back", message: "Update failed, rolled back: supervisor interrupted during restart" });
				rmSync(recoveryPath, { force: true });
			}
		}
		if (!stopping && !childStarted) start();
		while (!stopping) {
			await Bun.sleep(pollIntervalMs);
			if (stopping) break;
			const state = readSelfUpdate(root);
			if (state?.phase === "restarting") {
				const old = JSON.parse(readFileSync(join(root, ".aiki-install.json"), "utf8")) as Installation;
				const selected = realpathSync(join(root, "current"));
				const candidate = join(root, "releases", state.toVersion);
				if (!validCandidateRelease(candidate, state.toVersion)) {
					writeSelfUpdate(root, { ...state, phase: "failed", message: "Staged release is missing or invalid; running release unchanged." });
					continue;
				}
				const previous = existsSync(join(root, "previous")) ? realpathSync(join(root, "previous")) : undefined;
				const recovery: RecoveryJournal = { installation: old, selected, candidate, state,
					...(previous && previous !== realpathSync(candidate) ? { previous } : {}),
				};
				writeRecovery(recoveryPath, recovery);
				const outcome = await runSelfUpdate(recovery);
				if (outcome === "interrupted") break;
				continue;
			}
			if (isChildDead(child)) {
				if (childEverHealthy && Date.now() - childStartedAt >= stableRunMs) backoffMs = initialBackoffMs;
				const delay = backoffMs;
				backoffMs = Math.min(maxBackoffMs, backoffMs * 2);
				log(`Kemiri supervisor: server exited (${childExitReason || "unknown"}); restarting in ${delay}ms`);
				await sleepInterruptible(delay);
				if (stopping) break;
				try {
					start();
				} catch (error) {
					child = undefined;
					childDead = true;
					childExitReason = error instanceof Error ? error.message : String(error);
					log(`Kemiri supervisor: restart failed: ${childExitReason}`);
				}
				continue;
			}
			if (Date.now() - lastHealthProbeAt >= healthIntervalMs) {
				lastHealthProbeAt = Date.now();
				const ok = await probeServerHealth(installation.data, { timeoutMs: healthTimeoutMs });
				if (stopping || isChildDead(child)) continue;
				if (ok) {
					consecutiveHealthFailures = 0;
					childEverHealthy = true;
					if (Date.now() - childStartedAt >= stableRunMs) backoffMs = initialBackoffMs;
				} else if (childEverHealthy || Date.now() - childStartedAt >= healthGraceMs) {
					consecutiveHealthFailures += 1;
					log(`Kemiri supervisor: server missed health check ${consecutiveHealthFailures}/${unresponsiveFailures}`);
					if (consecutiveHealthFailures >= unresponsiveFailures) {
						log(`Kemiri supervisor: server failed ${consecutiveHealthFailures} consecutive health checks; restarting`);
						await stop();
						if (stopping) break;
						const delay = backoffMs;
						backoffMs = Math.min(maxBackoffMs, backoffMs * 2);
						await sleepInterruptible(delay);
						if (stopping) break;
						try {
							start();
						} catch (error) {
							child = undefined;
							childDead = true;
							childExitReason = error instanceof Error ? error.message : String(error);
							log(`Kemiri supervisor: restart failed: ${childExitReason}`);
						}
					}
				}
			}
		}
	} finally {
		stopping = true; await stop(); removePidFileIfMatches(lock, process.pid);
		process.off("SIGINT", shutdown); process.off("SIGTERM", shutdown);
	}
}
