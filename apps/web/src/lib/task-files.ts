/**
 * Which files of a task the page shows, in which order and under which name. Android follows the same rules:
 * docs/DESIGN.md "The files of a task", with `test/task-files.test.ts` as the examples.
 */
import { isHtmlArtifact, isTourArtifact, type Artifact, type BoardTask } from '@kemiri/protocol';
import { AFTER_TAG, BEFORE_TAG, comparePairs, pictureSubject, tagsOf, titleSubject } from './media-gallery.js';

export type TaskFileKind = 'page' | 'pair' | 'recording' | 'picture' | 'document';
/** One thing to look at. A before picture and its after are one, known by the after. */
export type TaskFile = { id: string; kind: TaskFileKind; artifact: Artifact; before?: Artifact; title: string };

export const FRONT_FILES = 4;
export const DOCUMENTS_SHOWN = 3;
/** Fewer files than this are quicker to look through than to filter. */
export const FILTER_FROM = 13;

/** The files a report shows itself, in its order. Any block that names an artifact counts. */
export function citedArtifactIds(report: Pick<BoardTask['report'], 'blocks'>): string[] {
	const ids = new Set<string>();
	const collect = (value: unknown): void => {
		if (typeof value !== 'object' || value === null) return;
		if ('artifactId' in value && typeof value.artifactId === 'string') ids.add(value.artifactId);
		for (const child of Object.values(value)) collect(child);
	};
	for (const section of ['summary', 'results', 'notDone'] as const) collect(report.blocks?.[section]);
	return [...ids];
}

function fileKind(artifact: Artifact): TaskFileKind {
	if (isHtmlArtifact(artifact)) return 'page';
	if (artifact.kind === 'video') return 'recording';
	return artifact.kind === 'image' ? 'picture' : 'document';
}
export const isDocument = (file: TaskFile): boolean => file.kind === 'document';
export const opensInViewer = (file: TaskFile): boolean => file.kind === 'pair' || file.kind === 'recording' || file.kind === 'picture';

const savedAt = (artifact: Artifact) => Date.parse(artifact.createdAt) || 0;
const firstSavedAt = (artifact: Artifact) => Date.parse(artifact.versions?.[0]?.createdAt ?? artifact.createdAt) || 0;
/** Names a missing file until a new version of it is saved. */
export const versionKey = (artifact: Artifact): string => `${artifact.id}~${artifact.version ?? 1}`;

const SAVE_BATCH_GAP_MS = 10 * 60_000;
/** Files saved together keep the order they were saved in, because the main view usually comes first. */
function saveBatches(artifacts: readonly Artifact[]): Map<string, number> {
	const batches = new Map<string, number>();
	let batch = 0;
	let previous = -Infinity;
	for (const artifact of artifacts.toSorted((a, b) => savedAt(a) - savedAt(b))) {
		if (savedAt(artifact) - previous > SAVE_BATCH_GAP_MS) batch++;
		previous = savedAt(artifact);
		batches.set(artifact.id, batch);
	}
	return batches;
}

/** What a file tells about the result now, best first. */
enum Standing { Cited, ResultPage, After, PlanPage, Unmarked, HeldBackPage, Before, Missing }

function standingOf(file: TaskFile, firstAfter: number, citedAt: number, missing: ReadonlySet<string>): Standing {
	const { artifact } = file;
	if (missing.has(versionKey(artifact))) return Standing.Missing;
	if (citedAt >= 0) return Standing.Cited;
	if (file.kind === 'page') {
		if (artifact.showInChat === false) return Standing.HeldBackPage;
		// A page made before the first picture of the result was a plan or a study.
		return savedAt(artifact) < firstAfter ? Standing.PlanPage : Standing.ResultPage;
	}
	const tags = tagsOf(artifact);
	if (file.kind === 'pair' || tags.includes(AFTER_TAG)) return Standing.After;
	return tags.includes(BEFORE_TAG) ? Standing.Before : Standing.Unmarked;
}

const KIND_ORDER: readonly TaskFileKind[] = ['page', 'pair', 'recording', 'picture', 'document'];

