import type { ProjectSkill, SkillMode, SkillRole } from '@kemiri/protocol';

/** The four ways a skill can be used, from the one that does least to the one that does most. */
export const SKILL_MODES: readonly SkillMode[] = ['never', 'command', 'automatic', 'always'];
/** A backend without `skill-modes` only knows on and off. */
export const LEGACY_SKILL_MODES: readonly SkillMode[] = ['never', 'automatic'];
export const SKILL_ROLES: readonly { id: SkillRole; label: string }[] = [
  { id: 'coordinator', label: 'Coordinator' }, { id: 'workers', label: 'Workers' }, { id: 'background', label: 'Jobs' }
];
const ALL_ROLES: SkillRole[] = SKILL_ROLES.map(role => role.id);

export const SKILL_MODE_LABEL: Record<SkillMode, string> = { never: 'Never', command: 'On command', automatic: 'Automatic', always: 'Always' };
export const SKILL_MODE_LINE: Record<SkillMode, string> = {
  never: 'Agents never see it, and it stays out of the message box.',
  command: 'Used only when you pick it in the message box or type /NAME.',
  automatic: 'The agent reads it when a task matches the description.',
  always: 'Loaded in full into every conversation.'
};

/** The mode a skill has; a backend without modes sends roles only, where none means off. */
export function skillMode(skill: Pick<ProjectSkill, 'mode' | 'roles'>): SkillMode {
  return skill.mode ?? (skill.roles.length > 0 ? 'automatic' : 'never');
}
/** The name as people read it: a marketplace skill's `plugin@market:skill` shows as `plugin:skill`. */
export function skillTitle(name: string): string { return name.replace(/@[^:@]*(?=:)/, ''); }
/** What the owner types after the slash: the part of the name after the last colon. */
export function skillSlash(name: string): string { return name.split(':').at(-1) ?? name; }

export type SkillSourceIcon = 'folder' | 'box' | 'home' | 'cloud';
export type SkillSourceInfo = { key: string; label: string; place: string; folder: string; icon: SkillSourceIcon; kind: 'project' | 'builtin' | 'global' | 'github' };
const SOURCE_NAMES = { harness: 'Kemiri', pi: 'pi', claude: 'Claude Code', agents: '.agents' } as const;
const PROJECT_FOLDERS = { harness: '.aiki/skills', pi: '.pi/skills', claude: '.claude/skills', agents: '.agents/skills' } as const;
const GLOBAL_FOLDERS = { harness: "Kemiri's own skills folder", pi: '~/.pi/agent/skills', claude: '~/.claude/skills', agents: '~/.agents/skills' } as const;
const SOURCE_ORDER = ['harness', 'pi', 'claude', 'agents'] as const;

/** Where a skill comes from, as a group of the list and a row of Sources. */
export function skillSource(skill: Pick<ProjectSkill, 'origin' | 'source' | 'marketplace'>): SkillSourceInfo {
  if (skill.marketplace) return { key: `github:${skill.marketplace.marketplace}`, label: skill.marketplace.marketplace, place: 'From GitHub', folder: `${skill.marketplace.plugin} ${skill.marketplace.version}`, icon: 'cloud', kind: 'github' };
  if (skill.origin === 'builtin') return { key: 'builtin', label: 'Built in', place: 'Comes with Kemiri', folder: 'Kept up to date with the app', icon: 'box', kind: 'builtin' };
  const project = skill.origin === 'project';
  return { key: `${skill.origin}:${skill.source}`, label: SOURCE_NAMES[skill.source], place: project ? 'This project' : 'Every project', folder: (project ? PROJECT_FOLDERS : GLOBAL_FOLDERS)[skill.source], icon: project ? 'folder' : 'home', kind: skill.origin };
}
function sourceRank(skill: ProjectSkill): number {
  const info = skillSource(skill);
  const order = info.kind === 'project' ? 0 : info.kind === 'builtin' ? 10 : info.kind === 'global' ? 20 : 30;
  return order + (info.kind === 'project' || info.kind === 'global' ? SOURCE_ORDER.indexOf(skill.source) : 0);
}
export type SkillGroup = { source: SkillSourceInfo; skills: ProjectSkill[] };
/** The skills grouped by source: this project's folders first, then built in, then every project's, then GitHub. */
export function groupSkillsBySource(skills: readonly ProjectSkill[]): SkillGroup[] {
  const groups = new Map<string, SkillGroup & { rank: number }>();
  for (const skill of skills) {
    const source = skillSource(skill);
    const group = groups.get(source.key) ?? { source, skills: [], rank: sourceRank(skill) };
    group.skills.push(skill);
    groups.set(source.key, group);
  }
  return [...groups.values()].sort((a, b) => a.rank - b.rank || a.source.label.localeCompare(b.source.label))
    .map(({ source, skills }) => ({ source, skills: skills.sort((a, b) => skillTitle(a.name).localeCompare(skillTitle(b.name))) }));
}

