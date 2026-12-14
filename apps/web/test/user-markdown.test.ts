import { beforeAll, afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { renderChromiumDocument } from './support/chromium';

// Exercise the actual DOMPurify path in a browser rather than mocking its sanitiser in Bun's DOM-less runtime.
let directory: string;
let rendered: Record<string, { html: string; text: string; breaks: number; code?: string }>;
let cacheMetrics: {
	sanitizeBeforeTailStream: number;
	sanitizeDuringTailStream: number;
	sanitizeOnFinishedRecheck: number;
	sanitizeOnRepeatedTail: number;
	sanitizeAfterLruEviction: { evictedOldest: boolean; keptRecent: boolean };
};
beforeAll(async () => {
	directory = await mkdtemp(join(tmpdir(), 'harness-user-markdown-'));
	const entry = join(directory, 'render.ts');
	await Bun.write(entry, `
		import DOMPurify from ${JSON.stringify(Bun.resolveSync('dompurify', resolve(import.meta.dir, '..')))};
		import { renderCodeLinks } from ${JSON.stringify(resolve(import.meta.dir, '../src/lib/markdown/code-links.ts'))};
		import { toBlocks } from ${JSON.stringify(resolve(import.meta.dir, '../src/lib/markdown/parse.ts'))};
		import { linkTaskMentions } from ${JSON.stringify(resolve(import.meta.dir, '../src/lib/task-chat.ts'))};
		import { linkRefMentions } from ${JSON.stringify(resolve(import.meta.dir, '../src/lib/refs.ts'))};
		const samples = {
			format: ['# Heading\\n\\n- **bold** and *italic*\\n- \`code\` and [link](https://example.com)\\n\\n| A | B |\\n|---|---|\\n| x | y |', true],
			board: ['**Release plan**\\n\\n- **Validate:** run \`bun test\`\\n  - Phone\\n  - Keyboard\\n\\n1. Build\\n2. Read [guide](https://example.com/guide)\\n\\n<b>literal</b>', true],
			user: ['one\\ntwo\\nthree', true],
			assistant: ['one\\ntwo\\nthree', false],
			html: ['<img src=x onerror=alert(1)>\\n<script>alert(1)</script>\\n\\n[bad](javascript:alert(1))', true],
			literal: ['hello <b>world</b>', true],
			tasks: [linkRefMentions(linkTaskMentions('**T12** and EX-7; \`T12\`', {title: id => id === 'T12' ? 'Task twelve' : undefined}), {jiraSite:'https://example.atlassian.net',jiraProjects:['EX'],githubRepos:[]}), true],
			codeLink: ['[Pinned source](kemiri:code/src/oven.ts?at=deadbeef#L8-L12) and [bad](kemiri:code/../secret#L1)', true],
			references: ['Read src/oven.ts:8-12 and with commit \`src/oven.ts:8-12@deadbeef\`. [named](kemiri:code/src/oven.ts#L4-L6) and [external](https://example.test/a.ts:3).', true],
			fence: ['', true]
		};
		// Build the fence separately to keep this test's template literal readable.
		samples.fence = [String.fromCharCode(96).repeat(3) + 'ts\\nconst x = 1;\\n' + String.fromCharCode(96).repeat(3), true];
		const results = {};
		const detailSource = '**T12**, T13, \`T12\`, [here](?task=T12), [T12](https://example.com) and T123.';
		samples.detail = [detailSource, true, 'T12'];
		samples.otherDetail = [detailSource, true, 'T13'];
		samples.chat = [detailSource, true];
		for (const [name, [source, user, openTaskId]] of Object.entries(samples)) {
			const blocks = toBlocks(source, false, user, name === 'chat' || openTaskId ? id => ['T12', 'T13'].includes(id) ? id : undefined : undefined, openTaskId);
			const el = document.createElement('div');
			const html = blocks.filter(b => b.kind === 'html').map(b => b.html).join('');
			el.innerHTML = name === 'references' ? renderCodeLinks(html, ref => '/project?file=' + encodeURIComponent(ref.path) + '&line=' + ref.line + (ref.endLine ? '-' + ref.endLine : '') + (ref.commit ? '&at=' + ref.commit : '')) : html;
			results[name] = {html:el.innerHTML,text:el.textContent,breaks:el.querySelectorAll('br').length,code:blocks.find(b => b.kind === 'code')?.code};
		}
		// Measure cache retention across a long streaming reply (> CACHE_LIMIT tokens) and LRU eviction.
		let sanitizeCalls = 0;
		const origSanitize = DOMPurify.sanitize.bind(DOMPurify);
		DOMPurify.sanitize = (...args: Parameters<typeof DOMPurify.sanitize>) => {
			sanitizeCalls += 1;
			return origSanitize(...args);
		};
		const finished = Array.from({ length: 20 }, (_, i) => 'Finished paragraph **' + i + '** with \`tok_' + i + '\`.').join('\\n\\n') + '\\n\\n';
		toBlocks(finished + 'Start', true, false);
		const sanitizeBeforeTailStream = sanitizeCalls;
		let tail = 'Start';
		for (let i = 1; i <= 2100; i += 1) {
			tail += ' w' + i;
			toBlocks(finished + tail, true, false);
		}
		const sanitizeDuringTailStream = sanitizeCalls - sanitizeBeforeTailStream;
		const beforeRepeatedTail = sanitizeCalls;
		toBlocks(finished + tail, true, false);
		const sanitizeOnRepeatedTail = sanitizeCalls - beforeRepeatedTail;
		const beforeFinishedRecheck = sanitizeCalls;
		toBlocks(finished.trimEnd(), false, false);
		const sanitizeOnFinishedRecheck = sanitizeCalls - beforeFinishedRecheck;

		// Fill > 2000 distinct finished blocks, touching the first block again so it stays MRU while the second is evicted.
		toBlocks('lru-oldest-kept', false, false);
		toBlocks('lru-evict-me', false, false);
		for (let i = 0; i < 1998; i += 1) toBlocks('lru-filler-' + i, false, false);
		toBlocks('lru-oldest-kept', false, false); // Refresh recency
		for (let i = 0; i < 50; i += 1) toBlocks('lru-extra-' + i, false, false);
		const beforeKept = sanitizeCalls;
		toBlocks('lru-oldest-kept', false, false);
		const keptRecent = sanitizeCalls === beforeKept;
		const beforeEvicted = sanitizeCalls;
		toBlocks('lru-evict-me', false, false);
		const evictedOldest = sanitizeCalls > beforeEvicted;

		const cacheMetrics = {
			sanitizeBeforeTailStream,
			sanitizeDuringTailStream,
			sanitizeOnFinishedRecheck,
			sanitizeOnRepeatedTail,
			sanitizeAfterLruEviction: { evictedOldest, keptRecent },
		};
		document.body.innerHTML = '<pre id="results">' + btoa(JSON.stringify({ results, cacheMetrics })) + '</pre>';
	`);
	const bundle = await Bun.build({ entrypoints: [entry], target: 'browser' });
	if (!bundle.success) throw new Error(bundle.logs.join('\n'));
	const html = join(directory, 'render.html');
	await Bun.write(html, `<body><script type="module">${(await bundle.outputs[0]!.text()).replaceAll('</script', '<\\/script')}</script></body>`);
	const output = await renderChromiumDocument(html, join(directory, 'profile'));
	const encoded = [...output.matchAll(/<pre id="results">([A-Za-z0-9+/=]+)<\/pre>/g)].at(-1)?.[1];
	if (!encoded) throw new Error(`No browser results: ${output}`);
	const parsed = JSON.parse(Buffer.from(encoded, 'base64').toString());
	rendered = parsed.results;
	cacheMetrics = parsed.cacheMetrics;
}, 120_000);
afterAll(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

describe('user Markdown through the shared renderer', () => {
	test('renders formatting, lists, links, inline code, tables and shared fenced blocks', () => {
		for (const tag of ['h1', 'ul', 'strong', 'em', 'code', 'a', 'table']) expect(rendered.format!.html).toContain(`<${tag}`);
		expect(rendered.fence!.code).toBe('const x = 1;');
	});
	test('renders compact board prose without interpreting agent HTML', () => {
		const board = rendered.board!;
		for (const tag of ['strong', 'ul', 'ol', 'code', 'a']) expect(board.html).toContain(`<${tag}`);
		expect(board.html).toMatch(/<ul>[\s\S]*<ul>/);
		expect(board.html).toContain('rel="noopener noreferrer"');
		expect(board.text).toContain('<b>literal</b>');
		expect(board.html).not.toContain('<b>');
	});
	test('keeps single chat newlines without changing the assistant or its cache', () => {
		expect(rendered.user!.breaks).toBe(2);
		expect(rendered.assistant!.breaks).toBe(0);
	});
	test('never interprets user HTML, or permits executable links', () => {
		expect(rendered.html!.html).not.toMatch(/<(img|script)|onerror="|href="javascript:/);
		expect(rendered.literal!.text).toContain('<b>world</b>');
	});
	test('self-reference chips are scoped to the open task and do not leak through the cache', () => {
		const detail = rendered.detail!;
		expect(detail.html.match(/aria-label="this task, T12"[^>]*tabindex="0">this task/g)).toHaveLength(3);
		expect(detail.html).not.toContain('href="?task=T12"');
		expect(detail.html).toContain('href="?task=T13"');
		expect(detail.html).toContain('href="https://example.com"');
		expect(detail.text).toContain('T123');
		expect(rendered.otherDetail!.html).toContain('aria-label="this task, T13"');
		expect(rendered.otherDetail!.html).toContain('href="?task=T12"');
		expect(rendered.chat!.html).not.toContain('this task');
	});
	test('code links are inert until the project renderer attaches a navigation target', () => {
		expect(rendered.codeLink!.html).toContain('data-code-href="kemiri:code/src/oven.ts?at=deadbeef#L8-L12"');
		expect(rendered.codeLink!.html).not.toContain('href="kemiri:code/../secret');
		expect(rendered.codeLink!.html).not.toMatch(/\shref="kemiri:/);
	});
	test('renders range links in prose, inline code and named links without rewriting existing external anchors', () => {
		expect(rendered.references!.html.match(/data-checkout-reference=/g)).toHaveLength(3);
		expect(rendered.references!.html).toContain('line=8-12&amp;at=deadbeef');
		expect(rendered.references!.html).toContain('line=4-6');
		expect(rendered.references!.html).toContain('href="https://example.test/a.ts:3"');
	});
	test('keeps task chips and project reference links out of code', () => {
		expect(rendered.tasks!.html).toContain('href="?task=T12"');
		expect(rendered.tasks!.html).toContain('href="https://example.atlassian.net/browse/EX-7"');
		expect(rendered.tasks!.html).toContain('<code>T12</code>');
	});
	test('streaming past 2000 partial tokens does not wipe cached finished blocks and evicts LRU only', () => {
		expect(cacheMetrics.sanitizeDuringTailStream).toBe(2100);
		expect(cacheMetrics.sanitizeOnRepeatedTail).toBe(0);
		expect(cacheMetrics.sanitizeOnFinishedRecheck).toBe(0);
		expect(cacheMetrics.sanitizeAfterLruEviction).toEqual({ evictedOldest: true, keptRecent: true });
	});
});
