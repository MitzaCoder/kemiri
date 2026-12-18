import type { BrowserSiteRule, BrowserStatus, BrowserTab, McpRole } from '@kemiri/protocol';

/** Words for the owner. Never, Ask first and Always are the rules a site can have. */
export const SITE_RULE_LABELS: Record<BrowserSiteRule, string> = { never: 'Never', ask: 'Ask first', always: 'Always' };
export const SITE_RULES: readonly BrowserSiteRule[] = ['never', 'ask', 'always'];
export const SITE_RULE_HINTS: Record<BrowserSiteRule, string> = {
	never: 'No agent may open this site.',
	ask: 'You decide each time an agent wants to open it.',
	always: 'Agents may open it without asking.'
};
export const BROWSER_ROLE_LABELS: Record<McpRole, string> = { coordinator: 'Coordinator', workers: 'Workers', background: 'Jobs' };
export const BROWSER_ROLES: readonly McpRole[] = ['coordinator', 'workers', 'background'];

/** The limit to say plainly wherever the owner turns the browser on. */
export const SAME_USER_LIMIT =
	"On a default install an agent's shell runs as the same computer user as the browser. Kemiri keeps cookies and page script out of the agent's tools, but it cannot stop an agent that deliberately reads that user's files.";

export type BrowserPillKind = 'work' | 'idle' | 'ask' | 'stopped' | 'mine' | 'other';
export type BrowserPill = { kind: BrowserPillKind; title: string; detail?: string; orb: 'live' | 'idle' | 'wait' | 'stopped' | 'you' };

/** The step the agent is on now, or the last one it finished. */
export function narration(tab: Pick<BrowserTab, 'steps'>): string | undefined {
	const steps = tab.steps;
	return (steps.findLast(step => step.state !== 'done') ?? steps[steps.length - 1])?.text;
}

/**
 * The one pill that says who is driving a tab. `holder` is this client's own name: the pill says "You're in control" when it
 * holds the tab and names the other device when another does.
 */
export function pillFor(tab: Pick<BrowserTab, 'driver' | 'steps' | 'ask' | 'host'> & Partial<Pick<BrowserTab, 'control' | 'held'>>, holder?: string): BrowserPill {
	const detail = narration(tab);
	if (tab.driver === 'owner' && tab.control) {
		if (holder !== undefined && tab.control.holder === holder) return { kind: 'mine', title: "You're in control", detail: tab.held ? 'The agent is waiting for you' : 'The agent is paused', orb: 'you' };
		return { kind: 'other', title: `${tab.control.label} is in control`, detail: tab.held ? 'The agent is waiting' : 'The agent is paused', orb: 'you' };
	}
	switch (tab.driver) {
		case 'waiting':
			return { kind: 'ask', title: tab.ask ? `Allow ${tab.ask.host}?` : 'The agent needs you', ...(detail ? { detail } : {}), orb: 'wait' };
		case 'stopped':
			return { kind: 'stopped', title: 'You stopped the agent', orb: 'stopped' };
		case 'agent':
			return { kind: 'work', title: 'Agent is working', ...(detail ? { detail } : {}), orb: 'live' };
		default:
			return { kind: 'idle', title: 'Agent is idle', ...(detail ? { detail } : {}), orb: 'idle' };
	}
}

/** The ring around the page: moving while an agent drives, amber when it needs the owner, none otherwise. */
export function ringFor(tab: Pick<BrowserTab, 'driver'>): 'agent' | 'wait' | 'stopped' | 'none' {
	return tab.driver === 'agent' ? 'agent' : tab.driver === 'waiting' ? 'wait' : tab.driver === 'stopped' ? 'stopped' : 'none';
}

export function tabsOfProject(status: BrowserStatus | undefined, projectId: string): BrowserTab[] {
	return (status?.tabs ?? []).filter(tab => tab.projectId === projectId);
}

/** Whether this client holds the tab. */
export function heldBy(tab: Pick<BrowserTab, 'control'>, holder: string): boolean {
	return tab.control?.holder === holder;
}