export type SkillFilter = 'all' | SkillMode | 'new';
export function filterSkills(skills: readonly ProjectSkill[], query: string, filter: SkillFilter = 'all', source: string | null = null): ProjectSkill[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return skills.filter(skill => {
    if (skill.marketplace?.removed) return false;
    if (filter === 'new' ? skill.isNew !== true : filter !== 'all' && skillMode(skill) !== filter) return false;
    const info = skillSource(skill);
    if (source !== null && info.key !== source) return false;
    const text = `${skillTitle(skill.name)} ${skill.description} ${info.label} ${info.place}`.toLowerCase();
    return words.every(word => text.includes(word));
  });
}
export function skillCounts(skills: readonly ProjectSkill[]): Record<SkillFilter, number> {
  const live = skills.filter(skill => !skill.marketplace?.removed);
  const counts: Record<SkillFilter, number> = { all: live.length, never: 0, command: 0, automatic: 0, always: 0, new: 0 };
  for (const skill of live) { counts[skillMode(skill)]++; if (skill.isNew) counts.new++; }
  return counts;
}

/** About what the skills the coordinator can see add to every request, as the backend counted them. */
export function promptTokens(skills: readonly ProjectSkill[]): number {
  return skills.reduce((sum, skill) => sum + (skill.marketplace?.removed ? 0 : skill.tokens ?? 0), 0);
}
export function tokensText(tokens: number): string { return tokens < 1000 ? String(tokens) : `${(tokens / 1000).toFixed(1)}k`; }
export function modeSentence(skill: Pick<ProjectSkill, 'name'>, mode: SkillMode): string {
  return SKILL_MODE_LINE[mode].replace('/NAME', `/${skillSlash(skill.name)}`);
}
/** What a skill adds to each request; nothing is said by a backend that does not count it. */
export function costSentence(skill: Pick<ProjectSkill, 'tokens'>): string {
  if (skill.tokens === undefined) return '';
  return skill.tokens > 0 ? `Adds about ${tokensText(skill.tokens)} tokens to every request.` : 'Adds nothing to requests.';
}
/** Who uses a skill, for the line under its name when some agents are left out. */
export function rolesText(roles: readonly SkillRole[]): string {
  return roles.map(role => SKILL_ROLES.find(entry => entry.id === role)?.label.toLowerCase() ?? role).join(' and ');
}

/** The text of a SKILL.md without its frontmatter. */
export function skillBody(text: string): string {
  const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(text);
  return (match ? text.slice(match[0].length) : text).trim();
}

/** Skills the message box offers: on command first, then automatic, each by name. */
export function pickableSkills(skills: readonly ProjectSkill[], query = ''): ProjectSkill[] {
  const needle = query.trim().toLowerCase();
  return skills
    .filter(skill => !skill.marketplace?.removed && (skillMode(skill) === 'command' || skillMode(skill) === 'automatic'))
    .filter(skill => !needle || `${skillSlash(skill.name)} ${skillTitle(skill.name)}`.toLowerCase().includes(needle))
    .sort((a, b) => Number(skillMode(b) === 'command') - Number(skillMode(a) === 'command') || skillSlash(a.name).localeCompare(skillSlash(b.name)));
}
/** `/name` at the start of a message, with the caret still inside it: what has been typed after the slash. */
export function slashTrigger(text: string, caret: number): { start: number; query: string } | undefined {
  const match = /^\/([^\s/]*)$/.exec(text.slice(0, caret));
  return match === null ? undefined : { start: 0, query: match[1]! };
}

