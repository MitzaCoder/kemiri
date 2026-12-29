import { expect, test } from 'bun:test';
import type { BrowserStatus, BrowserTab } from '@kemiri/protocol';
import { visibleSidebarTabs } from '../src/lib/sidebar.js';
import { panelTabLayouts } from '../src/lib/panel-tabs.js';
import { AgeMeter, SAME_USER_LIMIT, SITE_RULE_LABELS, browserCallDetails, browserTabOffered, isBrowserTool, liveTabs, narration, pictureAge, pillFor, ringFor, rolesLabel, tabName, tabsOfProject } from '../src/lib/shared-browser.js';

const tab = (patch: Partial<BrowserTab> = {}): BrowserTab => ({
	tabId: 1, projectId: 'p', taskId: 'T12', label: 'File the invoice', url: 'https://tessera.example/billing', host: 'tessera.example', title: 'Billing',
	driver: 'agent', steps: [], loaded: true, createdAt: '2026-12-18T10:00:00Z', updatedAt: '2026-12-18T10:00:00Z', ...patch
});
const status = (patch: Partial<BrowserStatus> = {}): BrowserStatus => ({
	enabled: true, available: true, running: true, projects: [], tabs: [], sites: [], capabilities: { input: false }, limits: { pictureWindow: 3, windowBytes: 524288 }, ...patch
});

test('the pill says who is driving, in plain words', () => {
	const steps = [{ text: 'Opened tessera.example', state: 'done' as const, at: 'a' }, { text: 'Looking at the page', state: 'now' as const, at: 'b' }];
	expect(pillFor(tab({ steps }))).toEqual({ kind: 'work', title: 'Agent is working', detail: 'Looking at the page', orb: 'live' });
	expect(pillFor(tab({ driver: 'idle', steps: steps.slice(0, 1) }))).toMatchObject({ kind: 'idle', title: 'Agent is idle', detail: 'Opened tessera.example' });
	expect(pillFor(tab({ driver: 'stopped' }))).toMatchObject({ kind: 'stopped', title: 'You stopped the agent' });
	expect(pillFor(tab({ driver: 'waiting', ask: { questionId: 'Q3', host: 'tessera.example', options: [] } }))).toMatchObject({ kind: 'ask', title: 'Allow tessera.example?', orb: 'wait' });
	expect(pillFor(tab({ driver: 'waiting' })).title).toBe('The agent needs you');
	expect(narration({ steps: [] })).toBeUndefined();
	expect(narration({ steps })).toBe('Looking at the page');
});

test('a moving ring while an agent drives, amber when it needs the owner, none otherwise', () => {
	expect(ringFor({ driver: 'agent' })).toBe('agent');
	expect(ringFor({ driver: 'waiting' })).toBe('wait');
	expect(ringFor({ driver: 'idle' })).toBe('none');
	expect(ringFor({ driver: 'stopped' })).toBe('stopped');
});

test('the Browser tab is offered only when the backend has it and the owner turned it on, and sits with the working tabs', () => {
	const supports = (feature: string) => feature === 'board' || feature === 'shared-browser';
	expect(visibleSidebarTabs(supports, { browser: false })).toEqual(['board']);
	expect(visibleSidebarTabs(supports, { browser: true })).toEqual(['board', 'browser']);
	// An older backend does not have the feature: the option alone offers nothing.
	expect(visibleSidebarTabs(feature => feature === 'board', { browser: true })).toEqual(['board']);
	expect(browserTabOffered(undefined)).toBe(false);
	expect(browserTabOffered(status({ enabled: false }))).toBe(false);
	expect(browserTabOffered(status())).toBe(true);
	expect(panelTabLayouts(['board', 'answers', 'background', 'browser', 'info'])[0]!.visible).toContain('browser');
});

test('tabs are listed per project and the live ones are counted for the header dot', () => {
	const tabs = [tab(), tab({ tabId: 2, projectId: 'other' }), tab({ tabId: 3, driver: 'waiting' }), tab({ tabId: 4, driver: 'idle' }), tab({ tabId: 5, loaded: false })];
	expect(tabsOfProject(status({ tabs }), 'p').map(entry => entry.tabId)).toEqual([1, 3, 4, 5]);
	expect(liveTabs(tabsOfProject(status({ tabs }), 'p'))).toBe(2);
	expect(tabName(tab())).toBe('tessera.example');
	expect(tabName(tab({ host: '', title: '' }))).toBe('New tab');
});

test('a tool call card reads the tab and the step from the details the tool left', () => {
	expect(browserCallDetails({ details: { tabId: 4, step: 'Clicked Download PDF', host: 'tessera.example' } })).toEqual({ tabId: 4, step: 'Clicked Download PDF', host: 'tessera.example' });
	expect(browserCallDetails({ details: 'nonsense' })).toEqual({});
	expect(browserCallDetails({})).toEqual({});
	expect(isBrowserTool('browser_click')).toBe(true);
	expect(isBrowserTool('bash')).toBe(false);
});

