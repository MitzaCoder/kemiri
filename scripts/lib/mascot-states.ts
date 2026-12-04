import { agentStates, mascotStates, badgeGlyphs, poseDefaults, workingProps, breathingPreviewTracks, type Pose, type MascotState, type Track } from '../../assets/brand/mascot-states.ts';

const generated = '// Generated from assets/brand/mascot-states.ts by bun scripts/generate-brand.ts.\n';
const parts = ['pose','leaf','eye','eyes-gaze','mouth','sleep-z','pencil','marks','spark-left','spark-right'] as const;
const n = (v: number) => String(Math.round(v * 1e6) / 1e6).replace(/^(-?)0\./, '$1.');
function transform(part: string, p: Pose): string {
 const scale = (x: number,y: number) => x === 1 ? `scaleY(${n(y)})` : `scale(${n(x)},${n(y)})`;
 switch(part) {
  case 'pose': return `translateY(${n(p.y)}px) rotate(${n(p.rotation)}deg) scale(${n(p.scaleX)},${n(p.scaleY)})`;
  case 'leaf': return `rotate(${n(p.leaf)}deg)`;
  case 'eye': return scale(p.eyeX,p.blink);
  case 'eyes-gaze': return `translate(${n(p.gazeX)}px,${n(p.gazeY)}px)`;
  case 'mouth': return scale(p.mouthX,p.mouthY);
  case 'sleep-z': return `translate(${n(70*p.zTravel)}px,${n(-150*p.zTravel)}px) scale(${n(p.zScale)})`;
  case 'pencil': return `translate(${n(p.pencilX)}px,${n(p.pencilY)}px) rotate(${n(p.pencilRotation)}deg)`;
  case 'marks': return `scaleX(${n(p.markScale)})`;
  case 'spark-left': return `scale(${n(p.sparkLeftScale)})`;
  case 'spark-right': return `scale(${n(p.sparkRightScale)})`;
  default: throw Error(part);
 }
}
const fullPose = (state: MascotState): Pose => ({ ...poseDefaults, ...state.pose });
const states = [...Object.entries(agentStates), ...Object.entries(mascotStates).map(([key,state]) => [`task-${key}`,state] as const)];
export function mascotCss(includeBreathingPreview = false) {
 const css = ['/* Generated from assets/brand/mascot-states.ts. Do not edit. */', '.mascot-motion { overflow: visible; }', '.mascot-pose { transform-origin: 512px 850px; }', '.mascot-leaf { transform-origin: 523px 380px; }', '.mascot-eye-left { transform-origin: 422px 592px; }', '.mascot-eye-right { transform-origin: 602px 592px; }', '.mascot-mouth { transform-origin: 512px 645px; }', '.mascot-sleep-z { opacity: 0; }', '.mascot-motion[data-sleep-z="false"] .mascot-sleep-z { display: none; }'];
 const keyframes = new Map<string,string>();
 for (const [part, { origin }] of Object.entries(workingProps)) css.push(`.mascot-${part} { transform-origin: ${origin[0]}px ${origin[1]}px; ${part === 'pencil' || part === 'marks' ? 'opacity: 0;' : 'transform: scale(0);'} }`);
 css.push('.mascot-motion:not([data-detail="true"]) :is(.mascot-pencil-detail,.mascot-marks,.mascot-spark-left,.mascot-spark-right) { display: none; }');
 for(const [key,state] of [...states, ...(includeBreathingPreview ? [['breathing-preview', {...agentStates.working!, tracks: breathingPreviewTracks}] as const] : [])]) {
  const selector = `.mascot-motion[data-state="${key}"]`;
  const p = fullPose(state);
  if(p.opacity !== 1) css.push(`${selector} .mascot-pose { opacity: ${n(p.opacity)}; }`);
  if(state.outline && p.opacity !== 1) css.push(`${selector} .mascot-outline { opacity: ${n(p.opacity)}; }`);
  if(state.saturation) css.push(`${selector} .mascot-pose { filter: saturate(${state.saturation}); }`);
  for(const part of parts) if(transform(part,p) !== transform(part,poseDefaults)) css.push(`${selector} .mascot-${part} { transform: ${transform(part,p)}; }`);
  const animations = new Map<string,string[]>();
  for(const track of state.tracks) {
   for(const small of [false,true]) {
    if(small && !track.smallFrames) continue;
    const name = `kemiri-${track.name}${small ? '-small' : ''}`;
    const frames = small ? track.smallFrames! : track.frames;
    const declaration = frames.map(([at,...values]) => {
     const frame = {...p}; track.channels.forEach((channel,i) => frame[channel] = values[i]!);
     const opacity = track.channels.find(channel => channel === 'zOpacity' || channel === 'pencilOpacity' || channel === 'markOpacity');
     const declarations = [track.channels.some(channel => channel !== opacity) ? `transform: ${transform(track.part,frame)};` : '', opacity ? `opacity: ${n(frame[opacity])};` : ''].filter(Boolean);
     return `  ${n(at!*100)}% { ${declarations.join(' ')} }`;
    }).join('\n');
    // Same name implies identical keyframes, including any resting channels.
    if(keyframes.has(name) && keyframes.get(name) !== declaration) throw Error(`Conflicting keyframes: ${name}`);
    keyframes.set(name,declaration);
    const target = `${selector}${small ? '[data-size="small"]' : ''}${state.motion === 'once' ? '[data-play]' : ''} .mascot-${track.part}`;
    const animation = `${name} ${n(track.ms/1000)}s ${track.easing ?? 'ease-in-out'} ${state.motion === 'once' ? 'both' : 'infinite'}`;
    animations.set(target,[...(animations.get(target)??[]),animation]);
   }
  }
  for(const [target,animationsForPart] of animations) css.push(`${target} { animation: ${animationsForPart.join(', ')}; }`);
 }
 for(const [name,frames] of keyframes) css.push(`@keyframes ${name} {\n${frames}\n}`);
 const loops = states.filter(([,s]) => s.motion === 'loop').map(([key]) => `[data-state="${key}"]`).join(',');
 css.push(`.mascot-motion:is(${loops})[data-looping="true"] * { animation-delay: var(--mascot-delay, 0ms); }`, `.mascot-motion:is(${loops})[data-looping="false"] * { animation: none !important; }`, '.mascot-motion[data-motion-still="true"] * { animation: none !important; }', '[data-motion-paused="true"] .mascot-motion * { animation-play-state: paused !important; }', '@media (prefers-reduced-motion: reduce), print { .mascot-motion * { animation: none !important; } }');
 return css.join('\n')+'\n';
}

