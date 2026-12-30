import { existsSync, lstatSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomicSync } from "./fs-json.ts";
import { isMemoryFileId, parseMemoryFile, type MemorySource, MEMORY_LOG_FORMAT, parseHistory } from "./memory.ts";

export type ForgottenWriter = {
	projectId: string;
	threads: Set<string>;
	conversations: Set<number>;
	removeSoleWriterNotes: boolean;
	/** The project itself was deleted: every conversation of it. */
	wholeProject?: true;
};

type Git = (args: string[], input?: Buffer, binary?: boolean) => Promise<string>;
type RewriteJournal = { commits: [string, string][]; removed: [string, string][] };
const marker = "refs/kemiri/memory-rewrite";

/** Read exact bytes, including tree entries and commit headers. Only root topic files are memory. */
async function readObjects(git: Git) {
	const names = await git(["rev-list", "--objects", "--no-object-names", "--all", "--reverse", "--topo-order"]);
	const batch = Buffer.from(await git(["cat-file", "--batch"], Buffer.from(names), true), "latin1");
	const objects = new Map<string, Buffer>();
	const commits: string[] = [];
	for (let offset = 0; offset < batch.length;) {
		const end = batch.indexOf(10, offset);
		const [id, type, length] = batch.toString("ascii", offset, end).split(" ");
		const next = end + 1 + Number(length);
		if (!id || id.length !== 40 || end < 0 || next <= offset || batch[next] !== 10) throw new Error("Invalid memory git object");
		objects.set(id, batch.subarray(end + 1, next));
		if (type === "commit") commits.push(id);
		offset = next + 1;
	}
	return { objects, commits };
}

