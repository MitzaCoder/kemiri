import { execFile } from 'node:child_process';
import { childEnvironment } from './child-environment.ts';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import type { MarketplaceFileChange, MarketplaceRegistration, SkillsMarketplaceRequest } from '@kemiri/protocol';
import type { LoadedSkill } from './context.ts';
import { parseFrontmatter } from './frontmatter.ts';
import { readJsonFile, writeJsonFile } from './fs-json.ts';

const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const day = 24 * 60 * 60 * 1000;
const cataloguePath = '.claude-plugin/marketplace.json';
const manifestPath = '.claude-plugin/plugin.json';
const components = ['commands', 'agents', 'hooks', 'mcpServers', 'lspServers', 'outputStyles', 'workflows', 'monitors', 'dependencies', 'experimental', 'network'];
const componentPaths: Record<string, string> = { mcpServers: '.mcp.json', lspServers: '.lsp.json' };
const validName = (name: unknown): name is string => typeof name === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name);
function object(value: unknown): Record<string, unknown> {
 if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a manifest object');
 return value as Record<string, unknown>;
}
export function githubRepository(input: string): string {
 const repository = input.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\/$/, '').replace(/\.git$/, '');
 if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || repository.split('/').some(part => part === '.' || part === '..')) throw new Error('Enter a GitHub URL or owner/repo');
 return repository.toLowerCase();
}
function trackingRef(input = ''): string {
 const ref = input.trim();
 if (ref && (!/^[\w./-]+$/.test(ref) || ref.startsWith('-') || ref.includes('..') || ref.includes('//'))) throw new Error('Invalid branch, tag or commit');
 return ref;
}
function containedPath(root: string, path: unknown): string {
 if (typeof path !== 'string' || path.startsWith('/') || path.includes('\\') || path.split('/').includes('..') || path.includes('\0')) throw new Error('Invalid plugin or skill path');
 const result = posix.normalize(posix.join(root, path)).replace(/\/$/, '');
 return result === '.' ? '' : result;
}
const inside = (path: string, root: string) => !root || path === root || path.startsWith(root + '/');
const paths = (value: unknown): unknown[] => value === undefined ? [] : Array.isArray(value) ? value : [value];
export type MarketplaceTree = { commit: string; files: Map<string, Buffer> };
export type MarketplaceFetch = (repository: string, ref: string) => Promise<MarketplaceTree>;

/** Fetch objects, not a checkout. No remote config, hooks, filters, submodules or plugin code runs. */
export async function fetchMarketplace(repository: string, ref: string, source = `https://github.com/${repository}.git`): Promise<MarketplaceTree> {
 const directory = await mkdtemp(join(tmpdir(), 'kemiri-marketplace-'));
 const deadline = Date.now() + 120_000;
 const env = Object.fromEntries(Object.entries(childEnvironment()).filter(([key]) => !key.startsWith('GIT_')));
 Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' });
 const git = (...args: string[]) => new Promise<Buffer>((resolve, reject) => {
  if (Date.now() >= deadline) return reject(new Error('Marketplace fetch timed out'));
  execFile('git', ['-c', 'credential.helper=', '-c', 'credential.https://github.com.helper=!gh auth git-credential', '-c', 'core.hooksPath=/dev/null', '-c', 'http.followRedirects=false', ...args], {
   cwd: directory, env, timeout: deadline - Date.now(), killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024, encoding: 'buffer',
  }, (error, stdout) => error ? reject(new Error('GitHub fetch failed or timed out. Check the backend GitHub login and reference.')) : resolve(stdout));
 });
 try {
  await git('init', '--bare', '--template=');
  await git('fetch', '--no-tags', '--no-recurse-submodules', '--depth=1', '--', source, ref || 'HEAD');
  const commit = (await git('rev-parse', 'FETCH_HEAD^{commit}')).toString().trim();
  const entries = (await git('ls-tree', '-rz', commit)).toString().split('\0').filter(Boolean);
  const files = new Map<string, Buffer>();
  for (const entry of entries) {
   const match = /^(100644|100755) blob ([a-f0-9]+)\t([\s\S]+)$/.exec(entry);
   if (!match) throw new Error('Symlinks and submodules are not supported');
   const path = match[3]!;
   if (containedPath('', path) !== path || path.split('/').some(part => part.toLowerCase() === '.git')) throw new Error('Invalid tree path');
   files.set(path, await git('cat-file', 'blob', match[2]!));
  }
  return { commit, files };
 } finally { await rm(directory, { recursive: true, force: true }); }
}

