/**
 * The projects sidebar's live state: whether the desktop sidebar is a wide panel or the
 * narrow icon rail, whether the drawer is open on a narrow screen, and the stamps unread
 * marks come from. Runes, so the layout, the sidebar and every page header share one state.
 *
 * Everything that can be decided without state lives in `projects.ts`.
 */
import { coordinatorStorageKey, readCoordinatorPreference, saveCoordinatorPreference } from './coordinators.js';
import type { ProjectActivity } from "@kemiri/protocol";
import {
	loadProjectSeens,
	loadProjectsNavState,
	projectSeenStamp,
	saveProjectSeens,
	saveProjectsNavState,
	seenIsNewer,
	type ProjectSeen,
	type ProjectSeens,
} from "./projects.ts";

class ProjectsNavigation {
	/** The desktop sidebar's shape: a wide panel, or the icon rail. Remembered per browser. */
	collapsed = $state(false);
	/** The narrow screen's drawer, opened from a page header. Never restored: a drawer covers the page. */
	drawerOpen = $state(false);
	/** The reply each project had reached when this browser last showed it, keyed by `projectSeenKey`. */
	seens = $state<ProjectSeens>({});

	#coordinatorSeens = $state<Record<string, string>>({});
	coordinatorSeen(key: string): string | null { return this.#coordinatorSeens[key] ?? readCoordinatorPreference(key); }
	markCoordinatorSeen(key: string, at: string) {
		const seen = this.coordinatorSeen(key);
		if (seen && seen >= at) return;
		this.#coordinatorSeens = { ...this.#coordinatorSeens, [key]: at };
		saveCoordinatorPreference(key, at);
	}

	#lastCoordinators = $state<Record<string, string>>({});
	lastCoordinator = (key: string): string | null => this.#lastCoordinators[key] ?? readCoordinatorPreference(key);
	rememberCoordinator(key: string, id: string) {
		if (this.#lastCoordinators[key] === id) return;
		this.#lastCoordinators = { ...this.#lastCoordinators, [key]: id };
		saveCoordinatorPreference(key, id);
	}

	forgetCoordinator(backend: string, project: string, id: string) {
		const key = (field: string) => coordinatorStorageKey(backend, project, field);
		delete this.#coordinatorSeens[key(`seen:${id}`)];
		if (this.lastCoordinator(key('last')) === id) delete this.#lastCoordinators[key('last')];
		try {
			if (localStorage.getItem(key('last')) === id) localStorage.removeItem(key('last'));
			for (const field of ['scope', 'seen']) localStorage.removeItem(key(`${field}:${id}`));
		} catch { /* Optional storage. */ }
	}

	/** Deleted projects, before their stored keys go: the next save would write these back. */
	forgetProjects(backendId: string, gone: (projectId: string) => boolean) {
		const owned = (key: string, prefix: string, separator: string) => {
			const [backend, project] = key.slice(prefix.length).split(separator);
			return key.startsWith(prefix) && backend === encodeURIComponent(backendId) && project !== undefined && gone(decodeURIComponent(project));
		};
		const without = <T>(record: Record<string, T>, prefix: string, separator: string) =>
			Object.fromEntries(Object.entries(record).filter(([key]) => !owned(key, prefix, separator)));
		this.seens = without(this.seens, '', '/');
		this.#coordinatorSeens = without(this.#coordinatorSeens, 'aiki.coordinators.v1:', ':');
		this.#lastCoordinators = without(this.#lastCoordinators, 'aiki.coordinators.v1:', ':');
	}

	#loaded = false;

	/** Read what this browser remembers. Safe to call from every screen's onMount. */
	load(): void {
		if (this.#loaded) return;
		this.#loaded = true;
		this.collapsed = loadProjectsNavState().collapsed;
		this.seens = loadProjectSeens();
	}

	toggleCollapsed(): void {
		this.setCollapsed(!this.collapsed);
	}

	setCollapsed(collapsed: boolean): void {
		this.collapsed = collapsed;
		saveProjectsNavState({ collapsed });
	}

	openDrawer(): void {
		this.drawerOpen = true;
	}

	closeDrawer(): void {
		this.drawerOpen = false;
	}

	toggleDrawer(): void {
		this.drawerOpen = !this.drawerOpen;
	}

	setDrawer(open: boolean): void {
		this.drawerOpen = open;
	}

	/** The reply this browser last showed for a project, if it has shown it. */
	seen(key: string): ProjectSeen | undefined {
		return this.seens[key];
	}

	/**
	 * Remember that this browser is showing a project's latest reply. Called while the
	 * project's screen is open, so a reply pushed live is read as it arrives, and a mark
	 * never moves back when an older state arrives late.
	 */
	markSeen(key: string, activity: ProjectActivity | undefined): void {
		const stamp = projectSeenStamp(activity);
		if (stamp === undefined || !seenIsNewer(stamp, this.seens[key])) return;
		this.seens = { ...this.seens, [key]: stamp };
		saveProjectSeens(this.seens);
	}
}

export const projectsNav = new ProjectsNavigation();
