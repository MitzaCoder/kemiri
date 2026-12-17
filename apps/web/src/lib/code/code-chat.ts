import { fileFromUrl } from './file-location.js';
import { changesFromUrl, changesStartFromUrl } from './project-changes.js';
import { taskFromUrl } from '../tasks.js';
import { taskReviewSupported } from './task-code-review.js';
import { coordinatorOfThread, taskCoordinator } from '../coordinators.js';
import type { BoardTask, ThreadSummary } from '@kemiri/protocol';

export function codeViewOpen(url: { searchParams: Pick<URLSearchParams, 'get' | 'has'> }, features: readonly string[] = []): boolean {
	const source = changesFromUrl(url);
	return !!(features.includes('project-files') && fileFromUrl(url) ||
		features.includes('pull-diffs') && (url.searchParams.has('pull') || url.searchParams.has('pullReview')) ||
		(source?.kind === 'working' ? features.includes('project-changes-working') : source && features.includes('project-changes')) ||
		changesStartFromUrl(url) && taskReviewSupported(features));
}

export function codeTaskId(url: { searchParams: Pick<URLSearchParams, 'get' | 'has'> }): string | undefined {
	const source = changesFromUrl(url);
	return source?.kind === 'task' ? source.taskId : taskFromUrl(url) ?? undefined;
}

export function codeChatRecipient(taskId: string | undefined, tasks: readonly BoardTask[], routeThread: string): string {
	const task = tasks.find(task => task.id === taskId);
	return task ? taskCoordinator(task) : routeThread;
}

/** Pull review's alternative recipient is always a coordinator, never a background job. */
export function pullChatCoordinator(taskId: string | undefined, tasks: readonly BoardTask[], routeThread: string, threads: readonly ThreadSummary[]): string {
 const task = tasks.find(task => task.id === taskId);
 return task ? taskCoordinator(task) : coordinatorOfThread(routeThread, threads);
}

export function dockWidth(width: number, codeViewWidth: number): number {
 const maximum = Math.max(0, Math.floor(codeViewWidth / 2));
 const minimum = Math.min(320, maximum);
 return Math.round(Math.max(minimum, Math.min(width, maximum)));
}

export function codeChatStatus(input: { needsYou?: boolean; error?: boolean; busy?: boolean; tool?: string; reply?: string; unread?: boolean }): string {
	if (input.needsYou) return 'Needs you';
	if (input.error) return 'Error · open chat';
	if (input.busy) return input.tool ? `Working · ${input.tool}` : 'Working';
	if (input.reply) return `${input.unread ? 'New · ' : ''}${input.reply.trim().replace(/\s+/g, ' ')}`;
	return 'Chat';
}

export function chatShortcut(event: Pick<KeyboardEvent, 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'repeat'>): boolean {
	return event.code === 'KeyM' && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.repeat;
}

/** Focus the code's close control when it replaces the conversation view. */
export function focusCodeView(element: HTMLElement, initialFocus?: () => void) {
	const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
	const frame = requestAnimationFrame(() => {
		if (initialFocus) initialFocus();
		else element.querySelector<HTMLElement>('[aria-label="Close files"], [aria-label="Close changes"]')?.focus();
	});
	return { destroy() {
		cancelAnimationFrame(frame);
		if (opener?.isConnected) requestAnimationFrame(() => opener.focus());
	} };
}