type SnapshotSkill = { name: string; plugin: string; localName: string; description: string; relativePath: string; version: string };
type Snapshot = { commit: string; digest: string; name: string; owner: string; skills: SnapshotSkill[]; notices: string[]; files: Record<string, string> };
type Registration = { id: string; repository: string; ref: string; projects: string[]; approved?: Snapshot; candidate?: Snapshot; removed: (SnapshotSkill & { digest: string; commit: string })[]; checkedAt?: number; error?: string };

export function parseMarketplace(tree: MarketplaceTree): { snapshot: Snapshot; files: Map<string, Buffer> } {
 const json = (path: string) => { try { return object(JSON.parse(tree.files.get(path)?.toString() ?? 'null')); } catch { throw new Error(`Invalid JSON manifest: ${path}`); } };
 for (const path of tree.files.keys()) if (containedPath("", path) !== path || path.split("/").some(part => part.toLowerCase() === ".git")) throw new Error("Invalid tree path");
 const catalogue = json(cataloguePath);
 const owner = object(catalogue.owner).name;
 if (!validName(catalogue.name) || typeof owner !== 'string' || !owner.trim() || !Array.isArray(catalogue.plugins)) throw new Error('Invalid marketplace manifest');
 const marketplace = catalogue.name;
 const files = new Map<string, Buffer>([[cataloguePath, tree.files.get(cataloguePath)!]]);
 const skills: SnapshotSkill[] = [];
 const notices: string[] = [];
 const pluginNames = new Set<string>();
 const skillNames = new Set<string>();
 for (const raw of catalogue.plugins) {
  const entry = object(raw);
  if (!validName(entry.name) || pluginNames.has(entry.name) || entry.source === undefined) throw new Error('Invalid or duplicate plugin name');
  const plugin = entry.name;
  pluginNames.add(plugin);
  if (typeof entry.source !== 'string') { notices.push(`${plugin}: remote source — not supported yet`); continue; }
  const pluginRoot = catalogue.metadata ? object(catalogue.metadata).pluginRoot : undefined;
  const root = containedPath(typeof pluginRoot === 'string' && !entry.source.startsWith('.') ? containedPath('', pluginRoot) : '', entry.source);
  if (!Array.from(tree.files.keys()).some(path => inside(path, root))) throw new Error(`Missing plugin directory: ${plugin}`);
  const manifestFile = posix.join(root, manifestPath);
  const manifest = tree.files.has(manifestFile) ? json(manifestFile) : undefined;
  if (manifest && !validName(manifest.name)) throw new Error(`Invalid plugin manifest: ${plugin}`);
  if (manifest && entry.strict === false && ['skills', ...components].some(key => entry[key] !== undefined)) throw new Error(`Conflicting plugin declarations: ${plugin}`);
  if (manifest) files.set(manifestFile, tree.files.get(manifestFile)!);
  for (const component of components) {
   const componentRoot = posix.join(root, componentPaths[component] ?? component);
   if (entry[component] !== undefined || manifest?.[component] !== undefined || [...tree.files.keys()].some(path => inside(path, componentRoot))) notices.push(`${plugin}: ${component} — not used`);
  }
  const explicit = [...paths(entry.skills), ...paths(manifest?.skills)].map(path => containedPath(root, path));
  const directories = new Set([...explicit, ...(root || !explicit.length ? [posix.join(root, 'skills')] : [])]);
  const found = new Set<string>();
  for (const directory of directories) {
   const direct = posix.join(directory, 'SKILL.md');
   const matches = tree.files.has(direct) ? [direct] : [...tree.files.keys()].filter(path => inside(path, directory) && path.endsWith('/SKILL.md') && posix.dirname(posix.dirname(path)) === (directory || '.'));
   if (!matches.length && explicit.includes(directory)) throw new Error(`Missing declared skill directory: ${directory}`);
   matches.forEach(path => found.add(path));
  }
  if (!found.size && tree.files.has(posix.join(root, 'SKILL.md'))) found.add(posix.join(root, 'SKILL.md'));
  for (const path of [...found].sort()) {
   const { frontmatter } = parseFrontmatter(tree.files.get(path)!.toString());
   const skillName = frontmatter.name?.trim() || posix.basename(posix.dirname(path));
   const description = frontmatter.description?.trim();
   if (!validName(skillName) || !description) throw new Error(`Invalid skill metadata: ${path}`);
   const name = `${plugin}@${marketplace}:${skillName}`;
   if (skillNames.has(name)) throw new Error(`Duplicate skill: ${name}`);
   skillNames.add(name);
   const version = manifest?.version ?? entry.version;
   skills.push({ name, plugin, localName: `${manifest?.name ?? plugin}:${skillName}`, description, relativePath: path, version: typeof version === 'string' ? version : '' });
   const directory = posix.dirname(path);
   for (const [file, bytes] of tree.files) if (inside(file, directory === '.' ? '' : directory)) files.set(file, bytes);
  }
  // Preserve helper files outside skill folders in relative plugins. They are never put on PATH or loaded as components.
  if (root && found.size) for (const [file, bytes] of tree.files) if (inside(file, root)) files.set(file, bytes);
 }
 const digests = Object.fromEntries([...files].sort(([a], [b]) => a.localeCompare(b)).map(([path, bytes]) => [path, hash(bytes)]));
 return { snapshot: { commit: tree.commit, digest: hash(JSON.stringify(digests)), name: marketplace, owner, skills, notices, files: digests }, files };
}

