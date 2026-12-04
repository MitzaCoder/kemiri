import { workingPropGeometry, mascotCss } from './lib/mascot-states.ts';
/** Preview-only derivative. Never rewrites the static brand master or app components. */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const master = await readFile(`${root}assets/brand/logo.svg`, "utf8");
const motion = await readFile(`${root}assets/brand/mascot-motion.css`, "utf8");
const template = await readFile(`${root}assets/brand/previews/mascot-animations.template.html`, "utf8");
const definitions = /<defs>[\s\S]*?<\/defs>/.exec(master)?.[0];
const paths = [...master.matchAll(/<path fill="([^"]+)" d="([^"]+)"\/>/g)].map((match) => ({ fill: match[1]!, d: match[2]!, xml: match[0] }));
if (!definitions || paths.length !== 6) throw new Error("Review the mascot grouping after editing the master");
const face = paths[5]!;
const contours = face.d.match(/M[^M]+Z/g);
if (!contours || contours.length !== 3) throw new Error("Expected two eyes and a mouth");
const eye = (index: number, side: string) => `<g class="mascot-eye mascot-eye-${side}"><path fill="${face.fill}" d="${contours[index]}"/></g>`;
const geometry = `${definitions}\n<g class="mascot-pose">\n  <g class="mascot-leaf">${paths[0]!.xml}${paths[1]!.xml}</g>\n  <g class="mascot-body">${paths.slice(2, 5).map((path) => path.xml).join("")}\n    <g class="mascot-eyes-gaze">${eye(0, "left")}${eye(1, "right")}</g>\n    <path class="mascot-mouth" fill="${face.fill}" d="${contours[2]}"/>\n  </g>\n</g>`;
function svg(state: string, size: number, prefix: string, embedStyle = false) {
	const unique = geometry.replace(/id="([^"]+)"/g, `id="${prefix}-$1"`).replace(/url\(#([^)]*)\)/g, `url(#${prefix}-$1)`);
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="122 115 780 780" fill="none" width="${size}" height="${size}" class="mascot-motion" data-state="${state}"${size <= 32 ? ' data-size="small"' : ""}${state === "done" || state === "failed" ? " data-play" : ""} data-detail="${size >= 40}" data-sleep-z="${size >= 28}" style="--size:${size}px" role="img" aria-label="Kemiri ${state} mascot">${embedStyle ? `<style>\n${motion}</style>\n` : ""}${unique}${state === 'working' ? workingPropGeometry() : ''}${state === 'sleeping' ? '<text class="mascot-sleep-z" x="700" y="330" fill="#8c89a6" font-size="190" font-weight="700" font-family="ui-sans-serif,system-ui,sans-serif">z</text>' : ''}${state === 'failed' ? '<g><circle cx="780" cy="290" r="110" fill="#e11d48" stroke="white" stroke-width="22"/><text x="780" y="355" text-anchor="middle" fill="white" font-size="185" font-weight="800" font-family="ui-sans-serif,system-ui,sans-serif">!</text></g>' : ''}</svg>`;
}
await writeFile(`${root}assets/brand/mascot-motion.svg`, svg("working", 128, "mascot", true) + "\n");
const variants = [
	{ id: "A", state: "working", name: "Working", timing: "12 s loop", description: "Reads three lines, scribbles, looks up, hums and stretches without hopping." },
	{ id: "B", state: "done", name: "Done", timing: "1.3 s once", description: "Squash, a small hop, a leaf flutter. Soft landing, then still." },
	{ id: "C", state: "thinking", name: "Thinking / waiting", timing: "3.5 s loop", description: "Still body. Look left, up, right, centre. A blink and a leaf twitch." },
	{ id: "D", state: "sleeping", name: "Sleeping", timing: "6 s loop", description: "Closed eyes, drooped leaf, 72% opacity. A 2% belly breath; one z per cycle, only at 28 px and above." },
	{ id: "E", state: "failed", name: "Failed", timing: "0.5 s once", description: "One short shake, then a 9° slump and downturned mouth. A red ! badge, never a recoloured body." },
];
const cards = variants.map((variant) => `<article class="motion-card" aria-labelledby="variant-${variant.id}"><div class="variant-heading"><span class="tag">${variant.id} · ${variant.timing}</span><h2 id="variant-${variant.id}">${variant.name}</h2><p>${variant.description}</p></div>${["light", "dark"].map((theme) => `<div class="swatch swatch-${theme}"><p class="surface-label">${theme === "light" ? "Light surface" : "Dark · #09090f"}</p><div class="samples">${[24, 32, 128].map((size) => `<figure class="sample">${svg(variant.state, size, `${variant.id}-${theme}-${size}`)}<figcaption>${size} px</figcaption></figure>`).join("")}</div></div>`).join("")}</article>`).join("\n");
function mock(theme: string) {
	return `<article class="swatch swatch-${theme}" aria-label="${theme} mock assistant chat"><p class="surface-label">${theme === "light" ? "Light" : "Dark"} · assistant chat mock · 26 px</p><p class="user-message">Check the last change and tell me what needs attention.</p><div class="assistant-row"><span class="current-orb" aria-hidden="true"></span><span class="working-label">Working…</span><span class="row-caption">Current orb</span></div>${variants.map((variant) => `<div class="assistant-row">${svg(variant.state, 26, `chat-${theme}-${variant.id}`)}<span class="${variant.state === "working" ? "working-label" : "state-label"}">${variant.state === "working" ? "Working…" : variant.state === "done" ? "Done." : variant.state === "sleeping" ? "Sleeping." : variant.state === "failed" ? "Failed." : "Thinking…"}</span><span class="row-caption">${variant.id} · preview</span></div>`).join("")}<p class="mock-caption">Same alignment as the existing working row. On narrower screens the gap becomes 12 px; streaming-reply gutter avatars remain a separate choice.</p></article>`;
}
const page = template.replace("{{MOTION_CSS}}", motion).replace("{{VARIANTS}}", cards).replace("{{MOCK_LIGHT}}", mock("light")).replace("{{MOCK_DARK}}", mock("dark"));
await writeFile(`${root}assets/brand/previews/mascot-animations.html`, page);
console.log("Generated preview-only mascot SVG and self-contained HTML. Static logo and app untouched.");

// Review the combined routine and the historical breathing at actual UI sizes.
const comparisonCss = mascotCss(true);
const comparison = ["light", "dark"].map(theme => `<section class="${theme}"><h2>${theme} surface</h2><div class="samples">${[24,32,40,56].map(size => `<div><h3>${size} px</h3><div class="pair">${svg('breathing-preview',size,`old-${theme}-${size}`)}${svg('working',size,`new-${theme}-${size}`)}</div><small>Before · At work</small></div>`).join('')}</div><h3>Ten working rows · staggered</h3>${Array.from({length:10},(_,i)=>`<div class="row">${svg('working',24,`row-${theme}-${i}`).replace('data-state="working"',`data-state="working" data-looping="true"`).replace('--size:24px',`--size:24px;--mascot-delay:-${i*1200}ms`)}<span>Prepare sample order ${i+1}</span><small>Working</small></div>`).join('')}</section>`).join('');
await writeFile(`${root}assets/brand/previews/working-motion.html`, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>At work with a scribble</title><style>body{font:15px system-ui;background:#eeeaf6;color:#24203a;max-width:960px;margin:24px auto;padding:0 16px}section{padding:20px;margin:16px 0;border-radius:12px}.light{background:#fff}.dark{background:#171522;color:#f4f2fd}.samples{display:flex;flex-wrap:wrap;gap:24px}.pair{display:flex;align-items:center;gap:20px;height:64px}.row{display:flex;align-items:center;gap:12px;padding:6px;border-bottom:1px solid #8883}.row small{margin-left:auto}small{opacity:.75}button{font:inherit;padding:6px 12px}${comparisonCss}</style><h1>At work with a scribble</h1><p>A 12 second routine: read, write, look up, hum, stretch. The row pencil is a single orange stroke. Marks and sparks appear at 40 px and above.</p><button onclick="document.body.dataset.motionPaused=document.body.dataset.motionPaused!=='true'">Pause / resume</button> <button onclick="document.querySelectorAll('.mascot-motion').forEach(s=>s.dataset.motionStill=s.dataset.motionStill!=='true')">Still / motion</button>${comparison}</html>`+'\n');
