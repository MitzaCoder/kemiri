import { expect, test } from 'bun:test';
import type { ThreadSummary } from '@kemiri/protocol';
import { conversationChoices, conversationMenuIndex, coordinatorQuietLine, FAILURE_LINE_FALLBACK, switcherJob } from '../src/lib/conversation-switcher.ts';
const now = Date.parse('2026-11-16T12:00:00Z');
const job = (id: string, state: ThreadSummary['state'], age = 0): ThreadSummary => ({ id, title: id, state, archived: false, main: false, updatedAt: new Date(now - age).toISOString(), finishedAt: null } as ThreadSummary);

test('one list, Main chat first, state order and current marker independent of origin', () => {
 const threads = [job('paused','paused'),job('done','finished'),job('working','working'),job('failed','failed'),job('question','needs_you'),job('old','stopped',25*3600000),{...job('archived','working'),archived:true}, {...job('main','paused'),main:true}];
 const main = conversationChoices(threads,'demo','p',undefined,now);
 const inside = conversationChoices(threads,'demo','p','question',now);
 expect(main.main).toEqual({title:'Main chat',href:'/b/demo/projects/p',current:true});
 expect(inside.main.current).toBe(false);
 expect(main.visible.map(row=>row.title)).toEqual(['question','failed','working','paused','done']);
 expect(inside.visible.map(row=>row.href)).toEqual(main.visible.map(row=>row.href));
 expect(inside.visible.filter(row=>row.current).map(row=>row.title)).toEqual(['question']);
 expect(main.visible.every(row=>!row.current)).toBe(true);
 expect(main.finished.map(row=>row.title)).toEqual(['old']);
 expect(main.visible[0]!.href).toBe('/b/demo/projects/p/threads/question');
});

test('24 hour boundary stays visible, older settled rows fold even when current', () => {
 const list = conversationChoices([job('edge','finished',24*3600000),job('older','finished',24*3600000+1),job('paused','paused',48*3600000)],'b','p','older',now);
 expect(list.visible.map(row=>row.title)).toEqual(['paused','edge']);
 expect(list.finished[0]!.current).toBe(true);
});

test('keyboard arrows wrap, Home/End jump, Enter and Escape retain native activation/dismissal', () => {
 expect(conversationMenuIndex('ArrowDown',-1,5)).toBe(0);
 expect(conversationMenuIndex('ArrowDown',4,5)).toBe(0);
 expect(conversationMenuIndex('ArrowUp',0,5)).toBe(4);
 expect(conversationMenuIndex('ArrowUp',-1,5)).toBe(4);
 expect(conversationMenuIndex('Home',3,5)).toBe(0);
 expect(conversationMenuIndex('End',0,5)).toBe(4);
 for(const key of ['Enter','Escape','Tab']) expect(conversationMenuIndex(key,1,5)).toBeUndefined();
 expect(conversationMenuIndex('ArrowDown',0,0)).toBeUndefined();
});

test('header removes Background action; title owns counts and menu semantics at every width', async () => {
 const header = await Bun.file(new URL('../src/lib/components/ProjectChat.svelte',import.meta.url)).text();
 const switcher = await Bun.file(new URL('../src/lib/components/ConversationSwitcher.svelte',import.meta.url)).text();
 expect(header).not.toContain("label: 'Background jobs'");
 expect(header).not.toContain("id: 'background',");
 expect(header).toContain('{#if supportsThreads}');
 expect(header).toContain('counts={jobCounts}');
 expect(switcher).toContain('aria-haspopup="menu"');
 expect(switcher).not.toContain('aria-pressed');
 expect(switcher).toContain('aria-keyshortcuts="Alt+J"');
 expect(switcher).toContain('{counts.needsYou} needs you');
 expect(switcher).toContain('{counts.working} working');
 expect(switcher).toContain("label: 'All jobs'");
});

test('a coordinator\'s quiet line starts with open requests, else open tasks, and names activity only while it works', () => {
 const base = { id: 'a', title: 'A', status: 'idle', runningWorkers: 0, openQuestions: 0, current: null, main: false, kind: 'coordinator' } as unknown as ThreadSummary;
 expect(coordinatorQuietLine({ ...base, openTasks: 5 })).toBe('5 open');
 expect(coordinatorQuietLine({ ...base, openTasks: 5 }, 2)).toBe('2 open');
 expect(coordinatorQuietLine({ ...base, openTasks: 0 })).toBe('All clear');
 expect(coordinatorQuietLine(base)).toBe('');
 expect(coordinatorQuietLine({ ...base, openTasks: 3, status: 'running', current: 'Rebuilding checkout' })).toBe('3 open · Rebuilding checkout');
 expect(coordinatorQuietLine({ ...base, openTasks: 0, status: 'running', current: null })).toBe('Working');
 expect(coordinatorQuietLine({ ...base, openTasks: 1, held: true, current: 'Old line' })).toBe('1 open · Paused');
 expect(coordinatorQuietLine({ ...base, openTasks: 2, archived: true })).toBe('2 open · Archived');
});

test('a job is one line; only Failed and Needs you add a word and a plain sentence, never the raw error', () => {
 const failed = { ...job('f', 'failed', 3 * 3600000), failure: '429 {"error":"raw provider text"}', failureLine: 'The monthly spend limit was reached. Message it to try again.' } as ThreadSummary;
 const view = switcherJob(failed, [], now);
 expect(view).toMatchObject({ word: 'Failed', glyph: 'failed', age: '3h', line: 'The monthly spend limit was reached. Message it to try again.' });
 expect(switcherJob({ ...failed, failureLine: undefined } as ThreadSummary, [], now).line).toBe(FAILURE_LINE_FALLBACK);
 const asking = { ...job('q', 'needs_you'), openQuestions: 1 } as ThreadSummary;
 expect(switcherJob(asking, [{ id: 'Q1', status: 'open', threadId: 'q', text: 'Which copies should I keep?' } as never], now)).toMatchObject({ word: 'Needs you', line: 'Which copies should I keep?' });
 for (const state of ['working', 'paused', 'finished'] as const) expect(switcherJob(job('x', state), [], now)).toMatchObject({ word: undefined, line: undefined });
 expect(switcherJob(job('x', 'finished'), [], now)).toMatchObject({ settled: true, glyph: 'finished' });
});
