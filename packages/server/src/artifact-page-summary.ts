/**
 * What an HTML artifact is about, for its card: one sentence and its first headings, as plain text.
 *
 * Read from the source without running it. The result lives in a small file next to the version it describes. It can
 * be deleted at any time and is made again. The artifact's note can change, so it is never part of that file.
 */
import { decodeHTML } from "entities";
import { randomUUID } from "node:crypto";
import { rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

const SUMMARY_FILE = ".kemiri-page-summary-v1.json";
/** Embedded images make pages large. Their words come early. */
const MAX_READ_BYTES = 4 * 1024 * 1024;
const MAX_SENTENCE = 200;
const MAX_HEADING = 80;
const MAX_HEADINGS = 3;
/** Shorter paragraphs under a title are dates, authors and labels. */
const MIN_PARAGRAPH = 25;
const MAX_COLLECTED = 4000;

export type ArtifactPageSummary = {
	/** From the description tag, else the first paragraph under the title, else the artifact's note. */
	sentence?: string;
	/** Up to three section headings. The page's title is only one of them if it has no others. */
	headings: string[];
};
type PageText = { description?: string; paragraph?: string; headings: string[] };

const SKIPPED = new Set(["script", "style", "template", "noscript", "svg", "title", "nav", "footer", "button", "select", "textarea", "iframe", "math"]);
const COLLECTED = new Set(["h1", "h2", "h3", "p"]);
const BLOCKS = new Set(["address", "article", "aside", "blockquote", "details", "div", "dl", "fieldset", "figure", "form", "h4", "h5", "h6",
	"header", "hr", "main", "ol", "pre", "section", "table", "ul"]);

export async function removePageSummary(source: string): Promise<void> {
	await rm(join(dirname(source), SUMMARY_FILE), { force: true });
}

export async function readPageSummary(source: string, note?: string | null): Promise<ArtifactPageSummary> {
	const path = join(dirname(source), SUMMARY_FILE);
	let page = await Bun.file(path).json().catch(() => undefined) as PageText | undefined;
	if (!Array.isArray(page?.headings)) {
		try { page = pageText(await Bun.file(source).slice(0, MAX_READ_BYTES).text()); }
		catch { page = undefined; } // The version was pruned or deleted.
		if (page) {
			const partial = `${path}.${randomUUID()}.part`;
			try {
				await Bun.write(partial, JSON.stringify(page), { createPath: false, mode: 0o600 });
				await rename(partial, path);
			} catch { /* The next reader makes it again. */ }
			finally { await rm(partial, { force: true }).catch(() => {}); }
		}
	}
	const sentence = page?.description || page?.paragraph || noteSentence(note);
	return { ...(sentence ? { sentence } : {}), headings: page?.headings ?? [] };
}

/** For a file that is not a page, the note is all there is. */
export function noteSentence(note?: string | null): string { return firstSentence(withoutMarkdown(note ?? "")); }

export function pageText(html: string): PageText {
	let description = "";
	let skipped = 0;
	let current: { tag: string; text: string } | undefined;
	const headings: { tag: string; text: string }[] = [];
	const paragraphs: { text: string; below: "title" | "heading" | "nothing" }[] = [];
	const finish = () => {
		const done = current;
		current = undefined;
		const text = done && plainText(decodeHTML(done.text));
		if (!text) return;
		if (done.tag !== "p") headings.push({ tag: done.tag, text });
		else if (text.length >= MIN_PARAGRAPH) {
			paragraphs.push({ text, below: headings.some(({ tag }) => tag === "h1") ? "title" : headings.length ? "heading" : "nothing" });
		}
	};
	new HTMLRewriter().on("*", {
		element(element) {
			const tag = element.tagName.toLowerCase();
			if (tag === "meta") {
				if (element.getAttribute("name")?.toLowerCase() === "description") {
					description ||= firstSentence(plainText(decodeHTML(element.getAttribute("content") ?? "")));
				}
				return;
			}
			const ends = element.canHaveContent && !element.selfClosing;
			if (ends && (SKIPPED.has(tag) || element.hasAttribute("hidden") || element.getAttribute("aria-hidden") === "true")) {
				skipped++;
				element.onEndTag(() => { skipped--; });
			}
			if (skipped) return;
			// HTML lets a paragraph end where the next block starts.
			if (COLLECTED.has(tag) || BLOCKS.has(tag)) finish();
			if (COLLECTED.has(tag)) {
				const started = current = { tag, text: "" };
				element.onEndTag(() => { if (current === started) finish(); });
			} else if (tag === "br" && current) current.text += " ";
		},
	}).onDocument({
		text({ text }) { if (current && !skipped && current.text.length < MAX_COLLECTED) current.text += text; },
	}).transform(html);
	finish();
	const paragraph = paragraphs.find(({ below }) => below === "title") ?? paragraphs.find(({ below }) => below === "heading") ?? paragraphs[0];
	const title = headings.findIndex(({ tag }) => tag === "h1");
	const sections = headings.filter((_, index) => index !== title);
	return {
		...(description ? { description } : {}),
		...(paragraph ? { paragraph: firstSentence(paragraph.text) } : {}),
		headings: (sections.length ? sections : headings).slice(0, MAX_HEADINGS).map(({ text }) => shortened(text, MAX_HEADING)),
	};
}

/** One line, without control characters or marks that change the direction of the text around it. */
function plainText(text: string): string {
	return text.replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").replace(/[\s\p{Cc}]+/gu, " ").trim();
}

function withoutMarkdown(text: string): string {
	return plainText(text.replace(/^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/`+|\*{1,3}|~~/g, ""));
}

function firstSentence(text: string): string {
	let sentence = "";
	for (const { segment } of new Intl.Segmenter("en", { granularity: "sentence" }).segment(text.slice(0, MAX_COLLECTED))) {
		sentence += segment;
		// "Yes." or "e.g." alone says nothing.
		if (sentence.trim().length >= MIN_PARAGRAPH) break;
	}
	return shortened(sentence.trim(), MAX_SENTENCE);
}

function shortened(text: string, limit: number): string {
	if (text.length <= limit) return text;
	const cut = text.slice(0, limit - 1);
	const space = cut.lastIndexOf(" ");
	return `${(space > limit / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:–—-]+$|[\ud800-\udbff]$/gu, "")}…`;
}
