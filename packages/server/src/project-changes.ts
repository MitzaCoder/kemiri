import {
	MAX_CHANGE_FILES, MAX_CHANGE_PATCH_BYTES, MAX_CHANGE_PATH_BYTES, MAX_CHANGE_SIDE_BYTES,
	type ChangeCommit, type ChangedFile, type ChangeFileSide, type ChangeSource,
	type ChangesFileResponse, type ChangesListResponse, type ChangeVersionPair,
} from "@kemiri/protocol";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveChangeSet, type ChangeSetLedger } from "./task-change-sets.ts";
import { ServerError } from "./errors.ts";
import { gitIntegrationTip, gitRepository, runVcsCommand, VcsCommandError } from "./task-changes.ts";

type Commit = Omit<ChangeCommit, "landed"> & { firstParent?: string };
type TaskSelection = { ledger: ChangeSetLedger; partIds: string[] };
type CommitRange = { base?: string; tip: string };
type BlobSide = { mode: string; hash: string };
type FileDelta = { file: ChangedFile; before?: BlobSide; after?: BlobSide };
type ListPayload = Omit<ChangesListResponse, "type" | "id">;
type FilePayload = Omit<ChangesFileResponse, "type" | "id">;
type ResolvedChangeSet = Awaited<ReturnType<typeof resolveChangeSet>>;
type DiffMode = NonNullable<ListPayload["diffMode"]>;
type TaskDiffRow = { repository: GitChanges; range: CommitRange; delta: FileDelta };
export function fileWithContentHash(delta: FileDelta): ChangedFile {
	const contentHash = delta.after?.hash ?? delta.before?.hash;
	return { ...delta.file, ...(contentHash ? { contentHash } : {}) };
}
type TaskDiffSummary = { files: ChangedFile[]; truncated: boolean; diffMode: DiffMode; emptyHashes: string[] };
// A replayed list is immutable for the selected commits and their part attribution. File reads
// rebuild the scratch trees instead of retaining objects on disk between requests.
const taskDiffSummaries = new Map<string, TaskDiffSummary>();
const TASK_DIFF_CACHE_LIMIT = 64;

const gitHash = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const emptyTree = {
	sha1: "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
	sha256: "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321",
};
const diffOptions = ["--no-ext-diff", "--no-textconv", "--no-color", "--ignore-submodules=none"];

export function validChangePath(path: string): boolean {
	return Buffer.byteLength(path) <= MAX_CHANGE_PATH_BYTES && !/[\\\0]/.test(path) && !/^[a-z]:/i.test(path) &&
		path.split("/").every(segment => segment && !/^(?:\.{1,2}|\.(?:git|jj)[. ]*)$/i.test(segment)) &&
		Buffer.from(path).toString("utf8") === path;
}

function decodePath(bytes: Buffer): string | undefined {
	try {
		const path = utf8.decode(bytes);
		return validChangePath(path) ? path : undefined;
	} catch { return undefined; }
}

function isRegular({ mode }: BlobSide): boolean { return mode === "100644" || mode === "100755"; }