/** Tabs an agent is working in or waiting on, for the dot on the header's globe. */
export function liveTabs(tabs: readonly BrowserTab[]): number {
	return tabs.filter(tab => tab.loaded && (tab.driver === 'agent' || tab.driver === 'waiting')).length;
}

/** Whether the Browser tab is offered: the backend has it and the owner turned it on. */
export function browserTabOffered(status: BrowserStatus | undefined): boolean {
	return status?.enabled === true;
}

/** A tab's title for the strip: the site, or the page title when the site is empty. */
export function tabName(tab: Pick<BrowserTab, 'host' | 'title' | 'label'>): string {
	return tab.host || tab.title || 'New tab';
}

/** What a tool call's card says, from the details the tool left: the last step in plain words. */
export function browserCallDetails(part: { details?: unknown }): { tabId?: number; step?: string; host?: string } {
	const details = part.details as { tabId?: unknown; step?: unknown; host?: unknown } | undefined;
	return {
		...(typeof details?.tabId === 'number' ? { tabId: details.tabId } : {}),
		...(typeof details?.step === 'string' ? { step: details.step } : {}),
		...(typeof details?.host === 'string' ? { host: details.host } : {})
	};
}

export function isBrowserTool(name: string): boolean {
	return name.startsWith('browser_');
}

/** The roles a project's setting names, as a short phrase. */
export function rolesLabel(roles: readonly McpRole[]): string {
	return roles.length ? roles.map(role => BROWSER_ROLE_LABELS[role]).join(', ') : 'No agents';
}

/** A tab's picture age for the built-in meter: ms from capture to drawn. Negative or absurd ages come from clock differences and are dropped. */
export function pictureAge(capturedAt: number, drawnAt: number): number | undefined {
	const age = drawnAt - capturedAt;
	return age >= 0 && age < 60_000 ? age : undefined;
}

/**
 * Tap to picture: from the moment a tap or key leaves for the backend to the first picture drawn that shows its result.
 * "After it" is read from the picture's capture time, so it needs the clocks of the backend and this device to agree;
 * on one machine or one network that holds to a few milliseconds. A tap that changes nothing makes no picture and is dropped.
 */
export class TapTracker {
	readonly meter: AgeMeter;
	readonly #pending: number[] = [];
	constructor(meter = new AgeMeter()) { this.meter = meter; }
	/** An input that should change the page was sent at `at` (ms since the epoch). */
	sent(at = Date.now()): void { this.#pending.push(at); if (this.#pending.length > 20) this.#pending.shift(); }
	/** A picture captured at `capturedAt` was drawn at `drawnAt`. */
	drawn(capturedAt: number, drawnAt = Date.now()): void {
		while (this.#pending.length && drawnAt - this.#pending[0]! > 3_000) this.#pending.shift();
		// This picture shows every input sent before it was captured. The newest of them is the one that waited least, and is
		// what a person feels; the older ones were in the same picture.
		let last = -1;
		for (let index = 0; index < this.#pending.length; index++) if (capturedAt >= this.#pending[index]!) last = index;
		if (last < 0) return;
		this.meter.add(drawnAt - this.#pending[last]!);
		this.#pending.splice(0, last + 1);
	}
}

export class AgeMeter {
	readonly #ages: number[] = [];
	readonly limit: number;
	constructor(limit = 500) { this.limit = limit; }
	add(age: number | undefined): void {
		if (age === undefined) return;
		this.#ages.push(age);
		if (this.#ages.length > this.limit) this.#ages.shift();
	}
	get count(): number { return this.#ages.length; }
	percentile(fraction: number): number | undefined {
		if (!this.#ages.length) return undefined;
		const sorted = [...this.#ages].sort((a, b) => a - b);
		return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))];
	}
	summary(): { count: number; median?: number; p95?: number } {
		const median = this.percentile(0.5);
		const p95 = this.percentile(0.95);
		return { count: this.count, ...(median === undefined ? {} : { median }), ...(p95 === undefined ? {} : { p95 }) };
	}
}
