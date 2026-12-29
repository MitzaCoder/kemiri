/**
 * What the owner needs to drive a tab and the picture cannot show: turning input frames into DevTools input, the page
 * script that reports native UI (drop-downs, pickers, suggestion lists) and lets the host answer it, and the small pure
 * helpers around files and cookies. Nothing in here logs what the owner types or chooses.
 */
import type { BrowserInputEvent } from "@kemiri/protocol";

// --- input -----------------------------------------------------------------------------------------------------------

export type CdpCall = { method: string; params: Record<string, unknown> };

/** Keep DOM key and code for page shortcuts. Chromium uses the virtual key for
 * window accelerators, which would act on the foreground tab instead. */
export function pageVirtualKey(key: string, modifiers: number, virtualKey: number): number {
	if (/^f\d+$|^browser/i.test(key) || virtualKey >= 112 && virtualKey <= 135) return 0;
	const shortcut = modifiers & 7;
	if (!shortcut) return virtualKey;
	if (shortcut === 2 && /^(arrow(left|right|up|down)|home|end|backspace|z)$/i.test(key)) return virtualKey;
	if (modifiers === 2 && /^(a|c|x|y|delete)$/i.test(key)) return virtualKey;
	return 0;
}

const MOUSE_TYPES = { move: "mouseMoved", down: "mousePressed", up: "mouseReleased" } as const;
const BUTTON_NAMES = ["none", "left", "middle", "right"] as const;

/** The editing commands a shortcut needs; headless Chromium does not run them from the key alone. */
const COMMANDS: Record<string, string> = { selectAll: "selectAll", cut: "cut", copy: "copy", undo: "undo", redo: "redo" };

/** The DevTools calls for one input event, in order. Text typed by the owner is passed on and kept nowhere. */
export function inputCalls(event: BrowserInputEvent): CdpCall[] {
	switch (event.type) {
		case "mouse": {
			// Chromium opens modified links in an unowned background target. Use a
			// primary click instead, keeping ordinary links on the inspected page.
			const primary = event.button === 2 || event.button === 1;
			return [{
				method: "Input.dispatchMouseEvent",
				params: {
					type: MOUSE_TYPES[event.action], x: event.x, y: event.y, button: BUTTON_NAMES[event.action === "move" && event.buttons === 0 ? 0 : primary ? 1 : event.button] ?? "none",
					buttons: event.buttons & 4 ? (event.buttons & ~4) | 1 : event.buttons,
					clickCount: event.action === "move" ? 0 : event.clickCount, modifiers: primary ? event.modifiers & ~14 : event.modifiers,
				},
			}];
		}
		case "wheel":
			return [{ method: "Input.dispatchMouseEvent", params: { type: "mouseWheel", x: event.x, y: event.y, deltaX: event.deltaX, deltaY: event.deltaY, modifiers: event.modifiers } }];
		case "key": {
			const key = event.key.toLowerCase();
			const shortcut = event.modifiers & 7;
			if (key === "f5" || (shortcut === 2 || shortcut === 4) && key === "r" || key === "browserrefresh") {
				return event.action === "up" ? [] : [{ method: "Page.reload", params: { ignoreCache: !!(event.modifiers & 8) } }];
			}
			if (shortcut === 1 && (key === "arrowleft" || key === "arrowright") || key === "browserback" || key === "browserforward") {
				return event.action === "up" ? [] : [{ method: "history", params: { delta: key === "arrowleft" || key === "browserback" ? -1 : 1 } }];
			}
			const virtualKey = pageVirtualKey(key, event.modifiers, event.keyCode);
			const command = event.command ? COMMANDS[event.command] : undefined;
			const printable = event.text.length > 0 && !(event.modifiers & 6); // Ctrl or Meta make a shortcut, not text.
			return [{
				method: "Input.dispatchKeyEvent",
				params: {
					type: event.action === "up" ? "keyUp" : printable ? "keyDown" : "rawKeyDown",
					modifiers: event.modifiers, key: event.key, code: event.code, windowsVirtualKeyCode: virtualKey, nativeVirtualKeyCode: virtualKey,
					...(printable && event.action === "down" ? { text: event.text, unmodifiedText: event.text } : {}),
					...(command && event.action === "down" ? { commands: [command] } : {}),
				},
			}];
		}
		case "text":
			return event.text ? [{ method: "Input.insertText", params: { text: event.text } }] : [];
		case "composition":
			return [{ method: "Input.imeSetComposition", params: { text: event.text, selectionStart: event.start, selectionEnd: event.end } }];
	}
}

/**
 * Input for one tab, in wire order. Only moves and wheel turns may overlap. A burst of pointer moves keeps only the newest, and wheel turns at one
 * spot add up, so a slow page never builds a queue of stale moves. A page stuck in a dialog is the host's to handle: it clears
 * the queue and drops input until the dialog is answered.
 */
