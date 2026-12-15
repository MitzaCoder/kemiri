/** Runs only in the low priority child. No database handles, landing proofs, writes or symlink traversal. */
import type { Artifact, ProjectStorageUsage, StorageSummary, StorageTotals, WorkspaceUsage } from "@kemiri/protocol";
import { artifactCopyFolder } from "./artifact-copy.ts";
import { constants, lstatSync, openSync, closeSync, readFileSync, readdirSync, type Stats } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { gitRepository, runVcsCommand } from "./task-changes.ts";

export type WorkspaceState = Pick<WorkspaceUsage, "label" | "state" | "updatedAt">;
export type StorageInputs = {
	dataDir: string;
	workspaces: Record<string, WorkspaceState>;
	disk?: { freeBytes: number; totalBytes: number };
	releases?: string;
	requestLog?: string;
	tempDir?: string;
	cacheFile?: string;
	changedWorkspaces?: string[];
	folderTimeoutMs?: number;
};
export type StorageSnapshot = { summary: StorageSummary; cache: string };

const ACTIVE_REFRESH_MS = 6 * 60 * 60_000;
const FOLDER_TIMEOUT_MS = 30_000;
const byBytes = (a: { bytes: number }, b: { bytes: number }) => b.bytes - a.bytes;
const allocated = (info: Stats) => info.blocks * 512;
const identity = (info: Stats) => `${info.dev}:${info.ino}`;
function totals(): StorageTotals {
	return { totalBytes: 0, workspaceBytes: 0, ignoredDirectoryBytes: 0, conversationBytes: 0, upgradeCopyBytes: 0,
		artifactBytes: 0, attachmentBytes: 0, requestLogBytes: 0, agentToolBytes: 0, releaseBytes: 0, temporaryBytes: 0, otherBytes: 0 };
}

function json(path: string) {
	const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try { return JSON.parse(readFileSync(fd, "utf8")); } finally { closeSync(fd); }
}

/** Git evaluates nested rules and negations. Only directory matches count, never individual ignored files.
 * A linked jj workspace often has no .git of its own. Use the project's Git directory with this work tree. */
async function ignoredDirectories(root: string, projectPath: string, dirs: string[], signal: AbortSignal) {
	const git = await gitRepository(root, true, signal) ?? await gitRepository(projectPath, true, signal);
	if (!git) return null;
	const paths = dirs.filter(path => path && !/^(?:\.jj|\.git)(?:\/|$)/.test(path));
	if (!paths.length) return new Set<string>();
	const { stdout } = await runVcsCommand("git", ["-c", "core.fsmonitor=false", `--git-dir=${git}`, `--work-tree=${root}`,
		"check-ignore", "--no-index", "--stdin", "-z"], root, undefined, false,
		{ stdin: paths.join("\0") + "\0", acceptExitCode: 1, signal });
	return new Set(stdout.toString().split("\0").filter(Boolean));
}

type Tree = {
	bytes: number;
	ignored: number | null;
	/** Only multiply linked files need an identity. Replay them even on cache hits, so removing one
	 * workspace transfers the charge to the next surviving link, without rescanning either tree. */
	links: [inode: string, bytes: number, ignored: boolean][];
};
type Sample = { tree: Tree; measuredAt: string; identity: string; finishedAt?: string };
type Cache = Record<string, Sample>;

