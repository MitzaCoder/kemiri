import { parseCodeLines, validFilePath, type ChangeVersionPair } from '@kemiri/protocol';
import { codeRootKey, fileFromUrl, withFile, type FileLocation } from './file-location.js';
import { changesFromUrl, diffComparisonFromUrl } from './project-changes.js';

export const CODE_PARAMS = ['file','root','fileRoot','line','at','tour','step','tourCurrent','changes','part','diffPath','diffLine','diffSide','diffBefore','diffAfter','diffCommit','diffMode','pull','pullReview'];
export function withoutCodeRoute(url: URL): URL {
 const next = new URL(url);
 for(const key of CODE_PARAMS) next.searchParams.delete(key);
 return next;
}
export function fileTabHref(url: URL, file: FileLocation): string { return withFile(withoutCodeRoute(url),file); }
export type DiffTabLocation = {path:string;line?:number;endLine?:number;side?:'before'|'after';versions?:ChangeVersionPair;commitHash?:string;mode?:'all'|'since'|'compare'};
export function diffTabFromUrl(url: {searchParams:Pick<URLSearchParams,'get'>}): DiffTabLocation | undefined {
 const path=url.searchParams.get('diffPath');
 if(!path || !validFilePath(path)) return;
 const range=url.searchParams.get('diffLine');
 const lines=range ? parseCodeLines(range) : undefined;
 const side=url.searchParams.get('diffSide');
 const mode=url.searchParams.get('diffMode');
 return {path,...lines,...(side==='before'||side==='after'?{side}:{}),...diffComparisonFromUrl(url),...(mode==='all'||mode==='since'||mode==='compare'?{mode}:{})};
}
/** Review scope and concrete comparison are identity; lines, selection and side are not. */
export function diffReviewKey(url: {searchParams:Pick<URLSearchParams,'get'>}): string {
 const source=changesFromUrl(url);
 const pull=url.searchParams.get('pullReview')??url.searchParams.get('pull');
 const part=url.searchParams.get('part');
 return JSON.stringify(pull?['pull',pull]:source?.kind==='working'?['working',codeRootKey(source.root)]:source?.kind==='commit'?['commit',source.hash]:source?.kind==='task'?['task',source.taskId,part??source.taskId]:['changes']);
}
export function diffTabIdentity(url: {searchParams:Pick<URLSearchParams,'get'>}): string {
 const diff=diffTabFromUrl(url);
 return JSON.stringify(['changes',diffReviewKey(url),diff?.path??'',diff?.versions??diff?.commitHash??null,!!(url.searchParams.get('pullReview')??url.searchParams.get('pull')) && diff?.mode==='since'?'since':'']);
}
/** Retain the review, not a previous file or a different comparison's address. */
export function diffTabHref(url: URL, location: DiffTabLocation): string {
 const target=new URL(url);
 const file=fileFromUrl(target);
 for(const key of ['file','fileRoot','line','at','tour','step','tourCurrent','diffPath','diffLine','diffSide','diffBefore','diffAfter','diffCommit','diffMode'])target.searchParams.delete(key);
 if(file && target.searchParams.get('changes')!=='working')target.searchParams.delete('root');
 target.searchParams.set('diffPath',location.path);
 if(location.line)target.searchParams.set('diffLine',`${location.line}${location.endLine===undefined?'':`-${location.endLine}`}`);
 if(location.side)target.searchParams.set('diffSide',location.side);
 if(location.versions){target.searchParams.set('diffBefore',location.versions.before);target.searchParams.set('diffAfter',location.versions.after);}
 else if(location.commitHash)target.searchParams.set('diffCommit',location.commitHash);
 if(location.mode)target.searchParams.set('diffMode',location.mode);
 return target.pathname+target.search+target.hash;
}
export function tabReviewBadge(params: URLSearchParams): string {
 const pull=params.get('pullReview')??params.get('pull');
 const source=changesFromUrl({searchParams:params}), diff=diffTabFromUrl({searchParams:params});
 if(pull)return `PR ${pull.split('/').at(-1)}`;
 if(source?.kind==='working')return source.root.kind==='project'?'Edits':`Edits · ${codeRootKey(source.root).split(':').at(-1)}`;
 if(source?.kind==='commit')return source.hash.slice(0,7);
 if(diff?.versions)return `${diff.versions.before.slice(0,5)} → ${diff.versions.after.slice(0,5)}`;
 if(source?.kind==='task')return params.get('part')??source.taskId;
 return 'Changes';
}
