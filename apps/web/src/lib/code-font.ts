/** One device-wide choice, shared by code surfaces and the dedicated terminal face. */
export const CODE_FONT_STORAGE_KEY = 'aiki.code-font.v1';
export const CODE_FONT_OPTIONS = [
	{ value: 'iosevka', label: 'Iosevka' },
	{ value: 'jetbrains-mono', label: 'JetBrains Mono' },
	{ value: 'system', label: 'System monospace' },
] as const;
export type CodeFontPreference = typeof CODE_FONT_OPTIONS[number]['value'];

export function parseCodeFont(raw: string | null | undefined): CodeFontPreference {
	return CODE_FONT_OPTIONS.find(option => option.value === raw)?.value ?? 'iosevka';
}

const TERMINAL_SYMBOLS = 'Kemiri Terminal Symbols';
const WIDE_TERMINAL_SYMBOLS = 'Kemiri Terminal Symbols Wide';

function terminalSymbolsFamily(preference: CodeFontPreference): string {
	return preference === 'jetbrains-mono' ? WIDE_TERMINAL_SYMBOLS : TERMINAL_SYMBOLS;
}

export function codeFontFamily(preference: CodeFontPreference, terminal = false): string {
	const fallback = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
	if (preference === 'system') return terminal ? `ui-monospace, SFMono-Regular, Menlo, Consolas, "${TERMINAL_SYMBOLS}", monospace` : fallback;
	const family = preference === 'jetbrains-mono' ? 'JetBrains Mono Variable' : terminal ? 'Iosevka Term' : 'Iosevka';
	return `"${family}", ${terminal ? `"${terminalSymbolsFamily(preference)}", ` : ''}${fallback}`;
}

/** Wait for normal and bold cells before measuring a newly selected face. */
export async function loadCodeFont(preference: CodeFontPreference, size: number, terminal = false): Promise<void> {
	const family = codeFontFamily(preference, terminal);
	const faces = [400, 700].map(weight => document.fonts.load(`${weight} ${size}px ${family}`).catch(() => undefined));
	// The symbols face has no ASCII. A test glyph forces its local file to load
	// before xterm measures cells and caches the atlas, including in bold output.
	if (terminal) faces.push(document.fonts.load(`400 ${size}px "${terminalSymbolsFamily(preference)}"`, '\uf07b').catch(() => undefined));
	await Promise.all(faces);
}
