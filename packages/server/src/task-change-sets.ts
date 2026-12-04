import { lstat } from "node:fs/promises";
import type { ChangeVersion, TaskChangeSetEntry } from "@kemiri/protocol";
import { VcsCommandError, runVcsCommand, type TaskChange } from "./task-changes.ts";

export const CHANGE_SET_LIMIT = 512;
const hashPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
export type ChangeMetadata = { hash: string; subject: string; author: string; time: string; firstParent?: string; tree: string; reverts?: string };
export type ChangeSetLedger = { changes: TaskChange[]; reversions: { hash: string; reverts: string }[] };

/** One bounded metadata read for a named set, never a scan of all refs. */
export async function changeMetadata(repo: string, hashes: string[], signal: AbortSignal): Promise<Map<string, ChangeMetadata>> {
	if (!hashes.length) return new Map();
	const { stdout } = await runVcsCommand("git", [`--git-dir=${repo}`, "log", "--no-walk=unsorted", "--no-show-signature", "--no-notes", "--no-patch", "-z", "--format=%H%x00%P%x00%T%x00%s%x00%an%x00%aI%x00%B", ...hashes, "--"], repo, undefined, false, { signal });
	const fields = stdout.toString("utf8").split("\0");
	fields.pop();
	if (fields.length % 7) throw new Error("Invalid change metadata");
	const commits = new Map<string, ChangeMetadata>();
	for (let i = 0; i < fields.length; i += 7) {
		const [hash, parents, tree, subject, author, time, message] = fields.slice(i, i + 7) as [string,string,string,string,string,string,string];
		commits.set(hash, { hash, firstParent: parents.split(" ")[0] || undefined, tree, subject, author, time, reverts: /(?:^|\n)This reverts commit ([0-9a-f]{40,64})\./.exec(message)?.[1] });
	}
	return commits;
}

type Evolution = Map<string, string[]>;
// Immutable predecessor edges, keyed by repository and hash. Never cache visibility or failed lookups.
const evolutionCache = new Map<string, string[]>();
const EVOLUTION_CACHE_LIMIT = 4096;
function newestFirst(evolution: Evolution): Evolution {
	const ordered: Evolution = new Map();
	const visits = new Set<string>();
	const add = (hash: string) => {
		if (visits.has(hash)) return;
		visits.add(hash);
		const parents = evolution.get(hash);
		if (!parents) return;
		for (const parent of parents) add(parent);
		ordered.set(hash, parents);
	};
	for (const hash of evolution.keys()) add(hash);
	return new Map([...ordered].reverse());
}
/** jj's evolog accepts a union of exact revisions, including hidden revisions. */
export async function readEvolution(path: string, hashes: string[], signal: AbortSignal, pinOperation = false): Promise<Evolution | undefined> {
	if (!hashes.length) return new Map();
	if (hashes.some(hash => !hashPattern.test(hash))) throw new Error("Invalid change hash");
	if (!(await lstat(`${path}/.jj`).then(() => true, () => false))) return undefined;
	const cacheKey = (hash: string) => `${path}\0${hash}`;
	const cached: Evolution = new Map();
	const missing: string[] = [];
	const visit = (hash: string) => {
		if (cached.has(hash) || missing.includes(hash)) return;
		if (cached.size + missing.length > CHANGE_SET_LIMIT) throw new VcsCommandError("output_limit");
		const previous = evolutionCache.get(cacheKey(hash));
		if (!previous) { missing.push(hash); return; }
		cached.set(hash, previous);
		for (const parent of previous) visit(parent);
	};
	for (const hash of hashes) visit(hash);
	if (!missing.length) return newestFirst(cached);
	try {
		const { stdout } = await runVcsCommand("jj", ["--ignore-working-copy", ...(pinOperation ? ["--at-op=@"] : []), "evolog", "--no-graph", "-r", missing.map(hash => `present(${hash})`).join(" | "), "-n", String(CHANGE_SET_LIMIT + 1), "-T", 'commit.commit_id() ++ " " ++ predecessors.map(|p| p.commit_id()).join(" ") ++ "\\n"'], path, undefined, false, { signal });
		const rows = stdout.toString().trim().split("\n").filter(Boolean);
		if (rows.length > CHANGE_SET_LIMIT) throw new VcsCommandError("output_limit");
		for (const row of rows) {
			const [hash, ...previous] = row.trim().split(" ");
			if (!hash || !hashPattern.test(hash)) continue;
			const parents = previous.filter(value => hashPattern.test(value));
			cached.set(hash, parents);
			evolutionCache.set(cacheKey(hash), parents);
		}
		while (evolutionCache.size > EVOLUTION_CACHE_LIMIT) evolutionCache.delete(evolutionCache.keys().next().value!);
		if (cached.size > CHANGE_SET_LIMIT) throw new VcsCommandError("output_limit");
		return newestFirst(cached);
	} catch (error) {
		signal.throwIfAborted();
		// Ordinary Git has no jj evolution. A jj read failure must not be mistaken for abandonment.
		if (await lstat(`${path}/.jj`).then(() => true, () => false)) throw error;
		return undefined;
	}
}

