export const FONT_SIZES = {
	code: { key: 'aiki.code-size.v1', min: 10, max: 20 },
	terminal: { key: 'aiki.terminal-size.v1', min: 9, max: 22 }
} as const;
export type FontSizeKind = keyof typeof FONT_SIZES;
export type FontSizePreference = number | null;

/** null (stored as auto) preserves each surface's original size. */
export function parseFontSize(kind: FontSizeKind, stored: string | null): FontSizePreference {
	if (stored === null || !/^-?\d+$/.test(stored)) return null;
	const { min, max } = FONT_SIZES[kind];
	return Math.min(max, Math.max(min, Number(stored)));
}
