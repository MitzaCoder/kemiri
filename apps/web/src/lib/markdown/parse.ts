/**
 * Markdown to independent, sanitized blocks.
 *
 * Each top-level token renders on its own and is cached by its source, so a
 * streaming reply only re-renders the block that is still arriving. Code blocks
 * nested in lists or quotes leave slots in the sanitized HTML.
 *
 * DOMPurify runs over every rendered token: model output is untrusted.
 */
import DOMPurify from "dompurify";
import { codeBlockText, parseCodeHref, type ProjectLinks } from "@kemiri/protocol";
import { Marked, Parser, Renderer, type Token, type Tokens } from "marked";
import remend from "remend";
import { linkRefMentions } from '../refs.js';
import { isTaskSelfReference } from '../task-reference-highlight.js';
import { linkTaskMentions } from "../task-chat.ts";

type SelfReferenceToken = { selfReferenceId?: string };

function selfReferenceMarkup(taskId: string): string {
	// Self-reference IDs have already been validated as T + digits by isTaskSelfReference.
	return `<span class="task-self-reference" role="img" aria-label="this task, ${taskId}" data-task-id="${taskId}" tabindex="0">this task</span>`;
}

const renderer = {
	link(this: Renderer, token: Tokens.Link & SelfReferenceToken) {
		return token.selfReferenceId === undefined ? Renderer.prototype.link.call(this, token) : selfReferenceMarkup(token.selfReferenceId);
	},
	codespan(this: Renderer, token: Tokens.Codespan & SelfReferenceToken) {
		return token.selfReferenceId === undefined ? Renderer.prototype.codespan.call(this, token) : selfReferenceMarkup(token.selfReferenceId);
	},
	// Wide tables scroll horizontally instead of stretching the chat column.
	table(this: Renderer, token: Tokens.Table) {
		return `<div class="md-table">${Renderer.prototype.table.call(this, token)}</div>`;
	},
};
const marked = new Marked({ gfm: true, renderer });
// User text uses the same blocks and sanitiser, but chat newlines are intentional and HTML is literal text.
const userRenderer = {
	...renderer,
	html({ text }: Tokens.HTML | Tokens.Tag) {
		return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
	},
};
const userMarkdown = new Marked({ gfm: true, breaks: true, renderer: userRenderer });

let purifyConfigured = false;

function purify(html: string): string {
	if (!purifyConfigured) {
		DOMPurify.addHook("uponSanitizeAttribute", (node, data) => {
			if (node.nodeName === 'A' && data.attrName === 'href' && parseCodeHref(data.attrValue)) data.forceKeepAttr = true;
		});
		DOMPurify.addHook("afterSanitizeAttributes", (node) => {
			// In-page anchors and task links open in place; anything else leaves the app in a new tab.
			const href = node.getAttribute("href") ?? "";
			if (node.tagName === 'A' && parseCodeHref(href)) {
				node.setAttribute('data-code-href', href);
				node.removeAttribute('href');
				return;
			}
			if (node.tagName === "A" && !href.startsWith("#") && !href.startsWith("?task=")) {
				node.setAttribute("target", "_blank");
				node.setAttribute("rel", "noopener noreferrer");
			}
		});
		purifyConfigured = true;
	}
	return DOMPurify.sanitize(html, { ADD_ATTR: ["target"], ADD_TAGS: ["wbr"] });
}

type CodeContent = { lang: string; code: string; closed: boolean };
export type NestedCode = { slotAttribute: string; codeBlocks: CodeContent[] };
type RenderedToken = { html: string; nestedCode?: { slotAttribute: string; tokens: Tokens.Code[] } };
export type Block =
	| { kind: "html"; key: string; html: string; nestedCode?: NestedCode }
	| ({ kind: "code"; key: string } & CodeContent);

const TABLE_ROW = /^\s*\|.*$/;
const DELIMITER_CELL = /^\s*:?-*:?\s*$/;

function cells(row: string): string[] {
	return row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|");
}

/**
 * While streaming, a table only parses once its `|---|` delimiter row is
 * complete. Until then, give a trailing header row a complete delimiter so the
 * table renders immediately instead of showing raw pipes.
 */
