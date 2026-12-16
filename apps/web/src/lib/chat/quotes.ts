/**
 * Quotes in the chat: text picked out of the transcript goes into a message as Markdown blockquotes before what the
 * user typed, so the coordinator reads exactly what was quoted, and a user message that starts with blockquotes shows
 * them as quotes again. Plain text throughout: a quote is what the selection reads, not the rendered HTML.
 */

/** A selection's text as a quote: no-break spaces as spaces, no trailing spaces or outer blank lines, at most one blank line in a row. */
export function quoteFromSelection(selected: string): string {
	return selected
		.replace(/\r\n?/g, "\n")
		.replace(/\u00a0/g, " ")
		.replace(/[ \t]+$/gm, "")
		.replace(/\n{3,}/g, "\n\n")
		.replace(/^\n+|\n+$/g, "");
}

/** Where a selection edge sits: the text of the node it is in, and its offset there. */
export interface SelectionEdge {
	text: string;
	offset: number;
}

const WORD_BEFORE = /[\p{L}\p{M}\p{N}_]+$/u;
const WORD_AFTER = /^[\p{L}\p{M}\p{N}_]+/u;

/** The two parts of the word an edge falls inside, or undefined when it sits between words. */
function cutWord({ text, offset }: SelectionEdge): { before: string; after: string } | undefined {
	const before = WORD_BEFORE.exec(text.slice(0, offset))?.[0] ?? "";
	const after = WORD_AFTER.exec(text.slice(offset))?.[0] ?? "";
	return before.length > 0 && after.length > 0 ? { before, after } : undefined;
}

/**
 * A selection's text with an edge that falls inside a word moved out to the whole word, so a hand selection starting
 * at "his paragraph" quotes "This paragraph". Only the text of the edge's own node is read, which never reaches past
 * its block, and a word stops at whitespace, so nothing from the next line comes along. An edge outside a text node is
 * `undefined` and stays where it is.
 */
export function selectionInWholeWords(
	selected: string,
	start: SelectionEdge | undefined,
	end: SelectionEdge | undefined,
): string {
	const head = start === undefined ? "" : (cutWord(start)?.before ?? "");
	const tail = end === undefined ? "" : (cutWord(end)?.after ?? "");
	return head + selected + tail;
}

/** One quote as a Markdown blockquote, every line kept; a blank line inside it stays in the quote as `>`. */
function blockquote(quote: string): string {
	return quote
		.split("\n")
		.map((line) => (line.length === 0 ? ">" : `> ${line}`))
		.join("\n");
}

// Keep each draft entry atomic across sync, recovery and retry. Both clients count UTF-16 units.
const PREFIX = "\u001e";
export function storeQuote(quote: string, comment: string): string {
	return comment || quote.startsWith(PREFIX) ? `${PREFIX}${quote.length}:${quote}${comment}` : quote;
}

export function readQuote(value: string): { quote: string; comment: string } {
	const prefix = /^\u001e(\d+):/.exec(value);
	if (prefix) {
		const end = prefix[0].length + Number(prefix[1]);
		if (end <= value.length) return { quote: value.slice(prefix[0].length, end), comment: value.slice(end) };
	}
	return { quote: value, comment: "" };
}

/** Prefix every comment line so even pasted quotes or message headers stay inside their comment. */
export function messageWithQuotes(quotes: readonly string[], text: string): string {
	const pairs = quotes.map(readQuote).filter(({ quote }) => quote.trim());
	const annotated = pairs.some(({ comment }) => comment.trim());
	const blocks = pairs.map(({ quote, comment }, index) => {
		if (!annotated) return blockquote(quote);
		const note = comment.trim().split("\n").map(line => `| ${line}`).join("\n");
		return `Quote ${index + 1}:\n${blockquote(quote)}` + (comment.trim() ? `\nComment ${index + 1}:\n${note}` : "");
	});
	if (text.trim()) blocks.push((annotated ? "Message:\n" : "") + text.trim());
	return blocks.join("\n\n");
}

/** Only consume a complete numbered envelope. Ordinary leading Markdown quotes still work. */
export function splitQuotes(message: string): { quotes: string[]; text: string } {
	const lines = message.split("\n");
	const numbered = lines[0] === "Quote 1:";
	const original = { quotes: [] as string[], text: message };
	const quotes: string[] = [];
	let i = 0;
	while (i < lines.length) {
		const n = quotes.length + 1;
		if (numbered && lines[i] !== `Quote ${n}:`) break;
		if (numbered) i++;
		const body: string[] = [];
		while (/^ {0,3}>/.test(lines[i] ?? "")) body.push(lines[i++]!.replace(/^ {0,3}> ?/, ""));
		if (!body.length) {
			if (numbered) return original;
			break;
		}
		const note: string[] = [];
		if (numbered && lines[i] === `Comment ${n}:`) {
			i++;
			while (lines[i]?.startsWith("| ")) note.push(lines[i++]!.slice(2));
			if (!note.length) return original;
		}
		quotes.push(storeQuote(body.join("\n"), note.join("\n")));
		while (lines[i]?.trim() === "") i++;
	}
	if (!quotes.length) return original;
	if (numbered && i < lines.length && lines[i++] !== "Message:") return original;
	return { quotes, text: lines.slice(i).join("\n").trim() };
}

/** A quote's first line with text, its whitespace collapsed: what a chip shows of it. */
export function quotePreview(quote: string): string {
	const line = quote.split("\n").find((candidate) => candidate.trim().length > 0) ?? "";
	return line.replace(/\s+/g, " ").trim();
}
