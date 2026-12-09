import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fetchMarketplace, MarketplaceRegistry, parseMarketplace } from '../src/marketplaces.ts';
import { ProjectSkillStore } from '../src/skills.ts';
import { loadAgentContext } from '../src/context.ts';
import type { SkillsMarketplaceRequest } from '@kemiri/protocol';
import { createSetup, TestClient } from './support.ts';

const skill = (name: string, text: string) => `---\nname: ${name}\ndescription: Editorial guidance\n---\n${text}\n`;
const catalogue = { name: 'studio', owner: { name: 'Example Studio' }, plugins: [
 { name: 'writing', source: './writing' },
 { name: 'root', source: './', strict: false, skills: ['./extras/summary'] },
 { name: 'remote', source: { source: 'git-subdir', url: 'example/repo', path: 'plugin' } },
] };

test('fetch, review, pin, precedence, failure, removal and retained preferences', async () => {
 const root = await mkdtemp(join(tmpdir(), 'marketplace-test-'));
 try {
  const repo = join(root, 'repo'); await mkdir(repo);
  const git = (...args: string[]) => { const run = Bun.spawnSync(['git', '-C', repo, ...args], { stderr: 'pipe' }); if (run.exitCode) throw Error(run.stderr.toString()); return run.stdout.toString().trim(); };
  const put = async (path: string, text: string) => { const file = join(repo, path); await mkdir(dirname(file), { recursive: true }); await writeFile(file, text); };
  git('init', '-b', 'main'); git('config', 'user.name', 'Example'); git('config', 'user.email', 'example@example.com');
  await put('.claude-plugin/marketplace.json', JSON.stringify(catalogue));
  await put('writing/.claude-plugin/plugin.json', JSON.stringify({ name: 'writing', version: '1.0', skills: './extra', hooks: {} }));
  await put('writing/skills/style/SKILL.md', skill('style', 'Old instructions'));
  await put('writing/extra/tone/SKILL.md', skill('tone', 'Tone instructions'));
  await put('writing/commands/test.md', 'Not used');
  await put('writing/.mcp.json', '{}');
  await put('extras/summary/SKILL.md', skill('summary', 'Summarize'));
  await put('skills/not-listed/SKILL.md', skill('not-listed', 'Not discovered'));
  git('add', '.'); git('commit', '-m', 'first'); const first = git('rev-parse', 'HEAD');
  let fail = false;
  const registry = new MarketplaceRegistry(root, () => {}, async (repository, ref) => {
   expect(repository).toBe('example/studio'); if (fail) throw Error('Offline'); return fetchMarketplace(repository, ref, repo);
  });
  await registry.open();
  const request = (action: SkillsMarketplaceRequest['action'], fields: Partial<SkillsMarketplaceRequest> = {}) => registry.request({ type: 'skills.marketplace', id: 'req', projectId: 'p', action, ...fields });
  let [registration] = await request('add', { repository: 'https://github.com/example/studio', ref: 'main' });
  expect(registry.skills('p')).toEqual([]);
  expect(registration!.notices.join(' ')).toContain('commands — not used');
  expect(registration!.notices.join(' ')).toContain('hooks — not used');
  expect(registration!.notices.join(' ')).toContain('mcpServers — not used');
  expect(registration!.notices.join(' ')).toContain('not supported yet');
  const marketplaceId = registration!.id;
  const approve = async () => { [registration] = await request('approve', { marketplaceId, candidateId: registration!.candidateId }); };
  await approve();
  expect(registry.skills('p').map(s => s.name).sort()).toEqual(['root@studio:summary', 'writing@studio:style', 'writing@studio:tone']);
  expect(registry.skills('other')).toEqual([]);
  const old = registry.skills('p').find(s => s.name.endsWith(':style'))!;
  const claudeDir = join(root, 'claude'); const installPath = join(repo, 'writing');
  await mkdir(join(claudeDir, 'plugins'), { recursive: true });
  await writeFile(join(claudeDir, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'writing@studio': [{ installPath, scope: 'user' }] } }));
  const choices = new ProjectSkillStore(root); await choices.open();
  await choices.set('p', [{ name: 'writing:style', roles: [] }]);
  const loaded = () => loadAgentContext({ cwd: repo, configDir: join(root, 'config'), agentDir: join(root, 'pi'), claudeDir, homeDir: root, marketplaceSkills: registry.skills('p', true) }).skills;
  expect(loaded().some(s => s.name === 'writing:style')).toBe(false);
  expect(loaded().find(s => s.name === old.name)?.marketplace?.replacedLocal).toBe(true);
  await choices.migrate('p', loaded());
  expect(choices.roles('p', old.name)).toEqual([]);
  await put('writing/skills/style/SKILL.md', skill('style', 'New instructions'));
  await rm(join(repo, 'writing/extra/tone'), { recursive: true });
  await put('writing/extra/new/SKILL.md', skill('new', 'New skill'));
  git('add', '-A'); git('commit', '-m', 'update');
  [registration] = await request('sync', { marketplaceId });
  expect(registration!.changes.find(c => c.path.endsWith('style/SKILL.md'))).toMatchObject({ before: expect.stringContaining('Old instructions'), after: expect.stringContaining('New instructions') });
  expect(registry.skills('p').find(s => s.name === old.name)?.path).toBe(old.path);
  await expect(request('approve', { marketplaceId, candidateId: 'stale' })).rejects.toThrow('Candidate changed');
  fail = true; [registration] = await request('sync', { marketplaceId });
  expect(registration!.error).toBe('Offline'); expect(registration!.approvedCommit).toBe(first);
  fail = false; await approve();
  const removed = registry.skills('p', true).find(s => s.name.endsWith(':tone'))!;
  expect(removed.marketplace?.removed).toBe(true);
  expect(await readFile(removed.path, 'utf8')).toContain('Tone instructions');
  expect(choices.filter('p', 'coordinator', loaded()).some(s => s.name === removed.name || s.name === old.name)).toBe(false);
  [registration] = await request('ref', { marketplaceId, ref: first }); await approve();
  expect(registration!.approvedCommit).toBe(first);
  const restored = new MarketplaceRegistry(root, () => {}, async () => { throw Error('not fetched'); }); await restored.open();
  expect(restored.skills('p').find(s => s.name === old.name)?.path).toBe(old.path);
  expect((await restored.list('p'))[0]?.ref).toBe(first);
 } finally { await rm(root, { recursive: true, force: true }); }
});

