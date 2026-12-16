import { expect, test } from 'bun:test';
import { chapterPosition } from '../src/lib/chat/chapters.ts';

test('chapter stops at, between and before loaded messages', () => {
	for (const [offsets, current, previous, next] of [
		[[-200,-20,90],1,1,2], [[-200,1,90],1,0,2], [[0,90],0,-1,1],
		[[-Infinity,90],0,0,1], [[-200,-4],1,1,-1],
	] as const) expect(chapterPosition([...offsets])).toEqual({current, previous, next});
});
