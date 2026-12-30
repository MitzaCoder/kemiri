import { afterAll, describe, expect, test } from 'bun:test';
import type { ProjectDeletionWorkspace, ProjectsDeletePreviewResponse, ProjectsDeletionEvent } from '@kemiri/protocol';
import { recentFilesKey } from '../src/lib/code/quick-open.ts';
import { codeReviewKey } from '../src/lib/code/code-review.ts';
import { CodeResume, codeResumeScope } from '../src/lib/code/code-resume.ts';
import { setChangeViewed, viewedChangePrefix } from '../src/lib/code/project-changes.ts';
import { artifactReviewKey, saveArtifactCommentDraft } from '../src/lib/artifact-review.ts';
import { coordinatorStorageKey } from '../src/lib/coordinators.ts';
import { DRAFTS_STORAGE_KEY, draftKey, saveDraft } from '../src/lib/drafts.ts';
import { projectGone } from '../src/lib/kept-projects.ts';
import { saveTasksViewMode } from '../src/lib/kanban.ts';
import { erasedRows, lostSummary, lostWork, runningText, unlandedText } from '../src/lib/project-delete.ts';
import { forgetStoredProjects, forgetTerminalTabs, forgetVideoPlaces, storedProjects } from '../src/lib/project-device-data.ts';
import { projectSeenKey, saveProjectSeens } from '../src/lib/projects.ts';
import { LAST_PROJECT_KEY } from '../src/lib/settings-scope.ts';
import { familyExpansionKey } from '../src/lib/task-families.ts';
import { saveGraphCamera } from '../src/lib/task-graph-camera.ts';
import { saveGraphMode } from '../src/lib/task-graph-live.ts';
import { liveSeenKey } from '../src/lib/task-live.ts';
import { TERMINAL_TABS_STORAGE_KEY, parseTabs } from '../src/lib/terminal.ts';
import { rememberPosition, saveVideoMemory, videoKey, DEFAULT_VIDEO_MEMORY, loadVideoMemory } from '../src/lib/video-player.ts';

class FakeStorage {
	entries = new Map<string, string>();
	get length() { return this.entries.size; }
	key(index: number) { return [...this.entries.keys()][index] ?? null; }
	getItem(key: string) { return this.entries.get(key) ?? null; }
	setItem(key: string, value: string) { this.entries.set(key, value); }
	removeItem(key: string) { this.entries.delete(key); }
	/** Every key and value, where a leftover would show. */
	text() { return decodeURIComponent(JSON.stringify([...this.entries]).replaceAll('%22', "'")); }
}

const now = Date.now();
/** One of everything the app stores about a project, through the app's own writers where it has them. */
function fill(storage: FakeStorage, backend: string, project: string) {
	saveDraft(storage, draftKey(backend, project), { text: 'hello', quotes: [] }, now);
	saveDraft(storage, draftKey(backend, project, 'thread'), { text: 'hello', quotes: [] }, now);
	const seens = JSON.parse(storage.getItem('aiki.projects-seen.v1') ?? '{}') as object;
	saveProjectSeens({ ...seens, [projectSeenKey(backend, project)]: { lastReplyAt: '2026-12-30T10:00:00Z', lastReplyEntryId: 3 } }, storage);
	storage.setItem(LAST_PROJECT_KEY, JSON.stringify({ backendId: backend, projectId: project }));
	for (const field of ['last', 'seen:main', 'scope:main']) storage.setItem(coordinatorStorageKey(backend, project, field), 'main');
	storage.setItem(familyExpansionKey(backend, project), '{"T1":true}');
	storage.setItem(liveSeenKey(backend, project, 'T1'), '1');
	storage.setItem(`aiki.discussion-overrule:${JSON.stringify([backend, project, 'message'])}`, 'sent');
	for (const name of ['task', 'answers']) storage.setItem(`aiki.${name}-search.v1:${backend}:${project}`, 'apples');
	storage.setItem(`browser-tab:${backend}:${project}`, '4');
	storage.setItem(recentFilesKey(backend, project, { kind: 'project' }), '["a.ts"]');
	storage.setItem(codeReviewKey(backend, project, { kind: 'task', taskId: 'T1' }), '{}');
	const review = artifactReviewKey(backend, project, 'page', 1);
	storage.setItem(review, '{}');
	saveArtifactCommentDraft(storage, review, { selection: { text: 'x' }, note: 'y' });
	saveTasksViewMode('board', storage, `${backend}:${project}`);
	saveGraphMode(`${backend}:${project}`, 'all', storage);
	saveGraphCamera(`${backend}:${project}`, { x: 1, y: 2, zoom: 1 }, storage);
	new CodeResume(storage, codeResumeScope(backend, project)).set('place', { top: 1 });
	setChangeViewed(storage, `${viewedChangePrefix(backend, project, { kind: 'commit', hash: 'abc' }, { commits: [] } as never)}a.ts`, true);
	saveVideoMemory(rememberPosition(loadVideoMemory(storage), videoKey(project, 'film'), 30, 100, 1), storage);
}

