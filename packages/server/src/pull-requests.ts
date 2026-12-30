import type { Board, BoardLater, PullRequestCatalogue, PullRequestRow, PullRequestsLaterRequest } from "@kemiri/protocol";
import { createHash } from "node:crypto";
import { runHostCommand, type RunCommand } from "./host-commands.ts";
import { GithubReviewReader, reviewRequestsFrom, type ReviewRequestsRead } from "./schedule-events.ts";
import { taskLater, validateLaterDeadline } from "./attention-later.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import { serverSettings } from "./server-settings.ts";
import { ServerError } from "./errors.ts";
import type { NotificationEvent } from "./notifications.ts";

class MissingGithubCli extends Error {}

const POLL_MS = 120_000;
const REST_MS = 600_000;
const REPOS_PER_QUERY = 10;
const PAGE_SIZE = 50;
const REVIEW_PAGE_SIZE = 100;
const REVIEWER = "__typename ... on User { login } ... on Team { slug organization { login } }";
const REQUEST_FIELDS = `reviewRequests(first: 50) { nodes { requestedReviewer { ${REVIEWER} } } }
 timelineItems(itemTypes: [REVIEW_REQUESTED_EVENT], last: 30) { nodes { ... on ReviewRequestedEvent { id createdAt requestedReviewer { ${REVIEWER} } } } }`;
const FIELDS = `number url title author { login avatarUrl(size: 64) ... on User { name } } createdAt totalCommentsCount repository { nameWithOwner } headRefName baseRefName headRefOid updatedAt bodyText isDraft additions deletions changedFiles reviewDecision
commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }`;

function search(query: string, review = false): string {
	return `search(query: ${JSON.stringify(`is:pr is:open archived:false sort:updated-desc ${query}`)}, type: ISSUE, first: ${review ? REVIEW_PAGE_SIZE : PAGE_SIZE}) { issueCount nodes { ... on PullRequest { ${FIELDS} ${review ? REQUEST_FIELDS : ""} } } }`;
}

type SearchNode = {
	number: number; url: string; title: string; createdAt?: string; totalCommentsCount?: number; author?: { login: string; name?: string; avatarUrl?: string } | null; repository: { nameWithOwner: string };
	headRefName: string; baseRefName: string; headRefOid: string; updatedAt: string; bodyText: string; isDraft: boolean;
	additions: number; deletions: number; changedFiles: number; reviewDecision: string | null;
	reviewRequests?: { nodes?: { requestedReviewer?: { __typename?: string } }[] };
	commits?: { nodes?: { commit?: { statusCheckRollup?: { state: string } | null } }[] };
};
type SearchPage = { issueCount: number; nodes: (SearchNode | null)[] };
type LaterRecord = { key: string; revision: number; later: BoardLater | null };
type TaskLink = NonNullable<PullRequestRow["taskLinks"]>[number];
type Options = {
	now?: () => number; intervalMs?: number; file?: string;
	/** Read only projects with event-schedule tasks on disk when the catalogue first loads. */
	linkedBoards?: () => Promise<Map<string, Board>>;
	projectName?: (projectId: string) => Promise<string>;
	notify?: (event: NotificationEvent) => void; resolve?: (tag: string) => void;
	boardAttentionCount?: () => Promise<number>;
};
const identity = (account: string, url: string) => `${account.toLowerCase()}\n${url.toLowerCase()}`;
const tagFor = (account: string, url: string) => `pull-review:${createHash("sha256").update(identity(account, url)).digest("hex").slice(0, 32)}`;
export const pullNeedsAttention = (row: PullRequestRow) => row.waiting || (row.own && row.review === "CHANGES_REQUESTED");

/** Event schedule tasks carry a marker and canonical ref; ordinary tasks mentioning a PR don't replace its row. */
export function linkedPullTasks(projectId: string, board: Board): Map<string, TaskLink> {
	const links = new Map<string, TaskLink>();
	for (const task of board.tasks) {
		if (task.archived || task.createdBy !== "harness" || !task.description.includes("\nReview requested at ")) continue;
		for (const ref of task.refs) {
			if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/i.test(ref)) continue;
			const later = taskLater(board, task);
			const link = { projectId, taskId: task.id, covered: task.state?.group === "needs_you" || task.status === "review" || !!later, ...(later ? { later } : {}) };
			const key = ref.toLowerCase();
			// Prefer a live attention row over an old completed run of the same PR.
			if (!links.has(key) || link.covered) links.set(key, link);
		}
	}
	return links;
}

