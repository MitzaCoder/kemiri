/**
 * Synthetic Skills fixture for the web and Android proof: invented skills in every source, one skill hidden behind a
 * copy, and one local GitHub-style marketplace. Run with Bun; it uses its own temporary data and never reads installed
 * accounts. `SKILLS_DEMO_OUTPUT` (default /tmp/skills-tab-demo.json) receives the URL and project ID.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fetchMarketplace, MarketplaceRegistry } from '../src/marketplaces.ts';
import { createSetup, TestClient } from '../test/support.ts';

const origin = process.env.SKILLS_WEB_ORIGIN ?? 'http://localhost:5291';
const output = process.env.SKILLS_DEMO_OUTPUT ?? '/tmp/skills-tab-demo.json';
const setup = await createSetup({ allowedOrigins: [origin], terminals: false, reusePortOnRestart: true });

async function skill(folder: string, name: string, description: string, body: string, files: string[] = []) {
  const directory = join(folder, name);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n\n${body.trim()}\n`);
  for (const file of files) await writeFile(join(directory, file), `Synthetic ${file} for ${name}.\n`);
}
const home = join(setup.root, 'home');
const roots = {
  project: join(setup.projectDir, '.aiki', 'skills'),
  projectClaude: join(setup.projectDir, '.claude', 'skills'),
  kemiri: join(setup.configDir, 'skills'),
  pi: join(setup.agentDir, 'skills'),
  claude: join(setup.claudeDir, 'skills'),
  agents: join(home, '.agents', 'skills'),
};
await skill(roots.project, 'schema-migration', 'Plan a database migration with a tested rollback step. Use when asked to change the schema.', `
# Schema migration
Never change a table without a way back.

## Steps
1. Read \`db/schema.sql\` and list the tables the change touches.
2. Write the forward migration and its rollback as a pair.
3. Run both on a copy made with \`scripts/copy-db.sh\`.
4. Report row counts before and after.

## Refuse when
- there is no backup from the last 24 hours
- the rollback cannot restore dropped data`, ['checklist.md']);
await skill(roots.kemiri, 'plain-words', 'Write for a person: short sentences, plain words, one idea per line. Use for every message, report and commit description.', `
# Plain words
Say what changed for the reader first.

- About twenty words per line.
- Verbs and small words; no chains of semicolons.
- Names, not bare numbers.
- Say what is not done as plainly as what is.`);
await skill(roots.pi, 'release-notes', 'Draft release notes from merged work. Use when asked to summarise a release, write a changelog or announce a version.', `
# Release notes
Write for someone who uses the app, not someone who built it.

## Steps
1. List the changes since the last tag with \`git log --oneline v1.8.0..\`.
2. Group them: new, better, fixed.
3. Lead each line with what the person can now do.
4. Fill \`template.md\` and keep it under one screen.

## Leave out
- refactors nobody can see
- ticket numbers without a sentence`, ['template.md']);
await skill(roots.pi, 'commit-message', 'Write a Conventional Commits message for a finished change. Use whenever describing a commit.', `
# Commit message
Subject in the imperative, at most 72 characters.

- The body says why, not what the diff already shows.
- End with the task trailer.`);
await skill(roots.claude, 'commit-message', 'A second copy of the commit message instructions.', '# Commit message\nOlder copy.');
await skill(roots.pi, 'compose-screens', 'Build and test Android screens with Jetpack Compose. Use when the task involves Kotlin UI.', `
# Compose screens
State goes up, events go down.

- Preview every screen in light and dark.
- Touch targets are at least 48dp.`);
await skill(roots.claude, 'ticket-triage', 'Sort new tickets by urgency and suggest an owner. Use when asked to triage the inbox.', `
# Ticket triage
Read every new ticket once, then sort.

1. Mark anything that loses data as urgent.
2. Join duplicates and keep the oldest.
3. Suggest one owner per ticket, with a one-line reason.`);
await skill(roots.agents, 'orchard-deploy', 'Deploy a service to the Orchard staging cluster and watch its health. Use when asked to ship to staging.', `
# Orchard deploy
Staging only. Production needs a person.

1. Build the image and note its digest.
2. Roll out one instance and watch \`/healthz\` for two minutes.
3. Roll back at the first failed check.`);

const client = await TestClient.open(setup.server);
await client.hello();
const added = await client.request({ type: 'projects.add', path: setup.projectDir });
if (added.type !== 'projects.add') throw new Error(JSON.stringify(added));
const projectId = added.project.id;
await client.request({ type: 'projects.configure', projectId, name: 'atlas-notes', coordinatorModel: { provider: 'faux', modelId: 'faux-1' } });
client.close();

// A GitHub-style marketplace served from a local repository: reviewed, approved and attached before the server restarts.
const repo = join(setup.root, 'studio-repo');
const git = (...args: string[]) => { const run = Bun.spawnSync(['git', '-C', repo, ...args], { stderr: 'pipe' }); if (run.exitCode) throw new Error(run.stderr.toString()); };
const put = async (path: string, text: string) => { const file = join(repo, path); await mkdir(dirname(file), { recursive: true }); await writeFile(file, text); };
await mkdir(repo, { recursive: true });
git('init', '-b', 'main'); git('config', 'user.name', 'Example'); git('config', 'user.email', 'example@example.org');
await put('.claude-plugin/marketplace.json', JSON.stringify({ name: 'studio-skills', owner: { name: 'Example Studio' }, plugins: [{ name: 'web-kit', source: './web-kit' }] }));
await put('web-kit/.claude-plugin/plugin.json', JSON.stringify({ name: 'web-kit', version: '1.4.0' }));
await put('web-kit/skills/speed-audit/SKILL.md', '---\nname: speed-audit\ndescription: Measure how fast a page loads and responds, then name the three slowest things. Use when a page feels slow.\n---\n\n# Speed audit\nMeasure first; guess never.\n\n1. Record a cold load and a warm load.\n2. Note the largest paint and the longest task.\n3. Name the three slowest things, each with one fix.\n');
await put('web-kit/skills/contrast-check/SKILL.md', '---\nname: contrast-check\ndescription: Check text and control colours against contrast targets in light and dark. Use when colours change.\n---\n\n# Contrast check\nBody text needs 4.5 to 1; large text and controls need 3 to 1.\n\n- Test both themes.\n- Test hover, focus and disabled states.\n');
git('add', '.'); git('commit', '-m', 'first');
const registry = new MarketplaceRegistry(join(setup.root, 'data'), () => {}, (repository, ref) => fetchMarketplace(repository, ref, repo));
await registry.open();
const request = (action: 'add' | 'approve' | 'attach' | 'sync', fields: Record<string, string> = {}) => registry.request({ type: 'skills.marketplace', id: 'demo', projectId, action, ...fields } as never);
let [registration] = await request('add', { repository: 'https://github.com/example/studio-skills', ref: 'main' });
[registration] = await request('approve', { marketplaceId: registration!.id, candidateId: registration!.candidateId! });
// A newer version waits for review: the speed audit gains a step and a stricter budget file.
await put('web-kit/skills/speed-audit/SKILL.md', '---\nname: speed-audit\ndescription: Measure how fast a page loads and responds, then name the three slowest things. Use when a page feels slow.\n---\n\n# Speed audit\nMeasure first; guess never.\n\n1. Record a cold load and a warm load.\n2. Note the largest paint, the longest task and layout shift.\n3. Repeat on a slow phone profile.\n4. Name the three slowest things, each with one fix.\n');
await put('web-kit/skills/speed-audit/budget.json', '{ "largestPaintMs": 2000 }\n');
git('add', '.'); git('commit', '-m', 'second');
await request('sync', { marketplaceId: registration!.id });
await registry.close();
await setup.restart();

const second = await TestClient.open(setup.server);
await second.hello();
// Settled choices. New skills keep no choice at all; a backend without modes reads these roles.
const all = ['coordinator', 'workers', 'background'] as const;
const choices: { name: string; mode: 'never' | 'command' | 'automatic' | 'always'; roles?: readonly string[] }[] = [
  { name: 'schema-migration', mode: 'command' },
  { name: 'plain-words', mode: 'always' },
  { name: 'ticket-triage', mode: 'command' },
  { name: 'compose-screens', mode: 'never' },
  { name: 'orchard-deploy', mode: 'never' },
  { name: 'release-notes', mode: 'automatic' },
  { name: 'commit-message', mode: 'automatic' },
];
const saved = await second.request({ type: 'skills.project.set', projectId, changes: choices.map(({ name, mode, roles }) => ({ name, mode, roles: mode === 'never' ? [] : [...(roles ?? all)] })) } as never);
if (saved.type !== 'skills.project.set') throw new Error(JSON.stringify(saved));
// Found after the project first listed its skills, so they are marked New until a mode is chosen.
await skill(roots.projectClaude, 'seed-data', 'Fill the local database with synthetic notes and accounts. Use when a test or demo needs data.', `
# Seed data
Use invented people and the reserved domain \`example.org\`.

- Keep the seed fixed so screenshots stay the same.
- Never copy rows from a real backup.`);
await skill(roots.pi, 'kite-plans', 'Sketch a paper kite with a list of parts and a folding order. Use when a workshop needs a new design.', `
# Kite plans
Start from the wind, then the shape.

1. List the parts and their sizes.
2. Number the folds.`);
const listed = await second.request({ type: 'skills.project.get', projectId });
if (listed.type !== 'skills.project.get') throw new Error(JSON.stringify(listed));
await Bun.write(output, JSON.stringify({ url: setup.server.url, projectId, pid: process.pid, root: setup.root }));
console.log(`Synthetic Skills fixture ready: ${output}`);
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  second.close();
  await setup.cleanup();
  process.exit(0);
}
process.on('SIGTERM', close);
process.on('SIGINT', close);
await new Promise(() => {});
