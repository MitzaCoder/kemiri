import type { BoardTaskState } from '../../packages/protocol/src/board.ts';

// Source coordinates match the logo master. Keyframe fractions are eased per segment.
export const poseDefaults = { y: 0, scaleX: 1, scaleY: 1, rotation: 0, leaf: 0, eyeX: 1, blink: 1, gazeX: 0, gazeY: 0, mouthX: 1, mouthY: 1, opacity: 1, zOpacity: 0, zTravel: 0, zScale: .6, pencilX: 0, pencilY: 0, pencilRotation: 0, pencilOpacity: 0, markScale: 0, markOpacity: 0, sparkLeftScale: 0, sparkRightScale: 0 };
export type Pose = typeof poseDefaults;
export type Channel = keyof Pose;
export type Track = { name: string; ms: number; part: string; channels: Channel[]; frames: number[][]; smallFrames?: number[][]; easing?: 'linear' };
const track = (name: string, ms: number, part: string, channels: Channel[], frames: number[][], smallFrames?: number[][], easing?: Track['easing']): Track => ({ name, ms, part, channels, frames, smallFrames, easing });
const breathe = track('breathe', 3000, 'pose', ['y','scaleX','scaleY'], [[0,0,1,1],[.5,-12,.985,1.02],[1,0,1,1]], [[0,0,1,1],[.5,-7,.985,1.02],[1,0,1,1]]);
const sway = track('sway', 3000, 'leaf', ['leaf'], [[0,0],[.3,-4.5],[.6,4.5],[1,0]], [[0,0],[.3,-3],[.6,3],[1,0]]);
const blink = track('working-blink', 6000, 'eye', ['blink'], [[0,1],[.91,1],[.925,.08],[.94,1],[1,1]]);
// The historical breathing tracks are retained only for the comparison preview.
export const breathingPreviewTracks = [breathe, sway, blink];
// All working tracks share a 12 s clock. The base never lifts off the ground.
const workingDuration = 12000;
const seconds = (frames: number[][]) => frames.map(([at, ...values]) => [at! / 12, ...values]);
const workingTrack = (name: string, part: string, channels: Channel[], frames: number[][], smallFrames?: number[][], easing?: Track['easing']) =>
 track(`at-work-${name}`, workingDuration, part, channels, seconds(frames), smallFrames && seconds(smallFrames), easing);