/** One last-good GitHub snapshot shared by the catalogue and the review-request schedule. */
export class PullRequestReader {
	#catalogue: PullRequestCatalogue = { account: null, checkedAt: null, error: null, truncated: false, rows: [] };
	#rawRows: PullRequestRow[] = [];
	#reviews: ReviewRequestsRead = { ok: true, requests: [] };
	#nextAt = 0;
	#reading?: Promise<PullRequestCatalogue>;
	#timer?: ReturnType<typeof setTimeout>;
	#started = false;
	#listeners = new Set<(catalogue: PullRequestCatalogue) => void>();
	#taskLinks = new Map<string, Map<string, TaskLink>>();
	#later = new Map<string, LaterRecord>();
	#loaded?: Promise<void>;
	#writes: Promise<unknown> = Promise.resolve();
	#teamReader: GithubReviewReader;
	#teamAccount?: string;
	readonly #now: () => number;
	readonly #interval: number;
	constructor(readonly repos: () => Promise<Map<string, string[]>>, readonly run: RunCommand = runHostCommand, readonly options: Options = {}) {
		this.#now = options.now ?? Date.now;
		this.#interval = options.intervalMs ?? POLL_MS;
		this.#teamReader = new GithubReviewReader({ run, now: this.#now });
	}
	start(): void { this.#started = true; this.#arm(0); }
	invalidate(): void { this.#nextAt = 0; }
	stop(): void { this.#started = false; clearTimeout(this.#timer); this.#timer = undefined; }
	#arm(delay: number): void {
		clearTimeout(this.#timer);
		if (!this.#started) return;
		this.#timer = setTimeout(() => { void this.#background().finally(() => this.#arm(Math.max(this.#interval, this.#nextAt - this.#now()))); }, delay);
		this.#timer.unref?.();
	}
	async #background(): Promise<void> {
		try {
			await this.read();
		} catch { /* Next tick tries again. */ }
	}
	subscribe(listener: (catalogue: PullRequestCatalogue) => void): () => void {
		this.#listeners.add(listener);
		return () => { this.#listeners.delete(listener); };
	}
	async readReviews(): Promise<ReviewRequestsRead> {
		const catalogue = await this.read();
		return catalogue.error ? { ok: false, message: catalogue.error } : this.#reviews;
	}
	async #load(): Promise<void> {
		this.#loaded ??= (async () => {
			if (this.options.file) {
				const saved = await readJsonFile(this.options.file);
				if (saved && typeof saved === "object") {
					for (const [key, value] of Object.entries(saved)) {
						if (typeof value?.key === "string" && Number.isSafeInteger(value.revision) && value.revision >= 0 && (value.later === null || (value.later?.by === "user" && Number.isSafeInteger(value.later.times) && value.later.times > 0 && typeof value.later?.since === "string" && typeof value.later?.until === "string" && Number.isFinite(Date.parse(value.later.until))))) this.#later.set(key, value);
					}
				}
			}
			for (const [projectId, board] of await this.options.linkedBoards?.() ?? []) this.#taskLinks.set(projectId, linkedPullTasks(projectId, board));
		})();
		return this.#loaded;
	}
	#writeLater(): Promise<void> { return this.options.file ? writeJsonFile(this.options.file, Object.fromEntries(this.#later), 0o600) : Promise.resolve(); }
	#publish(catalogue: PullRequestCatalogue): void {
		if (JSON.stringify(catalogue) === JSON.stringify(this.#catalogue)) return;
		this.#catalogue = catalogue;
		for (const listener of this.#listeners) listener(catalogue);
	}
	#projectRows(account: string | null, rows: PullRequestRow[]): PullRequestRow[] {
		return rows.map(row => {
			const taskLinks = row.projectIds.flatMap(id => this.#taskLinks.get(id)?.get(row.url.toLowerCase()) ?? []);
			const saved = account ? this.#later.get(identity(account, row.url)) : undefined;
			const record = saved?.key === row.attentionKey ? saved : undefined;
			return { ...row, ...(taskLinks.length ? { taskLinks } : {}), laterRevision: record?.revision ?? 0,
				...(record?.later && Date.parse(record.later.until) > this.#now() ? { later: record.later } : {}) };
		});
	}
	needsYouCount(): number { return this.#catalogue.rows.filter(row => row.projectIds.length && pullNeedsAttention(row) && !row.later && !row.taskLinks?.some(link => link.covered)).length; }
	get account(): string | null { return this.#catalogue.account; }
	forgetProject(projectId: string): void {
		this.#taskLinks.delete(projectId);
		this.invalidate();
	}
	boardChanged(projectId: string, board: Board): void {
		this.#taskLinks.set(projectId, linkedPullTasks(projectId, board));
		this.#publish({ ...this.#catalogue, rows: this.#projectRows(this.#catalogue.account, this.#rawRows) });
	}
	async setLater(input: Omit<PullRequestsLaterRequest, "type" | "id">) {
		const job = this.#writes.then(async () => {
			await this.#load();
			const account = this.#catalogue.account;
			const row = this.#catalogue.rows.find(row => row.url === input.url);
			if (!account || input.account !== account || !row || !row.projectIds.length || row.taskLinks?.some(link => link.covered) || !pullNeedsAttention(row) || input.attentionKey !== row.attentionKey || row.laterRevision !== input.expectedRevision) throw new ServerError("bad_request", "This pull request changed. Reload the list before changing Later.");
			const now = this.#now();
			const later: BoardLater | null = input.until === null && !input.whenLast ? null : { until: validateLaterDeadline(input, now, false), since: new Date(now).toISOString(), times: (row.later?.times ?? 0) + 1, by: "user", ...(input.whenLast ? { whenLast: true } : {}) };
			const key = identity(account, row.url);
			const previous = this.#later.get(key);
			const revision = input.expectedRevision + 1;
			this.#later.set(key, { key: input.attentionKey, revision, later });
			try { await this.#writeLater(); } catch (error) { if (previous) this.#later.set(key, previous); else this.#later.delete(key); throw error; }
			this.#publish({ ...this.#catalogue, rows: this.#projectRows(account, this.#rawRows) });
			if (later) this.options.resolve?.(tagFor(account, row.url));
			return { revision, later, catalogue: this.#catalogue };
		});
		this.#writes = job.catch(() => undefined);
		return job;
	}
	async #returnLater(): Promise<void> {
		const job = this.#writes.then(async () => {
			const account = this.#catalogue.account;
			if (!account) return;
			const rows = this.#projectRows(account, this.#rawRows);
			let changed = false;
			const outstanding = rows.filter(row => row.projectIds.length > 0 && pullNeedsAttention(row) && !row.later && !row.taskLinks?.some(link => link.covered)).length + (rows.some(row => row.later?.whenLast) ? await this.options.boardAttentionCount?.() ?? 0 : 0);
			for (const row of rows) {
				const key = identity(account, row.url), record = this.#later.get(key);
				if (!record?.later || record.key !== row.attentionKey) continue;
				if (Date.parse(record.later.until) <= this.#now() || (record.later.whenLast && outstanding === 0)) {
					this.#later.set(key, { ...record, revision: record.revision + 1, later: null }); changed = true;
				}
			}
			if (changed) await this.#writeLater();
			this.#publish({ ...this.#catalogue, rows: this.#projectRows(account, this.#rawRows) });
		});
		this.#writes = job.catch(() => undefined);
		await job;
	}
	read(): Promise<PullRequestCatalogue> {
		if (this.#reading) return this.#reading;
		if (this.#now() < this.#nextAt) return this.#returnLater().then(() => this.#catalogue);
		this.#reading = (async () => {
			const catalogue = await this.#refresh();
			const previous = this.#catalogue;
			this.#rawRows = catalogue.rows;
			this.#publish({ ...catalogue, rows: this.#projectRows(catalogue.account, catalogue.rows) });
			await this.#returnLater();
			const current = this.#catalogue;
			if (catalogue.account) {
				for (const row of current.rows) {
					if (!row.waiting || !row.attentionKey || row.later || !row.projectIds[0] || row.taskLinks?.some(link => link.later)) continue;
					const projectId = row.projectIds[0], tag = tagFor(catalogue.account, row.url);
					this.options.notify?.({ kind: "pull_review_requested", title: "Review requested", body: `#${row.number} ${row.title}`, projectId,
						projectName: await this.options.projectName?.(projectId), pullRef: row.url, tag,
						key: `${tag}:${createHash("sha256").update(row.attentionKey).digest("hex").slice(0, 24)}` });
				}
			}
			for (const row of previous.rows) if (row.waiting && previous.account && !current.rows.some(next => next.url === row.url && next.waiting && current.account === previous.account)) this.options.resolve?.(tagFor(previous.account, row.url));
			return this.#catalogue;
		})().catch(error => {
			this.#publish({ ...this.#catalogue, error: error instanceof MissingGithubCli ? "gh is not installed on this backend" : "GitHub could not be read. Check gh auth login on this backend." });
			return this.#catalogue;
		}).then(catalogue => {
			// No search ran with zero links. The first linked project should work immediately.
			this.#nextAt = catalogue.error ? this.#now() + REST_MS : catalogue.checkedAt ? this.#now() + this.#interval : 0;
			return catalogue;
		}).finally(() => { this.#reading = undefined; });
		return this.#reading;
	}
	async #refresh(): Promise<PullRequestCatalogue> {
		const disabled = serverSettings.KEMIRI_PULL_REQUEST_POLLING === "off";
		const repos = disabled ? new Map<string, string[]>() : await this.repos();
		const names = [...repos.keys()].filter(name => repos.get(name)!.length && /^[\w.-]+\/[\w.-]+$/.test(name));
		if (!names.length) {
			// A skipped poll is not proof that all prior requests have closed. Preserve the schedule baseline.
			this.#reviews = { ok: false, message: disabled ? "Pull request polling is off on this backend." : "Link a GitHub repository to a project to poll for reviews." };
			return { account: null, checkedAt: null, error: disabled ? this.#reviews.message : null, truncated: false, rows: [] };
		}
		await this.#load();
		const rows = new Map<string, PullRequestRow>();
		let account: string | null = null;
		let truncated = false;
		let reviews: ReviewRequestsRead = { ok: true, requests: [] };
		for (let offset = 0; offset < names.length; offset += REPOS_PER_QUERY) {
			const aliases = names.slice(offset, offset + REPOS_PER_QUERY).map((repo, index) => `repo${index}: ${search(`repo:${repo}`)}`);
			if (offset === 0) aliases.push(`waiting: ${search("review-requested:@me", true)}`, `own: ${search("author:@me")}`);
			const result = await this.run("gh", ["api", "graphql", "-f", `query=query { viewer { login } ${aliases.join("\n")} }`], { timeoutMs: 45_000 });
			if (result.missing) throw new MissingGithubCli();
			if (result.exitCode !== 0) throw new Error("GitHub read failed");
			const json = JSON.parse(result.stdout) as { errors?: unknown[]; data?: { viewer: { login: string }; [alias: string]: SearchPage | { login: string } } };
			if (json.errors?.length || !json.data?.viewer?.login) throw new Error("GitHub search unavailable");
			if (account !== null && account !== json.data.viewer.login) throw new Error("GitHub account changed during poll");
			account = json.data.viewer.login;
			if (offset === 0) {
				const waiting = json.data.waiting as SearchPage;
				if (!Array.isArray(waiting?.nodes)) throw new Error("Missing review search");
				if (this.#teamAccount !== account) { this.#teamAccount = account; this.#teamReader = new GithubReviewReader({ run: this.run, now: this.#now }); }
				const teamRequested = waiting.nodes.some(node => node?.reviewRequests?.nodes?.some(item => item.requestedReviewer?.__typename === "Team"));
				reviews = reviewRequestsFrom({ data: { viewer: json.data.viewer, search: waiting } }, teamRequested ? await this.#teamReader.teamNames() : undefined);
			}
			for (const [alias, page] of Object.entries(json.data)) {
				if (!("nodes" in page) || !Array.isArray(page.nodes)) continue;
				truncated ||= page.issueCount > (alias === "waiting" ? REVIEW_PAGE_SIZE : PAGE_SIZE);
				for (const node of page.nodes) {
					if (!node || !node.repository?.nameWithOwner || !Number.isSafeInteger(node.number) || node.number < 1) continue;
					const repo = node.repository.nameWithOwner;
					if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) continue;
					const url = `https://github.com/${repo}/pull/${node.number}`, key = url.toLowerCase();
					const previous = rows.get(key);
					rows.set(key, { repo, number: node.number, url, title: node.title, author: node.author?.login ?? null,
						authorName: node.author?.name || undefined, avatarUrl: node.author?.avatarUrl, createdAt: node.createdAt, commentCount: node.totalCommentsCount,
						headBranch: node.headRefName, baseBranch: node.baseRefName, headSha: node.headRefOid, updatedAt: node.updatedAt,
						description: node.bodyText ?? "", draft: node.isDraft, checks: node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state ?? null,
						review: node.reviewDecision ?? null, waiting: alias === "waiting" || previous?.waiting === true,
						own: alias === "own" || previous?.own === true || node.author?.login.toLowerCase() === account.toLowerCase(),
						projectIds: repos.get(repo.toLowerCase()) ?? [], additions: node.additions, deletions: node.deletions, changedFiles: node.changedFiles });
				}
			}
		}
		this.#reviews = reviews;
		const requests = reviews.ok ? new Map(reviews.requests.map(request => [request.url.toLowerCase(), request.key])) : new Map<string, string>();
		return { account, checkedAt: new Date(this.#now()).toISOString(), error: null, truncated, rows: [...rows.values()].map(row => ({ ...row,
			...(pullNeedsAttention(row) ? { attentionKey: requests.get(row.url.toLowerCase()) ?? (row.waiting ? `${row.url}@waiting` : `${row.url}@${row.review}`) } : {}) })).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)) };
	}
}
