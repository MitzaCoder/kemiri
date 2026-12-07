import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { MAX_CHANGE_FILES, normalizeGithubRepo, resolveRef, type ProjectLinks, type PullReviewSnapshot, type PullReviewThread, type PullReviewThreadPlacement, type PullReviewVersion, type PullReviewViewed, type PullReviewReadFileRequest, type PullReviewSetViewedRequest, type PullReviewRememberRequest, type PullReviewFile, type ChangeCommit } from "@kemiri/protocol";
import { runHostCommand, type RunCommand } from "./host-commands.ts";
import { GitChanges, fileWithContentHash, validChangePath } from "./project-changes.ts";
import { runVcsCommand, VcsCommandError } from "./task-changes.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import { isSensitiveCodePath } from "./project-files.ts";
import { ServerError } from "./errors.ts";

const READ_MS = 30_000;
const RETRY_MS = 600_000;
const HASH = /^[a-f0-9]{40}$/;
const QUERY = `query($owner: String!, $name: String!, $number: Int!) {
 viewer { login }
 repository(owner: $owner, name: $name) { nameWithOwner pullRequest(number: $number) {
 number title bodyText url author { login } state isDraft reviewDecision mergeable baseRefName headRefName baseRefOid headRefOid
 commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { __typename ... on CheckRun { name status conclusion detailsUrl } ... on StatusContext { context state targetUrl } } } } } } }
 reviewThreads(first: 100) { pageInfo { hasNextPage } nodes { id path line originalLine diffSide isOutdated isResolved comments(first: 50) { pageInfo { hasNextPage } nodes { id bodyText author { login } createdAt url diffHunk } } } }
 } }
}`;
const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");
const exactVersion = (a: PullReviewVersion, b: PullReviewVersion) => a.head === b.head && a.base === b.base;
const sensitive = (path: string) => path.split("/").some(isSensitiveCodePath);
const safeLink = (value: unknown): string | null => {
	if (typeof value !== "string") return null;
	try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.href : null; } catch { return null; }
};

type GithubPull = { number: number; title: string; bodyText: string; author?: { login: string } | null; state: string; isDraft?: boolean; reviewDecision?: string | null; mergeable?: string | null; baseRefName: string; headRefName: string; baseRefOid: string; headRefOid: string;
	commits?: { nodes?: { commit?: { statusCheckRollup?: { contexts?: { nodes?: ({ __typename: string; name?: string; status?: string; conclusion?: string | null; detailsUrl?: string; context?: string; state?: string; targetUrl?: string } | null)[] } } } }[] };
	reviewThreads?: { pageInfo?: { hasNextPage: boolean }; nodes?: ({ id: string; path: string; line: number | null; originalLine: number | null; diffSide: string; isOutdated: boolean; isResolved: boolean; comments: { pageInfo?: { hasNextPage: boolean }; nodes?: ({ id: string; bodyText: string; author?: { login: string }; createdAt: string; url: string; diffHunk: string } | null)[] } } | null)[] };
};
type Metadata = Omit<PullReviewSnapshot, "version" | "reviewed" | "viewed" | "files" | "sinceFiles" | "sinceMode" | "truncated" | "commits" | "error"> & { baseTip: string; head: string };
type RecordFile = { reviewed: PullReviewVersion | null; viewed: PullReviewViewed[] };
/** A deletion is a changed state, even if its before blob was previously viewed. */
function pullFileIdentity(delta: Parameters<typeof fileWithContentHash>[0]): PullReviewFile {
	const file = fileWithContentHash(delta);
	if (file.status === "deleted" && file.contentHash) return { ...file, contentHash: createHash("sha1").update(`deleted\0${file.contentHash}`).digest("hex") };
	return file;
}
type DiffSelection = { files: PullReviewFile[]; truncated: boolean; mode: "range" | "replayed" | "conflicts" };
type Cache = { review: PullReviewSnapshot; repoDir: string; recordPath: string; expires: number };
type Options = { dataDir: string; links: (projectId: string) => Promise<ProjectLinks>; run?: RunCommand; now?: () => number; /** Test-only injected local Git remote, never supplied by a client. */ remote?: (repo: string) => string };

