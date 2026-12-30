import { codeBlockText, parseCodeHref, REPORT_BLOCK_SECTIONS, ReportBlocksInputSchema, ReportBlocksSchema, ResultBlockInputSchema, type BoardTaskReport, type ReportBlock, type ReportBlocks, type ReportBlocksInput, type ReportBlockSection, type ResultBlock } from "@kemiri/protocol";
import { Lexer, Marked, type Token, type Tokens } from "marked";
import { Type } from "typebox";
import { Check } from "typebox/value";
import type { ArtifactStore } from "./artifacts.ts";
import { ServerError } from "./errors.ts";

/** What each kind is for, said once for both report tools. */
export const RESULT_BLOCKS_HINT = "heading names what follows in your own words; text is one short paragraph; list is for real lists; table compares; proof captions a saved task file by artifact ID; setup holds test conditions. Text, list items and cells take inline emphasis, code and links.";
export const ReportResultAppendSchema = Type.Array(ResultBlockInputSchema, { minItems: 1, maxItems: 24, description: `Append Results blocks in reading order. ${RESULT_BLOCKS_HINT} Do not also send addResult.` });
const MAX_BLOCK_BYTES = 32 * 1024;
const markdown = new Marked({ gfm: true });
const signedArtifactUrl = /(?:\/|%2f)artifacts(?:\/|%2f)[^\s]*?(?:\?|%3f)[^\s]*?\btoken(?:=|%3d)/i;
const html = /<!--|<![A-Z]|<\/?[a-z][a-z0-9-]*(?=[\s/>])/i;
const lineBreaks = /\s*[\r\n\u2028\u2029]+\s*/g;
const fail = (message: string): never => { throw new ServerError("bad_request", message); };

const RAW_TAG = "has a raw HTML tag; put it in backticks or leave it out";
/** The Markdown that a line of prose cannot hold, with the block that can. */
const OTHER_BLOCK: Record<string, string> = {
	list: "holds a list; send its lines as the items of a list block",
	heading: "holds a heading; send it as a heading block",
	table: "holds a table; send it as a table block",
	code: "holds a code block; put short code in backticks, or longer code in a saved file or a step's copyText",
	blockquote: "holds a quote block; write it as a sentence",
	html: RAW_TAG,
	hr: "holds a divider line; leave it out",
	def: "holds a link definition; write the link as [words](https://…)",
};

function inlineProblem(tokens: Token[]): string | undefined {
	let problem: string | undefined;
	markdown.walkTokens(tokens, token => {
		if (token.type === "html") problem ??= RAW_TAG;
		if (token.type === "image") problem ??= "holds a picture; save it with artifact_save and cite it in a proof block";
		if (token.type === "del") problem ??= "has struck-out text; leave that text out";
		if (token.type === "link") {
			const { href } = token as Tokens.Link;
			if (!/^(?:https?:\/\/|mailto:)/i.test(href) && !parseCodeHref(href)) problem ??= "has a link that is not https://, mailto: or a code link";
		}
	});
	return problem;
}

/** Why a line of prose cannot be saved, in words that say how to repair it; undefined when it can. */
function proseProblem(text: string): string | undefined {
	const blocks = markdown.lexer(text.trim()).filter(token => token.type !== "space");
	if (!blocks.length) return "is empty";
	const other = blocks.find(token => token.type !== "paragraph");
	if (other) return OTHER_BLOCK[other.type] ?? `holds Markdown that does not fit in one paragraph (${other.type})`;
	return blocks.length > 1 ? "holds several paragraphs; send a block for each" : inlineProblem(blocks);
}
/** A cell or a list item is only inline, so "-" or "1." is just text there. */
const lineProblem = (text: string) => inlineProblem(Lexer.lexInline(text.trim()));
const plainProblem = (text: string) => !text.trim() ? "is empty" : html.test(text) ? RAW_TAG : undefined;

