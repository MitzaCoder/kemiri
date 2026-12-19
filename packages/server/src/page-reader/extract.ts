import formatXml from "xml-formatter";
import { article } from "./article.ts";
import { browserAdvice } from "./download.ts";
import { pdf } from "./local-tools.ts";

export function decode(body: Buffer, type: string, warnings: string[]) {
	const prefix = body.subarray(0, 4096).toString("latin1");
	const charset = /charset\s*=\s*["']?([\w.-]+)/i;
	if (prefix.startsWith("\xff\xfe\0\0") || prefix.startsWith("\0\0\xfe\xff")) {
		if (body.length % 4) throw Error("Incomplete UTF-32 character");
		const littleEndian = body[0] === 255;
		const chunks: string[] = [];
		for (let offset = 4; offset < body.length;) {
			const points: number[] = [];
			while (points.length < 4096 && offset < body.length) {
				const point = littleEndian ? body.readUInt32LE(offset) : body.readUInt32BE(offset);
				if (point >= 0xd800 && point <= 0xdfff) throw Error("Invalid UTF-32 character");
				points.push(point);
				offset += 4;
			}
			chunks.push(String.fromCodePoint(...points));
		}
		return chunks.join("");
	}
	const bom = prefix.startsWith("\xff\xfe") ? "utf-16le" : prefix.startsWith("\xfe\xff") ? "utf-16be" : prefix.startsWith("\xef\xbb\xbf") ? "utf-8" : undefined;
	const meta = type.includes("html") && prefix.match(/<meta\b[^>]*?charset\s*=\s*["']?([\w.-]+)/i)?.[1];
	const xml = prefix.match(/^\s*<\?xml[^>]+encoding=["']([\w.-]+)/i)?.[1];
	for (const encoding of [bom, type.match(charset)?.[1], meta, xml, "utf-8"]) {
		if (!encoding) continue;
		try { return new TextDecoder(encoding, { fatal: true }).decode(body); }
		catch { if (encoding !== "utf-8" || bom) warnings.push("invalid charset declaration"); }
	}
	warnings.push("guessed charset: windows-1252");
	return new TextDecoder("windows-1252").decode(body);
}

export async function extract(body: Buffer, type: string, url: URL, render: string, warnings: string[], pages?: string) {
	const mime = type.split(";")[0].trim().toLowerCase();
	if (mime === "application/pdf" || body.subarray(0, 5).toString() === "%PDF-") return pdf(body, pages);
	if (pages !== undefined) throw Error("--pages requires a PDF");
	if (!body.length) throw Error(`Empty response. ${browserAdvice}`);
	const text = decode(body, type.toLowerCase(), warnings);
	if (["text/html", "application/xhtml+xml"].includes(mime)) return article(text, url, render, warnings);
	if (/[+/]json$/.test(mime)) {
		// Preserve large IDs and decimal literals rather than rounding them through JS numbers.
		const { rawJSON } = JSON as JSON & { rawJSON(source: string): unknown };
		const parsed = JSON.parse(text, (_key, value, context?: { source: string }) => typeof value === "number" ? rawJSON(context!.source) : value);
		return { text: JSON.stringify(parsed, null, 2), extraction_method: "json" };
	}
	if (/[+/]xml$/.test(mime)) {
		if (/<!DOCTYPE/i.test(text)) throw Error("Unsupported XML doctype");
		return { text: formatXml(text, { indentation: "  ", lineSeparator: "\n", collapseContent: true }), extraction_method: "xml" };
	}
	if (mime.startsWith("text/") && !text.includes("\0")) return { text, extraction_method: mime };
	throw Error(`Unsupported type: ${mime}`);
}
