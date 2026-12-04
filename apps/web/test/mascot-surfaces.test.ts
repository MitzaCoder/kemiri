import { expect, test } from 'bun:test';
import type { BoardTask, Overview } from '@kemiri/protocol';
import { NOTIFICATION_FAILURE_KINDS } from '@kemiri/protocol';
import { alertMascotKind, overviewMascotKind } from '../src/lib/mascot-surfaces.js';

function snapshot(overrides: Partial<Overview> = {}): Overview {
 return { type:'overview', asOf:'2026-01-01T00:00:00Z', scope:{projectId:'sample',coordinatorId:'main'},
  counts:{open:2,running:1,waitingOnOwner:0}, waiting:[], inFlight:[{requestId:'T1',heldUp:false},{requestId:'T2',heldUp:false}],
  week:{requests:0,parts:0,perDay:[],sentBack:0,reopened:0},
  more:{heldUpTodayMs:0,statusTimes:[],runs:{started:0,failed:99,stopped:0,tasksWithMultipleRuns:0,workerMs:0},questions:{asked:0,answered:0},checks:{passed:0,failed:0},runningJobs:[]},
  estimateInputs:{completed:[]}, ...overrides };
}
function task(id:string,kind:NonNullable<BoardTask['state']>['kind'],group:NonNullable<BoardTask['state']>['group'] = 'in_progress'): BoardTask {
 return {id,state:{kind,group,since:'2026-01-01T00:00:00Z',refs:[]}} as BoardTask;
}
function wait(kind:Overview['waiting'][number]['kind']): Overview['waiting'][number] { return {kind,taskId:null,requestId:null,since:'2026-01-01T00:00:00Z',holdsParts:0}; }

test('overview chooses the most urgent current scoped state, not other coordinators or historical failures',()=>{
 const tasks=new Map([['T1',task('T1','working')],['T2',task('T2','review','needs_you')],['T3',task('T3','failed','needs_you')]]);
 expect(overviewMascotKind(snapshot(),tasks)).toBe('review');
 expect(overviewMascotKind(snapshot({waiting:[wait('question')]}),tasks)).toBe('answer_needed');
 tasks.set('T2',task('T2','failed','needs_you'));
 expect(overviewMascotKind(snapshot({waiting:[wait('question')]}),tasks)).toBe('failed');
 tasks.set('T2',task('T2','failed','later'));
 expect(overviewMascotKind(snapshot(),tasks)).toBe('working');
});

test('overview uses real quiet states and does not invent one for an empty scope',()=>{
 const quiet=snapshot({counts:{open:1,running:0,waitingOnOwner:0},inFlight:[{requestId:'T2',heldUp:false}]});
 const tasks=new Map([['T2',task('T2','blocked_by_task','waiting')]]);
 expect(overviewMascotKind(quiet,tasks)).toBe('blocked_by_task');
 tasks.set('T2',task('T2','review','later'));
 expect(overviewMascotKind(quiet,tasks)).toBe('later');
 const empty=snapshot({counts:{open:0,running:0,waitingOnOwner:0},inFlight:[]});
 expect(overviewMascotKind(empty,tasks)).toBeUndefined();
 expect(overviewMascotKind({...empty,week:{...empty.week,requests:1}},tasks)).toBe('done');
 expect(overviewMascotKind({...empty,more:{...empty.more,runningJobs:['live-job']}},tasks)).toBe('working');
});

test('popup picture describes the event rather than misrepresenting an aggregate or future state',()=>{
 for(const kind of NOTIFICATION_FAILURE_KINDS) expect(alertMascotKind(kind)).toBe('failed');
 expect(alertMascotKind('board_question')).toBe('answer_needed');
 expect(alertMascotKind('login_prompt')).toBe('answer_needed');
 expect(alertMascotKind('task_steps')).toBe('steps_needed');
 expect(alertMascotKind('task_review')).toBe('review');
 for(const kind of ['reply','worker_report','work_finished','thread_finished','schedule_done'] as const) expect(alertMascotKind(kind)).toBe('done');
 expect(alertMascotKind('usage_limit_reached')).toBe('waiting_outside');
 expect(alertMascotKind('usage_drain_paused')).toBe('paused');
 expect(alertMascotKind('usage_drain_warning')).toBeUndefined();
 expect(alertMascotKind('later_back')).toBeUndefined();
});
