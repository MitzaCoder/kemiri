import { Lexer, type Token, type Tokens } from "marked";

/** A code block's content without its final newline. marked keeps that newline only when a fence ends in blank lines. */
export function codeBlockText(token: Pick<Tokens.Code, "text">): string {
	return token.text.replace(/\n$/, "");
}

/** Plain labels and previews, parsed before callers truncate. Never returns HTML or link destinations. */
export function markdownText(source: string, preserveLineBreaks = false): string {
	function text(token: Token): string {
		switch (token.type) {
			case "html": return "";
			case "space": case "br": case "hr": return "\n";
			case "code": return codeBlockText(token as Tokens.Code);
			case "codespan": return token.text;
			case "list": return `\n${token.items.map(text).join("\n")}\n`;
			case "table": {
				const table = token as Tokens.Table;
				return [table.header, ...table.rows].map(row => row.map(cell => cell.tokens.map(text).join("")).join(" ")).join("\n");
			}
			default: {
				const content = "tokens" in token && token.tokens ? token.tokens.map(text).join("") : "text" in token ? token.text : "";
				return content + (["paragraph", "heading", "blockquote", "list_item"].includes(token.type) ? "\n" : "");
			}
		}
	}
	const plain = Lexer.lex(source).map(text).join("")
		.replace(/&#(x[0-9a-f]+|\d+);|&(amp|lt|gt|quot|apos|nbsp);/gi, (entity, number: string | undefined, name: string | undefined) => {
			if (number) {
				const point = number[0]?.toLowerCase() === "x" ? Number.parseInt(number.slice(1), 16) : Number(number);
				return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity;
			}
			return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " } as Record<string, string>)[name?.toLowerCase() ?? ""] ?? entity;
		});
	return (preserveLineBreaks
		? plain.replace(/[^\S\n]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n")
		: plain.replace(/\s+/g, " ")).trim();
}

/** The first line that says something, for one-line previews. A heading or a table does only when there is nothing else. */
export function firstReportLine(markdown: string | undefined): string {
	const lines = (markdown ?? "").split(/[\r\n\u2028\u2029]+/).map(line => line.trim()).filter(Boolean);
	return lines.find(line => !/^(?:#{1,6}\s|\|)/.test(line)) ?? lines[0]?.replace(/^#{1,6}\s+/, "") ?? "";
}
