import { goto } from '$app/navigation';
import { page } from '$app/state';
import type { CodeRoot } from '@kemiri/protocol';
import { withoutCodeRoute } from './code-tab-route.js';
import { fileFromUrl } from './file-location.js';
import { changesFromUrl, changesStartFromUrl, withChanges } from './project-changes.js';

export function openWorkingChanges(root: CodeRoot) {
	const from = withChanges(page.url);
	const target = withoutCodeRoute(new URL(page.url.href));
	return goto(withChanges(target, { kind: 'working', root }), {
		replace: !!fileFromUrl(page.url) || !!changesFromUrl(page.url) || changesStartFromUrl(page.url), reset: false, persistState: true,
		state: { ...page.state, changesFrom: fileFromUrl(page.url) ? page.state.filesFrom : from },
	});
}
