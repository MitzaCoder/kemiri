import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { compile, compileModule } from 'svelte/compiler';
import { renderChromiumDocument } from './support/chromium';

type Selection = { text: string; selected: string; copied: string; breaks: number };
let directory: string;
let result: {
	orderedList: number[];
	quoteCard: boolean;
	layout: { width: number; scrollWidth: number; listScrolls: boolean; rawPreScrolls: boolean }[];
	stayedMountedWhileOpen: boolean;
	stayedMountedAfterClosing: boolean;
	keptScrollAndFocus: boolean;
	wrappedFits: boolean;
	copied: string[];
	expectedCopy: string[];
	selection: Record<'inline' | 'link' | 'quote' | 'step', Selection>;
	inlineCopyCount: number;
	inlineValue: string;
	url: string;
	stepText: string;
	quoteCode: string;
	shortPatchWraps: boolean;
	scrollingPatchKeepsDiffView: boolean;
	partialQuote: { lang: string; code: string; closed: boolean };
	safeSlot: boolean;
	safeWbr: boolean;
};

beforeAll(async () => {
	directory = await mkdtemp(join(tmpdir(), 'kemiri-nested-code-'));
	const root = resolve(import.meta.dir, '..');
	const transpiler = new Bun.Transpiler({ loader: 'ts' });
	const bundle = await Bun.build({
		entrypoints: [join(root, 'test/fixtures/nested-code.svelte.ts')], target: 'browser', tsconfig: join(root, 'tsconfig.json'),
		plugins: [{ name: 'nested-code-test', setup(build) {
			// Use the real code card without pulling in unrelated app routing.
			build.onResolve({ filter: /^#lib\/code\/files-navigation\.svelte\.js$/ }, () => ({ path: 'file-navigation', namespace: 'stub' }));
			build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const useFilesNavigation = () => undefined;', loader: 'js' }));
			build.onLoad({ filter: /\.svelte$/ }, async ({ path: filename }) => {
				// Use a native button for the report control, without bundling the UI kit's class merger.
				const source = filename.endsWith('/ui/button/button.svelte')
					? `<script module>export const buttonVariants = () => '';</script><script>let {children, variant, ...props} = $props();</script><button {...props}>{@render children?.()}</button>`
					: await Bun.file(filename).text();
				return { contents: compile(source, { filename, generate: 'client', css: 'injected' }).js.code, loader: 'js' };
			});
			build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path: filename }) => ({
				contents: compileModule(transpiler.transformSync(await Bun.file(filename).text()), { filename, generate: 'client' }).js.code,
				loader: 'js',
			}));
		} }],
	});
	const html = join(directory, 'index.html');
	const css = await Bun.file(join(root, 'src/lib/styles/markdown.css')).text();
	const script = (await bundle.outputs[0]!.text()).replaceAll('</script', '<\\/script');
	await Bun.write(html, `<style>${css} main {width:358px; overflow-x:hidden} ol {margin:0}</style><main></main>
		<script>addEventListener('error', e => document.body.appendChild(document.createElement('output')).textContent = e.message)</script>
		<script type="module">${script}</script>`);
	const dom = await renderChromiumDocument(html, join(directory, 'profile'));
	const encoded = dom.match(/<pre id="result">([A-Za-z0-9+/=]+)<\/pre>/)?.[1];
	if (!encoded) throw new Error('Nested code fixture did not render: ' + (dom.match(/<output>(.+)<\/output>/s)?.[1] ?? dom.slice(-600)));
	result = JSON.parse(Buffer.from(encoded, 'base64').toString());
}, 120_000);

afterAll(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

test('numbered lists and quotes contain the same code cards as top-level fences', () => {
	expect(result.orderedList).toEqual([7, 2]);
	expect(result.quoteCard).toBe(true);
	for (const width of [358, 792]) {
		expect(result.layout).toContainEqual({ width, scrollWidth: width, listScrolls: true, rawPreScrolls: true });
	}
});

test('streamed nested cards keep their scroller and focused control and copy the exact code when wrapped', () => {
	expect(result.stayedMountedWhileOpen).toBe(true);
	expect(result.stayedMountedAfterClosing).toBe(true);
	expect(result.keptScrollAndFocus).toBe(true);
	expect(result.wrappedFits).toBe(true);
	expect(result.copied).toEqual(result.expectedCopy);
});

test('partial quote fences keep literal shorter delimiters, ref names and spaces', () => {
	expect(result.partialQuote).toEqual({ lang: 'text', code: '```\nEX-7  \n````still code', closed: false });
});

test('raw HTML cannot claim a generated code slot and DOMPurify preserves explicit break marks', () => {
	expect(result.safeSlot).toBe(true);
	expect(result.safeWbr).toBe(true);
});

test('short patches also wrap by default and keep the numbered diff view when set to scroll', () => {
	expect(result.shortPatchWraps).toBe(true);
	expect(result.scrollingPatchKeepsDiffView).toBe(true);
});

test('text-free breaks preserve inline code, the whole URL and exact selection copying in code and report steps', () => {
	expect(result.inlineCopyCount).toBe(1);
	for (const [part, source] of [
		['inline', result.inlineValue], ['link', result.url], ['quote', result.quoteCode], ['step', result.stepText],
	] as const) {
		const { text, selected, copied, breaks } = result.selection[part];
		expect(text).toBe(source);
		if (part === 'inline' || part === 'link') expect(selected).toBe(source);
		expect(copied).toBe(source);
		expect(breaks).toBeGreaterThan(0);
	}
});
