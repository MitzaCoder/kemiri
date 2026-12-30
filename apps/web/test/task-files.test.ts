/** Which file of a task leads, the order of the rest, and their names: the rules Android follows too. */
import { describe, expect, test } from 'bun:test';
import type { Artifact } from '@kemiri/protocol';
import { citedArtifactIds, fileKindWords, frontRow, kindFilters, noteOf, orderTaskFiles, versionKey } from '../src/lib/task-files.js';

let saves = 0;
/** Saved one second after the previous file; `minute` starts a later round of saving. */
function file(name: string, extra: Partial<Artifact> & { minute?: number } = {}): Artifact {
	const { minute = 0, ...overrides } = extra;
	const extension = name.split('.').at(-1)!;
	const tags = /--([a-z-]+)\./.exec(name)?.[1]?.split('-') ?? [];
	const kind = extension === 'png' ? 'image' : extension === 'webm' ? 'video' : extension === 'zip' ? 'file' : 'text';
	return {
		id: name, projectId: 'bakery', name, title: null, note: null, kind, mimeType: extension === 'html' ? 'text/html' : 'x/y', size: 1, durationSeconds: null,
		threadId: 'main', workerId: null, taskId: 'T1', sourcePath: name, tags, createdAt: new Date(Date.UTC(2026, 5, 1, 12, minute, ++saves % 60)).toISOString(), ...overrides,
	};
}
const ids = (artifacts: Artifact[], cited: string[] = [], missing: string[] = []) => orderTaskFiles(artifacts, cited, new Set(missing)).map(({ id }) => id);

describe('which file leads', () => {
	const before = file('form--web-before.png');
	const after = file('form--web-after.png');
	const walk = file('walk--web-after.webm');
	const page = file('result.html', { minute: 20 });

	test('what the report shows, in its order, then a page about the result, then the state now', () => {
		expect(ids([before, walk, after, page])).toEqual(['result.html', 'form--web-after.png', 'walk--web-after.webm']);
		expect(ids([before, walk, after, page], ['walk--web-after.webm', 'form--web-before.png'])).toEqual(['walk--web-after.webm', 'form--web-after.png', 'result.html']);
	});
	test('not the newest screenshot by accident', () => {
		const newestBefore = file('next-bug--web-before.png', { minute: 50 });
		const untagged = file('some-screen.png', { minute: 55 });
		expect(ids([before, after, newestBefore, untagged])).toEqual(['form--web-after.png', 'some-screen.png', 'next-bug--web-before.png']);
	});
	test('a page from before the first picture of the result was a plan', () => {
		const plan = file('plan.html', { minute: 0 });
		const built = file('built--web-after.png', { minute: 30 });
		expect(ids([plan, built])).toEqual(['built--web-after.png', 'plan.html']);
		expect(ids([plan, file('sketch.png', { minute: 30 })])[0]).toBe('plan.html');
		// Taking the first picture again does not turn the page about it into a plan.
		const taken = { ...built, versions: [built], createdAt: new Date(Date.UTC(2026, 5, 1, 14)).toISOString() };
		expect(ids([taken, file('about.html', { minute: 40 })])[0]).toBe('about.html');
	});
	test('a page held back from the chat only feeds another one', () => {
		expect(ids([file('template.html', { showInChat: false }), file('shot.png')])).toEqual(['shot.png', 'template.html']);
	});
	test('the task itself comes before its parts', () => {
		expect(ids([file('part--web-after.png', { taskId: 'T2', partIds: ['T2'] }), file('whole--web-after.png')])).toEqual(['whole--web-after.png', 'part--web-after.png']);
	});
	test('one view does not fill the row with its variants, and the wide one stands for it', () => {
		const shots = ['form--phone-light-after.png', 'form--web-light-after.png', 'form--web-dark-after.png', 'list--web-light-after.png'].map(name => file(name));
		expect(ids(shots)).toEqual(['form--web-light-after.png', 'list--web-light-after.png', 'form--phone-light-after.png', 'form--web-dark-after.png']);
	});
	test('files saved together keep their order, and a later round comes first', () => {
		const names = ['first--web-after.png', 'second--web-after.png', 'third--phone-after.png'];
		expect(ids([...names.map(name => file(name, { minute: 1 })), file('later--web-after.png', { minute: 40 })].reverse())).toEqual(['later--web-after.png', ...names]);
	});
	test('a missing file goes last, and its partner stands alone', () => {
		const found = file('found.png');
		expect(ids([after, before, found], [], [versionKey(after)])).toEqual(['found.png', 'form--web-before.png', 'form--web-after.png']);
	});
});