/** Extract the quoted line from GitHub's hunk using its original side and line number, never guessing at content. */
export function quoteAtHunk(hunk: string, side: "before" | "after", line: number | null): string {
	if (!line) return "";
	let before = 0, after = 0;
	for (const row of hunk.split("\n")) {
		const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
		if (header) { before = Number(header[1]); after = Number(header[2]); continue; }
		if (!before && !after) continue;
		const old = row.startsWith("-") || row.startsWith(" "), next = row.startsWith("+") || row.startsWith(" ");
		if (side === "before" && old && before === line || side === "after" && next && after === line) return row.slice(1);
		if (old) before++; if (next) after++;
	}
	return "";
}

/** Only a unique exact quote can relocate outdated or original-side threads in a replay. */
export function placePullThread(thread: PullReviewThread, text: string | undefined, direct: boolean): PullReviewThreadPlacement {
	if (text === undefined) return { thread, line: null };
	const lines = text.split(/\r\n|\n|\r/);
	if (!thread.outdated && direct && thread.line && thread.line <= lines.length) return { thread, line: thread.line };
	if (!thread.quote.trim()) return { thread, line: null };
	const hits = lines.flatMap((line, index) => line === thread.quote ? [index + 1] : []);
	return { thread, line: hits.length === 1 ? hits[0]! : null };
}

function metadataFrom(output: unknown, repo: string, number: number, now: number): Metadata {
	const json = output as { errors?: unknown[]; data?: { viewer?: { login?: string }; repository?: { nameWithOwner: string; pullRequest?: GithubPull | null } } };
	const account = json.data?.viewer?.login, node = json.data?.repository?.pullRequest;
	if (json.errors?.length || !account || !node || json.data?.repository?.nameWithOwner.toLowerCase() !== repo.toLowerCase() || node.number !== number || !HASH.test(node.baseRefOid) || !HASH.test(node.headRefOid)) throw new ServerError("not_found", "Could not read this pull request through the active GitHub account");
	const checks = (node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? []).flatMap(check => !check ? [] : [{ name: check.name ?? check.context ?? "Check", state: check.conclusion ?? check.status ?? check.state ?? "UNKNOWN", url: safeLink(check.detailsUrl ?? check.targetUrl) }]);
	const threads: PullReviewThread[] = (node.reviewThreads?.nodes ?? []).flatMap(thread => {
		if (!thread || !validChangePath(thread.path)) return [];
		const side = thread.diffSide === "LEFT" ? "before" : "after";
		const comments = (thread.comments.nodes ?? []).filter(comment => comment !== null);
		const hidden = sensitive(thread.path);
		return [{ id: thread.id, path: thread.path, side, line: thread.line && thread.line > 0 ? thread.line : null, originalLine: thread.originalLine && thread.originalLine > 0 ? thread.originalLine : null,
			quote: hidden ? "" : quoteAtHunk(comments[0]?.diffHunk ?? "", side, thread.originalLine ?? thread.line), outdated: thread.isOutdated, resolved: thread.isResolved,
			comments: comments.map(comment => ({ id: comment.id, author: comment.author?.login ?? null, body: hidden ? "Comment on a protected file." : comment.bodyText, at: comment.createdAt, url: safeLink(comment.url) ?? `https://github.com/${repo}/pull/${number}` })), truncated: thread.comments.pageInfo?.hasNextPage === true }];
	});
	return { account, repo, number, url: `https://github.com/${repo}/pull/${number}`, title: node.title, body: node.bodyText, author: node.author?.login ?? null, baseBranch: node.baseRefName,
		headBranch: node.headRefName, state: node.isDraft ? "DRAFT" : node.state, reviewDecision: node.reviewDecision ?? null, mergeable: node.mergeable ?? null,
		baseTip: node.baseRefOid, head: node.headRefOid, checkedAt: new Date(now).toISOString(), checks, threads, threadsTruncated: node.reviewThreads?.pageInfo?.hasNextPage === true };
}

