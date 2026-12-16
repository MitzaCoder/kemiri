import type { ConversationPageResponse } from '@kemiri/protocol';

export type Chapter = NonNullable<ConversationPageResponse['chapters']>[number];
export type ChapterSource = {
	active: boolean;
	first?: number;
	page?: (before?: number) => Promise<ConversationPageResponse>;
};

/** Offsets relative to the landing line. Two pixels absorb fractional layout and scroll rounding. */
export function chapterPosition(offsets: number[]) {
	return {
		current: Math.max(0, offsets.findLastIndex(y => y <= 2)),
		previous: offsets.findLastIndex(y => y < -2),
		next: offsets.findIndex(y => y > 2),
	};
}
