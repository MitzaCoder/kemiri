import { test, expect, afterEach } from 'bun:test';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatLeads } from '../skills/internet-search/scripts/results.ts';
import { parseArgs, search, apiKey } from '../skills/internet-search/scripts/search.ts';
import { requestBrave } from '../skills/internet-search/scripts/brave.ts';

const sample = { query: { original: 'go lang', altered: 'golang', more_results_available: true }, web: { results: [
	{ title: 'Go &amp; Rust', url: "https://example.org/a'b?q=$HOME&b=2", page_age: '2026-10-06T19:30:26', fetched_content_timestamp: 1792992272,
		description: 'Latest: 2.3.1 &lt;old&gt;', extra_snippets: ['Extra'] },
	{ title: 'Undated', url: 'https://example.org/', description: 'ț'.repeat(300) },
	{ title: '&#x41;\u202e', url: 'https://who@example.org/' },
] } };
test('labels stored leads and quotes URLs without altering bytes', () => {
	const format = (...args: string[]) => formatLeads(sample, parseArgs(['go lang', ...args]), new Date('2026-12-19T10:00:00Z'));
	const shown = format('--page','2');
	for (const part of ['today is 2026-12-19', 'retrieved 2026-12-19T10:00:00Z', 'Query: golang (altered from: go lang)',
		'UNVERIFIED LEADS — NOT FACTS', '[1] Go & Rust', 'Page date 2026-10-06 · Brave copy from 2026-10-26 (54 days old)',
		'Snippet (unverified): Latest: 2.3.1 <old>', "url-to-markdown/kemiri-read-url' 'https://example.org/a'\\''b?q=$HOME&b=2'",
		'Page date unknown · Brave copy from unknown', 'More results: --page 3', 'ț'.repeat(249)+'…', '[3] A\n', 'Invalid URL']) expect(shown).toContain(part);
	expect(shown).not.toContain('Extra');
	expect(format('--no-snippets','--offset','9')).not.toMatch(/Latest|--page/);
	expect(format('--more-snippets')).toContain('Snippet (unverified): Extra');
	expect(formatLeads({},parseArgs(['q']),new Date())).toContain('No web results');
});
test('validates filters, defaults and pagination before accessing credentials', async () => {
	expect(await search(['--help'])).toContain('Usage:');
	expect(Object.fromEntries(parseArgs(['go lang']).params)).toEqual({ q:'go lang', count:'5', offset:'0', safesearch:'moderate', include_fetch_metadata:'true', extra_snippets:'false', text_decorations:'false', result_filter:'web' });
	expect(Object.fromEntries(parseArgs('rust --count 3 vs go --lang ro --fresh week --site go.dev --more-snippets'.split(' ')).params)).toMatchObject({ q:'rust vs go site:go.dev', count:'3', search_lang:'ro', freshness:'pw', extra_snippets:'true' });
	for (const date of ['2020-06-01','2020-06-01to2021-01-01']) expect(parseArgs(['go','--since',date]).params.get('freshness')).toStartWith('2020-06-01to');
	for (const bad of ['', 'q --count', 'q --count x', 'q --count 0', 'q --count 21', 'q --page -1', 'q --offset 10', 'q --nope', 'q --fresh today', 'q --since 2023-02-29', 'q --since 2020-01-01 --fresh day', 'q --since 2020-01-02to2020-01-01', 'q --site https://example.org', 'q --site x..org', 'q --country ZZ', 'q --lang zz', 'q --safesearch yes', 'q --more-snippets --no-snippets', 'ț'.repeat(601), 'a '.repeat(76)]) expect(() => parseArgs(bad.split(' '))).toThrow();
});
const cleanups: (()=>void)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });
function scratch() {
	const dir = mkdtempSync(join(tmpdir(), 'search-test-'));
	cleanups.push(() => rmSync(dir,{recursive:true,force:true}));
	return dir;
}
test('standalone lookup keeps environment and file precedence', async () => {
	const HOME = scratch(), XDG_CONFIG_HOME = scratch();
	await expect(apiKey({ HOME })).rejects.toThrow('No Brave Search API key is set');
	await Bun.write(join(HOME,'.config/brave-search/api-key'),'home');
	await Bun.write(join(XDG_CONFIG_HOME,'brave-search/api-key'),'xdg');
	expect(await apiKey({ HOME })).toBe('home');
	expect(await apiKey({ HOME, XDG_CONFIG_HOME })).toBe('xdg');
	expect(await apiKey({ HOME, BRAVE_API_KEY:'legacy' })).toBe('legacy');
	expect(await apiKey({ BRAVE_SEARCH_API_KEY:'primary', BRAVE_API_KEY:'legacy' })).toBe('primary');
});
function mock(handler: (req:Request)=>Response) {
	const server = Bun.serve({hostname:'127.0.0.1',port:0,fetch:handler});
	cleanups.push(() => server.stop(true));
	return server.url.href;
}
test('only retries temporary 429s, never quota or redirect', async () => {
	let calls = 0;
	const url = mock(req => {
		expect(req.headers.get('X-Subscription-Token')).toBe('fake');
		return ++calls === 1 ? Response.json({error:{code:'RATE_LIMITED'}},{status:429}) : Response.json(sample);
	});
	const params = parseArgs(['go lang']).params;
	expect(JSON.parse(await requestBrave(params,'fake',join(scratch(),'lock'),url))).toEqual(sample);
	expect(calls).toBe(2);
	for (const [status, code, remaining] of [[429,'QUOTA_LIMITED',''],[429,'RATE_LIMITED','0, 0'],[429,'USAGE_LIMIT_EXCEEDED',''],[429,'UNKNOWN',''],[402,'CREDIT_EXHAUSTED',''],[401,'UNKNOWN',''],[503,'RATE_LIMITED',''],[302,'UNKNOWN','']] as const) {
		calls = 0;
		const failure = mock(() => {
			calls++;
			return Response.json({error:{code, detail:'secret'}},{status,headers:{Location:'/redirect','X-RateLimit-Remaining':remaining}});
		});
		await expect(requestBrave(params,'fake',join(scratch(),'lock'),failure)).rejects.toThrow(new RegExp(`^Brave HTTP ${status}: (?!.*secret)`));
		expect(calls).toBe(1);
	}
});
test('two Bun processes share a one-byte clock', async () => {
	const starts: number[] = [];
	const url = mock(() => { starts.push(Date.now()); return Response.json({}); });
	const lock = join(scratch(),'lock');
	const script = `import {requestBrave} from ${JSON.stringify(import.meta.resolve('../skills/internet-search/scripts/brave.ts'))}; await requestBrave(new URLSearchParams(),'fake',${JSON.stringify(lock)},${JSON.stringify(url)})`;
	const exits = await Promise.all([1,2].map(() => Bun.spawn([process.execPath,'-e',script]).exited));
	expect(exits).toEqual([0,0]);
	expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(1000);
	expect(statSync(lock).size).toBe(1);
});