async function measureTree(root: string, timeout: number, projectPath?: string): Promise<Tree> {
	const deadline = performance.now() + timeout;
	const checkTime = () => { if (performance.now() >= deadline) throw new Error("Folder measurement timed out"); };
	const directories = new Map<string, number>();
	const links = new Map<string, { bytes: number; dir: string }>();
	const pending = [""];
	while (pending.length) {
		checkTime();
		const dir = pending.pop()!;
		const path = join(root, dir);
		const info = lstatSync(path);
		if (!info.isDirectory()) throw new Error("Folder replaced during measurement");
		let bytes = allocated(info);
		for (const name of readdirSync(path)) {
			checkTime();
			const file = lstatSync(join(path, name), { throwIfNoEntry: false });
			if (!file) continue;
			if (file.isDirectory()) pending.push(join(dir, name));
			else if (file.nlink > 1) links.set(identity(file), { bytes: allocated(file), dir });
			else bytes += allocated(file);
		}
		directories.set(dir, bytes);
	}
	checkTime();
	const ignored = projectPath ? await ignoredDirectories(root, projectPath, [...directories.keys()],
		AbortSignal.timeout(Math.ceil(deadline - performance.now()))).catch(() => null) : null;
	const tree: Tree = { bytes: 0, ignored: ignored ? 0 : null, links: [] };
	for (const [dir, bytes] of directories) {
		tree.bytes += bytes;
		if (ignored?.has(dir)) tree.ignored = (tree.ignored ?? 0) + bytes;
	}
	for (const [inode, { bytes, dir }] of links) tree.links.push([inode, bytes, ignored?.has(dir) ?? false]);
	return tree;
}

/** The last sweep is a diagnostic only. Never run a landing proof to build the summary. */
function attachCleanupReasons(root: string, project: ProjectStorageUsage) {
	try {
		const { checkedAt, kept } = json(join(root, "workspace-cleanup.json"));
		if (typeof checkedAt !== "string" || !Number.isFinite(Date.parse(checkedAt)) || !Array.isArray(kept)) return;
		project.cleanupCheckedAt = checkedAt;
		const reasons = new Map<string, string>();
		for (const row of kept) if (typeof row?.id === "string" && typeof row.reason === "string") reasons.set(row.id, row.reason);
		for (const workspace of project.workspaces) {
			const reason = reasons.get(workspace.id);
			// A later run or replacement invalidates the old decision, even if the worker has the same name.
			if (reason && workspace.state !== "running" && Date.parse(workspace.updatedAt) <= Date.parse(checkedAt)) workspace.keepReason = reason;
		}
	} catch { /* No completed sweep yet, or a missing diagnostic. Byte counts are still valid. */ }
}

function readCache(file?: string): { previous: Cache; compressed?: Buffer } {
	if (file) {
		try {
			const compressed = readFileSync(file, { flag: constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK });
			return { previous: JSON.parse(Buffer.from(Bun.zstdDecompressSync(compressed)).toString()), compressed };
		}
		catch { /* Disposable; rebuild after corruption. */ }
	}
	return { previous: {} };
}