describe('what a browser stores about a project', () => {
	test('goes with it, and nothing of another project or computer does', () => {
		const storage = new FakeStorage(), expected = new FakeStorage();
		storage.setItem('aiki.memory-scope.v1', '"global"');
		expected.setItem('aiki.memory-scope.v1', '"global"');
		fill(storage, 'studio', 'orchard-11aa');
		for (const target of [storage, expected]) { fill(target, 'studio', 'orchard-11aabb'); fill(target, 'laptop', 'orchard-11aa'); }
		forgetStoredProjects(storage, 'studio', id => id === 'orchard-11aa');
		// Videos name no computer, and IDs are not shared between computers outside this test.
		expect(new Map([...storage.entries].sort())).toEqual(new Map([...expected.entries].sort()));
		const alone = new FakeStorage();
		fill(alone, 'studio', 'orchard-11aa');
		expect(alone.entries.size).toBeGreaterThan(18);
		forgetStoredProjects(alone, 'studio', () => true);
		forgetVideoPlaces(alone, new Set(['orchard-11aa']));
		expect(alone.text()).not.toContain('orchard');
	});
	test('can be listed, so projects that went while the device was away are found', () => {
		const storage = new FakeStorage();
		expect(storedProjects(storage, 'studio').size).toBe(0);
		fill(storage, 'studio', 'orchard'); fill(storage, 'studio', 'mill'); fill(storage, 'laptop', 'notes');
		const before = storage.text();
		expect([...storedProjects(storage, 'studio')].sort()).toEqual(['mill', 'orchard']);
		expect(storage.text()).toBe(before);
	});
	test('survives damaged entries', () => {
		const storage = new FakeStorage();
		for (const key of [DRAFTS_STORAGE_KEY, 'aiki.projects-seen.v1', LAST_PROJECT_KEY, 'kemiri.code-resume.v1', 'aiki.changes-viewed.v1']) storage.setItem(key, '{oops');
		storage.setItem('kemiri.code-review.v1:nonsense', '1');
		storage.setItem('browser-tab:', '1');
		storage.setItem('tasks.view.v2:%E0%A4%A', '1');
		const before = storage.entries.size;
		forgetStoredProjects(storage, 'studio', () => true);
		expect(storage.entries.size).toBe(before);
	});
	test('terminal tabs follow the name, like the sessions on the server', () => {
		const tab = (session: string) => ({ id: session, session, title: session });
		const storage = new FakeStorage();
		const save = () => storage.setItem(TERMINAL_TABS_STORAGE_KEY, JSON.stringify({ studio: { tabs: ['orchard-1', 'orchard-w1-2', 'orchard-tools-1'].map(tab), active: 'orchard-1' }, laptop: { tabs: [tab('orchard-1')], active: 'orchard-1' } }));
		const names = () => parseTabs(storage.getItem(TERMINAL_TABS_STORAGE_KEY));
		save();
		forgetTerminalTabs(storage, 'studio', 'Orchard', ['Orchard tools']);
		expect(names().studio).toMatchObject({ tabs: [{ id: 'orchard-tools-1' }], active: 'orchard-tools-1' });
		expect(names().laptop!.tabs).toHaveLength(1);
		save();
		forgetTerminalTabs(storage, 'studio', 'Orchard', ['orchard']);
		forgetTerminalTabs(storage, 'studio', '', []);
		expect(names().studio!.tabs).toHaveLength(3);
	});
});