test('a pair counts as one thing, known by its after', () => {
	const files = orderTaskFiles([file('form--web-before.png'), file('form--web-after.png')]);
	expect(files).toHaveLength(1);
	expect(files[0]).toMatchObject({ kind: 'pair', id: 'form--web-after.png', before: { id: 'form--web-before.png' } });
});

test('the row keeps what the reader sees, and fills free places', () => {
	const old = [file('a--web-after.png'), file('b--web-after.png')];
	const newer = file('c--web-after.png', { minute: 40 });
	const row = (artifacts: Artifact[], shown: string[] = []) => frontRow(orderTaskFiles(artifacts), shown).map(({ id }) => id);
	expect(row([...old, newer])).toEqual(['c--web-after.png', 'a--web-after.png', 'b--web-after.png']);
	expect(row([...old, newer], ['a--web-after.png', 'b--web-after.png'])).toEqual(['a--web-after.png', 'b--web-after.png', 'c--web-after.png']);
	// A shown before turns into the pair when its after arrives.
	expect(row([file('d--web-before.png'), file('d--web-after.png'), newer], ['d--web-before.png'])).toEqual(['d--web-after.png', 'c--web-after.png']);
	expect(row([...old, newer, file('d.png'), file('e.png')])).toHaveLength(4);
	expect(row([file('run.log')])).toEqual([]);
});

test('names: the title, else the file name in words, with the tags that tell files of one name apart', () => {
	const titles = (artifacts: Artifact[]) => orderTaskFiles(artifacts).map(({ title }) => title);
	expect(titles([file('order-form--web-after.png')])).toEqual(['Order form']);
	expect(titles([file('form--web-light-after.png'), file('form--web-dark-after.png')])).toEqual(['Form, light', 'Form, dark']);
	expect(titles([file('x-before.png', { title: 'The form before', tags: ['before'] }), file('x-after.png', { title: 'The form after', tags: ['after'] })])).toEqual(['The form']);
	expect(titles([file('x-before.png', { title: 'The form, before', tags: ['before'] }), file('x-after.png', { title: 'The new form, after', tags: ['after'] })])).toEqual(['The new form']);
	expect(titles([file('x-before.png', { tags: ['before'] }), file('x-after.png', { title: 'The form before and after', tags: ['after'] })])).toEqual(['The form before and after']);
	expect(titles([file('run-2.log'), file('plan-b.html')])).toEqual(['plan-b.html', 'run-2.log']);
});

test('filters by kind appear only with many files of more than one kind', () => {
	const shots = Array.from({ length: 12 }, (_, index) => file(`shot-${index}.png`));
	expect(kindFilters(orderTaskFiles(shots))).toEqual([]);
	expect(kindFilters(orderTaskFiles([...shots, file('shot-12.png')]))).toEqual([]);
	expect(kindFilters(orderTaskFiles([...shots, file('run.log')]))).toEqual([{ kind: 'picture', label: 'Pictures', count: 12 }, { kind: 'document', label: 'Documents', count: 1 }]);
});

test('kinds, notes and cited files', () => {
	const words = (artifact: Artifact) => fileKindWords(orderTaskFiles([artifact])[0]!);
	expect([file('a.html'), file('a.webm'), file('a.png'), file('a.log'), file('way.tour.json'), file('Makefile')].map(words)).toEqual(['Page', 'Recording', 'Picture', 'LOG', 'Code tour', 'File']);
	expect([noteOf({ note: 'After.' }), noteOf({ note: ' ' }), noteOf({ note: 'After the rain.' })]).toEqual([undefined, undefined, 'After the rain.']);
	expect(citedArtifactIds({ blocks: { notDone: [{ kind: 'proof', text: 'b', artifactRef: { artifactId: 'b' } }], results: [{ kind: 'outcome', text: 'x' }, { kind: 'proof', text: 'a', artifactRef: { artifactId: 'a', version: 2 } }] } } as never)).toEqual(['a', 'b']);
	expect(citedArtifactIds({})).toEqual([]);
});
