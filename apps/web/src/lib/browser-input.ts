import { BROWSER_MODIFIER, type BrowserInputEvent, type BrowserKeyCommand } from '@kemiri/protocol';

/** Where a point on the canvas lands on the page. The picture is drawn "contain": centred, as large as fits, with bars at the sides. */
export function pagePoint(
	point: { x: number; y: number },
	box: { width: number; height: number },
	page: { width: number; height: number }
): { x: number; y: number } | undefined {
	if (box.width <= 0 || box.height <= 0 || page.width <= 0 || page.height <= 0) return undefined;
	const scale = Math.min(box.width / page.width, box.height / page.height);
	const drawnWidth = page.width * scale;
	const drawnHeight = page.height * scale;
	const x = (point.x - (box.width - drawnWidth) / 2) / scale;
	const y = (point.y - (box.height - drawnHeight) / 2) / scale;
	if (x < 0 || y < 0 || x > page.width || y > page.height) return undefined;
	return { x, y };
}

type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'keyCode' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing'>;

export function modifiersOf(event: Pick<KeyLike, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): number {
	return (event.altKey ? BROWSER_MODIFIER.alt : 0) | (event.ctrlKey ? BROWSER_MODIFIER.ctrl : 0) | (event.metaKey ? BROWSER_MODIFIER.meta : 0) | (event.shiftKey ? BROWSER_MODIFIER.shift : 0);
}

/** Editing shortcuts the page needs a command for: headless Chromium does not run them from the key alone. */
function commandOf(event: KeyLike): BrowserKeyCommand | undefined {
	if (!(event.ctrlKey || event.metaKey) || event.altKey) return undefined;
	switch (event.key.toLowerCase()) {
		case 'a': return 'selectAll';
		case 'x': return 'cut';
		case 'c': return 'copy';
		case 'z': return event.shiftKey ? 'redo' : 'undo';
		case 'y': return 'redo';
		default: return undefined;
	}
}

/**
 * The input for a key press, or nothing when the key is not for the page: a key during composition (the composition events
 * carry it), a virtual keyboard's "Unidentified" key (its text comes as an input event), and paste (it comes as a paste event).
 */
export function keyInput(event: KeyLike, action: 'down' | 'up'): BrowserInputEvent | undefined {
	if (event.isComposing || event.keyCode === 229 || event.key === 'Unidentified' || event.key === 'Process' || event.key === 'Dead') return undefined;
	if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') return undefined;
	const command = action === 'down' ? commandOf(event) : undefined;
	const text = event.key.length === 1 ? event.key : event.key === 'Enter' ? '\r' : '';
	return { type: 'key', action, modifiers: modifiersOf(event), ...(command ? { command } : {}), keyCode: event.keyCode, key: event.key, code: event.code, text: action === 'down' ? text : '' };
}

/** Cut text into pieces one input frame can carry, never inside a surrogate pair. */
export function textChunks(text: string, size = 8000): string[] {
	const chunks: string[] = [];
	for (let at = 0; at < text.length;) {
		let end = Math.min(text.length, at + size);
		const last = text.charCodeAt(end - 1);
		if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
		chunks.push(text.slice(at, end));
		at = end;
	}
	return chunks;
}

const BUTTONS: Record<number, 0 | 1 | 2 | 3> = { 0: 1, 1: 2, 2: 3 };
export function mouseButton(button: number): 0 | 1 | 2 | 3 { return BUTTONS[button] ?? 0; }
/** The `buttons` mask of a pointer event: left 1, right 2, middle 4, as DevTools numbers it. */
export function buttonsMask(buttons: number): number { return buttons & 7; }

/** PointerEvent.detail is always zero. Compare in local CSS pixels, not scaled page coordinates. */
export class BrowserClicks {
	#last?: { x: number; y: number; button: number; time: number; count: number };
	press({ clientX: x, clientY: y, timeStamp: time, button }: Pick<PointerEvent, 'clientX' | 'clientY' | 'timeStamp' | 'button'>) {
		const last = this.#last;
		const count = last && last.button === button && time - last.time <= 500 && Math.hypot(x - last.x, y - last.y) <= 4 && last.count < 3 ? last.count + 1 : 1;
		this.#last = { x, y, button, time, count };
		return count;
	}
}

/** Keep browser and window commands out of the remote page, including their key-up. */
export function browserShortcut(event: KeyLike) {
	const key = event.key.toLowerCase();
	if (event.isComposing || event.keyCode === 229) return;
	if (key === 'f5' || key === 'browserrefresh') return 'reload';
	if (key === 'browserback' || (event.altKey && key === 'arrowleft')) return 'back';
	if (key === 'browserforward' || (event.altKey && key === 'arrowright')) return 'forward';
	if (key === 'f11' || key === 'f12' || event.altKey && key === 'f4') return 'local';
	if ((!event.ctrlKey && !event.metaKey) || event.altKey) return;
	if (key === 'l') return 'address';
	if (key === 'r') return 'reload';
	if (key === 'c' && !event.shiftKey) return 'copy';
	if (key === 'v' || key === 'tab' || key.length === 1 && !'axzy'.includes(key)) return 'local';
}
