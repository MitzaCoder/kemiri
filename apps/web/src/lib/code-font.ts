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

export function codeFontFamily(preference: CodeFontPreference, terminal = false): string {
	const fallback = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
	if (preference === 'system') return fallback;
	const family = preference === 'jetbrains-mono' ? 'JetBrains Mono Variable' : terminal ? 'Iosevka Term' : 'Iosevka';
	return `"${family}", ${fallback}`;
}

/** Wait for normal and bold cells before measuring a newly selected face. */
export async function loadCodeFont(preference: CodeFontPreference, size: number, terminal = false): Promise<void> {
	const family = codeFontFamily(preference, terminal);
	await Promise.all([400, 700].map(weight => document.fonts.load(`${weight} ${size}px ${family}`).catch(() => undefined)));
}
