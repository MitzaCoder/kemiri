import type { ProjectSkill } from '@kemiri/protocol';
import type { BackendConnection } from '#lib/harness.svelte.js';
import { ProjectSkillChoices, type SkillChoicesSnapshot, type SkillPatch } from '#lib/project-skills.js';

/**
 * One project's skills, read once and kept current: the Skills tab shows and changes them, and the message box offers
 * the ones that can be picked. Nothing is read until `ensure` is called, so a chat nobody opens skills in costs nothing.
 */
export class ProjectSkills {
  snapshot = $state<SkillChoicesSnapshot>({ skills: [], loaded: false, saving: false, saved: false, error: '' });
  #choices: ProjectSkillChoices;
  #stop?: () => void;
  constructor(private readonly backend: BackendConnection, private readonly projectId: string) {
    this.#choices = new ProjectSkillChoices({
      modes: backend.supports('skill-modes'),
      get: async () => (await backend.client.getProjectSkills(projectId)).skills,
      set: async changes => (await backend.client.setProjectSkills(projectId, changes)).skills,
      changed: next => { this.snapshot = next; },
    });
  }
  get skills(): ProjectSkill[] { return this.snapshot.skills; }
  /** Starts following the backend and reads the list the first time. */
  ensure(): void {
    if (this.#stop === undefined) {
      this.#stop = this.backend.client.onProjectSkillsChanged(event => { if (event.projectId === this.projectId) void this.#choices.refresh(); });
    }
    if (!this.snapshot.loaded && this.backend.connection.status === 'ready') void this.#choices.refresh();
  }
  refresh(): Promise<void> { return this.#choices.refresh(); }
  change(name: string, patch: SkillPatch): void { this.#choices.change(name, patch); }
  async text(name: string) { return this.backend.client.getProjectSkillText(this.projectId, name); }
  dispose(): void { this.#stop?.(); this.#stop = undefined; this.#choices.dispose(); }
}
