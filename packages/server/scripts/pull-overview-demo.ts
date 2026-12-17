/**
 * Synthetic backend for pull request proof: one bakery project, a fake `gh` and a local bare Git remote.
 * Nothing leaves this computer. Set DEMO_ORIGINS to the web origin and DEMO_OUTPUT to a temporary file. DEMO_POSTING=1 allows posting reviews.
 */
import { mkdir, mkdtemp, rm, writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSetup, TestClient } from '../test/support.ts';
import { runHostCommand } from '../src/host-commands.ts';
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';

const output = process.env.DEMO_OUTPUT ?? '/tmp/pull-overview-demo.json';
// The server must start after PATH names the fake `gh`, so build everything first.
const root = await mkdtemp(join(tmpdir(), 'pull-overview-demo-'));
const work = join(root, 'pr-work'), remote = join(root, 'pr-remote.git'), bin = join(root, 'bin'), fixtures = join(root, 'gh-fixtures');
await mkdir(work, { recursive: true }); await mkdir(bin, { recursive: true }); await mkdir(fixtures, { recursive: true });
const env = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Sam Reviewer', GIT_AUTHOR_EMAIL: 'sam@example.test', GIT_COMMITTER_NAME: 'Sam Reviewer', GIT_COMMITTER_EMAIL: 'sam@example.test' };
const git = (...args: string[]) => {
 const result = Bun.spawnSync(['git', ...args], { cwd: work, env });
 if (result.exitCode !== 0) throw new Error(result.stderr.toString());
 return result.stdout.toString().trim();
};
async function commit(files: Record<string, string>, message: string) {
 for (const [path, text] of Object.entries(files)) { await mkdir(join(work, path, '..'), { recursive: true }); await writeFile(join(work, path), text); }
 git('add', '.'); git('commit', '-m', message); return git('rev-parse', 'HEAD');
}
git('init', '-b', 'main');

const helperLines = [
 '',
 'export function formatPrice(price: number) {',
 '  return `€${price.toFixed(2)}`;',
 '}',
 '',
 'export function sortByName<T extends { name: string }>(list: T[]) {',
 '  return [...list].sort((a, b) => a.name.localeCompare(b.name));',
 '}',
 '',
 'export function cheapest<T extends { price: number }>(list: T[]) {',
 '  return list.reduce((best, item) => (item.price < best.price ? item : best), list[0]);',
 '}',
 '',
 'export function totalPrice(list: { price: number }[]) {',
 '  return list.reduce((sum, item) => sum + item.price, 0);',
 '}',
 '',
 'export function countByPrice(list: { price: number }[]) {',
 '  const counts = new Map<number, number>();',
 '  for (const item of list) counts.set(item.price, (counts.get(item.price) ?? 0) + 1);',
 '  return counts;',
 '}',
 '',
];
const itemsBase = ["export const items = [", "  { name: 'Sourdough loaf', price: 6 },", "  { name: 'Almond croissant', price: 4 },", "  { name: 'Rye roll', price: 2 },", '];', ...helperLines, 'export function priceOf(name: string) {', '  return items.find(item => item.name === name)?.price ?? 0;', '}', ''].join('\n');
const itemsHead = ["export type Allergen = 'gluten' | 'nuts' | 'dairy';", '', "export const items = [", "  { name: 'Sourdough loaf', price: 6, allergens: ['gluten'] as Allergen[] },", "  { name: 'Almond croissant', price: 4, allergens: ['gluten', 'nuts', 'dairy'] as Allergen[] },", "  { name: 'Rye roll', price: 2, allergens: ['gluten'] as Allergen[] },", "  { name: 'Fruit tart', price: 5, allergens: ['dairy'] as Allergen[] },", '];', ...helperLines, 'export function priceOf(name: string) {', '  return items.find(item => item.name === name)?.price ?? 0;', '}', '', 'export function allergensOf(name: string) {', '  return items.find(item => item.name === name)?.allergens ?? [];', '}', ''].join('\n');
const base = await commit({
 'src/menu/items.ts': itemsBase,
 'src/menu/render.ts': "import { items } from './items';\n\nexport function renderMenu() {\n  return items.map(item => `${item.name} — ${item.price}`).join('\\n');\n}\n",
 'web/Menu.svelte': '<h2>Menu</h2>\n<p>Fresh every morning.</p>\n',
}, 'Start the menu');
git('checkout', '-b', 'feature/allergen-filter');
await commit({ 'src/menu/items.ts': itemsHead}, 'Add allergens to the menu items');
await commit({
 'src/menu/filter.ts': "import { items, type Allergen } from './items';\n\nexport function withoutAllergens(avoid: Allergen[]) {\n  return items.filter(item => !item.allergens.some(allergen => avoid.includes(allergen)));\n}\n",
 'src/menu/render.ts': "import { withoutAllergens } from './filter';\nimport type { Allergen } from './items';\n\nexport function renderMenu(avoid: Allergen[] = []) {\n  return withoutAllergens(avoid).map(item => `${item.name} — ${item.price}`).join('\\n');\n}\n",
}, 'Filter the menu by allergen');
const head = await commit({
 'web/Menu.svelte': "<script lang=\"ts\">\n  import { renderMenu } from '../src/menu/render';\n  let avoid = $state<('gluten' | 'nuts' | 'dairy')[]>([]);\n</script>\n\n<h2>Menu</h2>\n<fieldset>\n  <legend>Avoid</legend>\n  {#each ['gluten', 'nuts', 'dairy'] as allergen}\n    <label><input type=\"checkbox\" bind:group={avoid} value={allergen} /> {allergen}</label>\n  {/each}\n</fieldset>\n<pre>{renderMenu(avoid)}</pre>\n",
 'src/menu/filter.test.ts': "import { expect, test } from 'bun:test';\nimport { withoutAllergens } from './filter';\n\ntest('hides every item with a chosen allergen', () => {\n  expect(withoutAllergens(['nuts']).map(item => item.name)).not.toContain('Almond croissant');\n});\n",
}, 'Show the allergen filter on the menu page');
git('init', '--bare', remote); Bun.spawnSync(['git', '--git-dir', remote, 'config', 'uploadpack.allowFilter', 'true']); Bun.spawnSync(['git', '--git-dir', remote, 'config', 'uploadpack.allowReachableSHA1InWant', 'true']);
git('push', remote, 'main', 'feature/allergen-filter');