test('the rules and the same-user limit are said plainly', () => {
	expect(SITE_RULE_LABELS).toEqual({ never: 'Never', ask: 'Ask first', always: 'Always' });
	expect(SAME_USER_LIMIT).toContain('same computer user');
	expect(SAME_USER_LIMIT).toContain('cannot stop an agent that deliberately reads');
	expect(rolesLabel(['workers', 'coordinator'])).toBe('Workers, Coordinator');
	expect(rolesLabel([])).toBe('No agents');
});

test('the picture age meter drops ages that clock differences make meaningless', () => {
	expect(pictureAge(1000, 1040)).toBe(40);
	expect(pictureAge(1000, 900)).toBeUndefined();
	expect(pictureAge(0, 120_000)).toBeUndefined();
	const meter = new AgeMeter(4);
	for (const age of [10, 20, 30, 40, 50, undefined]) meter.add(age);
	expect(meter.summary()).toEqual({ count: 4, median: 40, p95: 50 });
	expect(new AgeMeter().summary()).toEqual({ count: 0 });
});

import { BrowserClicks } from '../src/lib/browser-input.js';
import { BrowserPictures } from '../src/lib/browser-pictures.js';
import type { BrowserWatch, BrowserWatchOptions } from '@kemiri/client';

test('pointer presses count to three and reset on distance, button or time', () => {
	const clicks = new BrowserClicks();
	const press = (timeStamp: number, clientX = 0, button = 0) => clicks.press({ clientX, clientY: 0, button, timeStamp });
	expect([press(1), press(50, 1), press(150), press(200)]).toEqual([1, 2, 3, 1]);
	expect([press(900), press(950, 10), press(990, 10, 2)]).toEqual([1, 1, 1]);
});

test('chat and panel share a picture, including a still frame, until the last view leaves', async () => {
	let starts = 0, stops = 0, panel = 0, card = 0;
	let send!: BrowserWatchOptions['onPicture'];
	const pictures = new BrowserPictures({ watchBrowserTab(_, options) {
		starts++;
		send = options.onPicture;
		return { onState() {}, stop() { stops++; } } as unknown as BrowserWatch;
	} });
	const frame = { tabId: 1, seq: 1, width: 10, height: 10, jpeg: new Uint8Array(), capturedAt: 0 };
	const first = pictures.join(1, () => { panel++; });
	await send(frame);
	const second = pictures.join(1, () => { card++; });
	await send(frame);
	second.leave();
	await send(frame);
	expect([starts, stops, panel, card]).toEqual([1, 0, 3, 2]);
	first.leave();
	expect(stops).toBe(1);
});

import { webAddress } from '../src/lib/browser-navigation.js';
import { browserShortcut } from '../src/lib/browser-input.js';

test('address entry has no search fallback, credentials or non-web schemes', () => {
	expect(webAddress('  studio.example:443/a?b ')?.href).toBe('https://studio.example/a?b');
	expect(webAddress('http://studio.example:8080/')?.host).toBe('studio.example:8080');
	expect(webAddress('https://例.example')?.hostname).toStartWith('xn--');
	for (const text of ['javascript:alert(0)', 'file:///a', 'https://a@b.example', 'not an address', '']) expect(webAddress(text)).toBeUndefined();
});

test('page shortcuts are distinct from editing, composition and window accelerators', () => {
	const ctrl = { key:'r', code:'KeyR', keyCode:82, ctrlKey:true, metaKey:false, altKey:false, shiftKey:false, isComposing:false };
	expect(browserShortcut(ctrl)).toBe('reload');
	expect(browserShortcut({...ctrl,key:'L'})).toBe('address');
	expect(browserShortcut({...ctrl,key:'w'})).toBe('local');
	expect(browserShortcut({...ctrl,key:'z'})).toBeUndefined();
	expect(browserShortcut({...ctrl,key:'ă',altKey:true})).toBeUndefined();
	expect(browserShortcut({...ctrl,isComposing:true})).toBeUndefined();
});

test('a joining view never reuses a picture across target and privacy changes', async () => {
	let send!: BrowserWatchOptions['onPicture'];
	let state!: Parameters<BrowserWatch['onState']>[0];
	const pictures = new BrowserPictures({ watchBrowserTab(_, options) {
		send = options.onPicture;
		return { onState(listener:typeof state) { state = listener; }, stop() {} } as unknown as BrowserWatch;
	} });
	const first = pictures.join(1, () => {});
	for (const phase of ['starting','private'] as const) {
		await send({ tabId:1, seq:1, width:10, height:10, capturedAt:0, jpeg:new Uint8Array() });
		state({status:'watching',stream:{ type:'browser.watch.state', tabId:1, pageId:2, revision:1, firstSeq:2, state:phase }});
		let shown = false;
		const second = pictures.join(1, () => { shown = true; });
		expect(shown).toBe(false);
		second.leave();
	}
	first.leave();
});
