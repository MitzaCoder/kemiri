import type { BoardTaskTimelineResponse } from '@kemiri/protocol';

export function showTaskReview(supported: boolean, delivery: BoardTaskTimelineResponse['delivery']): boolean {
	return supported && !!delivery?.commits.length;
}

// A deep link can also put the heading outside the viewport *below* the bar.
export function titleAboveBody(entry: Pick<IntersectionObserverEntry, 'rootBounds' | 'boundingClientRect'>): boolean {
	return !!entry.rootBounds && entry.boundingClientRect.bottom <= entry.rootBounds.top;
}