const longBody = [
 '## What changes',
 '',
 'Guests can now hide menu items that contain an allergen they want to avoid. The filter sits above the menu on the page and remembers nothing, so a shared tablet starts clean for the next guest.',
 '',
 '- Every menu item carries a list of allergens.',
 '- `withoutAllergens` removes any item that shares one with the guest\'s choices.',
 '- The page shows three check boxes: gluten, nuts and dairy.',
 '',
 '## Why',
 '',
 'Staff were answering the same allergen questions at the counter every morning. A printed list went out of date whenever a recipe changed.',
 '',
 '## How to try it',
 '',
 'Open the menu page, tick **nuts** and confirm the almond croissant disappears. Tick **gluten** as well and only the fruit tart should remain.',
 '',
 '## Not in this change',
 '',
 'Saving a guest\'s choices, translated allergen names and the printed menu. These are separate follow-ups.',
].join('\n');
const now = Date.now(), ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const person = (login: string, name: string) => ({ login, name, avatarUrl: `https://avatars.githubusercontent.com/u/${login.length * 7}` });
const detail = {
 number: 42, title: 'Add an allergen filter to the weekend menu', bodyText: longBody, url: 'https://github.com/example-org/bakery/pull/42',
 author: { login: 'sample-reviewer' }, state: 'OPEN', isDraft: false, reviewDecision: 'REVIEW_REQUIRED', mergeable: 'MERGEABLE',
 baseRefName: 'main', headRefName: 'feature/allergen-filter', baseRefOid: base, headRefOid: head,
 commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [
  { __typename: 'CheckRun', name: 'Unit tests', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: 'https://example.test/checks/1' },
  { __typename: 'CheckRun', name: 'Lint', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: 'https://example.test/checks/2' },
  { __typename: 'CheckRun', name: 'Browser tests', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://example.test/checks/3' },
 ] } } } }] },
 reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [
  { id: 'thread-1', path: 'src/menu/filter.ts', line: 4, originalLine: 4, diffSide: 'RIGHT', isOutdated: false, isResolved: false, comments: { nodes: [
   { id: 'c1', bodyText: 'Should an item with no allergen list count as safe?', author: { login: 'sample-colleague' }, createdAt: ago(300), url: 'https://github.com/example-org/bakery/pull/42', diffHunk: '@@ -0,0 +1,5 @@\n+import { items, type Allergen } from \'./items\';\n+\n+export function withoutAllergens(avoid: Allergen[]) {\n+  return items.filter(item => !item.allergens.some(allergen => avoid.includes(allergen)));\n+}' },
   { id: 'c2', bodyText: 'Every item has a list now, so the type forbids it.', author: { login: 'sample-reviewer' }, createdAt: ago(240), url: 'https://github.com/example-org/bakery/pull/42' },
  ] } },
 ] },
};
await writeFile(join(fixtures, 'pull-review.json'), JSON.stringify(detail));
const item = {
 __typename: 'PullRequest', title: detail.title, url: detail.url, number: 42, state: 'OPEN', isDraft: false, updatedAt: ago(35), createdAt: ago(60 * 26),
 author: { ...person('sample-reviewer', 'Sam Reviewer') }, totalCommentsCount: 7, body: longBody, mergeStateStatus: 'BLOCKED',
 labels: { nodes: [{ name: 'menu' }, { name: 'guest-facing' }, { name: 'needs-review' }] }, assignees: { nodes: [{ login: 'sample-reviewer' }] }, milestone: { title: 'Weekend launch' },
 closingIssuesReferences: { nodes: [{ number: 31, title: 'Guests ask about nuts every morning', url: 'https://github.com/example-org/bakery/issues/31', state: 'OPEN' }, { number: 34, title: 'Print an allergen list', url: 'https://github.com/example-org/bakery/issues/34', state: 'OPEN' }] },
 files: { nodes: [{ path: 'src/menu/items.ts' }, { path: 'src/menu/filter.ts' }, { path: 'src/menu/filter.test.ts' }, { path: 'src/menu/render.ts' }, { path: 'web/Menu.svelte' }] },
 recent: { totalCount: 3, nodes: [{ commit: { messageHeadline: 'Add allergens to the menu items' } }, { commit: { messageHeadline: 'Filter the menu by allergen' } }, { commit: { messageHeadline: 'Show the allergen filter on the menu page' } }] },
 reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [
  { isResolved: false, path: 'src/menu/filter.ts', comments: { nodes: [{ author: { login: 'sample-colleague' }, bodyText: 'Should an item with no allergen list count as safe?', createdAt: ago(300) }] } },
  { isResolved: true, path: 'web/Menu.svelte', comments: { nodes: [{ author: { login: 'sample-colleague' }, bodyText: 'Label the check boxes.', createdAt: ago(900) }] } },
 ] },
 headRefName: 'feature/allergen-filter', baseRefName: 'main', mergeable: 'MERGEABLE', additions: 52, deletions: 9, changedFiles: 5, reviewDecision: 'REVIEW_REQUIRED',
 reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'User', ...person('sample-account', 'Alex Example') } }, { requestedReviewer: { __typename: 'User', ...person('sample-lead', 'Robin Lead') } }] },
 latestOpinionatedReviews: { nodes: [
  { author: person('sample-colleague', 'Casey Colleague'), state: 'CHANGES_REQUESTED', submittedAt: ago(300) },
  { author: person('sample-baker', 'Jordan Baker'), state: 'APPROVED', submittedAt: ago(120) },
 ] },
 commits: { nodes: [{ commit: { statusCheckRollup: { contexts: {
  pageInfo: { hasNextPage: false, endCursor: null },
  nodes: [{ __typename: 'CheckRun', name: 'Unit tests', status: 'COMPLETED', conclusion: 'SUCCESS' }, { __typename: 'CheckRun', name: 'Lint', status: 'COMPLETED', conclusion: 'SUCCESS' }, { __typename: 'CheckRun', name: 'Browser tests', status: 'COMPLETED', conclusion: 'FAILURE' }],
  checkRunCountsByState: [{ state: 'SUCCESS', count: 2 }, { state: 'FAILURE', count: 1 }], statusContextCountsByState: [],
 } } } }] },
};
const row = (number: number, title: string, author: string, authorName: string, checks: string, review: string | null, body: string, minutes: number) => ({
 number, title, author: { login: author, name: authorName, avatarUrl: `https://avatars.githubusercontent.com/u/${number}` }, createdAt: ago(minutes + 400), totalCommentsCount: number % 5,
 repository: { nameWithOwner: 'example-org/bakery' }, url: `https://github.com/example-org/bakery/pull/${number}`, headRefName: `feature/${number}`, baseRefName: 'main', headRefOid: `synthetic-${number}`,
 updatedAt: ago(minutes), bodyText: body, isDraft: false, additions: 20 + number, deletions: number % 9, changedFiles: 2 + number % 4, reviewDecision: review, commits: { nodes: [{ commit: { statusCheckRollup: { state: checks } } }] },
});
const waiting = { ...row(42, detail.title, 'sample-reviewer', 'Sam Reviewer', 'FAILURE', 'REVIEW_REQUIRED', 'Guests can hide menu items that contain an allergen they want to avoid.', 35),
 reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'User', login: 'sample-account' } }] }, timelineItems: { nodes: [{ id: 'event-42', createdAt: ago(40), requestedReviewer: { __typename: 'User', login: 'sample-account' } }] } };
