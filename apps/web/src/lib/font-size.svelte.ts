import { FONT_SIZES, parseFontSize, type FontSizeKind, type FontSizePreference } from './font-size.js';

class FontSizeChoice {
	preference = $state<FontSizePreference>(null);
	constructor(private kind: FontSizeKind) {
		if (typeof document === 'undefined') return;
		this.apply(parseFontSize(kind, document.documentElement.getAttribute(`data-${kind}-size`)));
		window.addEventListener('storage', event => {
			if (event.key === FONT_SIZES[kind].key || event.key === null) this.apply(parseFontSize(kind, event.newValue));
		});
	}
	private apply(size: FontSizePreference): void {
		this.preference = size;
		const root = document.documentElement;
		root.setAttribute(`data-${this.kind}-size`, size === null ? 'auto' : String(size));
		if (size === null) root.style.removeProperty(`--${this.kind}-size`);
		else root.style.setProperty(`--${this.kind}-size`, `${size}px`);
	}
	set(size: FontSizePreference): void {
		const parsed = parseFontSize(this.kind, size === null ? null : String(size));
		this.apply(parsed);
		try { localStorage.setItem(FONT_SIZES[this.kind].key, parsed === null ? 'auto' : String(parsed)); } catch { /* Keep the in-memory choice. */ }
	}
}
export const codeSize = new FontSizeChoice('code');
export const terminalSize = new FontSizeChoice('terminal');
