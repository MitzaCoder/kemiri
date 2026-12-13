import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { environmentSetting } from "./environment-aliases.ts";
import { serverSettings } from "./server-settings.ts";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

/** Overrides the whole data directory. */
export const DATA_DIR_ENV = "KEMIRI_DATA_DIR";
/** TCP port for the HTTP + WebSocket server. */
export const PORT_ENV = "KEMIRI_PORT";
/**
	* Interface the HTTP + WebSocket server binds. Loopback by default; `0.0.0.0` (or an interface address) makes it reachable
	* from other machines, which is what a box whose firewall trusts only `tailscale0` needs.
	*/
export const HOST_ENV = "KEMIRI_HOST";
/**
	* The agent directory whose AGENTS.md and skills every conversation is given, like pi's `~/.pi/agent`. Service managers
	* may start the server with a HOME that is not the user's, so this is what makes the directory a choice.
	*/
export const AGENT_DIR_ENV = "KEMIRI_AGENT_DIR";
/**
	* Overrides the harness's own config directory, which holds its SYSTEM.md and APPEND_SYSTEM.md. Deliberately not pi's
	* agent directory: these two files are the harness's, and pi's are left to pi.
	*/
export const CONFIG_DIR_ENV = "KEMIRI_CONFIG_DIR";
/**
	* Overrides Claude Code's home, whose `skills` directory the conversations are also offered. Service managers may start
	* the server with a HOME that is not the user's, so this is what makes the directory a choice.
	*/
export const CLAUDE_DIR_ENV = "KEMIRI_CLAUDE_DIR";
/** Maximum time shutdown waits for in-flight cleanup after closing the HTTP listener. */
export const SHUTDOWN_TIMEOUT_ENV = "KEMIRI_SHUTDOWN_TIMEOUT_MS";
export const DEFAULT_PORT = 7317;
export const DEFAULT_HOSTNAME = "127.0.0.1";
export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;

export type Environment = Readonly<Record<string, string | undefined>>;

export const INSTALL_RECORD_FILENAMES = [".kemiri-install.json", ".aiki-install.json"] as const;

export type InstallRecord = {
	root: string;
	data: string;
	config?: string;
	recordPath: string;
};

export type ResolvedDataDir = {
	path: string;
	source: "env" | "install-record" | "default";
	recordPath?: string;
};

function resolveHome(env: Environment): string {
	const raw = env["HOME"];
	return raw !== undefined && raw.trim().length > 0 ? resolve(raw.trim()) : homedir();
}

function expandHome(path: string, home = homedir()): string {
	if (path === "~") return home;
	if (path.startsWith("~/")) return join(home, path.slice(2));
	return path;
}

function realpathSafe(path: string): string {
	try { return realpathSync(path); } catch { return resolve(path); }
}

/** Reads an installation record (`.kemiri-install.json` or legacy `.aiki-install.json`) from a root directory. */
export function readInstallRecordAt(rootDir: string, home = homedir()): InstallRecord | undefined {
	for (const filename of INSTALL_RECORD_FILENAMES) {
		const recordPath = join(rootDir, filename);
		if (!existsSync(recordPath)) continue;
		let parsed: unknown;
		try {
			parsed = JSON.parse(readFileSync(recordPath, "utf8"));
		} catch (error) {
			throw new Error(`Invalid install record at ${recordPath}; fix it or set ${DATA_DIR_ENV} explicitly.`, { cause: error });
		}
		if (!parsed || typeof parsed !== "object") {
			throw new Error(`Invalid install record at ${recordPath}; fix it or set ${DATA_DIR_ENV} explicitly.`);
		}
		const record = parsed as Record<string, unknown>;
		if (typeof record.data !== "string" || record.data.trim().length === 0) {
			throw new Error(`Install record at ${recordPath} is missing a valid data path; fix it or set ${DATA_DIR_ENV} explicitly.`);
		}
		const root = typeof record.root === "string" && record.root.trim().length > 0
			? resolve(expandHome(record.root.trim(), home))
			: resolve(rootDir);
		const data = resolve(expandHome(record.data.trim(), home));
		const config = typeof record.config === "string" && record.config.trim().length > 0
			? resolve(expandHome(record.config.trim(), home))
			: undefined;
		return { root, data, ...(config !== undefined ? { config } : {}), recordPath };
	}
	return undefined;
}

