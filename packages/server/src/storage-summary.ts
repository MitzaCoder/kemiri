/** One idle measurement per backend. Socket reads only see the last completed summary. */
import { StorageSummarySchema, type StorageSummary } from "@kemiri/protocol";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { realpath, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { Check } from "typebox/value";
import { childEnvironment } from "./child-environment.ts";
import { errorMessage } from "./errors.ts";
import { readJsonFile, writeFileAtomic, writeJsonFile } from "./fs-json.ts";
import type { StorageInputs, StorageSnapshot } from "./storage-measure.ts";

const INTERVAL_MS = 15 * 60_000;
const PASS_TIMEOUT_MS = 5 * 60_000;
export const STORAGE_MEASURE_CHILD = "--kemiri-measure-storage";

/** Only count siblings of the running deployment, never an arbitrary deploy status file's neighbours. */
export async function releaseDirectory(root: string) {
	const path = await realpath(root).catch(() => undefined);
	return path && basename(dirname(path)) === "releases" ? dirname(path) : undefined;
}

export type IdleCommandLookup = {
	which?: (command: string) => string | null;
	exists?: (path: string) => boolean;
};

export function idleCommand(platform = process.platform, lookup: IdleCommandLookup = {}): string[] {
	const which = lookup.which ?? (command => Bun.which(command));
	const exists = lookup.exists ?? existsSync;
	let priority: string[] = [];
	if (platform === "darwin") {
		const taskpolicy = ["/usr/sbin/taskpolicy", "/usr/bin/taskpolicy"].find(exists) ?? which("taskpolicy");
		if (taskpolicy) priority = [taskpolicy, "-b"];
	} else if (which("ionice")) {
		priority = ["ionice", "-c", "3"];
	}
	return which("nice") ? [...priority, "nice", "-n", "19"] : priority;
}

export async function measureAtIdle(input: StorageInputs, signal: AbortSignal): Promise<StorageSnapshot> {
	signal.throwIfAborted();
	const compiled = Bun.main.startsWith("/$bunfs/");
	const [command, ...args] = [...idleCommand(), process.execPath,
		...(compiled ? [STORAGE_MEASURE_CHILD] : ["--no-env-file", join(import.meta.dir, "storage-measure.ts")])];
	const child = spawn(command!, args, { env: childEnvironment(), detached: true, stdio: ["pipe", "pipe", "ignore"] });
	const kill = () => {
		// Git inherits the child's idle policy and process group. Stop both before admitting another pass.
		if (child.pid === undefined) return;
		try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
	};
	signal.addEventListener("abort", kill, { once: true });
	try {
		const chunks: Buffer[] = [];
		child.stdout.on("data", chunk => chunks.push(chunk));
		const done = new Promise<void>((resolve, reject) => {
			child.on("error", reject);
			child.on("close", code => code === 0 ? resolve() : reject(signal.reason ?? new Error(`Storage measurement exited ${code}`)));
		});
		child.stdin.on("error", () => { /* An early exit is reported by close. */ });
		child.stdin.end(JSON.stringify(input));
		await done;
		return JSON.parse(Buffer.concat(chunks).toString());
	} finally { signal.removeEventListener("abort", kill); }
}

type Options = {
	dataDir: string;
	inputs: () => Promise<Omit<StorageInputs, "dataDir">>;
	onChange: (summary: StorageSummary) => void;
	log: (message: string) => void;
	measure?: typeof measureAtIdle;
	timeoutMs?: number;
};

export class StorageMonitor {
	readonly #file: string;
	readonly #shutdown = new AbortController();
	#timer?: ReturnType<typeof setTimeout>;
	#running?: Promise<void>;
	#summary: StorageSummary | null = null;

	constructor(private readonly options: Options) {
		this.#file = join(options.dataDir, "storage-summary.json");
	}

	get summary() { return this.#summary; }

	async start() {
		const saved = await readJsonFile(this.#file).catch(() => undefined);
		if (Check(StorageSummarySchema, saved)) this.#summary = saved;
		// Leave startup recovery and opening projects to the server first.
		this.#timer = setTimeout(() => {
			void this.refresh();
			this.#timer = setInterval(() => void this.refresh(), INTERVAL_MS);
			this.#timer.unref();
		}, 30_000);
		this.#timer.unref();
	}

	readonly #changedWorkspaces = new Set<string>();
	async refreshAfterCleanup(workspaces: string[]) {
		// A finished worker's update time does not change just because its output was removed.
		await this.#running;
		for (const path of workspaces) this.#changedWorkspaces.add(path);
		await this.refresh();
	}

	/** Drop a deleted project from the saved figures and the cache of measured trees. The next pass measures the rest. */
	async forgetProject(projectId: string) {
		await this.#running;
		const saved = this.#summary ?? await readJsonFile(this.#file).catch(() => undefined);
		if (Check(StorageSummarySchema, saved) && saved.projects.some(project => project.projectId === projectId)) {
			this.#summary = { ...saved, projects: saved.projects.filter(project => project.projectId !== projectId) };
			await writeJsonFile(this.#file, this.#summary);
			this.options.onChange(this.#summary);
		}
		await rm(join(this.options.dataDir, "storage-trees.zst"), { force: true });
	}

	refresh(): Promise<void> {
		if (this.#shutdown.signal.aborted) return Promise.resolve();
		return this.#running ??= this.#refresh().catch(error => {
			if (!this.#shutdown.signal.aborted) this.options.log(`storage: ${errorMessage(error)}`);
		}).finally(() => { this.#running = undefined; });
	}

	async #refresh() {
		const signal = AbortSignal.any([this.#shutdown.signal, AbortSignal.timeout(this.options.timeoutMs ?? PASS_TIMEOUT_MS)]);
		const { dataDir } = this.options;
		const cacheFile = join(dataDir, "storage-trees.zst");
		const input = { ...await this.options.inputs(), dataDir, cacheFile, changedWorkspaces: [...this.#changedWorkspaces] };
		const { summary, cache } = await (this.options.measure ?? measureAtIdle)(input, signal);
		signal.throwIfAborted();
		if (!Check(StorageSummarySchema, summary)) throw new Error("Invalid storage measurement");
		await writeJsonFile(this.#file, summary);
		let cacheSaved = !cache;
		if (cache) {
			cacheSaved = await writeFileAtomic(cacheFile, Buffer.from(cache, "base64")).then(() => true, error => {
				this.options.log(`storage: could not save tree cache: ${errorMessage(error)}`);
				return false;
			});
		}
		if (this.#shutdown.signal.aborted) return;
		if (cacheSaved) for (const path of input.changedWorkspaces) this.#changedWorkspaces.delete(path);
		this.#summary = summary;
		this.options.onChange(summary);
	}

	async stop() {
		clearTimeout(this.#timer);
		this.#shutdown.abort();
		await this.#running;
	}
}
