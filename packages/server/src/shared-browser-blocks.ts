import type { Tab } from "./shared-browser-host.ts";
import { siteCovers, siteHost } from "./shared-browser-sites.ts";

export type BrowserBlock = { host: string; step: string; verification: boolean };

export function retryDeadline(value: string, now: number): number | undefined {
	// Date.parse also accepts numbers, decimals and signed delays as dates.
	const until = /^\d+$/.test(value) ? now + Number(value) * 1000
		: /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)/i.test(value) ? Date.parse(value) : NaN;
	return until > now && Number.isFinite(new Date(until).getTime()) ? until : undefined;
}

function retryTime(until: number, timeZone: string): string {
	return new Date(until).toLocaleString("en-GB", { timeZone, timeZoneName: "short" });
}

export function verificationUrl(address: string, child: boolean): boolean {
	const url = URL.parse(address);
	if (!url || !/^https?:$/.test(url.protocol)) return false;
	const host = url.hostname.replace(/\.$/, "");
	if (siteCovers("google.com", host) && url.pathname.startsWith("/sorry/")) return true;
	return child && (["challenges.cloudflare.com", "hcaptcha.com", "geo.captcha-delivery.com", "arkoselabs.com", "captcha.px-cdn.net"].some(domain => siteCovers(domain, host))
		|| (siteCovers("google.com", host) || siteCovers("recaptcha.net", host)) && /^\/recaptcha(?:\/|$)/.test(url.pathname));
}

/** Reduce response headers immediately. Never keep raw values (even a challenge marker can contain a token). */
export function documentBlock(host: string, status: number, headers: Record<string, string>, now: number, timeZone: string) {
	let verification = false, until: number | undefined;
	for (const [name, value] of Object.entries(headers)) {
		switch (name.toLowerCase()) {
			case "cf-mitigated": verification ||= /^challenge$/i.test(value.trim()); break;
			case "x-amzn-waf-action": verification ||= /^(challenge|captcha)$/i.test(value.trim()); break;
			case "x-dd-b": case "x-datadome": verification = true; break;
			case "retry-after": if (status === 429 || status === 503) until = retryDeadline(value.trim(), now); break;
		}
	}
	const reason = verification ? "Human verification required" : status === 401 ? "Sign-in required"
		: status === 403 || status === 451 ? "Site refused access" : status === 429 ? "Too many requests"
		: status === 503 ? "Site unavailable" : undefined;
	const step = `${reason} (HTTP ${status})${until ? `. Wait until ${retryTime(until, timeZone)}` : ""}`;
	return { until, block: reason ? { host, step, verification } : undefined };
}

/** One per backend. A response belongs to a loader, not necessarily to the page that ends up committing. */
export class BrowserBlocks {
	readonly #until = new Map<string, number>();
	readonly #pending = new WeakMap<Tab, { loader: string; block?: BrowserBlock }>();
	readonly #alerts = new WeakMap<Tab, AbortController>();
	constructor(
		private readonly notify: (tab: Tab, block: BrowserBlock, signal: AbortSignal) => void,
		private readonly scheduleSave: () => void,
		/** The zone wait times are written in, read each time: the owner's can change while the backend runs. */
		private readonly timeZone: () => string,
	) {}

	// Only the existing recovery flag survives a restart. Clearing an alert or handing back is not a successful load.
	#refused(tab: Tab, refused: boolean): void {
		if (tab.refused === refused) return;
		tab.refused = refused;
		this.scheduleSave();
	}

	cooldown(host: string): string | undefined {
		const until = this.#until.get(host);
		if (!until) return;
		if (Date.now() >= until) { this.#until.delete(host); return; }
		return `The site requested a pause until ${retryTime(until, this.timeZone())} (Retry-After). Do not retry or use another route.`;
	}

	/** Document and background reads share the same per-host deadline. */
	recordResponse(host: string, status: number, headers: Record<string, string>): BrowserBlock | undefined {
		const { block, until } = documentBlock(host, status, headers, Date.now(), this.timeZone());
		if (until) this.#until.set(host, Math.max(until, this.#until.get(host) ?? 0));
		return block;
	}

	response(tab: Tab, params: Record<string, any>): void {
		if (params.type !== "Document" || !tab.mainFrameId) return;
		const { url, headers, status } = params.response;
		if (params.frameId !== tab.mainFrameId) {
			this.frame(tab, url);
			return;
		}
		const host = siteHost(url);
		if (!host) return;
		const block = this.recordResponse(host, status, headers);
		if (block) this.#refused(tab, true);
		this.#pending.set(tab, { loader: params.loaderId, block });
	}

	frame(tab: Tab, url: string, loader?: string): void {
		if (loader === undefined) {
			// A request may be the only event for a cross-process widget. It says nothing about access.
			if (verificationUrl(url, true)) tab.verificationFrameSeen = true;
			return;
		}
		tab.verificationFrameSeen = false;
		const pending = this.#pending.get(tab);
		this.#pending.delete(tab);
		const matched = pending?.loader === loader;
		let block = matched ? pending.block : undefined;
		const host = siteHost(url);
		if (host && verificationUrl(url, false)) block = { host, step: "Human verification required", verification: true };
		if (block) this.#refused(tab, true);
		else if (matched) this.#refused(tab, false);
		if (tab.control || tab.signIn || tab.stopped || tab.abort.signal.aborted) return;
		// An unmatched commit (e.g. a browser error page) is not evidence that the check cleared.
		if (tab.block?.verification && (!matched || block?.verification)) return;
		this.clear(tab);
		if (!block) return;
		tab.block = block;
		const alert = new AbortController();
		this.#alerts.set(tab, alert);
		this.notify(tab, block, AbortSignal.any([alert.signal, tab.abort.signal]));
	}

	clear(tab: Tab): void {
		this.#alerts.get(tab)?.abort();
		this.#alerts.delete(tab);
		tab.block = undefined;
	}
}