/**
	* Discovers a local-installer record before falling back to bare default directories.
	* Checks explicit `KEMIRI_INSTALL_DIR`, an enclosing install root around `execPath`, then
	* `${XDG_DATA_HOME:-~/.local/share}/{kemiri,aiki}` using the same canonical/legacy compatibility rule.
	*/
export function discoverInstallRecord(
	env: Environment = serverSettings,
	options: { execPath?: string } = {},
): InstallRecord | undefined {
	const home = resolveHome(env);
	const explicitInstallDir = environmentSetting(env, "KEMIRI_INSTALL_DIR");
	// Agent child shells must never silently rediscover the host installation unless explicitly pointed at it.
	if (env["KEMIRI_CHILD_PROCESS"] === "1" && !explicitInstallDir?.trim()) return undefined;
	if (explicitInstallDir !== undefined && explicitInstallDir.trim().length > 0) {
		return readInstallRecordAt(resolve(expandHome(explicitInstallDir.trim(), home)), home);
	}
	if (options.execPath) {
		const candidates = new Set<string>();
		for (const rawPath of [options.execPath, realpathSafe(options.execPath)]) {
			const currentParent = dirname(dirname(rawPath));
			const releaseParent = dirname(dirname(dirname(rawPath)));
			candidates.add(currentParent);
			candidates.add(releaseParent);
		}
		for (const candidate of candidates) {
			const record = readInstallRecordAt(candidate, home);
			if (record && realpathSafe(record.root) === realpathSafe(candidate)) return record;
		}
	}
	const xdg = env["XDG_DATA_HOME"];
	const base = xdg !== undefined && xdg.trim().length > 0 ? resolve(expandHome(xdg.trim(), home)) : join(home, ".local", "share");
	const canonical = readInstallRecordAt(join(base, "kemiri"), home);
	const legacy = readInstallRecordAt(join(base, "aiki"), home);
	if (canonical && legacy && realpathSafe(canonical.root) !== realpathSafe(legacy.root)) {
		throw new Error("Both kemiri and aiki default installations exist; choose an explicit KEMIRI_DATA_DIR or KEMIRI_INSTALL_DIR (or KEMIRI_ENV_FILE).");
	}
	return canonical ?? legacy;
}

/**
	* `${KEMIRI_DATA_DIR}` when set, else the data directory from an installation record (`.kemiri-install.json`
	* or legacy `.aiki-install.json`), else `${XDG_DATA_HOME:-~/.local/share}/{kemiri,aiki}`.
	*/
export function resolveDataDirWithSource(
	env: Environment = serverSettings,
	options: { execPath?: string } = {},
): ResolvedDataDir {
	const home = resolveHome(env);
	const override = environmentSetting(env, DATA_DIR_ENV);
	if (override !== undefined && override.trim().length > 0) {
		return { path: resolve(expandHome(override.trim(), home)), source: "env" };
	}
	const record = discoverInstallRecord(env, options);
	if (record !== undefined) {
		return { path: record.data, source: "install-record", recordPath: record.recordPath };
	}
	const xdg = env["XDG_DATA_HOME"];
	const base = xdg !== undefined && xdg.trim().length > 0 ? resolve(expandHome(xdg.trim(), home)) : join(home, ".local", "share");
	return { path: defaultProductDirectory(base), source: "default" };
}

export function formatDataDirLog(resolved: ResolvedDataDir): string {
	if (resolved.source === "env") return `Kemiri data: ${resolved.path} (from ${DATA_DIR_ENV})`;
	if (resolved.source === "install-record") return `Kemiri data: ${resolved.path} (from ${resolved.recordPath})`;
	return `Kemiri data: ${resolved.path} (default)`;
}

/**
	* `${KEMIRI_DATA_DIR}` when set, else the install record's data directory, else `${XDG_DATA_HOME:-~/.local/share}/{kemiri,aiki}`.
	*/
export function resolveDataDir(env: Environment = serverSettings, options?: { execPath?: string }): string {
	return resolveDataDirWithSource(env, options).path;
}

/**
	* `${KEMIRI_AGENT_DIR}` when set, else `~/.pi/agent` of the user the server runs as. `~` expands to that user's
	* home, which is not necessarily the one whose files the harness should read.
	*/
export function resolveAgentDir(env: Environment = serverSettings): string {
	const home = resolveHome(env);
	const override = environmentSetting(env, AGENT_DIR_ENV);
	if (override !== undefined && override.trim().length > 0) return resolve(expandHome(override.trim(), home));
	return join(home, ".pi", "agent");
}

