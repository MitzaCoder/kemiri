/**
 * What this browser stores about projects, and forgetting it once a project is deleted. A stored key names its computer
 * and project, except in the few places listed at the end. Pure over a `Storage`, so tests give it a plain one.
 */
import { DRAFTS_STORAGE_KEY } from './drafts.js';
import { PROJECTS_SEEN_STORAGE_KEY } from './projects.js';
import { LAST_PROJECT_KEY } from './settings-scope.js';
import { VIDEO_STORAGE_KEY } from './video-player.js';
import { TERMINAL_TABS_STORAGE_KEY, parseTabs } from './terminal.js';
import { terminalPrefix } from '@kemiri/protocol';

export type DeviceStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;
type Owner = readonly [backendId: string, projectId: string];
/** True for a project that is gone. It is asked about every project of one computer that this browser stores. */
type Gone = (projectId: string) => boolean;

/** `<prefix>["backend","project",…]`, with anything after the array. */
const JSON_KEYS = ['aiki.task-live-seen.v1:', 'aiki.discussion-overrule:', 'kemiri.code-review.v1:', 'kemiri.quick-open.recent.v1:', 'kemiri.artifact-review.v1:'];
/** `<prefix>backend:project`, with more fields after another colon in some. */
const COLON_KEYS = ['aiki.coordinators.v1:', 'aiki.task-families.v1:', 'aiki.task-search.v1:', 'aiki.answers-search.v1:', 'browser-tab:'];
/** The same pair, escaped as one value. */
const SCOPE_KEYS = ['tasks.view.v2:', 'task-graph.camera.v1:', 'task-graph.mode.v1:'];
const CODE_RESUME = 'kemiri.code-resume.v1', CHANGES_VIEWED = 'aiki.changes-viewed.v1';

function decoded(text: string): string {
	try { return decodeURIComponent(text); } catch { return text; }
}
function colonOwner(text: string): Owner | undefined {
	const [backendId, projectId] = text.split(':');
	return backendId && projectId ? [decoded(backendId), decoded(projectId)] : undefined;
}
/** The first two strings of the JSON array that `text` starts with. */
function arrayOwner(text: string): Owner | undefined {
	const start = /^\[("(?:[^"\\]|\\.)*"),("(?:[^"\\]|\\.)*")[,\]]/.exec(text);
	if (!start) return undefined;
	try { return [JSON.parse(start[1]!) as string, JSON.parse(start[2]!) as string]; } catch { return undefined; }
}
function keyOwner(key: string): Owner | undefined {
	const rest = (prefixes: string[]) => { const prefix = prefixes.find(prefix => key.startsWith(prefix)); return prefix === undefined ? undefined : key.slice(prefix.length); };
	const json = rest(JSON_KEYS), colon = rest(COLON_KEYS), scope = rest(SCOPE_KEYS);
	return json !== undefined ? arrayOwner(json) : colon !== undefined ? colonOwner(colon) : scope !== undefined ? colonOwner(decoded(scope)) : undefined;
}

/** One entry that holds several projects: `keep` says which of its parts stay. */
function filterEntry(storage: DeviceStorage, key: string, filter: (value: any) => unknown): void {
	const raw = storage.getItem(key);
	if (raw === null) return;
	try {
		const next = filter(JSON.parse(raw));
		const text = next === undefined ? undefined : JSON.stringify(next);
		if (text === undefined) storage.removeItem(key);
		else if (text !== raw) storage.setItem(key, text);
	} catch { /* Unreadable: its own reader drops it. */ }
}

/** Remove everything stored about the projects of `backendId` that are gone. Other computers are never asked about. */
export function forgetStoredProjects(storage: DeviceStorage, backendId: string, gone: Gone): void {
	const drop = (owner: Owner | undefined) => owner !== undefined && owner[0] === backendId && gone(owner[1]);
	const object = (value: unknown, owner: (key: string) => Owner | undefined) => value && typeof value === 'object' && !Array.isArray(value)
		? Object.fromEntries(Object.entries(value).filter(([key]) => !drop(owner(key)))) : value;
	const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(key => key !== null);
	for (const key of keys) if (drop(keyOwner(key))) storage.removeItem(key);
	filterEntry(storage, DRAFTS_STORAGE_KEY, value => object(value, arrayOwner));
	filterEntry(storage, PROJECTS_SEEN_STORAGE_KEY, value => object(value, key => colonOwner(key.replace('/', ':'))));
	filterEntry(storage, LAST_PROJECT_KEY, value => drop([value?.backendId, value?.projectId]) ? undefined : value);
	filterEntry(storage, CODE_RESUME, value => Array.isArray(value) ? value.filter(row => !drop(arrayOwner(String(row?.[0])))) : value);
	filterEntry(storage, CHANGES_VIEWED, value => Array.isArray(value) ? value.filter(key => !drop(arrayOwner(String(key)))) : value);
}

/** Every project of a computer that this browser stores something about. */
export function storedProjects(storage: DeviceStorage, backendId: string): Set<string> {
	const found = new Set<string>();
	forgetStoredProjects(storage, backendId, projectId => { found.add(projectId); return false; });
	return found;
}

/** Where its videos stopped. These keys name no computer, but a project's ID has a random part. */
export function forgetVideoPlaces(storage: DeviceStorage, projectIds: ReadonlySet<string>): void {
	filterEntry(storage, VIDEO_STORAGE_KEY, value => value?.positions
		? { ...value, positions: Object.fromEntries(Object.entries(value.positions).filter(([key]) => !projectIds.has(key.split('/')[0]!))) } : value);
}

/**
 * Terminal tabs carry a project's name, not its ID. The server ends the sessions by the same rule: one that another
 * project's name would also claim stays. Without a name nothing is dropped here; the terminal page drops ended sessions.
 */
export function forgetTerminalTabs(storage: DeviceStorage, backendId: string, name: string, otherNames: readonly string[]): void {
	const prefix = terminalPrefix(name), others = otherNames.map(terminalPrefix);
	if (!name || prefix === 'term' || others.includes(prefix)) return;
	const longer = others.filter(other => other.startsWith(`${prefix}-`));
	const raw = storage.getItem(TERMINAL_TABS_STORAGE_KEY);
	const all = parseTabs(raw), own = all[backendId];
	if (!own) return;
	const tabs = own.tabs.filter(({ session = '' }) => !session.startsWith(`${prefix}-`) || longer.some(other => session.startsWith(`${other}-`)));
	if (tabs.length === own.tabs.length) return;
	storage.setItem(TERMINAL_TABS_STORAGE_KEY, JSON.stringify({ ...all, [backendId]: { tabs, active: tabs.some(tab => tab.id === own.active) ? own.active : tabs[0]?.id ?? null } }));
}
