import { randomUUID } from "node:crypto";
import type { BrowserTab } from "@kemiri/protocol";
import type { CdpConnection } from "./shared-browser-cdp.ts";
import type { Tab } from "./shared-browser-host.ts";
import { authenticatorCode, exactOrigin, type Credentials, type SignInChange, type SignInVault } from "./shared-browser-vault.ts";

type Prompt = NonNullable<BrowserTab["signIn"]>;

/** Runs in an isolated world. Never send keystrokes to whatever frame happens to have focus. */
const inspectForm = `function(origin, username, password, code) {
	if (window !== top || location.origin !== origin || self.origin !== origin) return 'unsafe';
	const inputs = [...document.querySelectorAll('input')];
	const passwordBoxes = inputs.filter(i => i.type === 'password');
	const codes = inputs.filter(i => i.autocomplete === 'one-time-code' || /^(otp|code|totp|verification_code)$/i.test(i.name));
	const visible = i => {
		const r = i.getBoundingClientRect();
		return !i.matches(':disabled') && !i.readOnly && r.width >= 24 && r.height >= 12 &&
			i.checkVisibility({opacityProperty:true, visibilityProperty:true}) && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2) === i;
	};
	if (!password && !code) {
		if (codes.some(visible)) return 'code';
		return passwordBoxes.length || codes.length || document.readyState !== 'complete' ? 'waiting' : 'clear';
	}
	const boxes = password ? passwordBoxes : codes;
	if (boxes.length !== 1 || !visible(boxes[0]) || boxes[0].autocomplete === 'new-password') return 'unsafe';
	const box = boxes[0], form = box.form;
	const safe = () => box.isConnected && visible(box) && box.form === form && form && form.method === 'post' &&
		new URL(form.action).origin === origin && (!form.target || form.target === '_self') && location.origin === origin;
	const fill = (field, value) => {
		if (!safe() || !visible(field) || field.form !== form) throw Error();
		field.value = value;
		field.dispatchEvent(new Event('input',{bubbles:true}));
		field.dispatchEvent(new Event('change',{bubbles:true}));
	};
	if (!safe()) return 'unsafe';
	if (password) {
		const names = inputs.filter(i => i.form === form && ['email','text'].includes(i.type) && visible(i));
		if (names.length !== 1) return 'unsafe';
		fill(names[0], username);
	}
	if (password && box.type !== 'password') return 'unsafe';
	fill(box, password || code);
	if (!safe()) return 'unsafe';
	addEventListener('pagehide', () => { box.value = ''; }, {once:true});
	HTMLFormElement.prototype.requestSubmit.call(form);
	return 'submitted';
}`;

async function form(cdp: CdpConnection, session: string, origin: string, active: () => boolean, credentials?: Credentials, code?: string) {
	const { frameTree: { frame } } = await cdp.send<{ frameTree: { frame: { id: string; url: string; loaderId: string } } }>("Page.getFrameTree", {}, session);
	if (exactOrigin(frame.url) !== origin) throw Error();
	const { executionContextId } = await cdp.send<{ executionContextId: number }>("Page.createIsolatedWorld", { frameId: frame.id, worldName: "kemiri-sign-in" }, session);
	if (!active()) throw Error();
	const { result } = await cdp.send<{ result: { value?: string } }>("Runtime.callFunctionOn", {
		executionContextId, functionDeclaration: inspectForm, returnByValue: true,
		arguments: [origin, credentials?.username, credentials?.password, code].map(value => ({ value: value ?? "" })),
	}, session);
	if (!result.value || result.value === "unsafe") throw Error();
	return { state: result.value, loader: frame.loaderId };
}

/** One nonce per prompt, so a delayed approval or code cannot drive the next attempt. */
export class PrivateSignIn {
	prompt: Prompt;
	#answer?: (answer: string) => void;
	#cancelled = false;
	submitted = false;
	constructor(readonly origin: string, readonly changed: () => void) {
		this.prompt = { origin, phase: "private", token: randomUUID() };
	}
	#phase(phase: Prompt["phase"]) {
		this.prompt = { origin: this.origin, phase, token: randomUUID() };
		this.changed();
	}
	async #ask(phase: "approve" | "manual" | "code") {
		this.#phase(phase);
		const answer = await new Promise<string>(resolve => { this.#answer = resolve; });
		this.#answer = undefined;
		this.#phase("private");
		if (!answer) throw Error();
		return answer;
	}
	cancel() { this.#cancelled = true; this.#answer?.(""); }
	answer(change: SignInChange) {
		if (change.action === "cancel") return this.cancel();
		if (!this.#answer || this.prompt.phase !== change.action) throw Error();
		if (change.action === "approve") this.#answer("approved");
		else if (change.code && /^\d{6}$/.test(change.code)) this.#answer(change.code);
		else throw Error();
	}
	async run(tab: Tab, vault: SignInVault, cdp: CdpConnection, allowed: () => boolean) {
		const session = tab.sessionId!;
		const active = () => !this.#cancelled && tab.sessionId === session && !tab.stopped && allowed();
		const entry = vault.get(this.origin);
		if (!entry || entry.rule === "manual") await this.#ask("manual");
		if (!entry) throw Error();
		if (entry.rule === "ask") await this.#ask("approve");
		if (!active()) throw Error();
		this.submitted = true;
		let previous = await form(cdp, session, this.origin, active, entry);
		let sentCode = false;
		while (active()) {
			await Bun.sleep(250);
			const next = await form(cdp, session, this.origin, active);
			if (next.loader === previous.loader) continue;
			if (next.state === "clear") {
				await cdp.send("Page.resetNavigationHistory", {}, session);
				return;
			}
			if (next.state === "code" && !sentCode) {
				const code = entry.authenticator ? authenticatorCode(entry.authenticator) : await this.#ask("code");
				previous = await form(cdp, session, this.origin, active, undefined, code);
				sentCode = true;
			}
		}
		throw Error();
	}
}

/** Installed only during manual control, in a separate world with a private CDP binding. */
export function rememberScript(binding: string) {
	return `if (window === top) addEventListener('submit', event => {
		const form = event.target;
		if (!event.isTrusted || form.method !== 'post' || new URL(form.action).origin !== location.origin) return;
		const fields = [...form.querySelectorAll('input')];
		const passwords = fields.filter(i => i.type === 'password' && i.autocomplete !== 'new-password');
		const name = fields.find(i => ['text','email'].includes(i.type) && i.value);
		if (passwords.length === 1 && passwords[0].value && name) globalThis[${JSON.stringify(binding)}](JSON.stringify({origin:location.origin,username:name.value,password:passwords[0].value}));
	},true);`;
}
