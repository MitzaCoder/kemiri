import { fileReferences, formatCodeReference, parseCodeHref, parseInlineCodeReference, type CodeReference } from "@kemiri/protocol";
import { lstat, realpath, stat } from "node:fs/promises";
import { Marked } from "marked";
import { decodeHTML, decodeHTMLAttribute } from "entities";
import { sameInode } from "./code-path.ts";
import { ServerError } from "./errors.ts";
import { gitHashPattern, worktreeGit } from "./git-worktree.ts";
import { readCodeFile } from "./project-files.ts";
import { RevisionFiles } from "./revision-files.ts";
import { gitRepository, VcsCommandError } from "./task-changes.ts";

const MAX_LINKS = 100;
const MAX_TEXT_BYTES = 512 * 1024;
const VALIDATION_MS = 5_000;
const READ_CONCURRENCY = 4;
/** Where a citation came from decides whether a missing target refuses the filing. */
type Citation = { reference: CodeReference; firm: boolean };
const markdown = new Marked({ gfm: true });

/** Follow the renderer's Markdown/inline-code/explicit-link rules, not fenced code or other anchors. */
export async function submittedCodeLinks(texts: readonly (string | null | undefined)[]): Promise<CodeReference[]> {
	return (await submittedCitations(texts)).map(citation => citation.reference);
}

/**
 * Explicit links, inline code and prose references with a directory in the path are firm: the agent plainly pointed at
 * the project, so a missing target refuses the filing. A bare filename in prose (`index.ts:3`) is loose: it may be a
 * stack frame or a file elsewhere, so it is never refused. Hosts, addresses and versions are not references at all.
 */
async function submittedCitations(texts: readonly (string | null | undefined)[]): Promise<Citation[]> {
	const references = new Map<string, Citation>();
	let bytes = 0;
	const add = (reference: CodeReference | undefined, firm = true) => {
		if (!reference) return;
		const { path, line, endLine, commit } = reference, key = formatCodeReference(reference);
		references.set(key, { reference: { path, line, ...(endLine === undefined ? {} : { endLine }), ...(commit ? { commit } : {}) }, firm: firm || references.get(key)?.firm === true });
		if (references.size > MAX_LINKS) throw new ServerError("bad_request", `A filing can contain at most ${MAX_LINKS} distinct code links. Split the filing and check each link.`);
	};
	for (const text of texts) {
		if (!text) continue;
		bytes += Buffer.byteLength(text);
		if (bytes > MAX_TEXT_BYTES) throw new ServerError("bad_request", "This filing is too large to check its code links. Split it into smaller filings.");
		if (!text.includes(":")) continue;
		let excluded = 0, inlineCode = 0, nodeText = "";
		const rewriter = new HTMLRewriter().on("*", { element(element) {
			const tag = element.tagName;
			if (tag === "a") add(parseCodeHref(decodeHTMLAttribute(element.getAttribute("href") ?? "")));
			const skip = ["a", "button", "pre", "textarea", "script", "style", "iframe", "template"].includes(tag) || (tag !== "img" && element.getAttribute("role") === "img");
			if (skip) { excluded++; element.onEndTag(() => { excluded--; }); }
			if (tag === "code") { inlineCode++; element.onEndTag(() => { inlineCode--; }); }
		} }).onDocument({ text(chunk) {
			if (excluded) return;
			nodeText += chunk.text;
			if (!chunk.lastInTextNode) return;
			const content = decodeHTML(nodeText);
			nodeText = "";
			const inline = inlineCode ? parseInlineCodeReference(content) : undefined;
			if (inline) add(inline);
			else for (const reference of fileReferences(content)) add(reference, reference.path.includes("/"));
		} });
		await rewriter.transform(new Response(markdown.parse(text, { async: false }))).text();
	}
	return [...references.values()];
}

export type AgentCodeLinkSource = { projectPath: string; checkoutPath?: string; label: string };
export function agentCodeLinkSource(projectPath: string, threadId: string, checkoutPath?: string): AgentCodeLinkSource {
	return threadId === "main" ? { projectPath, checkoutPath: projectPath, label: "the project folder" }
		: { projectPath, checkoutPath, label: `thread ${threadId}'s checkout` };
}

async function canonicalCheckout(path: string | undefined) {
	if (!path) throw new ServerError("not_found", "No checkout for this source");
	const recorded = await lstat(path);
	if (!recorded.isDirectory()) throw new ServerError("not_found", "No checkout for this source");
	const canonical = await realpath(path);
	if (!sameInode(recorded, await stat(canonical))) throw new ServerError("not_found", "No checkout for this source");
	return canonical;
}