export type SkillPatch = { mode?: SkillMode; roles?: SkillRole[] };
export type SkillChange = { name: string; roles?: SkillRole[]; mode?: SkillMode };
export type SkillChoicesSnapshot = { skills: ProjectSkill[]; loaded: boolean; saving: boolean; error: string; saved: boolean };
/** The skill as it will be once a patch is saved, for showing a change before the backend confirms it. */
export function patchedSkill(skill: ProjectSkill, patch: SkillPatch): ProjectSkill {
  const mode = patch.mode ?? skillMode(skill);
  let roles = patch.roles ?? skill.roles;
  if ((mode === 'automatic' || mode === 'always') && roles.length === 0) roles = ALL_ROLES;
  return { ...skill, mode, roles: mode === 'never' || mode === 'command' ? [] : roles, decided: true, isNew: false };
}
/** What goes on the wire: a backend with modes takes the mode, an older one takes roles only (none is off). */
export function skillChange(name: string, patch: SkillPatch, modes: boolean): SkillChange {
  if (modes) return { name, ...(patch.mode === undefined ? {} : { mode: patch.mode }), ...(patch.roles === undefined ? {} : { roles: patch.roles }) };
  return { name, roles: patch.mode === 'never' ? [] : (patch.roles ?? ALL_ROLES) };
}

/** Serial, debounced writes with optimistic overlays. A push never overwrites an unsaved choice. */
export class ProjectSkillChoices {
  #catalogue: ProjectSkill[] = [];
  #pending = new Map<string, SkillPatch>();
  #sending = new Map<string, SkillPatch>();
  #timer?: ReturnType<typeof setTimeout>;
  #loaded = false;
  #error = '';
  #saved = false;
  #refreshAfterSave = false;
  #loadSequence = 0;
  #disposed = false;
  constructor(private readonly options: {
    get: () => Promise<ProjectSkill[]>;
    set: (changes: SkillChange[]) => Promise<ProjectSkill[]>;
    changed: (snapshot: SkillChoicesSnapshot) => void;
    /** The backend has `skill-modes`; without it only roles are written. */
    modes?: boolean;
    delayMs?: number;
  }) {}
  get snapshot(): SkillChoicesSnapshot {
    return {
      skills: this.#catalogue.map(skill => {
        const first = this.#sending.get(skill.name), next = this.#pending.get(skill.name);
        if (first === undefined && next === undefined) return skill;
        return patchedSkill(skill, { ...first, ...next });
      }),
      loaded: this.#loaded, saving: this.#sending.size > 0 || this.#pending.size > 0,
      error: this.#error, saved: this.#saved,
    };
  }
  #notify() { if (!this.#disposed) this.options.changed(this.snapshot); }
  async refresh(): Promise<void> {
    if (this.#sending.size || this.#pending.size) { this.#refreshAfterSave = true; return; }
    const sequence = ++this.#loadSequence;
    try {
      const skills = await this.options.get();
      if (sequence !== this.#loadSequence) return;
      this.#catalogue = skills; this.#loaded = true; this.#error = '';
    } catch (failure) {
      if (sequence !== this.#loadSequence) return;
      this.#error = failure instanceof Error ? failure.message : 'Could not load Skills.';
    }
    this.#notify();
  }
  /** Change a skill's mode or the roles that use it. */
  change(name: string, patch: SkillPatch): void {
    this.#pending.set(name, { ...this.#pending.get(name), ...patch }); this.#saved = false; this.#error = '';
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => { void this.flush(); }, this.options.delayMs ?? 300);
    this.#notify();
  }
  async flush(): Promise<void> {
    clearTimeout(this.#timer);
    if (this.#sending.size || !this.#pending.size) return;
    ++this.#loadSequence; // An older read must not win over this write.
    this.#sending = this.#pending; this.#pending = new Map(); this.#notify();
    let failed = false;
    try {
      this.#catalogue = await this.options.set([...this.#sending].map(([name, patch]) => skillChange(name, patch, this.options.modes !== false)));
      this.#loaded = true; this.#saved = true;
    } catch (failure) {
      failed = true;
      this.#error = failure instanceof Error ? failure.message : 'Could not save Skills.';
      // Dropping the failed overlay restores the confirmed catalogue, retaining newer edits.
    }
    this.#sending = new Map(); this.#notify();
    if (this.#pending.size) {
      this.#timer = setTimeout(() => { void this.flush(); }, this.options.delayMs ?? 300);
    } else if (this.#refreshAfterSave) {
      this.#refreshAfterSave = false;
      if (!failed && !this.#disposed) await this.refresh();
    }
  }
  dispose(): void {
    this.#disposed = true;
    // Navigation must not silently discard the last moment of edits.
    void this.flush();
  }
}
