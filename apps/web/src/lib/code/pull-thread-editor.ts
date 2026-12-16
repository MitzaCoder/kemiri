import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { getChunks, getOriginalDoc } from '@codemirror/merge';
import type { PullReviewThreadPlacement, PullDraftItem, PullAgentNote } from '@kemiri/protocol';
import type { CodeSide } from './code-review.js';

class PullThreadWidget extends WidgetType {
	constructor(readonly placement: PullReviewThreadPlacement, readonly onReply?: (threadId:string)=>void) { super(); }
	toDOM(): HTMLElement {
		const { thread, line } = this.placement;
		const details = document.createElement('details'); details.open = !thread.resolved; details.className='cm-pull-thread';
		const summary = document.createElement('summary'); const replies=Math.max(0,thread.comments.length-1);summary.textContent = `${thread.comments[0]?.author ?? 'Unknown'} · ${replies?`${replies} ${replies===1?'reply':'replies'} · `:''}${thread.resolved ? 'resolved' : 'open'}${thread.outdated ? ' · outdated' : ''}`; details.append(summary);
		for (const comment of thread.comments) {
			const author = document.createElement('small'); author.textContent = `${comment.author ?? 'Unknown'} · ${comment.at}`;
			const body = document.createElement('p'); body.textContent = comment.body; details.append(author,body);
		}
		if(this.onReply){const button=document.createElement('button');button.type='button';button.textContent='Draft reply';button.className='cm-pull-reply';button.addEventListener('click',()=>this.onReply?.(thread.id));details.append(button);}
		if (thread.truncated) { const notice=document.createElement('p');notice.textContent='More replies on GitHub';details.append(notice); }
		return details;
	}
	ignoreEvent() { return true; }
}
class PullDraftWidget extends WidgetType {
	constructor(readonly draft: Extract<PullDraftItem,{kind:'line'}>){super();}
	toDOM():HTMLElement{const card=document.createElement('div');card.className='cm-pull-thread cm-private-draft';const title=document.createElement('strong');title.textContent='🔒 Private draft · not posted';const body=document.createElement('p');body.textContent=this.draft.body;card.append(title,body);if(this.draft.suggestion!==undefined){const replacement=document.createElement('pre');replacement.textContent=this.draft.suggestion;card.append(replacement);}return card;}
	ignoreEvent(){return true;}
}
class PullAgentNoteWidget extends WidgetType {
 constructor(readonly note: PullAgentNote, readonly onNote?: (id: string, action: "accept" | "dismiss") => void) { super(); }
 toDOM(): HTMLElement {
  const card = document.createElement('div'); card.className='cm-pull-thread cm-pull-agent-note';
  const label = document.createElement('strong'); label.textContent = this.note.status === 'accepted' ? 'Added to your private draft' : 'Agent note · private';
  const body = document.createElement('p'); body.textContent = this.note.comment; card.append(label,body);
  if (this.note.status === 'open') for (const action of ['accept','dismiss'] as const) {
   const button = document.createElement('button'); button.type='button'; button.textContent = action === 'accept' ? 'Add to draft' : 'Dismiss';
   button.onclick = () => this.onNote?.(this.note.id,action); card.append(button);
  }
  return card;
 }
 ignoreEvent() { return true; }
}
const replace = StateEffect.define<DecorationSet>();
const field = StateField.define<DecorationSet>({create:()=>Decoration.none,update:(value,tr)=>tr.effects.find(effect=>effect.is(replace))?.value ?? value,provide:field=>EditorView.decorations.from(field)});
export const pullThreadExtensions = [field,EditorView.baseTheme({
	// Threads, agent notes and private drafts are slim rails: a coloured edge and a soft fill, never an outline.
	'.cm-pull-thread':{margin:'4px 10px 6px 12px',padding:'7px 11px 6px',border:'none',boxShadow:'inset 2px 0 0 var(--rail,var(--chat-warning))',borderRadius:'4px 12px 12px 4px',background:'var(--chat-surface)',fontFamily:'var(--font-sans)',fontSize:'13px',lineHeight:'1.42',whiteSpace:'normal',overflowWrap:'anywhere'},
	'.cm-pull-agent-note':{'--rail':'var(--agent-tone,#c026d3)'},
	'.cm-pull-agent-note strong':{color:'var(--agent-tone,#c026d3)',fontSize:'11.5px'},
	'.cm-pull-agent-note button':{padding:'8px',marginRight:'2px',cursor:'pointer',fontWeight:'650',color:'var(--accent-2)',borderRadius:'10px',minHeight:'36px'},
	'.cm-pull-agent-note button:last-of-type':{color:'var(--chat-fg-muted)'},
	'.cm-private-draft':{'--rail':'var(--accent-2)'},
	'.cm-private-draft strong':{color:'var(--accent-2)',fontSize:'11.5px'},
	'.cm-pull-reply':{padding:'8px 8px',marginLeft:'-8px',color:'var(--accent-2)',fontWeight:'650',minHeight:'36px'},
	'.cm-pull-thread summary':{cursor:'pointer',fontWeight:'650',fontSize:'11.5px',color:'var(--chat-warning)'},
	'.cm-pull-thread small':{color:'var(--chat-fg-muted)'},
	'.cm-pull-thread p':{whiteSpace:'pre-wrap',margin:'3px 0 4px'},
	'@media (max-width: 640px)':{'.cm-pull-thread':{marginLeft:'40px'}},
	// Explain: a small pill at the end of a hunk's first changed line.
	'.cm-explain-pill':{position:'relative',display:'inline-flex',alignItems:'center',gap:'3px',height:'17px',margin:'0 8px 0 10px',padding:'0 8px 0 6px',borderRadius:'999px',verticalAlign:'middle',font:'650 10.5px/1 var(--font-sans)',color:'var(--agent-tone,#c026d3)',background:'color-mix(in srgb,var(--agent-tone,#c026d3) 13%,transparent)',cursor:'pointer',border:'none',userSelect:'none'},
	'.cm-explain-pill::after':{content:'""',position:'absolute',inset:'-14px -8px'},
	'.cm-picked-line':{background:'color-mix(in srgb,var(--accent-2) 20%,transparent) !important'}
})];
export function drawPullThreads(view:EditorView, rows:PullReviewThreadPlacement[], side:CodeSide, unified:boolean,onReply?: (threadId:string)=>void,drafts:PullDraftItem[]=[],notes:PullAgentNote[]=[],onNote?:(id:string,action:"accept"|"dismiss")=>void): void {
	const sourceRows=[...notes.map(note=>({line:note.line,side:note.side,widget:new PullAgentNoteWidget(note,onNote)})),...rows.map(row=>({line:row.line,side:row.thread.side,widget:new PullThreadWidget(row,onReply)})),...drafts.flatMap(draft=>draft.kind==='line'?[{line:draft.anchor.endLine,side:draft.anchor.side,widget:new PullDraftWidget(draft)}]:[])];
	const ranges=sourceRows.flatMap(row=>{
		if(!row.line)return [];
		const doc=view.state.doc;
		let pos:number;
		if(row.side===side){if(row.line>doc.lines)return [];pos=doc.line(row.line).to;}
		else if(unified&&row.side==='before'){
			const original=getOriginalDoc(view.state);if(row.line>original.lines)return [];
			const at=original.line(row.line).from, chunks=getChunks(view.state)?.chunks??[];
			const chunk=chunks.find(chunk=>at>=chunk.fromA&&at<chunk.toA);
			if(chunk)pos=Math.min(chunk.endB,doc.length);
			else {const previous=chunks.filter(chunk=>chunk.toA<=at).at(-1);const mapped=at+(previous?previous.toB-previous.toA:0);pos=doc.lineAt(Math.max(0,Math.min(doc.length,mapped))).to;}
		}else return [];
		return [Decoration.widget({widget:row.widget,block:true,side:1}).range(pos)];
	});
	view.dispatch({effects:replace.of(Decoration.set(ranges,true))});
}

