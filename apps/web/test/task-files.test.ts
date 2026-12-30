/** Which file of a task leads, the order of the rest, their names and pairs. Android's TaskFilesTest reads the same examples. */
import { expect, test } from 'bun:test';
import type { Artifact } from '@kemiri/protocol';
import shared from '../../../fixtures/task-files.json';
import { comparePairs, tagsOfOtherHalf } from '../src/lib/media-gallery.js';
import { citedArtifactIds, fileKindWords, frontRow, kindFilters, noteOf, orderTaskFiles, versionKey } from '../src/lib/task-files.js';

type Example = Partial<Pick<Artifact, 'title' | 'tags' | 'taskId' | 'partIds' | 'showInChat'>> & { name: string; minute?: number; second?: number; savedAgainMinute?: number };
function artifactOf({ name, minute = 0, second = 0, savedAgainMinute, ...given }: Example): Artifact {
	const extension = name.split('.').at(-1)!;
	const savedAt = (at: number) => new Date(Date.UTC(2026, 5, 1, 12, at, second)).toISOString();
	const artifact: Artifact = {
		id: name, projectId: 'bakery', name, title: null, note: null, mimeType: extension === 'html' ? 'text/html' : 'x/y', size: 1, durationSeconds: null,
		kind: extension === 'png' ? 'image' : extension === 'webm' ? 'video' : extension === 'zip' ? 'file' : 'text',
		threadId: 'main', workerId: null, taskId: 'T1', sourcePath: name, tags: /--([a-z-]+)\./.exec(name)?.[1]?.split('-') ?? [], createdAt: savedAt(minute), ...given,
	};
	return savedAgainMinute === undefined ? artifact : { ...artifact, versions: [artifact], createdAt: savedAt(savedAgainMinute) };
}
const artifactsOf = (examples: Example[]) => examples.map(artifactOf);
const filesOf = (examples: Example[]) => orderTaskFiles(artifactsOf(examples));

for (const { name, artifacts, cited, missing, ids } of shared.order as { name: string; artifacts: Example[]; cited?: string[]; missing?: string[]; ids: string[] }[]) {
	test(`order: ${name}`, () => {
		const given = artifactsOf(artifacts);
		const missingKeys = new Set(given.filter(artifact => missing?.includes(artifact.id)).map(versionKey));
		expect(orderTaskFiles(given, cited, missingKeys).map(file => file.id)).toEqual(ids);
	});
}

test('a pair counts as one thing, known by its after', () => {
	const files = filesOf([{ name: 'form--web-before.png' }, { name: 'form--web-after.png' }]);
	expect(files).toHaveLength(1);
	expect(files[0]).toMatchObject({ kind: 'pair', id: 'form--web-after.png', before: { id: 'form--web-before.png' } });
});

for (const { name, artifacts, shown, ids } of shared.frontRow as { name: string; artifacts: Example[]; shown?: string[]; ids: string[] }[]) {
	test(`front row: ${name}`, () => expect(frontRow(filesOf(artifacts), shown).map(file => file.id)).toEqual(ids));
}

test('names: the title, else the file name in words, with the tags that tell files of one name apart', () => {
	for (const { artifacts, titles } of shared.titles) expect(filesOf(artifacts).map(file => file.title)).toEqual(titles);
});

for (const { name, artifacts, filters } of shared.kindFilters) {
	test(`filters: ${name}`, () => expect(kindFilters(filesOf(artifacts)).map(({ kind, label, count }) => [kind, label, count])).toEqual(filters));
}

test('kinds, notes and cited files', () => {
	for (const [name, words] of shared.kindWords as [string, string][]) expect(fileKindWords(filesOf([{ name }])[0]!)).toBe(words);
	for (const [note, shown] of shared.notes as [string, string | null][]) expect(noteOf({ note }) ?? null).toBe(shown);
	for (const { blocks, ids } of shared.citedFiles) expect(citedArtifactIds({ blocks: blocks ?? undefined } as never)).toEqual(ids);
});

for (const { name, artifacts, pairs } of shared.pairs as { name: string; artifacts: Example[]; pairs: string[][] }[]) {
	test(`pairs: ${name}`, () => {
		const found = [...new Set(comparePairs(artifactsOf(artifacts)).values())].map(({ before, after }) => [before.id, after.id]);
		expect(found.sort()).toEqual(pairs.toSorted());
	});
}

test('a pair stays one when the tags of one half change', () => {
	for (const { other, previous, next, tags } of shared.tagsOfOtherHalf) expect(tagsOfOtherHalf({ tags: other }, previous, next)).toEqual(tags);
});
