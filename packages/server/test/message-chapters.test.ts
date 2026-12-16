import { test, expect } from 'bun:test';
import { messageChapter } from '../src/message-chapters.ts';
import { OWNER_CHAT_ENTRY } from '../src/wire.ts';

function chapter(content: unknown, kind = OWNER_CHAT_ENTRY, data = {}) {
	return messageChapter({id: 12, conversationId: 1, kind, data, model: [{role:'user',timestamp:123,content}]} as unknown as Parameters<typeof messageChapter>[0]);
}
test('chapter text uses owner words and excludes injected or queued notes', () => {
	expect(chapter('Hello','pi.user')?.preview).toBe('Hello');
	expect(chapter('Hello','pi.user',{harnessInput:'board'})).toBeUndefined();
	expect(chapter('Hello','pi.inbox')).toBeUndefined();
	expect(chapter('Hello','pi.assistant')).toBeUndefined();
	expect(chapter('Routing instructions', OWNER_CHAT_ENTRY, {ownerQuestion:'> First\n> second\n\nMy question'} )?.preview).toBe('My question');
	expect(chapter('Quote 1:\n> Old reply\nComment 1:\n| Change this\n\nMessage:\nThen show me')?.preview).toBe('Change this Then show me');
	expect(chapter('[task T12] Edit this')?.taskId).toBe('T12');
	expect(chapter([{type:'image'}])?.preview).toBe('1 picture');
});