export function orderTaskFiles(artifacts: readonly Artifact[], cited: readonly string[] = [], missing: ReadonlySet<string> = new Set()): TaskFile[] {
	const pairs = comparePairs(artifacts.filter(artifact => !missing.has(versionKey(artifact))));
	const files = artifacts.flatMap((artifact): TaskFile[] => {
		const pair = pairs.get(artifact.id);
		if (pair && pair.after.id !== artifact.id) return [];
		return [{ id: artifact.id, kind: pair ? 'pair' : fileKind(artifact), artifact, ...(pair ? { before: pair.before } : {}), title: '' }];
	});
	const firstAfter = Math.min(...artifacts.filter(artifact => tagsOf(artifact).includes(AFTER_TAG)).map(firstSavedAt));
	const batches = saveBatches(artifacts);
	const ranked = files.map(file => {
		const citedAt = cited.findIndex(id => id === file.id || id === file.before?.id);
		return { file, citedAt, standing: standingOf(file, firstAfter, citedAt, missing), subject: titleSubject(file.artifact) || pictureSubject(file.artifact), isPhone: tagsOf(file.artifact).includes('phone') };
	});
	type Ranked = typeof ranked[number];
	const compare = (a: Ranked, b: Ranked) =>
		Number(isDocument(a.file)) - Number(isDocument(b.file))
		|| a.standing - b.standing
		|| (a.standing === Standing.Cited ? a.citedAt - b.citedAt : 0)
		|| Number(!!a.file.artifact.partIds?.length) - Number(!!b.file.artifact.partIds?.length)
		|| KIND_ORDER.indexOf(a.file.kind) - KIND_ORDER.indexOf(b.file.kind)
		|| Number(!a.file.artifact.title?.trim()) - Number(!b.file.artifact.title?.trim())
		|| batches.get(b.file.id)! - batches.get(a.file.id)!
		|| savedAt(a.file.artifact) - savedAt(b.file.artifact)
		|| a.file.id.localeCompare(b.file.id);
	ranked.sort(compare);

	// The same view in dark, on a phone or again must not fill the row: each subject comes once before any repeats.
	const ordered: TaskFile[] = [];
	for (const group of Map.groupBy(ranked, entry => `${isDocument(entry.file)} ${entry.standing}`).values()) {
		if (group[0]!.standing === Standing.Cited || isDocument(group[0]!.file)) { ordered.push(...group.map(entry => entry.file)); continue; }
		const bySubject = [...Map.groupBy(group, entry => entry.subject).values()];
		// A wide picture stands for its subject before a phone one of the same.
		const leaders = bySubject.map(same => same.find(entry => !entry.isPhone && entry.file.kind === same[0]!.file.kind) ?? same[0]!);
		const leading = new Set(leaders);
		ordered.push(...leaders.map(entry => entry.file), ...group.filter(entry => !leading.has(entry)).map(entry => entry.file));
	}
	return withTitles(ordered);
}

const STATE_AT_END = /\s*(?:[,:–—-]|\()\s*(?:before|after)\)?\s*$/i;
const STATE_WORD_AT_END = /[\s,:–—(-]+(?:before|after)\)?\s*$/i;
const STATE_AT_START = /^\s*(?:before|after)\s*[:–—-]\s*/i;
function plainTitle(file: TaskFile): string {
	const given = file.artifact.title?.trim();
	if (!given) {
		if (!opensInViewer(file)) return file.artifact.name;
		const words = pictureSubject(file.artifact).replace(/[-_\s]+/g, ' ').trim() || file.artifact.name;
		return words.charAt(0).toUpperCase() + words.slice(1);
	}
	if (!file.before) return given;
	const [ofAfter, ofBefore] = [given, file.before.title?.trim() ?? ''].map(title => title.replace(STATE_WORD_AT_END, ''));
	// "The form before" and "The form after" share a name; "The form before and after" is one.
	if (ofAfter !== given && ofAfter === ofBefore) return ofAfter!;
	return given.replace(STATE_AT_START, '').replace(STATE_AT_END, '').trim() || given;
}
/** Files of one name get the tags that tell them apart. */
function withTitles(files: readonly TaskFile[]): TaskFile[] {
	const titled = files.map(file => ({ ...file, title: plainTitle(file) }));
	for (const same of Map.groupBy(titled, file => file.title).values()) {
		if (same.length === 1) continue;
		const shared = (tag: string) => same.every(file => tagsOf(file.artifact).includes(tag));
		for (const file of same) {
			const telling = tagsOf(file.artifact).filter(tag => !shared(tag) && !(file.kind === 'pair' && tag === AFTER_TAG));
			if (telling.length) file.title += `, ${telling.join(', ')}`;
		}
	}
	return titled;
}

/**
 * The large picture and the small ones. Files already in the row keep their places while they exist, so a new file
 * never swaps the picture somebody looks at; it takes a free place or waits in See all.
 */
export function frontRow(files: readonly TaskFile[], shownIds: readonly string[] = [], isMissing: (file: TaskFile) => boolean = () => false): TaskFile[] {
	const candidates = files.filter(file => !isDocument(file));
	const kept = shownIds.flatMap(id => candidates.find(file => (file.id === id || file.before?.id === id) && !isMissing(file)) ?? []);
	return [...new Set([...kept, ...candidates])].slice(0, FRONT_FILES);
}

const KIND_FILTERS: Record<TaskFileKind, string> = { page: 'Pages', pair: 'Before and after', recording: 'Recordings', picture: 'Pictures', document: 'Documents' };
export function kindFilters(files: readonly TaskFile[]): { kind: TaskFileKind; label: string; count: number }[] {
	if (files.length < FILTER_FROM) return [];
	const filters = KIND_ORDER.map(kind => ({ kind, label: KIND_FILTERS[kind], count: files.filter(file => file.kind === kind).length })).filter(filter => filter.count > 0);
	return filters.length > 1 ? filters : [];
}

/** What a file is, in a word or two. */
export function fileKindWords({ kind, artifact }: TaskFile): string {
	if (kind === 'pair') return 'Before and after';
	if (kind !== 'document') return { page: 'Page', recording: 'Recording', picture: 'Picture' }[kind];
	if (isTourArtifact(artifact)) return 'Code tour';
	if (artifact.kind === 'audio') return 'Sound';
	return /\.([a-z0-9]{1,6})$/i.exec(artifact.name)?.[1]?.toUpperCase() ?? 'File';
}

/** The words saved with a file, unless they only repeat its state. */
export function noteOf({ note }: Pick<Artifact, 'note'>): string | undefined {
	const text = note?.trim();
	return text && !/^(?:before|after)\.?$/i.test(text) ? text : undefined;
}
