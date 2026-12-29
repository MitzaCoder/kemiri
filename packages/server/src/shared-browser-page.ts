import type { BrowserContextRequest, BrowserPage, BrowserPageEvent } from "@kemiri/protocol";
import type { CdpConnection, CdpEvent } from "./shared-browser-cdp.ts";

/** No credentials, opaque URLs, data or script bodies on the wire. */
export function webAddress(raw: string): string {
	const url = URL.parse(raw);
	if (!url || !/^https?:$/.test(url.protocol)) return "";
	url.username = url.password = "";
	return url.href;
}

export class TaskPage {
	readonly state: BrowserPage;
	url = "";
	blockedHost?: string;
	#request?: string;
	#secureLoader?: string;
	#historyQuery = 0;
	readonly contexts = new Map<string, { sessionId: string; contextId: number; frameId: string; origin: string }>();
	constructor(pageId: number) {
		this.state = { pageId, revision: 1, origin: "", security: "unknown", canBack: false, canForward: false, load: "blank" };
	}

	commit(raw: string, loader?: string, failed = false) {
		this.url = webAddress(raw);
		const url = URL.parse(this.url);
		this.state.origin = url?.origin ?? "";
		this.state.security = failed ? "unknown" : url?.protocol === "http:" ? "insecure" :
			url && loader && this.#secureLoader === loader ? "secure" : "unknown";
		this.state.revision++;
		if (failed) this.fail();
		else {
			this.blockedHost = this.state.error = this.state.pendingHost = undefined;
			this.state.load = !url ? "blank" : loader ? "loading" : "ready";
		}
	}

	fail() {
		this.state.load = "failed";
		this.state.error = this.blockedHost ? "Blocked by Never" : "Could not load the page";
	}

	/** Only a response for the committed top-level loader can establish secure transport. */
	observe({ method, params }: CdpEvent, mainFrameId?: string): boolean {
		if (method === "Network.loadingFailed" && params.requestId === this.#request) {
			if (!params.canceled) this.fail();
			else this.finish();
			return true;
		}
		if (!mainFrameId || params.frameId !== mainFrameId) return false;
		if (method === "Network.requestWillBeSent" && params.type === "Document") {
			this.#request = params.requestId;
			this.blockedHost = this.state.error = undefined;
			this.state.load = "loading";
			this.state.pendingHost = URL.parse(params.request.url)?.host;
			return true;
		}
		if (method === "Network.responseReceived" && params.type === "Document") {
			this.#secureLoader = params.response.securityState === "secure" && params.response.securityDetails ? params.loaderId : undefined;
		}
		if (method === "Page.frameStoppedLoading") { this.finish(); return true; }
		if (method === "Page.navigatedWithinDocument") { this.url = webAddress(params.url); return true; }
		return false;
	}

	finish() {
		if (this.state.load === "failed") return;
		this.state.load = this.url ? "ready" : "blank";
		this.state.pendingHost = undefined;
	}

	async history(cdp: CdpConnection, sessionId: string) {
		const query = ++this.#historyQuery;
		const { currentIndex, entries } = await cdp.send("Page.getNavigationHistory", {}, sessionId);
		if (query === this.#historyQuery) {
			this.state.canBack = currentIndex > 0;
			this.state.canForward = currentIndex + 1 < entries.length;
		}
		return { currentIndex, entries };
	}

	trackContext({ method, sessionId, params }: CdpEvent, world: string) {
		if (!sessionId) return;
		if (method === "Runtime.executionContextCreated" && params.context.name === world) {
			const { id, auxData, origin } = params.context;
			this.contexts.set(`${sessionId}:${id}`, { sessionId, contextId: id, frameId: auxData.frameId, origin });
		} else if (method === "Runtime.executionContextDestroyed") this.contexts.delete(`${sessionId}:${params.executionContextId}`);
		else if (method === "Runtime.executionContextsCleared" || method === "Target.detachedFromTarget") {
			for (const [key, frame] of this.contexts) if (frame.sessionId === (params.sessionId ?? sessionId)) this.contexts.delete(key);
		}
	}