const workGaze = [[0,0,0],[.25,-20,20],[1.2,20,20],[1.4,-20,27],[2.4,20,27],[2.6,-20,34],[3.6,20,34],[4,-34,18],[6,-34,18],[6.25,0,-22],[6.8,0,0],[10.45,0,0],[10.8,7,-12],[11.4,7,-12],[11.75,0,0],[12,0,0]];
const workBody = [[0,0,1,1],[1.2,0,1,1],[1.4,0,1.012,.98],[1.65,0,1,1],[2.4,0,1,1],[2.6,0,1.012,.98],[2.85,0,1,1],[3.6,0,1,1],[4,-3,1,1],[6,-3,1,1],[6.25,0,.99,1.02],[6.8,0,1,1],[7.1,-4,1,1],[7.8,4,1,1],[8.5,-4,1,1],[9.2,4,1,1],[9.8,0,1,1],[10.2,0,1.04,.95],[10.8,0,.97,1.06],[11.4,0,1.02,.985],[11.75,0,1,1],[12,0,1,1]];
const workLeaf = [[0,0],[1.2,0],[1.4,-3],[1.65,2],[2.4,0],[2.6,-3],[2.85,2],[3.6,0],[4,4],[6,4],[6.25,-9],[6.55,5],[6.8,0],[7.25,10],[7.95,-10],[8.65,10],[9.35,-10],[9.85,0],[10.2,3],[10.8,-10],[11.15,8],[11.55,-3],[11.85,0],[12,0]];
const workingTracks = [
 workingTrack('scan','eyes-gaze',['gazeX','gazeY'],workGaze,workGaze.map(([at,x,y])=>[at!,x!*1.2,y!*1.15]),'linear'),
 workingTrack('body','pose',['rotation','scaleX','scaleY'],workBody,workBody.map(([at,r,x,y])=>[at!,r!*1.25,x!,1+(y!-1)*1.2])),
 workingTrack('leaf','leaf',['leaf'],workLeaf,workLeaf.map(([at,leaf])=>[at!,leaf!*1.4])),
 workingTrack('blink','eye',['blink'],[[0,1],[6.25,1],[6.37,.08],[6.49,1],[9.65,1],[9.77,.08],[9.89,1],[12,1]]),
 workingTrack('pencil','pencil',['pencilX','pencilY','pencilRotation','pencilOpacity'],[[0,0,0,0,0],[3.9,0,-40,0,0],[4.1,0,0,0,1],[4.28,16,-24,8,1],[4.46,32,0,-5,1],[4.64,48,-24,8,1],[4.82,64,0,-5,1],[5,64,-34,0,1],[5.18,0,0,0,1],[5.36,16,-24,8,1],[5.54,32,0,-5,1],[5.72,48,-24,8,1],[5.88,48,0,-5,1],[6.05,0,-40,0,0],[6.2,0,0,0,0],[12,0,0,0,0]]),
 workingTrack('marks','marks',['markScale'],[[0,0],[4.1,0],[4.82,1],[5.88,1],[6.2,0],[12,0]],undefined,'linear'),
 workingTrack('marks-fade','marks',['markOpacity'],[[0,0],[4.1,0],[4.2,1],[5.88,1],[6.05,0],[12,0]]),
 workingTrack('spark-left','spark-left',['sparkLeftScale'],[[0,0],[10.5,0],[10.85,1],[11.45,0],[12,0]]),
 workingTrack('spark-right','spark-right',['sparkRightScale'],[[0,0],[10.65,0],[11,1],[11.6,0],[12,0]]),
];
// Props sit to the left of the body, away from the lower-right state badge.
export const workingProps = {
 pencil: { origin: [205,650], path: '<path fill="#fba04a" d="M169 687L249 554Q259 540 275 550L289 560Q300 569 290 585L210 718L165 739Z"/>', detail: '<path fill="#713cc5" d="M169 687L210 718L165 739Z"/><path fill="#26245f" d="M165 739L181 731L167 719Z"/>' },
 marks: { origin: [165,753], path: '<path fill="#9571df" d="M166 751H289V769H166ZM166 785H257V803H166Z"/>' },
 'spark-left': { origin: [260,365], path: '<path fill="#fba04a" d="M260 305L275 350L320 365L275 380L260 425L245 380L200 365L245 350Z"/>' },
 'spark-right': { origin: [742,310], path: '<path fill="#fba04a" d="M742 262L754 298L790 310L754 322L742 358L730 322L694 310L730 298Z"/>' },
} as const;
const look = track('look', 3500, 'eyes-gaze', ['gazeX','gazeY'], [[0,0,0],[.03,0,0],[.09,-14,0],[.23,-14,0],[.30,0,-13],[.44,0,-13],[.51,14,0],[.65,14,0],[.72,0,0],[1,0,0]]);
const thinkingBlink = track('thinking-blink', 3500, 'eye', ['blink'], [[0,1],[.85,1],[.885,.08],[.92,1],[1,1]]);
const twitch = track('twitch', 3500, 'leaf', ['leaf'], [[0,0],[.77,0],[.81,-3],[.85,2],[.89,0],[1,0]]);
const hop = track('hop', 1300, 'pose', ['y','scaleX','scaleY'], [[0,0,1,1],[.15,0,1.035,.96],[.34,-42,.985,1.02],[.49,-27.3,1,1],[.65,0,1.035,.975],[.82,-4,.995,1.005],[1,0,1,1]], [[0,0,1,1],[.15,0,1.035,.96],[.34,-30,.985,1.02],[.49,-19.5,1,1],[.65,0,1.035,.975],[.82,-4,.995,1.005],[1,0,1,1]]);
const flutter = track('flutter', 1300, 'leaf', ['leaf'], [[0,0],[.15,0],[.33,-8],[.44,6],[.56,-4],[.7,2],[.86,0],[1,0]]);
const sleep = track('sleep', 6000, 'pose', ['scaleX','scaleY'], [[0,1,1],[.5,1.02,.98],[1,1,1]]);
// One rise and fade. Separate timing tracks preserve the independent easing of travel and alpha.
const sleepZ = track('sleep-z', 6000, 'sleep-z', ['zOpacity'], [[0,0],[.35,0],[.5,.9],[.8,0],[1,0]]);
const sleepZTravel = track('sleep-z-travel', 6000, 'sleep-z', ['zTravel','zScale'], [[0,0,.6],[.35,0,.6],[.8,1,1],[1,1,1]]);
const shake = track('shake', 500, 'pose', ['rotation'], [[0,-9],[.2,-15],[.4,-4],[.6,-12],[.8,-7],[1,-9]]);
const ask = track('ask', 4500, 'pose', ['rotation'], [[0,6],[.733333,6],[.8,11],[.88,3],[.94,8],[1,6]]);
const wave = track('wave', 4500, 'leaf', ['leaf'], [[0,-11],[.733333,-11],[.79,-22],[.86,-4],[.93,-16],[1,-11]]);
const nod = track('nod', 5000, 'pose', ['y','scaleX','scaleY'], [[0,0,1,1],[.8,0,1,1],[.88,0,1.02,.955],[.94,-5,.99,1.01],[1,0,1,1]]);
// Offsets keep the still face and the first/last animated frame identical.
function offsetTrack(source: Track, name: string, offsets: Partial<Pose>): Track {
 const offset = (frames: number[][]) => frames.map(([at,...values]) => [at!, ...values.map((v,i) => v + (offsets[source.channels[i]!] ?? 0))]);
 return { ...source, name, frames: offset(source.frames), smallFrames: source.smallFrames && offset(source.smallFrames) };
}

