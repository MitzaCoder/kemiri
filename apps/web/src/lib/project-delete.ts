/** The words of the sheet that deletes a project, from its preview. */
import type { ProjectDeletionWorkspace, ProjectsDeletePreviewResponse } from '@kemiri/protocol';
import { formatBytes } from './artifacts.js';

export const countOf = (n: number, noun: string, plural = `${noun}s`) => `${n.toLocaleString()} ${n === 1 ? noun : plural}`;
export function listOf(parts: readonly string[]): string {
	return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}
const present = (...parts: (string | false)[]) => parts.filter(part => part !== false);

export type ErasedRow = { label: string; text: string };
/** What goes, without the empty rows. Counts of a store that cannot be read are left out: they would be zeros. */
export function erasedRows({ erased, storeReadable }: Pick<ProjectsDeletePreviewResponse, 'erased' | 'storeReadable'>): ErasedRow[] {
	const row = (label: string, ...parts: (string | false)[]) => ({ label, text: present(...parts).join(' · ') });
	const tasks = erased.requests + erased.parts;
	return [
		...(storeReadable ? [
			row('Chats', listOf(present(countOf(erased.coordinators, 'coordinator'), erased.jobs > 0 && countOf(erased.jobs, 'job'), erased.workers > 0 && countOf(erased.workers, 'worker'))),
				erased.messages > 0 && countOf(erased.messages, 'message')),
			row('Tasks', tasks > 0 && tasks.toLocaleString(), erased.openTasks > 0 && `${erased.openTasks.toLocaleString()} open`),
			row('Answers', erased.answers > 0 && erased.answers.toLocaleString(), erased.questions > 0 && countOf(erased.questions, 'question')),
		] : []),
		row('Artifacts', erased.artifacts > 0 && `${countOf(erased.artifacts, 'file')} in ${countOf(erased.artifactVersions, 'version')}`),
		row('Memory', erased.memoryNotes > 0 && countOf(erased.memoryNotes, 'note')),
		row('Schedules', erased.schedules > 0 && erased.schedules.toLocaleString()),
		row('Drafts', erased.drafts > 0 && erased.drafts.toLocaleString()),
		row('On disk', `${erased.sizePartial ? 'More than ' : ''}${formatBytes(erased.bytes)}`),
	].filter(({ text }) => text);
}

/** Work that would be lost, worst first. Commits that are not on the main branch are not lost and not here. */
export function lostWork(workspaces: readonly ProjectDeletionWorkspace[]): ProjectDeletionWorkspace[] {
	const rank = { uncommitted: 0, unchecked: 1, 'local-files': 2, unlanded: 3, clean: 4 };
	return workspaces.filter(({ state }) => rank[state] < 3)
		.sort((left, right) => rank[left.state] - rank[right.state] || (right.uncommittedFiles ?? 0) - (left.uncommittedFiles ?? 0) || left.label.localeCompare(right.label));
}
export function lostText({ state, uncommittedFiles }: ProjectDeletionWorkspace): string {
	if (state === 'uncommitted') return uncommittedFiles ? `${countOf(uncommittedFiles, 'file')} never committed` : 'Changes never committed';
	return state === 'local-files' ? 'Files outside version control' : 'Could not be checked, may hold unfinished work';
}

/** A long list in one line, because only its worst rows are open. */
export function lostSummary(lost: readonly ProjectDeletionWorkspace[]): string {
	const count = (state: ProjectDeletionWorkspace['state']) => lost.filter(row => row.state === state).length;
	const [uncommitted, unchecked, local] = [count('uncommitted'), count('unchecked'), count('local-files')];
	return `${listOf(present(uncommitted > 0 && `${uncommitted} with changes never committed`, unchecked > 0 && `${unchecked} that could not be checked`,
		local > 0 && `${local} with files outside version control`))}.`;
}

/** Workspaces with commits that stay in the repository but are on no main branch yet. */
export function unlandedWork(workspaces: readonly ProjectDeletionWorkspace[]): ProjectDeletionWorkspace[] {
	return workspaces.filter(({ state, unlandedCommits }) => state === 'unlanded' || (unlandedCommits ?? 0) > 0);
}
export function unlandedText(workspaces: readonly ProjectDeletionWorkspace[]): string {
	const rows = unlandedWork(workspaces);
	if (!rows.length) return '';
	const known = rows.every(({ unlandedCommits }) => unlandedCommits);
	const commits = rows.reduce((sum, { unlandedCommits }) => sum + (unlandedCommits ?? 0), 0);
	const names = rows.length > 3 ? countOf(rows.length, 'workspace') : listOf(rows.map(({ label }) => label));
	return `${known ? countOf(commits, 'commit') : 'Commits'} from ${names} ${known && commits === 1 ? 'is' : 'are'} not on the main branch. ${known && commits === 1 ? 'It stays' : 'They stay'} in the repository.`;
}

/** What is stopped, or nothing. */
export function runningText({ running }: Pick<ProjectsDeletePreviewResponse, 'running'>): string {
	const agents = running.coordinators + running.jobs + running.workers;
	const parts = present(agents > 0 && countOf(agents, 'agent'), running.apps > 0 && countOf(running.apps, 'app'),
		running.terminals > 0 && countOf(running.terminals, 'terminal'), running.browserTabs > 0 && countOf(running.browserTabs, 'browser tab'));
	if (!parts.length) return '';
	const one = agents + running.apps + running.terminals + running.browserTabs === 1;
	return `${listOf(parts)} ${one ? 'is' : 'are'} running and will be stopped.`;
}