/** Fold what a model may well send: wrapped lines, "## " before a heading, several paragraphs in a text block, short table rows. */
function foldedBlock(block: ReportBlock): ReportBlock[] {
	const line = (text: string) => text.replace(lineBreaks, " ");
	const prose = (text: string) => {
		const [only, ...rest] = markdown.lexer(text.trim()).filter(token => token.type !== "space");
		return only?.type === "paragraph" && !rest.length ? line(text) : text;
	};
	switch (block.kind) {
		case "markdown": return [block];
		case "heading": return [{ ...block, text: line(block.text).trim().replace(/^#{1,6}\s+/, "").replace(/^\*\*(.+)\*\*$/, "$1") }];
		case "text": {
			const paragraphs = markdown.lexer(block.text.trim()).filter(token => token.type !== "space");
			return paragraphs.length > 1 && paragraphs.every(token => token.type === "paragraph")
				? paragraphs.map(token => ({ ...block, text: line(token.raw.trim()) })) : [{ ...block, text: prose(block.text) }];
		}
		case "list": return [{ ...block, items: block.items.map(item => line(item.trim())) }];
		case "table": {
			const fill = (row: string[]) => [...row, ...Array<string>(Math.max(0, block.columns.length - row.length)).fill("")];
			return [{ ...block, columns: block.columns.map(line), rows: block.rows.map(row => fill(row.map(line))) }];
		}
		case "setup": return [{ ...block, title: line(block.title), facts: block.facts.map(fact => ({ label: line(fact.label), value: line(fact.value) })) }];
		case "metric": return [{ ...block, label: line(block.label), ...(block.unit === undefined ? {} : { unit: line(block.unit) }), ...(block.context === undefined ? {} : { context: prose(block.context) }) }];
		case "finding": case "risk": return [{ ...block, title: line(block.title), text: prose(block.text) }];
		default: return [{ ...block, text: prose(block.text) }];
	}
}

function blockProblem(block: ReportBlock): string | undefined {
	const named = (name: string, problem: string | undefined) => problem && `${name} ${problem}`;
	switch (block.kind) {
		case "markdown": return "is only for old reports; send heading, text, list and table blocks";
		case "heading": return named("text", plainProblem(block.text));
		case "list": for (const [index, item] of block.items.entries()) {
			const problem = item ? lineProblem(item) : "is empty";
			if (problem) return named(`item ${index + 1}`, problem);
		} return undefined;
		case "table": for (const [index, row] of [block.columns, ...block.rows].entries()) {
			if (row.length > block.columns.length) return `row ${index} has ${row.length} cells for ${block.columns.length} columns`;
			const problem = row.map(lineProblem).find(Boolean);
			if (problem) return named(index ? `row ${index}` : "columns", problem);
		} return undefined;
		case "setup": return named("title", plainProblem(block.title)) ?? named("a fact", block.facts.flatMap(({ label, value }) => [plainProblem(label), plainProblem(value)]).find(Boolean));
		case "metric": return named("label", plainProblem(block.label)) ?? named("unit", block.unit === undefined ? undefined : plainProblem(block.unit)) ??
			named("context", block.context === undefined ? undefined : proseProblem(block.context)) ?? (Number.isFinite(block.value) ? undefined : "value must be a finite number");
		case "finding": case "risk": return named("title", plainProblem(block.title)) ?? named("text", proseProblem(block.text));
		default: return named("text", proseProblem(block.text));
	}
}

const sectionNames: Record<ReportBlockSection, string> = { summary: "Summary", results: "Results", notDone: "Not done", next: "Next", steps: "Your steps" };

/** Fold harmless differences, then refuse what no reader could draw. Every refusal names the block and the repair. */
export function readReportBlocks(blocks: unknown, append: unknown): { blocks: ReportBlocks | undefined; append: ResultBlock[] | undefined } {
	if (blocks !== undefined && !Check(ReportBlocksInputSchema, blocks)) fail("Invalid report blocks or section/kind combination (up to 64 blocks per section, 2 in Summary and 8 facts in Setup).");
	if (append !== undefined && !Check(ReportResultAppendSchema, append)) fail("addResultBlocks needs 1–24 valid Results blocks.");
	const bytes = [blocks, append].reduce<number>((total, value) => total + (value === undefined ? 0 : Buffer.byteLength(JSON.stringify(value))), 0);
	if (bytes > MAX_BLOCK_BYTES) fail("A report write can submit at most 32 KiB of typed blocks.");
	const read = (section: ReportBlockSection, submitted: readonly ReportBlock[]) => submitted.flatMap((block, index) => {
		const folded = foldedBlock(block);
		const problem = signedArtifactUrl.test(JSON.stringify(block)) ? "has a signed artifact URL; cite the saved artifact in a proof block" : folded.map(blockProblem).find(Boolean);
		if (problem) fail(`${sectionNames[section]} block ${index + 1} (${block.kind}): ${problem}. Nothing was saved.`);
		return folded;
	});
	const given = blocks as ReportBlocksInput | undefined;
	const saved = given && Object.fromEntries(REPORT_BLOCK_SECTIONS.flatMap(section => given[section] ? [[section, read(section, given[section])]] : [])) as ReportBlocks | undefined;
	if (saved && !Check(ReportBlocksSchema, saved)) fail("Results can hold at most 64 blocks.");
	return { blocks: saved, append: append === undefined ? undefined : read("results", append as ResultBlock[]) as ResultBlock[] };
}

export type ReportArtifactScope = { store: ArtifactStore; projectId: string };
export async function validateReportProofs(taskId: string, blocks: ReportBlocks | undefined, append: readonly ResultBlock[] | undefined, scope: ReportArtifactScope | undefined): Promise<void> {
	const references = [...(blocks?.results ?? []), ...(append ?? [])].flatMap(block => block.kind === "proof" ? [artifactReference(block)] : []);
	for (const ref of new Set(references)) {
		const artifact = await scope?.store.get(scope.projectId, ref);
		if (!artifact || artifact.taskId !== taskId) fail(`Proof ${ref} must name a retained artifact on this task in this project.`);
	}
}

function artifactReference({ artifactRef: { artifactId, version } }: Extract<ReportBlock, { kind: "proof" }>): string {
	return version === undefined ? artifactId : `${artifactId}~${version}`;
}

const literal = (text: string) => text.trim().replace(/[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/g, "\\$&");
const bold = (text: string) => `**${literal(text)}**`;
/** A heading keeps ordinary punctuation, so that search and previews find its words. */
const literalHeading = (text: string) => text.trim().replace(/[\\`*_[\]<>&|~#]/g, "\\$&");
const tableRow = (cells: readonly string[]) => `| ${cells.map(cell => cell.trim().replace(/(?<!\\)\|/g, "\\|")).join(" | ")} |`;
function fenceFor(text: string): string {
	let length = 3;
	for (const match of text.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1);
	return "`".repeat(length);
}

export function reportMarkdown(section: ReportBlockSection, blocks: readonly ReportBlock[], includeReferences = true): string {
	const rows = blocks.map((block, index) => {
		switch (block.kind) {
			case "markdown": return block.text;
			case "heading": return `### ${literalHeading(block.text)}`;
			case "text": return block.text.trim();
			case "list": return block.items.map((item, line) => `${block.ordered ? `${line + 1}.` : "-"} ${item.trim()}`).join("\n");
			case "table": return [block.columns, block.columns.map(() => "---"), ...block.rows].map(tableRow).join("\n");
			case "outcome": return section === "results" ? `- ${block.text.trim()}` : block.text.trim();
			case "finding": case "risk": return `- ${bold(block.title)}: ${block.text.trim()}`;
			case "setup": return `${bold(block.title)}\n\n${block.facts.map(fact => `- ${bold(fact.label)}: ${literal(fact.value)}`).join("\n")}`;
			case "proof": return `- ${block.text.trim()}${includeReferences ? ` (Artifact: \`${artifactReference(block)}\`)` : ""}`;
			case "cleanup": return `- ${bold("Cleaned up")}: ${block.text.trim()}`;
			case "metric": return `- ${bold(block.label)}: ${block.value}${block.unit ? ` ${literal(block.unit)}` : ""}${block.context ? ` — ${block.context.trim()}` : ""}`;
			case "nextAction": return block.text.trim();
			case "step": {
				const marker = `${index + 1}. `;
				if (block.copyText === undefined) return marker + block.text.trim();
				const indent = " ".repeat(marker.length);
				const fence = fenceFor(block.copyText);
				return `${marker}${block.text.trim()}\n\n${indent}${fence}${block.language ?? ""}\n${block.copyText.split("\n").map(line => indent + line).join("\n")}\n${indent}${fence}`;
			}
		}
	});
	return rows.join(section === "notDone" ? "\n" : "\n\n");
}

/** Meter submitted prose and copyable steps, not headings, table values, list markers or proof references. */
export function submittedBlockText(blocks: ReportBlocks | undefined): string[] {
	return REPORT_BLOCK_SECTIONS.flatMap(section => (blocks?.[section] ?? []).flatMap(block => {
		switch (block.kind) {
			case "markdown": case "setup": case "heading": case "table": return [];
			case "list": return block.items;
			case "metric": return block.context === undefined ? [] : [block.context];
			case "step": return block.copyText === undefined ? [block.text] : [block.text, block.copyText];
			default: return [block.text];
		}
	}));
}

/** Only a single inline row can be adapted; never reinterpret nested or multiline legacy Markdown. */
export function legacyResultBlock(text: string): Extract<ReportBlock, { kind: "outcome" | "markdown" }> {
	const line = text.trim().replace(/^[-*] /, "").trim();
	const simple = !/^[ \t]*(?:\t| {4})/.test(text) && !/[\r\n]/.test(text.trim()) && !signedArtifactUrl.test(line) && proseProblem(line) === undefined;
	return simple ? { kind: "outcome", text: line } : { kind: "markdown", text };
}

export function reportAppendHasCapacity(blocks: ReportBlocks["results"]): void {
	if ((blocks?.length ?? 0) > 64) fail("Results can hold at most 64 blocks. Ask the coordinator to rewrite Results before appending more.");
}

/** Normalize object key order for structural comparison, independent of the tool transport. */
export function reportBlockStructure(blocks: readonly ReportBlock[] | undefined): string | undefined {
	return blocks === undefined ? undefined : JSON.stringify(blocks, (_field, value) => value && typeof value === "object" && !Array.isArray(value)
		? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}

function inlineFacts(tokens: Token[]): string {
	return tokens.map(token => {
		const inline = token as Tokens.Generic;
		if (token.type === "link" || token.type === "image") return inline.tokens ? inlineFacts(inline.tokens) : inline.text;
		if (token.type === "codespan") return `\u0000${inline.text}\u0000`;
		if (inline.tokens) return inlineFacts(inline.tokens);
		return inline.text ?? inline.raw;
	}).join("");
}

const compactProse = (text: string) => text.split("\u0000").map((part, index) => index % 2 === 0 ? part.replace(/\s+/g, " ") : part).join("\u0000").trim();

function markdownFacts(text: string): string[] {
	function facts(tokens: Token[]): string[] {
		return tokens.flatMap(token => {
			const block = token as Tokens.Generic;
			switch (token.type) {
				case "space": case "hr": case "def": return [];
				case "list": return (token as Tokens.List).items.flatMap(item => facts(item.tokens));
				case "blockquote": return facts(block.tokens ?? []);
				case "code": return [`code:${codeBlockText(token as Tokens.Code)}`];
				case "paragraph": case "heading": case "text": {
					const tokens = block.tokens as Token[] | undefined;
					// A marked label can contain colons. Keep its boundary instead of flattening it into the body.
					const label = tokens?.[0];
					const rest = tokens && inlineFacts(tokens.slice(1));
					const readable = tokens ? inlineFacts(tokens) : block.text ?? block.raw;
					const unmarkedPair = /^([^:\n]+):\s+(\S.*)$/su.exec(readable);
					if (label?.type === "strong" && rest && /^:\s+\S/.test(rest)) {
						return [`pair:${JSON.stringify([compactProse(inlineFacts([label])), compactProse(rest.slice(1))])}`];
					}
					if (unmarkedPair) return [`pair:${JSON.stringify([compactProse(unmarkedPair[1]!), compactProse(unmarkedPair[2]!)])}`];
					const fact = compactProse(readable);
					return fact ? [`text:${fact}`] : [];
				}
				default: return [`markdown:${block.raw.trim()}`];
			}
		});
	}
	return facts(markdown.lexer(text));
}

/** Same readable facts for legacy text and typed sections; evidence IDs and visual decoration are not facts. */
export function reportSectionFacts(report: Pick<BoardTaskReport, ReportBlockSection | "blocks">, section: ReportBlockSection): string {
	const blocks = report.blocks?.[section];
	return JSON.stringify(blocks ? blocks.flatMap(block => {
		if (block.kind === "step") return [...markdownFacts(block.text), ...(block.copyText === undefined ? [] : [`code:${block.copyText}`])];
		return markdownFacts(reportMarkdown(section, [block], false));
	}) : markdownFacts(report[section] ?? ""));
}

export function sameAppendedBlocks(previous: readonly ReportBlock[] | undefined, append: readonly ResultBlock[]): boolean {
	if (!previous || previous.length < append.length) return false;
	// Normalize author padding and equivalent inline Markdown; keep block kinds and proof identity for append dedup.
	const normalize = (blocks: readonly ReportBlock[]) => blocks.map(block => [block.kind, markdownFacts(reportMarkdown("results", [block]))]);
	return JSON.stringify(normalize(previous.slice(-append.length))) === JSON.stringify(normalize(append));
}

export function legacyBullet(text: string): string {
	const line = text.trim();
	return /^[-*] /.test(line) ? line : `- ${line}`;
}

export function renderedReportText(text: string): string {
	return compactProse(inlineFacts(Lexer.lexInline(text))).replaceAll("\u0000", "");
}

/** Report history compares facts and structure separately. It never calls reformatting a new outcome. */
export function diffReportSections(before: Pick<BoardTaskReport, ReportBlockSection | "blocks">, after: Pick<BoardTaskReport, ReportBlockSection | "blocks">) {
	return REPORT_BLOCK_SECTIONS.flatMap(section => {
		const factsChanged = reportSectionFacts(before, section) !== reportSectionFacts(after, section);
		const structureChanged = reportBlockStructure(before.blocks?.[section]) !== reportBlockStructure(after.blocks?.[section]);
		return factsChanged || structureChanged ? [{ section, factsChanged, structureChanged }] : [];
	});
}