/** Private, read-only remote review. Every file read is tied to a server-observed version and linked project. */
export class PullReviewService {
	#cache = new Map<string, Cache>();
	#reads = new Map<string, Promise<PullReviewSnapshot>>();
	#queues = new Map<string, Promise<unknown>>();
	readonly #now: () => number;
	readonly #run: RunCommand;
	constructor(readonly options: Options) { this.#now = options.now ?? Date.now; this.#run = options.run ?? runHostCommand; }
	async #target(projectId: string, ref: string) {
		const links = await this.options.links(projectId), resolved = resolveRef(ref, links);
		if (!resolved || resolved.source !== "github" || resolved.kind === "issue" || !Number.isSafeInteger(resolved.number) || resolved.number < 1) throw new ServerError("bad_request", "Expected a GitHub pull request URL or number");
		const repo = normalizeGithubRepo(resolved.repo);
		if (!repo || !/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/.test(repo) || [".", ".."].includes(repo.split("/")[1]!) || !links.githubRepos.some(name => name.toLowerCase() === repo.toLowerCase())) throw new ServerError("bad_request", "This pull request belongs to a repository without this project; open it on GitHub");
		return { repo, number: resolved.number, key: `${repo.toLowerCase()}#${resolved.number}` };
	}
	#serial<T>(repoDir: string, work: () => Promise<T>): Promise<T> {
		const previous = this.#queues.get(repoDir) ?? Promise.resolve();
		const job = previous.catch(() => undefined).then(work);
		this.#queues.set(repoDir, job);
		void job.finally(() => { if (this.#queues.get(repoDir) === job) this.#queues.delete(repoDir); }).catch(() => undefined);
		return job;
	}
	async get(projectId: string, ref: string, cachePolicy: "reuse" | "retry-error" | "refresh" = "reuse"): Promise<PullReviewSnapshot> {
		const target = await this.#target(projectId, ref), cached = this.#cache.get(target.key);
		if (cached && this.#now() < cached.expires && cachePolicy !== "refresh" && (cachePolicy !== "retry-error" || !cached.review.error)) return cached.review;
		const reading = this.#reads.get(target.key); if (reading) return reading;
		const repoDir = join(this.options.dataDir, "pull-reviews", hashOf(target.repo.toLowerCase()));
		const work = this.#serial(repoDir, async () => {
			try {
				const [owner, name] = target.repo.split("/");
				const result = await this.#run("gh", ["api", "graphql", "-f", `query=${QUERY}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${target.number}`], { timeoutMs: 45_000 });
				if (result.missing) throw new ServerError("not_found", "GitHub CLI is not installed on this backend");
				if (result.exitCode === null) throw new ServerError("harness_failed", "GitHub did not finish responding. Try again.");
				if (result.exitCode !== 0) throw new ServerError("not_found", "GitHub is unavailable; check gh auth login on this backend");
				const metadata = metadataFrom(JSON.parse(result.stdout), target.repo, target.number, this.#now());
				await this.#fetch(repoDir, metadata);
				const reader = new GitChanges(repoDir, { isolatedGitConfig: true });
				const base = await reader.text(["merge-base", metadata.baseTip, metadata.head]);
				if (!HASH.test(base)) throw new Error("Missing merge base");
				const version = { head: metadata.head, base, at: metadata.checkedAt };
				const recordPath = join(repoDir, `review-${target.number}-${hashOf(metadata.account.toLowerCase())}.json`);
				const record = await this.#record(recordPath);
				const all = await reader.files({ base, tip: version.head });
				const since = record.reviewed ? await this.#since(repoDir, record.reviewed, version, async (_reader, rows, mode) => ({ files: rows.slice(0, MAX_CHANGE_FILES).map(row => row.file), truncated: rows.length > MAX_CHANGE_FILES, mode })) : null;
				const commits = await this.#commits(reader, base, version.head);
				const files = all.slice(0, MAX_CHANGE_FILES).map(pullFileIdentity);
				const truncated = all.length > MAX_CHANGE_FILES || !!since?.truncated;
				const observedFiles = [...files, ...since?.files ?? []];
				const viewed = record.viewed.filter(mark => observedFiles.some(file => file.path === mark.path && file.contentHash === mark.contentHash) || truncated && !observedFiles.some(file => file.path === mark.path));
				if (viewed.length !== record.viewed.length) await writeJsonFile(recordPath, { reviewed: record.reviewed, viewed }, 0o600);
				const { baseTip: _, head: __, ...facts } = metadata;
				const review: PullReviewSnapshot = { ...facts, version, reviewed: record.reviewed, viewed, files,
					sinceFiles: since?.files ?? null, sinceMode: since?.mode ?? null, truncated, commits, error: null };
				this.#cache.set(target.key, { review, repoDir, recordPath, expires: this.#now() + READ_MS });
				return review;
			} catch (error) {
				const last = this.#cache.get(target.key);
				if (last) { last.review = { ...last.review, error: "GitHub or the private copy could not be refreshed. Showing the last read version." }; last.expires = this.#now() + RETRY_MS; return last.review; }
				if (error instanceof ServerError) throw error;
				throw new ServerError("harness_failed", "Could not fetch or read the private pull request copy");
			}
		});
		this.#reads.set(target.key, work); void work.finally(() => this.#reads.delete(target.key)).catch(() => undefined); return work;
	}
	async #record(path: string): Promise<RecordFile> {
		const input = await readJsonFile(path) as RecordFile | undefined;
		if (!input) return { reviewed: null, viewed: [] };
		if (!Array.isArray(input.viewed) || input.viewed.some(row => !validChangePath(row.path) || !HASH.test(row.contentHash)) || input.reviewed && (!HASH.test(input.reviewed.head) || !HASH.test(input.reviewed.base))) throw new Error("Invalid private review record");
		return input;
	}
	async #fetch(repoDir: string, metadata: Metadata): Promise<void> {
		await mkdir(repoDir, { recursive: true, mode: 0o700 });
		try { await stat(join(repoDir, "HEAD")); } catch { await runVcsCommand("git", ["init", "--bare", "--template=", repoDir], repoDir, undefined, false, { isolatedGitConfig: true }); }
		const reader = new GitChanges(repoDir, { isolatedGitConfig: true });
		let present = true;
		for (const hash of [metadata.head, metadata.baseTip]) try { await reader.commit(hash); } catch { present = false; }
		const prefix = `refs/kemiri/pulls/${metadata.number}`;
		if (!present) {
			const remote = this.options.remote?.(metadata.repo) ?? `https://github.com/${metadata.repo}.git`;
			const transport = this.options.remote ? ["-c", "protocol.file.allow=always"] : ["-c", "protocol.https.allow=always", "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"];
			const config = ["-c", "protocol.allow=never", ...transport, "-c", "core.hooksPath=/dev/null", "-c", "fetch.recurseSubmodules=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false"];
			try {
				await runVcsCommand("git", [`--git-dir=${repoDir}`, ...config, "fetch", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-gc", "--", remote, `+${metadata.head}:${prefix}/head`, `+${metadata.baseTip}:${prefix}/base-tip`], repoDir, undefined, false, { isolatedGitConfig: true, timeoutMs: 120_000 });
			} catch (error) {
				if (error instanceof VcsCommandError && error.reason === "timeout") throw new ServerError("harness_failed", "Fetching the private Git copy took too long. Try again.");
				throw new ServerError("harness_failed", "Could not fetch the private Git copy. Check GitHub access and retry.");
			}
		}
		await reader.commit(metadata.head); await reader.commit(metadata.baseTip);
		// Pin exact inspected objects even when they were already available from a previous fetch.
		for (const [name, hash] of [["head", metadata.head], ["base-tip", metadata.baseTip]]) await reader.text(["update-ref", `${prefix}/${name}`, hash!]);
	}
	async #commits(reader: GitChanges, base: string, head: string): Promise<ChangeCommit[]> {
		const output = await reader.text(["log", "--max-count=100", "--no-show-signature", "--no-notes", "--format=%H%x00%s%x00%an%x00%aI%x00", `${base}..${head}`, "--"]);
		const fields = output.split("\0");
		const commits: ChangeCommit[] = [];
		for (let i = 0; i+3 < fields.length; i += 4) { const hash = fields[i]!.trim(); if (HASH.test(hash)) commits.push({ hash, subject: fields[i+1]!, author: fields[i+2]!, time: fields[i+3]!, landed: false }); }
		return commits.reverse();
	}
	async #since<T>(repoDir: string, reviewed: PullReviewVersion, version: PullReviewVersion, work: (reader: GitChanges, rows: { file: PullReviewFile; delta: Awaited<ReturnType<GitChanges["files"]>>[number]; range: { base: string; tip: string }; reader: GitChanges }[], mode: DiffSelection["mode"]) => Promise<T>): Promise<T> {
		const repository = new GitChanges(repoDir, { isolatedGitConfig: true });
		const prepare = async (reader: GitChanges, range: { base: string; tip: string }, conflict = false) => (await reader.files(range)).map(delta => ({ reader, range, delta, file: { ...pullFileIdentity(delta), ...(conflict ? { replayConflict: true as const } : {}) } }));
		if (reviewed.base === version.base) return work(repository, await prepare(repository, { base: reviewed.head, tip: version.head }), "range");
		const scratch = await mkdtemp(join(tmpdir(), "kemiri-pull-replay-"));
		try {
			await runVcsCommand("git", ["init", "--bare", "--template=", scratch], scratch, undefined, false, { isolatedGitConfig: true });
			const replay = new GitChanges(scratch, { gitObjects: join(scratch, "objects"), gitAlternates: join(repoDir, "objects"), isolatedGitConfig: true });
			let merged: Awaited<ReturnType<GitChanges["mergeTree"]>>;
			try { merged = await replay.mergeTree(reviewed.base, version.base, reviewed.head, AbortSignal.timeout(10_000)); }
			catch (error) { if (!(error instanceof VcsCommandError)) throw error; return await work(repository, await prepare(repository, { base: reviewed.head, tip: version.head }, true), "conflicts"); }
			const conflicts = new Set(merged.conflicts);
			const touches = (file: PullReviewFile) => [file.path, file.previousPath].some(path => path && [...conflicts].some(conflict => path === conflict || path.startsWith(`${conflict}/`) || conflict.startsWith(`${path}/`)));
			const clean = (await prepare(replay, { base: merged.tree, tip: version.head })).filter(row => !touches(row.file));
			const fallback = conflicts.size ? (await prepare(repository, { base: reviewed.head, tip: version.head }, true)).filter(row => touches(row.file)) : [];
			return await work(replay, [...clean, ...fallback], conflicts.size ? "conflicts" : "replayed");
		} finally { await rm(scratch, { recursive: true, force: true }); }
	}
	async #current(projectId: string, ref: string, account: string, version: PullReviewVersion): Promise<Cache> {
		const target = await this.#target(projectId, ref), current = this.#cache.get(target.key);
		if (!current || current.review.account !== account || !exactVersion(current.review.version, version)) throw new ServerError("bad_request", "The pull request version changed. Reopen the review.");
		return current;
	}
	async file(input: PullReviewReadFileRequest) {
		const current = await this.#current(input.projectId, input.source.ref, input.account, input.version), review = current.review;
		if (!validChangePath(input.path)) throw new ServerError("invalid_path", "Expected a relative changed file path");
		const listed = (input.mode === "since" ? review.sinceFiles : review.files)?.find(file => file.path === input.path);
		if (!listed) throw new ServerError("not_found", "No changed file at this path in the selection");
		if ((sensitive(listed.path) || listed.previousPath && sensitive(listed.previousPath)) && !input.reveal) return { sensitive: true as const, threads: [] };
		const read = async (reader: GitChanges, range: { base: string; tip: string }, delta: Awaited<ReturnType<GitChanges["files"]>>[number]) => {
			const result = delta.file.binary ? { binary: true as const } : await reader.file(range, delta);
			return { ...result, threads: review.threads.filter(thread => thread.path === delta.file.path || thread.path === delta.file.previousPath).map(thread => placePullThread(thread, thread.side === "before" ? result.before?.text : result.after?.text, input.mode === "all" || thread.side === "after")) };
		};
		if (input.mode === "since" && review.reviewed) return this.#since(current.repoDir, review.reviewed, review.version, async (_reader, rows) => {
			const row = rows.find(row => row.file.path === input.path); if (!row) throw new ServerError("not_found", "No changed file in the reviewed comparison"); return read(row.reader, row.range, row.delta);
		});
		const reader = new GitChanges(current.repoDir, { isolatedGitConfig: true }), range = { base: review.version.base, tip: review.version.head };
		const delta = (await reader.files(range)).find(delta => delta.file.path === input.path);
		if (!delta) throw new ServerError("not_found", "No changed file in this pull request");
		return read(reader, range, delta);
	}
 /** Internal follow-up read. The caller supplies only server-observed thread/accepted-note paths. */
 async followUpFile(input: Pick<PullReviewReadFileRequest,"projectId"|"source"|"account"|"version">, path: string) {
  const current = await this.#current(input.projectId,input.source.ref,input.account,input.version);
  if (!validChangePath(path) || sensitive(path)) throw new ServerError("invalid_path","Protected or invalid follow-up path");
  return new GitChanges(current.repoDir,{isolatedGitConfig:true}).treeFile(current.review.version.head,path);
 }

	async setViewed(input: PullReviewSetViewedRequest): Promise<PullReviewViewed[]> {
		const current = await this.#current(input.projectId, input.source.ref, input.account, input.version);
		return this.#serial(current.repoDir, async () => {
			const latest = await this.#current(input.projectId, input.source.ref, input.account, input.version);
			if (![...latest.review.files, ...latest.review.sinceFiles ?? []].some(file => file.path === input.path && file.contentHash === input.contentHash)) throw new ServerError("bad_request", "Viewed mark does not name the inspected file content");
			const viewed = latest.review.viewed.filter(mark => mark.path !== input.path);
			if (input.viewed) viewed.push({ path: input.path, contentHash: input.contentHash });
			await writeJsonFile(latest.recordPath, { reviewed: latest.review.reviewed, viewed }, 0o600);
			latest.review = { ...latest.review, viewed }; return viewed;
		});
	}
	async remember(input: PullReviewRememberRequest): Promise<PullReviewSnapshot> {
		const current = await this.#current(input.projectId, input.source.ref, input.account, input.version);
		return this.#serial(current.repoDir, async () => {
			const latest = await this.#current(input.projectId, input.source.ref, input.account, input.version), review = latest.review;
			if (review.error) throw new ServerError("bad_request", "Refresh the current pull request before remembering a review");
			const reader = new GitChanges(current.repoDir, { isolatedGitConfig: true });
			const reviewed = { ...review.version, at: new Date(this.#now()).toISOString() };
			// Pin each remembered version before replacing the record. A crash cannot unpin the old baseline.
			const prefix = `refs/kemiri/pulls/${review.number}/reviewed/${hashOf(review.account.toLowerCase())}/${reviewed.head}-${reviewed.base}`;
			await reader.text(["update-ref", `${prefix}/head`, reviewed.head]); await reader.text(["update-ref", `${prefix}/base`, reviewed.base]);
			await writeJsonFile(latest.recordPath, { reviewed, viewed: review.viewed }, 0o600);
			latest.review = { ...review, reviewed, sinceFiles: [], sinceMode: "range" }; return latest.review;
		});
	}
}
