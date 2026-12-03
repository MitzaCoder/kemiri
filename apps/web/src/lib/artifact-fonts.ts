import jetBrainsCss from '@fontsource-variable/jetbrains-mono/index.css?inline';
import type { CodeFontPreference } from './code-font.ts';

/** The opaque frame cannot access the app's origin, so carry only trusted local font faces as data URLs. */
export async function loadArtifactFontCss(preference: CodeFontPreference): Promise<string> {
	if (preference === 'system') return '';
	let css = jetBrainsCss;
	if (preference === 'iosevka') {
		const response = await fetch('/fonts/iosevka/fonts.css');
		if (!response.ok) throw new Error('Code font stylesheet unavailable');
		css = (await response.text()).match(/@font-face\s*\{[^}]*font-family: "Iosevka";[^}]*\}/g)?.join('\n') ?? '';
	}
	const sources = [...css.matchAll(/url\(["']?([^"')]+)["']?\)/g)];
	const embedded = await Promise.all(sources.map(async ([source, url]) => {
		if (url!.startsWith('data:')) return [source, source] as const;
		const response = await fetch(url!);
		if (!response.ok) throw new Error('Code font unavailable');
		const blob = await response.blob();
		const dataUrl = await new Promise<string>((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(String(reader.result));
			reader.onerror = reject;
			reader.readAsDataURL(blob);
		});
		return [source, `url("${dataUrl}")`] as const;
	}));
	for (const [source, dataUrl] of embedded) css = css.replaceAll(source, dataUrl);
	return css;
}
