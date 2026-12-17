import { getContext, setContext, onDestroy } from 'svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { MediaQuery } from 'svelte/reactivity';
import { activateCodeTab, closeCodeTabs, keepCodeTab, moveCodeTab, reopenCodeTab, DESKTOP_TAB_LIMIT, PHONE_TAB_LIMIT, type CodeTabGroup } from './code-tabs.js';
import { fileTabHref, diffTabIdentity, diffReviewKey } from './code-tab-route.js';
import { codeRootKey, fileFromUrl, type FileLocation } from './file-location.js';
import { codeResumeRoute, restoreCodeRoute, type CodeResume, type CodeResumeRoute, type RememberedCodeTab } from './code-resume.js';
import type { CodeRoot } from '@kemiri/protocol';
const context=Symbol('code tab navigation');
export function provideCodeTabNavigation(resume:CodeResume|undefined) {
 const navigation=resume ? new CodeTabNavigation(resume) : undefined;
 setContext(context,navigation);
 onDestroy(()=>navigation?.dispose());
 return navigation;
}
export function useCodeTabNavigation(){return getContext<CodeTabNavigation|undefined>(context);}
export class CodeTabNavigation {
 group=$state.raw<CodeTabGroup<RememberedCodeTab>>();
 viewed=$state.raw(new Set<string>());
 deleted=$state.raw(new Set<string>());
 sourceLabels=$state.raw(new Map<string,{badge:string;title:string}>());
 rail=$state<'files'|'changes'>('files');
 railSheet=$state(false);
 filesRailRoute=$state.raw<CodeResumeRoute>();
 changesRailRoute=$state.raw<CodeResumeRoute>();
 private phone=new MediaQuery('(max-width: 640px)');
 private unsubscribe:()=>void;
 private leaveReview?:()=>Promise<boolean>;
 constructor(readonly resume:CodeResume){this.group=resume.group();this.filesRailRoute=this.lastRoute('files');this.changesRailRoute=this.lastRoute('changes');this.unsubscribe=resume.subscribe(()=>{this.group=resume.group();});}
 dispose(){this.unsubscribe();}
 get limit(){return this.phone.current?PHONE_TAB_LIMIT:DESKTOP_TAB_LIMIT;}
 get active(){return this.group?.tabs.find(tab=>tab.id===this.group?.activeTab);}
 registerLeaveReview(leave:()=>Promise<boolean>){this.leaveReview=leave;return()=>{if(this.leaveReview===leave)this.leaveReview=undefined;};}
 setSourceLabels(rows:readonly {root:CodeRoot;label:string;taskId?:string}[]){const next=new Map(this.sourceLabels);for(const row of rows)next.set(codeRootKey(row.root),{badge:row.taskId??row.label,title:row.label});this.sourceLabels=next;}
 /** Views publish facts from their own review store, not from the tab record. */
 publishDiffMarks(reviewUrl:URL,rows:readonly {href:string;viewed:boolean;deleted:boolean}[]){
  const key=diffReviewKey(reviewUrl);
  const belongs=(id:string)=>{try{return JSON.parse(id)[1]===key;}catch{return false;}};
  const currentWorking=reviewUrl.searchParams.get('changes')==='working';
  const viewed=new Set([...this.viewed].filter(id=>!currentWorking||!belongs(id))),deleted=new Set([...this.deleted].filter(id=>!currentWorking||!belongs(id)));
  for(const row of rows){const id=diffTabIdentity(new URL(row.href,reviewUrl));if(row.viewed)viewed.add(id);else viewed.delete(id);if(row.deleted)deleted.add(id);else deleted.delete(id);}
  this.viewed=viewed;this.deleted=deleted;
 }
 selectRail(rail:CodeResumeRoute['tab']){this.rail=rail;this.railSheet=this.phone.current;}
 syncRail(url:URL){const route=codeResumeRoute(url);if(!route)return;this.rail=route.tab;this.railSheet=false;this.setRailRoute(route);}
 setRailRoute(route:CodeResumeRoute){if(route.tab==='files')this.filesRailRoute=route;else this.changesRailRoute=route;this.resume.set(`last-${route.tab}-route`,route);}
 railUrl(tab:CodeResumeRoute['tab'],url:URL){const route=tab==='files'?this.filesRailRoute:this.changesRailRoute;const restored=restoreCodeRoute(url,route);return restored?new URL(restored,url):undefined;}
 lastRoute(tab:CodeResumeRoute['tab']){return this.resume.get<CodeResumeRoute>(`last-${tab}-route`);}
 /** Tab moves replace the history entry; `push` adds one, so Back returns to where the move started (the pull request Overview). */
 async navigateGroup(group:CodeTabGroup<RememberedCodeTab>,href?:string,push=false){
  const active=group.tabs.find(tab=>tab.id===group.activeTab);
  const target=href??restoreCodeRoute(new URL(page.url.href),active?.route)??fileTabHref(new URL(page.url.href),{root:{kind:'project'},path:''});
  if(target===page.url.pathname+page.url.search+page.url.hash){this.resume.saveGroup(group);return;}
  if(this.leaveReview && !await this.leaveReview())return;
  const cancel=this.resume.prepareNavigation(target,group);
  try{await goto(target,{replace:!push,reset:false,persistState:true,state:{...page.state,resumeCode:false,searchFiles:false}});}
  finally{cancel();}
 }
 openHref(href:string,kept=false,replace=false,push=false){
  this.resume.flushPlace();const group=this.resume.group();
  return this.navigateGroup(this.resume.groupForRoute(new URL(href,page.url.href),kept,group,replace?group.activeTab:undefined,this.limit),href,push);
 }
 openFile(location:FileLocation,kept=false,replace=false){
  this.resume.flushPlace();const group=this.resume.group();
  const existing=group.tabs.find(tab=>tab.route.tab==='files'&&!tab.route.params.some(([key])=>key==='tour')&&tab.path===location.path&&codeRootKey(fileFromUrl({searchParams:new URLSearchParams(tab.route.params)})?.root??{kind:'project'})===codeRootKey(location.root));
  if(existing && !location.line && !replace)return this.navigateGroup(activateCodeTab(kept?keepCodeTab(group,existing.id):group,existing.id));
  return this.openHref(fileTabHref(new URL(page.url.href),location),kept,replace);
 }
 openDiff(href:string,push=false){
  this.resume.flushPlace();const group=this.resume.group(),url=new URL(href,page.url.href);
  const id=diffTabIdentity(url),existing=group.tabs.find(tab=>tab.id===id);
  if(existing&&!url.searchParams.has('diffLine'))return this.navigateGroup(activateCodeTab(group,id),undefined,push);
  return this.openHref(href,false,false,push);
 }
 private change(change:(group:CodeTabGroup<RememberedCodeTab>)=>CodeTabGroup<RememberedCodeTab>,push=false){
  this.resume.flushPlace();const previous=this.resume.group(),next=change(previous);
  if(previous.activeTab===next.activeTab)this.resume.saveGroup(next);else void this.navigateGroup(next,undefined,push);
 }
 activate=(id:string,push=false)=>this.change(group=>activateCodeTab(group,id),push);
 keep=(id:string)=>this.change(group=>keepCodeTab(group,id));
 close=(ids:string[])=>this.change(group=>closeCodeTabs(group,ids));
 move=(id:string,index:number)=>this.change(group=>moveCodeTab(group,id,index));
 reopen=()=>this.change(group=>reopenCodeTab(group,this.limit));
}
