#!/usr/bin/env bun
import { updateReport } from "../packages/server/src/update-report.ts";
import { RECOVERY_MODE_FILE, RECOVERY_JOURNAL_FILE, readSelfUpdate, updateInProgress } from "../packages/server/src/self-update.ts";
import { statfsSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { defaultProductDirectory, discoverInstallRecord } from "../packages/server/src/data-dir.ts";
import { normalizeEnvironment } from "../packages/server/src/environment-aliases.ts";
import { childEnvironment } from "../packages/server/src/child-environment.ts";
import { packagedResources } from "../packages/server/src/packaged-resources.ts";
import { openNodeSqliteReadOnly } from "../packages/server/src/sqlite-readonly.ts";
import { mkdtempSync } from "node:fs";
import { RECOVERY_DECISION_FILE, ROLLBACK_SUPERVISOR_FILE, type RecoveryModeState, collectUnusedReleases, inspectInstallationStatus, inspectPidFile, superviseInstallation, selectRetainedRelease } from "./installed-supervisor.ts";

import { compareReleaseVersions, fetchChannelRelease, fetchYankedTags, releaseChannel, type UpdateChannel } from "../packages/protocol/src/release-versions.ts";
import type { FailedRelease } from "../packages/protocol/src/server-status.ts";
import { readFailedVersions, recordFailedVersion } from "../packages/server/src/update-failures.ts";

export const BUN_VERSION = "1.4.4";
type Installation = { root: string; config: string; data: string; launcher: string; version: string; channel?: UpdateChannel; release?: string };

/** Resolve before invoking the checksum-verifying installer. Explicit versions always win. */
export async function updateSelection(args: string[], installation: Pick<Installation, "version" | "channel">, transport: typeof fetch = fetch, failed: Readonly<Record<string, FailedRelease>> = {}): Promise<{ version: string; channel: UpdateChannel }> {
	let version: string | undefined;
	let channel = installation.channel || releaseChannel(installation.version);
	for (let i = 0; i < args.length; i++) {
		const option = args[i];
		if (option === "--channel" || option === "--version") {
			const value = args[++i];
			if (!value || value.startsWith("--")) throw new Error(`${option} needs a value`);
			if (option === "--version") version = value;
			else if (value === "pilot" || value === "stable" || value === "rc") channel = value;
			else throw new Error("--channel must be pilot, rc or stable");
		}
	}
	const selected = version ?? (args.includes("--ref") ? installation.version : (await fetchChannelRelease(channel, transport)).version);
	// A halt can make the newest available tag older than the installed one. Only naming a version goes back.
	if (!version && compareReleaseVersions(selected, installation.version) === -1) {
		throw new Error(`No newer ${channel} release available: the newest one, ${selected}, is older than the installed ${installation.version}. Nothing was changed. To go back to it anyway: kemiri update --channel ${channel} --version ${selected}`);
	}
	// A release that failed here is set aside. Only naming it with --version and --force tries it again.
	const failure = Object.hasOwn(failed, selected) ? failed[selected] : undefined;
	if (failure && !(version !== undefined && args.includes("--force"))) {
		throw new Error(`${selected} failed on this computer (${failure.code}: ${failure.summary}). A newer release will be offered normally. To try ${selected} anyway: kemiri update --version ${selected} --force`);
	}
	return { version: selected, channel };
}
const shellQuote = (path: string) => `'${path.replaceAll("'", "'\\''")}'`;
const xml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** Paths are data, not shell source. systemd has its own quoting and percent expansion. */
export function serviceDefinition(installation: Installation, platform: string, path: string): string {
	const launcher = installation.launcher;
	if (/[\r\n\0]/.test(launcher + path)) throw new Error("Service paths cannot contain control characters");
	if (platform === "darwin") return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>io.github.mitzacoder.aiki.local</string>
<key>ProgramArguments</key><array><string>${xml(launcher)}</string><string>start</string></array>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(path)}</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>${xml(join(installation.root, "service.log"))}</string>
<key>StandardErrorPath</key><string>${xml(join(installation.root, "service.log"))}</string>
</dict></plist>\n`;
	const quote = (text: string) => '"' + text.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%").replaceAll("$", () => "$$") + '"';
	return `[Unit]
Description=Kemiri local installation (loopback only)
After=network.target
[Service]
Type=simple
ExecStart=${quote(launcher)} start
Environment=${quote("PATH=" + path)}
Restart=on-failure
RestartSec=3
KillMode=mixed
TimeoutStopSec=30
[Install]
WantedBy=default.target\n`;
}

function metadata(root: string): Installation {
	const installation = JSON.parse(readFileSync(join(root, ".aiki-install.json"), "utf8")) as Installation;
	if (installation.root !== root || readFileSync(join(root, ".aiki-managed"), "utf8").trim() !== "aiki-installer-v1") {
		throw new Error("Not a Kemiri-managed installation");
	}
	return installation;
}
function atomicLink(root: string, name: string, target: string): void {
	const temporary = join(root, `.${name}-${process.pid}`);
	rmSync(temporary, { force: true });
	symlinkSync(target, temporary);
	renameSync(temporary, join(root, name));
}
function atomicText(path: string, text: string, mode = 0o600): void {
	const temporary = `${path}.incoming-${process.pid}`;
	try {
		writeFileSync(temporary, text, { mode, flag: "wx" });
		renameSync(temporary, path);
	} finally { rmSync(temporary, { force: true }); }
}
function running(root: string): boolean {
	try {
		const pid = Number(readFileSync(join(root, "server.pid"), "utf8"));
		if (!Number.isSafeInteger(pid) || pid <= 0) return false;
		process.kill(pid, 0); return true;
	} catch { return false; }
}
function requireStopped(root: string): void {
	if (existsSync(join(root, "supervisor.pid"))) {
		const pid = Number(readFileSync(join(root, "supervisor.pid"), "utf8"));
		let alive = false;
		if (Number.isSafeInteger(pid) && pid > 0) try { process.kill(pid, 0); alive = true; } catch { /* Stale supervisor. */ }
		if (alive && !(normalizeEnvironment(process.env).KEMIRI_UPDATE_CHILD === "1" && process.ppid === pid)) throw new Error("Kemiri is running. Stop its supervisor before changing releases.");
	}
	if (running(root)) throw new Error("Kemiri is running. Stop the foreground process (Ctrl-C) or your user service before changing releases.");
}
async function run(command: string[], options: { env?: Record<string, string | undefined> } = {}): Promise<void> {
	const child = Bun.spawn(command, { stdin: "ignore", stdout: "inherit", stderr: "inherit", env: childEnvironment(options.env) });
	const timer = setTimeout(() => child.kill(), 300_000);
	try { if (await child.exited !== 0) throw new Error(`${command[0]} failed`); }
	finally { clearTimeout(timer); }
}
function servicePath(platform = process.platform): string {
	return platform === "darwin"
		? join(homedir(), "Library/LaunchAgents/io.github.mitzacoder.aiki.local.plist")
		: join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd/user/aiki-local.service");
}
/** Where `kemiri service install` wrote this installation's service definition. */
function recordedServicePath(root: string): string | undefined {
	const record = join(root, ".service-path");
	return existsSync(record) ? readFileSync(record, "utf8") : undefined;
}
async function service(installation: Installation, action: string, print: boolean): Promise<void> {
	if (action !== "install" && action !== "remove") throw new Error("Usage: kemiri service install|remove [--print]");
	if (print) { console.log(serviceDefinition(installation, process.platform, process.env.PATH || "/usr/bin:/bin")); return; }
	const recorded = recordedServicePath(installation.root);
	const path = recorded ?? servicePath();
	const ownFile = recorded !== undefined;
	if (existsSync(path) && !ownFile) throw new Error("Another local Kemiri service exists; refusing to overwrite/remove it");
	if (action === "remove" && !ownFile) { console.log("No service installed by this installation."); return; }
	if (action === "install") {
		const manager = process.platform === "darwin" ? "launchctl" : "systemctl";
		if (!Bun.which(manager)) throw new Error(`No ${manager} user service manager. Continue with kemiri start.`);
		requireStopped(installation.root);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, serviceDefinition(installation, process.platform, process.env.PATH || "/usr/bin:/bin"), { mode: 0o600 });
		writeFileSync(join(installation.root, ".service-path"), path);
	}
	try {
		if (process.platform === "darwin") {
			await run(["launchctl", action === "install" ? "bootstrap" : "bootout", `gui/${process.getuid!()}`, path]);
		} else {
			if (action === "install") await run(["systemctl", "--user", "daemon-reload"]);
			await run(["systemctl", "--user", action === "install" ? "enable" : "disable", "--now", basename(path)]);
		}
	} catch (error) {
		// No session bus / no GUI login is common. Do not strand a failed unit or block uninstall of a stopped app.
		if (running(installation.root)) throw error;
		rmSync(path, { force: true }); rmSync(join(installation.root, ".service-path"), { force: true });
		if (action === "install") throw error;
		console.log("Service manager unavailable; removed this stopped installation's service definition.");
		return;
	}
	if (action === "remove") {
		rmSync(path, { force: true }); rmSync(join(installation.root, ".service-path"), { force: true });
		if (process.platform !== "darwin") await run(["systemctl", "--user", "daemon-reload"]);
	}
	console.log(`User service ${action === "install" ? "installed" : "removed"}.`);
}

function installationLaunchers(_root: string, recorded: string): string[] {
	return [...new Set([basename(recorded) === "aiki" ? join(dirname(recorded), "kemiri") : recorded, join(homedir(), ".local/bin/kemiri")])];
}
function ownsLauncher(path: string, root: string): boolean {
	try { return readFileSync(path, "utf8").includes(`# Aiki launcher: ${root}\n`); } catch { return false; }
}
function requireOwnedLauncher(path: string, root: string): void {
	try { lstatSync(path); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
	if (!ownsLauncher(path, root)) throw new Error(`Unrelated launcher exists at ${path}; refusing to overwrite it`);
}
export function launcherDefinition(root: string): string {
	return `#!/bin/sh
# Aiki launcher: ${root}
# Kemiri launcher: ${root}
export KEMIRI_INSTALL_DIR=${shellQuote(root)}
export PATH=${shellQuote(join(root, "tools/bin"))}:"$PATH"
case "\${1-}" in
  rollback|doctor|bug-report|--rescue)
    if [ "\${1-}" = --rescue ]; then shift; set -- rollback "$@"; fi
    if [ -x "$KEMIRI_INSTALL_DIR/previous/kemiri" ] && [ ! -f "$KEMIRI_INSTALL_DIR/current/scripts/aiki.ts" ]; then
      if ! "$KEMIRI_INSTALL_DIR/current/kemiri" --kemiri-version >/dev/null 2>&1; then
        exec "$KEMIRI_INSTALL_DIR/previous/kemiri" "$@"
      fi
    fi ;;
esac
for binary in "$KEMIRI_INSTALL_DIR/current/kemiri" "$KEMIRI_INSTALL_DIR/current/aiki"; do
	if [ -x "$binary" ]; then
		if [ "\${1-}" = --version ]; then
			if identity=$("$binary" --kemiri-version 2>/dev/null); then
				case "$identity" in "Kemiri "*) printf '%s\n' "$identity"; exit 0 ;; esac
			fi
		fi
		exec "$binary" "$@"
	fi
done
if [ "\${1-}" = tailscale ]; then
	export BUN_RUNTIME_TRANSPILER_CACHE_PATH=0
fi
exec ${shellQuote(join(root, `runtime/bun-${BUN_VERSION}/bin/bun`))} "$KEMIRI_INSTALL_DIR/current/scripts/aiki.ts" "$@"
`;
}

/** The launcher uses the same installation metadata for both runtimes; --version always probes the executable itself. */
export function installedCliRequested(args: string[]): boolean {
	return ! ["--version", "--kemiri-version"].includes(args[0] ?? "") && (Boolean(normalizeEnvironment(process.env).KEMIRI_INSTALL_DIR) || args[0] === "activate" || args[0] === "uninstall");
}

async function installedServerEntry(root: string, settings: Readonly<Record<string, string | undefined>>, args: string[]): Promise<void> {
	const { runServerEntry } = packagedResources.release
		? await import("../packages/server/src/main.ts")
		: await import(join(realpathSync(join(root, "current")), "packages/server/src/main.ts"));
	await runServerEntry(settings, args);
}

type ProjectStore = { path: string; folder: string; name: string; schema?: number };

/** Inspect stores, not backup filenames: copies can expire and newly created stores have none. No `schema`: unreadable. */
function projectStores(data: string): ProjectStore[] {
	const projects = join(data, "projects");
	const stores: ProjectStore[] = [];
	if (!existsSync(projects)) return stores;
	for (const project of readdirSync(projects, { withFileTypes: true })) {
		if (!project.isDirectory()) continue;
		const folder = join(projects, project.name);
		const path = join(folder, "session.sqlite");
		let name = project.name;
		try { name = String((JSON.parse(readFileSync(join(folder, "project.json"), "utf8")) as { name?: unknown }).name || name); }
		catch { /* The folder name identifies it. */ }
		try {
			const file = lstatSync(path, { throwIfNoEntry: false });
			if (!file) continue;
			if (!file.isFile()) throw new Error("Not a session file");
			const db = openNodeSqliteReadOnly(path);
			try {
				const version = db.prepare("SELECT version FROM durable_schema WHERE singleton = 1").get()?.version;
				stores.push({ path, folder, name, ...(typeof version === "number" ? { schema: version } : {}) });
			} finally { db.close(); }
		} catch { stores.push({ path, folder, name }); }
	}
	return stores;
}

/** Stores which are not the schema pilot.8 reads, for `kemiri doctor`. */
export function rollbackWarnings(data: string): string[] {
	return projectStores(data).filter(store => store.schema !== 2)
		.map(store => `${JSON.stringify(store.path)} (${store.schema === undefined ? "could not verify" : `schema ${store.schema}`})`);
}

// What releases can read. Extend these when a release changes what the session stores hold.
/** Older releases read only schema 2 (pi before 1.10). */
const FIRST_SCHEMA_3_READER = "v0.1.0-pilot.9";
/** Older releases have no `pi.codemode.deadline` task (pi before 1.11). */
const FIRST_DEADLINE_TASK_READER = "v0.1.0-pilot.11";

/** The complete schema-2 copy made when this store was converted. Never guesses between several. */
function copyBeforeConversion(store: ProjectStore): string | undefined {
	const isCopy = (name: string) => name.startsWith("session.sqlite.schema-2-") && name.endsWith(".backup") && existsSync(join(store.folder, name));
	try {
		const db = openNodeSqliteReadOnly(store.path);
		try {
			const recorded = db.prepare("SELECT name FROM kemiri_upgrade_copies").all().map(row => String(row.name)).filter(isCopy);
			if (recorded.length === 1) return recorded[0];
		} finally { db.close(); }
	} catch { /* No record to read: the files beside the store are all there is. */ }
	const copies = readdirSync(store.folder).filter(isCopy);
	return copies.length === 1 ? copies[0] : undefined;
}

function unfinishedDeadlines(store: ProjectStore): boolean {
	try {
		const db = openNodeSqliteReadOnly(store.path);
		try { return db.prepare("SELECT 1 FROM tasks WHERE kind = 'pi.codemode.deadline' AND status != 'terminal'").get() !== undefined; }
		finally { db.close(); }
	} catch { return false; }
}

function localMinute(copy: string): string | undefined {
	const match = /\.schema-2-(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2}\.\d{3}Z)-/.exec(copy);
	if (!match) return undefined;
	const date = new Date(`${match[1]}:${match[2]}:${match[3]}`);
	const two = (value: number) => String(value).padStart(2, "0");
	return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

export type RollbackAdvice = {
	/** Commands to run with Kemiri stopped, one project each. Empty when `target` needs no older copy. */
	restore: { name: string; copiedAt?: string; command: string }[];
	/** What else to know about `target` and these projects. */
	notes: string[];
};

/** What going back to `target` needs, from what each project store really holds. Run restore commands with Kemiri stopped. */
export function rollbackAdvice(data: string, target: string, now = Date.now()): RollbackAdvice {
	const stores = projectStores(data);
	const order = compareReleaseVersions(target, FIRST_SCHEMA_3_READER);
	if (order === undefined) return { restore: [], notes: [`Kemiri cannot tell which projects ${target} can read. If one does not open, update again.`] };
	const restore: RollbackAdvice["restore"] = [];
	const notes: string[] = [];
	if (order === -1) {
		const kept = `newer-${new Date(now).toISOString().replace(/\D/g, "").slice(0, 14)}`;
		for (const store of stores) {
			if (store.schema === 2) continue;
			if (store.schema === undefined) {
				notes.push(`Could not check "${store.name}" (${store.folder}). Delete nothing there. If ${target} cannot open it, see docs/RELEASE.md.`);
				continue;
			}
			const copy = copyBeforeConversion(store);
			if (!copy) {
				notes.push(`${target} cannot open "${store.name}": there is no older copy to put back, or more than one. Leave its files where they are; it opens again when you update.`);
				continue;
			}
			const copiedAt = localMinute(copy);
			restore.push({ name: store.name, ...(copiedAt ? { copiedAt } : {}),
				// Whichever sidecars exist when this runs must leave: beside the older copy they would damage it.
				command: `cd ${shellQuote(store.folder)} && mkdir ${kept} && mv session.sqlite ${kept}/ && { mv session.sqlite-wal session.sqlite-shm session.sqlite-journal ${kept}/ 2>/dev/null; cp -p ${shellQuote(copy)} session.sqlite; }` });
		}
		if (restore.length === 0 && notes.length === 0) notes.push(`None of your projects was converted, so ${target} can read them and there is nothing to restore.`);
		return { restore, notes };
	}
	notes.push(`${target} reads your projects as they are. Do not put back any older copy.`);
	if (compareReleaseVersions(target, FIRST_DEADLINE_TASK_READER) === -1) {
		for (const store of stores.filter(unfinishedDeadlines)) {
			notes.push(`One exception: in "${store.name}", a script with a time limit was still waiting when Kemiri stopped. ${target} cannot finish it. If that chat stays busy, press Stop there.`);
		}
	}
	return { restore, notes };
}

/**
 * How to stop and start Kemiri. The user service commands work only while this installation's service definition exists:
 * `kemiri service remove` deletes it, so without one the steps name the terminal and `kemiri service install`.
 */
export function serviceSteps(root: string, platform: string = process.platform): { stop: string[]; start: string[] } {
	const definition = recordedServicePath(root);
	if (definition === undefined || !existsSync(definition)) {
		return {
			stop: ["   Press Ctrl-C in the terminal that runs kemiri start."],
			start: ["   In this terminal:            kemiri start", "   Or as a background service:  kemiri service install"],
		};
	}
	const manager = platform === "darwin"
		? { stop: "launchctl bootout gui/$(id -u)/io.github.mitzacoder.aiki.local", start: `launchctl bootstrap gui/$(id -u) ${shellQuote(definition)}` }
		: { stop: "systemctl --user stop aiki-local.service", start: "systemctl --user start aiki-local.service" };
	return {
		stop: [`   With the background service:  ${manager.stop}`, "   Without it:                   press Ctrl-C in the terminal that runs kemiri start"],
		start: [`   With the background service:  ${manager.start}`, "   Without it:                   kemiri start"],
	};
}

/** `kemiri status` while an update is paused: no server runs, and `kemiri start` would not change that. */
function pausedUpdateStatus(root: string, url: string, supervised: boolean): string[] {
	let mode: RecoveryModeState | undefined;
	try { mode = JSON.parse(readFileSync(join(root, RECOVERY_MODE_FILE), "utf8")) as RecoveryModeState; }
	catch { /* Unreadable: offer no choice. */ }
	const choices = [
		...(mode?.options.includes("keep_data") ? ["  kemiri rollback --keep-data        keeps recent work; the older version might not open upgraded projects"] : []),
		...(mode?.options.includes("restore_backups") ? ["  kemiri rollback --restore-backups  restores the backups; later work is set aside"] : []),
	];
	const lines = [mode ? `The update to ${mode.toVersion} failed and is paused. Kemiri could not go back to ${mode.fromVersion} by itself.` : "An update is paused."];
	// The supervisor serves the recovery page, so there is none to read while it is stopped.
	if (supervised) lines.push(`Read the recovery page on this computer: ${url}`);
	if (choices.length === 0) return [...lines, "It needs inspection. Leave Kemiri paused and ask for help; kemiri bug-report previews a report."];
	lines.push("Then run one of:", ...choices);
	if (!supervised) lines.push("Kemiri is stopped. After choosing, start it:", ...serviceSteps(root).start);
	return lines;
}

/** For a running Kemiri which cannot go back by itself. */
function stopThenRollback(root: string, reason: string): string {
	const { stop, start } = serviceSteps(root);
	return [`${reason} Nothing was changed. Do this:`, "", "1. Stop Kemiri.", ...stop,
		"2. Go back, and read what it prints:", "   kemiri rollback",
		"3. Start Kemiri again, after anything step 2 asks you to restore.", ...start].join("\n");
}

export async function runInstalledCli(args: string[]): Promise<void> {
	const [requested = "help", ...rest] = args;
	const command = requested === "--version" || requested === "--kemiri-version" ? "version" : requested;
	const tailnetPair = command === "pair" && rest.includes("--tailscale");
	if (command === "activate") {
		const [installDir, configDir, version, launcher, selectedChannel, releaseName = version] = rest;
		if (!installDir || !configDir || !version || !launcher) throw new Error("Incomplete activation");
		const root = resolve(installDir), config = resolve(configDir);
		if (selectedChannel && selectedChannel !== "pilot" && selectedChannel !== "stable" && selectedChannel !== "rc") throw new Error("Invalid update channel");
		if (![version, `${version}-bun`, `${version}-binary`].includes(releaseName)) throw new Error("Invalid release directory");
		const old = existsSync(join(root, ".aiki-install.json")) ? metadata(root) : undefined;
		const launchers = installationLaunchers(root, old?.launcher ?? resolve(launcher));
		for (const path of launchers) requireOwnedLauncher(path, root);
		const changed = old?.version !== version || (old.release ?? old.version) !== releaseName;
		if (changed) requireStopped(root);
		if (old && changed && existsSync(join(root, "current"))) atomicLink(root, "previous", `releases/${old.release ?? old.version}`);
		atomicLink(root, "current", `releases/${releaseName}`);
		const installation: Installation = { root, config: old?.config ?? config, data: old?.data ?? join(root, "data"), version, launcher: launchers[0]!, ...(releaseName !== version ? { release: releaseName } : {}),
			channel: (selectedChannel as UpdateChannel | undefined) || old?.channel || releaseChannel(version) };
		atomicText(join(root, ".aiki-install.json"), JSON.stringify(installation, null, 2));
		mkdirSync(installation.config, { recursive: true });
		const configFile = join(installation.config, "server.env");
		if (!existsSync(configFile)) writeFileSync(configFile, "# Local Kemiri server settings\n", { mode: 0o600, flag: "wx" });
		for (const path of launchers) {
			mkdirSync(dirname(path), { recursive: true });
			atomicText(path, launcherDefinition(root), 0o755);
		}
		// Remove only launchers this installation owns; never touch an unrelated aiki command.
		for (const path of new Set([join(homedir(), ".local/bin/aiki"), ...(old?.launcher && basename(old.launcher) === "aiki" ? [old.launcher] : [])])) {
			if (ownsLauncher(path, root)) rmSync(path, { force: true });
		}
		if (old && old.launcher !== installation.launcher && existsSync(join(root, ".service-path"))) {
			const path = readFileSync(join(root, ".service-path"), "utf8");
			const definition = readFileSync(path, "utf8");
			atomicText(path, definition.replaceAll(old.launcher, installation.launcher));
		}
		// Retain just current and previous; do not collect data/config or unknown top-level paths.
		collectUnusedReleases(root);
		console.log(`Kemiri ${version} activated.`); return;
	}
	const processEnv = normalizeEnvironment(process.env);
	const discovered = !processEnv.KEMIRI_INSTALL_DIR && command !== "uninstall" ? discoverInstallRecord(processEnv) : undefined;
	const root = resolve(command === "uninstall" ? rest[0]! : processEnv.KEMIRI_INSTALL_DIR || discovered?.root || defaultProductDirectory(process.env.XDG_DATA_HOME || join(homedir(), ".local/share")));
	const installation = metadata(root);
	// Use T82's one environment boundary and private loader, not mutable process settings.
	const { loadServerEnv, resolvedServerConfig } = await import("../packages/server/src/server-env.ts");
	const settings = loadServerEnv({
		...childEnvironment(),
		KEMIRI_ENV_FILE: join(installation.config, "server.env"),
		KEMIRI_DATA_DIR: installation.data,
		KEMIRI_INSTALL_DIR: root,
		KEMIRI_UPDATE_SUPERVISED: normalizeEnvironment(process.env).KEMIRI_UPDATE_CHILD === "1" ? "1" : undefined,
		// Only a supervisor that checks and can return from an update sets this; older ones leave the server's old startup gate in place.
		KEMIRI_SUPERVISOR_PROTOCOL: processEnv.KEMIRI_UPDATE_CHILD === "1" && processEnv.KEMIRI_SUPERVISOR_PROTOCOL === "2" ? "2" : undefined,
		KEMIRI_CONFIG_DIR: installation.config,
		KEMIRI_HOST: "127.0.0.1",
		KEMIRI_WEB_DIR: packagedResources.web ? "embedded" : join(root, "current/apps/web/build"),
		...(!installation.version.startsWith("ref-") ? {
			KEMIRI_INSTALLED_VERSION: installation.version,
			KEMIRI_UPDATE_CHANNEL: installation.channel || releaseChannel(installation.version),
		} : {}),
		...(normalizeEnvironment(process.env).KEMIRI_PORT ? { KEMIRI_PORT: normalizeEnvironment(process.env).KEMIRI_PORT } : {}),
	}, { readOnly: command === "bug-report" || command === "doctor" || command === "self-test" || command === "tailscale" || tailnetPair });
	const port = settings.KEMIRI_PORT || "7317";
	if (command !== "auth" && command !== "pair" && (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)) throw new Error("KEMIRI_PORT must be 1–65535");
	const url = `http://127.0.0.1:${port}`;
	switch (command) {
		case "start": {
			const effective = resolvedServerConfig(settings);
			const recordPath = join(root, ".aiki-install.json");
			if (normalizeEnvironment(process.env).KEMIRI_UPDATE_CHILD !== "1") {
				console.log(`Kemiri data: ${effective.dataDir} (from ${recordPath})\nKemiri config: ${effective.configDir}`);
				// A stage-only update never rewrites the launcher. Refresh only our own
				// script when the promoted supervisor takes over, never during probation.
				if (!existsSync(join(root, RECOVERY_JOURNAL_FILE)) && !existsSync(join(root, RECOVERY_MODE_FILE)) && ownsLauncher(installation.launcher, root)) {
					const script = launcherDefinition(root);
					if (readFileSync(installation.launcher, "utf8") !== script) atomicText(installation.launcher, script, 0o755);
				}
				await superviseInstallation(installation, settings);
				break;
			}
			requireStopped(root);
			const existingServerPid = inspectPidFile(join(root, "server.pid"));
			if (existingServerPid.state === "dead") rmSync(join(root, "server.pid"), { force: true });
			try { writeFileSync(join(root, "server.pid"), String(process.pid), { mode: 0o600, flag: "wx" }); }
			catch { throw new Error("server.pid already exists. If a previous process crashed, confirm it is stopped before removing this stale file."); }
			process.on("exit", () => { try { rmSync(join(root, "server.pid")); } catch { /* already removed */ } });
			console.log(`Kemiri data: ${effective.dataDir} (from ${recordPath})\nKemiri config: ${effective.configDir}`);
			// Resolve the selected release now; a running process never changes imports underneath itself.
			await installedServerEntry(root, settings, []); break;
		}
		case "auth": {
			// Explicit env-file/data settings identify this installation even in an agent child shell.
			await installedServerEntry(root, settings, ["auth", ...rest]); break;
		}
		case "tailscale":
			await installedServerEntry(root, settings, ["tailscale", ...rest]); break;
		case "health-check":
			await installedServerEntry(root, settings, ["auth", "health-check", JSON.stringify({ type: "server.status", id: "installed-health" })]); break;
		case "open":
			console.log(url);
			if (normalizeEnvironment(process.env).KEMIRI_NO_BROWSER === "1") break;
			if (process.platform === "darwin") await run(["open", url]);
			else if (Bun.which("xdg-open")) await run(["xdg-open", url]);
			else console.log("Open this URL in a browser on this machine.");
			break;
		case "pair": {
			if (tailnetPair) { await installedServerEntry(root, settings, ["pair", ...rest]); break; }
			// Delegate enrollment to the existing owner-only socket; no HTTP management or new auth protocol.
			const response = await fetch("http://localhost/", {
				unix: join(installation.data, "auth.sock"), method: "POST",
				headers: { "content-type": "application/json" }, body: JSON.stringify({ args: ["pair", "--local"] }),
				signal: AbortSignal.timeout(10000),
			});
			const grant = await response.json() as { url?: string; expiresAt?: string; error?: { code: string } };
			if (!response.ok || !grant.url) throw new Error(`Pairing failed: ${grant.error?.code || "invalid owner response"}`);
			const link = new URL(grant.url);
			if (link.protocol !== "http:" || link.hostname !== "127.0.0.1" || link.pathname !== "/pair") throw new Error("Owner socket returned an invalid local pairing URL.");
			console.log(JSON.stringify({ url: grant.url, code: link.hash.slice("#bootstrap=".length), expiresAt: grant.expiresAt }, null, 2));
			break;
		}
		case "status": {
			const server = inspectPidFile(join(root, "server.pid"));
			const supervisor = inspectPidFile(join(root, "supervisor.pid"));
			if (existsSync(join(root, RECOVERY_MODE_FILE))) {
				console.log(pausedUpdateStatus(root, url, supervisor.state === "alive").join("\n"));
				process.exitCode = 1;
				break;
			}
			if (server.state === "alive" && (supervisor.state === "dead" || supervisor.state === "missing")) {
				console.log(`Server PID ${server.pid} is alive, but the supervisor is not running. Run kemiri start to recover.`);
				process.exitCode = 1;
				break;
			}
			try {
				const response = await fetch(`${url}/aiki-local.json`, { signal: AbortSignal.timeout(2000) });
				if (!response.ok || (await response.json() as { local?: boolean }).local !== true) throw new Error("Not a Kemiri local server");
				console.log(`Running at ${url}; selected release ${installation.version}`);
			} catch {
				const state = await inspectInstallationStatus(installation);
				if (state.supervisor.state === "alive" && state.server.state !== "alive") {
					console.log(`Supervisor (PID ${state.supervisor.pid}) is running, but the Kemiri server is not running (not responding at ${url}). Run kemiri start to recover or inspect your user service.`);
				} else if (state.supervisor.state === "alive" && state.server.state === "alive") {
					console.log(`Supervisor (PID ${state.supervisor.pid}) and server (PID ${state.server.pid}) are running, but Kemiri is not responding at ${url} (starting up or unresponsive). Run kemiri start to recover if it stays unresponsive.`);
				} else {
					console.log(`Not responding at ${url}. Run kemiri start or inspect your user service.`);
				}
				process.exitCode = 1;
			}
			break;
		}
		case "version": console.log(`Kemiri ${installation.version}\nBun ${Bun.version} (pinned ${BUN_VERSION})`); break;
		case "bug-report": {
			const report = updateReport(root, installation.data, installation.version);
			console.log(report);
			if (rest.includes("--save")) writeFileSync("kemiri-report.md", report, { flag: "wx", mode: 0o600 });
			if (rest.includes("--issue")) console.log(`https://github.com/MitzaCoder/kemiri/issues/new?title=Update%20failure&body=${encodeURIComponent(report)}`);
			if (rest.includes("--copy")) {
				const cmd = process.platform === "darwin" ? ["pbcopy"] : Bun.which("wl-copy") ? ["wl-copy"] : ["xclip", "-selection", "clipboard"];
				const copy = Bun.spawn(cmd, { env: childEnvironment(), stdin: new Blob([report]), stdout: "ignore", stderr: "inherit" });
				if (await copy.exited) throw new Error("Clipboard unavailable. Select the report above instead.");
			}
			console.error("Options: --copy, --save (kemiri-report.md), --issue (GitHub draft link). Nothing sent.");
			break;
		}
		case "doctor": {
			console.log(updateReport(root, installation.data, installation.version));
			const state = await inspectInstallationStatus(installation);
			console.log(`Supervisor: ${state.supervisor.state}; server: ${state.server.state}; healthy: ${state.healthy}`);
			const disk = statfsSync(existsSync(installation.data) ? installation.data : root);
			console.log(`Free disk: ${Math.floor(disk.bavail * disk.bsize / 1048576)} MiB`);
			console.log("Quarantine:", Object.keys(readFailedVersions(join(installation.data, "release-updates.json"))).join(", ") || "none");
			console.log("Previous:", existsSync(join(root, "previous/.ready")) ? readFileSync(join(root, "previous/.ready"), "utf8").trim() : "none");
			const warnings = rollbackWarnings(installation.data);
			console.log("Project stores:", warnings.some(line => line.endsWith("(could not verify)")) ? "some could not open" : "readable", ...warnings);
			console.log(`Kemiri ${installation.version}; Bun ${Bun.version}; ${process.platform}/${process.arch}\nData: ${installation.data}\nConfig: ${installation.config}\nLocal URL: ${url} (loopback only; use kemiri pair for device sign-in)`);
			for (const [tool, hint] of [["git", "repository operations"], ["gh", "optional GitHub pull requests"], ["jj", "isolated workers"], ["tailscale", "future phone access"], ["zellij", "persistent app terminals"], ["ffprobe", "optional video metadata"]]) {
				const executable = Bun.which(tool!);
				console.log(`${tool}: ${executable || `missing — needed for ${hint}`}`);
				if (!executable) continue;
				try {
					await run([tool!, tool === "tailscale" ? "version" : tool === "ffprobe" ? "-version" : "--version"]);
					if (tool === "git") {
						const { verbatimPatchIdSupported } = await import("../packages/server/src/task-changes.ts");
						if (!await verbatimPatchIdSupported()) {
							console.log("Workspace cleanup: git patch-id --verbatim unavailable. Comparing rewritten changes needs Git 2.38 or newer.");
						}
					}
				} catch { console.log(`${tool}: version check failed; setup can continue.`); }
			}
			try { const listener = Bun.listen({ hostname: "127.0.0.1", port: Number(port), socket: { data() {} } }); listener.stop(); console.log(`Port ${port}: free`); }
			catch { console.log(`Port ${port}: in use; kemiri status checks whether it is Kemiri. Set KEMIRI_PORT for another port.`); }
			console.log("Tailscale alone is not authentication. Do not expose this server to the network."); break;
		}
		case "stage-update":
		case "update": {
			if (command === "update") requireStopped(root);
			console.log("Back up your data first: rollback changes code, not database migrations. Restart manually after update.");
			const selection = await updateSelection(rest, installation, fetch, readFailedVersions(join(installation.data, "release-updates.json")));
			// The in-app action names yesterday's cached tag. Recheck before any download.
			if (command === "stage-update" && (await fetchYankedTags()).has(selection.version)) {
				throw new Error(`Updates to ${selection.version} are paused on this platform.`);
			}
			// A host shell cannot read Bun\'s embedded filesystem. Unpack only this script into an owned 0700 directory.
			const temporary = packagedResources.installer ? mkdtempSync(join(root, ".update-")) : undefined;
			try {
				const installer = temporary ? join(temporary, "install.sh") : join(root, "current/install.sh");
				if (temporary) writeFileSync(installer, await Bun.file(packagedResources.installer!).arrayBuffer().then(bytes => new Uint8Array(bytes)), { mode: 0o600 });
				await run(["sh", installer, "--dir", root, "--no-service", ...rest.filter(argument => argument !== "--force"),
					"--version", selection.version, "--channel", selection.channel, ...(command === "stage-update" ? ["--stage-only"] : [])]);
			} finally { if (temporary) rmSync(temporary, { recursive: true, force: true }); }
			break;
		}
		case "self-test": {
			// Run by a running release against a staged candidate before it stops. Reads clones of real stores, writes only scratch files.
			const { runSelfTest } = await import("../packages/server/src/self-test.ts");
			const dataFlag = rest.indexOf("--data");
			const report = await runSelfTest({ dataDir: dataFlag >= 0 ? resolve(rest[dataFlag + 1] ?? "") : installation.data, simulate: processEnv.KEMIRI_SELF_TEST_SIMULATE });
			console.log(JSON.stringify(report));
			if (!report.ok) process.exitCode = 1;
			break;
		}
		case "rollback": {
			const modePath = join(root, RECOVERY_MODE_FILE);
			const supervisor = inspectPidFile(join(root, "supervisor.pid"));
			if (existsSync(modePath)) {
				const mode = JSON.parse(readFileSync(modePath, "utf8")) as RecoveryModeState;
				const choice = rest.length === 1 && rest[0] === "--keep-data" ? "keep_data" : rest.length === 1 && rest[0] === "--restore-backups" ? "restore_backups" : undefined;
				if (!choice || !mode.options.includes(choice)) throw new Error(`Recovery paused. Review the data choices at ${url} before continuing.`);
				atomicText(join(root, RECOVERY_DECISION_FILE), JSON.stringify({ attempt: mode.attempt, choice }));
				console.log(supervisor.state === "alive" ? "Recovery requested. Check kemiri status." : "Choice saved. Run kemiri start.");
				break;
			}
			if (rest.length) throw new Error("No recovery decision pending. Run kemiri rollback without flags.");
			const journalPath = join(root, RECOVERY_JOURNAL_FILE);
			if (supervisor.state === "alive") {
				const current = realpathSync(join(root, "current"));
				if (!existsSync(join(root, "previous/.ready")) && !existsSync(journalPath)) throw new Error("No previous release retained");
				let takesRequests = false;
				try { takesRequests = readFileSync(join(root, ROLLBACK_SUPERVISOR_FILE), "utf8") === String(supervisor.pid); } catch { /* An older supervisor leaves none. */ }
				if (!takesRequests) {
					if (updateInProgress(readSelfUpdate(root)?.phase ?? "idle")) throw new Error("An update is still running. Wait for it to finish, then run kemiri rollback again. Nothing was changed.");
					throw new Error(stopThenRollback(root, "Kemiri has not been fully restarted since the update, so it cannot go back while it runs."));
				}
				// While a release is on trial the journal names what it replaced; `previous` still names the one before.
				let target: string | undefined;
				try { target = (JSON.parse(readFileSync(journalPath, "utf8")) as { state: { fromVersion: string } }).state.fromVersion; } catch { /* Not on trial. */ }
				target ??= readFileSync(join(root, "previous/.ready"), "utf8").trim();
				const advice = rollbackAdvice(installation.data, target);
				if (advice.restore.length) throw new Error(stopThenRollback(root, `${target} cannot open the projects a newer release converted. Their older copies must be put back while Kemiri is stopped.`));
				const until = Date.now() + 45000;
				atomicText(join(root, "rollback-request.json"), JSON.stringify({ pid: supervisor.pid, version: installation.version, until }));
				while (Date.now() < until) {
					await Bun.sleep(200);
					if (existsSync(modePath)) throw new Error(`Recent work needs a decision. Open ${url}`);
					if (realpathSync(join(root, "current")) !== current) break;
				}
				if (realpathSync(join(root, "current")) === current) throw new Error("Rollback not confirmed. Check kemiri status before retrying.");
				console.log([`Going back to ${target}. Check kemiri status in a moment.`, ...advice.notes].join("\n"));
				break;
			}
			if (existsSync(journalPath)) throw new Error("Run kemiri start to finish update recovery first.");
			requireStopped(root);
			if (!existsSync(join(root, "previous"))) throw new Error("No previous release retained");
			const previous = realpathSync(join(root, "previous"));
			const current = realpathSync(join(root, "current"));
			const rejected = installation.version;
			selectRetainedRelease(installation, previous, current);
			if (rejected !== installation.version) recordFailedVersion(join(installation.data, "release-updates.json"), rejected, { phase: "rollback", code: "manual", summary: "Rolled back manually." });
			const advice = rollbackAdvice(installation.data, installation.version);
			const lines = [`Selected ${installation.version}. Your data was not changed.`];
			if (advice.restore.length) {
				const count = advice.restore.length === 1 ? "1 project" : `${advice.restore.length} projects`;
				lines.push("", `Do not start Kemiri yet. ${installation.version} cannot open ${count} that a newer release converted.`,
					"Each command keeps the newer files in a folder beside the project, then puts the older copy back.",
					"Anything added to a project after its copy was made will not be in it.");
				for (const project of advice.restore) lines.push("", `# ${project.name.replace(/\s+/g, " ")}${project.copiedAt ? ` (copy made ${project.copiedAt})` : ""}`, project.command);
				lines.push("", ...advice.notes, ...(advice.notes.length ? [""] : []), "Then start Kemiri:");
			} else lines.push(...advice.notes, "Start Kemiri:");
			console.log([...lines, ...serviceSteps(root).start].join("\n"));
			break;
		}
		case "service": await service(installation, rest[0] || "", rest.includes("--print")); break;
		case "uninstall": {
			if (existsSync(join(root, ".service-path"))) await service(installation, "remove", false);
			requireStopped(root);
			for (const path of [...installationLaunchers(root, installation.launcher), join(homedir(), ".local/bin/aiki")]) {
				if (existsSync(path) && ownsLauncher(path, root)) rmSync(path);
			}
			for (const path of ["current", "previous", "releases", "runtime", "tools", "server.pid", "supervisor.pid", "self-update.json", "self-update-recovery.json", ROLLBACK_SUPERVISOR_FILE, "service.log"]) rmSync(join(root, path), { recursive: true, force: true });
			// Only the installer’s mkdtemp directories and interrupted atomic state writes.
			for (const entry of readdirSync(root, { withFileTypes: true })) {
				const staging = entry.isDirectory() && entry.name.startsWith(".update-") &&
					readdirSync(join(root, entry.name)).every(name => name === "install.sh");
				const incoming = entry.isFile() && /^(?:self-update\.json\.\d+\.[0-9a-f]{12}\.incoming|self-update-recovery\.json\.incoming-\d+)$/.test(entry.name);
				if (staging || incoming) rmSync(join(root, entry.name), { recursive: staging, force: true });
			}
			if (rest[1] === "1") {
				rmSync(installation.data, { recursive: true, force: true });
				rmSync(installation.config, { recursive: true, force: true });
				rmSync(join(root, ".aiki-install.json"), { force: true });
				rmSync(join(root, ".aiki-managed"), { force: true });
			}
			console.log(rest[1] === "1" ? "Uninstalled and purged Kemiri data/config. Repositories were not touched." : "Uninstalled. Data and config kept. Re-run the installer to reinstall."); break;
		}
		default: console.log("Usage: kemiri start|open|pair|auth|status|update|rollback|bug-report|self-test|version|doctor|tailscale|service install|remove\nSee docs/INSTALL.md. Stop Kemiri before a manual update.");
	}
}
if (import.meta.main) {
	try { await runInstalledCli(process.argv.slice(2)); }
	catch (error) { console.error(`kemiri: ${error instanceof Error ? error.message : error}`); process.exitCode = 1; }
}
