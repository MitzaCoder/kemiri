/** Regenerate install, browser, site and Android marks from the reviewed SVG masters. Run with Bun. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { brandChromium } from "./lib/brand-chromium.ts";
import { mascotCss, mascotParts, taskMascotModule, kotlinMascotModule, badgeGlyph, workingPropGeometry } from "./lib/mascot-states.ts";
import { badgeGlyphs, workingProps } from "../assets/brand/mascot-states.ts";
import { tabIconModule } from "./lib/tab-icons.ts";
import { graphMascotModule } from "./lib/graph-mascot.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const logo = await readFile(`${root}assets/brand/logo.svg`, "utf8");
const mono = await readFile(`${root}assets/brand/logo-mark-mono.svg`, "utf8");
const graphModulePath = 'apps/web/src/lib/generated/graph-mascot.ts';
const graphModule = graphMascotModule(logo);
const content = (svg: string) => svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
/** Centre the original 695-unit-tall drawing in a square; retain breathing room. */
function square(svg: string, height: number, background?: string): string {
	const scale = height / 695;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">${background ? `<path fill="${background}" d="M0 0H512V512H0Z"/>` : ""}<g transform="translate(256 256) scale(${scale}) translate(-512 -512.5)">${content(svg)}</g></svg>`;
}
async function save(path: string, data: string | Uint8Array) {
	await mkdir(`${root}${path.slice(0, path.lastIndexOf("/"))}`, { recursive: true });
	await writeFile(`${root}${path}`, data);
}
// Android vectors use the exact master paths and linear gradients, not a raster approximation.
const gradients = new Map([...logo.matchAll(/<linearGradient id="([^"]+)" x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"[^>]*>([\s\S]*?)<\/linearGradient>/g)].map((match) => [match[1]!, match]));
function vector(svg: string, adaptive: boolean, mascotPart = false) {
	const paths = [...svg.matchAll(/<path fill="([^"]+)"(?: fill-rule="([^"]+)")? d="([^"]+)"\/>/g)].map((match) => {
		const fill = match[1]!;
		const gradient = gradients.get(/url\(#(.*)\)/.exec(fill)?.[1] ?? "");
		const attrs = `android:pathData="${match[3]}"${match[2] ? ' android:fillType="evenOdd"' : ""}`;
		if (!gradient) return `    <path ${attrs} android:fillColor="${fill === "currentColor" ? "#FFFFFFFF" : fill}"/>`;
		const stops = [...gradient[6]!.matchAll(/<stop(?: offset="([^"]+)")? stop-color="([^"]+)"\/>/g)];
		return `    <path ${attrs}><aapt:attr name="android:fillColor"><gradient android:type="linear" android:startX="${gradient[2]}" android:startY="${gradient[3]}" android:endX="${gradient[4]}" android:endY="${gradient[5]}">${stops.map((stop) => `<item android:offset="${stop[1] ?? "0"}" android:color="${stop[2]}"/>`).join("")}</gradient></aapt:attr></path>`;
	}).join("\n");
	// 0.088 * 695 = 61.16 dp: inside the 66 dp adaptive foreground safe zone.
	const group = mascotPart ? 'android:translateX="-122" android:translateY="-115"' : adaptive ? 'android:scaleX=".088" android:scaleY=".088" android:translateX="8.944" android:translateY="8.9"' : 'android:scaleX=".028" android:scaleY=".028" android:translateX="-2.336" android:translateY="-2.35"';
	return `<?xml version="1.0" encoding="utf-8"?>\n<!-- Generated from assets/brand by bun scripts/generate-brand.ts. -->\n<vector xmlns:android="http://schemas.android.com/apk/res/android" xmlns:aapt="http://schemas.android.com/aapt" android:width="${mascotPart ? 26 : adaptive ? 108 : 24}dp" android:height="${mascotPart ? 26 : adaptive ? 108 : 24}dp" android:viewportWidth="${mascotPart ? 780 : adaptive ? 108 : 24}" android:viewportHeight="${mascotPart ? 780 : adaptive ? 108 : 24}">\n  <group ${group}>\n${paths}\n  </group>\n</vector>\n`;
}
const drawables = 'apps/android/app/src/main/res/drawable/';
const parts = mascotParts(logo, mono);
const stateOutputs = new Map<string,string>([
 [graphModulePath, graphModule],
 ['assets/brand/mascot-motion.css', mascotCss()],
 ['apps/web/src/lib/components/mascot-motion.css', mascotCss()],
 ['apps/web/src/lib/generated/task-mascot.ts', taskMascotModule(logo,mono)],
 ['apps/web/src/lib/generated/tab-icons.ts', tabIconModule(logo,mono)],
 ['apps/android/app/src/main/kotlin/io/github/mitzacoder/kemiri/ui/components/GeneratedMascot.kt', kotlinMascotModule()],
]);
for (const name of ['body','leaf','eye_left','eye_right','mouth','happy_left','happy_right','round_mouth'] as const) stateOutputs.set(`${drawables}ic_mascot_${name}.xml`, vector(`<svg>${parts[name]}</svg>`, false, true));
stateOutputs.set(`${drawables}ic_mascot_outline.xml`, `<?xml version="1.0" encoding="utf-8"?>\n<!-- Generated from assets/brand. -->\n<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="26dp" android:height="26dp" android:viewportWidth="780" android:viewportHeight="780"><group android:translateX="-122" android:translateY="-115"><path android:pathData="${parts.outline}" android:fillColor="#29000000" android:fillType="evenOdd" android:strokeColor="#FF000000" android:strokeWidth="30" android:strokeLineJoin="round"/></group></vector>\n`);
for (const shape of Object.keys(badgeGlyphs) as (keyof typeof badgeGlyphs)[]) {
 const path = badgeGlyph(shape, '#FF000000').replace(/ d=/g, ' android:pathData=').replace(/ fill="none"/g, ' android:fillColor="#00000000"').replace(/ fill=/g, ' android:fillColor=').replace(/ stroke=/g,' android:strokeColor=').replace(/ stroke-width=/g,' android:strokeWidth=').replace(/ stroke-linecap=/g,' android:strokeLineCap=').replace(/ stroke-linejoin=/g,' android:strokeLineJoin=');
 stateOutputs.set(`${drawables}ic_mascot_badge_${shape}.xml`, `<?xml version="1.0" encoding="utf-8"?>\n<!-- Generated from assets/brand. -->\n<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="12dp" android:height="12dp" android:viewportWidth="12" android:viewportHeight="12">${path}</vector>\n`);
}
for (const [part, prop] of Object.entries(workingProps)) {
 stateOutputs.set(`${drawables}ic_mascot_${part.replaceAll('-', '_')}.xml`, vector(`<svg>${prop.path}${'detail' in prop ? prop.detail : ''}</svg>`, false, true));
}
stateOutputs.set(`${drawables}ic_mascot_pencil_small.xml`, vector(`<svg>${workingProps.pencil.path}</svg>`, false, true));
// Shared animatable parts: preserve the master's path coordinates and gradients.
const partPaths = parts;
const definitions = parts.definitions;
const geometry = `${definitions}<g class="mascot-pose"><g class="mascot-leaf">${partPaths.leaf}</g><g class="mascot-body">${partPaths.body}<g class="mascot-eyes-gaze"><g class="mascot-eye mascot-eye-left">${partPaths.eye_left}</g><g class="mascot-eye mascot-eye-right">${partPaths.eye_right}</g></g><g class="mascot-mouth">${partPaths.mouth}</g></g></g>`
	.replace(/id="([^"]+)"/g, `id={id + '-$1'}`).replace(/fill="url\(#([^)]*)\)"/g, `fill={'url(#' + id + '-$1)'}`);
stateOutputs.set("apps/web/src/lib/components/AgentMascot.svelte", `<script lang="ts">\n// Generated from assets/brand by bun scripts/generate-brand.ts.\nimport './mascot-motion.css';\nimport type { AgentMotion } from '../agent-activity.js';\nlet { state = 'idle', size = 40 }: { state?: AgentMotion; size?: number } = $props();\nconst id = $props.id();\n</script>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="122 115 780 780" fill="none" width={size} height={size} class="mascot-motion shrink-0" data-state={state === 'waiting' ? 'thinking' : state} data-size={size <= 32 ? 'small' : undefined} data-detail={size >= 40} data-play={state === 'done' ? '' : undefined} style={\`--size:\${size}px\`} aria-hidden="true">${geometry}{#if state === 'working'}${workingPropGeometry()}{/if}</svg>\n`);

if (process.argv.includes('--check-states') || process.argv.includes('--check-graph')) {
 for (const [path, expected] of stateOutputs) if (await readFile(`${root}${path}`, 'utf8') !== expected) throw new Error(`${path} is stale; run bun scripts/generate-brand.ts --states-only`);
 console.log('Generated mascot and tab assets are current.');
 process.exit(0);
}
for (const [path, data] of stateOutputs) await save(path, data);
if (process.argv.includes('--states-only') || process.argv.includes('--graph-only')) process.exit(0);
const browser = await brandChromium();
try {
	async function png(svg: string, width: number, height = width): Promise<Buffer> {
		const source = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
		const bytes = await browser.evaluate(`(async()=>{const image=new Image();image.src=${JSON.stringify(source)};await image.decode();const canvas=document.createElement('canvas');canvas.width=${width};canvas.height=${height};canvas.getContext('2d').drawImage(image,0,0,${width},${height});return canvas.toDataURL('image/png').split(',')[1]})()`);
		return Buffer.from(bytes, "base64");
	}
	const favicon = square(logo, 472);
	await save('apps/web/static/favicon-urgent.svg', favicon.replace('</svg>', '<circle cx="409" cy="113" r="57" fill="#e43d50" stroke="#fff" stroke-width="12"/></svg>'));
	const normal = square(logo, 410, "#f0edff");
	// The entire mark fits within the central 80% diameter safe circle.
	const maskable = square(logo, 340, "#6366f1");
	for (const base of ["apps/web/static", "site/assets"]) {
		await save(`${base}/logo.svg`, logo);
		await save(`${base}/favicon.svg`, favicon);
		for (const size of [16, 32]) await save(`${base}/favicon-${size}.png`, await png(favicon, size));
		await save(`${base}/apple-touch-icon.png`, await png(normal, 180));
	}
	for (const size of [192, 512]) {
		await save(`apps/web/static/icons/icon-${size}.png`, await png(normal, size));
		await save(`apps/web/static/icons/icon-maskable-${size}.png`, await png(maskable, size));
	}
	await save("apps/web/static/icons/badge-96.png", await png(square(mono.replace("currentColor", "#fff"), 430), 96));
	await save("site/assets/icon.png", await png(normal, 192));
	const social = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#09090f"/><g transform="translate(-125 -7) scale(.6)">${content(logo)}</g><text x="450" y="310" fill="#faf9ff" font-family="sans-serif" font-size="106" font-weight="700">Kemiri</text><text x="455" y="382" fill="#c4bfe0" font-family="sans-serif" font-size="32">Your personal AI workbench</text></svg>`;
	await save("site/assets/og.png", await png(social, 1200, 630));
} finally { await browser.close(); }

for (const [name, svg, adaptive] of [["ic_launcher_foreground", logo, true], ["ic_launcher_monochrome", mono, true], ["ic_brand", logo, false], ["ic_notification", mono, false]] as const) {
	await save(`apps/android/app/src/main/res/drawable/${name}.xml`, vector(svg, adaptive));
}
console.log("Generated Kemiri web, site and Android brand assets.");

