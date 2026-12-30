import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pageText, readPageSummary } from '../src/artifact-page-summary.ts';

test('the description tag comes first', () => {
	expect(pageText('<meta name="Description" content="A &quot;short&quot; story about bees. It has a second sentence."><h1>Bees</h1><p>Bees make honey all summer long.</p>').description)
		.toBe('A "short" story about bees.');
});

test('the first real paragraph under the title comes next, as plain text', () => {
	const page = pageText(`<title>Tab</title><nav><p>Home, garden, kitchen and other places</p></nav><p>A study made for the gardening club</p>
		<h1>A &amp; <em>B</em></h1><p>30 December</p><div hidden><p>Nobody can see this paragraph here</p></div>
		<p>Plants <b>grow</b>&nbsp;best\u202e in<br>spring<script>steal()</script> &lt;b&gt; light. And more.<div>Not this</div>
		<h2>Soil<style>x{}</style></h2><h3>Water</h3><h2></h2><h2>Sun</h2><h2>Wind</h2>`);
	expect(page).toEqual({ paragraph: 'Plants grow best in spring <b> light.', headings: ['Soil', 'Water', 'Sun'] });
});

test('text is bounded, and unusual pages are fine', () => {
	const page = pageText(`<h1>${'title '.repeat(100)}</h1><p>${'word '.repeat(5000)}`);
	expect(page.paragraph!.length).toBeLessThanOrEqual(200);
	expect(page.paragraph).toEndWith('word…');
	expect(page.headings[0]!.length).toBeLessThanOrEqual(80);
	expect(pageText('')).toEqual({ headings: [] });
	expect(pageText('<p>First words that nobody closed<p>Second words')).toEqual({ paragraph: 'First words that nobody closed', headings: [] });
	expect(pageText('<h1>Only this<h2>')).toEqual({ headings: ['Only this'] });
});

test('the note is the last choice, is never stored, and the file can be rebuilt', async () => {
	const root = await mkdtemp(join(tmpdir(), 'page-summary-'));
	try {
		const source = join(root, 'page.html');
		await Bun.write(source, '<h1>Drawn by a script</h1>');
		const first = await readPageSummary(source, '**Three** ways to [water](https://example.com) a garden. More.');
		expect(first).toEqual({ sentence: 'Three ways to water a garden.', headings: ['Drawn by a script'] });
		expect((await readPageSummary(source, 'Another note about the same garden')).sentence).toBe('Another note about the same garden');
		expect(await readPageSummary(source)).toEqual({ headings: ['Drawn by a script'] });
		await Bun.write(join(root, '.kemiri-page-summary-v1.json'), '{broken');
		expect(await readPageSummary(source)).toEqual({ headings: ['Drawn by a script'] });
		expect(await readPageSummary(join(root, 'missing', 'page.html'))).toEqual({ headings: [] });
	} finally { await rm(root, { recursive: true, force: true }); }
});
