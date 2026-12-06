import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { getChunks, getOriginalDoc } from '@codemirror/merge';
import type { PullReviewThreadPlacement } from '@kemiri/protocol';
import type { CodeSide } from './code-review.js';

class PullThreadWidget extends WidgetType {
	constructor(readonly placement: PullReviewThreadPlacement) { super(); }
	toDOM(): HTMLElement {
		const { thread, line } = this.placement;
		const details = document.createElement('details'); details.open = !thread.resolved; details.className='cm-pull-thread';
		const summary = document.createElement('summary'); summary.textContent = `${thread.resolved ? 'Resolved' : 'Unresolved'} · ${thread.side} ${line}${thread.outdated ? ' · Outdated' : ''}`; details.append(summary);
		for (const comment of thread.comments) {
			const author = document.createElement('small'); author.textContent = `${comment.author ?? 'Unknown'} · ${comment.at}`;
			const body = document.createElement('p'); body.textContent = comment.body; details.append(author,body);
		}
		if (thread.truncated) { const notice=document.createElement('p');notice.textContent='More replies on GitHub';details.append(notice); }
		return details;
	}
	ignoreEvent() { return true; }
}
const replace = StateEffect.define<DecorationSet>();
const field = StateField.define<DecorationSet>({create:()=>Decoration.none,update:(value,tr)=>tr.effects.find(effect=>effect.is(replace))?.value ?? value,provide:field=>EditorView.decorations.from(field)});
export const pullThreadExtensions = [field,EditorView.baseTheme({'.cm-pull-thread':{margin:'4px 12px',padding:'8px 12px',border:'1px solid var(--chat-border)',borderRadius:'8px',background:'var(--chat-surface)',fontFamily:'var(--font-sans)',fontSize:'13px',whiteSpace:'normal',overflowWrap:'anywhere'},'.cm-pull-thread summary':{cursor:'pointer',fontWeight:'600'},'.cm-pull-thread small':{color:'var(--chat-fg-muted)'},'.cm-pull-thread p':{whiteSpace:'pre-wrap',margin:'4px 0 8px'}})];
export function drawPullThreads(view:EditorView, rows:PullReviewThreadPlacement[], side:CodeSide, unified:boolean): void {
	const ranges=rows.flatMap(row=>{
		if(!row.line)return [];
		const doc=view.state.doc;
		let pos:number;
		if(row.thread.side===side){if(row.line>doc.lines)return [];pos=doc.line(row.line).to;}
		else if(unified&&row.thread.side==='before'){
			const original=getOriginalDoc(view.state);if(row.line>original.lines)return [];
			const at=original.line(row.line).from, chunks=getChunks(view.state)?.chunks??[];
			const chunk=chunks.find(chunk=>at>=chunk.fromA&&at<chunk.toA);
			if(chunk)pos=Math.min(chunk.endB,doc.length);
			else {const previous=chunks.filter(chunk=>chunk.toA<=at).at(-1);const mapped=at+(previous?previous.toB-previous.toA:0);pos=doc.lineAt(Math.max(0,Math.min(doc.length,mapped))).to;}
		}else return [];
		return [Decoration.widget({widget:new PullThreadWidget(row),block:true,side:1}).range(pos)];
	});
	view.dispatch({effects:replace.of(Decoration.set(ranges,true))});
}
