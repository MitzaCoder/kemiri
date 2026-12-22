import { serveRescue } from "./rescue.ts";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { SelfUpdateState } from "../packages/protocol/src/server-status.ts";
import { childEnvironment } from "../packages/server/src/child-environment.ts";
import { diskSize, LOW_DISK_SPACE } from "../packages/server/src/errors.ts";
import { RECOVERY_JOURNAL_FILE, RECOVERY_MODE_FILE, readSelfUpdate, updateInProgress, writeSelfUpdate } from "../packages/server/src/self-update.ts";
import { assessLedger, removeAttemptMarkers, restoreStores, type LedgerAssessment } from "../packages/server/src/update-restore.ts";
import { ledgerFilePresent, readLedger, removeLedger } from "../packages/server/src/update-ledger.ts";
import { recordFailedVersion, writeJsonAtomicSync } from "../packages/server/src/update-failures.ts";
import { systemicFailures, type ServerHealth } from "../packages/server/src/update-health.ts";
import type { FailedRelease } from "../packages/protocol/src/server-status.ts";

export type Installation = { root: string; config: string; data: string; launcher: string; version: string; channel?: "pilot" | "stable" | "rc"; release?: string };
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

type ReturnedVersions = Pick<SelfUpdateState, "fromVersion" | "toVersion">;
/**
 * What the card on web and Android shows after a return. Only the supervisor knows what happened to the data, so clients
 * show these as they are. They replace the technical "Update failed, rolled back: …" of older supervisors.
 */
export const returnedMessage = {
	nothingLost: ({ fromVersion, toVersion }: ReturnedVersions) =>
		`${toVersion} didn’t work. Kemiri returned to ${fromVersion}, the last working version. Your data is safe.`,
	restoredBackups: ({ fromVersion, toVersion }: ReturnedVersions, quarantine: string) =>
		`${toVersion} didn’t work. Kemiri returned to ${fromVersion} and restored the backups. Work done in upgraded projects after the update no longer shows in Kemiri. It was set aside in this folder: ${quarantine}`,
	keptData: ({ fromVersion, toVersion }: ReturnedVersions) =>
		`${toVersion} didn’t work. Kemiri returned to ${fromVersion} and left your data as it was. ${fromVersion} might not open projects that ${toVersion} upgraded.`,
};

/** `probation`: the release started and passed its deep checks, and is now being watched. `paused`: waiting for the owner. */
export type SelfUpdateOutcome = "completed" | "interrupted" | "probation" | "paused";
/** The supervisor could not put the stores back without losing work, so it started no server and waits for the owner. */
export type ReturnPause = { paused: string };

type Transaction = {
	state: SelfUpdateState;
	publish: (state: SelfUpdateState) => void;
	stop: () => Promise<void>;
	activate: () => Promise<void>;
	start: () => void;
	health: () => Promise<boolean>;
	rollback: (reason: string) => Promise<void | ReturnPause>;
	isStopping?: () => boolean;
	/** Set by a supervisor that watches a fresh release: the ISO time probation ends, or undefined when the candidate cannot be watched. */
	probation?: () => string | undefined;
	/** Why the last health check failed, when it knows more than "it did not answer". */
	failureReason?: () => string | undefined;
	/** Replaces "Update failed, rolled back: …" with what a person should read. */
	rolledBackMessage?: () => string | undefined;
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
			const probationEndsAt = transaction.probation?.();
			if (probationEndsAt) {
				publish({ ...state, phase: "succeeded", agents: 0, probationEndsAt,
					message: `Updated to ${state.toVersion}. Kemiri keeps watching it for a few minutes and goes back to ${state.fromVersion} by itself if something is wrong.` });
				return "probation";
			}
			publish({ ...state, phase: "succeeded", agents: 0, message: `Updated to ${state.toVersion}` });
			return "completed";
		}
		if (stopping()) {
			await transaction.stop();
			return "interrupted";
		}
		throw new Error(transaction.failureReason?.() ?? "New release did not pass its owner-socket health check within 30 seconds");
	} catch (error) {
		return returnToPrevious(transaction, error instanceof Error ? error.message : String(error));
	}
}