const own = row(43, 'Update the opening hours', 'sample-account', 'Alex Example', 'SUCCESS', 'CHANGES_REQUESTED', 'Sunday opens at nine.', 180);
const others = [row(44, 'Improve menu spacing', 'sample-colleague', 'Casey Colleague', 'PENDING', null, 'Tighter rows on small tablets.', 600), row(46, 'Order form: remember the pickup time', 'sample-baker', 'Jordan Baker', 'SUCCESS', 'APPROVED', 'Keeps the last pickup time for repeat guests.', 1500)];
await writeFile(join(fixtures, 'data.json'), JSON.stringify({ item, waiting, own, others, detail }));
await writeFile(join(bin, 'gh'), `#!/usr/bin/env bun
import { readFileSync } from 'node:fs';
const data = JSON.parse(readFileSync(${JSON.stringify(join(fixtures, 'data.json'))}, 'utf8'));
const args = process.argv.slice(2);
if (args.includes('user/teams')) process.exit(0);
if (args.includes('--slurp')) {
  // The submit preview checks every draft line against GitHub's file patches.
  const files = ['src/menu/items.ts', 'src/menu/filter.ts', 'src/menu/filter.test.ts', 'src/menu/render.ts', 'web/Menu.svelte'];
  const rows = files.map(filename => {
    const diff = Bun.spawnSync(['git', '--git-dir', ${JSON.stringify(remote)}, 'diff', '--no-color', '--unified=3', data.detail.baseRefOid, data.detail.headRefOid, '--', filename]).stdout.toString();
    return { filename, status: 'modified', patch: diff.slice(diff.indexOf('@@')) };
  });
  console.log(JSON.stringify([rows]));
  process.exit(0);
}
if (args.join(' ').includes('graphql --input -')) {
  // The submit preview's preflight reads the pull request this way; answer it so the ten-second hold can be shown.
  const request = JSON.parse(await Bun.stdin.text());
  if (String(request.query).includes('states:[PENDING]')) {
    console.log(JSON.stringify({ data: { viewer: { login: 'sample-account' }, repository: { nameWithOwner: 'example-org/bakery', pullRequest: { id: 'PR_demo', number: 42, headRefOid: data.detail.headRefOid, baseRefOid: data.detail.baseRefOid, state: 'OPEN', author: { login: 'sample-reviewer' }, reviews: { pageInfo: { hasNextPage: false }, nodes: [] }, reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [] } } } } }));
    process.exit(0);
  }
  process.exit(1);
}
const query = args.find(arg => arg.startsWith('query=')) ?? '';
const out = value => { console.log(JSON.stringify(value)); process.exit(0); };
if (query.includes('issueOrPullRequest')) out({ data: { repository: { issueOrPullRequest: data.item } } });
if (query.startsWith('query=query($owner:') && !query.includes('mutation')) out({ data: { viewer: { login: 'sample-account' }, repository: { nameWithOwner: 'example-org/bakery', pullRequest: data.detail } } });
const page = nodes => ({ issueCount: nodes.length, nodes });
const result = { viewer: { login: 'sample-account' }, waiting: page([data.waiting]), own: page([data.own]) };
for (const match of query.matchAll(/(repo\\d+): search/g)) result[match[1]] = page([data.waiting, data.own, ...data.others]);
out({ data: result });
`);
await chmod(join(bin, 'gh'), 0o755);
process.env.PATH = `${bin}:${process.env.PATH}`;