export function completeStreamingTable(text: string): string {
	const lines = text.split("\n");
	let start = lines.length;
	while (start > 0 && TABLE_ROW.test(lines[start - 1])) start--;
	const rows = lines.slice(start);
	if (rows.length === 0 || rows.length > 2 || (start > 0 && lines[start - 1].trim() !== "")) {
		return text;
	}
	if (inFence(lines.slice(0, start))) return text;

	const header = rows[0];
	const columns = cells(header).filter((cell, i, all) => cell.trim() || i < all.length - 1).length;
	if (columns < 2) return text;
	if (rows.length === 2) {
		const delimiterCells = cells(rows[1]);
		if (!delimiterCells.every((cell) => DELIMITER_CELL.test(cell))) return text;
		if (delimiterCells.length >= columns && delimiterCells.every((cell) => cell.includes("-"))) {
			return text;
		}
	}

	const delimiter = `|${" --- |".repeat(columns)}`;
	const closedHeader = header.trimEnd().endsWith("|") ? header : `${header} |`;
	return [...lines.slice(0, start), closedHeader, delimiter].join("\n");
}

function inFence(lines: string[]): boolean {
	let open = false;
	for (const line of lines) if (/^ {0,3}(```|~~~)/.test(line)) open = !open;
	return open;
}

const FENCE_OPENING = /^ {0,3}(`{3,}|~{3,})/;

function codeContent(token: Tokens.Code, streaming: boolean): CodeContent {
	const opening = FENCE_OPENING.exec(token.raw)?.[1];
	const closing = /\n {0,3}(`{3,}|~{3,})[ \t\n]*$/.exec(token.raw)?.[1];
	return {
		lang: token.lang ?? "",
		code: codeBlockText(token),
		closed: !streaming || !opening || (closing !== undefined && closing[0] === opening[0] && closing.length >= opening.length),
	};
}

/** Rendered top-level tokens, keyed by their raw source (LRU-bounded). */
const cache = new Map<string, RenderedToken>();
const CACHE_LIMIT = 2000;
/** Single-slot cache for the currently streaming tail block so partial prefixes never pollute or evict finished blocks. */
let lastStreamingKey: string | undefined;
let lastStreamingToken: RenderedToken | undefined;

function cacheGet(key: string): RenderedToken | undefined {
	const rendered = cache.get(key);
	if (rendered === undefined) return undefined;
	cache.delete(key);
	cache.set(key, rendered);
	return rendered;
}

function cacheSet(key: string, rendered: RenderedToken): void {
	if (cache.has(key)) {
		cache.delete(key);
	} else if (cache.size >= CACHE_LIMIT) {
		const oldest = cache.keys().next().value;
		if (oldest !== undefined) cache.delete(oldest);
	}
	cache.set(key, rendered);
}

function renderToken(token: Token, userMessage: boolean, mutated = false, cacheable = true): RenderedToken {
	const tokenSource = mutated ? JSON.stringify(token) : token.raw;
	const key = `${userMessage}\u0000${token.type}\u0000${mutated ? "m\u0000" : ""}${tokenSource}`;
	const cached = cacheGet(key);
	if (cached !== undefined) return cached;
	if (!cacheable && key === lastStreamingKey && lastStreamingToken !== undefined) return lastStreamingToken;
	const engine = userMessage ? userMarkdown : marked;
	let rendered: RenderedToken;
	if (token.type === "list" || token.type === "blockquote") {
		// Use an attribute name absent from the source so raw HTML cannot claim a generated code slot.
		const source = tokenSource.toLowerCase();
		let slotAttribute = "data-markdown-code-slot";
		for (let suffix = 1; source.includes(slotAttribute); suffix += 1) slotAttribute = `data-markdown-code-slot-${suffix}`;
		const codeTokens: Tokens.Code[] = [];
		const options = { ...engine.defaults };
		options.renderer = Object.assign(new Renderer(options), userMessage ? userRenderer : renderer, {
			code(code: Tokens.Code) {
				return `<div ${slotAttribute}="${codeTokens.push(code) - 1}"></div>\n`;
			},
		});
		const html = purify(Parser.parse([token], options));
		rendered = { html, nestedCode: codeTokens.length ? { slotAttribute, tokens: codeTokens } : undefined };
	} else {
		rendered = { html: purify(engine.parser([token])) };
	}
	if (cacheable) {
		cacheSet(key, rendered);
	} else {
		lastStreamingKey = key;
		lastStreamingToken = rendered;
	}
	return rendered;
}

/** Link only parsed text, never code, destinations, HTML, images or existing link labels. Returns true if any token changed. */
function linkTaskTokens(tokens: Token[], title: (id: string) => string | undefined, streamingTail?: string, openTaskId?: string): boolean {
	let mutated = false;
	for (const token of tokens) {
		if (token.type === "link" || token.type === "codespan") {
			const id = token.type === "link" ? /^\?task=(T\d+)$/.exec(token.href)?.[1] : token.text;
			if (id !== undefined && isTaskSelfReference(id, openTaskId)) {
				(token as SelfReferenceToken).selfReferenceId = id;
				mutated = true;
			}
			continue;
		}
		if (["image", "code", "html", "escape"].includes(token.type)) continue;
		if (token.type === "table") {
			for (const cell of [...token.header, ...token.rows.flat()]) {
				if (linkTaskTokens(cell.tokens, title, streamingTail, openTaskId)) mutated = true;
			}
		} else if (token.type === "list") {
			for (const item of token.items) {
				if (linkTaskTokens(item.tokens, title, streamingTail, openTaskId)) mutated = true;
			}
		} else if ("tokens" in token && token.tokens !== undefined) {
			if (linkTaskTokens(token.tokens, title, streamingTail, openTaskId)) mutated = true;
		} else if (token.type === "text") {
			const linked = linkTaskMentions(token.text, { title, streaming: streamingTail !== undefined && streamingTail.endsWith(token.raw) });
			if (linked !== token.text) {
				token.tokens = marked.Lexer.lexInline(linked);
				linkTaskTokens(token.tokens, title, streamingTail, openTaskId);
				mutated = true;
			}
		}
	}
	return mutated;
}

function fenceSources(engine: Marked, tokens: Token[]): string[] {
	const fences: string[] = [];
	engine.walkTokens(tokens, token => {
		if (token.type === "code" && FENCE_OPENING.test(token.raw)) fences.push(token.raw);
	});
	return fences;
}

/**
 * Split markdown into independently rendered top-level blocks. Cache the sanitized
 * markup independently of streaming state, and always take fence text from Marked's
 * code tokens rather than the HTML or its highlighted display.
 */
export function toBlocks(source: string, streaming: boolean, userMessage = false, taskTitle?: (id: string) => string | undefined, openTaskId?: string, projectLinks?: ProjectLinks): Block[] {
	const linked = projectLinks === undefined ? source : linkRefMentions(source, projectLinks, { streaming });
	const text = streaming ? completeStreamingTable(remend(linked, { linkMode: "text-only" })) : linked;
	const engine = userMessage ? userMarkdown : marked;
	let tokens = engine.lexer(text);
	if (text !== source && /```|~~~/.test(source)) {
		// Source-level prose repair/linking can misread nested fences (e.g. shorter backticks
		// inside a longer fence). Prefer the original parse if a transform touched any fence.
		const original = engine.lexer(source);
		const originalFences = fenceSources(engine, original);
		const renderedFences = fenceSources(engine, tokens);
		if (originalFences.length !== renderedFences.length || originalFences.some((fence, i) => fence !== renderedFences[i])) tokens = original;
	}
	const taskMentions = taskTitle !== undefined || openTaskId !== undefined;
	const resolveTaskTitle = taskMentions ? (id: string) => isTaskSelfReference(id, openTaskId) ? '' : taskTitle?.(id) : undefined;
	const streamingTail = streaming ? source : undefined;
	const blocks: Block[] = [];
	let lastNonSpace = -1;
	if (streaming) {
		for (let i = tokens.length - 1; i >= 0; i -= 1) {
			if (tokens[i]!.type !== "space") {
				lastNonSpace = i;
				break;
			}
		}
	}

	for (let i = 0; i < tokens.length; i += 1) {
		const token = tokens[i]!;
		if (token.type === "space") continue;
		const key = String(blocks.length);
		if (token.type === "code") {
			blocks.push({ kind: "code", key, ...codeContent(token as Tokens.Code, streaming) });
		} else {
			const mutated = resolveTaskTitle !== undefined && linkTaskTokens([token], resolveTaskTitle, streamingTail, openTaskId);
			const { html, nestedCode } = renderToken(token, userMessage, mutated, i !== lastNonSpace);
			blocks.push({
				kind: "html", key, html,
				nestedCode: nestedCode && {
					slotAttribute: nestedCode.slotAttribute,
					codeBlocks: nestedCode.tokens.map(code => codeContent(code, streaming)),
				},
			});
		}
	}
	return blocks;
}

/** Render inline Markdown without interpreting its source as a new block. */
export function renderInline(source: string, taskTitle?: (id: string) => string | undefined, openTaskId?: string): string {
	const tokens = marked.Lexer.lexInline(source, marked.defaults);
	if (taskTitle !== undefined || openTaskId !== undefined) {
		linkTaskTokens(tokens, id => isTaskSelfReference(id, openTaskId) ? '' : taskTitle?.(id), undefined, openTaskId);
	}
	return purify(marked.Parser.parseInline(tokens, marked.defaults));
}
