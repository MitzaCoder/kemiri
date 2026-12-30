/** The project on screen and this many others keep their chats. */
export const KEPT_PROJECTS = 4;

type Kept = { key: string };
type Computer = { projectsLoaded: boolean; projects: readonly { id: string }[]; projectDeletions: { removed: ReadonlyMap<string, unknown> } };

/** Deleted, or missing from a list the computer has answered. A computer that is only offline keeps the list it had. */
export function projectGone(computer: Computer, projectId: string): boolean {
	return computer.projectDeletions.removed.has(projectId) || (computer.projectsLoaded && !computer.projects.some(project => project.id === projectId));
}

/** The projects whose chats stay, least recent first and the one on screen last. `valid` drops deleted ones and signed-out computers. */
export function keepProjects<Project extends Kept>(kept: readonly Project[], shown: Project | undefined, valid: (project: Project) => boolean, limit = KEPT_PROJECTS): readonly Project[] {
	const others = kept.filter(project => project !== shown && project.key !== shown?.key && valid(project));
	const next = shown ? [...others.slice(-(limit - 1)), shown] : others.slice(-(limit - 1));
	return next.length === kept.length && next.every((project, index) => project === kept[index]) ? kept : next;
}