export function mascotParts(logo: string, mono: string) {
 const paths = [...logo.matchAll(/<path fill="([^"]+)" d="([^"]+)"\/>/g)];
 const face = paths[5]!; const contours = face[2]!.match(/M[^M]+Z/g)!;
 const fill = face[1];
 const path = (d: string) => `<path fill="${fill}" d="${d}"/>`;
 return {
  definitions: /<defs>[\s\S]*?<\/defs>/.exec(logo)![0],
  body: paths.slice(2,5).map(m=>m[0]).join(''), leaf:paths.slice(0,2).map(m=>m[0]).join(''),
  eye_left: path(contours[0]!), eye_right: path(contours[1]!), mouth: path(contours[2]!),
  happy_left: path('M382 599Q422 544 462 599Q469 613 456 616Q448 618 442 608Q422 580 402 608Q392 623 382 611Z'),
  happy_right: path('M562 599Q602 544 642 599Q649 613 636 616Q628 618 622 608Q602 580 582 608Q572 623 562 611Z'),
  round_mouth: path('M512 617a32 32 0 1 0 0 64a32 32 0 1 0 0 -64Z'),
  outline: mono.match(/ d="([^"]+)"/)![1]!,
 };
}
export function badgeGlyph(shape: keyof typeof badgeGlyphs, color: string) {
 return `<path d="${badgeGlyphs[shape]}" ${shape === 'moon' ? `fill="${color}"` : `fill="none" stroke="${color}" stroke-width="${shape === 'eye' || shape === 'checklist' ? 1.5 : 1.8}" stroke-linecap="round" stroke-linejoin="round"`}/>`;
}
export function workingPropGeometry() {
 return Object.entries(workingProps).map(([part, prop]) => `<g class="mascot-${part}">${prop.path}${'detail' in prop ? `<g class="mascot-pencil-detail">${prop.detail}</g>` : ''}</g>`).join('');
}
export function taskGeometry(logo: string, mono: string, state: MascotState) {
 const p = mascotParts(logo,mono);
 if(state.outline) return `<path class="mascot-outline" d="${p.outline}" fill="currentColor" fill-opacity=".16" fill-rule="evenodd" stroke="currentColor" stroke-width="30" stroke-linejoin="round"/>`;
 const happy = state.face === 'happy';
 return `${p.definitions}<g class="mascot-pose"><g class="mascot-leaf">${p.leaf}</g><g class="mascot-body">${p.body}<g class="mascot-eyes-gaze"><g class="mascot-eye mascot-eye-left">${happy?p.happy_left:p.eye_left}</g><g class="mascot-eye mascot-eye-right">${happy?p.happy_right:p.eye_right}</g></g><g class="mascot-mouth">${state.face==='round'?p.round_mouth:p.mouth}</g></g></g>${state === mascotStates.working ? workingPropGeometry() : ''}`;
}
// A list arrival plays only the nudge, not the leading rest of the proposal's loop.
function arrivalTiming(state: MascotState) {
 if (state.quietRow || !state.badge || state.badge.tone === 'accent-2') return { arrivalMs: 0, arrivalDelayMs: 0 };
 const duration = Math.max(0, ...state.tracks.map(track => track.ms));
 const rest = state.motion === 'loop' ? Math.min(...state.tracks.map(track => {
  const first = track.frames[0]!;
  const changed = track.frames.findIndex(frame => frame.slice(1).some((value,i) => value !== first[i+1]));
  return changed > 0 ? Math.round(track.frames[changed-1]![0]! * track.ms) : 0;
 })) : 0;
 return { arrivalMs: duration - rest, arrivalDelayMs: -rest };
}
export function taskMascotModule(logo: string, mono: string) {
 const pictures = Object.fromEntries(Object.entries(mascotStates).map(([kind,state])=>[kind,{label:state.label,geometry:taskGeometry(logo,mono,state), badge:state.badge && {...state.badge, glyph:badgeGlyph(state.badge.shape,'var(--tone-bg)')}, motion:state.motion,rowLoop:!!state.rowLoop,quietRow:!!state.quietRow, outline:!!state.outline, durationMs:Math.max(0,...state.tracks.map(t=>t.ms)),...arrivalTiming(state)}]));
 return generated+`export const taskMascots = ${JSON.stringify(pictures,null,2)} as const;\n`+String.raw`
export type TaskMascotKind = keyof typeof taskMascots;
export function taskMascotSvg(kind: TaskMascotKind, size: number, id: string, options: { animate?: boolean; playArrival?: boolean; label?: string; decorative?: boolean } = {}): string {
 if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Invalid mascot SVG ID prefix');
 if (!Number.isFinite(size) || size <= 0) throw new Error('Invalid mascot size');
 const picture = taskMascots[kind];
 const escape = (s: string) => s.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
 const geometry = picture.geometry.replace(/id="([^"]+)"/g, 'id="'+id+'-$1"').replace(/url\(#([^)]*)\)/g,'url(#'+id+'-$1)');
 const looping = options.animate ?? (size > 24 || picture.rowLoop);
 const z = kind === 'later' && size >= 28 && looping ? '<text class="mascot-sleep-z" x="700" y="330" fill="currentColor" font-size="190" font-weight="700">z</text>' : '';
 const badge = 'badge' in picture ? '<g transform="translate(694 669) scale(26)"><circle cx="6" cy="6" r="7.5" fill="var(--tone-'+picture.badge.tone+')" stroke="var(--tone-bg)" stroke-width="1.8"/>'+picture.badge.glyph+'</g>' : '';
 return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="122 115 780 780" width="'+size+'" height="'+size+'" fill="none" class="mascot-motion" data-state="task-'+kind+'" data-size="'+(size<=32?'small':'large')+'" data-detail="'+(size>=40)+'" data-looping="'+looping+'"'+(options.playArrival?' data-play=""':'')+(options.animate===false?' data-motion-still="true"':'')+(options.decorative?' aria-hidden="true"':' role="img" aria-label="'+escape(options.label ?? picture.label)+'"')+' style="color:var(--tone-fg-subtle)">'+geometry+z+badge+'</svg>';
}
`;
}

