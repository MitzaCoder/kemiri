import { CODE_FONT_STORAGE_KEY, parseCodeFont, type CodeFontPreference } from './code-font.ts';

class CodeFontChoice {
	preference = $state<CodeFontPreference>('iosevka');

	constructor() {
		if (typeof document === 'undefined') return;
		// app.html applies the stored choice before first paint.
		this.preference = parseCodeFont(document.documentElement.dataset.codeFont);
		window.addEventListener('storage', event => {
			if (event.key === CODE_FONT_STORAGE_KEY) this.apply(parseCodeFont(event.newValue));
		});
	}

	private apply(preference: CodeFontPreference): void {
		this.preference = preference;
		document.documentElement.dataset.codeFont = preference;
	}

	set(preference: CodeFontPreference): void {
		this.apply(preference);
		try { localStorage.setItem(CODE_FONT_STORAGE_KEY, preference); } catch { /* Keep the in-memory choice. */ }
	}
}

export const codeFont = new CodeFontChoice();
