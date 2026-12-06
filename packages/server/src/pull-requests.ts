import type { PullRequestCatalogue, PullRequestRow } from "@kemiri/protocol";
import { runHostCommand, type RunCommand } from "./host-commands.ts";

const POLL_MS = 120_000;
const REST_MS = 600_000;
const REPOS_PER_QUERY = 10;
const PAGE_SIZE = 50;
const FIELDS = `number url title author { login } repository { nameWithOwner } headRefName baseRefName headRefOid updatedAt bodyText isDraft additions deletions changedFiles reviewDecision
commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }`;

function search(query: string): string {
	return `search(query: ${JSON.stringify(`is:pr is:open archived:false sort:updated-desc ${query}`)}, type: ISSUE, first: ${PAGE_SIZE}) { issueCount nodes { ... on PullRequest { ${FIELDS} } } }`;
}

type SearchNode = {
	number: number; url: string; title: string; author?: { login: string } | null; repository: { nameWithOwner: string };
	headRefName: string; baseRefName: string; headRefOid: string; updatedAt: string; bodyText: string; isDraft: boolean;
	additions: number; deletions: number; changedFiles: number; reviewDecision: string | null;
	commits?: { nodes?: { commit?: { statusCheckRollup?: { state: string } | null } }[] };
};
type SearchPage = { issueCount: number; nodes: (SearchNode | null)[] };

/** Shared private last-good snapshot. One read in flight per backend, no polling when no client has subscribed. */
export class PullRequestReader {
	#catalogue: PullRequestCatalogue = { account: null, checkedAt: null, error: null, truncated: false, rows: [] };
	#nextAt = 0;
	#reading?: Promise<PullRequestCatalogue>;
	#timer?: ReturnType<typeof setInterval>;
	#listeners = new Set<(catalogue: PullRequestCatalogue) => void>();
	readonly #repos: () => Promise<Map<string, string[]>>;
	readonly #run: RunCommand;
	constructor(repos: () => Promise<Map<string, string[]>>, run: RunCommand = runHostCommand) {
		this.#repos = repos; this.#run = run;
	}
	subscribe(listener: (catalogue: PullRequestCatalogue) => void): () => void {
		this.#listeners.add(listener);
		this.#timer ??= setInterval(() => void this.read(), POLL_MS);
		return () => { this.#listeners.delete(listener); if (this.#listeners.size === 0) { clearInterval(this.#timer); this.#timer = undefined; } };
	}
	read(): Promise<PullRequestCatalogue> {
		if (this.#reading) return this.#reading;
		if (Date.now() < this.#nextAt) return Promise.resolve(this.#catalogue);
		this.#reading = this.#refresh().catch(() => ({ ...this.#catalogue, error: "GitHub could not be read. Check gh auth login on this backend." })).then(catalogue => {
			this.#nextAt = Date.now() + (catalogue.error ? REST_MS : POLL_MS);
			const changed = JSON.stringify(catalogue) !== JSON.stringify(this.#catalogue);
			this.#catalogue = catalogue;
			if (changed) for (const listener of this.#listeners) listener(catalogue);
			return catalogue;
		}).finally(() => { this.#reading = undefined; });
		return this.#reading;
	}
	async #refresh(): Promise<PullRequestCatalogue> {
		const repos = await this.#repos();
		const names = [...repos.keys()].filter(name => /^[\w.-]+\/[\w.-]+$/.test(name));
		const rows = new Map<string, PullRequestRow>();
		let account: string | null = null;
		let truncated = false;
		for (let offset = 0; offset < Math.max(1, names.length); offset += REPOS_PER_QUERY) {
			const aliases = names.slice(offset, offset + REPOS_PER_QUERY).map((repo, index) => `repo${index}: ${search(`repo:${repo}`)}`);
			if (offset === 0) aliases.push(`waiting: ${search("review-requested:@me")}`, `own: ${search("author:@me")}`);
			const result = await this.#run("gh", ["api", "graphql", "-f", `query=query { viewer { login } ${aliases.join("\n")} }`], { timeoutMs: 45_000 });
			if (result.exitCode !== 0) throw new Error("GitHub read failed");
			const json = JSON.parse(result.stdout) as { errors?: unknown[]; data?: { viewer: { login: string }; [alias: string]: SearchPage | { login: string } } };
			if (json.errors?.length || !json.data?.viewer?.login) throw new Error("GitHub search unavailable");
			if (account !== null && account !== json.data.viewer.login) throw new Error("GitHub account changed during poll");
			account = json.data.viewer.login;
			for (const [alias, page] of Object.entries(json.data)) {
				if (!("nodes" in page) || !Array.isArray(page.nodes)) continue;
				truncated ||= page.issueCount > PAGE_SIZE;
				for (const node of page.nodes) {
					if (!node || !node.repository?.nameWithOwner || !Number.isSafeInteger(node.number) || node.number < 1) continue;
					const repo = node.repository.nameWithOwner;
					if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) continue;
					const url = `https://github.com/${repo}/pull/${node.number}`;
					const key = url.toLowerCase();
					const previous = rows.get(key);
					rows.set(key, { repo, number: node.number, url, title: node.title, author: node.author?.login ?? null,
						headBranch: node.headRefName, baseBranch: node.baseRefName, headSha: node.headRefOid, updatedAt: node.updatedAt,
						description: node.bodyText ?? "", draft: node.isDraft, checks: node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state ?? null,
						review: node.reviewDecision ?? null, waiting: alias === "waiting" || previous?.waiting === true,
						own: alias === "own" || previous?.own === true || node.author?.login.toLowerCase() === account.toLowerCase(),
						projectIds: repos.get(repo.toLowerCase()) ?? [], additions: node.additions, deletions: node.deletions, changedFiles: node.changedFiles });
				}
			}
		}
		return { account, checkedAt: new Date().toISOString(), error: null, truncated, rows: [...rows.values()].sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)) };
	}
}
