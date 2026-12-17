/** Pure words and choices for the wide pull request screen: the glance line, the reading start and the reading order. */
/** The line under the title: state, checks, review and size, always in sight. Pure, so it can be tested. */
export function glanceParts(input: { state: string; checks: string; review: string; additions?: number; deletions?: number; files?: number }): { state: string; checks: string; review: string; size: string } {
 const state = input.state ? input.state[0]!.toUpperCase() + input.state.slice(1) : 'Open';
 const size = input.additions === undefined || input.deletions === undefined ? '' : `+${input.additions} −${input.deletions} in ${input.files ?? 0} ${input.files === 1 ? 'file' : 'files'}`;
 return { state, checks: input.checks, review: input.review, size };
}

/** "Keep reading · file" once reading has started, "Start reading" before. */
export function readingLabel(started: boolean, fileName?: string): string {
 return started && fileName ? `Keep reading · ${fileName}` : 'Start reading';
}

/** Where Start reading goes: the first file of the pre-read order when there is one, else the first text file. */
export function readingStart(order: readonly string[], files: readonly { path: string; binary?: boolean }[]): string | undefined {
 return order.find(path => files.some(file => file.path === path)) ?? (files.find(file => !file.binary) ?? files[0])?.path;
}

/** Small numbers for the file list: the pre-read's order, 1-based, for files that are in the current list. */
export function readingOrderRanks(order: readonly string[]): Map<string, number> {
 return new Map(order.map((path, index) => [path, index + 1] as const));
}

export const ordinal = (n: number): string => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10 > 3 ? 0 : n % 10] ?? 'th'));

/** The review in a few words for the glance line: "Approved by 2, waiting on 1". Names stay on the Overview. */
export function reviewGlance(reviews: { approvedBy: readonly string[]; changesRequestedBy: readonly string[]; waitingOn: readonly string[]; decision?: string | null }): string {
 const parts: string[] = [];
 if (reviews.changesRequestedBy.length) parts.push(`changes requested by ${reviews.changesRequestedBy.length}`);
 if (reviews.approvedBy.length) parts.push(`approved by ${reviews.approvedBy.length}`);
 if (reviews.waitingOn.length) parts.push(`waiting on ${reviews.waitingOn.length}`);
 if (!parts.length) parts.push(reviews.decision === 'approved' ? 'approved' : reviews.decision === 'review_required' ? 'needs a review' : 'no reviews yet');
 const text = parts.join(', ');
 return text[0]!.toUpperCase() + text.slice(1);
}
