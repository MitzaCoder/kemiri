import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../src/lib/components/ProjectChat.svelte", import.meta.url), "utf8");
const tabs = readFileSync(new URL("../src/lib/components/ProjectPanelTabs.svelte", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/lib/themes/base.css", import.meta.url), "utf8");
const jarvis = readFileSync(new URL("../src/lib/themes/jarvis.css", import.meta.url), "utf8");
function contrast(a: string, b: string): number {
	const luminance = (hex: string) => {
		const channels = hex.slice(1).match(/../g)!.map(channel => {
			const value = Number.parseInt(channel, 16) / 255;
			return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
		});
		return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
	};
	const x = luminance(a), y = luminance(b);
	return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function pair(selector: string, property: string): string[] {
	const start = css.indexOf(selector);
	expect(start).toBeGreaterThanOrEqual(0);
	const rule = css.slice(start, css.indexOf("}", start));
	return rule.match(new RegExp(`${property}: light-dark\\((#[a-f0-9]+), (#[a-f0-9]+)\\)`))!.slice(1);
}

test("selected and unselected tab text meet AA in both Jarvis modes", () => {
	const backgrounds = [...jarvis.matchAll(/--tone-bg: (#[a-f0-9]+);/g)].map(match => match[1]!);
	for (const tone of ['fg', 'fg-muted']) {
		const foregrounds = [...jarvis.matchAll(new RegExp(`--tone-${tone}: (#[a-f0-9]+);`, 'g'))].map(match => match[1]!);
		expect(foregrounds).toHaveLength(2);
		for (let mode = 0; mode < 2; mode++) expect(contrast(foregrounds[mode]!, backgrounds[mode]!)).toBeGreaterThanOrEqual(4.5);
	}
});

test("amber count labels meet AA independently of selected tab", () => {
	const foreground = pair(".task-attention-count {", "color");
	const background = pair(".task-attention-count {", "background");
	for (let mode = 0; mode < 2; mode++) expect(contrast(foreground[mode]!, background[mode]!)).toBeGreaterThanOrEqual(4.5);
});

test("the opener and tabs share attention badges; selection uses text and an underline", () => {
	const opener = source.slice(source.indexOf("{#snippet headerButton"), source.indexOf("{#snippet headerMenuRow"));
	expect(opener).toContain('class="chat-panel-toggle relative"');
	expect(opener).toContain("aria-expanded={sidebarOpen}");
	expect(opener).toContain('class="task-attention-count');
	expect(tabs).toContain('class="task-attention-count"');
	expect(tabs).toContain('role="tablist"');
	expect(tabs).toContain('role="tab"');
	expect(tabs).toContain('aria-selected={selectedTab === tab}');
	expect(tabs).toContain("border-bottom-color: var(--accent-2)");
	expect(tabs).toContain("border-bottom-color: var(--chat-fg)");
	expect(tabs).not.toContain("outline: none");
});
