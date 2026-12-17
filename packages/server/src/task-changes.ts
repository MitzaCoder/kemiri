/** Task attribution and integration facts. All VCS reads are object/ref reads, never working-copy snapshots. */
import type { ChangeVersion } from "@kemiri/protocol";
import { execFile, spawn } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { constants } from "node:fs";
import { tmpdir } from "node:os";
import { lstat, open, realpath } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { childEnvironment } from "./child-environment.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import { readEvolution, readPatchIdentities } from "./task-change-sets.ts";
import { afterQueuedOperation } from "./queued-operation.ts";

const WORKSPACE_COMMIT_LIMIT = 512;

export const TASK_CHANGES_FILE = "task-changes.json";
export type AttributionSource = "trailer" | "worker-declaration" | "workspace" | "manual";
export type ChangeContext = { threadId?: string; conversationId?: number; runId?: string };
export type TaskChange = ChangeContext & {
	taskId: string;
	source: AttributionSource;
	/** jj identity survives a rebase. Hashes describe only the latest observed version for rollback-compatible Delivery. */
	changeId?: string;
	commits: string[];
	/** Optional extension: old releases continue to read commits and preserve this history. */
	versions?: ChangeVersion[];
	attributionConflict?: boolean;
};
export type AttributedCommit = { hash: string; subject: string; taskIds: string[]; changeId?: string; reverts?: string };
export type ChangesLanded = {
	/** Durable admission key. Consumers must deduplicate this: delivery is at least once after a crash. */
	id: string;
	projectId: string;
	repository: string;
	ref: string;
	previous: string;
	tip: string;
	at: string;
	taskIds: string[];
	commits: AttributedCommit[];
	removed: AttributedCommit[];
	/** A revert does not remove ancestry. Keep its semantic undo distinct from unreachable commits. */
	reverted: AttributedCommit[];
};

type WorkspaceBase = { base: string; taskId?: string; context?: ChangeContext };
export type TaskChangeLedger = {
	version: 1;
	projectId: string;
	repositories: Record<string, {
		ref?: string;
		tip?: string;
		sequence: number;
		changes: TaskChange[];
		facts: (ChangesLanded & { delivered?: boolean })[];
		workspaces: Record<string, WorkspaceBase>;
	}>;
};

export class VcsCommandError extends Error {
	constructor(readonly reason: "timeout" | "output_limit" | "failed", readonly exitCode?: number) {
		super(`VCS command ${reason.replace("_", " ")}`);
	}
}

/** A patch can be larger than the command buffer even for one commit. Stream the original bytes with
 * backpressure, keeping the old lossless UTF-8 requirement. Neither a prefix nor patch-id's exit alone
 * is a proof: wait for both commands and the entire pipe, even on cancellation. */
async function verbatimPatchIds(args: string[], cwd: string, env: Record<string, string>, signal: AbortSignal) {
	signal.throwIfAborted();
	const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
	const start = (argv: string[]) => {
		const child = spawn("git", argv, { cwd, env, stdio: ["pipe", "pipe", "ignore"] });
		const closed = new Promise<void>((resolve, reject) => {
			child.on("error", () => reject(new VcsCommandError("failed")));
			child.on("close", code => code === 0 ? resolve() : reject(new VcsCommandError("failed")));
		});
		return { child, closed };
	};
	const patches = start(args);
	let ids;
	try {
		ids = start(["--no-optional-locks", "--no-replace-objects", "patch-id", "--verbatim"]);
	} catch (error) {
		patches.child.kill("SIGKILL");
		await Promise.allSettled([patches.closed]);
		throw error;
	}
	const stop = () => { patches.child.kill("SIGKILL"); ids.child.kill("SIGKILL"); };
	deadline.addEventListener("abort", stop, { once: true });
	const chunks: Buffer[] = [];
	let bytes = 0;
	try {
		patches.child.stdin.end();
		await Promise.all([
			patches.closed, ids.closed,
			pipeline(patches.child.stdout, async function* (source) {
				const decoder = new TextDecoder("utf-8", { fatal: true });
				for await (const chunk of source) {
					decoder.decode(chunk, { stream: true });
					yield chunk;
				}
				decoder.decode();
			}, ids.child.stdin),
			(async () => {
				for await (const chunk of ids.child.stdout) {
					bytes += chunk.length;
					if (bytes > 8 * 1024 * 1024) throw new VcsCommandError("output_limit");
					chunks.push(chunk);
				}
			})(),
		]);
		deadline.throwIfAborted();
		return { stdout: Buffer.concat(chunks), truncated: false };
	} catch (error) {
		stop();
		await Promise.allSettled([patches.closed, ids.closed]);
		signal.throwIfAborted();
		if (deadline.aborted) throw new VcsCommandError("timeout");
		throw error;
	} finally {
		deadline.removeEventListener("abort", stop);
	}
}