type FileLineCount = { lines: number } | { problem: string } | { timedOut: true };
const sourceLabel = (source: AgentCodeLinkSource, reference: CodeReference) => reference.commit ? `commit ${reference.commit}` : source.label;

/** Verify exact paths in the citation's source, never the quick-open suffix fallback. No text is returned or logged. */
export async function validateAgentCodeLinks(source: AgentCodeLinkSource, texts: readonly (string | null | undefined)[], limits: { timeoutMs?: number } = {}): Promise<void> {
	const start = performance.now();
	const references = (await submittedCitations(texts)).filter(citation => citation.firm).map(citation => citation.reference);
	if (!references.length) return;
	const deadline = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const remaining = (limits.timeoutMs ?? VALIDATION_MS) - (performance.now() - start);
	const timedOut = new Promise<void>(resolve => {
		if (remaining <= 0) { deadline.abort(); resolve(); }
		else timer = setTimeout(() => { deadline.abort(); resolve(); }, remaining);
	});
	const checkout = () => checkoutPromise ??= canonicalCheckout(source.checkoutPath);
	let checkoutPromise: Promise<string> | undefined;
	let revisionReader: Promise<{ git: ReturnType<typeof worktreeGit>; files: RevisionFiles }> | undefined;
	function revisions() {
		return revisionReader ??= (async () => {
			const gitDir = await gitRepository(source.projectPath, true, deadline.signal);
			if (!gitDir) throw new ServerError("not_found", "No Git repository");
			const git = worktreeGit(source.projectPath, gitDir, undefined, deadline.signal);
			return { git, files: new RevisionFiles(git) };
		})();
	}
	const commits = new Map<string, Promise<string>>();
	function resolveCommit(prefix: string) {
		let pending = commits.get(prefix);
		if (!pending) {
			pending = (async () => {
				const { git } = await revisions();
				const commit = (await git(["rev-parse", "--verify", "--end-of-options", `${prefix}^{commit}`], { maxBytes: 4096 }).catch(error => {
					if (error instanceof VcsCommandError && error.reason === "failed") throw new ServerError("not_found", "No unique commit");
					throw error;
				})).stdout.toString().trim();
				if (!gitHashPattern.test(commit) || !commit.startsWith(prefix)) throw new ServerError("not_found", "No unique commit");
				return commit;
			})();
			commits.set(prefix, pending);
		}
		return pending;
	}
	const files = new Map<string, Promise<FileLineCount>>();
	function lineCount(reference: CodeReference) {
		const key = `${reference.commit ?? "checkout"}\0${reference.path}`;
		let pending = files.get(key);
		if (!pending) {
			pending = (async (): Promise<FileLineCount> => {
				try {
					deadline.signal.throwIfAborted();
					const read = reference.commit ? await (await revisions()).files.read(await resolveCommit(reference.commit), reference.path, true)
						: await readCodeFile(await checkout(), reference.path, { reveal: true });
					if (read.text === undefined) return { problem: "cannot verify lines because the file is not readable text within the file preview limit" };
					return { lines: read.text.split(/\r\n?|\n/).length };
				} catch (error) {
					if (deadline.signal.aborted) return { timedOut: true };
					return { problem: error instanceof ServerError && error.code === "not_found" ? "not found" : "could not be read at this exact path or commit" };
				}
			})();
			files.set(key, pending);
		}
		return pending;
	}
	const checked: (string | null | undefined)[] = new Array(references.length);
	let next = 0;
	try {
		await Promise.race([timedOut, Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, references.length) }, async () => {
			while (!deadline.signal.aborted && next < references.length) {
				const index = next++, reference = references[index]!;
				const count = await lineCount(reference);
				checked[index] = "timedOut" in count ? null : "problem" in count ? count.problem : (reference.endLine ?? reference.line) > count.lines ? `goes past the end of the file (${count.lines} lines)` : null;
			}
		}))]);
	} finally { clearTimeout(timer); deadline.abort(); }
	// A link the time limit cut short is unchecked, not wrong: a slow disk or repository must not refuse the filing.
	const failures = references.flatMap((reference, index) => !checked[index] ? [] : [`Code link ${formatCodeReference(reference)} ${checked[index]} in ${sourceLabel(source, reference)}.`]);
	if (failures.length) throw new ServerError("bad_request", `${failures.join("\n")}\nUse the full path from the project root, add @<commit> when reading a commit, and re-read the cited source for its current line numbers.`);
}
