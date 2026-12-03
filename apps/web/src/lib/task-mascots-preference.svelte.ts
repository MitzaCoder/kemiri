import { TASK_MASCOTS_STORAGE_KEY, parseTaskMascotsPreference } from './task-mascot.js';
function stored(): boolean {
 try { return parseTaskMascotsPreference(typeof window === 'undefined' ? null : localStorage.getItem(TASK_MASCOTS_STORAGE_KEY)); }
 catch { return true; }
}
class TaskMascotsPreference {
 enabled = $state(stored());
 constructor() {
  if (typeof window !== 'undefined') window.addEventListener('storage', event => {
   if (event.key === TASK_MASCOTS_STORAGE_KEY || event.key === null) this.enabled = stored();
  });
 }
 set(enabled: boolean): void {
  this.enabled = enabled;
  try { localStorage.setItem(TASK_MASCOTS_STORAGE_KEY, enabled ? 'on' : 'off'); } catch { /* Keep the choice in memory. */ }
 }
}
export const taskMascotsPreference = new TaskMascotsPreference();