test('a project is gone when it was deleted or a loaded list lacks it, not while a computer is unknown', () => {
	const computer = (projectsLoaded: boolean, ids: string[], removed: string[] = []) => ({ projectsLoaded, projects: ids.map(id => ({ id })), projectDeletions: { removed: new Map(removed.map(id => [id, true])) } });
	expect(projectGone(computer(false, []), 'a')).toBe(false);
	expect(projectGone(computer(true, ['a']), 'a')).toBe(false);
	expect(projectGone(computer(true, []), 'a')).toBe(true);
	expect(projectGone(computer(false, [], ['a']), 'a')).toBe(true);
});

describe('the words of the sheet', () => {
	const work = (label: string, state: ProjectDeletionWorkspace['state'], uncommittedFiles?: number, unlandedCommits?: number): ProjectDeletionWorkspace =>
		({ kind: 'worker', label, path: `/tmp/${label}`, state, ...(uncommittedFiles === undefined ? {} : { uncommittedFiles }), ...(unlandedCommits === undefined ? {} : { unlandedCommits }) });
	const none = { coordinators: 1, jobs: 0, workers: 0, messages: 0, requests: 0, parts: 0, openTasks: 0, answers: 0, questions: 0, artifacts: 0, artifactVersions: 0, memoryNotes: 0, schedules: 0, drafts: 0, savedChanges: 0, bytes: 0, files: 0, sizePartial: false };
	test('counts leave out what is empty, and an unreadable store claims nothing', () => {
		expect(erasedRows({ storeReadable: true, erased: { ...none, jobs: 2, requests: 1, messages: 1200, bytes: 1500, sizePartial: true } }).map(({ label, text }) => `${label}: ${text}`))
			.toEqual(['Chats: 1 coordinator and 2 jobs · 1,200 messages', 'Tasks: 1', expect.stringMatching(/^On disk: More than /)]);
		expect(erasedRows({ storeReadable: false, erased: { ...none, coordinators: 0 } }).map(({ label }) => label)).toEqual(['On disk']);
	});
	test('names lost work worst first, and unlanded commits as staying', () => {
		const all = [work('Clean', 'clean'), work('Local', 'local-files'), work('Unknown', 'unchecked'), work('Small', 'uncommitted', 1, 2), work('Landed later', 'unlanded', 0, 1), work('Big', 'uncommitted', 9)];
		expect(lostWork(all).map(({ label }) => label)).toEqual(['Big', 'Small', 'Unknown', 'Local']);
		expect(lostSummary(lostWork(all))).toBe('2 with changes never committed, 1 that could not be checked and 1 with files outside version control.');
		expect(unlandedText(all)).toBe('3 commits from Small and Landed later are not on the main branch. They stay in the repository.');
		expect(unlandedText([work('One', 'unlanded', 0, 1)])).toBe('1 commit from One is not on the main branch. It stays in the repository.');
		expect(unlandedText([work('Old', 'unlanded')])).toBe('Commits from Old are not on the main branch. They stay in the repository.');
		expect(unlandedText([work('Clean', 'clean')])).toBe('');
	});
	test('says what is stopped', () => {
		const idle: ProjectsDeletePreviewResponse['running'] = { coordinators: 0, jobs: 0, workers: 0, apps: 0, terminals: 0, browserTabs: 0 };
		expect(runningText({ running: idle })).toBe('');
		expect(runningText({ running: { ...idle, jobs: 1 } })).toBe('1 agent is running and will be stopped.');
		expect(runningText({ running: { ...idle, workers: 2, apps: 1, terminals: 1 } })).toBe('2 agents, 1 app and 1 terminal are running and will be stopped.');
	});
});

