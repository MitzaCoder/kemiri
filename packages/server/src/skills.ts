/** Backend-owned per-project choices, never written into a checkout. */
import type { ProjectSkill, SkillMode, SkillRole, SkillsProjectSetRequest } from "@kemiri/protocol";
import { join } from "node:path";
import { renderAlwaysSkill, renderSkillEntry, type LoadedSkill } from "./context.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import { MarketplaceRegistry } from "./marketplaces.ts";
import { MCP_ROLES } from "./mcp.ts";

/** What the owner chose for one skill. `roles` stay while the mode is never or command, so switching back restores them. */
type Choice = { mode: SkillMode; roles: SkillRole[] };
/** A `null` marks a marketplace skill name whose choice was forgotten but whose name is kept. */
type Choices = Record<string, Record<string, Choice | null>>;
/** The first time each project listed each skill, in milliseconds; 0 for the skills present at the first listing. */
type Seen = Record<string, Record<string, number>>;
const MODES: readonly SkillMode[] = ["never", "command", "automatic", "always"];
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const validRoles = (value: unknown): value is SkillRole[] => Array.isArray(value) && value.every(role => MCP_ROLES.includes(role));
const orderedRoles = (roles: readonly SkillRole[]): SkillRole[] => MCP_ROLES.filter(role => roles.includes(role));
const approximateTokens = (text: string): number => Math.ceil(text.length / 4);
const DEFAULT_CHOICE: Choice = { mode: "automatic", roles: [...MCP_ROLES] };

