import type { BoardTask, ProjectSummary } from '@kemiri/protocol';
import { taskMascots, type TaskMascotKind } from './generated/task-mascot.js';
import { projectAttentionActions } from './sidebar-attention.js';
import { maxLoopingWorkers } from './worker-motion.js';

export const TASK_MASCOTS_STORAGE_KEY = 'kemiri.task-mascots.v1';
export const maxMovingTaskMascots = maxLoopingWorkers;
export function parseTaskMascotsPreference(stored: string | null): boolean { return stored !== 'off'; }

/** Later is an overlay. Never let its underlying attention state colour a quiet row. */
export function taskMascotKind(task: Pick<BoardTask, 'state' | 'archived'> | undefined): TaskMascotKind | undefined {
 const state = task?.state;
 return !task?.archived && state && state.group !== 'later' && !taskMascots[state.kind].quietRow ? state.kind : undefined;
}

/** No board watch is needed for the projects sidebar. Its current attention ordering wins. */
export function projectMascotKind(project: ProjectSummary): TaskMascotKind | undefined {
 if (project.archived) return undefined;
 const action = projectAttentionActions(project)[0];
 if (action) {
  switch (action.kind) {
   case 'question': case 'warning': return 'answer_needed';
   case 'steps': return 'steps_needed';
   case 'review': return 'review';
   default: return 'failed';
  }
 }
 if (project.activity?.coordinator === 'working' || (project.attention?.runningWorkers ?? project.activity?.runningWorkers ?? 0) > 0) return 'working';
}

export function taskMascotLoops(kind: TaskMascotKind | undefined): boolean {
 return !!kind && taskMascots[kind].rowLoop && taskMascots[kind].arrivalMs === 0;
}

export type MascotMotionInput = { kind?: TaskMascotKind; identity: string; stamp?: string; motionAllowed: boolean };
export function isTaskMascotArrival(previous: (MascotMotionInput & { visible: boolean }) | undefined, next: MascotMotionInput, motionAllowed: boolean): boolean {
 return !!previous && previous.identity === next.identity && previous.visible && previous.motionAllowed && next.motionAllowed
  && !!next.kind && taskMascots[next.kind].arrivalMs > 0 && (previous.kind !== next.kind || previous.stamp !== next.stamp) && motionAllowed;
}

export type MascotMotionCandidate = { visible: boolean; kind?: TaskMascotKind; motionAllowed: boolean; arriving: boolean };
/** Active arrivals get priority, visible loops fill the remaining slots. No offscreen queue. */
export function taskMascotBudget<T extends MascotMotionCandidate>(entries: readonly T[], motionAllowed: boolean): Set<T> {
 if (!motionAllowed) return new Set();
 const candidates = entries.filter(entry => entry.visible && entry.motionAllowed && entry.kind);
 return new Set([...candidates.filter(entry => entry.arriving), ...candidates.filter(entry => !entry.arriving && taskMascotLoops(entry.kind))].slice(0,maxMovingTaskMascots));
}
