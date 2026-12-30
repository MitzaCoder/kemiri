/** The project on screen and this many others keep their chats. */
export const KEPT_PROJECTS = 4;

type Kept = { key: string };

/** The projects whose chats stay, least recent first and the one on screen last. `valid` drops deleted ones and signed-out computers. */
export function keepProjects<Project extends Kept>(kept: readonly Project[], shown: Project | undefined, valid: (project: Project) => boolean, limit = KEPT_PROJECTS): readonly Project[] {
	const others = kept.filter(project => project !== shown && project.key !== shown?.key && valid(project));
	const next = shown ? [...others.slice(-(limit - 1)), shown] : others.slice(-(limit - 1));
	return next.length === kept.length && next.every((project, index) => project === kept[index]) ? kept : next;
}