/** `--raw --numstat -z` gives modes and blob IDs first, then statistics in the same file order. */
function parseDiffRecords(output: Buffer, allowRemainder = false): { files: FileDelta[]; consumed: number } {
	let offset = 0;
	const field = () => {
		const end = output.indexOf(0, offset);
		if (end === -1) throw new Error("Incomplete Git diff record");
		const bytes = output.subarray(offset, end);
		offset = end + 1;
		return bytes;
	};
	const raw: { path?: string | undefined; previousPath?: string | undefined; rename: boolean; status: ChangedFile["status"]; before?: BlobSide; after?: BlobSide }[] = [];
	while (output[offset] === 0x3a) {
		const [oldMode, newMode, oldHash, newHash, statusCode] = field().toString("ascii").slice(1).split(" ");
		if (!oldMode || !newMode || !oldHash || !newHash || !gitHash.test(oldHash) || !gitHash.test(newHash)) throw new Error("Invalid Git diff record");
		const rename = statusCode?.startsWith("R") === true;
		const firstPath = decodePath(field());
		raw.push({
			path: rename ? decodePath(field()) : firstPath, previousPath: rename ? firstPath : undefined, rename,
			status: rename ? "renamed" : statusCode === "A" ? "added" : statusCode === "D" ? "deleted" : "modified",
			...(oldMode === "000000" ? {} : { before: { mode: oldMode, hash: oldHash } }),
			...(newMode === "000000" ? {} : { after: { mode: newMode, hash: newHash } }),
		});
	}
	const files: FileDelta[] = [];
	for (const { path, previousPath, rename, status, before, after } of raw) {
		const counts = field();
		const firstTab = counts.indexOf(9);
		const secondTab = counts.indexOf(9, firstTab + 1);
		if (firstTab < 0 || secondTab < 0 || rename !== (counts.length === secondTab + 1)) throw new Error("Invalid Git numstat record");
		if (rename) { field(); field(); } // rename's two paths are separate NUL-terminated fields
		if (!path || (rename && !previousPath)) continue;
		const additions = counts.toString("ascii", 0, firstTab);
		const deletions = counts.toString("ascii", firstTab + 1, secondTab);
		const binary = additions === "-" || deletions === "-" || (!!before && !isRegular(before)) || (!!after && !isRegular(after));
		files.push({
			file: { path, ...(previousPath === undefined ? {} : { previousPath }), status, binary,
				additions: binary ? 0 : Number(additions), deletions: binary ? 0 : Number(deletions) },
			...(before ? { before } : {}), ...(after ? { after } : {}),
		});
	}
	if (!allowRemainder && offset !== output.length) throw new Error("Unexpected Git diff records");
	return { files, consumed: offset };
}

/** A combined task diff is safe only when every attributed hash is in one first-parent chain. */
function firstParentChain(commits: Commit[]): Commit[] | undefined {
	const byHash = new Map(commits.map(commit => [commit.hash, commit]));
	const parents = new Set(commits.map(commit => commit.firstParent));
	const tips = commits.filter(commit => !parents.has(commit.hash));
	if (tips.length !== 1) return undefined;
	const chain: Commit[] = [];
	for (let commit: Commit | undefined = tips[0]; commit; commit = commit.firstParent ? byHash.get(commit.firstParent) : undefined) chain.push(commit);
	return chain.length === commits.length ? chain.reverse() : undefined;
}

async function readChanges<T>(read: () => Promise<T>): Promise<T> {
	try { return await read(); }
	catch (error) {
		if (error instanceof DOMException && error.name === "TimeoutError") throw new ServerError("harness_failed", "Git change read timed out");
		if (!(error instanceof VcsCommandError)) throw error;
		throw new ServerError("harness_failed", error.reason === "timeout" ? "Git change read timed out" :
			error.reason === "output_limit" ? "Git change read exceeded its output limit" : "Git could not read this change");
	}
}

export class ProjectChanges {
	constructor(readonly projectPath: string, readonly integrationRef: string | null | undefined,
		readonly attributedCommits: (gitStore: string, taskId: string) => Promise<ReadonlyMap<string, string[]>>,
		readonly taskSelection?: (gitStore: string, taskId: string) => Promise<TaskSelection>) {}

	async list(source: ChangeSource, changeSet = false, versions?: ChangeVersionPair, commitHash?: string): Promise<ListPayload> { return readChanges(async () => {
		if (source.kind === "task" && changeSet) return this.#listTaskChangeSet(source.taskId, versions, commitHash);
		const repository = await this.#repository();
		const { commits, range, nonContiguousReason } = await this.#selection(repository, source);
		const integration = commits.length ? await gitIntegrationTip(args => repository.text(args), this.integrationRef) : undefined;
		const described: ChangeCommit[] = [];
		for (let offset = 0; offset < commits.length; offset += 8) {
			described.push(...await Promise.all(commits.slice(offset, offset + 8).map(async ({ firstParent: _, ...commit }) => ({
				...commit, landed: integration ? await repository.isAncestor(commit.hash, integration.tip) : false,
			}))));
		}
		const files = range ? await repository.files(range) : [];
		return {
			commits: described, files: files.slice(0, MAX_CHANGE_FILES).map(delta => delta.file), truncated: files.length > MAX_CHANGE_FILES,
			...(source.kind === "task" ? { contiguous: !!range, ...(nonContiguousReason ? { nonContiguousReason } : {}) } : {}),
		};
	}); }