export const badgeGlyphs = {
 question: 'M4.1 4.5a1.9 1.9 0 1 1 3 1.5c-.7.5-1.1.8-1.1 1.5M6 9.7h.01',
 exclamation: 'M6 2.4v4.6M6 9.6h.01',
 check: 'M3 6.3l2.1 2.1L9 4',
 checklist: 'M5.2 3.3h4M5.2 6h4M5.2 8.7h4M2.9 3.3h.01M2.9 6h.01M2.9 8.7h.01',
 eye: 'M1.5 6c1.2-2 2.7-3 4.5-3s3.3 1 4.5 3c-1.2 2-2.7 3-4.5 3S2.7 8 1.5 6zM6 5.8v.4',
 pause: 'M4.3 3.3v5.4M7.7 3.3v5.4',
 lock: 'M3 5.5h6v4.3H3zM4.3 5.5V4.3a1.7 1.7 0 0 1 3.4 0v1.2',
 clock: 'M6 2.5V6l2 1.2',
 moon: 'M9.2 7.5A3.9 3.9 0 0 1 4.5 2.8 3.9 3.9 0 1 0 9.2 7.5z',
 slash: 'M3.2 8.8l5.6-5.6',
 dots: 'M3 6h.01M6 6h.01M9 6h.01',
} as const;
export type BadgeShape = keyof typeof badgeGlyphs;
export type BadgeTone = 'warning' | 'danger' | 'success' | 'accent-2' | 'fg-muted' | 'fg-subtle';
export type MascotState = {
 label: string; face: 'smile' | 'happy' | 'round' | 'flat' | 'frown' | 'asleep' | 'outline'; pose: Partial<Pose>;
 saturation?: number; badge?: { shape: BadgeShape; tone: BadgeTone }; motion: 'still' | 'loop' | 'once'; tracks: Track[];
 rowLoop?: boolean; quietRow?: boolean; outline?: boolean;
};
const sleepingPose = { leaf: 11, blink: .1, mouthX: .55, mouthY: .55, opacity: .72 };
const failedPose = { rotation: -9, blink: .45, leaf: 17, mouthY: -1 };
export const mascotStates: Record<BoardTaskState['kind'] | 'later', MascotState> = {
 working: { label: 'Working', face: 'smile', pose: {}, motion: 'loop', tracks: workingTracks, rowLoop: true },
 clarifying: { label: 'Clarifying', face: 'flat', pose: {gazeX:-12,gazeY:-10,mouthX:.6,mouthY:.45}, badge:{shape:'dots',tone:'accent-2'}, motion:'loop', tracks:[offsetTrack(look,'clarifying-look',{gazeX:-12,gazeY:-10}),thinkingBlink], rowLoop:true },
 answer_needed: { label:'Answer needed', face:'round', pose:{rotation:6,leaf:-11,eyeX:1.15,blink:1.15,mouthX:.5,mouthY:.8}, badge:{shape:'question',tone:'warning'}, motion:'loop', tracks:[ask,wave], rowLoop:true },
 steps_needed: { label:'Your steps', face:'smile', pose:{leaf:-8,gazeX:9,gazeY:7}, badge:{shape:'checklist',tone:'warning'}, motion:'loop', tracks:[nod], rowLoop:true },
 review: { label:'Ready for review', face:'smile', pose:{leaf:-6,gazeY:-10,mouthX:1.22,mouthY:1.22}, badge:{shape:'eye',tone:'warning'}, motion:'once', tracks:[hop] },
 failed: { label:'Failed', face:'frown', pose:failedPose, badge:{shape:'exclamation',tone:'danger'}, motion:'once', tracks:[shake] },
 paused: { label:'Paused', face:'flat', pose:{blink:.42,mouthX:.8,mouthY:.28}, saturation:.5, badge:{shape:'pause',tone:'fg-muted'}, motion:'still', tracks:[], quietRow:true },
 blocked_by_task: { label:'Blocked by a task', face:'flat', pose:{gazeX:-14,mouthX:.8,mouthY:.28,leaf:9}, saturation:.5, badge:{shape:'lock',tone:'fg-muted'}, motion:'still', tracks:[], quietRow:true },
 waiting_outside: { label:'Waiting outside', face:'flat', pose:{gazeX:12,gazeY:-12,mouthX:.7,mouthY:.6}, saturation:.5, badge:{shape:'clock',tone:'fg-muted'}, motion:'loop', tracks:[blink], quietRow:true },
 later: { label:'Later', face:'asleep', pose:sleepingPose, badge:{shape:'moon',tone:'fg-muted'}, motion:'loop', tracks:[sleep,sleepZ,sleepZTravel], quietRow:true },
 todo: { label:'To do', face:'outline', pose:{}, outline:true, motion:'still', tracks:[], quietRow:true },
 done: { label:'Done', face:'happy', pose:{}, badge:{shape:'check',tone:'success'}, motion:'once', tracks:[hop,flutter], quietRow:true },
 dropped: { label:'Dropped', face:'outline', pose:{opacity:.6}, outline:true, badge:{shape:'slash',tone:'fg-subtle'}, motion:'still', tracks:[], quietRow:true },
};
// Existing chat/graph faces stay unchanged. They share the same tracks, not a second set of keyframes.
export const agentStates: Record<string, MascotState> = {
 idle: { label:'Idle', face:'smile', pose:{}, motion:'still', tracks:[] },
 working: mascotStates.working,
 thinking: { label:'Thinking', face:'smile', pose:{}, motion:'loop', tracks:[look,thinkingBlink,twitch] },
 sleeping: { ...mascotStates.later, label:'Sleeping' },
 failed: mascotStates.failed,
 done: { ...mascotStates.done, face:'smile' },
};
