import { describe, expect, test } from 'bun:test';
import type { ProjectSkill } from '@kemiri/protocol';
import {
  LEGACY_SKILL_MODES, ProjectSkillChoices, SKILL_MODES, filterSkills, groupSkillsBySource, pickableSkills, promptTokens, skillBody, skillChange,
  skillCounts, skillMode, skillSlash, skillSource, skillTitle, slashTrigger, tokensText, type SkillChange,
} from '../src/lib/project-skills.ts';
import { projectSkillsHref } from '../src/lib/backends.ts';
import { PROJECT_SECTIONS, settingsAliasRedirect } from '../src/lib/settings.ts';
import { agoText, lineDiff } from '../src/lib/skill-diff.ts';
import { visibleSidebarTabs } from '../src/lib/sidebar.ts';

const ALL = ['coordinator', 'workers', 'background'] as const;
const skill = (name: string, fields: Partial<ProjectSkill> = {}): ProjectSkill => ({
  name, description: 'Fold synthetic paper birds', path: `/example/skills/${name}/SKILL.md`,
  origin: 'project', source: 'pi', hides: [], roles: [...ALL], decided: false, mode: 'automatic', ...fields,
});
function fixture(set?: (changes: SkillChange[]) => Promise<ProjectSkill[]>, modes = true) {
  let catalogue = [skill('cranes'), skill('kites')];
  const calls: SkillChange[][] = [];
  const choices = new ProjectSkillChoices({
    modes,
    get: async () => catalogue,
    set: async changes => {
      calls.push(changes);
      if (set) return set(changes);
      catalogue = catalogue.map(entry => {
        const change = changes.find(change => change.name === entry.name);
        return change ? { ...entry, mode: change.mode ?? entry.mode, decided: true } : entry;
      });
      return catalogue;
    },
    changed: () => {}, delayMs: 15,
  });
  return { choices, calls };
}
describe('Skills tab', () => {
  test('the tab needs project skills, Project settings no longer lists Skills and its old link opens the tab', () => {
    const tabs = (features: string[]) => visibleSidebarTabs(feature => features.includes(feature));
    expect(tabs(['context', 'project-skills', 'memory'])).toEqual(['info', 'skills', 'memory']);
    expect(tabs(['context', 'memory'])).toEqual(['info', 'memory']);
    expect(PROJECT_SECTIONS.some(section => (section.id as string) === 'skills')).toBe(false);
    expect(settingsAliasRedirect({ pathname: '/b/demo/projects/p/settings/skills', search: '' })).toBe(projectSkillsHref('demo', 'p'));
    expect(projectSkillsHref('demo', 'p')).toBe('/b/demo/projects/p?panel=skills');
  });
  test('a backend without modes reads on and off from the roles', () => {
    expect(SKILL_MODES).toEqual(['never', 'command', 'automatic', 'always']);
    expect(LEGACY_SKILL_MODES).toEqual(['never', 'automatic']);
    expect(skillMode({ roles: [] })).toBe('never');
    expect(skillMode({ roles: ['workers'] })).toBe('automatic');
    expect(skillMode({ roles: [], mode: 'command' })).toBe('command');
    expect(skillChange('a', { mode: 'never' }, false)).toEqual({ name: 'a', roles: [] });
    expect(skillChange('a', { mode: 'automatic' }, false)).toEqual({ name: 'a', roles: [...ALL] });
    expect(skillChange('a', { mode: 'always', roles: ['workers'] }, true)).toEqual({ name: 'a', mode: 'always', roles: ['workers'] });
  });
  test('names read plainly and the slash takes the last part', () => {
    expect(skillTitle('web-kit@studio-skills:speed-audit')).toBe('web-kit:speed-audit');
    expect(skillTitle('plain')).toBe('plain');
    expect(skillSlash('web-kit@studio-skills:speed-audit')).toBe('speed-audit');
  });
  test('groups by source: project folders, built in, every project, then GitHub', () => {
    const groups = groupSkillsBySource([
      skill('z'), skill('g', { origin: 'global', source: 'claude' }), skill('a', { source: 'harness' }), skill('b', { origin: 'builtin', source: 'harness' }),
      skill('m:x', { origin: 'project', source: 'claude', marketplace: { marketplace: 'studio', plugin: 'm', version: '1', commit: 'abc', removed: false, replacedLocal: false } }),
      skill('c', { origin: 'global', source: 'harness' }),
    ]);
    expect(groups.map(group => `${group.source.label}/${group.source.place}`)).toEqual(['Kemiri/This project', 'pi/This project', 'Built in/Comes with Kemiri', 'Kemiri/Every project', 'Claude Code/Every project', 'studio/From GitHub']);
    expect(skillSource(skill('q')).folder).toBe('.pi/skills');
  });
  test('filters combine with search and count by mode', () => {
    const catalogue = [skill('cranes', { isNew: true }), skill('kites', { mode: 'never', roles: [], decided: true }), skill('boats', { mode: 'always', decided: true }), skill('gone', { marketplace: { marketplace: 's', plugin: 'p', version: '1', commit: 'c', removed: true, replacedLocal: false } })];
    expect(skillCounts(catalogue)).toEqual({ all: 3, never: 1, command: 0, automatic: 1, always: 1, new: 1 });
    const names = (filter: Parameters<typeof filterSkills>[2], query = '', source: string | null = null) => filterSkills(catalogue, query, filter, source).map(entry => entry.name);
    expect(names('all')).toEqual(['cranes', 'kites', 'boats']);
    expect(names('never')).toEqual(['kites']);
    expect(names('new')).toEqual(['cranes']);
    expect(names('all', 'PAPER CRAN')).toEqual(['cranes']);
    expect(names('always', 'cranes')).toEqual([]);
    expect(names('all', '', 'project:harness')).toEqual([]);
  });
  test('the prompt cost adds what the backend counted and skips removed skills', () => {
    expect(promptTokens([skill('a', { tokens: 60 }), skill('b', { tokens: 900 }), skill('c')])).toBe(960);
    expect(tokensText(960)).toBe('960');
    expect(tokensText(1500)).toBe('1.5k');
  });
  test('the picker offers on command first, then automatic, never the others', () => {
    const catalogue = [skill('b-auto'), skill('a-auto'), skill('z-cmd', { mode: 'command', roles: [] }), skill('off', { mode: 'never', roles: [] }), skill('full', { mode: 'always' })];
    expect(pickableSkills(catalogue).map(entry => entry.name)).toEqual(['z-cmd', 'a-auto', 'b-auto']);
    expect(pickableSkills(catalogue, 'AUTO').map(entry => entry.name)).toEqual(['a-auto', 'b-auto']);
    expect(pickableSkills(catalogue, 'off')).toEqual([]);
  });
  test('a slash at the start of a message opens the picker, anywhere else it does not', () => {
    expect(slashTrigger('/', 1)).toEqual({ start: 0, query: '' });
    expect(slashTrigger('/rel', 4)).toEqual({ start: 0, query: 'rel' });
    expect(slashTrigger('/rel notes', 10)).toBeUndefined();
    expect(slashTrigger('see /etc', 8)).toBeUndefined();
    expect(slashTrigger('/usr/bin', 8)).toBeUndefined();
  });
  test('the frontmatter is left off the text shown', () => {
    expect(skillBody('---\nname: a\ndescription: b\n---\n\n# Title\nText\n')).toBe('# Title\nText');
    expect(skillBody('# No frontmatter')).toBe('# No frontmatter');
  });
  test('review diffs show only the changed lines with a little context', () => {
    const lines = lineDiff('a\nb\nc\nd\ne\nf\ng\nh', 'a\nb\nc\nd\nE\nf\ng\nh', 1);
    expect(lines.map(line => `${line.kind}:${line.text}`)).toEqual(['same:d', 'del:e', 'add:E', 'same:f']);
    expect(agoText(0, 2 * 3600 * 1000 + 5)).toBe('2 hours ago');
    expect(agoText(0, 30_000)).toBe('just now');
  });
  test('debounce batches different names and keeps the last choice for a name', async () => {
    const { choices, calls } = fixture(); await choices.refresh();
    choices.change('cranes', { mode: 'never' }); choices.change('kites', { mode: 'command' }); choices.change('cranes', { mode: 'always' });
    expect(calls).toHaveLength(0);
    expect(choices.snapshot.skills[0]).toMatchObject({ mode: 'always', decided: true, isNew: false });
    expect(choices.snapshot.saving).toBe(true);
    await Bun.sleep(60);
    expect(calls).toEqual([[{ name: 'cranes', mode: 'always' }, { name: 'kites', mode: 'command' }]]);
    expect(choices.snapshot.saved).toBe(true); expect(choices.snapshot.saving).toBe(false);
    choices.dispose();
  });
  test('without modes only roles are written', async () => {
    const { choices, calls } = fixture(undefined, false); await choices.refresh();
    choices.change('cranes', { mode: 'never' });
    await choices.flush();
    expect(calls).toEqual([[{ name: 'cranes', roles: [] }]]);
    choices.dispose();
  });
  test('switching a skill back on restores all agents when none were left', async () => {
    const { choices } = fixture(); await choices.refresh();
    choices.change('cranes', { mode: 'never' });
    expect(choices.snapshot.skills[0]!.roles).toEqual([]);
    choices.change('cranes', { mode: 'automatic' });
    expect(choices.snapshot.skills[0]!.roles).toEqual([...ALL]);
    choices.dispose();
  });
  test('failed batch rolls back and exposes the error', async () => {
    const { choices } = fixture(async () => { throw new Error('Synthetic save failure'); }); await choices.refresh();
    choices.change('cranes', { mode: 'never' }); expect(skillMode(choices.snapshot.skills[0]!)).toBe('never');
    await choices.flush();
    expect(choices.snapshot.skills[0]!.decided).toBe(false);
    expect(skillMode(choices.snapshot.skills[0]!)).toBe('automatic');
    expect(choices.snapshot.error).toBe('Synthetic save failure'); choices.dispose();
  });
  test('push refresh does not overwrite edits made during a save', async () => {
    let resolve!: (skills: ProjectSkill[]) => void;
    const { choices, calls } = fixture(() => new Promise(done => { resolve = done; })); await choices.refresh();
    choices.change('cranes', { mode: 'never' }); const first = choices.flush();
    choices.change('cranes', { mode: 'always' }); await choices.refresh();
    resolve([skill('cranes', { mode: 'never', roles: [], decided: true }), skill('kites')]); await first;
    expect(skillMode(choices.snapshot.skills[0]!)).toBe('always');
    const second = choices.flush();
    expect(calls).toHaveLength(2);
    resolve([skill('cranes', { mode: 'always', decided: true }), skill('kites')]); await second;
    expect(choices.snapshot.saving).toBe(false); choices.dispose();
  });
  test('leaving the tab flushes pending changes', async () => {
    const { choices, calls } = fixture(); await choices.refresh();
    choices.change('cranes', { mode: 'never' }); choices.dispose();
    expect(calls).toHaveLength(1);
  });
});