	async file(source: ChangeSource, path: string, changeSet = false, versions?: ChangeVersionPair, commitHash?: string): Promise<FilePayload> { return readChanges(async () => {
		if (!validChangePath(path)) throw new ServerError("invalid_path", "Expected a relative repository file path");
		if (source.kind === "task" && changeSet) {
			if (versions) {
				const repository = await this.#repository();
				const selection = await this.#resolveTask(repository, source.taskId, AbortSignal.timeout(10_000));
				const range = { base: versions.before.toLowerCase(), tip: versions.after.toLowerCase() };
				const delta = (await this.#versionFiles(repository, selection, versions, AbortSignal.timeout(10_000))).find(delta => delta.file.path === path);
				if (!delta) throw new ServerError("not_found", "No changed file at that path");
				return delta.file.binary ? { binary: true } : repository.file(range, delta);
			}
			return this.#withChangeSet(source.taskId, async (_selection, rows) => {
				const row = rows.find(row => row.delta.file.path === path && (row.delta.file.commitHash ?? undefined) === commitHash?.toLowerCase());
				if (!row) throw new ServerError("not_found", "No changed file at that path for this selection");
				return row.delta.file.binary ? { binary: true } : row.repository.file(row.range, row.delta);
			});
		}
		const repository = await this.#repository();
		const { range, nonContiguousReason } = await this.#selection(repository, source);
		if (!range) throw new ServerError("bad_request", nonContiguousReason === "no-commits" ? "This task has no commits" :
			"Task commits are not one first-parent range; choose an individual commit");
		const delta = (await repository.files(range)).find(delta => delta.file.path === path);
		if (!delta) throw new ServerError("not_found", "No changed file at that path");
		if (delta.file.binary) return { binary: true };
		return repository.file(range, delta);
	}); }

	/** A version comparison starts with the named change's own touched paths, not unrelated rebase files. */
	async #versionFiles(repository: GitChanges, selection: ResolvedChangeSet, versions: ChangeVersionPair, signal: AbortSignal): Promise<FileDelta[]> {
		const before = versions.before.toLowerCase(), after = versions.after.toLowerCase();
		const entries = selection.changes.filter(change => change.versions.some(version => version.hash === before && version.available !== false) && change.versions.some(version => version.hash === after && version.available !== false));
		if (!entries.length) throw new ServerError("bad_request", "Versions must belong to the same task change");
		const commits = [selection.commits.get(before)!, selection.commits.get(after)!];
		const touched = new Set([...await repository.commitFiles(commits, signal)].flatMap(([, files]) => files.flatMap(({ file }) => [file.path, file.previousPath].filter(Boolean))));
		const files = (await repository.files({ base: before, tip: after }, signal)).filter(({ file }) => touched.has(file.path) || touched.has(file.previousPath));
		for (const delta of files) delta.file.partIds = [...new Set(entries.flatMap(change => change.partIds))];
		return files;
	}

	async #listTaskChangeSet(taskId: string, versions?: ChangeVersionPair, commitHash?: string): Promise<ListPayload> {
		const signal = AbortSignal.timeout(10_000);
		const repository = await this.#repository();
		const selection = await this.#resolveTask(repository, taskId, signal);
		if (versions || commitHash) {
			let deltas: FileDelta[];
			if (versions) deltas = await this.#versionFiles(repository, selection, versions, signal);
			else {
				const hash = commitHash!.toLowerCase();
				const commit = selection.commits.get(hash);
				const entries = selection.changes.filter(change => change.versions.some(version => version.hash === hash && version.available !== false));
				if (!commit || !entries.length) throw new ServerError("bad_request", "Commit must belong to this task change set");
				deltas = await repository.files({ base: commit.firstParent, tip: hash }, signal);
				for (const delta of deltas) delta.file.partIds = [...new Set(entries.flatMap(change => change.partIds))];
			}
			return { commits: [], changes: selection.changes, diffMode: "range", contiguous: true, files: deltas.slice(0, MAX_CHANGE_FILES).map(fileWithContentHash), truncated: deltas.length > MAX_CHANGE_FILES };
		}
		const cacheKey = JSON.stringify([repository.gitStore, selection.selected, selection.changes.map(change => [change.selectedHash, change.partIds])]);
		let summary = taskDiffSummaries.get(cacheKey);
		if (!summary) {
			summary = await this.#withTaskDiff(repository, selection, signal, async (_selection, rows, diffMode) => ({
				files: rows.slice(0, MAX_CHANGE_FILES).map(row => fileWithContentHash(row.delta)), truncated: rows.length > MAX_CHANGE_FILES, diffMode,
				emptyHashes: selection.changes.flatMap(change => change.empty && change.selectedHash ? [change.selectedHash] : []),
			}));
			if (summary.diffMode !== "per-commit") {
				taskDiffSummaries.set(cacheKey, summary);
				while (taskDiffSummaries.size > TASK_DIFF_CACHE_LIMIT) taskDiffSummaries.delete(taskDiffSummaries.keys().next().value!);
			}
		}
		for (const change of selection.changes) if (change.selectedHash && summary.emptyHashes.includes(change.selectedHash)) change.empty = true;
		return {
			changes: selection.changes,
			commits: selection.selected.map(hash => {
				const { firstParent: _, tree: __, reverts: ___, ...commit } = selection.commits.get(hash)!;
				const entries = selection.changes.filter(change => change.selectedHash === hash);
				return { ...commit, landed: entries.some(change => change.state === "on-main"), partIds: [...new Set(entries.flatMap(change => change.partIds))] };
			}),
			files: summary.files, truncated: summary.truncated, diffMode: summary.diffMode,
			contiguous: summary.diffMode === "range" && selection.selected.length > 0,
		};
	}

	async #resolveTask(repository: GitChanges, taskId: string, signal: AbortSignal) {
		if (!this.taskSelection) throw new ServerError("bad_request", "Task change sets unavailable");
		const { ledger, partIds } = await this.taskSelection(repository.gitStore, taskId);
		const integration = await gitIntegrationTip(args => repository.text(args), this.integrationRef);
		return resolveChangeSet(this.projectPath, repository.gitStore, ledger, taskId, partIds, integration?.tip, signal);
	}

	async #withChangeSet<T>(taskId: string, work: (selection: ResolvedChangeSet, rows: TaskDiffRow[], mode: DiffMode) => Promise<T>): Promise<T> {
		const signal = AbortSignal.timeout(10_000);
		const repository = await this.#repository();
		const selection = await this.#resolveTask(repository, taskId, signal);
		return this.#withTaskDiff(repository, selection, signal, work);
	}

	async #withTaskDiff<T>(repository: GitChanges, selection: ResolvedChangeSet, signal: AbortSignal,
		work: (selection: ResolvedChangeSet, rows: TaskDiffRow[], mode: DiffMode) => Promise<T>): Promise<T> {
		const commits = selection.selected.map(hash => selection.commits.get(hash)!);
		if (!commits.length) return work(selection, [], "range");
		const parts = (hash: string) => selection.changes.filter(change => change.selectedHash === hash).flatMap(change => change.partIds);
		const perCommit: TaskDiffRow[] = [];
		const partsByPath = new Map<string, Set<string>>();
		// Rename chains share part provenance and conflict fallback, even if the net diff skips intermediate names.
		const renameParents = new Map<string, string>();
		const renameGroup = (path: string): string => {
			let root = path;
			while (renameParents.has(root)) root = renameParents.get(root)!;
			while (renameParents.has(path) && path !== root) {
				const previous = renameParents.get(path)!;
				renameParents.set(path, root); path = previous;
			}
			return root;
		};
		const filesByCommit = await repository.commitFiles(commits, signal);
		// Batch path provenance and conflict fallback before replay.
		for (const commit of commits) {
			signal.throwIfAborted();
			const range = { base: commit.firstParent, tip: commit.hash };
			const files = filesByCommit.get(commit.hash) ?? [];
			for (const change of selection.changes.filter(change => change.selectedHash === commit.hash)) if (!files.length) change.empty = true;
			for (const delta of files) {
				delta.file.partIds = [...new Set(parts(commit.hash))];
				if (delta.file.previousPath) {
					const from = renameGroup(delta.file.previousPath), to = renameGroup(delta.file.path);
					if (from !== to) renameParents.set(from, to);
				}
				for (const path of [delta.file.path, delta.file.previousPath].filter((path): path is string => path !== undefined)) {
					const ids = partsByPath.get(path) ?? new Set<string>();
					for (const part of delta.file.partIds) ids.add(part);
					partsByPath.set(path, ids);
				}
				perCommit.push({ repository, range, delta });
			}
		}
		const partsByRenameGroup = new Map<string, Set<string>>();
		for (const [path, ids] of partsByPath) {
			const group = renameGroup(path), collected = partsByRenameGroup.get(group) ?? new Set<string>();
			for (const id of ids) collected.add(id);
			partsByRenameGroup.set(group, collected);
		}
		const combined = async (reader: GitChanges, range: CommitRange, conflicts: Set<string>, mode: "range" | "replayed") => {
			const conflictParents = new Set<string>();
			const parents = (path: string) => path.split("/").slice(0, -1).map((_, index, segments) => segments.slice(0, index + 1).join("/"));
			for (const conflict of conflicts) for (const parent of parents(conflict)) conflictParents.add(parent);
			const conflictedPath = (path: string) => conflicts.has(path) || conflictParents.has(path) || parents(path).some(parent => conflicts.has(parent));
			const conflictGroups = new Set([...partsByPath.keys()].filter(conflictedPath).map(renameGroup));
			const touchesConflict = (file: ChangedFile) => [file.path, file.previousPath].some(path => path !== undefined && (conflictedPath(path) || conflictGroups.has(renameGroup(path))));
			const files = await reader.files(range, signal);
			const rows = files.filter(delta => !touchesConflict(delta.file)).map(delta => {
				delta.file.partIds = [...new Set([...(partsByRenameGroup.get(renameGroup(delta.file.path)) ?? []), ...(partsByRenameGroup.get(renameGroup(delta.file.previousPath ?? "")) ?? [])])];
				return { repository: reader, range, delta };
			});
			for (const row of perCommit) if (touchesConflict(row.delta.file)) {
				row.delta.file.perCommit = true; row.delta.file.commitHash = row.range.tip; rows.push(row);
			}
			return work(selection, rows, mode);
		};
		const chain = firstParentChain(commits);
		if (chain) return combined(repository, { base: chain[0]?.firstParent, tip: chain.at(-1)!.hash }, new Set(), "range");
		const scratch = await mkdtemp(join(tmpdir(), "kemiri-change-replay-"));
		try {
			const format = commits[0]!.hash.length === 40 ? "sha1" : "sha256";
			await runVcsCommand("git", ["init", "--bare", "--template=", `--object-format=${format}`, scratch], scratch, undefined, false, { signal, isolatedGitConfig: true });
			const reader = new GitChanges(scratch, { gitObjects: join(scratch, "objects"), gitAlternates: join(repository.gitStore, "objects"), isolatedGitConfig: true });
			const base = commits[0]!.firstParent ?? emptyTree[format];
			let tree = base;
			const conflicts = new Set<string>();
			try {
				for (const commit of commits) {
					signal.throwIfAborted();
					const result = await reader.mergeTree(commit.firstParent ?? emptyTree[format], tree, commit.tree, signal);
					tree = result.tree;
					for (const path of result.conflicts) conflicts.add(path);
				}
			} catch (error) {
				signal.throwIfAborted();
				if (!(error instanceof VcsCommandError)) throw error;
				for (const row of perCommit) { row.delta.file.perCommit = true; row.delta.file.commitHash = row.range.tip; }
				return await work(selection, perCommit, "per-commit");
			}
			return await combined(reader, { base, tip: tree }, conflicts, "replayed");
		} finally { await rm(scratch, { recursive: true, force: true }); }
	}

	async #repository(): Promise<GitChanges> {
		const gitStore = await gitRepository(this.projectPath, true);
		if (!gitStore) throw new ServerError("not_found", "This project has no Git store");
		return new GitChanges(gitStore);
	}

	async #selection(repository: GitChanges, source: ChangeSource): Promise<{
		commits: Commit[]; range?: CommitRange; nonContiguousReason?: ListPayload["nonContiguousReason"];
	}> {
		const attribution = source.kind === "commit" ? new Map([[source.hash.toLowerCase(), [] as string[]]]) : await this.attributedCommits(repository.gitStore, source.taskId);
		const hashes = [...attribution.keys()];
		if (!hashes.length) return { commits: [], nonContiguousReason: "no-commits" };
		const commits: Commit[] = [];
		for (let offset = 0; offset < hashes.length; offset += 8) {
			commits.push(...await Promise.all(hashes.slice(offset, offset + 8).map(async hash => {
				const commit = await repository.commit(hash);
				const partIds = attribution.get(hash)!;
				return partIds.length ? { ...commit, partIds } : commit;
			})));
		}
		const chain = firstParentChain(commits);
		if (!chain) return { commits, nonContiguousReason: "not-first-parent-chain" };
		const base = chain[0]?.firstParent;
		return { commits: chain, range: { ...(base ? { base } : {}), tip: chain.at(-1)!.hash } };
	}
}

