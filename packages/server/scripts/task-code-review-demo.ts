/** Synthetic code review proof backend. All state lives in createSetup's temporary root. */
import { mkdir, writeFile, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TranscriptContext } from '@earendil-works/pi-ai';
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createSetup, TestClient, ViewClient } from '../test/support.ts';
import { HARNESS_FEATURES, type TaskCodeReviewDraft, type TaskCodeReviewScope } from '@kemiri/protocol';

const output = process.env.DEMO_OUTPUT ?? '/tmp/task-code-review-demo.json';
const setup = await createSetup({ allowedOrigins: (process.env.DEMO_ORIGINS ?? 'http://localhost:5210').split(','), terminals: false, ...(process.env.DEMO_LEGACY === '1' ? { features: HARNESS_FEATURES.filter(feature => feature !== 'task-review-files') } : {}) });
const root = setup.projectDir;
function vcs(binary: 'git' | 'jj', ...args: string[]) {
 const identity = binary === 'git' ? ['-c', 'user.name=Bakery Demo', '-c', 'user.email=demo@example.test', '-c', 'commit.gpgsign=false'] : ['--config=user.name="Bakery Demo"', '--config=user.email="demo@example.test"', '--config=signing.behavior="drop"'];
 const result = Bun.spawnSync([binary, ...identity, ...args], { cwd: root });
 if (result.exitCode !== 0) throw new Error(result.stderr.toString());
 return result.stdout.toString().trim();
}
const git = (...args: string[]) => vcs('git', ...args), jj = (...args: string[]) => vcs('jj', ...args);
const parent = () => jj('--ignore-working-copy', 'log', '--no-graph', '-r', '@-', '-T', 'commit_id');
await mkdir(join(root, 'src'), { recursive: true }); await mkdir(join(root, 'web'), { recursive: true });
const api = `export type Day = 'saturday' | 'sunday';\n\nexport const hours = {\n  saturday: '08:00–16:00',\n  sunday: null,\n};\n\nexport function openingHours(day: Day) {\n  return hours[day];\n}\n`;
const page = (current: boolean) => `<script lang="ts">\n  import { hours } from '../src/hours';\n  export let locale = 'en';\n\n  const saturday = ${current ? 'hours.saturday' : "'08:00–16:00'"};\n  const sunday = ${current ? "hours.sunday ?? 'Closed'" : "'Closed'"};\n</script>\n\n<section class="weekend">\n  <h2>Weekend hours</h2>\n  <p>Saturday: {saturday}</p>\n  <p class="sunday">Sunday: {sunday}</p>\n  <p>Visit our bakery in the morning.</p>\n</section>\n\n<style>\n  .weekend { padding: 1rem; }\n  .sunday { font-weight: 600; }\n</style>\n`;
await writeFile(join(root, 'src/hours.ts'), 'export const hours = {};\n');
await writeFile(join(root, 'web/Hours.svelte'), '<h2>Shop hours</h2>\n');
git('init', '-b', 'main'); git('add', '-A'); git('commit', '-m', 'Start bakery site'); jj('git', 'init', '--colocate');
const client = await TestClient.open(setup.server); await client.hello();
const added = await client.request({ type: 'projects.add', path: root }); if (added.type !== 'projects.add') throw new Error(JSON.stringify(added));
const projectId = added.project.id;
await client.request({ type: 'projects.configure', projectId, name: 'Little bakery', coordinatorModel: { provider: 'faux', modelId: 'faux-1' } });
const { runtime } = await setup.server.manager.open(projectId);
const input = (title: string, parent?: string) => ({ title, status: 'in_progress' as const, description: 'An invented bakery review task.', acceptance: null, blockedBy: [], blockedReason: null, writeScopes: [], parent: parent ?? null });
await runtime.board.saveTask({ task: input('Publish the weekend bakery hours') }, 'coordinator');
await runtime.board.saveTask({ task: input('Hours API', 'T1') }, 'coordinator');
await runtime.board.saveTask({ task: input('Hours page', 'T1') }, 'coordinator');
await runtime.board.saveTask({ task: input('Update the bread pricing') }, 'coordinator');
const view = new ViewClient(client); await view.start(projectId);
async function route(request: TranscriptContext) {
 const message = request.messages.findLast(message => message.role !== 'system');
 const text = typeof message?.content === 'string' ? message.content : Array.isArray(message?.content) ? message.content.map(item => 'text' in item ? item.text : '').join('\n') : '';
 const review = /\[task (T\d+), feedback (F\d+)\] Code review/.exec(text);
 if (message?.role === 'user' && review) {
  const numbers = [...text.matchAll(/^Comment (\d+)\./gm)].map(match => Number(match[1]));
  await Bun.sleep(1200);
  return fauxAssistantMessage([fauxToolCall('board', { action: 'feedback', id: review[1], feedbackId: review[2], state: 'addressed', note: 'Review recorded and checked with the bakery worker.', commentReplies: numbers.map(number => ({ number, reply: text.includes('Sunday closed label') ? 'Confirmed the Sunday closed label matches the public schedule.' : number === 1 ? 'Updated the opening-hours source and checked both days.' : 'Confirmed the display follows the public schedule.' })) } as never)], { stopReason: 'toolUse' });
 }
 return fauxAssistantMessage('The review is recorded.');
}
setup.faux.setResponses(Array.from({ length: 100 }, () => route));
// Land the API, then create a web change on a separate line of work.
jj('new', 'main'); await writeFile(join(root, 'src/hours.ts'), api); await writeFile(join(root, 'src/hours.test.ts'), `import { hours } from './hours';\n\nexpect(hours.saturday).toBe('08:00–16:00');\nexpect(hours.sunday).toBeNull();\n`);
jj('commit', '-m', 'feat: weekend hours API\n\nKemiri-Task: T2'); const apiHash = parent(); jj('bookmark', 'set', 'main', '-r', apiHash);
await runtime.taskChanges.declareChanges([apiHash], ['T2'], 'worker-declaration', { runId: 'hours-api-1', threadId: 'main' });
jj('new', 'main'); await writeFile(join(root, 'web/Hours.svelte'), page(false)); await writeFile(join(root, 'web/hours.css'), '.weekend { padding: 1rem; }\n');
jj('commit', '-m', 'feat(web): weekend hours page\n\nKemiri-Task: T3'); const old = parent();
await runtime.taskChanges.declareChanges([old], ['T3'], 'worker-declaration', { runId: 'hours-web-1', threadId: 'main' });
const list = await client.request({ type: 'changes.list', projectId, source: { kind: 'task', taskId: 'T1' }, changeSet: true });
if (list.type !== 'changes.list') throw new Error(JSON.stringify(list));
const versions = (list.changes ?? []).flatMap(change => change.selectedHash ? [{ changeKey: change.key, hash: change.selectedHash }] : []);
const webHash = git('rev-parse', `${old}:web/Hours.svelte`);
async function review(scope: TaskCodeReviewScope, draft: TaskCodeReviewDraft, requestId: string) {
 const saved = await client.request({ type: 'code-review.saveDraft', projectId, scope, expectedRevision: 0, draft });
 if (saved.type !== 'code-review.saveDraft') throw new Error(JSON.stringify(saved));
 const sent = await client.request({ type: 'code-review.submit', projectId, scope, draftRevision: saved.draftRevision, requestId });
 if (sent.type !== 'code-review.submit') throw new Error(JSON.stringify(sent));
 await runtime.conversation.waitForIdle(BACKGROUND_CONTEXT);
}
await review({ kind: 'part', taskId: 'T1', partId: 'T2' }, { verdict: 'approve', versions: versions.filter(v => v.hash === apiHash), comments: [], overall: 'The hours API is ready.' }, 'demo-api-approval');
await review({ kind: 'task', taskId: 'T1' }, { verdict: 'request-changes', versions, overall: 'Use the shared hours API.', comments: [{ path: 'web/Hours.svelte', side: 'after', startLine: 5, endLine: 5, contentHash: webHash, quotedText: "  const saturday = '08:00–16:00';", note: 'Read the Saturday hours from the API, not a constant.' }] }, 'demo-earlier-review');
// A real jj rebase and edit after the review. The old version stays available for comparisons.
jj('new', 'main'); await writeFile(join(root, 'pricing.md'), 'Bread pricing will be published separately.\n'); jj('commit', '-m', 'docs: bread prices\n\nKemiri-Task: T4'); const other = parent(); jj('bookmark', 'set', 'main', '-r', other);
await runtime.taskChanges.declareChanges([other], ['T4'], 'worker-declaration');
jj('rebase', '-r', old, '-d', 'main'); const rewritten = jj('--ignore-working-copy', 'log', '--no-graph', '-r', 'description(substring:"weekend hours page")', '-T', 'commit_id');
jj('edit', rewritten); await writeFile(join(root, 'web/Hours.svelte'), page(true)); jj('commit', '-m', 'feat(web): weekend hours page\n\nKemiri-Task: T3'); const latest = parent();
await runtime.taskChanges.declareChanges([latest], ['T3'], 'worker-declaration', { runId: 'hours-web-2', threadId: 'main' });
await runtime.taskChanges.poll();
const workspace = await runtime.workers.createWorkspace('hours-web');
const workspaceEdit = Bun.spawnSync(['jj', '--config=user.name="Bakery Demo"', '--config=user.email="demo@example.test"', 'new', latest], { cwd: workspace });
if (workspaceEdit.exitCode !== 0) throw new Error(workspaceEdit.stderr.toString());
await appendFile(join(workspace, 'web/hours.css'), '\n/* Draft spacing */\n');
await Bun.write(output, JSON.stringify({ url: setup.server.url, projectId, pid: process.pid, root: setup.root, taskId: 'T1', partId: 'T3' }));
console.log('Synthetic code review backend ready.');
process.on('SIGTERM', async () => { client.close(); await setup.cleanup(); process.exit(0); });
await new Promise(() => {});