export class MarketplaceRegistry {
 readonly #path: string;
 readonly #snapshots: string;
 #registrations: Registration[] = [];
 #queue: Promise<unknown> = Promise.resolve();
 #syncJobs = new Map<string, Promise<void>>();
 #timer?: ReturnType<typeof setInterval>;
 constructor(dataDir: string, readonly changed: (projectId: string) => void, readonly fetch: MarketplaceFetch = fetchMarketplace) {
  this.#path = join(dataDir, 'marketplaces', 'registry.json');
  this.#snapshots = join(dataDir, 'marketplaces', 'snapshots');
 }
 async open() { this.#registrations = (await readJsonFile(this.#path) ?? []) as Registration[]; }
 start() {
  const check = () => { for (const registration of this.#registrations) if (this.#due(registration)) void this.#sync(registration.id, true).catch(() => {}); };
  check(); this.#timer = setInterval(check, 60 * 60 * 1000); this.#timer.unref();
 }
 async close() { clearInterval(this.#timer); await this.#queue; }
 #serialized<T>(fn: () => Promise<T>): Promise<T> { const run = this.#queue.then(fn); this.#queue = run.catch(() => {}); return run; }
 async #save(next: Registration[]) { await writeJsonFile(this.#path, next); this.#registrations = next; }
 #due(registration: Registration) { return !registration.checkedAt || Date.now() - registration.checkedAt >= (registration.error ? 60 * 60 * 1000 : day); }
 #sync(id: string, dueOnly = false): Promise<void> {
  const existing = this.#syncJobs.get(id); if (existing) return existing;
  const job = this.#serialized(() => this.#update(id, undefined, dueOnly)).finally(() => this.#syncJobs.delete(id));
  this.#syncJobs.set(id, job); return job;
 }
 #find(id?: string) { const registration = this.#registrations.find(entry => entry.id === id); if (!registration) throw new Error('Unknown marketplace'); return registration; }
 async #replace(registration: Registration) {
  await this.#save(this.#registrations.map(entry => entry.id === registration.id ? registration : entry));
  registration.projects.forEach(this.changed);
 }
 #directory(snapshot: Snapshot) { return join(this.#snapshots, snapshot.digest); }
 async #update(id: string, ref?: string, dueOnly = false) {
  const old = this.#find(id);
  if (dueOnly && !this.#due(old)) return;
  const registration = { ...old, ref: ref ?? old.ref, checkedAt: Date.now() };
  try {
   const { snapshot, files } = parseMarketplace(await this.fetch(registration.repository, registration.ref));
   if (this.#registrations.some(entry => entry.id !== id && [entry.approved?.name, entry.candidate?.name].includes(snapshot.name))) throw new Error('Marketplace name already registered');
   if (registration.approved && registration.approved.name !== snapshot.name) throw new Error('Marketplace name changed; register separately');
   await mkdir(this.#snapshots, { recursive: true, mode: 0o700 });
   const staging = await mkdtemp(join(this.#snapshots, '.stage-'));
   try {
    for (const [path, bytes] of files) { const file = join(staging, path); await mkdir(posix.dirname(file), { recursive: true, mode: 0o700 }); await writeFile(file, bytes, { mode: 0o600 }); }
    try { await rename(staging, this.#directory(snapshot)); } catch (error) { if (!['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error; }
   } finally { await rm(staging, { recursive: true, force: true }); }
   delete registration.error;
   if (registration.approved?.digest === snapshot.digest) { registration.approved = snapshot; delete registration.candidate; }
   else registration.candidate = snapshot;
  } catch (error) { registration.error = error instanceof Error ? error.message.slice(0, 500) : 'Sync failed'; if (ref !== undefined) delete registration.candidate; }
  await this.#replace(registration);
 }
 async request(request: SkillsMarketplaceRequest): Promise<MarketplaceRegistration[]> {
  if (request.action === 'list') return this.list(request.projectId);
  if (request.action === 'sync') { await this.#sync(this.#find(request.marketplaceId).id); return this.list(request.projectId); }
  return this.#serialized(async () => {
   const { action, projectId } = request;
   if (action === 'add') {
    const repository = githubRepository(request.repository ?? '');
    if (this.#registrations.some(entry => entry.repository === repository)) throw new Error('Marketplace already registered. Attach it instead.');
    const registration: Registration = { id: randomUUID(), repository, ref: trackingRef(request.ref), projects: [projectId], removed: [] };
    await this.#save([...this.#registrations, registration]);
    await this.#update(registration.id);
   } else {
    const old = this.#find(request.marketplaceId);
    const registration = { ...old };
    if (action === 'ref') await this.#update(old.id, trackingRef(request.ref));
    else {
     if (action === 'attach') registration.projects = [...new Set([...old.projects, projectId])];
     if (action === 'detach') registration.projects = old.projects.filter(id => id !== projectId);
     if (action === 'approve') {
      const candidate = old.candidate;
      if (!candidate || `${candidate.commit}:${candidate.digest}` !== request.candidateId) throw new Error('Candidate changed. Review the latest snapshot.');
      const present = new Set(candidate.skills.map(skill => skill.name));
      registration.removed = [...new Map([...old.removed, ...(old.approved?.skills ?? []).map(skill => ({ ...skill, digest: old.approved!.digest, commit: old.approved!.commit }))].filter(skill => !present.has(skill.name)).map(skill => [skill.name, skill])).values()];
      registration.approved = candidate; delete registration.candidate;
     }
     await this.#replace(registration); this.changed(projectId);
    }
   }
   return this.list(projectId);
  });
 }
 async list(projectId: string): Promise<MarketplaceRegistration[]> {
  return Promise.all(this.#registrations.map(async registration => {
   const { approved, candidate } = registration;
   const changes: MarketplaceFileChange[] = [];
   const fileText = async (snapshot: Snapshot, path: string) => {
    const bytes = await readFile(join(this.#directory(snapshot), path));
    const text = bytes.toString('utf8');
    return bytes.includes(0) || !Buffer.from(text).equals(bytes) ? `Binary file · SHA-256 ${hash(bytes)}` : text;
   };
   if (candidate) for (const path of new Set([...Object.keys(approved?.files ?? {}), ...Object.keys(candidate.files)])) {
    const before = approved && Object.hasOwn(approved.files, path);
    const after = Object.hasOwn(candidate.files, path);
    if (before && after && approved!.files[path] === candidate.files[path]) continue;
    changes.push({ path, ...(before ? { before: await fileText(approved!, path) } : {}), ...(after ? { after: await fileText(candidate, path) } : {}) });
   }
   return { id: registration.id, repository: registration.repository, ref: registration.ref, attached: registration.projects.includes(projectId), projects: registration.projects,
    name: (candidate ?? approved)?.name, owner: (candidate ?? approved)?.owner, approvedCommit: approved?.commit, candidateCommit: candidate?.commit,
    candidateId: candidate ? `${candidate.commit}:${candidate.digest}` : undefined, changes, notices: (candidate ?? approved)?.notices ?? [], checkedAt: registration.checkedAt, error: registration.error };
  }));
 }
 skills(projectId: string, includeRemoved = false): LoadedSkill[] {
  return this.#registrations.flatMap(registration => {
   const snapshot = registration.approved;
   if (!snapshot || !registration.projects.includes(projectId)) return [];
   return [...snapshot.skills, ...(includeRemoved ? registration.removed : [])].map(skill => ({
    name: skill.name, description: skill.description, path: join(this.#snapshots, "digest" in skill ? String(skill.digest) : snapshot.digest, skill.relativePath), scope: 'project', origin: 'project', source: 'claude', hides: [],
    pluginIdentity: `${skill.plugin}@${snapshot.name}:${skill.localName.split(':').at(-1)}`, legacyName: skill.localName,
    marketplace: { marketplace: snapshot.name, plugin: skill.plugin, version: skill.version || ("commit" in skill ? String(skill.commit) : snapshot.commit).slice(0, 12), commit: "commit" in skill ? String(skill.commit) : snapshot.commit, removed: !snapshot.skills.includes(skill), replacedLocal: false },
   }));
  });
 }
}