export class GitChanges {
	constructor(readonly gitStore: string, readonly scratch?: { gitObjects?: string; gitAlternates?: string; isolatedGitConfig: boolean; allowLazyFetch?: boolean; gitConfig?: string[] }) {}

	#read(args: string[], maxBuffer?: number, keepOutputPrefix = false, signal?: AbortSignal, acceptExitCode?: number, stdin?: string) {
		// No index or checkout is used, even for attributes. Do not let configuration turn on tracing or helpers.
		return runVcsCommand("git", [`--git-dir=${this.gitStore}`, "-c", "core.bare=true", "-c", "core.attributesFile=/dev/null", ...(this.scratch?.gitConfig ?? []), ...args],
			this.gitStore, maxBuffer, keepOutputPrefix, { ...this.scratch, signal, acceptExitCode, stdin });
	}

	async text(args: string[]): Promise<string> { return (await this.#read(args)).stdout.toString("utf8").trimEnd(); }

	async commit(hash: string): Promise<Commit> {
		if (!gitHash.test(hash)) throw new ServerError("bad_request", "Expected a full Git commit hash");
		let output: string;
		try {
			// `^{commit}` checks the type; exact equality rejects ref-name fallback, abbreviations and annotated tags.
			output = await this.text(["rev-parse", "--verify", "--quiet", `${hash}^{commit}`]);
		} catch (error) {
			if (!(error instanceof VcsCommandError && error.exitCode === 1)) throw error;
			output = "";
		}
		if (output !== hash) throw new ServerError("not_found", "No commit with that full hash in this project");
		// Read the object's parent header: a shallow boundary must not be presented as a root commit.
		const { stdout } = await this.#read(["cat-file", "commit", hash]);
		const header = stdout.toString("utf8", 0, stdout.indexOf("\n\n"));
		const firstParent = /^parent ([0-9a-f]+)$/m.exec(header)?.[1];
		const { stdout: formatted } = await this.#read(["show", "-s", "--no-notes", "--no-show-signature", "--encoding=UTF-8",
			"--format=%s%x00%an%x00%aI", hash, "--"]);
		const [subject = "", author = "", time = ""] = formatted.toString("utf8").trimEnd().split("\0");
		return { hash, subject, author, time, ...(firstParent ? { firstParent } : {}) };
	}

	async isAncestor(hash: string, tip: string): Promise<boolean> {
		try { await this.#read(["merge-base", "--is-ancestor", hash, tip]); return true; }
		catch (error) { if (error instanceof VcsCommandError && error.exitCode === 1) return false; throw error; }
	}

	async mergeTree(base: string, current: string, incoming: string, signal: AbortSignal) {
		const { stdout } = await this.#read(["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", `--merge-base=${base}`, current, incoming], undefined, false, signal, 1);
		const [tree, ...paths] = stdout.toString().trimEnd().split("\0");
		if (!tree || !gitHash.test(tree)) throw new Error("Invalid replay tree");
		return { tree, conflicts: paths.filter(Boolean) };
	}

	async commitFiles(commits: Commit[], signal: AbortSignal): Promise<Map<string, FileDelta[]>> {
		const { stdout } = await this.#read(["diff-tree", "--stdin", "--root", "-r", "-M", "-l1000", "--raw", "--no-abbrev", "--numstat", "-z", ...diffOptions], undefined, false, signal, undefined,
			commits.map(commit => commit.firstParent ? `${commit.hash} ${commit.firstParent}` : commit.hash).join("\n") + "\n");
		const result = new Map<string, FileDelta[]>();
		let offset = 0;
		while (offset < stdout.length) {
			const end = stdout.indexOf(0, offset);
			const hash = stdout.toString("ascii", offset, end);
			if (end < 0 || !gitHash.test(hash)) throw new Error("Invalid batch diff header");
			const { files, consumed } = parseDiffRecords(stdout.subarray(end + 1), true);
			result.set(hash, files); offset = end + 1 + consumed;
		}
		return result;
	}

	async files({ base, tip }: CommitRange, signal?: AbortSignal): Promise<FileDelta[]> {
		const { stdout } = await this.#read(["diff-tree", "--no-commit-id", "-r", "-M", "-l1000", "--raw", "--no-abbrev", "--numstat", "-z",
			...diffOptions, base ?? this.#emptyTree(tip), tip, "--"], undefined, false, signal);
		return parseDiffRecords(stdout).files;
	}

	#emptyTree(tip: string): string { return tip.length === 40 ? emptyTree.sha1 : emptyTree.sha256; }

	async #side(side: BlobSide | undefined): Promise<ChangeFileSide | "binary" | "tooLarge" | undefined> {
		if (!side) return undefined;
		const size = Number(await this.text(["cat-file", "-s", side.hash]));
		if (size > MAX_CHANGE_SIDE_BYTES) return "tooLarge";
		const { stdout } = await this.#read(["cat-file", "blob", side.hash], MAX_CHANGE_SIDE_BYTES);
		if (stdout.includes(0)) return "binary";
		try { return { text: utf8.decode(stdout), hash: side.hash }; }
		catch { return "binary"; }
	}

 /** Bounded literal path read from a pinned tree, never a checkout. */
 async treeFile(commit: string, path: string): Promise<ChangeFileSide | "binary" | "tooLarge" | undefined> {
  const {stdout} = await this.#read(["ls-tree", "-z", commit, "--", `:(top,literal)${path}`]);
  const entry = /^(100[0-7]{3}) blob ([0-9a-f]+)\t/.exec(stdout.toString());
  return entry ? this.#side({mode:entry[1]!,hash:entry[2]!}) : undefined;
 }

	async file(range: CommitRange, delta: FileDelta): Promise<FilePayload> {
		const [before, after] = await Promise.all([this.#side(delta.before), this.#side(delta.after)]);
		if (before === "binary" || after === "binary") return { binary: true };
		if (before === "tooLarge" || after === "tooLarge") return this.#patch(range, delta);
		return { ...(before ? { before } : {}), ...(after ? { after } : {}) };
	}

	async #patch({ base, tip }: CommitRange, { file, before, after }: FileDelta): Promise<FilePayload> {
		const empty = this.#emptyTree(tip);
		// A file can be replaced by a directory of the same name. Compare an addition/deletion with the empty tree,
		// not the other commit's tree, so that the patch cannot include that directory's other files.
		const selection = !before ? [empty, tip, "--", `:(top,literal)${file.path}`] :
			!after ? [base!, empty, "--", `:(top,literal)${file.path}`] :
			file.previousPath ? [`${base}:${file.previousPath}`, `${tip}:${file.path}`, "--"] :
			[base!, tip, "--", `:(top,literal)${file.path}`];
		const { stdout, truncated } = await this.#read(["diff", "--no-renames", ...diffOptions, "--submodule=short",
			"--src-prefix=a/", "--dst-prefix=b/", "-U3", ...selection], MAX_CHANGE_PATCH_BYTES, true);
		const bytes = truncated ? stdout.subarray(0, stdout.lastIndexOf(10) + 1) : stdout;
		if (bytes.includes(0)) return { binary: true };
		try {
			const patch = utf8.decode(bytes);
			return { tooLarge: true, patch, ...(truncated ? { patchTruncated: true } : {}) };
		} catch { return { binary: true }; }
	}
}