/**
	* `${KEMIRI_CONFIG_DIR}` when set, else the install record's config directory, else `${XDG_CONFIG_HOME:-~/.config}/{kemiri,aiki}`:
	* where the harness keeps its own `SYSTEM.md` and `APPEND_SYSTEM.md`, separate from pi's agent directory.
	*/
export function resolveConfigDir(env: Environment = serverSettings, options: { execPath?: string } = {}): string {
	const home = resolveHome(env);
	const override = environmentSetting(env, CONFIG_DIR_ENV);
	if (override !== undefined && override.trim().length > 0) return resolve(expandHome(override.trim(), home));
	const xdg = env["XDG_CONFIG_HOME"];
	const hasExplicitXdgConfig = xdg !== undefined && xdg.trim().length > 0;
	const hasScopedInstallHint = Boolean(environmentSetting(env, "KEMIRI_INSTALL_DIR")?.trim() || env["XDG_DATA_HOME"]?.trim() || options.execPath);
	if (!hasExplicitXdgConfig || hasScopedInstallHint) {
		const record = discoverInstallRecord(env, options);
		if (record?.config) return record.config;
	}
	const base = hasExplicitXdgConfig ? resolve(expandHome(xdg.trim(), home)) : join(home, ".config");
	return defaultProductDirectory(base);
}

/**
	* `${KEMIRI_CLAUDE_DIR}` when set, else `~/.claude` of the user the server runs as: Claude Code's home, whose
	* `skills` directory holds the personal skills, the ones synced from claude.ai, and the installed plugins' skills.
	*/
export function resolveClaudeDir(env: Environment = serverSettings): string {
	const home = resolveHome(env);
	const override = environmentSetting(env, CLAUDE_DIR_ENV);
	if (override !== undefined && override.trim().length > 0) return resolve(expandHome(override.trim(), home));
	return join(home, ".claude");
}

/** KEMIRI_HOST when set, else 127.0.0.1. */
export function resolveHostname(env: Environment = serverSettings): string {
	const raw = environmentSetting(env, HOST_ENV);
	return raw !== undefined && raw.trim().length > 0 ? raw.trim() : DEFAULT_HOSTNAME;
}

export function resolvePort(env: Environment = serverSettings): number {
	const raw = environmentSetting(env, PORT_ENV);
	if (raw === undefined || raw.trim().length === 0) return DEFAULT_PORT;
	const port = Number(raw);
	if (!Number.isInteger(port) || port < 0 || port > 65_535) {
		throw new Error(`${PORT_ENV} must be an integer between 0 and 65535, got "${raw}"`);
	}
	return port;
}

export function resolveShutdownTimeoutMs(env: Environment = serverSettings): number {
	const raw = environmentSetting(env, SHUTDOWN_TIMEOUT_ENV);
	if (raw === undefined || raw.trim().length === 0) return DEFAULT_SHUTDOWN_TIMEOUT_MS;
	const ms = Number(raw);
	if (!Number.isFinite(ms) || ms <= 0) {
		throw new Error(`${SHUTDOWN_TIMEOUT_ENV} must be a positive number of milliseconds, got "${raw}"`);
	}
	return Math.floor(ms);
}

/** The data directory and its subdirectories, private to the user. Idempotent. */
export async function ensureDataDir(dataDir: string): Promise<void> {
	await mkdir(dataDir, { recursive: true, mode: 0o700 });
	await mkdir(join(dataDir, "projects"), { recursive: true, mode: 0o700 });
}

/** No copying or migration: a pre-existing legacy default remains the same backend. */
export function defaultProductDirectory(base: string): string {
	const canonical = join(base, "kemiri"), legacy = join(base, "aiki");
	const populated = (path: string) => existsSync(path) && readdirSync(path).length > 0;
	if (populated(canonical) && populated(legacy) && realpathSync(canonical) !== realpathSync(legacy)) {
		throw new Error("Both kemiri and aiki default directories contain data; choose an explicit KEMIRI_DATA_DIR or KEMIRI_CONFIG_DIR (or KEMIRI_ENV_FILE).");
	}
	if (existsSync(legacy) && (!existsSync(canonical) || (!populated(canonical) && populated(legacy)))) return legacy;
	return canonical;
}
