import { getContext, setContext } from 'svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import type { CodeReference, CodeRoot, CodeContextAnchor } from '@kemiri/protocol';
import { citationHref } from './code-citation.js';
import { citationAnchor } from './code-chips.js';
import { useCodeTabNavigation } from './code-tab-navigation.svelte.js';
import { codeResumeRoute } from './code-resume.js';
import { fileTabHref, withoutCodeRoute } from './code-tab-route.js';
import { fileFromUrl, type FileLocation } from './file-location.js';

const context = Symbol('file navigation');
/** `supported` says whether text may show file links. A hidden chat keeps its links as they were, for when it is shown again. */
export function provideFilesNavigation(available: () => boolean, root: () => CodeRoot, checkout: () => string | undefined, supported = available) {
	const tabs=useCodeTabNavigation();
	let shownAt = page.url.href;
	const address = $derived.by(() => available() ? shownAt = page.url.href : shownAt);
	const navigation = {
		available, supported, root, checkout,
		href(path: string, line?: number) { return fileTabHref(new URL(page.url.href), { root: root(), path, line }); },
		referenceHref(reference: CodeReference, anchors: readonly CodeContextAnchor[] = []) { return citationHref(new URL(address), reference, anchors, root()); },
		openReference(reference: CodeReference, anchors: readonly CodeContextAnchor[] = []) {
   if(tabs&&codeResumeRoute(new URL(page.url.href)))return tabs.openHref(navigation.referenceHref(reference,anchors));
   if (citationAnchor(reference, anchors)) return goto(navigation.referenceHref(reference, anchors), { replace: true, reset: false, persistState: true, state: page.state });
   return navigation.open(reference.path, reference.line, false, root(), reference.endLine, reference.commit);
  },
		open(path = '', line?: number, search = false, checkoutRoot?: CodeRoot, endLine?: number, commit?: string) {
			const from = withoutCodeRoute(new URL(page.url.href));
			const openFile=fileFromUrl(page.url);
   if(tabs&&path&&!search&&codeResumeRoute(new URL(page.url.href)))return tabs.openFile({root:checkoutRoot??openFile?.root??root(),path,line,endLine,commit});
			return goto(fileTabHref(new URL(page.url.href), { root: checkoutRoot ?? openFile?.root ?? root(), path, line, endLine, commit }), { replace: !!codeResumeRoute(new URL(page.url.href)), reset: false, persistState: true,
				state: { ...page.state, filesFrom: openFile ? page.state.filesFrom : from.pathname+from.search+from.hash, searchFiles: search, resumeCode: false } });
		},
	};
	setContext(context, navigation);
	return navigation;
}
export type FilesNavigation = ReturnType<typeof provideFilesNavigation>;
export const useFilesNavigation = () => getContext<FilesNavigation | undefined>(context);
export function selectFileLocation(file: FileLocation): Promise<void> {
	return goto(fileTabHref(new URL(page.url.href), file), { replace: !!codeResumeRoute(new URL(page.url.href)), reset: false, persistState: true, state: { ...page.state, resumeCode: false } });
}
export function closeFiles(): void {
	const target=withoutCodeRoute(new URL(page.url.href));
	const back=target.pathname+target.search+target.hash;
	void goto(back, { replace: true, reset: false, persistState: true, state: page.state });
}