async function availableCommits(repo: string, hashes: string[], signal: AbortSignal): Promise<string[]> {
	if (!hashes.length) return [];
	if (hashes.some(hash => !hashPattern.test(hash))) throw new Error("Invalid change hash");
	const { stdout } = await runVcsCommand("git", [`--git-dir=${repo}`, "cat-file", "--batch-check=%(objectname) %(objecttype)"], repo, undefined, false, { stdin: hashes.join("\n") + "\n", signal });
	return stdout.toString().trim().split("\n").flatMap(row => {
		const [hash, type] = row.split(" ");
		return hash && type === "commit" ? [hash] : [];
	});
}

export async function readPatchIdentities(repo: string, hashes: string[], signal: AbortSignal) {
	hashes = await availableCommits(repo, hashes, signal);
	if (!hashes.length) return new Map<string, string>();
	const { stdout } = await runVcsCommand("git", [`--git-dir=${repo}`, "log", "--no-walk=unsorted", "--no-notes", "--no-show-signature", "--format=commit %H", "--no-ext-diff", "--no-textconv", "--no-color", "-p", ...hashes, "--"], repo, undefined, false, { signal });
	const result = await runVcsCommand("git", ["patch-id", "--stable"], repo, undefined, false, { stdin: stdout.toString(), signal });
	return new Map(result.stdout.toString().trim().split("\n").filter(Boolean).map(row => row.split(" ").reverse() as [string,string]));
}

async function nonAncestors(repo: string, hashes: string[], exclusions: string[], signal: AbortSignal) {
	if (!hashes.length) return new Set<string>();
	const { stdout } = await runVcsCommand("git", [`--git-dir=${repo}`, "rev-list", "--stdin", ...exclusions], repo, undefined, false, { stdin: hashes.join("\n") + "\n", signal });
	const wanted = new Set(hashes);
	return new Set(stdout.toString().trim().split("\n").filter(hash => wanted.has(hash)));
}

