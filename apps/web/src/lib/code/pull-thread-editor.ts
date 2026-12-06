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
		const summary = document.createElement('summary'); summary.textContent = `${thread.resolved ? 'Resolved' : 'Unresolved'} · ${thread.side} ${line}${thread.outdated ? ' · Outdated' : ''}`; details.append(summary);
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
	toDOM():HTMLElement{const card=document.createElement('div');card.className='cm-pull-thread cm-private-draft';const title=document.createElement('strong');title.textContent='Private draft · not posted';const body=document.createElement('p');body.textContent=this.draft.body;card.append(title,body);if(this.draft.suggestion!==undefined){const replacement=document.createElement('pre');replacement.textContent=this.draft.suggestion;card.append(replacement);}return card;}
	ignoreEvent(){return true;}
}
class PullAgentNoteWidget extends WidgetType {
 constructor(readonly note: PullAgentNote, readonly onNote?: (id: string, action: "accept" | "dismiss") => void) { super(); }
 toDOM(): HTMLElement {
  const card = document.createElement('div'); card.className='cm-pull-thread cm-pull-agent-note';
  const label = document.createElement('strong'); label.textContent = this.note.status === 'accepted' ? 'Accepted into private draft' : 'Agent note · private';
  const body = document.createElement('p'); body.textContent = this.note.comment; card.append(label,body);
  if (this.note.status === 'open') for (const action of ['accept','dismiss'] as const) {
   const button = document.createElement('button'); button.type='button'; button.textContent = action === 'accept' ? 'Accept' : 'Dismiss';
   button.onclick = () => this.onNote?.(this.note.id,action); card.append(button);
  }
  return card;
 }
 ignoreEvent() { return true; }
}
const replace = StateEffect.define<DecorationSet>();
const field = StateField.define<DecorationSet>({create:()=>Decoration.none,update:(value,tr)=>tr.effects.find(effect=>effect.is(replace))?.value ?? value,provide:field=>EditorView.decorations.from(field)});
export const pullThreadExtensions = [field,EditorView.baseTheme({'.cm-pull-thread':{margin:'4px 12px',padding:'8px 12px',border:'1px solid var(--chat-border)',borderRadius:'8px',background:'var(--chat-surface)',fontFamily:'var(--font-sans)',fontSize:'13px',whiteSpace:'normal',overflowWrap:'anywhere'},'.cm-pull-agent-note':{borderInlineStart:'3px solid #8b5cf6'},'.cm-pull-agent-note button':{border:'1px solid var(--chat-border)',borderRadius:'6px',padding:'4px 10px',marginRight:'8px',cursor:'pointer'},'.cm-private-draft':{borderColor:'var(--accent-2)',borderStyle:'dashed'},'.cm-pull-reply':{padding:'4px 6px',color:'var(--accent-2)'},'.cm-pull-thread summary':{cursor:'pointer',fontWeight:'600'},'.cm-pull-thread small':{color:'var(--chat-fg-muted)'},'.cm-pull-thread p':{whiteSpace:'pre-wrap',margin:'4px 0 8px'}})];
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
