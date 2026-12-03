import { expect, test } from 'bun:test';
import type { BoardTask, ProjectSummary } from '@kemiri/protocol';
import { taskMascots, type TaskMascotKind } from '../src/lib/generated/task-mascot.js';
import { isTaskMascotArrival, maxMovingTaskMascots, parseTaskMascotsPreference, projectMascotKind, taskMascotBudget, taskMascotKind, taskMascotLoops } from '../src/lib/task-mascot.js';

test('only live and attention states have coloured pictures; Later and archived override the underlying kind', () => {
 const expected = ['answer_needed','clarifying','failed','review','steps_needed','working'];
 const shown = Object.keys(taskMascots).filter(kind => kind !== 'later' && !!taskMascotKind({state:{kind,group:'in_progress',since:'',refs:[]}} as BoardTask));
 expect(shown.sort()).toEqual(expected);
 for (const kind of expected) {
  expect(taskMascotKind({state:{kind,group:'later',since:'',refs:[]}} as BoardTask)).toBeUndefined();
  expect(taskMascotKind({archived:true,state:{kind,group:'in_progress',since:'',refs:[]}} as BoardTask)).toBeUndefined();
 }
 expect(taskMascotKind(undefined)).toBeUndefined();
 expect(taskMascotKind({state:undefined})).toBeUndefined();
});

test('working and clarifying alone loop; attention nudges use generated finite durations', () => {
 expect(Object.keys(taskMascots).filter(kind => taskMascotLoops(kind as TaskMascotKind))).toEqual(['working','clarifying']);
 expect(taskMascots.answer_needed.arrivalMs).toBe(1200);
 expect(taskMascots.steps_needed.arrivalMs).toBe(1000);
 expect(taskMascots.review.arrivalMs).toBe(1300);
 expect(taskMascots.failed.arrivalMs).toBe(500);
 const previous = {identity:'list:T1', kind:'working' as const, stamp:'before', visible:true, motionAllowed:true};
 const next = {...previous,kind:'answer_needed' as const,stamp:'after'};
 expect(isTaskMascotArrival(previous,next,true)).toBe(true);
 expect(isTaskMascotArrival(undefined,next,true)).toBe(false);
 expect(isTaskMascotArrival(next,next,true)).toBe(false);
 expect(isTaskMascotArrival({...previous,visible:false},next,true)).toBe(false);
 expect(isTaskMascotArrival(previous,next,false)).toBe(false);
 expect(isTaskMascotArrival({...previous,motionAllowed:false},next,true)).toBe(false);
 expect(isTaskMascotArrival(previous,{...next,identity:'list:T2'},true)).toBe(false);
 expect(isTaskMascotArrival(previous,{...next,kind:'clarifying'},true)).toBe(false);
});

test('visible arrivals and loops share twelve slots, reduce motion and offscreen entries get none', () => {
 const entries = Array.from({length:65},(_,i)=>({id:i,kind:'working' as TaskMascotKind, visible:i<48,motionAllowed:true,arriving:false}));
 entries[30] = {...entries[30]!,kind:'review',arriving:true};
 entries[50] = {...entries[50]!,kind:'answer_needed',arriving:true};
 entries[0]!.motionAllowed=false;
 entries[1]!.kind='paused';
 const allowed = taskMascotBudget(entries,true);
 expect(allowed.size).toBe(maxMovingTaskMascots);
 expect(allowed.has(entries[30]!)).toBe(true);
 expect(allowed.has(entries[50]!)).toBe(false);
 expect(allowed.has(entries[0]!)).toBe(false);
 expect(allowed.has(entries[1]!)).toBe(false);
 expect(taskMascotBudget(entries,false).size).toBe(0);
 expect(taskMascotBudget(entries.map(entry=>({...entry,visible:false})),true).size).toBe(0);
});

test('the sidebar reflects its existing attention priority, not guessed task state', () => {
 const project = { id:'demo', state:'open', attention:{questions:1,runningWorkers:4,reviewTasks:2} } as ProjectSummary;
 expect(projectMascotKind(project)).toBe('answer_needed');
 project.attention!.questions=0;
 expect(projectMascotKind(project)).toBe('review');
 project.attention!.reviewTasks=0;
 expect(projectMascotKind(project)).toBe('working');
 project.attention!.runningWorkers=0;
 expect(projectMascotKind(project)).toBeUndefined();
 expect(projectMascotKind({...project,archived:true})).toBeUndefined();
});

test('task mascots default to on, and only the explicit off choice disables them', () => {
 expect(parseTaskMascotsPreference(null)).toBe(true);
 expect(parseTaskMascotsPreference('on')).toBe(true);
 expect(parseTaskMascotsPreference('garbage')).toBe(true);
 expect(parseTaskMascotsPreference('off')).toBe(false);
});