export async function resolveChangeSet(path: string, repo: string, ledger: ChangeSetLedger, taskId: string, partIds: string[], integrationTip: string | undefined, signal: AbortSignal) {
	const scope = new Set([taskId, ...partIds]);
	const rows = ledger.changes.filter(row => scope.has(row.taskId));
	const observed = new Map<string, ChangeVersion>();
	for (const row of rows) for (const version of row.versions ?? row.commits.map(hash => ({ hash }))) observed.set(version.hash, version);
	const seeds = [...observed.keys()];
	if (seeds.length > CHANGE_SET_LIMIT) throw new VcsCommandError("output_limit");
	if (!seeds.length) return { changes: [], commits: new Map<string, ChangeMetadata>(), selected: [] as string[] };
	const evolution = await readEvolution(path, seeds, signal);
	const groups = new Map<string, Set<string>>();
	const roots = (hash: string, seen = new Set<string>()): string[] => {
		if (seen.has(hash)) return [];
		seen.add(hash);
		const previous = evolution?.get(hash) ?? [];
		return previous.length ? [...new Set(previous.flatMap(parent => roots(parent, seen))) ] : [hash];
	};
	// All seeds and predecessor versions belong to their original roots. A squash can have two roots.
	if (evolution) {
		for (const hash of new Set([...seeds, ...evolution.keys()])) for (const root of roots(hash)) {
			const group = groups.get(root) ?? new Set<string>();
			group.add(root); group.add(hash); groups.set(root, group);
		}
	} else {
		const patches = await readPatchIdentities(repo, seeds, signal);
		for (const hash of seeds) {
			const patch = patches.get(hash);
			const key = patch ? `patch:${patch}` : hash;
			const group = groups.get(key) ?? new Set<string>(); group.add(hash); groups.set(key, group);
		}
	}
	const hashes = [...new Set([...groups.values()].flatMap(group => [...group]))];
	if (hashes.length > CHANGE_SET_LIMIT) throw new VcsCommandError("output_limit");
	// Include a revert of a revert so a restored change does not stay marked undone.
	const reversionTargets = new Set(hashes);
	const reversions: ChangeSetLedger["reversions"] = [];
	for (const reversion of ledger.reversions) if (reversionTargets.has(reversion.reverts)) {
		reversions.push(reversion); reversionTargets.add(reversion.hash);
	}
	const allHashes = [...new Set([...hashes, ...reversions.map(reversion => reversion.hash)])];
	if (allHashes.length > CHANGE_SET_LIMIT) throw new VcsCommandError("output_limit");
	const available = await availableCommits(repo, allHashes, signal);
	const metadata = await changeMetadata(repo, available, signal);
	const notLanded = integrationTip ? await nonAncestors(repo, available, [`^${integrationTip}`], signal) : new Set(allHashes);
	for (const hash of allHashes) if (!metadata.has(hash)) notLanded.add(hash);
	const visible = evolution ? new Set((await runVcsCommand("jj", ["--ignore-working-copy", "log", "--no-graph", "-r", `(${hashes.map(hash => `present(${hash})`).join(" | ")}) & ::visible_heads()`, "-T", 'commit_id ++ "\\n"'], path, undefined, false, { signal })).stdout.toString().trim().split("\n")) : undefined;
	const abandoned = visible ? new Set(hashes.filter(hash => !visible.has(hash))) : await nonAncestors(repo, hashes.filter(hash => metadata.has(hash)), ["--not", "--branches", "--tags", "--remotes"], signal);
	for (const hash of hashes) if (!metadata.has(hash)) abandoned.add(hash);
	// Evolution is newest first; prefer a landed version even if a duplicate remains visible.
	const evolutionOrder = [...(evolution?.keys() ?? seeds.slice().reverse())];
	const ordered = (group: Set<string>) => [...group].sort((a,b) => {
		const ia = evolutionOrder.indexOf(a), ib = evolutionOrder.indexOf(b);
		return (ia < 0 ? Infinity : ia) - (ib < 0 ? Infinity : ib);
	});
	// Plain Git lacks authoritative rewrite links. Same subject plus task is a hint, only when the
	// copies do not both appear on the integration branch. Keep the uncertainty in the response.
	const probable = new Set<string>();
	if (!evolution) {
		const bySubject = new Map<string, string>();
		for (const [key, group] of groups) {
			const hash = [...group][0]!;
			const subject = metadata.get(hash)?.subject;
			if (!subject) continue;
			const contributorIds = rows.filter(row => (row.versions ?? row.commits.map(hash => ({ hash }))).some(version => group.has(version.hash))).map(row => row.taskId).sort().join(",");
			const subjectKey = `${contributorIds}:${subject}`;
			const otherKey = bySubject.get(subjectKey);
			const other = otherKey ? groups.get(otherKey) : undefined;
			if (other && [...group].every(hash => notLanded.has(hash)) !== [...other].every(hash => notLanded.has(hash))) {
				for (const hash of group) other.add(hash);
				groups.delete(key); probable.add(otherKey!);
			} else bySubject.set(subjectKey, key);
		}
	}
	const undone = (hash: string, seen = new Set<string>()): boolean => {
		if (seen.has(hash)) return false;
		seen.add(hash);
		return reversions.some(reversion => reversion.reverts === hash && !notLanded.has(reversion.hash) && !undone(reversion.hash, new Set(seen)));
	};
	const changes: TaskChangeSetEntry[] = [];
	const chosen = new Set<string>();
	for (const [key, group] of groups) {
		const versions = ordered(group);
		const landed = versions.find(hash => !notLanded.has(hash));
		const waiting = versions.find(hash => !abandoned.has(hash));
		const representative = landed ?? waiting ?? versions[0]!;
		const reverted = landed && undone(landed);
		const state = reverted ? "reverted" : landed ? "on-main" : waiting ? "waiting" : "abandoned";
		const contributors = ledger.changes.filter(row => [...row.commits, ...(row.versions ?? []).map(version => version.hash)].some(hash => group.has(hash)));
		const taskIds = new Set(contributors.map(row => row.taskId));
		const selectedHash = state === "on-main" || state === "waiting" ? representative : undefined;
		changes.push({ key, subject: metadata.get(representative)?.subject ?? "", state, partIds: partIds.filter(id => taskIds.has(id)), shared: taskIds.size > 1,
			versions: versions.reverse().map(hash => ({ ...(observed.get(hash) ?? { hash }), ...(!metadata.has(hash) ? { available: false } : {}) })), ...(selectedHash ? { selectedHash } : {}), ...(probable.has(key) ? { probablySame: true } : {}), ...(contributors.some(row => row.attributionConflict) ? { attributionConflict: true } : {}) });
		if (selectedHash) chosen.add(selectedHash);
	}
	// Do not replay a revert of a change in the same set: both sides cancel.
	for (const hash of chosen) if (metadata.get(hash)?.reverts && changes.some(change => change.versions.some(version => version.hash === metadata.get(hash)?.reverts))) chosen.delete(hash);
	for (const change of changes) if (change.selectedHash && changes.some(other => other !== change && other.selectedHash === change.selectedHash)) change.mergedInto = change.selectedHash;
	const selected = [...chosen];
	// Named ancestry only, with the same output/deadline bound; a topological order handles interleaved commits.
	if (selected.length > 1) {
		const { stdout } = await runVcsCommand("git", [`--git-dir=${repo}`, "rev-list", "--topo-order", "--reverse", "--stdin"], repo, undefined, false, { stdin: selected.join("\n") + "\n", signal });
		selected.splice(0, selected.length, ...stdout.toString().trim().split("\n").filter(hash => chosen.has(hash)));
	}
	return { changes, commits: metadata, selected };
}
