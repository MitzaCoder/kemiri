import { join } from 'node:path';
import { localDate, validDate, type parseArgs } from './search.ts';
// HTML named character references (Python html.entities.html5), shipped offline with the script.
import entities from './entities.json';

interface Lead {
	title?: string;
	url?: string;
	page_age?: string;
	fetched_content_timestamp?: number;
	description?: string;
	extra_snippets?: string[];
}
interface SearchResponse {
	query?: { original?: string; altered?: string; more_results_available?: boolean };
	web?: { results?: Lead[] };
}

function displayText(text = '') {
	return text.replace(/&(#(?:[xX][\da-fA-F]+|\d+);?|[a-zA-Z][a-zA-Z0-9]*;?)/g, (original, entity: string) => {
		if (!entity.startsWith('#')) return Object.hasOwn(entities, entity) ? (entities as Record<string,string>)[entity] : original;
		const code = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
		return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '�';
	}).trim().replace(/\s+/gu, ' ').replace(/[\p{Cc}\p{Bidi_Control}]/gu, '');
}

function pageDate(value = '') {
	const date = value.slice(0, 10);
	return validDate(date) && (value === date || /^.{10}T\d\d:\d\d:\d\d/.test(value) && Number.isFinite(Date.parse(value))) ? date : 'unknown';
}

function copyAge(timestamp: number | undefined, now: Date) {
	if (!timestamp || timestamp < 0 || timestamp * 1000 > now.getTime()) return 'unknown';
	const days = Math.floor((now.getTime() - timestamp * 1000) / 86400000);
	const age = days === 0 ? '<1 day' : days === 1 ? '1 day' : `${days} days`;
	return `${new Date(timestamp * 1000).toISOString().slice(0,10)} (${age} old)`;
}

function quote(value: string) { return `'${value.replaceAll("'", "'\\''")}'`; }
function readCommand(url = '') {
	const parsed = URL.parse(url);
	if (!parsed?.hostname || !/^https?:\/\//i.test(url) || parsed.username || parsed.password || /[\p{C}\p{Zl}\p{Zp}]/u.test(url)) return 'Invalid URL; cannot read.';
	const reader = join(import.meta.dir, '../../url-to-markdown/scripts/url-to-markdown.ts');
	return `Read: bun ${quote(reader)} ${quote(url)}`;
}

export function formatLeads(response: SearchResponse, options: ReturnType<typeof parseArgs>, now: Date) {
	const query = response.query;
	const original = displayText(query?.original) || displayText(options.query), altered = displayText(query?.altered);
	const shown = altered && altered !== original ? `${altered} (altered from: ${original})` : original;
	const lines = [
		`Web search (Brave) · today is ${localDate(now)} · retrieved ${now.toISOString().replace(/\.\d+Z$/, 'Z')}`,
		`Query: ${shown}`,
		'UNVERIFIED LEADS — NOT FACTS. Snippets are stored copies, not live pages. Read the primary source before citing.',
	];
	const results = response.web?.results ?? [];
	if (!results.length) lines.push('', 'No web results found.');
	for (const [index, lead] of results.slice(0, options.count).entries()) {
		lines.push('', `[${index+1}] ${displayText(lead.title)}`, `    Page date ${pageDate(lead.page_age)} · Brave copy from ${copyAge(lead.fetched_content_timestamp, now)}`);
		if (!options.noSnippets) {
			for (const snippet of [lead.description, ...(options.extra ? lead.extra_snippets?.slice(0,5) ?? [] : [])]) {
				const chars = [...displayText(snippet)];
				if (chars.length > 250) chars.splice(249, Infinity, '…');
				if (chars.length) lines.push(`    Snippet (unverified): ${chars.join('')}`);
			}
		}
		lines.push(`    ${readCommand(lead.url)}`);
	}
	if (query?.more_results_available && options.page < 9) lines.push('', `More results: --page ${options.page+1}`);
	return lines.join('\n');
}