/** Keep byte limits, argument-only execution and timeout policy shared by observation and review. */
export function runVcsCommand(binary: "git" | "jj", args: string[], cwd: string, maxBuffer = 8 * 1024 * 1024,
	keepOutputPrefix = false, io?: { stdin?: string; gitIndexFile?: string; acceptExitCode?: number; signal?: AbortSignal; gitObjects?: string; gitAlternates?: string; isolatedGitConfig?: boolean; allowLazyFetch?: boolean; timeoutMs?: number; verbatimPatchId?: boolean }): Promise<{ stdout: Buffer; truncated: boolean }> {
	io?.signal?.throwIfAborted();
	const env = childEnvironment();
	if (binary === "git") {
		// A host-level index, gitdir, namespace, config injection or object directory must not retarget a project read.
		for (const name of Object.keys(env)) if (name.startsWith("GIT_")) delete env[name];
		Object.assign(env, { GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: io?.allowLazyFetch ? "0" : "1", GIT_GRAFT_FILE: "/dev/null" });
		if (io?.gitObjects) env.GIT_OBJECT_DIRECTORY = io.gitObjects;
		if (io?.gitAlternates) env.GIT_ALTERNATE_OBJECT_DIRECTORIES = io.gitAlternates;
		if (io?.isolatedGitConfig) Object.assign(env, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1" });
		if (io?.gitIndexFile !== undefined) env.GIT_INDEX_FILE = io.gitIndexFile;
		args = ["--no-optional-locks", "--no-replace-objects", ...args];
		if (io?.verbatimPatchId) {
			if (!io.signal) throw new Error("Workspace proof requires a deadline");
			return verbatimPatchIds(args, cwd, env, io.signal);
		}
	}
	return new Promise((accept, reject) => {
		const child = execFile(binary, args, {
			cwd, env, timeout: io?.timeoutMs ?? 10_000, killSignal: "SIGKILL", maxBuffer, encoding: "buffer",
		}, (error, stdout) => {
			io?.signal?.removeEventListener("abort", killOnAbort);
			if (io?.signal?.aborted) return reject(io.signal.reason);
			// Do not forward stderr or execFile's command/error text from Git.
			if (!error || (io?.acceptExitCode !== undefined && error.code === io.acceptExitCode)) return accept({ stdout, truncated: false });
			if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
				if (keepOutputPrefix && stdout.length === maxBuffer) return accept({ stdout, truncated: true });
				return reject(new VcsCommandError("output_limit"));
			}
			reject(new VcsCommandError(error.killed ? "timeout" : "failed", typeof error.code === "number" ? error.code : undefined));
		});
		// execFile's signal option reports an abort before the child has exited.
		// Kill it ourselves and let the callback settle only once it is gone.
		const killOnAbort = () => child.kill("SIGKILL");
		io?.signal?.addEventListener("abort", killOnAbort, { once: true });
		// Git may exit before consuming stdin; its command outcome is handled above.
		child.stdin?.on("error", () => {});
		child.stdin?.end(io?.stdin);
	});
}

async function command(binary: "git" | "jj", args: string[], cwd: string, signal?: AbortSignal): Promise<string> {
	return (await runVcsCommand(binary, args, cwd, undefined, false, { signal })).stdout.toString("utf8").trimEnd();
}

export async function gitIntegrationTip(readGit: (args: string[]) => Promise<string>, configured: string | null | undefined) {
	if (configured === null) return undefined;
	const refs = configured && configured !== "auto" ? [configured] : ["refs/heads/main", "refs/heads/master"];
	for (const ref of refs) {
		if (!/^refs\/[A-Za-z0-9_./-]+$/.test(ref) || ref.includes("..")) throw new Error("Invalid integration ref");
		try { return { ref, tip: await readGit(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]) }; }
		catch (error) { if (!(error instanceof VcsCommandError && error.exitCode === 1)) throw error; }
	}
	return undefined;
}

/** The integration tip of a jj project, from the ref its other code reads (`integrationRef`), never from a bookmark
 * that merely happens to be called main. `auto` tries main and master, then jj's own `trunk()`. Bookmarks are
 * read through jj: a non-colocated repository never exports them to Git refs. A conflicted or ambiguous
 * name is no answer. */
export async function integrationCommit(projectPath: string, configured: string | null | undefined, signal?: AbortSignal): Promise<string | undefined> {
	if (configured === null) return undefined;
	const hash = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
	const single = async (revset: string) => {
		try {
			const output = (await runVcsCommand("jj", ["--ignore-working-copy", "--at-op=@", "log", "--no-graph", "-r", revset, "-T", 'commit_id ++ "\\n"'], projectPath, 4096, false, { signal })).stdout.toString();
			const tips = output.split("\n").filter(Boolean);
			return tips.length === 1 && hash.test(tips[0]!) ? tips[0] : undefined;
		} catch (error) {
			signal?.throwIfAborted();
			if (error instanceof VcsCommandError && error.reason === "failed") return undefined;
			throw error;
		}
	};
	const refs = configured && configured !== "auto" ? [configured] : ["refs/heads/main", "refs/heads/master"];
	for (const ref of refs) {
		if (!/^refs\/[A-Za-z0-9_./-]+$/.test(ref) || ref.includes("..")) throw new Error("Invalid integration ref");
		const heads = /^refs\/heads\/(.+)$/.exec(ref)?.[1];
		const remote = /^refs\/remotes\/([^/]+)\/(.+)$/.exec(ref);
		const tag = /^refs\/tags\/(.+)$/.exec(ref)?.[1];
		let tip: string | undefined;
		if (heads) tip = await single(`bookmarks(exact:"${heads}")`);
		else if (remote) tip = await single(`remote_bookmarks(exact:"${remote[2]}", exact:"${remote[1]}")`);
		else if (tag) tip = await single(`tags(exact:"${tag}")`);
		else {
			const repo = await gitRepository(projectPath, true, signal);
			if (!repo) return undefined;
			const found = await gitIntegrationTip(async args => (await runVcsCommand("git", [`--git-dir=${repo}`, ...args], projectPath, undefined, false, { signal })).stdout.toString().trim(), ref);
			tip = found && hash.test(found.tip) ? found.tip : undefined;
		}
		if (tip) return tip;
	}
	return configured && configured !== "auto" ? undefined : single("trunk() ~ root()");
}