export async function measureStorage(input: StorageInputs): Promise<StorageSnapshot> {
	const { dataDir, tempDir = tmpdir(), folderTimeoutMs = FOLDER_TIMEOUT_MS } = input;
	const { previous, compressed } = readCache(input.cacheFile);
	for (const path of input.changedWorkspaces ?? []) delete previous[path];
	const cache: Cache = {};
	const now = new Date().toISOString();
	const summary: StorageSummary = { measuredAt: now, partial: false, diskFreeBytes: input.disk?.freeBytes ?? null,
		diskTotalBytes: input.disk?.totalBytes ?? null, totals: totals(), projects: [] };
	const seen = new Set<string>();
	const charge = (tree: Tree) => {
		let { bytes, ignored } = tree;
		for (const [inode, size, rebuildable] of tree.links) {
			if (seen.has(inode)) continue;
			seen.add(inode);
			bytes += size;
			if (rebuildable && ignored !== null) ignored += size;
		}
		return { bytes, ignored };
	};
	const folder = async (path: string, owner: StorageSummary | ProjectStorageUsage) => {
		try { return charge(await measureTree(path, folderTimeoutMs)).bytes; }
		catch { owner.partial = true; return 0; }
	};
	const temporary = async (path: string, owner: StorageSummary | ProjectStorageUsage) => {
		const info = lstatSync(path, { throwIfNoEntry: false });
		if (!info?.isDirectory() || info.uid !== process.getuid?.()) return;
		const saved = previous[path];
		const sample = saved?.identity === identity(info) && Date.now() - Date.parse(saved.measuredAt) < ACTIVE_REFRESH_MS ? saved :
			{ identity: identity(info), measuredAt: now, tree: await measureTree(path, folderTimeoutMs) };
		cache[path] = sample;
		owner.totals.temporaryBytes += charge(sample.tree).bytes;
	};
	const tempCopies = new Set<string>();
	try {
		for (const name of readdirSync(tempDir)) if (name.startsWith("kemiri-artifact-read-")) tempCopies.add(name);
	} catch { summary.partial = true; }
	const artifacts = async (path: string, project: ProjectStorageUsage) => {
		const index = json(join(path, "index.json")) as { artifacts: Artifact[] };
		for (const artifact of index.artifacts) {
			let bytes = 0;
			for (const version of artifact.versions ?? [artifact]) {
				bytes += version.size;
				if (!tempCopies.size) continue;
				const name = artifactCopyFolder(dataDir, project.projectId, artifact.id, version.version);
				if (tempCopies.delete(name)) await temporary(join(tempDir, name), project).catch(() => { project.partial = true; });
			}
			project.totals.artifactBytes += bytes;
			project.largestArtifacts.push({ id: artifact.id, label: artifact.name, bytes });
		}
		project.largestArtifacts.sort(byBytes).splice(50);
	};
	const workspaces = async (path: string, project: ProjectStorageUsage, projectPath: string, threadId: string, checkout = false) => {
		const names = checkout ? ["checkout"] : readdirSync(path);
		for (const name of names) {
			const root = join(path, name);
			try {
				const info = lstatSync(root, { throwIfNoEntry: false });
				if (!info?.isDirectory()) continue;
				const id = checkout ? `thread:${threadId}` : `worker:${threadId}/${name}`;
				const state = input.workspaces[root] ?? { label: checkout ? threadId : name, state: "unknown", updatedAt: info.mtime.toISOString() };
				const saved = previous[root];
				const finishedAt = state.state === "finished" ? state.updatedAt : undefined;
				// An unopened project has no live state yet. Do not lose its finished cache on startup.
				const fresh = saved?.finishedAt ? state.state === "unknown" || saved.finishedAt === finishedAt :
					!finishedAt && saved && Date.now() - Date.parse(saved.measuredAt) < ACTIVE_REFRESH_MS;
				const sample: Sample = fresh && saved.identity === identity(info) ? saved : {
					tree: await measureTree(root, folderTimeoutMs, projectPath), measuredAt: now, identity: identity(info),
					...(finishedAt ? { finishedAt } : {}),
				};
				cache[root] = sample;
				const { bytes, ignored } = charge(sample.tree);
				project.totals.workspaceBytes += bytes;
				project.totals.ignoredDirectoryBytes += ignored ?? 0;
				project.workspaces.push({ id, ...state, bytes, ignoredDirectoryBytes: ignored, measuredAt: sample.measuredAt });
			} catch { project.partial = true; }
		}
	};
	const threads = async (path: string, project: ProjectStorageUsage, projectPath: string) => {
		for (const thread of readdirSync(path, { withFileTypes: true })) {
			if (!thread.isDirectory()) continue;
			const dir = join(path, thread.name);
			await workspaces(dir, project, projectPath, thread.name, true);
			const workers = join(dir, "workers");
			if (lstatSync(workers, { throwIfNoEntry: false })?.isDirectory()) await workspaces(workers, project, projectPath, thread.name);
		}
	};
	const projects = async (path: string) => {
		for (const entry of readdirSync(path, { withFileTypes: true })) {
			if (!entry.isDirectory()) continue;
			const root = join(path, entry.name);
			const project: ProjectStorageUsage = { projectId: entry.name, name: entry.name, partial: false, totals: totals(), workspaces: [], largestArtifacts: [], upgradeCopies: [] };
			const sizes = project.totals;
			let projectPath = "";
			try {
				const metadata = json(join(root, "project.json"));
				if (typeof metadata.name !== "string" || typeof metadata.path !== "string") throw new Error("Invalid project metadata");
				project.name = metadata.name;
				projectPath = metadata.path;
			} catch { project.partial = true; }
			for (const name of readdirSync(root)) {
				const child = join(root, name);
				try {
					const info = lstatSync(child);
					if (info.isFile()) {
						const bytes = allocated(info);
						if (/^session\.sqlite(?:-(?:wal|shm|journal))?$/.test(name)) sizes.conversationBytes += bytes;
						else if (/^session\.sqlite\..+\.backup$/.test(name)) {
							sizes.upgradeCopyBytes += bytes;
							project.upgradeCopies.push({ id: name, label: name, bytes });
						} else sizes.otherBytes += bytes;
					} else if (info.isDirectory()) {
						if (name === "workspaces") await workspaces(child, project, projectPath, "main");
						else if (name === "threads") await threads(child, project, projectPath);
						else if (name === "artifacts") await artifacts(child, project);
						else if (name === "attachments" || name === "draft-attachments") sizes.attachmentBytes += await folder(child, project);
						else sizes.otherBytes += await folder(child, project);
					}
				} catch { project.partial = true; }
			}
			attachCleanupReasons(root, project);
			project.workspaces.sort(byBytes);
			project.upgradeCopies.sort(byBytes);
			summary.partial ||= project.partial;
			sizes.totalBytes = sumKinds(sizes);
			for (const kind of Object.keys(sizes) as (keyof StorageTotals)[]) summary.totals[kind] += sizes[kind];
			summary.projects.push(project);
		}
	};
	const sizes = summary.totals;
	const logs = new Set<string>();
	if (input.requestLog) {
		for (const suffix of ["", "-wal", "-shm", "-journal"]) logs.add(resolve(input.requestLog) + suffix);
	}
	for (const name of readdirSync(dataDir)) {
		const path = join(dataDir, name);
		try {
			const info = lstatSync(path);
			if (info.isFile()) {
				if (/^request-log(?:-v\d+)?\.sqlite(?:-(?:wal|shm|journal))?$/.test(name) || logs.has(resolve(path))) sizes.requestLogBytes += allocated(info);
				else sizes.otherBytes += allocated(info);
			} else if (info.isDirectory()) {
				if (name === "projects") await projects(path);
				else if (name === "tools" || name === "official-agents") sizes.agentToolBytes += await folder(path, summary);
				else sizes.otherBytes += await folder(path, summary);
			}
		} catch { summary.partial = true; }
	}
	// A request log can be configured outside the data directory. Never open it.
	for (const file of logs) {
		if (file.startsWith(resolve(dataDir) + "/")) continue;
		try {
			const info = lstatSync(file, { throwIfNoEntry: false });
			if (info?.isFile()) sizes.requestLogBytes += allocated(info);
		} catch { summary.partial = true; }
	}
	if (input.releases) sizes.releaseBytes = await folder(input.releases, summary);
	try {
		const browsers = join(dataDir, "tools", "browser-workers");
		const exists = lstatSync(join(dataDir, "tools"), { throwIfNoEntry: false })?.isDirectory()
			&& lstatSync(browsers, { throwIfNoEntry: false })?.isDirectory();
		for (const file of exists ? readdirSync(browsers) : []) {
			if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
			try {
				const { directory, launcher } = json(join(browsers, file));
				if (dirname(directory) === tempDir && /^kab-[a-zA-Z0-9]{6}$/.test(basename(directory)) && launcher === join(directory, "agent-browser")) await temporary(directory, summary);
			} catch { summary.partial = true; }
		}
	} catch { summary.partial = true; }
	sizes.totalBytes = sumKinds(sizes);
	summary.projects.sort((a, b) => b.totals.totalBytes - a.totals.totalBytes);
	const updated = Buffer.from(Bun.zstdCompressSync(JSON.stringify(cache)));
	return { summary, cache: compressed?.equals(updated) ? "" : updated.toString("base64") };
}

function sumKinds({ totalBytes, ignoredDirectoryBytes, ...kinds }: StorageTotals): number {
	return Object.values(kinds).reduce((sum, n) => sum + n, 0);
}

export async function runStorageMeasurement() {
	const input: StorageInputs = await Bun.stdin.json();
	await Bun.write(Bun.stdout, JSON.stringify(await measureStorage(input)));
}
if (import.meta.main) await runStorageMeasurement();
