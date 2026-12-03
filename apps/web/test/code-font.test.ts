import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { CODE_FONT_OPTIONS, CODE_FONT_STORAGE_KEY, codeFontFamily, parseCodeFont } from '../src/lib/code-font.ts';
import { artifactPageDocument, ARTIFACT_CSP } from '../src/lib/artifact-page.ts';
import { SECTION_VIEW_CSP, sectionViewDocument } from '../src/lib/report-section-view.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('code font options default to Iosevka, including missing or invalid storage', () => {
	expect(parseCodeFont(null)).toBe('iosevka');
	expect(parseCodeFont('unknown')).toBe('iosevka');
	for (const option of CODE_FONT_OPTIONS) expect(parseCodeFont(option.value)).toBe(option.value);
	expect(codeFontFamily('iosevka')).toStartWith('"Iosevka",');
	expect(codeFontFamily('iosevka', true)).toStartWith('"Iosevka Term",');
	for (const preference of ['jetbrains-mono', 'system'] as const) {
		expect(codeFontFamily(preference, true)).toBe(codeFontFamily(preference));
	}
});

test('first-paint IDs, font stacks and terminal mappings agree with the device preference', () => {
	const html = read('src/app.html');
	expect(html).toContain(`localStorage.getItem('${CODE_FONT_STORAGE_KEY}')`);
	expect(html).toContain(`[${CODE_FONT_OPTIONS.map(option => `'${option.value}'`).join(', ')}]`);
	const css = read('src/lib/themes/base.css');
	for (const option of CODE_FONT_OPTIONS) {
		expect(css).toContain(`--font-mono: ${codeFontFamily(option.value)};`);
	}
	expect(css).toContain(`--font-terminal: ${codeFontFamily('iosevka', true)};`);
});

test('artifact and report frames use bundled data fonts without granting the app origin', () => {
	const fontCss = '@font-face{font-family:Iosevka;src:url(data:font/woff2;base64,AA==)}';
	const theme = { mode: 'dark' as const, tokens: { 'font-mono': codeFontFamily('iosevka') }, fontCss };
	for (const document of [artifactPageDocument('<pre>code</pre>', theme, true), sectionViewDocument({ styles: '', body: '<pre>code</pre>' }, theme)]) {
		expect(document).toContain(fontCss);
		expect(document).toContain(`--font-mono:${codeFontFamily('iosevka')}`);
		expect(document).toContain('font-family:var(--font-mono,monospace)');
	}
	expect(ARTIFACT_CSP).toContain('font-src data:');
	expect(SECTION_VIEW_CSP).toContain('font-src data:;');
});