let verbatimPatchIdProbe: Promise<boolean> | undefined;
/** `git patch-id --verbatim` needs Git 2.38. Older Git (Ubuntu 22.04 ships 2.34) answers with usage and exit 129.
 * Only a definite answer is remembered; a timeout is retried on the next check. */
export function verbatimPatchIdSupported(): Promise<boolean> {
	verbatimPatchIdProbe ??= (async () => {
		try {
			await runVcsCommand("git", ["patch-id", "--verbatim"], tmpdir(), 4096, false, { stdin: "" });
			return true;
		} catch (error) {
			if (error instanceof VcsCommandError && error.reason === "failed" && error.exitCode === 129) return false;
			verbatimPatchIdProbe = undefined;
			return false;
		}
	})();
	return verbatimPatchIdProbe;
}
export function resetGitCapabilityProbes() { verbatimPatchIdProbe = undefined; }

/** Only the final trailer paragraph is interpreted; examples in the subject/body are not declarations. */
export function taskTrailers(message: string): string[] {
	const paragraph = message.trimEnd().split(/\r?\n\s*\r?\n/).at(-1) ?? "";
	if (!paragraph.split(/\r?\n/).every(line => /^[A-Za-z][A-Za-z0-9-]*:/.test(line) || /^[ \t]+\S/.test(line))) return [];
	const tasks: string[] = [];
	for (const line of paragraph.split(/\r?\n/)) {
		const match = /^(?:Aiki|Kemiri)-Task:[ \t]*(T[1-9]\d*(?:[ \t]*,[ \t]*T[1-9]\d*)*)[ \t]*$/i.exec(line);
		if (match) tasks.push(...(match[1] ?? "").toUpperCase().split(/\s*,\s*/));
	}
	return [...new Set(tasks)];
}

