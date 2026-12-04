import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { graphMascotModule } from './lib/graph-mascot.ts';
import { graphMascotSvg } from '../apps/web/src/lib/generated/graph-mascot.ts';
import { BoardTaskStateSchema } from '../packages/protocol/src/board.ts';
import { mascotStates, poseDefaults } from '../assets/brand/mascot-states.ts';
import { taskMascots, taskMascotSvg, type TaskMascotKind } from '../apps/web/src/lib/generated/task-mascot.ts';
import { tabIconSvg, appBadgeSvg } from '../apps/web/src/lib/generated/tab-icons.ts';
const read = (path: string) => readFile(resolve(import.meta.dir, "..", path), "utf8");

test('generated graph mascot and shared motion CSS are current', async () => {
	expect(await read('apps/web/src/lib/generated/graph-mascot.ts')).toBe(graphMascotModule(await read('assets/brand/logo.svg')));
	expect(await read('apps/web/src/lib/components/mascot-motion.css')).toBe(await read('assets/brand/mascot-motion.css'));
});

test('all generated mascot and tab assets match the source table', () => {
	const check = Bun.spawnSync([process.execPath, 'scripts/generate-brand.ts', '--check-states'], { cwd: resolve(import.meta.dir, '..') });
	expect(check.stderr.toString()).toBe('');
	expect(check.exitCode).toBe(0);
});

test('state pictures cover all protocol kinds plus Later and have accessible labels', () => {
	const protocolKinds = BoardTaskStateSchema.properties.kind.anyOf.map(kind => kind.const);
	expect(Object.keys(taskMascots).sort()).toEqual([...protocolKinds, 'later'].sort());
	for (const [kind, picture] of Object.entries(taskMascots)) {
		expect(picture.label.length).toBeGreaterThan(0);
		for (const size of [24, 32]) {
			const svg = taskMascotSvg(kind as TaskMascotKind, size, 'label-test', { animate: false });
			expect(svg).toContain(`role="img" aria-label="${picture.label}"`);
			expect(svg).toContain(`data-state="task-${kind}"`);
			expect(svg).toContain('data-motion-still="true"');
		}
	}
	expect(taskMascotSvg('working', 24, 'decorative', { decorative: true })).toContain('aria-hidden="true"');
	expect(taskMascotSvg('blocked_by_task', 24, 'label', { label: 'Blocked by "example"' })).toContain('&quot;example&quot;');
});

test('motion tracks start and end in their resting pose except the invisible rising z', () => {
	for (const state of Object.values(mascotStates)) {
		for (const track of state.tracks) {
			const resting = { ...poseDefaults, ...state.pose };
			for (const frames of [track.frames, track.smallFrames].filter(Boolean)) {
				expect(frames![0]![0]).toBe(0);
				expect(frames!.at(-1)![0]).toBe(1);
				for (const [i, channel] of track.channels.entries()) {
					expect(frames![0]![i + 1]).toBe(resting[channel]);
					if (channel !== 'zTravel' && channel !== 'zScale') expect(frames!.at(-1)![i + 1]).toBe(resting[channel]);
				}
			}
		}
	}
});

test('tab icons have labels, a capped count, and one signal in precedence order', () => {
	for (const size of [16,32] as const) {
		for (const [state,label] of [[{},'Idle'],[{working:true},'Working'],[{news:true,working:true},'Unseen news'],[{count:3,news:true},'Needs you: 3'],[{count:2,elsewhere:true},'Needs you: 2, other projects'],[{failed:true,count:4},'Failed: 4'],[{failed:true},'Failed'],[{offline:true,failed:true,count:3},'Offline']] as const) {
			const svg = tabIconSvg(state,size);
			expect(svg).toContain(`aria-label="${label} tab icon"`);
			expect(svg).toContain(`width="${size}" height="${size}"`);
		}
		expect(tabIconSvg({count:100},size)).toContain('>9+</text>');
		expect(tabIconSvg({failed:true},size)).toContain('>!</text>');
		expect(tabIconSvg({count:2,elsewhere:true},size)).toContain('fill="#fff" stroke="#d97706"');
		expect(tabIconSvg({offline:true,failed:true,count:3},size)).not.toContain('<text');
		expect(tabIconSvg({count:3,news:true,working:true},size)).not.toContain('stroke-dasharray');
	}
	expect(appBadgeSvg).toContain('aria-label="Kemiri app badge"');
});

test('graph geometry retains every master contour with one external set of gradients', async () => {
	const master = await read('assets/brand/logo.svg');
	const svg = graphMascotSvg('test-graph');
	const paths = (source: string) => [...source.matchAll(/ d="([^"]+)"/g)].map(match => match[1]);
	const original = paths(master);
	const grouped = paths(svg.geometry);
	expect(grouped.slice(0, 5)).toEqual(original.slice(0, 5));
	expect(grouped.slice(5).join('')).toBe(original[5]!);
	expect(svg.geometry).not.toMatch(/<defs|<linearGradient|\bid=/);
	expect(svg.definitions.match(/<linearGradient/g)).toHaveLength(4);
	for (const reference of svg.geometry.matchAll(/url\(#([^)]*)\)/g)) expect(svg.definitions).toContain(`id="${reference[1]}"`);
	expect(graphMascotSvg('other-graph').definitions).not.toContain('test-graph');
	expect(() => graphMascotSvg('bad"prefix')).toThrow('SVG ID prefix');
});

test("reviewed candlenut masters stay lightweight, transparent vectors", async () => {
	for (const name of ["logo.svg", "logo-mark-mono.svg"]) {
		const svg = await read(`assets/brand/${name}`);
		expect(Buffer.byteLength(svg)).toBeLessThan(4096);
		expect(svg).toContain('viewBox="260 165 504 695"');
		expect(svg).not.toMatch(/<image|data:|<filter|<rect/);
		expect(svg).toContain("<path");
	}
	const mono = await read("assets/brand/logo-mark-mono.svg");
	expect(mono).toContain('fill="currentColor" fill-rule="evenodd"');
	expect(mono).not.toContain("Gradient");
	// The two eye contours and smile are true cutouts, not painted dark features.
	for (const contour of ["M453 592", "ZM633 592", "ZM485 626"]) expect(mono).toContain(contour);
});

test('working shares one twelve-second ground-anchored routine with small gestures and optional detail', () => {
 const state = mascotStates.working;
 expect(taskMascots.working.durationMs).toBe(12000);
 expect(state.tracks.every(track => track.ms === 12000 && !track.channels.includes('y'))).toBe(true);
 const body = state.tracks.find(track => track.part === 'pose')!;
 expect(Math.max(...body.smallFrames!.map(frame => frame[1]!))).toBe(5);
 const leaf = state.tracks.find(track => track.part === 'leaf')!;
 expect(Math.max(...leaf.smallFrames!.map(frame => frame[1]!))).toBe(14);
 expect(state.tracks.find(track => track.part === 'eyes-gaze')!.easing).toBe('linear');
 for (const size of [24,32,40,56]) {
  const svg = taskMascotSvg('working',size,'work-test');
  expect(svg).toContain('mascot-pencil');
  expect(svg).toContain(`data-detail="${size >= 40}"`);
 }
 expect(taskMascotSvg('done',40,'done-test')).not.toContain('mascot-pencil');
});