const kfloat = (v: number) => `${n(v)}f`;
function kotlinPose(state: MascotState) {
 const p = fullPose(state);
 const args = Object.entries(p).filter(([key,value])=> value !== poseDefaults[key as keyof Pose]).map(([key,value])=>`${key} = ${kfloat(value)}`);
 return `MascotPose(${args.join(', ')})`;
}
function kotlinTrack(track: Track, small: boolean, once: boolean) {
 const frames = small && track.smallFrames ? track.smallFrames : track.frames;
 const time = once ? `(t / ${track.ms}f).coerceAtMost(1f)` : `(t % ${track.ms}) / ${track.ms}f`;
 return track.channels.map((channel,i)=>`${channel} = keyframed(${time}, ${track.easing === 'linear'}, ${frames.map(f=>`${kfloat(f[0]!)} to ${kfloat(f[i+1]!)}`).join(', ')})`);
}
function kotlinAnimated(state: MascotState, small: boolean) {
 const args = state.tracks.flatMap(t=>kotlinTrack(t,small,state.motion==='once'));
 return args.length ? `still.copy(${args.join(', ')})` : 'still';
}
export function kotlinMascotModule() {
 const enumName = (key: string) => key.split('_').map(s=>s[0]!.toUpperCase()+s.slice(1)).join('');
 const legacyName = (key: string) => key === 'thinking' ? 'Waiting' : enumName(key);
 const makeWhen = (entries: [string,MascotState][], kind: string, name: (key:string)=>string, render:(s:MascotState,key:string)=>string) => entries.map(([key,state])=>`        ${kind}.${name(key)} -> ${render(state,key)}`).join('\n');
 const legacy = Object.entries(agentStates), task = Object.entries(mascotStates);
 return `package io.github.mitzacoder.kemiri.ui.components\n\n${generated}import androidx.compose.animation.core.CubicBezierEasing\nimport io.github.mitzacoder.kemiri.R\n\ndata class MascotPose(${Object.entries(poseDefaults).map(([k,v])=>`val ${k}: Float = ${kfloat(v)}`).join(', ')})\nenum class WorkingProp(val originX: Float, val originY: Float, val drawable: Int) {\n${Object.entries(workingProps).map(([part,prop])=>`    ${enumName(part.replaceAll('-','_'))}(${kfloat(prop.origin[0])}, ${kfloat(prop.origin[1])}, R.drawable.ic_mascot_${part.replaceAll('-','_')})`).join(',\n')}\n}\nprivate val mascotEase = CubicBezierEasing(.42f, 0f, .58f, 1f)\nprivate fun keyframed(at: Float, linear: Boolean, vararg frames: Pair<Float, Float>): Float {\n    val next = frames.indexOfFirst { it.first >= at }\n    if (next < 0) return frames.last().second\n    if (next == 0) return frames[0].second\n    val (a,x) = frames[next - 1]; val (b,y) = frames[next]\n    val fraction = ((at - a) / (b - a)).coerceIn(0f,1f)\n    return x + (y - x) * if (linear) fraction else mascotEase.transform(fraction)\n}\n\nfun agentMascotDurationMs(state: AgentMotion): Long = when (state) {\n${makeWhen(legacy,'AgentMotion',legacyName,s=>s.motion==='loop'?'Long.MAX_VALUE':`${Math.max(0,...s.tracks.map(t=>t.ms))}L`)}\n}\n\nfun mascotPose(state: AgentMotion, elapsedMs: Long, small: Boolean = false): MascotPose {\n    val t = elapsedMs.coerceAtLeast(0)\n    val still = when (state) {\n${makeWhen(legacy,'AgentMotion',legacyName,kotlinPose)}\n    }\n    return when (state) {\n${makeWhen(legacy,'AgentMotion',legacyName,s=>s.tracks.some(t=>t.smallFrames)?`if (small) ${kotlinAnimated(s,true)} else ${kotlinAnimated(s,false)}`:kotlinAnimated(s,false))}\n    }\n}\n\n`+`enum class TaskMascotKind { ${task.map(([k])=>enumName(k)).join(', ')} }\nenum class MascotMotion { Still, Loop, Once }\ndata class TaskMascotPicture(val label: String, val motion: MascotMotion, val durationMs: Long, val rowLoop: Boolean, val quietRow: Boolean, val saturation: Float, val outline: Boolean, val leftEye: Int, val rightEye: Int, val mouth: Int, val badge: Int?, val badgeTone: String?)\nfun taskMascotPicture(kind: TaskMascotKind): TaskMascotPicture = when (kind) {\n${makeWhen(task,'TaskMascotKind',enumName,s=>`TaskMascotPicture(${JSON.stringify(s.label)}, MascotMotion.${enumName(s.motion)}, ${Math.max(0,...s.tracks.map(t=>t.ms))}L, ${!!s.rowLoop}, ${!!s.quietRow}, ${kfloat(s.saturation??1)}, ${!!s.outline}, R.drawable.ic_mascot_${s.face==='happy'?'happy':'eye'}_left, R.drawable.ic_mascot_${s.face==='happy'?'happy':'eye'}_right, R.drawable.ic_mascot_${s.face==='round'?'round_mouth':'mouth'}, ${s.badge?'R.drawable.ic_mascot_badge_'+s.badge.shape:'null'}, ${s.badge?JSON.stringify(s.badge.tone):'null'})`)}\n}\n\nfun taskMascotPose(kind: TaskMascotKind, elapsedMs: Long, animate: Boolean, small: Boolean): MascotPose {\n    val t = elapsedMs.coerceAtLeast(0)\n    val still = when (kind) {\n${makeWhen(task,'TaskMascotKind',enumName,kotlinPose)}\n    }\n    if (!animate) return still\n    return when (kind) {\n${makeWhen(task,'TaskMascotKind',enumName,s=>s.tracks.some(t=>t.smallFrames)?`if (small) ${kotlinAnimated(s,true)} else ${kotlinAnimated(s,false)}`:kotlinAnimated(s,false))}\n    }\n}\n`;
}
