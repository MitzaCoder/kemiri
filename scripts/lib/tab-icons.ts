import { mascotParts } from './mascot-states.ts';

export function tabIconModule(logo: string, mono: string) {
 const p = mascotParts(logo,mono);
 const eyes = p.eye_left+p.eye_right;
 const normal = p.leaf+p.body+eyes+p.mouth;
 const failed = `<g transform="rotate(-9 512 850)"><g transform="rotate(17 523 380)">${p.leaf}</g>${p.body}<g transform="translate(0 325.6) scale(1 .45)">${eyes}</g><g transform="translate(0 1290) scale(1 -1)">${p.mouth}</g></g>`;
 return `// Generated from the brand master. Do not edit.\nconst definitions = ${JSON.stringify(p.definitions)};\nconst normal = ${JSON.stringify(normal)};\nconst failed = ${JSON.stringify(failed)};\nconst offline = ${JSON.stringify(`<path fill="#8c89a6" fill-rule="evenodd" d="${p.outline}"/>`)};\n`+String.raw`
export type TabIconState = { count?: number; failed?: boolean; failedFace?: boolean; news?: boolean; working?: boolean; offline?: boolean; elsewhere?: boolean };
/** One still icon. The caller resolves project scope, mute and seen state. */
export function tabIconSvg(state: TabIconState, size: 16 | 32 = 32, id = 'tab'): string {
 if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Invalid tab SVG ID prefix');
 const count = Number.isFinite(state.count) ? Math.max(0, Math.floor(state.count!)) : 0;
 const face = state.offline ? offline : (state.failedFace ?? state.failed) ? failed : normal;
 let mark = '', label = 'Idle';
 if (state.offline) label = 'Offline';
 else if (state.failed || count > 0) {
  const color = state.failed ? '#e11d48' : '#d97706';
  const text = count > 9 ? '9+' : count === 0 ? '!' : String(count);
  label = (state.failed ? 'Failed' : 'Needs you') + (count ? ': '+count : '') + (state.elsewhere ? ', other projects' : '');
  mark = '<circle cx="22.5" cy="22.5" r="'+(state.elsewhere?'8.2':'8.7')+'" fill="'+(state.elsewhere?'#fff':color)+'" stroke="'+(state.elsewhere?color:'#fff')+'" stroke-width="'+(state.elsewhere?'2.2':'1.6')+'"/><text x="22.5" y="27" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="'+(text.length>1?'10':'12.5')+'" fill="'+(state.elsewhere?color:'#fff')+'">'+text+'</text>';
 } else if (state.news) {
  label = 'Unseen news'; mark = '<circle cx="25.5" cy="6.5" r="5.2" fill="#6366f1" stroke="#fff" stroke-width="1.6"/>';
 } else if (state.working) {
  label = 'Working'; mark = '<circle cx="25" cy="25" r="6.8" fill="#fff"/><circle cx="25" cy="25" r="4.3" fill="none" stroke="#7c3aed" stroke-width="2.6" stroke-linecap="round" stroke-dasharray="19 8"/>';
 }
 const geometry = (definitions+'<g transform="translate(16 16) scale(.0435) translate(-511 -514)">'+face+'</g>').replace(/id="([^"]+)"/g,'id="'+id+'-$1"').replace(/url\(#([^)]*)\)/g,'url(#'+id+'-$1)');
 return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="'+size+'" height="'+size+'" role="img" aria-label="'+label+' tab icon">'+geometry+mark+'</svg>';
}
/** Monochrome notification mark for installed apps. The OS draws counts/dots. */
export const appBadgeSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="122 115 780 780" width="96" height="96" role="img" aria-label="Kemiri app badge">'+offline.replace('#8c89a6','currentColor')+'</svg>';
`;
}
