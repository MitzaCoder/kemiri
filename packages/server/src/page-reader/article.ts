import { Defuddle } from "defuddle/node";
import { parseHTML } from "linkedom";
import { browserAdvice } from "./download.ts";
import { replay } from "./local-tools.ts";

function pageDates(document: Document) {
	const dates = new Map<string, string>();
	function add(kind: string, value: unknown, source: string) {
		if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d(?:[T ]\d[\d:.+Z-]+)?$/.test(value) || !Number.isFinite(Date.parse(value))) return;
		const day = value.slice(0, 10);
		if (new Date(day).toISOString().slice(0, 10) !== day) return;
		if (!dates.has(kind)) dates.set(kind, `${kind} ${value} (${source})`);
	}
	for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
		let data;
		try { data = JSON.parse(script.textContent ?? ""); } catch { continue; }
		for (const node of Array.isArray(data) ? data : [data]) {
			const graph = node?.["@graph"];
			for (const entry of Array.isArray(graph) ? [node, ...graph] : [node]) {
				if (!entry || ["Comment", "Organization", "WebSite"].includes(entry["@type"])) continue;
				add("published", entry.datePublished, "JSON-LD");
				add("modified", entry.dateModified, "JSON-LD");
			}
		}
	}
	for (const meta of document.querySelectorAll("meta")) {
		const key = (meta.getAttribute("property") || meta.name || meta.getAttribute("itemprop") || "").toLowerCase();
		if (["article:published_time", "datepublished", "pubdate", "publishdate"].includes(key)) add("published", meta.content, "meta");
		if (["article:modified_time", "datemodified", "og:updated_time", "lastmod"].includes(key)) add("modified", meta.content, "meta");
	}
	return [...dates.values()].join(", ") || "unknown";
}

// Test only the remainder. Never strip prompts or controls from the extraction itself.
function barrierNotice(html: string, title: string, plain: string, visible: HTMLElement) {
	const signs = new Set<string>();
	if (/cf-chl-|challenge-platform|g-recaptcha|h-captcha|cf-turnstile/i.test(html)) signs.add("CAPTCHA or challenge markup");
	const password = visible.querySelector('input[type="password" i]');
	if (password) signs.add("a password field");
	const prompts = [
		[/subscribe to (?:continue|keep) reading|unlock (?:the|this) (?:full )?article|(?:you(?:'ve| have) )?reached your (?:free )?article limit/gi, "subscription wording"],
		[/(?:re|h-)?captcha|verify (?:that )?you(?: are|'re) (?:a )?human|checking your browser|just a moment|attention required|enable javascript and cookies/gi, "CAPTCHA or verification wording"],
		[/access denied/gi, '“access denied”'],
		[/before you continue|consent required|accept (?:all )?cookies to continue|please (?:accept|enable) cookies/gi, "cookie or consent wording"],
		[/\b(?:sign|log) ?in (?:to (?:read|continue|view)|required)\b|^(?:sign|log) in$/gi, "sign-in wording"],
	] as const;
	const probe = `${title} ${plain}`.trim().replace(/\s+/g, " ");
	for (const [pattern, description] of prompts) if (probe.search(pattern) >= 0) signs.add(description);
	if (!signs.size) return;

	for (const control of visible.querySelectorAll("button, select")) control.remove();
	for (const label of password?.closest("form")?.querySelectorAll("label") ?? []) label.remove();
	let remainder = visible.innerText.trim().replace(/\s+/g, " ");
	for (const [pattern] of prompts) remainder = remainder.replace(pattern, " ");
	if (password) remainder = remainder.replace(/\b(?:password|email|username|(?:sign|log) ?in)\b/gi, " ");
	const notice = `Page contains ${[...signs].join(", ")}.`;
	if (!/[\p{L}\p{N}]/u.test(remainder)) throw Error(`${notice} No other readable text. ${browserAdvice}`);
	return notice;
}

function detectShell(html: string, title: string, plain: string, scripts: boolean, hasOtherText: boolean) {
	const probe = `${title} ${plain}`.trim().toLowerCase().replace(/\s+/g, " ");
	if (!plain) return true;
	if (plain.length >= 300) return false;
	if (/enable javascript|javascript (?:is )?required|^loading\b/.test(probe) || (scripts && /loading\b/.test(probe))) return true;
	// Short scripted pages can still contain a contact message beside a CAPTCHA.
	return scripts && !hasOtherText && (plain.length < 20 || (plain.length < 120 && !/<(?:article|pre|main)\b/i.test(html)));
}

function documentFor(html: string, url: URL) {
	const { document } = parseHTML(html);
	for (const link of document.querySelectorAll("a[href]")) {
		const absolute = URL.parse(link.getAttribute("href")!, url);
		if (absolute) link.setAttribute("href", absolute.href);
	}
	return document;
}

export async function article(html: string, url: URL, mode: string, warnings: string[], rendered = false): Promise<Article> {
	if (!/<html\b/i.test(html)) html = `<html><head></head>${/<body\b/i.test(html) ? html : `<body>${html}</body>`}</html>`;
	const document = documentFor(html, url);
	const title = document.querySelector("title")?.textContent?.trim() ?? "";
	const visible = (document.querySelector("body") ?? document.documentElement).cloneNode(true) as HTMLElement;
	for (const hidden of visible.querySelectorAll("head,title,script,style,template,svg,noscript,[hidden]")) hidden.remove();
	const plain = visible.innerText.trim();
	const scripts = /<script\b(?![^>]*json)/i.test(html);
	const notice = barrierNotice(html, title, plain, visible);
	const shell = detectShell(html, title, plain, scripts, !!notice);
	if (mode === "always" || (mode === "auto" && shell && scripts)) {
		warnings.push("local replay: only relative same-origin assets; content may be incomplete");
		const dom = await replay(url, html).catch(error => { throw Error(`JS rendering failed: ${error.message}. ${browserAdvice}`); });
		return article(dom, url, "never", warnings, true);
	}
	if (notice) warnings.push(notice);
	if (shell) throw Error(`Empty page or JS shell. ${browserAdvice}`);
	const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute("href");
	const metadata = { title, rendered, canonical_url: canonical ? URL.parse(canonical, url)?.href : undefined, page_date: pageDates(document) };
	const options = { markdown: true, useAsync: false, fetch: (async () => { throw Error("No external extraction"); }) as unknown as typeof fetch };
	try {
		const { content } = await Defuddle(document, url.href, options);
		// Heuristics sometimes select one subsection of a long standard. Prefer excess navigation over lost evidence.
		if (content.trim() && content.length >= plain.length / 4) return { ...metadata, text: content, extraction_method: "defuddle" };
		const full = await Defuddle(documentFor(html, url), url.href, { ...options, contentSelector: "body" });
		if (full.content.trim() && full.content.length >= plain.length / 4) {
			warnings.push("sparse article extraction; full body may include navigation");
			return { ...metadata, text: full.content, extraction_method: "defuddle-body" };
		}
	} catch { /* Retain readable text even if malformed HTML breaks conversion. */ }
	warnings.push("degraded extraction: formatting or content may be missing");
	return { ...metadata, text: plain, extraction_method: "plain-text-fallback" };
}

type Article = { title: string; rendered: boolean; canonical_url?: string; page_date: string; text: string; extraction_method: string };