const final = await createSetup({ allowedOrigins: (process.env.DEMO_ORIGINS ?? 'http://localhost:5210').split(','), terminals: false,
 githubReviews: { run: (command, args, options) => runHostCommand(command, args, options), remote: () => remote } });
const client = await TestClient.open(final.server);
process.on('SIGTERM', async () => { client.close(); await final.cleanup(); await rm(root, { recursive: true, force: true }); process.exit(0); });
await client.request({ type: 'hello', protocolVersion: 1, client: { name: 'demo', features: ['pull-requests', 'pull-diffs', 'pull-review-notes', 'pull-review-submit'] } });
const added = await client.request({ type: 'projects.add', path: final.projectDir });
if (added.type !== 'projects.add') throw new Error(JSON.stringify(added));
await client.request({ type: 'projects.configure', projectId: added.project.id, name: 'Little bakery', coordinatorModel: { provider: 'faux', modelId: 'faux-1' }, workerModels: [{ provider: 'faux', modelId: 'faux-1' }], links: { jiraSite: null, jiraProjects: [], githubRepos: ['example-org/bakery'] } });

// Review proof: a scripted pre-read and answers from the fake model, plus two private draft comments.
const pullSource = { kind: 'pull' as const, ref: detail.url };
const lineIn = (path: string, text: string) => {
 const lines = git('show', `${head}:${path}`).split('\n');
 const at = lines.findIndex(line => line.includes(text));
 if (at < 0) throw new Error(`No line with ${text} in ${path}`);
 return { path, side: 'after' as const, line: at + 1, quote: lines[at]! };
};
const filterNote = { ...lineIn('src/menu/filter.ts', 'return items.filter'), comment: 'An item with no allergen list would stop the page here. Can that happen?' };
const pageNote = { ...lineIn('web/Menu.svelte', 'bind:group={avoid}'), comment: 'Guests tick boxes quickly. Does the menu redraw fast enough on a tablet?' };
// The server only trusts lines the model read first, so every scripted turn reads the files it cites.
const reading = (...paths: string[]) => fauxAssistantMessage(paths.map(path => fauxToolCall('read_changed_file', { path })), { stopReason: 'toolUse' });
const answer = (text: string, note = filterNote) => [reading(note.path), fauxAssistantMessage(JSON.stringify({ answer: text, citations: [note] }))];
final.faux.setResponses([
 reading('src/menu/filter.ts', 'web/Menu.svelte'),
 fauxAssistantMessage(JSON.stringify({ summary: 'Guests can hide menu items that contain an allergen. Most of the logic is in the new filter.', risks: [
  { path: 'src/menu/filter.ts', reason: 'New filter. Check items without an allergen list.' },
  { path: 'src/menu/items.ts', reason: 'Every item now needs an allergen list.' },
  { path: 'web/Menu.svelte', reason: 'The page filters again on every tick.' },
 ], notes: [filterNote, pageNote] })),
 ...answer('The filter keeps an item only if none of its allergens is in the guest\'s list. An item with no list would stop it.'),
 ...answer('This hunk adds the three allergens and gives every item a list. The filter reads them.'),
 ...answer('The page passes the ticked boxes to the filter and shows what is left.'),
]);
const opened = await client.request({ type: 'pull-review.get', projectId: added.project.id, source: pullSource });
if (opened.type !== 'pull-review.get') throw new Error(JSON.stringify(opened));
const draftLine = (id: string, found: ReturnType<typeof lineIn>, body: string) => ({ kind: 'line' as const, id, anchor: { path: found.path, side: found.side, startLine: found.line, endLine: found.line, quote: found.quote }, body });
await client.request({ type: 'pull-review.save-draft', projectId: added.project.id, source: pullSource, account: opened.review.account, version: opened.review.version, expectedRevision: 0, summary: '', verdict: 'COMMENT', items: [
 draftLine('draft-1', lineIn('src/menu/items.ts', "'Fruit tart'"), 'Could the allergen list be a named constant?'),
 draftLine('draft-2', lineIn('web/Menu.svelte', '<legend>'), 'Please label this group for screen readers.'),
] });
// DEMO_POSTING=1 turns posting on so the ten-second hold and its Undo can be shown; the fake gh records the write.
if (process.env.DEMO_POSTING === '1') await client.request({ type: 'pull-review.posting', projectId: added.project.id, enabled: true });
await Bun.write(output, JSON.stringify({ url: final.server.url, projectId: added.project.id, pid: process.pid, pull: 'https://github.com/example-org/bakery/pull/42' }));
console.log('Pull overview demo ready');
await new Promise(() => {});
