import { redirect } from '@sveltejs/kit';

// Old bookmarks to the cross-project list.
export function load(): never {
	redirect(307, '/');
}
