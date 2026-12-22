import { join, isAbsolute } from 'node:path';
import { requestBrave } from './brave.ts';
import { formatLeads } from './results.ts';

const usage = `Usage: kemiri-web-search <query> [options]
  --count N            Results (1–20, default 5)
  --page N             Zero-based page (0–9, alias --offset)
  --site DOMAIN        Restrict to a domain, e.g. go.dev
  --fresh PERIOD       day/week/month/year or pd/pw/pm/py
  --since DATE         YYYY-MM-DD through today, or YYYY-MM-DDtoYYYY-MM-DD
  --country CC         Two-letter country code or ALL
  --lang LANG          Brave language code (e.g. en, ro, pt-br)
  --safesearch LEVEL   off/moderate/strict (default moderate)
  --no-snippets        Hide descriptions
  --more-snippets      Show up to five extra excerpts per lead
  --raw                Pretty-print original JSON instead of formatted leads
  --help               Show usage`

export function localDate(now: Date) {
	return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function validDate(day: string) {
	return /^\d{4}-\d\d-\d\d$/.test(day) && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
}

const countries = 'AR AU AT BE BR CA CL DK FI FR DE GR HK IN ID IT JP KR MY MX NL NZ NO CN PL PT PH RU SA ZA ES SE CH TW TR GB US ALL';
const languages = 'ar eu bn bg ca zh-hans zh-hant hr cs da nl en en-gb et fi fr gl de el gu he hi hu is it ja jp kn ko lv lt ms ml mr nb pl pt-br pt-pt pa ro ru sr sk sl es sv ta te th tr uk vi';
const periods = new Map(Object.entries({ day: 'pd', week: 'pw', month: 'pm', year: 'py' }));

export function parseArgs(args: string[]) {
	const values = new Map<string, string>();
	const words: string[] = [];
	let noSnippets = false, extra = false, raw = false;
	for (let i = 0; i < args.length; i++) {
		const option = args[i]!;
		switch (option) {
			case '--no-snippets': noSnippets = true; break;
			case '--extra-snippets': case '--more-snippets': extra = true; break;
			case '--raw': raw = true; break;
			case '--site': case '--page': case '--offset': case '--count': case '--since':
			case '--fresh': case '--freshness': case '--country': case '--lang': case '--safesearch': {
				const value = args[++i];
				if (!value?.trim() || value.startsWith('--')) throw Error(`Missing value for ${option}`);
				values.set(option === '--offset' ? '--page' : option === '--freshness' ? '--fresh' : option, value);
				break;
			}
			default:
				if (option.startsWith('-')) throw Error('Unknown option; see --help');
				words.push(option);
		}
	}
	let query = words.join(' ').trim();
	if (!query) throw Error(usage);
	function integer(option: string, fallback: number, min: number, max: number) {
		const value = values.get(option) ?? String(fallback);
		if (!/^[+-]?\d+$/.test(value) || +value < min || +value > max) throw Error(`${option} must be ${min}–${max}`);
		return +value;
	}
	const count = integer('--count', 5, 1, 20), page = integer('--page', 0, 0, 9);
	if (noSnippets && (extra || raw)) throw Error('--no-snippets conflicts with --more-snippets and --raw');
	const site = values.get('--site');
	if (site) {
		if (site.length > 253 || !site.includes('.') || site.split('.').some(s => !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(s))) throw Error('--site expects a domain, not a URL');
		query += ` site:${site}`;
	}
	if ([...query].length > 600 || query.split(/\s+/).length > 75) throw Error('query exceeds 600 characters or 75 words');
	const country = values.get('--country')?.toUpperCase(), lang = values.get('--lang')?.toLowerCase();
	const safesearch = values.get('--safesearch') ?? 'moderate';
	if (country && !countries.split(' ').includes(country)) throw Error('unsupported --country; choose from ' + countries);
	if (lang && !languages.split(' ').includes(lang)) throw Error('unsupported --lang; choose from ' + languages);
	if (!['off','moderate','strict'].includes(safesearch)) throw Error('--safesearch expects off, moderate or strict');
	const since = values.get('--since'), fresh = values.get('--fresh');
	if (since && fresh) throw Error('choose either --since or --fresh');
	const freshness = since ? (since.includes('to') ? since : `${since}to${localDate(new Date())}`) : fresh && (periods.get(fresh) ?? fresh);
	if (freshness && !['pd','pw','pm','py'].includes(freshness)) {
		const [start, end, rest] = freshness.split('to');
		if (!start || !end || rest !== undefined || !validDate(start) || !validDate(end) || start > end) throw Error('invalid freshness period or date range; see --help');
	}
	const params = new URLSearchParams({ q: query, count: String(count), offset: String(page), safesearch,
		include_fetch_metadata: 'true', text_decorations: 'false', result_filter: 'web', extra_snippets: String(extra) });
	if (country) params.set('country', country);
	if (lang) params.set('search_lang', lang);
	if (freshness) params.set('freshness', freshness);
	return { params, query, count, page, noSnippets, extra, raw };
}

export async function apiKey(env: Record<string,string | undefined>) {
	const key = env.BRAVE_SEARCH_API_KEY?.trim() || env.BRAVE_API_KEY?.trim();
	if (key) return key;
	for (const root of [env.XDG_CONFIG_HOME, env.HOME && join(env.HOME, '.config')]) {
		if (!root || !isAbsolute(root)) continue;
		const value = (await Bun.file(join(root, 'brave-search', 'api-key')).text().catch(() => '')).trim();
		if (value) return value;
	}
	throw Error('No Brave Search API key is set, so web search is off. The owner can add one in Settings → This computer → AI accounts → Web search. Reading a page with kemiri-read-url needs no key.');
}

export async function search(args: string[]) {
	if (args.includes('-h') || args.includes('--help')) return usage;
	const options = parseArgs(args);
	const key = await apiKey(process.env);
	const body = await requestBrave(options.params, key);
	let response;
	try { response = JSON.parse(body); } catch { throw Error('Invalid Brave JSON response'); }
	const output = options.raw ? JSON.stringify(response, null, 2) : formatLeads(response, options, new Date());
	return output.replaceAll(key, '[redacted]');
}

if (import.meta.main) {
	try { console.log(await search(Bun.argv.slice(2))); }
	catch (error) { console.error('Error:', error instanceof Error ? error.message : 'Search failed'); process.exitCode = 1; }
}