export class InputQueue {
	readonly #queue: CdpCall[] = [];
	#pending = 0;
	#exclusive = false;
	#generation = 0;
	#closed = false;

	constructor(readonly send: (call: CdpCall, current: () => boolean) => Promise<unknown>, readonly onError: (error: unknown) => void = () => undefined) {}

	push(calls: CdpCall[]): void {
		if (this.#closed) return;
		for (const call of calls) {
			const last = this.#queue[this.#queue.length - 1];
			if (last && call.method === "Input.dispatchMouseEvent" && last.method === call.method) {
				if (call.params.type === "mouseMoved" && last.params.type === "mouseMoved" && call.params.buttons === last.params.buttons) { last.params = call.params; continue; }
				if (call.params.type === "mouseWheel" && last.params.type === "mouseWheel" && call.params.x === last.params.x && call.params.y === last.params.y && call.params.modifiers === last.params.modifiers) {
					last.params = { ...call.params, deltaX: Number(last.params.deltaX) + Number(call.params.deltaX), deltaY: Number(last.params.deltaY) + Number(call.params.deltaY) };
					continue;
				}
			}
			this.#queue.push({ method: call.method, params: { ...call.params } });
		}
		this.#flush();
	}

	/** Drop what has not been sent (a dialog opened and the page cannot take input). */
	clear(): void { this.#generation++; this.#queue.length = 0; }
	close(): void { this.#closed = true; this.clear(); }
	get size(): number { return this.#queue.length; }

	#flush(): void {
		while (!this.#exclusive && this.#pending < 8 && this.#queue.length) {
			const call = this.#queue[0]!;
			const motion = call.method === "Input.dispatchMouseEvent" && (call.params.type === "mouseMoved" || call.params.type === "mouseWheel");
			// A click, release, key or history command is a barrier in both directions.
			if (!motion && this.#pending) return;
			this.#queue.shift();
			this.#pending++;
			this.#exclusive = !motion;
			void this.#dispatch(call, this.#generation);
		}
	}

	async #dispatch(call: CdpCall, generation: number): Promise<void> {
		try { await this.send(call, () => generation === this.#generation); }
		catch (error) { this.onError(error); }
		finally { this.#pending--; this.#exclusive = false; this.#flush(); }
	}
}

// --- the page script -------------------------------------------------------------------------------------------------

/** What the page script reports to the host (through a binding only the host's session has). */
export type NativeReport =
	| { kind: "select"; id: number; label?: string; selected: string; options: { value: string; label: string; disabled?: boolean; group?: string }[] }
	| { kind: "picker"; id: number; input: "date" | "time" | "datetime-local" | "month" | "week" | "color"; value: string; label?: string; min?: string; max?: string; step?: string }
	| { kind: "datalist"; id: number; options: { value: string; label?: string }[] }
	| { kind: "datalist-close" };

export const NATIVE_OWNER_FLAG = "kemiri.owner";
export const NATIVE_APPLY = "kemiri.apply";

/** Owner controls run only in a named isolated world. Never alter page globals or link targets. */
export function pageScript(binding: string): string {
	return `(() => {
	const INSTALLED = Symbol.for("kemiri.installed");
	if (globalThis[INSTALLED]) return;
	Object.defineProperty(globalThis, INSTALLED, { value: true });
	const owner = () => globalThis[Symbol.for(${JSON.stringify(NATIVE_OWNER_FLAG)})] === true;
	const targets = new Map();
	let next = 1;
	const report = payload => { try { const send = globalThis[${JSON.stringify(binding)}]; if (typeof send === "function") send(JSON.stringify(payload)); } catch {} };
	// Only this isolated world sees the event reference or the binding.
	window.addEventListener("contextmenu", event => { if (owner() && event.isTrusted) globalThis.contextClick = event; }, true);
	for (const name of ["focusin", "focusout"]) document.addEventListener(name, () => {
		if (owner()) globalThis[${JSON.stringify(binding)}]?.("focus");
	}, true);
	const idOf = element => {
		for (const [id, value] of targets) if (value === element) return id;
		const id = next++;
		targets.set(id, element);
		if (targets.size > 40) targets.delete(targets.keys().next().value);
		return id;
	};
	const labelOf = element => { try { return String((element.getAttribute("aria-label") || (element.labels && element.labels[0] && element.labels[0].textContent) || element.name || "").trim()).slice(0, 80); } catch { return ""; } };
	const PICKERS = new Set(["date", "time", "datetime-local", "month", "week", "color"]);
	const inlineSelect = element => element instanceof HTMLSelectElement && !element.multiple && !(element.size > 1);
	const reportSelect = element => {
		const options = [];
		for (const option of element.options) {
			if (options.length >= 500) break;
			const group = option.parentElement instanceof HTMLOptGroupElement ? option.parentElement.label : undefined;
			options.push({ value: String(options.length), label: String(option.label || option.text || "").slice(0, 200), ...(option.disabled ? { disabled: true } : {}), ...(group ? { group: String(group).slice(0, 100) } : {}) });
		}
		report({ kind: "select", id: idOf(element), label: labelOf(element), selected: String(element.selectedIndex), options });
	};
	const reportPicker = element => report({ kind: "picker", id: idOf(element), input: element.type, value: element.value, label: labelOf(element), ...(element.min ? { min: element.min } : {}), ...(element.max ? { max: element.max } : {}), ...(element.step ? { step: element.step } : {}) });
	const reportDatalist = element => {
		if (!(element instanceof HTMLInputElement) || !element.list || element.type === "password") return;
		const typed = element.value.toLowerCase();
		const options = [];
		for (const option of element.list.options) {
			if (option.disabled || options.length >= 50) continue;
			const text = String(option.label || "").slice(0, 120);
			if (typed && !option.value.toLowerCase().includes(typed) && !text.toLowerCase().includes(typed)) continue;
			if (option.value === element.value) continue;
			options.push({ value: String(option.value).slice(0, 200), ...(text && text !== option.value ? { label: text } : {}) });
		}
		if (options.length) report({ kind: "datalist", id: idOf(element), options }); else report({ kind: "datalist-close" });
	};
	document.addEventListener("mousedown", event => {
		if (!owner() || !event.isTrusted || event.button !== 0) return;
		const element = event.target && event.target.closest ? event.target.closest("select,input") : null;
		if (!element || element.disabled) return;
		if (inlineSelect(element)) { event.preventDefault(); event.stopPropagation(); element.focus({ preventScroll: true }); reportSelect(element); }
		else if (element instanceof HTMLInputElement && PICKERS.has(element.type) && !element.readOnly) { event.preventDefault(); event.stopPropagation(); element.focus({ preventScroll: true }); reportPicker(element); }
	}, true);
	document.addEventListener("keydown", event => {
		if (!owner() || !event.isTrusted) return;
		const element = event.target;
		if (inlineSelect(element) && (event.key === " " || event.key === "Enter" || (event.altKey && event.key === "ArrowDown"))) { event.preventDefault(); reportSelect(element); }
	}, true);
	document.addEventListener("focusin", event => { if (owner() && event.isTrusted) reportDatalist(event.target); }, true);
	document.addEventListener("input", event => { if (owner() && event.isTrusted) reportDatalist(event.target); }, true);
	document.addEventListener("focusout", () => { if (owner()) report({ kind: "datalist-close" }); }, true);
	const fire = element => {
		element.dispatchEvent(new Event("input", { bubbles: true }));
		element.dispatchEvent(new Event("change", { bubbles: true }));
	};
	Object.defineProperty(globalThis, Symbol.for(${JSON.stringify(NATIVE_APPLY)}), { value: (id, value) => {
		const element = targets.get(id);
		if (!element) return false;
		if (element instanceof HTMLSelectElement) {
			const option = element.options[Number(value)];
			if (!option || option.disabled) return false;
			element.selectedIndex = Number(value);
		} else if (element instanceof HTMLInputElement) {
			const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
			setter.call(element, String(value));
		} else return false;
		fire(element);
		try { element.focus({ preventScroll: true }); } catch {}
		return true;
	} });
})();`;
}

// --- files and cookies -----------------------------------------------------------------------------------------------

/** A file name that is safe to write in a private folder: no path, no control characters, not hidden, bounded. */
export function safeFileName(name: string, fallback = "file"): string {
	const base = name.replace(/\\/g, "/").split("/").pop() ?? "";
	const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "_").replace(/^\.+/, "").trim().slice(0, 120);
	return cleaned || fallback;
}

/** Decoded size of a base64 text, without decoding it. */
export function base64Bytes(data: string): number {
	const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
	return Math.max(0, Math.floor(data.length * 3 / 4) - padding);
}

/** The host name of a cookie's domain: no leading dot, lower case. */
export const cookieHost = (domain: string): string => domain.replace(/^\./, "").toLowerCase();

/**
 * Whether a cookie belongs to the site `host`: it is for the host or one of its subdomains, or it is for a parent domain
 * the host's pages receive (`.example.com` for `app.example.com`), because signing out of the site needs that one gone too.
 * A cookie of a bare public suffix is never matched by a parent.
 */
export function cookieBelongsToSite(domain: string, host: string): boolean {
	const cookie = cookieHost(domain);
	if (!cookie || !host) return false;
	if (cookie === host || cookie.endsWith(`.${host}`)) return true;
	const parentOfSite = host.endsWith(`.${cookie}`);
	return parentOfSite && cookie.includes(".");
}
