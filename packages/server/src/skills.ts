/** Backend-owned per-project choices, never written into a checkout. */
import type { ProjectSkill, SkillRole, SkillsProjectSetRequest } from "@kemiri/protocol";
import { join } from "node:path";
import type { LoadedSkill } from "./context.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import { MarketplaceRegistry } from "./marketplaces.ts";
import { MCP_ROLES } from "./mcp.ts";

type Choices = Record<string, Record<string, SkillRole[] | null>>;
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export class ProjectSkillStore {
	readonly path: string;
 readonly marketplaces: MarketplaceRegistry;
	#choices: Choices = Object.create(null);
	#chain: Promise<unknown> = Promise.resolve();
	constructor(dataDir: string, readonly changed: (projectId: string) => void = () => {}) {
		this.path = join(dataDir, "skills", "projects.json");
  this.marketplaces = new MarketplaceRegistry(dataDir, changed);
	}
	async open(): Promise<void> {
		await this.marketplaces.open();
  let stored: unknown;
		try { stored = await readJsonFile(this.path); } catch (error) {
			if (!(error instanceof SyntaxError)) throw error;
		}
		this.#choices = Object.create(null);
		if (!record(stored)) return;
		for (const [projectId, entries] of Object.entries(stored)) {
			if (!record(entries)) continue;
			const choices: Record<string, SkillRole[] | null> = Object.create(null);
			for (const [name, roles] of Object.entries(entries)) {
				if (roles === null && name.includes("@")) { choices[name] = null; continue; }
    if (!name || !Array.isArray(roles) || !roles.every(role => MCP_ROLES.includes(role))) continue;
				choices[name] = MCP_ROLES.filter(role => roles.includes(role));
			}
			this.#choices[projectId] = choices;
		}
	}
	roles(projectId: string, name: string): SkillRole[] | undefined {
		const roles = this.#choices[projectId]?.[name];
		return roles == null ? undefined : [...roles];
	}
	#effectiveRoles(projectId: string, skill: LoadedSkill): SkillRole[] | undefined {
  if (Object.hasOwn(this.#choices[projectId] ?? {}, skill.name)) return this.roles(projectId, skill.name);
  return skill.marketplace?.replacedLocal && skill.legacyName ? this.roles(projectId, skill.legacyName) : undefined;
 }
 async migrate(projectId: string, skills: readonly LoadedSkill[]) {
  const changes = skills.flatMap(skill => {
   if (!skill.marketplace?.replacedLocal || Object.hasOwn(this.#choices[projectId] ?? {}, skill.name)) return [];
   const roles = this.#effectiveRoles(projectId, skill);
   return roles === undefined ? [] : [{ name: skill.name, roles }];
  });
  if (changes.length) await this.set(projectId, changes);
 }
 list(projectId: string, skills: readonly LoadedSkill[]): ProjectSkill[] {
		return skills.map(skill => {
			const roles = this.#effectiveRoles(projectId, skill);
			return { name: skill.name, description: skill.description, path: skill.path, origin: skill.origin,
				source: skill.source, ...(skill.marketplace ? { marketplace: skill.marketplace } : {}), hides: [...skill.hides], roles: roles ?? [...MCP_ROLES], decided: roles !== undefined };
		});
	}
	filter(projectId: string, role: SkillRole, skills: readonly LoadedSkill[]): LoadedSkill[] {
		return skills.filter(skill => !skill.marketplace?.removed && (this.#effectiveRoles(projectId, skill)?.includes(role) ?? true));
	}
	async set(projectId: string, changes: SkillsProjectSetRequest["changes"]): Promise<void> {
		const run = this.#chain.then(async () => {
			const entries = Object.assign(Object.create(null), this.#choices[projectId]) as Record<string, SkillRole[] | null>;
			for (const { name, roles } of changes) {
				if (roles === null) { if (name.includes("@")) entries[name] = null; else delete entries[name]; }
				else entries[name] = MCP_ROLES.filter(role => roles.includes(role));
			}
			const next = Object.assign(Object.create(null), this.#choices, { [projectId]: entries }) as Choices;
			await writeJsonFile(this.path, next, 0o600);
			this.#choices = next;
			this.changed(projectId);
		});
		this.#chain = run.catch(() => undefined);
		await run;
	}
}