/** Called under the scope queue, including the maintenance bookmark update and physical purge. */
export async function rewriteMemoryHistory(dir: string, writer: ForgottenWriter,
	remap: (ids: Map<string, string>) => Promise<void>, git: Git, snapshot: () => Promise<void>) {
	const owns = (source: MemorySource | null) => source?.projectId === writer.projectId &&
		(writer.wholeProject === true || writer.threads.has(source.coordinatorId ?? "") || writer.conversations.has(source.conversationId ?? -1));
	function anonymize(file: string, text: string) {
		if (!owns(parseMemoryFile(file, text, "").source)) return text;
		return text.replace(/^source\s*:[^\r\n]*(?:\r?\n[ \t]+[^\r\n]*)*/m, "source: none");
	}
	const journalPath = join(dir, ".git", "kemiri-memory-rewrite.json");
	// The marker and new tips land together. After interruption, replay only a published map.
	async function finish(journal: RewriteJournal) {
		await git(["read-tree", "HEAD"]);
		const removed = new Map(journal.removed);
		for (const name of readdirSync(dir)) {
			if (!name.endsWith(".md") || !isMemoryFileId(name.slice(0, -3))) continue;
			const path = join(dir, name);
			if (!lstatSync(path).isFile()) continue;
			const text = readFileSync(path, "utf8");
			const clean = anonymize(name.slice(0, -3), text);
			if (removed.has(name) && removed.get(name) === (await git(["hash-object", "--stdin"], Buffer.from(text))).trim()) {
				unlinkSync(path);
			} else if (clean !== text) writeFileAtomicSync(path, clean);
		}
		await remap(new Map(journal.commits));
		await git(["update-ref", "-d", marker]);
	}
	if (existsSync(journalPath)) {
		if ((await git(["for-each-ref", marker])).trim()) await finish(JSON.parse(readFileSync(journalPath, "utf8")));
		unlinkSync(journalPath);
	}
	await git(["symbolic-ref", "HEAD"]);
	await snapshot();
	if ((await git(["status", "--porcelain"])).trim()) throw new Error("Cannot snapshot hand edits before memory rewrite");
	const branches = (await git(["for-each-ref", "--format=%(refname) %(objectname) %(objecttype)"])).trim().split("\n").filter(Boolean);
	if (branches.some(line => !line.endsWith(" commit"))) throw new Error("Unexpected non-commit memory ref");
	const history = parseHistory(await git(["log", "--all", "--name-only", `--format=${MEMORY_LOG_FORMAT}`]), Infinity);
	const anonymous = new Map<string, string>();
	const shared = new Set<string>(), written = new Set<string>();
	for (const change of history) {
		const ours = change.source && owns({ ...change.source, ...(change.coordinatorId ? { coordinatorId: change.coordinatorId } : {}) });
		if (ours) anonymous.set(change.commit, change.kind ?? "tool");
		for (const file of change.files) (ours ? written : shared).add(file);
	}
	const removed = new Map<string, string>();
	if (writer.removeSoleWriterNotes) {
		for (const file of written) {
			const name = `${file}.md`, path = join(dir, name);
			if (shared.has(file) || !isMemoryFileId(file) || !existsSync(path) || !lstatSync(path).isFile()) continue;
			if (owns(parseMemoryFile(file, readFileSync(path, "utf8"), "").source)) {
				removed.set(name, (await git(["rev-parse", `HEAD:${name}`])).trim());
			}
		}
	}
	const { objects, commits } = await readObjects(git);
	const ids = new Map<string, string>(), trees = new Map<string, string>(), blobs = new Map<string, string>();
	async function save(type: string, bytes: Buffer) {
		return (await git(["hash-object", "-w", "-t", type, "--stdin"], bytes)).trim();
	}
	async function rewriteTree(id: string) {
		if (trees.has(id)) return trees.get(id)!;
		const tree = objects.get(id)!;
		const entries: Buffer[] = [];
		// Git tree records are mode SP filename NUL followed by the raw 20-byte object ID.
		for (let start = 0; start < tree.length;) {
			const nul = tree.indexOf(0, start);
			if (nul < start || nul + 21 > tree.length) throw new Error("Invalid memory tree");
			const entry = tree.subarray(start, nul + 21);
			const topic = /^100[0-7]{3} (.+)\.md$/.exec(tree.toString("utf8", start, nul));
			start = nul + 21;
			if (!topic || !isMemoryFileId(topic[1]!)) { entries.push(entry); continue; }
			if (removed.has(`${topic[1]}.md`)) continue;
			const blob = entry.subarray(-20).toString("hex");
			if (!blobs.has(blob)) {
				const text = objects.get(blob)!.toString("utf8");
				const clean = anonymize(topic[1]!, text);
				blobs.set(blob, clean === text ? blob : await save("blob", Buffer.from(clean)));
			}
			entries.push(entry.subarray(0, -20), Buffer.from(blobs.get(blob)!, "hex"));
		}
		const clean = Buffer.concat(entries);
		const rewritten = clean.equals(tree) ? id : await save("tree", clean);
		trees.set(id, rewritten);
		return rewritten;
	}
	for (const id of commits) {
		const raw = objects.get(id)!.toString("utf8");
		const split = raw.indexOf("\n\n");
		const tree = await rewriteTree(raw.slice(5, 45));
		const headers = `tree ${tree}` + raw.slice(45, split).replace(/^parent ([a-f0-9]{40})$/gm, (_, parent) => `parent ${ids.get(parent) ?? parent}`);
		let message = raw.slice(split + 2);
		const kind = anonymous.get(id);
		if (kind) {
			message = `memory: ${kind}\n\nMemory-Kind: ${kind}\n`;
		}
		const undo = /^Memory-Undo-Of: ([a-f0-9]{40})$/m.exec(message)?.[1];
		if (undo && ids.has(undo)) {
			const target = ids.get(undo)!;
			if (anonymous.has(undo)) message = `memory: undo ${target.slice(0, 8)}\n\nMemory-Kind: undo\nMemory-Undo-Of: ${target}\n`;
			else message = message.replaceAll(undo, target).replaceAll(undo.slice(0, 8), target.slice(0, 8));
		}
		const clean = `${headers}\n\n${message}`;
		if (clean !== raw) ids.set(id, await save("commit", Buffer.from(clean)));
	}
	if (ids.size) {
		const journal: RewriteJournal = { commits: [...ids], removed: [...removed] };
		writeFileAtomicSync(journalPath, JSON.stringify(journal));
		const updates = branches.map(line => {
			const [ref, id] = line.split(" ");
			return `update ${ref} ${ids.get(id!) ?? id} ${id}`;
		});
		updates.push(`create ${marker} ${ids.values().next().value}`);
		await git(["update-ref", "--stdin"], Buffer.from(updates.join("\n") + "\n"));
		await finish(journal);
		unlinkSync(journalPath);
	}
	// Git leaves the last message outside its object database, even with commit -m.
	const lastMessage = join(dir, ".git", "COMMIT_EDITMSG");
	if (existsSync(lastMessage)) unlinkSync(lastMessage);
	// Always retry collection, including after a crash following publication.
	await git(["reflog", "expire", "--expire=now", "--expire-unreachable=now", "--all"]);
	await git(["gc", "--prune=now"]);
	await git(["prune", "--expire=now"]);
}
