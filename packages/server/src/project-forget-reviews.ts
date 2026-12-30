/** What reviewing pull requests from a deleted project left in the data directory. */
import { createHash } from "node:crypto";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
/** Agent reads of one project share this start of their file names. */
export const agentReadsPrefix = (projectId: string) => `${hash(projectId).slice(0, 16)}-`;
export const agentReadsKey = (projectId: string, repo: string, number: number, account: string) =>
	hash(JSON.stringify([projectId, repo.toLowerCase(), number, account.toLowerCase()]));

const names = (path: string) => readdir(path).catch(() => [] as string[]);

type StoredDraft = { draft?: { account?: string }; plan?: { projectId?: string } | null; projectId?: string; receipts?: { projectId?: string }[] };

/**
 * A pull request belongs to its repository, not to one project. The private copy, the marks and the drafts of a
 * repository go when no other project uses it; otherwise only the project's own settings, agent reads and name go.
 */
export async function forgetProjectReviews(dataDir: string, projectId: string, repos: readonly string[], unusedRepos: readonly string[], accounts: readonly string[]): Promise<void> {
	const drafts = join(dataDir, "pull-review-drafts"), reads = join(dataDir, "pull-agent-reads"), copies = join(dataDir, "pull-reviews");
	await rm(join(drafts, `posting-${hash(JSON.stringify(projectId))}.json`), { force: true });
	const stored = new Map<string, StoredDraft>();
	for (const name of await names(drafts)) {
		if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
		const draft = await readJsonFile(join(drafts, name)).catch(() => undefined) as StoredDraft | undefined;
		if (draft) stored.set(name, draft);
	}
	const known = new Set([...accounts, ...[...stored.values()].flatMap(({ draft }) => draft?.account ? [draft.account] : [])].map(account => account.toLowerCase()));
	const unused = new Set(unusedRepos.map(repo => repo.toLowerCase()));
	for (const name of await names(reads)) if (name.startsWith(agentReadsPrefix(projectId))) await rm(join(reads, name), { force: true });
	for (const repo of repos.map(name => name.toLowerCase())) {
		const copy = join(copies, hash(repo));
		const numbers = new Set((await names(copy)).flatMap(name => { const found = /^review-(\d+)-/.exec(name); return found ? [Number(found[1])] : []; }));
		for (const number of numbers) for (const account of known) {
			// Reads from before their name told the project.
			const old = agentReadsKey(projectId, repo, number, account);
			for (const name of [`${old}.json`, `${old}.json.follow-up.json`]) await rm(join(reads, name), { force: true });
			if (!unused.has(repo)) continue;
			const draft = `${hash(JSON.stringify([account, repo, number]))}.json`;
			await rm(join(drafts, draft), { force: true });
			stored.delete(draft);
		}
		if (unused.has(repo)) await rm(copy, { recursive: true, force: true });
	}
	for (const [name, record] of stored) {
		const before = JSON.stringify(record);
		if (record.plan?.projectId === projectId) record.plan = null;
		if (record.projectId === projectId) delete record.projectId;
		for (const receipt of record.receipts ?? []) if (receipt.projectId === projectId) delete receipt.projectId;
		if (JSON.stringify(record) !== before) await writeJsonFile(join(drafts, name), record);
	}
}