export class ProjectSkillStore {
	readonly path: string;
	readonly seenPath: string;
	readonly marketplaces: MarketplaceRegistry;
	#choices: Choices = Object.create(null);
	#seen: Seen = Object.create(null);
	#chain: Promise<unknown> = Promise.resolve();
	constructor(dataDir: string, readonly changed: (projectId: string) => void = () => {}, readonly now: () => number = Date.now) {
		this.path = join(dataDir, "skills", "projects.json");
		this.seenPath = join(dataDir, "skills", "seen.json");
		this.marketplaces = new MarketplaceRegistry(dataDir, changed);
	}
	async open(): Promise<void> {
		await this.marketplaces.open();
		let stored: unknown;
		try { stored = await readJsonFile(this.path); } catch (error) {
			if (!(error instanceof SyntaxError)) throw error;
		}
		this.#choices = Object.create(null);
		let migrated = false;
		if (record(stored)) {
			for (const [projectId, entries] of Object.entries(stored)) {
				if (!record(entries)) continue;
				const choices: Record<string, Choice | null> = Object.create(null);
				for (const [name, value] of Object.entries(entries)) {
					if (value === null && name.includes("@")) { choices[name] = null; continue; }
					if (!name) continue;
					if (validRoles(value)) {
						// Before modes a choice was only the roles that see the skill: none is never, any other list is automatic.
						choices[name] = { mode: value.length === 0 ? "never" : "automatic", roles: orderedRoles(value) };
						migrated = true;
					} else if (record(value) && MODES.includes(value["mode"] as SkillMode) && validRoles(value["roles"])) {
						choices[name] = { mode: value["mode"] as SkillMode, roles: orderedRoles(value["roles"]) };
					}
				}
				this.#choices[projectId] = choices;
			}
		}
		if (migrated) await writeJsonFile(this.path, this.#choices, 0o600);
		this.#seen = Object.create(null);
		let seen: unknown;
		try { seen = await readJsonFile(this.seenPath); } catch (error) {
			if (!(error instanceof SyntaxError)) throw error;
		}
		if (!record(seen)) return;
		for (const [projectId, names] of Object.entries(seen)) {
			if (!record(names)) continue;
			this.#seen[projectId] = Object.assign(Object.create(null), Object.fromEntries(Object.entries(names).filter(([, at]) => typeof at === "number")));
		}
	}
	#choice(projectId: string, skill: LoadedSkill): Choice | undefined {
		const entries = this.#choices[projectId] ?? {};
		if (Object.hasOwn(entries, skill.name)) return entries[skill.name] ?? undefined;
		return skill.marketplace?.replacedLocal && skill.legacyName ? entries[skill.legacyName] ?? undefined : undefined;
	}
	/** The roles that see a skill, as a backend without modes would read them: none unless it is listed or always. */
	roles(projectId: string, name: string): SkillRole[] | undefined {
		const choice = this.#choices[projectId]?.[name];
		if (choice == null) return undefined;
		return choice.mode === "never" || choice.mode === "command" ? [] : [...choice.roles];
	}
	/** The mode a skill has, `automatic` while nothing is chosen. */
	mode(projectId: string, skill: LoadedSkill): SkillMode {
		return this.#choice(projectId, skill)?.mode ?? "automatic";
	}
	async migrate(projectId: string, skills: readonly LoadedSkill[]) {
		const changes = skills.flatMap(skill => {
			if (!skill.marketplace?.replacedLocal || Object.hasOwn(this.#choices[projectId] ?? {}, skill.name)) return [];
			const choice = this.#choice(projectId, skill);
			return choice === undefined ? [] : [{ name: skill.name, mode: choice.mode, roles: choice.roles }];
		});
		if (changes.length) await this.set(projectId, changes);
	}
	/** What a skill adds to the coordinator's prompt in its mode. */
	#tokens(skill: LoadedSkill, choice: Choice): number {
		if (!choice.roles.includes("coordinator")) return 0;
		if (choice.mode === "automatic") return approximateTokens(renderSkillEntry(skill));
		if (choice.mode === "always") return approximateTokens(renderAlwaysSkill(skill));
		return 0;
	}
	/** Remembers when each skill first showed up; the skills of a project's first listing are not new. */
	#note(projectId: string, skills: readonly LoadedSkill[]): Record<string, number> {
		let known = this.#seen[projectId];
		let changed = false;
		if (known === undefined) {
			known = this.#seen[projectId] = Object.create(null) as Record<string, number>;
			for (const skill of skills) known[skill.name] = 0;
			changed = true;
		} else {
			for (const skill of skills) if (!Object.hasOwn(known, skill.name)) { known[skill.name] = this.now(); changed = true; }
		}
		if (changed) {
			const snapshot = structuredClone(this.#seen);
			const run = this.#chain.then(() => writeJsonFile(this.seenPath, snapshot, 0o600));
			this.#chain = run.catch(() => undefined);
		}
		return known;
	}
	list(projectId: string, skills: readonly LoadedSkill[]): ProjectSkill[] {
		const known = this.#note(projectId, skills);
		return skills.map(skill => {
			const decision = this.#choice(projectId, skill);
			const choice = decision ?? DEFAULT_CHOICE;
			return { name: skill.name, description: skill.description, path: skill.path, origin: skill.origin,
				source: skill.source, ...(skill.marketplace ? { marketplace: skill.marketplace } : {}), hides: [...skill.hides],
				roles: choice.mode === "never" || choice.mode === "command" ? [] : [...choice.roles], decided: decision !== undefined,
				mode: choice.mode, isNew: decision === undefined && (known[skill.name] ?? 0) > 0 && !skill.marketplace?.removed,
				tokens: this.#tokens(skill, choice) };
		});
	}
	/** The skills a conversation in `role` is given, each carrying the mode it is given in. */
	filter(projectId: string, role: SkillRole, skills: readonly LoadedSkill[]): LoadedSkill[] {
		return skills.flatMap(skill => {
			if (skill.marketplace?.removed) return [];
			const choice = this.#choice(projectId, skill) ?? DEFAULT_CHOICE;
			if ((choice.mode !== "automatic" && choice.mode !== "always") || !choice.roles.includes(role)) return [];
			return [choice.mode === "always" ? { ...skill, mode: "always" as const } : skill];
		});
	}
	/** The skills the owner may name in a message: the ones on command or automatic, never the ones switched off. */
	pickable(projectId: string, skills: readonly LoadedSkill[]): LoadedSkill[] {
		return skills.filter(skill => !skill.marketplace?.removed && ["command", "automatic"].includes((this.#choice(projectId, skill) ?? DEFAULT_CHOICE).mode));
	}
	async forgetProject(projectId: string): Promise<void> {
		const run = this.#chain.then(async () => {
			if (Object.hasOwn(this.#choices, projectId)) {
				const next = Object.assign(Object.create(null), this.#choices) as Choices;
				delete next[projectId];
				await writeJsonFile(this.path, next, 0o600);
				this.#choices = next;
			}
			if (Object.hasOwn(this.#seen, projectId)) {
				delete this.#seen[projectId];
				await writeJsonFile(this.seenPath, this.#seen, 0o600);
			}
		});
		this.#chain = run.catch(() => undefined);
		await run;
		await this.marketplaces.forgetProject(projectId);
	}
	async set(projectId: string, changes: SkillsProjectSetRequest["changes"]): Promise<void> {
		const run = this.#chain.then(async () => {
			const entries = Object.assign(Object.create(null), this.#choices[projectId]) as Record<string, Choice | null>;
			for (const { name, roles, mode } of changes) {
				if (roles === null) { if (name.includes("@")) entries[name] = null; else delete entries[name]; continue; }
				const current = entries[name] ?? DEFAULT_CHOICE;
				// Roles alone are what a backend without modes sends: none means never, any list means automatic.
				const nextMode = mode ?? (roles === undefined ? current.mode : roles.length === 0 ? "never" : "automatic");
				let nextRoles = roles === undefined ? current.roles : orderedRoles(roles);
				if ((nextMode === "automatic" || nextMode === "always") && nextRoles.length === 0) nextRoles = [...MCP_ROLES];
				entries[name] = { mode: nextMode, roles: nextRoles };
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
