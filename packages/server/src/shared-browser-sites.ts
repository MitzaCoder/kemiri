/**
 * Per-site rules for the shared browser: Never, Ask first or Always, per backend. A site nobody decided about asks first.
 * A rule covers its host and every subdomain; the most specific rule wins. Rules belong to the browser, not to one project.
 */
import { join } from "node:path";
import type { BrowserSite, BrowserSiteRule } from "@kemiri/protocol";
import { ServerError } from "./errors.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";

export const DEFAULT_SITE_RULE: BrowserSiteRule = "ask";

/** The host a page or a typed address is at: lower case, no port, no trailing dot. Undefined when there is no host. */
export function siteHost(input: string): string | undefined {
	const text = input.trim();
	if (!text) return undefined;
	try {
		const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
		const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
		return host || undefined;
	} catch { return undefined; }
}

const isAddress = (host: string) => /^[\d.]+$/.test(host) || host.includes(":");

/** Whether `rule`'s host covers `host`: the same host, or a parent domain of it (never for an address). */
export function siteCovers(ruleHost: string, host: string): boolean {
	return ruleHost === host || (!isAddress(host) && host.endsWith(`.${ruleHost}`));
}

export class BrowserSites {
	readonly #path: string;
	#sites: BrowserSite[] = [];
	readonly layouts = new Map<string, "phone" | "desktop">();
	#chain: Promise<unknown> = Promise.resolve();

	constructor(directory: string, readonly now: () => string = () => new Date().toISOString()) { this.#path = join(directory, "sites.json"); }

	async load(): Promise<void> {
		const stored = await readJsonFile(this.#path).catch(() => undefined) as { sites?: unknown; layouts?: Record<string, unknown> } | undefined;
		for (const [host, value] of Object.entries(stored?.layouts ?? {})) {
			if (value === "phone" || value === "desktop") this.layouts.set(host, value);
		}
		const rows = Array.isArray(stored?.sites) ? stored.sites : [];
		this.#sites = rows.filter((row): row is BrowserSite =>
			typeof row?.host === "string" && (row.rule === "never" || row.rule === "ask" || row.rule === "always") && typeof row.updatedAt === "string");
	}

	list(): BrowserSite[] { return [...this.#sites].sort((a, b) => a.host.localeCompare(b.host)); }

	/** The rule that applies to `host`, and the site it comes from (undefined when nobody decided: Ask first). */
	ruleFor(host: string): { rule: BrowserSiteRule; site?: BrowserSite } {
		let best: BrowserSite | undefined;
		for (const site of this.#sites) if (siteCovers(site.host, host) && (!best || site.host.length > best.host.length)) best = site;
		return best ? { rule: best.rule, site: best } : { rule: DEFAULT_SITE_RULE };
	}

	/** Set a rule for a host, or remove it with `null`. Serialized, written atomically. */
	set(input: string, rule: BrowserSiteRule | null): Promise<BrowserSite[]> {
		const host = siteHost(input);
		if (!host) throw new ServerError("bad_request", "That is not a site address");
		const run = this.#chain.then(async () => {
			this.#sites = this.#sites.filter(site => site.host !== host);
			if (rule !== null) this.#sites.push({ host, rule, updatedAt: this.now() });
			await this.#save();
			return this.list();
		});
		this.#chain = run.catch(() => undefined);
		return run;
	}

	// Never synthesize an access rule for a layout: that could shadow a parent domain's Never.
	setLayout(host: string, layout: "phone" | "desktop"): Promise<void> {
		const run = this.#chain.then(() => {
			this.layouts.set(host, layout);
			return this.#save();
		});
		this.#chain = run.catch(() => undefined);
		return run;
	}

	#save() {
		return writeJsonFile(this.#path, { version: 1, sites: this.#sites, layouts: Object.fromEntries(this.layouts) }, 0o600);
	}
}