	async focus(cdp: CdpConnection, reveal = false): Promise<Pick<BrowserPageEvent, "focus" | "sensitive">> {
		const fields = await Promise.all([...this.contexts.values()].map(({ sessionId, contextId }) =>
			cdp.send("Runtime.evaluate", { contextId, returnByValue: true, expression: `(() => {
				if (!document.hasFocus()) return;
				let e = document.activeElement;
				while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement;
				if (!e || e.disabled || e.readOnly) return;
				if (${reveal} && (e.isContentEditable || e.tagName === 'TEXTAREA' ||
					(e.tagName === 'INPUT' && ['text','email','tel','url','number','search','password'].includes(e.type)))) {
					e.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
				}
				if (e.isContentEditable || e.tagName === 'TEXTAREA') return {focus:'text', sensitive:false};
				if (e.tagName !== 'INPUT' || !['text','email','tel','url','number','search','password'].includes(e.type)) return;
				return {focus:e.type, sensitive:e.type === 'password' || /password|one-time-code|cc-/.test(e.autocomplete)};
			})()` }, sessionId, 1000).then(r => r.result.value).catch(() => undefined)));
		return fields.find(Boolean) ?? { focus: "none", sensitive: false };
	}

	/** Resolve the hit in its own isolated world, not the top document's JS realm. */
	async inspect(cdp: CdpConnection, sessionId: string, request: Pick<BrowserContextRequest, "action" | "x" | "y">) {
		const { x, y, action } = request;
		let hit: { backendNodeId: number; frameId: string } | undefined;
		if (x !== undefined && y !== undefined) {
			// Hit testing stops at an out-of-process frame. Continue from its content
			// box in that process, without reading the embedding site's JS objects.
			let left = x, top = y;
			const visited = new Set<string>();
			while (!visited.has(sessionId)) {
				visited.add(sessionId);
				hit = await cdp.send("DOM.getNodeForLocation", { x: Math.round(left), y: Math.round(top) }, sessionId);
				const backendNodeId = hit!.backendNodeId;
				const { node } = await cdp.send("DOM.describeNode", { backendNodeId, depth: 0 }, sessionId);
				if (node.nodeName !== "IFRAME" && node.nodeName !== "FRAME") break;
				const child = [...this.contexts.values()].find(c => c.frameId === node.frameId);
				if (!child || child.sessionId === sessionId) break;
				const { model } = await cdp.send("DOM.getBoxModel", { backendNodeId }, sessionId);
				left -= model.content[0]; top -= model.content[1];
				sessionId = child.sessionId;
			}
		}
		for (const frame of this.contexts.values()) {
			if (hit && frame.frameId !== hit.frameId) continue;
			const send = (method: string, params: object) => cdp.send(method, params, frame.sessionId, 2000);
			const executionContextId = frame.contextId;
			const objectId = hit ? (await send("DOM.resolveNode", { backendNodeId: hit.backendNodeId, executionContextId })).object.objectId : undefined;
			try {
				const { result } = await send("Runtime.callFunctionOn", {
					...(objectId ? { objectId } : { executionContextId }), returnByValue: true,
					functionDeclaration: `function() {
						let field = document.activeElement;
						while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
						if (this === window && (!document.hasFocus() || field?.tagName === 'IFRAME')) return;
						const e = this === window ? field : this.nodeType === 1 ? this : this.parentElement;
						const sensitive = node => node?.type === 'password' || /password|one-time-code|cc-/.test(node?.autocomplete);
						const text = sensitive(e) || sensitive(field) ? '' : String(getSelection()).slice(0, 32768);
						return {selection:!!text, text:${action === "copy"} ? text : '', href:e?.closest('a[href],area[href]')?.href,
							editable:!!(e?.isContentEditable || e?.matches('input:enabled:not([readonly]),textarea:enabled:not([readonly])'))};
					}`,
				});
				if (!result.value) continue;
				const href = webAddress(result.value.href);
				return { ...result.value, href: href.length <= 32768 ? href : "", frame };
			} finally { if (objectId) void send("Runtime.releaseObject", { objectId }).catch(() => undefined); }
		}
		throw new Error("No page context");
	}
}