class ExplainPillWidget extends WidgetType {
	constructor(readonly run: () => void) { super(); }
	eq() { return true; }
	toDOM(): HTMLElement {
		const button = document.createElement('button'); button.type = 'button'; button.className = 'cm-explain-pill'; button.setAttribute('aria-label', 'Explain this change');
		button.innerHTML = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.6a2 2 0 0 0 1.5 1.5L21 12l-5.6 1.9a2 2 0 0 0-1.5 1.5L12 21l-1.9-5.6a2 2 0 0 0-1.5-1.5L3 12l5.6-1.9a2 2 0 0 0 1.5-1.5z"/></svg>Explain';
		button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); this.run(); });
		return button;
	}
	ignoreEvent() { return true; }
}
const setPills = StateEffect.define<DecorationSet>();
const pillField = StateField.define<DecorationSet>({ create: () => Decoration.none, update: (value, tr) => tr.effects.find(effect => effect.is(setPills))?.value ?? value, provide: field => EditorView.decorations.from(field) });
const setPicked = StateEffect.define<DecorationSet>();
const pickedField = StateField.define<DecorationSet>({ create: () => Decoration.none, update: (value, tr) => tr.effects.find(effect => effect.is(setPicked))?.value ?? value, provide: field => EditorView.decorations.from(field) });
/** The phone review's per-hunk Explain pills and its picked line. */
export const pullPhoneExtensions = [pillField, pickedField];
export function drawExplainPills(view: EditorView, run: (chunkIndex: number) => void): void {
	const chunks = getChunks(view.state)?.chunks ?? [];
	const ranges = chunks.map((chunk, index) => Decoration.widget({ widget: new ExplainPillWidget(() => run(index)), side: 1 }).range(view.state.doc.lineAt(Math.min(chunk.fromB, view.state.doc.length)).to));
	view.dispatch({ effects: setPills.of(Decoration.set(ranges, true)) });
}
export function drawPickedLine(view: EditorView, line: number | undefined): void {
	const ranges = line && line <= view.state.doc.lines ? [Decoration.line({ class: 'cm-picked-line' }).range(view.state.doc.line(line).from)] : [];
	view.dispatch({ effects: setPicked.of(Decoration.set(ranges)) });
}
/** The line a tap landed on, in the document of this view; deleted-line widgets have none. */
export function tappedLine(view: EditorView, event: MouseEvent): number | undefined {
	const target = event.target as HTMLElement | null;
	if (target?.closest('.cm-explain-pill, .cm-pull-thread, .cm-deletedChunk, button, a, details')) return undefined;
	const at = view.posAtCoords({ x: event.clientX, y: event.clientY }); if (at === null) return undefined;
	return view.state.doc.lineAt(at).number;
}