test('reject unsafe paths and duplicate plugin names', () => {
 const tree = (plugins: unknown[]) => ({ commit: 'abc', files: new Map([['.claude-plugin/marketplace.json', Buffer.from(JSON.stringify({ ...catalogue, plugins }))]]) });
 expect(() => parseMarketplace(tree([{ name: 'bad', source: '../outside' }]))).toThrow('Invalid plugin');
 expect(() => parseMarketplace(tree([{ name: 'same', source: '.' }, { name: 'same', source: '.' }]))).toThrow('duplicate');
});


test('real RPC uses the GitHub credential helper and shares only approved attached skills', async () => {
 const setup = await createSetup();
 const repo = join(setup.root, 'marketplace'); const bin = join(setup.root, 'bin');
 const git = Bun.which('git')!;
 const originalPath = process.env.PATH;
 const args = (...args: string[]) => { const command = Bun.spawnSync([git, '-C', repo, ...args]); if (command.exitCode !== 0) throw Error('Fixture git command failed'); };
 await mkdir(join(repo, '.claude-plugin'), { recursive: true });
 await mkdir(join(repo, 'skills', 'summary'), { recursive: true });
 await mkdir(bin);
 await writeFile(join(repo, '.claude-plugin/marketplace.json'), JSON.stringify({ ...catalogue, plugins: [{ name: 'writing', source: './' }] }));
 await writeFile(join(repo, 'skills/summary/SKILL.md'), skill('summary', 'Write a summary'));
 args('init', '-b', 'main'); args('add', '.'); args('-c', 'user.name=Example', '-c', 'user.email=example@example.com', 'commit', '-m', 'first');
 // The fake transport rewrites only this synthetic repository to local git. It asks the real Git credential
 // machinery to resolve its helper without sending any network request, then discards the synthetic response.
 await writeFile(join(bin, 'git'), `#!/usr/bin/env bash
set -e
args=(); options=(); before_command=1; fetch=0
for arg in "$@"; do
 if [[ "$arg" == fetch ]]; then fetch=1; before_command=0; fi
 if [[ $before_command == 1 ]]; then options+=("$arg"); fi
 case "$arg" in
 https://github.com/example/studio.git) args+=("${repo}");;
 http://*|https://*|ssh://*) exit 1;;
 *) args+=("$arg");;
 esac
done
if [[ $fetch == 1 ]]; then
 printf 'protocol=https\nhost=github.com\n\n' | "${git}" "\${options[@]}" credential fill >/dev/null
fi
exec "${git}" "\${args[@]}"
`, { mode: 0o700 });
 await writeFile(join(bin, 'gh'), `#!/bin/sh
[ "$1 $2 $3" = 'auth git-credential get' ] || exit 1
cat >/dev/null
printf 'username=example\npassword=synthetic\n'
printf used > '${join(setup.root, 'gh-used')}'
`, { mode: 0o700 });
 process.env.PATH = `${bin}:${originalPath}`;
 let client: TestClient | undefined;
 try {
  client = await TestClient.open(setup.server); const hello = await client.hello();
  if (hello.type !== 'hello') throw Error('Hello failed');
  expect(hello.features).toContain('skills-marketplace');
  const project = await client.request({ type: 'projects.add', path: setup.projectDir });
  const otherDir = join(setup.root, 'other'); await mkdir(otherDir);
  const other = await client.request({ type: 'projects.add', path: otherDir });
  if (project.type !== 'projects.add' || other.type !== 'projects.add') throw Error('Project add failed');
  const projectId = project.project.id;
  const added = await client.request({ type: 'skills.marketplace', action: 'add', projectId, repository: 'example/studio' });
  if (added.type !== 'skills.marketplace') throw Error('Marketplace add failed');
  const candidate = added.marketplaces[0]!;
  expect(candidate.error).toBeUndefined(); expect(candidate.candidateId).toBeTruthy();
  expect(await readFile(join(setup.root, 'gh-used'), 'utf8')).toBe('used');
  const getSkills = async (projectId: string) => { const reply = await client!.request({ type: 'skills.project.get', projectId }); if (reply.type !== 'skills.project.get') throw Error('Skills failed'); return reply.skills.filter(skill => skill.marketplace); };
  expect(await getSkills(projectId)).toEqual([]);
  const approved = await client.request({ type: 'skills.marketplace', action: 'approve', projectId, marketplaceId: candidate.id, candidateId: candidate.candidateId });
  expect(approved.type).toBe('skills.marketplace');
  expect(await getSkills(projectId)).toMatchObject([{ name: 'writing@studio:summary', decided: false, roles: ['coordinator', 'workers', 'background'] }]);
  expect(await getSkills(other.project.id)).toEqual([]);
  await client.request({ type: 'skills.marketplace', action: 'attach', projectId: other.project.id, marketplaceId: candidate.id });
  expect(await getSkills(other.project.id)).toHaveLength(1);
  await client.request({ type: 'skills.marketplace', action: 'detach', projectId: projectId, marketplaceId: candidate.id });
  expect(await getSkills(projectId)).toEqual([]); expect(await getSkills(other.project.id)).toHaveLength(1);
 } finally { process.env.PATH = originalPath; client?.close(); await setup.cleanup(); }
});
