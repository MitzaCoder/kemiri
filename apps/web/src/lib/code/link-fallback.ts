import { validFilePath, type FilesFindResponse } from '@kemiri/protocol';

/** An incomplete inventory cannot establish that a match is unique. */
export function codeLinkSuffixMatches(path: string, response: Omit<FilesFindResponse, 'type' | 'id'>) {
	if (!response.suffixMatch || response.cancelled) return;
	const paths = response.entries.filter(entry => entry.kind === 'file' && validFilePath(entry.path) && entry.path.endsWith(`/${path}`)).map(entry => entry.path);
	return { paths, truncated: response.truncated, unique: !response.truncated && response.matchCount === 1 && paths.length === 1 ? paths[0] : undefined };
}