// --- the events of one computer: Svelte state is plain values here ----------------------------------------------------
const previous = Object.getOwnPropertyDescriptor(globalThis, '$state');
Object.defineProperty(globalThis, '$state', { configurable: true, value: Object.assign((value: unknown) => value, { raw: (value: unknown) => value }) });
afterAll(() => { if (previous) Object.defineProperty(globalThis, '$state', previous); else Reflect.deleteProperty(globalThis, '$state'); });
const { ProjectDeletions } = await import('../src/lib/project-deletions.svelte.ts');

function deletions() {
	let tell: (event: ProjectsDeletionEvent) => void = () => {}, connection: (state: { status: string }) => void = () => {};
	const removed: string[] = [];
	const client = { onProjectDeletion: (listener: typeof tell) => { tell = listener; }, subscribe: (listener: typeof connection) => { connection = listener; }, deleteProject: async () => {},
		undoProjectDeletion: async () => { throw new Error('Undo is over for this deletion.'); } };
	const store = new ProjectDeletions(client as never, projectId => removed.push(projectId));
	return { store, removed, connection: (status: string) => connection({ status }), tell: (status: ProjectsDeletionEvent['status'], more: Partial<ProjectsDeletionEvent> = {}) =>
		tell({ type: 'projects.deletion', projectId: 'orchard', operationId: 'op', name: 'Orchard', deadline: new Date().toISOString(), status, ...more }) };
}

describe('deletions on every device', () => {
	test('count down, can be undone, and a lost connection drops the countdown', async () => {
		const { store, tell, connection, removed } = deletions();
		tell('pending');
		expect(store.of('orchard')?.status).toBe('pending');
		tell('cancelled');
		expect(store.active).toEqual([]);
		expect(store.notices).toMatchObject([{ status: 'cancelled', name: 'Orchard' }]);
		tell('pending', { operationId: 'again' });
		connection('reconnecting');
		expect(store.active).toEqual([]);
		await store.undo({ projectId: 'orchard', operationId: 'again' } as ProjectsDeletionEvent);
		expect(store.error).toBe('Undo is over for this deletion.');
		expect(removed).toEqual([]);
	});
	test('say why one failed, and keep the project', () => {
		const { store, tell, removed } = deletions();
		tell('deleting');
		tell('failed', { problem: 'The disk is full.' });
		expect(store.notices).toMatchObject([{ status: 'failed', problem: 'The disk is full.' }]);
		expect(store.removed.size + removed.length).toBe(0);
	});
	test('drop a deleted project once, and know which tab asked', async () => {
		const { store, tell, removed } = deletions();
		await store.start('orchard', 'op');
		tell('deleted', { erasing: true });
		tell('deleted', { erasing: true, problem: 'One part is left.' });
		expect(store.notices).toMatchObject([{ erasing: true, problem: 'One part is left.' }]);
		tell('deleted', { erasing: false });
		expect(removed).toEqual(['orchard']);
		expect(store.removed.get('orchard')).toEqual({ name: 'Orchard', here: true });
		expect(store.notices).toMatchObject([{ status: 'deleted', erasing: false }]);
		store.dismiss('op');
		tell('deleted', { erasing: true, problem: 'One part is left.' });
		expect(store.notices).toEqual([]);
	});
	test('an erase that ends right after connecting is not news', () => {
		const { store, tell, removed } = deletions();
		tell('deleted', { erasing: false });
		expect(store.notices).toEqual([]);
		expect(removed).toEqual(['orchard']);
	});
});