/** Stop the candidate and select the retained release again, restoring stores only when that loses no work. */
export async function returnToPrevious(transaction: Transaction, reason: string): Promise<SelfUpdateOutcome> {
	const { state, publish } = transaction;
	const stopping = () => transaction.isStopping?.() ?? false;
	await transaction.stop();
	try {
		const paused = await transaction.rollback(reason);
		if (paused) {
			publish({ ...state, phase: "failed", probationEndsAt: undefined, message: paused.paused });
			return "paused";
		}
		const message = transaction.rolledBackMessage?.() ?? `Update failed, rolled back: ${reason}`;
		if (stopping()) {
			publish({ ...state, phase: "rolled_back", message });
			return "completed";
		}
		transaction.start();
		const healthy = await transaction.health();
		if (healthy || stopping()) {
			if (!healthy) await transaction.stop();
			publish({ ...state, phase: "rolled_back", message });
			return "completed";
		}
		publish({ ...state, phase: "failed", message: `Rollback selected the old release but it is not healthy: ${reason}` });
		return "completed";
	} catch (rollbackError) {
		publish({ ...state, phase: "failed", message: `Update and rollback failed: ${reason}; ${String(rollbackError)}` });
		// Preserve the journal and ledger for the next supervisor. Never restart an unverified store set.
		throw rollbackError;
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
	/** Written once the candidate passed its deep checks: a restart then resumes watching instead of rolling back. */
	probation?: { endsAt: number };
	openProjects?: string[];
	returnFailure?: UpdateFailure;
};

/** Why a release is being set aside, in the words `release-updates.json` and the report keep. */
type UpdateFailure = Omit<FailedRelease, "failedAt">;

/** What the owner is asked when an update failed after work was written to upgraded stores. */
export type RecoveryModeState = {
	schemaVersion: 1;
	state: "awaiting_decision";
	attempt: string;
	fromVersion: string;
	toVersion: string;
	since: string;
	failure: UpdateFailure;
	reason: string;
	stores: { path: string; backup: string; fromSchema: number | null; verdict: "unchanged" | "written" | "unknown"; detail: string }[];
	/**
	 * `restore_backups` discards the work written since the upgrade (kept under `quarantine`); `keep_data` goes back without
	 * touching the stores. `continue_with_new` is accepted from a decision file but nothing offers it.
	 */
	options: ("restore_backups" | "continue_with_new" | "keep_data")[];
	quarantine: string;
	recovery: RecoveryJournal;
};
export const RECOVERY_DECISION_FILE = "self-update-decision.json";
/**
 * Holds the PID of a running supervisor that reads `rollback-request.json`. Supervisors of pilot.10 and older do not,
 * and stay running after an update until Kemiri is stopped, so `kemiri rollback` checks this before asking.
 */
export const ROLLBACK_SUPERVISOR_FILE = "rollback-supervisor.pid";


function writeRecovery(path: string, recovery: RecoveryJournal): void {
	writeJsonAtomicSync(path, recovery);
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

export type HealthProbe = { kind: "down" } | { kind: "unsupported" } | { kind: "health"; health: ServerHealth };

/**
 * Ask the owner socket for `server.health`. A server that predates it answers something else (or refuses the type), which is
 * `unsupported`, not `down`. A deep read pages real projects, so it only works once the stores are open (`stage` is not `starting`).
 */
export async function probeDeepHealth(dataDir: string, options: { deep?: boolean; timeoutMs?: number; openProjects?: string[] } = {}): Promise<HealthProbe> {
	try {
		const response = await fetch("http://localhost/", {
			unix: join(dataDir, "auth.sock"),
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ args: ["health-check", JSON.stringify({ type: "server.health", id: "supervisor-health", deep: options.deep === true, openProjects: options.openProjects })] }),
			signal: AbortSignal.timeout(options.timeoutMs ?? 2_000),
		});
		const answer = await response.json().catch(() => undefined) as { answer?: { type?: string; health?: ServerHealth }; error?: unknown } | undefined;
		if (response.ok && answer?.answer?.type === "server.health" && answer.answer.health?.protocol === 1) return { kind: "health", health: answer.answer.health };
		if (response.status === 400 || (response.ok && answer?.answer !== undefined)) return { kind: "unsupported" };
		return { kind: "down" };
	} catch {
		return { kind: "down" };
	}
}

/** The candidate opens projects lazily, so capture the previous process's working set before stopping it. */
async function openProjectIds(dataDir: string): Promise<string[]> {
	try {
		const response = await fetch("http://localhost/", {
			unix: join(dataDir, "auth.sock"), method: "POST", headers: { "content-type": "application/json" },
			body: JSON.stringify({ args: ["health-check", JSON.stringify({ type: "projects.list", id: "supervisor-projects" })] }),
			signal: AbortSignal.timeout(2_000),
		});
		const result = await response.json() as { answer?: { projects?: { id: string; state: string }[] } };
		return result.answer?.projects?.filter(project => project.state === "open").map(project => project.id) ?? [];
	} catch { return []; }
}