/** Git worktrees, colocated jj and jj's Git-backed non-colocated workspaces all use Git objects. */
export async function gitRepository(path: string, projectRootOnly = false, signal?: AbortSignal): Promise<string | undefined> {
	const preserveCommandFailure = (error: unknown) => {
		signal?.throwIfAborted();
		if (projectRootOnly && error instanceof VcsCommandError && error.exitCode !== 128) throw error;
	};
	try {
		const { stdout } = await runVcsCommand("git", ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-prefix"], path, undefined, false, { signal });
		const output = stdout.toString("utf8").slice(0, -1); // one LF terminates each field
		const separator = output.lastIndexOf("\n");
		if (!projectRootOnly || output.slice(separator + 1) === "") return await realpath(output.slice(0, separator));
	} catch (error) { preserveCommandFailure(error); /* jj workspace */ }
	try {
		const jjDirectory = join(path, ".jj");
		if (!(await lstat(jjDirectory)).isDirectory()) return undefined;
		const pointer = join(jjDirectory, "repo");
		const entry = await lstat(pointer);
		let repo = pointer;
		if (entry.isFile()) {
			// Linked jj workspaces use a small text pointer. Never follow a link or block on a special file.
			const file = await open(pointer, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
			try {
				if (!(await file.stat()).isFile()) return undefined;
				const bytes = Buffer.alloc(4097);
				const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
				if (bytesRead === 0 || bytesRead === bytes.length) return undefined;
				repo = resolve(jjDirectory, bytes.toString("utf8", 0, bytesRead).trim());
			} finally { await file.close(); }
		} else if (!entry.isDirectory()) return undefined;
		const git = await realpath(join(repo, "store", "git"));
		await command("git", [`--git-dir=${git}`, "rev-parse", "--git-dir"], path, signal);
		return git;
	} catch (error) { preserveCommandFailure(error); return undefined; }
}

export type TaskChangeObserverOptions = {
	projectId: string;
	path: string;
	file: string;
	/** undefined/auto: main, then master; null: disabled; otherwise a full refs/heads/... or refs/... name. */
	integrationRef(): string | null | undefined;
	taskIds(): Promise<readonly string[]>;
	/** Internal integration seam for freshness and folded Delivery. Default no-op; no push/deploy claim. */
	onChangesLanded?(fact: ChangesLanded): Promise<void> | void;
	onIntegrationRefMoved?(newCommits: number): Promise<void> | void;
	log(message: string): void;
	now?: () => number;
};

/** A rewritten workspace base can give many commits a combined predecessor history over the jj read
 * limit. Split the seeds, never a seed's history. Attribute in order and persist only after every read. */
async function* workspaceEvolution<T extends { hash: string }>(path: string, batch: T[], signal: AbortSignal): AsyncGenerator<{ batch: T[]; evolution: Awaited<ReturnType<typeof readEvolution>> }> {
	let evolution;
	try {
		evolution = await readEvolution(path, batch.map(commit => commit.hash), signal);
	} catch (error) {
		if (!(error instanceof VcsCommandError && error.reason === "output_limit") || batch.length < 2) throw error;
		const middle = Math.floor(batch.length / 2);
		yield* workspaceEvolution(path, batch.slice(0, middle), signal);
		yield* workspaceEvolution(path, batch.slice(middle), signal);
		return;
	}
	yield { batch, evolution };
}

export class TaskChangeObserver {
	readonly #options: TaskChangeObserverOptions;
	#queue: Promise<unknown> = Promise.resolve();
	#timer: ReturnType<typeof setTimeout> | undefined;
	#stopped = false;
	constructor(options: TaskChangeObserverOptions) { this.#options = options; }

	async #ledger(persistNormalized = false): Promise<TaskChangeLedger> {
		const stored = await readJsonFile(this.#options.file) as TaskChangeLedger | undefined;
		if (stored && (stored.version !== 1 || stored.projectId !== this.#options.projectId)) throw new Error("Task change ledger scope/version mismatch");
		const ledger = stored ?? { version: 1 as const, projectId: this.#options.projectId, repositories: {} };
		let normalized = false;
		for (const state of Object.values(ledger.repositories)) {
			// A previous release may have replaced the latest hash. Recover versions still recorded in landing facts.
			const historical = new Map<string, ChangeVersion[]>();
			for (const fact of state.facts) for (const commit of [...fact.commits, ...fact.removed]) if (commit.changeId) for (const taskId of commit.taskIds) {
				const key = `${taskId}:${commit.changeId}`;
				const versions = historical.get(key) ?? [];
				if (!versions.some(version => version.hash === commit.hash)) versions.push({ hash: commit.hash, firstSeen: fact.at });
				historical.set(key, versions);
			}
			for (const change of state.changes) {
				if (!change.versions) {
					change.versions = historical.get(`${change.taskId}:${change.changeId}`) ?? [];
					normalized = true;
				}
				for (const hash of change.commits) if (!change.versions.some(version => version.hash === hash)) {
					const { threadId, conversationId, runId } = change;
					change.versions.push({ hash, threadId, conversationId, runId });
					normalized = true;
				}
			}
		}
		if (normalized && persistNormalized) await writeJsonFile(this.#options.file, ledger);
		return ledger;
	}
	#serialize<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
		const previous = this.#queue;
		const next = afterQueuedOperation(previous, work, signal);
		// Canceling a waiter must not let later ledger writes overtake the preceding one.
		const settled = next.catch(() => undefined);
		this.#queue = previous.then(() => settled);
		return next;
	}
	#git(repo: string, args: string[]): Promise<string> { return command("git", [`--git-dir=${repo}`, ...args], this.#options.path); }
	async #resolve(repo: string, ref: string): Promise<string | undefined> {
		try { return await this.#git(repo, ["rev-parse", "--verify", `${ref}^{commit}`]); } catch { return undefined; }
	}
	async #ref(repo: string): Promise<string | undefined> {
		const configured = this.#options.integrationRef();
		if (configured === null) return undefined;
		if (configured && configured !== "auto") {
			if (!/^refs\/[A-Za-z0-9_./-]+$/.test(configured) || configured.includes("..")) throw new Error("Invalid integration ref");
			return configured;
		}
		for (const ref of ["refs/heads/main", "refs/heads/master"]) if (await this.#resolve(repo, ref)) return ref;
		return undefined;
	}
	async #commit(repo: string, hash: string): Promise<{ hash: string; subject: string; message: string; changeId?: string; reverts?: string }> {
		const message = await this.#git(repo, ["log", "-1", "--format=%B", hash, "--"]);
		let changeId: string | undefined;
		try {
			// --ignore-working-copy also disables automatic imports/snapshots in colocated repositories.
			const id = await command("jj", ["--ignore-working-copy", "log", "--no-graph", "-r", hash, "-T", "change_id"], this.#options.path);
			if (/^[k-z]{32}$/.test(id)) changeId = id;
		} catch { /* ordinary Git, or a commit not yet imported by jj */ }
		const reverts = /(?:^|\n)This reverts commit ([0-9a-f]{40,64})\./.exec(message)?.[1];
		return { hash, subject: message.split("\n")[0] ?? "", message, ...(changeId ? { changeId } : {}), ...(reverts ? { reverts } : {}) };
	}
	#valid(ids: readonly string[], known: readonly string[]): string[] {
		return ids.filter(id => {
			if (known.includes(id)) return true;
			this.#options.log(`task changes: ignored unknown task ${id}`);
			return false;
		});
	}
	/** Rewrite links can cross jj change IDs (duplicates and squashes). Never infer a union of conflicting task sets. */
	#inheritedTasks(changes: TaskChange[], hash: string, evolution: Map<string, string[]> | undefined): string[] {
		const previous = new Set<string>();
		const visit = (commit: string) => {
			if (previous.has(commit)) return;
			previous.add(commit);
			for (const parent of evolution?.get(commit) ?? []) visit(parent);
		};
		visit(hash);
		previous.delete(hash);
		const taskSets = new Map<string, Set<string>>();
		for (const change of changes) for (const version of change.versions ?? []) if (previous.has(version.hash)) {
			const ids = taskSets.get(version.hash) ?? new Set<string>();
			ids.add(change.taskId); taskSets.set(version.hash, ids);
		}
		const sets = [...taskSets.values()].map(ids => [...ids].sort());
		if (sets.some(ids => ids.join() !== sets[0]?.join())) {
			this.#options.log("task changes: rewrite attribution conflict; explicit trailer required");
			return [];
		}
		return sets[0] ?? [];
	}

	#attribute(changes: TaskChange[], commit: { hash: string; changeId?: string }, taskIds: string[], source: AttributionSource, context: ChangeContext = {}, workspace?: string): string[] {
		let matches = changes.filter(change => (commit.changeId && change.changeId === commit.changeId) || change.commits.includes(commit.hash) || change.versions?.some(version => version.hash === commit.hash));
		let previousIds = [...new Set(matches.map(change => change.taskId))];
		const disagreement = previousIds.length > 0 && taskIds.length > 0 && previousIds.slice().sort().join() !== taskIds.slice().sort().join();
		let correctedVersions: ChangeVersion[] = [];
		if (disagreement && source === "trailer" && matches.every(change => change.source === "workspace" || change.source === "worker-declaration")) {
			// Portable trailers take precedence over fallback provenance, but retain a diagnostic on the change.
			this.#options.log(`task changes: trailer corrected workspace attribution for ${commit.hash}`);
			correctedVersions = [...new Map(matches.flatMap(change => change.versions ?? []).map(version => [version.hash, version])).values()];
			for (const match of matches) changes.splice(changes.indexOf(match), 1);
			matches = []; previousIds = [];
		}
		if (matches.some(change => change.source === "manual") || (previousIds.length && taskIds.length && previousIds.slice().sort().join() !== taskIds.slice().sort().join())) {
			if (taskIds.length && previousIds.slice().sort().join() !== taskIds.slice().sort().join()) this.#options.log(`task changes: attribution conflict for ${commit.hash}; manual correction required`);
			taskIds = previousIds;
		}
		if (!taskIds.length) taskIds = previousIds;
		for (const id of taskIds) {
			const existing = matches.find(change => change.taskId === id);
			const version: ChangeVersion = { hash: commit.hash, firstSeen: new Date((this.#options.now ?? Date.now)()).toISOString(), ...context, ...(workspace ? { workspace: basename(workspace) } : {}) };
			if (existing) {
				existing.commits = [commit.hash];
				if (!existing.versions?.some(item => item.hash === commit.hash)) (existing.versions ??= []).push(version);
				if (source === "trailer" && existing.source === "workspace") existing.source = source;
				if (disagreement) existing.attributionConflict = true;
			} else changes.push({ taskId: id, source, ...context, ...(commit.changeId ? { changeId: commit.changeId } : {}), commits: [commit.hash], versions: [...correctedVersions.filter(item => item.hash !== commit.hash), correctedVersions.find(item => item.hash === commit.hash) ?? version], ...(disagreement ? { attributionConflict: true } : {}) });
		}
		return taskIds;
	}
	async #range(repo: string, from: string, to: string): Promise<string[]> {
		return (await this.#git(repo, ["rev-list", "--reverse", `${from}..${to}`, "--"])).split("\n").filter(Boolean);
	}
	async #deliver(ledger: TaskChangeLedger): Promise<void> {
		for (const repository of Object.values(ledger.repositories)) for (const fact of repository.facts) {
			if (fact.delivered) continue;
			await this.#options.onChangesLanded?.(fact);
			fact.delivered = true;
			await writeJsonFile(this.#options.file, ledger);
		}
	}

	/** No history reads on quiet polls. Initial attach/ref changes baseline without importing old history. */
	poll(): Promise<void> { return this.#serialize(async () => {
		const ledger = await this.#ledger(true);
		await this.#deliver(ledger);
		if (this.#options.integrationRef() === null) return;
		const repo = await gitRepository(this.#options.path);
		if (!repo) return;
		const ref = await this.#ref(repo);
		if (!ref) return;
		const tip = await this.#resolve(repo, ref);
		if (!tip) return;
		const state = ledger.repositories[repo] ??= { sequence: 0, changes: [], facts: [], workspaces: {} };
		if (!state.tip || state.ref !== ref) {
			state.ref = ref; state.tip = tip;
			await writeJsonFile(this.#options.file, ledger);
			return;
		}
		if (state.tip === tip) return;
		const known = await this.#options.taskIds();
		const commits: AttributedCommit[] = [], removed: AttributedCommit[] = [], reverted: AttributedCommit[] = [];
		const incoming = await this.#range(repo, state.tip, tip);
		const signal = AbortSignal.timeout(10_000);
		let evolution: Map<string, string[]> | undefined;
		if (incoming.length <= WORKSPACE_COMMIT_LIMIT) {
			try {
				evolution = await readEvolution(this.#options.path, incoming, signal);
				if (!evolution && state.changes.length) {
					// A plain-Git copy may lose its trailer. Compare only the bounded set of known hashes and incoming commits.
					const knownHashes = [...new Set(state.changes.flatMap(change => change.versions?.map(version => version.hash) ?? change.commits))];
					const hashes = [...new Set([...incoming, ...knownHashes])];
					if (hashes.length <= WORKSPACE_COMMIT_LIMIT) {
						const patches = await readPatchIdentities(repo, hashes, signal);
						const byPatch = new Map<string, string[]>();
						for (const hash of knownHashes) {
							const patch = patches.get(hash);
							if (patch) {
								const copies = byPatch.get(patch) ?? [];
								copies.push(hash); byPatch.set(patch, copies);
							}
						}
						evolution = new Map(incoming.map(hash => [hash, (byPatch.get(patches.get(hash) ?? "") ?? []).filter(previous => previous !== hash)]));
					} else this.#options.log("task changes: patch attribution exceeds commit limit; explicit trailers still apply");
				}
			} catch { this.#options.log("task changes: version-link attribution unavailable; explicit trailers still apply"); }
		}
		const read = async (hash: string, attribute: boolean): Promise<AttributedCommit> => {
			const commit = await this.#commit(repo, hash);
			const declared = taskTrailers(commit.message);
			const explicit = this.#valid(declared, known);
			const inherited = declared.length ? explicit : this.#inheritedTasks(state.changes, hash, evolution);
			const existing = state.changes.filter(change => change.commits.includes(hash)).map(change => change.taskId);
			const taskIds = attribute ? this.#attribute(state.changes, commit, inherited, declared.length ? "trailer" : "workspace") : (existing.length ? existing : explicit);
			return { hash, subject: commit.subject, taskIds, ...(commit.changeId ? { changeId: commit.changeId } : {}), ...(commit.reverts ? { reverts: commit.reverts } : {}) };
		};
		// Removed hashes must be read before an incoming rewrite replaces the ledger's hashes.
		for (const hash of await this.#range(repo, tip, state.tip)) removed.push(await read(hash, false));
		for (const hash of incoming) {
			const commit = await read(hash, true);
			if (commit.reverts && await this.#resolve(repo, commit.reverts)) {
				const original = await read(commit.reverts, false);
				reverted.push(original);
				if (!commit.taskIds.length) commit.taskIds = original.taskIds;
			}
			commits.push(commit);
		}
		state.sequence++;
		const taskIds = [...new Set([...commits, ...removed, ...reverted].flatMap(commit => commit.taskIds))];
		if (taskIds.length) state.facts.push({
			id: `${this.#options.projectId}:${repo}:${state.sequence}`, projectId: this.#options.projectId, repository: repo,
			ref, previous: state.tip, tip, at: new Date((this.#options.now ?? Date.now)()).toISOString(), taskIds,
			commits, removed, reverted,
		});
		await this.#options.onIntegrationRefMoved?.(commits.length);
		state.tip = tip;
		await writeJsonFile(this.#options.file, ledger);
		await this.#deliver(ledger);
	}); }

	/** Read all attribution rows, including shared tasks, to resolve version groups. */
	async changeSetLedger(repo: string) {
		const state = (await this.#ledger()).repositories[repo];
		return { changes: state?.changes ?? [], reversions: (state?.facts ?? []).flatMap(fact => fact.commits.flatMap(commit => commit.reverts ? [{ hash: commit.hash, reverts: commit.reverts }] : [])) };
	}

	/** Each attributed hash once, with the contributing parts in request order. */
	async attributedCommits(repo: string, taskId: string, partIds: readonly string[] = []): Promise<Map<string, string[]>> {
		const state = (await this.#ledger()).repositories[repo];
		const hashesByTask = new Map([taskId, ...partIds].map(id => [id, new Set<string>()]));
		for (const change of state?.changes ?? []) {
			const hashes = hashesByTask.get(change.taskId);
			if (hashes) for (const hash of change.commits) hashes.add(hash);
		}
		const attribution = new Map<string, string[]>();
		for (const [id, hashes] of hashesByTask) for (const hash of hashes) {
			const contributors = attribution.get(hash) ?? [];
			if (id !== taskId) contributors.push(id);
			attribution.set(hash, contributors);
		}
		return attribution;
	}

	/** Present attribution, not the union of historical milestone rows. Read only the configured repository/ref. */
	async delivery(taskId: string, partIds: readonly string[] = []) {
		const repo = await gitRepository(this.#options.path);
		if (!repo) return undefined;
		const attribution = await this.attributedCommits(repo, taskId, partIds);
		const commits = [...attribution.keys()];
		if (!commits.length) return undefined;
		const hashesByPart = new Map(partIds.map(partId => [partId, [] as string[]]));
		for (const [hash, contributors] of attribution) for (const partId of contributors) hashesByPart.get(partId)!.push(hash);
		const partCommits = [...hashesByPart].flatMap(([partId, hashes]) => hashes.length ? [{ partId, commits: hashes }] : []);
		const delivery = { commits, ...(partCommits.length ? { partCommits } : {}) };
		const integration = await gitIntegrationTip(args => this.#git(repo, args), this.#options.integrationRef());
		if (!integration) return delivery;
		const { ref, tip } = integration;

		// Check reachability at one tip, including already-landed manual attributions and ref rewrites.
		// A declared revert is distinct from an ancestry removal; report ancestry under Merged.
		let landed = 0;
		for (let offset = 0; offset < commits.length; offset += 8) {
			const reachability = await Promise.all(commits.slice(offset, offset + 8).map(hash => this.#git(repo,
				["merge-base", "--is-ancestor", hash, tip]).then(() => true, () => false)));
			landed += reachability.filter(Boolean).length;
		}
		return { ...delivery, integration: { ref, landed } };
	}

	/** Verified deployment range, using the same ledger corrections and portable trailers as integration. */
	deploymentTasks(repository: string, previous: string | undefined, intended: string): Promise<string[]> { return this.#serialize(async () => {
		const repo = await gitRepository(this.#options.path);
		if (repo !== repository) throw new Error("Deploy repository scope mismatch");
		const verify = async (hash: string) => {
			if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(hash) || await this.#resolve(repo, hash) !== hash) throw new Error("Invalid deploy commit");
		};
		await verify(intended);
		if (!previous) return []; // No verified baseline: never backfill the repository's entire history.
		await verify(previous);
		const hashes = (await this.#git(repo, ["rev-list", "--max-count=2049", `${previous}..${intended}`, "--"])).split("\n").filter(Boolean);
		if (hashes.length > 2048) throw new Error("Deploy range exceeds 2048 commits");
		const ledger = await this.#ledger();
		const changes = ledger.repositories[repo]?.changes ?? [];
		const known = await this.#options.taskIds();
		const ids = new Set<string>();
		for (const hash of hashes) {
			const stored = changes.filter(change => change.commits.includes(hash));
			const attributed = stored.length ? stored.map(change => change.taskId) : taskTrailers(await this.#git(repo, ["log", "-1", "--format=%B", hash, "--"]));
			for (const id of this.#valid(attributed, known)) ids.add(id);
		}
		return [...ids];
	}); }

	/** Called immediately after workspace creation, before any worker runs. Never reconstruct a base from time. */
	rememberWorkspace(path: string): Promise<void> { return this.#serialize(async () => {
		const repo = await gitRepository(this.#options.path);
		if (!repo) return;
		const ledger = await this.#ledger();
		const state = ledger.repositories[repo] ??= { sequence: 0, changes: [], facts: [], workspaces: {} };
		const marker = join(path, ".jj", "aiki-task-base.json");
		const captured = await readJsonFile(marker) as { base: string } | undefined;
		if (state.workspaces[path] && captured?.base === state.workspaces[path].base) return;
		const base = await command("jj", ["--ignore-working-copy", "log", "--no-graph", "-r", "@-", "-T", "commit_id"], path);
		await writeJsonFile(marker, { base });
		state.workspaces[path] = { base };
		await writeJsonFile(this.#options.file, ledger);
	}); }

	/** Read messages and jj identities in batches. A rewrite of the base can make even an idle workspace's range huge. */
	async #workspaceCommits(repo: string, base: string, tip: string, signal: AbortSignal): Promise<{ hash: string; message: string; changeId?: string }[]> {
		if (base === tip) return [];
		const records = await command("git", [
			`--git-dir=${repo}`, "log", "--reverse", `--max-count=${WORKSPACE_COMMIT_LIMIT + 1}`,
			"--no-show-signature", "--no-notes", "--no-patch", "--no-decorate", "--no-color",
			"-z", "--format=%H%x00%B", `${base}..${tip}`, "--",
		], this.#options.path, signal);
		if (!records) return [];
		const fields = records.split("\0");
		if (fields.pop() !== "" || fields.length % 2 !== 0) throw new Error("Invalid workspace commit metadata");
		if (fields.length / 2 > WORKSPACE_COMMIT_LIMIT) {
			throw new Error(`Workspace attribution range exceeds ${WORKSPACE_COMMIT_LIMIT} commits; no partial attribution was recorded`);
		}
		const commits: { hash: string; message: string; changeId?: string }[] = [];
		for (let index = 0; index < fields.length; index += 2) {
			const hash = fields[index]!;
			if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(hash)) throw new Error("Invalid workspace commit hash");
			commits.push({ hash, message: fields[index + 1]! });
		}
		// Use the exact Git range, without forcing jj to import unrelated Git objects.
		const revset = commits.map(({ hash }) => `present(${hash})`).join(" | ");
		const ids = await command("jj", [
			"--ignore-working-copy", "log", "--no-graph", "-r", revset, "-T", 'commit_id ++ " " ++ change_id ++ "\\n"',
		], this.#options.path, signal);
		const changeIds = new Map(ids.split("\n").map(line => line.split(" ") as [string, string]));
		for (const commit of commits) {
			const changeId = changeIds.get(commit.hash);
			if (changeId && /^[k-z]{32}$/.test(changeId)) commit.changeId = changeId;
		}
		return commits;
	}

	/** Persist committed base→tip membership BEFORE forgetting/deleting a workspace. Missing bases never guess. */
	recordWorkspace(path: string, taskIds: readonly string[], context: ChangeContext = {}, signal = AbortSignal.timeout(10_000)): Promise<void> { return this.#serialize(async () => {
		const repo = await gitRepository(this.#options.path, false, signal);
		if (!repo) return;
		const ledger = await this.#ledger();
		const state = ledger.repositories[repo];
		const workspace = state?.workspaces[path];
		if (!state || !workspace) { this.#options.log("task changes: no recorded workspace base; provenance skipped"); return; }
		const known = await this.#options.taskIds();
		const fallback = taskIds.length === 1 ? this.#valid(taskIds, known) : [];
		// Exclude @ itself: uncommitted/snapshotted edits are not completed worker commits.
		const tip = await command("jj", ["--ignore-working-copy", "log", "--no-graph", "-r", "@-", "-T", "commit_id"], path, signal);
		const commits = await this.#workspaceCommits(repo, workspace.base, tip, signal);
		for await (const { batch, evolution } of workspaceEvolution(path, commits, signal)) for (const commit of batch) {
			const declared = taskTrailers(commit.message);
			const explicit = this.#valid(declared, known);
			// Invalid explicit declarations must not silently become fallback attribution.
			const inherited = this.#inheritedTasks(state.changes, commit.hash, evolution);
			const ids = declared.length ? explicit : fallback.length ? fallback : inherited;
			if (!declared.length && fallback.length && inherited.length && inherited.sort().join() !== fallback.slice().sort().join()) this.#options.log("task changes: workspace and rewrite attribution conflict");
			this.#attribute(state.changes, commit, ids, declared.length ? "trailer" : "workspace", context, path);
		}
		workspace.taskId = fallback[0];
		workspace.context = context;
		signal.throwIfAborted();
		await writeJsonFile(this.#options.file, ledger);
	}, signal); }

	/** Cleanup completed: a later worker reusing the same directory must capture a new base. */
	forgetWorkspace(path: string, signal?: AbortSignal): Promise<void> { return this.#serialize(async () => {
		const ledger = await this.#ledger();
		for (const state of Object.values(ledger.repositories)) delete state.workspaces[path];
		signal?.throwIfAborted();
		await writeJsonFile(this.#options.file, ledger);
	}, signal); }

	/** Explicit declarations/corrections are trusted server-side APIs, but still verify repo objects and board IDs. */
	declareChanges(hashes: readonly string[], taskIds: readonly string[], source: "worker-declaration" | "manual", context: ChangeContext = {}): Promise<void> { return this.#serialize(async () => {
		const repo = await gitRepository(this.#options.path);
		if (!repo) throw new Error("No repository for task changes");
		const ledger = await this.#ledger();
		const state = ledger.repositories[repo] ??= { sequence: 0, changes: [], facts: [], workspaces: {} };
		const valid = this.#valid(taskIds, await this.#options.taskIds());
		for (const hash of hashes) {
			if (!/^[0-9a-f]{40,64}$/.test(hash) || await this.#resolve(repo, hash) !== hash) throw new Error("Unknown commit in task declaration");
			const commit = await this.#commit(repo, hash);
			const corrected = source === "manual" ? state.changes.filter(change => (commit.changeId && change.changeId === commit.changeId) || change.commits.includes(hash)) : [];
			if (source === "manual") state.changes = state.changes.filter(change => !corrected.includes(change));
			this.#attribute(state.changes, commit, valid, source, context);
			if (corrected.length) for (const change of state.changes.filter(change => change.commits.includes(hash))) {
				const versions = new Map(corrected.flatMap(row => row.versions ?? []).map(version => [version.hash, version]));
				for (const version of change.versions ?? []) if (!versions.has(version.hash)) versions.set(version.hash, version);
				change.versions = [...versions.values()];
			}
		}
		await writeJsonFile(this.#options.file, ledger);
	}); }

	async start(): Promise<void> {
		await this.poll().catch(error => this.#options.log(`task changes: ${String(error)}`));
		const arm = (): void => {
			if (this.#stopped) return;
			this.#timer = setTimeout(() => { void this.poll().catch(error => this.#options.log(`task changes: ${String(error)}`)).finally(arm); }, 10_000);
			this.#timer.unref?.();
		};
		arm();
	}
	async stop(): Promise<void> { this.#stopped = true; clearTimeout(this.#timer); await this.#queue; }
}
