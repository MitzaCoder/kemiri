import { isNotificationFailure } from '@kemiri/client';
import type { BoardTask, NotificationKind, Overview } from '@kemiri/protocol';
import type { TaskMascotKind } from './generated/task-mascot.js';

// Match the task-state priority: current problems and owner attention lead live work.
const overviewPriority: readonly TaskMascotKind[] = ['failed','answer_needed','steps_needed','review','clarifying','working','paused','blocked_by_task','waiting_outside','later','todo'];

/** Only this overview's requests and waits count. Historical failures and other coordinators are not current state. */
export function overviewMascotKind(snapshot: Overview, tasks: ReadonlyMap<string, BoardTask>): TaskMascotKind | undefined {
 const kinds = new Set<TaskMascotKind>();
 for (const row of snapshot.inFlight) {
  const task = tasks.get(row.requestId);
  if (task?.archived) continue;
  if (task?.state?.group === 'later' || task?.later) kinds.add('later');
  else if (task?.state && task.state.kind !== 'done' && task.state.kind !== 'dropped') kinds.add(task.state.kind);
 }
 for (const wait of snapshot.waiting) kinds.add(wait.kind === 'steps' ? 'steps_needed' : wait.kind === 'review' ? 'review' : 'answer_needed');
 if (snapshot.counts.running > 0 || snapshot.more.runningJobs.length) kinds.add('working');
 const current = overviewPriority.find(kind => kinds.has(kind));
 if (current) return current;
 // With no open work, a completed request is a real quiet state; an empty project has no state picture.
 if (snapshot.counts.open === 0 && snapshot.week.requests > 0) return 'done';
}

/** The event, not a later task lookup, describes what this popup is about. */
export function alertMascotKind(kind: NotificationKind): TaskMascotKind | undefined {
 if (isNotificationFailure(kind)) return 'failed';
 switch (kind) {
  case 'board_question': case 'login_prompt': return 'answer_needed';
  case 'task_steps': return 'steps_needed';
  case 'pull_review_requested':
  case 'task_review': return 'review';
  case 'reply': case 'worker_report': case 'thread_finished': case 'work_finished': case 'schedule_done': return 'done';
  case 'usage_limit_reached': return 'waiting_outside';
  case 'usage_drain_paused': return 'paused';
  // A warning about future drain and a group returning from Later do not describe one current state.
  default: return undefined;
 }
}