/** True when nothing the server runs would be interrupted by a restart. Undefined when it could not be told. */
export async function probeServerIdle(dataDir: string): Promise<boolean | undefined> {
	try {
		const response = await fetch("http://localhost/", {
			unix: join(dataDir, "auth.sock"), method: "POST", headers: { "content-type": "application/json" },
			body: JSON.stringify({ args: ["health-check", JSON.stringify({ type: "server.status", id: "supervisor-idle" })] }),
			signal: AbortSignal.timeout(2_000),
		});
		const answer = await response.json() as { answer?: { type?: string; status?: { busy?: { conversations?: number; workers?: number; toolCalls?: number } } } };
		const busy = answer.answer?.status?.busy;
		if (!response.ok || answer.answer?.type !== "server.status" || !busy) return undefined;
		return (busy.conversations ?? 0) === 0 && (busy.workers ?? 0) === 0 && (busy.toolCalls ?? 0) === 0;
	} catch { return undefined; }
}

/** The web shell and the local identity document, over loopback HTTP. Both must answer without a server error. */
export async function probeLoopbackHttp(port: string, timeoutMs = 3_000): Promise<boolean> {
	try {
		const base = `http://127.0.0.1:${port}`;
		const headers = { "x-kemiri-readiness": "1" };
		const identity = await fetch(`${base}/aiki-local.json`, { headers, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
		if (!identity.ok || (await identity.json() as { local?: boolean }).local !== true) return false;
		const shell = await fetch(`${base}/`, { headers, signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
		return shell.ok && (await shell.text()).length > 0;
	} catch { return false; }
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
	const recoveryPath = join(root, RECOVERY_JOURNAL_FILE);
	// A supervisor waiting for the owner's decision has no server on purpose; never replace it as if it were wedged.
	if (existsSync(join(root, RECOVERY_MODE_FILE))) return true;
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
	/** How long a freshly started release is watched before it is kept (default 5 minutes). 0 keeps it as soon as it passes its checks. */
	probationMs?: number;
	probationIntervalMs?: number;
	/** Consecutive missed health reads during probation that return to the previous release (default 3). */
	probationMissedLimit?: number;
	/** Server exits during probation that return to the previous release (default 2). */
	probationCrashLimit?: number;
	/** How long a release that answers `server.health` may take to open its stores before it fails (default 2 minutes). */
	deepCheckTimeoutMs?: number;
	/** Replaces the supervisor in place once an update is kept, so the new release's supervisor code runs. Defaults to POSIX exec. */
	reload?: (launcher: string, args: string[]) => void;
	reloadCheckIntervalMs?: number;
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
	const deepCheckTimeoutMs = options.deepCheckTimeoutMs ?? 120_000;
	const probationMs = options.probationMs ?? 300_000;
	const probationIntervalMs = options.probationIntervalMs ?? 10_000;
	const probationMissedLimit = options.probationMissedLimit ?? 3;
	const probationCrashLimit = options.probationCrashLimit ?? 2;
	const reloadCheckIntervalMs = options.reloadCheckIntervalMs ?? 10_000;
	const updateActiveWindowMs = stopTimeoutMs + Math.max(healthCheckTimeoutMs, deepCheckTimeoutMs) + probationMs;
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
	const rollbackSupervisorPath = join(root, ROLLBACK_SUPERVISOR_FILE);
	const takeRollbackRequests = () => {
		try { writeFileSync(rollbackSupervisorPath, String(process.pid), { mode: 0o600 }); }
		catch (error) { log(`Kemiri supervisor: kemiri rollback will need Kemiri stopped: ${error instanceof Error ? error.message : String(error)}`); }
	};
	takeRollbackRequests();
	const recoveryPath = join(root, RECOVERY_JOURNAL_FILE);
	const modePath = join(root, RECOVERY_MODE_FILE);
	const decisionPath = join(root, RECOVERY_DECISION_FILE);
	const releaseUpdatesFile = join(installation.data, "release-updates.json");
	const port = env.KEMIRI_PORT || "7317";
	const supervisorVersion = installation.version;
	let child: ReturnType<typeof Bun.spawn> | undefined;
	let childDead = false;
	let childExitReason = "";
	let childStartedAt = 0;
	let childEverHealthy = false;
	let consecutiveHealthFailures = 0;
	let lastHealthProbeAt = 0;
	let backoffMs = initialBackoffMs;
	let stopping = false;
	/** The release just switched to is being watched. Cleared when it is kept or the supervisor has gone back. */
	let probation: {
		recovery: RecoveryJournal; transaction: Transaction; endsAt: number; startedAt: number;
		missed: number; crashes: number; httpSeen: boolean; lastTickAt: number; countedDeath: unknown;
	} | undefined;
	/** Set while waiting for the owner after a failed update that could not be undone without losing work. */
	let recoveryMode: RecoveryModeState | undefined;
	let reloadPending = false;
	let lastReloadCheckAt = 0;
	let lastFailure: UpdateFailure | undefined;
	let candidateWatchable = false;
	let returning = false;
	let openProjects: string[] | undefined;

	// KEMIRI_SUPERVISOR_PROTOCOL=2 tells the server this supervisor checks stores before keeping a release and can put them back.
	const childEnv = { ...childEnvironment(), KEMIRI_INSTALL_DIR: root, KEMIRI_UPDATE_CHILD: "1", KEMIRI_SUPERVISOR_PROTOCOL: "2", ...(env.KEMIRI_PORT ? { KEMIRI_PORT: env.KEMIRI_PORT } : {}) };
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
	let rescue: ReturnType<typeof serveRescue> | undefined;
	const offerRescue = () => {
		if (rescue || stopping) return;
		try { rescue = serveRescue(Number(port), recoveryMode); }
		catch { /* The port may still be in use. Never displace another listener. */ }
	};
	const start = () => {
		void rescue?.stop(true); rescue = undefined;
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

	/** One look at `server.health` while checking: keep waiting, pass, or fail with the reason in `lastFailure`. */
	const judgeHealth = async (health: ServerHealth, expectedVersion: string): Promise<"pending" | "pass" | "fail"> => {
		if (health.installedVersion !== expectedVersion) return "pending";
		const defect = health.storeOpenFailures.find(failure => failure.defect);
		if (defect) {
			lastFailure = { phase: "checking", code: defect.code, summary: `A project's session store could not be opened by the new release (${defect.code}).` };
			return "fail";
		}
		if (health.stage === "starting") return "pending";
		const deep = await probeDeepHealth(installation.data, { deep: true, openProjects, timeoutMs: 30_000 });
		if (deep.kind !== "health" || deep.health.installedVersion !== expectedVersion || !deep.health.deep) return "pending";
		const broken = deep.health.storeOpenFailures.find(failure => failure.defect);
		if (broken) {
			lastFailure = { phase: "checking", code: broken.code, summary: `A project's session store could not be opened by the new release (${broken.code}).` };
			return "fail";
		}
		const page = deep.health.deep?.failures.find(failure => failure.defect);
		// Too little space to open a project: go back, so it keeps working, without setting the release aside.
		const short = deep.health.deep?.failures.find(failure => failure.shortage);
		if (!page && short) {
			const { neededBytes, freeBytes } = short.shortage!;
			lastFailure = { phase: "checking", code: LOW_DISK_SPACE, summary: `Not enough free disk space to update to ${expectedVersion}: a project needs ${diskSize(neededBytes, Math.ceil)} free, and the disk has ${diskSize(freeBytes, Math.floor)} free.` };
			return "fail";
		}
		if (page || deep.health.deep.paged !== deep.health.deep.projects) {
			lastFailure = { phase: "checking", code: "page_failed", summary: `The new release could not load a project's conversation (${page?.message ?? "incomplete read"}).` };
			return "fail";
		}
		if (!await probeLoopbackHttp(port)) {
			lastFailure = { phase: "checking", code: "http_unreachable", summary: "The new release could not serve the web app over loopback HTTP." };
			return "fail";
		}
		return "pass";
	};
	const health = async () => {
		const startedAt = Date.now();
		let deadline = startedAt + healthCheckTimeoutMs;
		const selected = JSON.parse(readFileSync(join(root, ".aiki-install.json"), "utf8")) as Installation;
		if (!returning) { lastFailure = undefined; candidateWatchable = false; }
		while (!stopping && Date.now() < deadline) {
			if (isChildDead(child)) {
				if (!returning) lastFailure = { phase: "checking", code: "crashed", summary: `The new release stopped while it was starting (${childExitReason || "unknown reason"}).` };
				return false;
			}
			// Going back needs only the old release to answer. The deep read belongs to a release being tried.
			const probe = returning ? { kind: "unsupported" as const } : await probeDeepHealth(installation.data, { timeoutMs: 1_500 });
			if (probe.kind === "health") {
				deadline = Math.max(deadline, startedAt + deepCheckTimeoutMs);
				const verdict = await judgeHealth(probe.health, selected.version);
				if (verdict === "fail") return false;
				if (verdict === "pass") { candidateWatchable = true; return true; }
			} else if (probe.kind === "unsupported" && await probeServerHealth(installation.data, { expectedVersion: selected.version, timeoutMs: 1_500 })) {
				// A release without `server.health` is judged as before: it answered, and nothing is watched afterwards.
				return true;
			}
			if (stopping) return false;
			await sleepInterruptible(250);
		}
		if (!returning && !stopping) lastFailure = { phase: "checking", code: "timeout", summary: "The new release did not finish starting and open its stores in time." };
		return false;
	};

	const reportPath = (attempt: string) => join(installation.data, "update-reports", `${attempt}.json`);
	const writeReport = (value: Record<string, unknown>, attempt: string): void => {
		try { mkdirSync(join(installation.data, "update-reports"), { recursive: true, mode: 0o700 }); writeJsonAtomicSync(reportPath(attempt), value); }
		catch { /* A report is a courtesy; never let it block going back. */ }
	};
	/** Select the retained release again and fix the stores. Pauses (starts nothing) if that would lose work. */
	const settleReturn = async (recovery: RecoveryJournal, reason: string, record: boolean): Promise<void | ReturnPause> => {
		returning = true;
		const failure: UpdateFailure = lastFailure ?? { phase: probation ? "probation" : "checking", code: "failed", summary: reason.slice(0, 500) };
		const { attempt, fromVersion, toVersion } = recovery.state;
		// A crash during restoration must resume the return, not launch the candidate on partially restored stores.
		writeRecovery(recoveryPath, { ...recovery, resume: false, probation: undefined, returnFailure: record ? failure : undefined });
		if (record && failure.code !== LOW_DISK_SPACE) recordFailedVersion(releaseUpdatesFile, toVersion, failure);
		const ledger = readLedger(root);
		const unreadable = ledgerFilePresent(root) && (!ledger || ledger.attempt !== attempt || ledger.toVersion !== toVersion);
		const assessment: LedgerAssessment = assessLedger(unreadable ? undefined : ledger);
		const migrated = ledger?.stores ?? [];
		const quarantine = join(installation.data, "update-quarantine", attempt);
		const base = { attempt, fromVersion, toVersion, at: new Date().toISOString(), failure, ledger: ledger ?? null,
			stores: assessment.verdicts.map(verdict => ({ path: verdict.store.path, backup: verdict.store.backup, fromSchema: verdict.store.fromSchema, verdict: verdict.state, detail: verdict.detail })) };
		const pause = (why: string, requiresInspection = false): ReturnPause => {
			const mode: RecoveryModeState = { schemaVersion: 1, state: "awaiting_decision", attempt, fromVersion, toVersion, since: base.at, failure, reason: why, stores: base.stores,
				options: requiresInspection ? [] : ["restore_backups", "continue_with_new", "keep_data"], quarantine, recovery: { ...recovery, probation: undefined } };
			writeJsonAtomicSync(modePath, mode);
			rmSync(recoveryPath, { force: true });
			recoveryMode = mode;
			writeReport({ ...base, action: "paused", why }, attempt);
			log(`Kemiri supervisor: ${toVersion} failed (${failure.code}) and automatic return is unsafe. ${why}`);
			return { paused: `Kemiri could not return to ${fromVersion} by itself. ${toVersion} failed (${failure.code}) and automatic recovery paused. Nothing was deleted. ${why}` };
		};
		if (unreadable) return pause("The record of what the update changed is unreadable.", true);
		if (migrated.length > 0) {
			if (!assessment.lossless) return pause(`${assessment.writesSinceUpgrade} store(s) hold new work and ${assessment.unverified} could not be verified.`);
			try { restoreStores(migrated, installation.data, quarantine); }
			catch (error) { return pause(`Restoring the copies failed before any store changed or part-way: ${error instanceof Error ? error.message : String(error)}`, true); }
		}
		removeAttemptMarkers(ledger);
		selectRetainedRelease({ ...recovery.installation }, recovery.selected, recovery.previous);
		writeReport({ ...base, action: migrated.length > 0 ? "restored_backups" : "returned", quarantine: migrated.length > 0 ? quarantine : null }, attempt);
		removeLedger(root);
		log(`Kemiri supervisor: returned to ${fromVersion}; ${toVersion} failed (${failure.code}).`);
	};

	const transactionFor = (recovery: RecoveryJournal): Transaction => ({
		state: recovery.state,
		publish: next => {
			// Only a healthy switch that is not being watched advances the rollback target. The journal still covers a crash here.
			if (next.phase === "succeeded" && next.probationEndsAt === undefined) atomicLink(root, "previous", recovery.selected);
			writeSelfUpdate(root, next);
		},
		stop,
		activate: async () => { selectCurrentRelease({ ...recovery.installation }, recovery.candidate); },
		start,
		health,
		rollback: reason => settleReturn(recovery, reason, true),
		isStopping: () => stopping,
		probation: () => {
			if (!candidateWatchable || probationMs <= 0) return undefined;
			const endsAt = Date.now() + probationMs;
			// Journal first: a supervisor restart then keeps watching instead of treating the switch as interrupted.
			writeRecovery(recoveryPath, { ...recovery, probation: { endsAt } });
			return new Date(endsAt).toISOString();
		},
		failureReason: () => lastFailure?.summary,
		rolledBackMessage: () => lastFailure?.code === LOW_DISK_SPACE
			? `${lastFailure.summary} Kemiri stayed on ${recovery.state.fromVersion} and nothing was changed. Free some space, then update again.`
			: returnedMessage.nothingLost(recovery.state),
	});
	const beginProbation = (recovery: RecoveryJournal, transaction: Transaction, endsAt: number): void => {
		probation = { recovery, transaction, endsAt, startedAt: Date.now(), missed: 0, crashes: 0, httpSeen: false, lastTickAt: 0, countedDeath: undefined };
		log(`Kemiri supervisor: watching ${recovery.state.toVersion} until ${new Date(endsAt).toISOString()}`);
	};
	const keepRelease = (recovery: RecoveryJournal): void => {
		atomicLink(root, "previous", recovery.selected);
		writeSelfUpdate(root, { ...recovery.state, phase: "succeeded", agents: 0, message: `Updated to ${recovery.state.toVersion}` });
		rmSync(recoveryPath, { force: true });
		removeLedger(root);
		collectUnusedReleases(root);
		probation = undefined;
		backoffMs = initialBackoffMs;
		returning = false;
		// The running supervisor still holds the previous release's code. Replace it once the server is idle.
		const installed = JSON.parse(readFileSync(join(root, ".aiki-install.json"), "utf8")) as Installation;
		reloadPending = installed.version !== supervisorVersion;
		log(`Kemiri supervisor: kept ${recovery.state.toVersion}`);
	};
	const runSelfUpdate = async (recovery: RecoveryJournal): Promise<SelfUpdateOutcome> => {
		returning = false;
		lastFailure = undefined;
		openProjects = recovery.openProjects;
		if (!recovery.resumed) removeLedger(root);
		const transaction = transactionFor(recovery);
		const outcome = await applySelfUpdate(transaction);
		if (outcome === "interrupted") {
			if (!recovery.resumed) writeRecovery(recoveryPath, { ...recovery, resume: true });
			return outcome;
		}
		if (outcome === "probation") {
			beginProbation(recovery, transaction, Date.now() + probationMs);
			return outcome;
		}
		if (outcome !== "paused") {
			rmSync(recoveryPath, { force: true });
			removeLedger(root);
			if (readSelfUpdate(root)?.phase === "succeeded") collectUnusedReleases(root);
		}
		returning = false;
		backoffMs = initialBackoffMs;
		return outcome;
	};
	const failProbation = async (failure: UpdateFailure): Promise<void> => {
		const watched = probation;
		if (!watched) return;
		lastFailure = failure;
		log(`Kemiri supervisor: ${watched.recovery.state.toVersion} failed during probation (${failure.code}); going back to ${watched.recovery.state.fromVersion}`);
		probation = undefined;
		const outcome = await returnToPrevious(watched.transaction, failure.summary);
		if (outcome !== "paused") { rmSync(recoveryPath, { force: true }); removeLedger(root); }
		returning = false;
		backoffMs = initialBackoffMs;
	};
	/** One look during probation: crashes, missed reads, store failures, systemic request failures, then the end of the window. */
	const watchProbation = async (): Promise<void> => {
		const watched = probation!;
		if (isChildDead(child)) {
			if (watched.countedDeath !== child) {
				watched.countedDeath = child;
				watched.crashes += 1;
				if (watched.crashes >= probationCrashLimit) {
					await failProbation({ phase: "probation", code: "crash_loop", summary: `The new release stopped ${watched.crashes} times in its first minutes (${childExitReason || "unknown reason"}).` });
				}
			}
			return;
		}
		if (Date.now() - watched.lastTickAt < probationIntervalMs) return;
		watched.lastTickAt = Date.now();
		const probe = await probeDeepHealth(installation.data, { timeoutMs: healthTimeoutMs });
		if (stopping || isChildDead(child) || probation !== watched) return;
		const httpOk = probe.kind === "health" && probe.health.installedVersion === watched.recovery.state.toVersion && probe.health.stage === "open" && await probeLoopbackHttp(port);
		if (stopping || isChildDead(child)) return;
		if (httpOk) watched.httpSeen = true;
		const httpGrace = !watched.httpSeen && Date.now() - watched.startedAt < 30_000;
		if (probe.kind === "health") {
			const defect = probe.health.storeOpenFailures.find(failure => failure.defect);
			if (defect) return failProbation({ phase: "probation", code: defect.code, summary: `A project's session store could not be opened (${defect.code}).` });
			if (systemicFailures(probe.health.requests)) return failProbation({ phase: "probation", code: "internal_errors", summary: `The new release failed ${probe.health.requests.internalErrors} of ${probe.health.requests.total} requests in the last minute.` });
		}
		if (probe.kind !== "health" || (!httpOk && !httpGrace)) {
			watched.missed += 1;
			log(`Kemiri supervisor: ${watched.recovery.state.toVersion} missed a probation check ${watched.missed}/${probationMissedLimit}`);
			if (watched.missed >= probationMissedLimit) {
				return failProbation({ phase: "probation", code: probe.kind === "health" ? "http_unreachable" : "unresponsive", summary: probe.kind === "health" ? "The new release stopped answering web requests." : "The new release stopped answering health checks." });
			}
			return;
		}
		watched.missed = 0;
		if (httpOk && Date.now() >= watched.endsAt) keepRelease(watched.recovery);
	};
	/** The owner chose after an update could not be undone without losing work. */
	const settleDecision = async (mode: RecoveryModeState): Promise<void> => {
		let decision: { attempt?: string; choice?: string } | undefined;
		try { decision = JSON.parse(readFileSync(decisionPath, "utf8")); } catch { return; }
		rmSync(decisionPath, { force: true });
		if (decision?.attempt !== mode.attempt || !mode.options.includes(decision.choice as "restore_backups")) return;
		const { recovery } = mode;
		if (decision.choice === "keep_data") {
			selectRetainedRelease({ ...recovery.installation }, recovery.selected, recovery.previous);
			writeSelfUpdate(root, { ...recovery.state, phase: "rolled_back", message: returnedMessage.keptData(recovery.state) });
		} else if (decision.choice === "restore_backups") {
			const ledger = readLedger(root);
			try {
				if (!ledger || ledger.attempt !== mode.attempt || ledger.toVersion !== mode.toVersion) throw new Error("Missing or mismatched upgrade ledger");
				restoreStores(ledger.stores, installation.data, mode.quarantine);
				removeAttemptMarkers(ledger);
				selectRetainedRelease({ ...recovery.installation }, recovery.selected, recovery.previous);
			} catch (error) {
				log(`Kemiri supervisor: restoring the copies failed; still waiting: ${error instanceof Error ? error.message : String(error)}`);
				return;
			}
			writeSelfUpdate(root, { ...recovery.state, phase: "rolled_back", message: returnedMessage.restoredBackups(recovery.state, mode.quarantine) });
		} else {
			atomicLink(root, "previous", recovery.selected);
			writeSelfUpdate(root, { ...recovery.state, phase: "succeeded", agents: 0, message: `Staying on ${mode.toVersion}.` });
		}
		rmSync(modePath, { force: true });
		removeLedger(root);
		recoveryMode = undefined;
		backoffMs = initialBackoffMs;
		log(`Kemiri supervisor: owner chose ${decision.choice}`);
		start();
	};
	const reloadSupervisor = async (): Promise<boolean> => {
		reloadPending = false;
		log("Kemiri supervisor: reloading so the new release's supervisor code runs");
		await stop();
		process.off("SIGINT", shutdown); process.off("SIGTERM", shutdown);
		// The next program keeps this PID. It writes the marker again if it reads rollback requests.
		rmSync(rollbackSupervisorPath, { force: true });
		try {
			const run = options.reload ?? ((launcher: string, args: string[]) => (process as unknown as { execve(file: string, args: string[], env: Record<string, string | undefined>): never }).execve(launcher, [launcher, ...args], { ...childEnvironment(), KEMIRI_INSTALL_DIR: root, KEMIRI_PORT: port }));
			run(installation.launcher, ["start"]);
			// Only a test double returns here; a real exec replaced this process.
			return true;
		} catch (error) {
			log(`Kemiri supervisor: reload failed, continuing: ${error instanceof Error ? error.message : String(error)}`);
			process.on("SIGINT", shutdown); process.on("SIGTERM", shutdown);
			takeRollbackRequests();
			try { start(); } catch { /* The next loop restarts it with backoff. */ }
			return false;
		}
	};
	function shutdown() { stopping = true; void stop(); }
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
		// An update that could not be undone without losing work stays paused across restarts: no server may open those stores.
		if (existsSync(modePath)) {
			try {
				recoveryMode = JSON.parse(readFileSync(modePath, "utf8")) as RecoveryModeState;
				childStarted = true;
				log(`Kemiri supervisor: waiting for the owner's decision about ${recoveryMode.toVersion}; no server started (see ${modePath})`);
			} catch {
				throw new Error(`${modePath} is unreadable; inspect it before starting Kemiri`);
			}
		}
		// Recovery journal predates activation. Clean shutdown during switch resumes once; abrupt kill rolls back.
		if (!recoveryMode && existsSync(recoveryPath)) {
			const recovery = JSON.parse(readFileSync(recoveryPath, "utf8")) as RecoveryJournal;
			if (recovery.probation && existsSync(recovery.selected) && validCandidateRelease(recovery.candidate, recovery.state.toVersion)) {
				// Restarted while a kept-on-trial release was being watched: keep watching it, for at least another minute.
				const transaction = transactionFor(recovery);
				// The journal can reach disk just before the admission state does.
				writeSelfUpdate(root, { ...recovery.state, phase: "succeeded", probationEndsAt: new Date(recovery.probation.endsAt).toISOString(), message: "Resuming update checks" });
				start();
				childStarted = true;
				candidateWatchable = true;
				beginProbation(recovery, transaction, Math.max(recovery.probation.endsAt, Date.now() + Math.min(probationMs, 60_000)));
			} else if (recovery.resume && existsSync(recovery.selected) && validCandidateRelease(recovery.candidate, recovery.state.toVersion)) {
				const resumedRecovery: RecoveryJournal = { ...recovery, resume: false, resumed: true };
				writeRecovery(recoveryPath, resumedRecovery);
				const outcome = await runSelfUpdate(resumedRecovery);
				childStarted = outcome === "completed" || outcome === "probation" || outcome === "paused";
			} else {
				lastFailure = recovery.returnFailure ?? { phase: "checking", code: "interrupted", summary: "The supervisor was interrupted while switching releases." };
				const paused = await settleReturn(recovery, "supervisor interrupted during restart", !!recovery.returnFailure);
				if (paused) {
					childStarted = true;
					writeSelfUpdate(root, { ...recovery.state, phase: "failed", message: paused.paused });
				} else {
					writeSelfUpdate(root, { ...recovery.state, phase: "rolled_back", message: returnedMessage.nothingLost(recovery.state) });
					rmSync(recoveryPath, { force: true });
				}
				returning = false;
			}
		}
		if (!stopping && !childStarted) {
			try { start(); } catch (error) {
				if (inspectPidFile(serverPidPath).state === "alive") throw error;
				childDead = true;
			}
		}
		while (!stopping) {
			await Bun.sleep(pollIntervalMs);
			if (stopping) break;
			if (recoveryMode) { offerRescue(); await settleDecision(recoveryMode); continue; }
			const requestPath = join(root, "rollback-request.json");
			if (existsSync(requestPath)) {
				let request;
				try { request = JSON.parse(readFileSync(requestPath, "utf8")); } catch { /* malformed */ }
				rmSync(requestPath, { force: true });
				if (request?.pid === process.pid && request.until > Date.now() && request.version === readFileSync(join(root, "current/.ready"), "utf8").trim()) {
					if (probation) {
						await failProbation({ phase: "probation", code: "manual", summary: "Rollback requested locally." });
						continue;
					}
					if (!existsSync(recoveryPath) && existsSync(join(root, "previous/.ready")) && !updateInProgress(readSelfUpdate(root)?.phase ?? "idle")) {
						await stop();
						const state = readSelfUpdate(root);
						if (!state || !updateInProgress(state.phase)) {
							const active = JSON.parse(readFileSync(join(root, ".aiki-install.json"), "utf8")) as Installation;
							const rejected = active.version;
							selectRetainedRelease(active, realpathSync(join(root, "previous")), realpathSync(join(root, "current")));
							if (active.version !== rejected) recordFailedVersion(join(active.data, "release-updates.json"), rejected, { phase: "rollback", code: "manual", summary: "Rolled back manually." });
							reloadPending = false;
						}
						if (!stopping) start();
						continue;
					}
				}
			}
			if (probation) {
				await watchProbation();
				if (stopping) break;
				if (probation) {
					// A crash during probation is restarted below with the usual backoff, unless it was the last one allowed.
					if (!isChildDead(child)) continue;
				} else continue;
			}
			if (reloadPending && !probation && !isChildDead(child) && Date.now() - lastReloadCheckAt >= reloadCheckIntervalMs) {
				lastReloadCheckAt = Date.now();
				if (await probeServerIdle(installation.data) === true && !stopping) {
					if (await reloadSupervisor()) break;
					continue;
				}
			}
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
				const recovery: RecoveryJournal = { installation: old, selected, candidate, state, openProjects: await openProjectIds(installation.data),
					...(previous && previous !== realpathSync(candidate) ? { previous } : {}),
				};
				writeRecovery(recoveryPath, recovery);
				const outcome = await runSelfUpdate(recovery);
				if (outcome === "interrupted") break;
				continue;
			}
			if (isChildDead(child)) {
				if (!probation) offerRescue();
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
		stopping = true; await rescue?.stop(true); await stop();
		removePidFileIfMatches(rollbackSupervisorPath, process.pid); removePidFileIfMatches(lock, process.pid);
		process.off("SIGINT", shutdown); process.off("SIGTERM", shutdown);
	}
}
