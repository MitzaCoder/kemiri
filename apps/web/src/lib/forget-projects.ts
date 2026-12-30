/** Everything this tab and this browser hold about deleted projects of one computer: in memory first, then stored. */
import { alerts } from './alerts.svelte.js';
import { forgetAttachmentImages } from './chat/attachment-images.js';
import { loadedPictures } from './chat/page-feed.svelte.js';
import { closeProjectBrowserCards } from './close-browser-notifications.js';
import { notifications } from './notifications.svelte.js';
import { forgetStoredProjects, forgetTerminalTabs, forgetVideoPlaces } from './project-device-data.js';
import { projectsNav } from './projects-nav.svelte.js';
import { forgetTaskSearches } from './task-search.svelte.js';

export function forgetProjects(backendId: string, projectIds: ReadonlySet<string>, names: { deleted: readonly string[]; others: readonly string[] }): void {
	if (!projectIds.size) return;
	const gone = (id: string) => projectIds.has(id);
	projectsNav.forgetProjects(backendId, gone);
	forgetTaskSearches(backendId, gone);
	alerts.forgetProjects(backendId, gone);
	notifications.forgetProjects(backendId, gone);
	forgetAttachmentImages(backendId, gone);
	// Pictures are kept by page, without their project. The others load theirs again.
	loadedPictures.clear();
	void closeProjectBrowserCards(backendId, gone);
	try {
		forgetStoredProjects(localStorage, backendId, gone);
		forgetVideoPlaces(localStorage, projectIds);
		for (const name of names.deleted) forgetTerminalTabs(localStorage, backendId, name, names.others);
	} catch { /* Optional storage. */ }
}
