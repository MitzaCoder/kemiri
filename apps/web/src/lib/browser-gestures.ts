import { BrowserClicks } from './browser-input.js';
import type { PagePoint } from './browser-navigation.js';

const distance = (a: PagePoint, b: PagePoint) => Math.hypot(a.x - b.x, a.y - b.y);
const center = (a: PagePoint, b: PagePoint) => ({ x: (a.x+b.x)/2, y: (a.y+b.y)/2 });

/** A touch sequence is exactly one of a tap, long press, scroll or local pinch. */
export class BrowserGestures {
	#points = new Map<number, PagePoint>();
	#clicks = new BrowserClicks();
	#start?: PagePoint;
	#at?: PagePoint;
	#pinched = false;
	#velocity = { x: 0, y: 0 };
	#time = 0;
	#hold?: ReturnType<typeof setTimeout>;
	#fling = 0;

	constructor(private actions: {
		tap: (point: PagePoint, count: number, hold: boolean) => void;
		pan: (at: PagePoint, dx: number, dy: number) => void;
		zoom: (from: PagePoint, to: PagePoint, factor: number) => void;
	}) {}

	cancel() {
		clearTimeout(this.#hold);
		cancelAnimationFrame(this.#fling);
		this.#points.clear();
		this.#at = this.#start = undefined;
	}

	down(e: PointerEvent, at: PagePoint) {
		cancelAnimationFrame(this.#fling);
		clearTimeout(this.#hold);
		const start = { x:e.clientX, y:e.clientY };
		this.#points.set(e.pointerId, start);
		this.#pinched = this.#points.size > 1;
		if (this.#pinched) return;
		this.#start = start;
		this.#at = at;
		this.#velocity = { x:0, y:0 };
		this.#time = e.timeStamp;
		this.#hold = setTimeout(() => { this.cancel(); this.actions.tap(at, 2, true); }, 500);
	}

	move(e: PointerEvent) {
		const prev = this.#points.get(e.pointerId);
		if (!prev || !this.#at) return;
		const p = { x:e.clientX, y:e.clientY };
		if (this.#pinched) {
			const other = [...this.#points.values()].find(point => point !== prev);
			if (other) this.actions.zoom(center(prev,other), center(p,other), distance(p,other)/Math.max(1,distance(prev,other)));
		} else {
			if (this.#start && distance(this.#start,p) < 6) return;
			clearTimeout(this.#hold);
			this.#start = undefined;
			const dx = p.x-prev.x, dy = p.y-prev.y;
			const dt = Math.max(8, e.timeStamp-this.#time);
			this.#velocity = { x:dx/dt, y:dy/dt };
			this.#time = e.timeStamp;
			this.actions.pan(this.#at, dx, dy);
		}
		this.#points.set(e.pointerId, p);
	}

	up(e: PointerEvent) {
		if (!this.#points.delete(e.pointerId) || this.#points.size || !this.#at) return;
		clearTimeout(this.#hold);
		const at = this.#at;
		this.#at = undefined;
		if (this.#pinched) return;
		if (this.#start) { this.actions.tap(at, this.#clicks.press({ ...this.#start, clientX:e.clientX, clientY:e.clientY, timeStamp:e.timeStamp, button:0 }), false); return; }
		if (e.timeStamp-this.#time > 90) return;
		let time = performance.now();
		const animate = (now: number) => {
			const dt = Math.max(1,Math.min(40,now-time)); time = now;
			const friction = Math.exp(-dt/240);
			this.#velocity.x *= friction; this.#velocity.y *= friction;
			const { x,y } = this.#velocity;
			if (Math.hypot(x,y) < .035) return;
			this.actions.pan(at,x*dt,y*dt);
			this.#fling = requestAnimationFrame(animate);
		};
		this.#fling = requestAnimationFrame(animate);
	}
}
