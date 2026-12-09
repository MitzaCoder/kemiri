import { expect, test } from 'bun:test';
import { CodeResume, codeResumeScope, codeResumeRoute, restoreCodeRoute, type RememberedCodeTabSet } from '../src/lib/code/code-resume.js';
function storage() { const values = new Map<string,string>(); return {getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}}; }
const chat = new URL('https://example.test/b/demo/projects/sample');
const file = new URL('?file=src%2Fdeep%2Ffile.ts&root=worker%3Abaker&line=23-28',chat);
test('resume is a single group with a single tab, and preserves its place on reopening',()=>{
 const device=storage(), resume=new CodeResume(device,codeResumeScope('demo','sample'));
 resume.recordRoute(file);
 const tab=resume.activeTab()!;
 resume.updatePlace(tab.id,{firstVisibleLine:123,pixelOffset:4,selection:{anchor:{line:124,column:2},head:{line:128,column:9}},lastSeenContentHash:'a'.repeat(64)});
 const reloaded=new CodeResume(device,resume.scope);
 expect(reloaded.href(chat)).toBe(file.pathname+file.search);
 reloaded.recordRoute(new URL(reloaded.href(chat)!,chat));
 expect(reloaded.activeTab()).toMatchObject({path:'src/deep/file.ts',linkedRange:{line:23,endLine:28},firstVisibleLine:123,pixelOffset:4,kept:false,lastSeenContentHash:'a'.repeat(64)});
 expect(reloaded.get<RememberedCodeTabSet>('tab-set')?.groups.map(group=>group.tabs.length)).toEqual([1]);
 reloaded.recordRoute(new URL('?file=src%2Fdeep%2Ffile.ts&root=worker%3Abaker&line=9',chat));
 expect(reloaded.activeTab()?.id).toBe(tab.id);
 expect(reloaded.activeTab()?.firstVisibleLine).toBeUndefined();
});
test('scope separates backends, projects and coordinators and does not save unrelated URL state',()=>{
 const device=storage(), a=new CodeResume(device,codeResumeScope('demo','sample'));
 a.recordRoute(new URL('?file=README.md&task=T7&draft=ignored#entry-9',chat)); a.set('show-hidden',true);
 for(const scope of [codeResumeScope('other','sample'),codeResumeScope('demo','other'),codeResumeScope('demo','sample','inventory')]) {
  const b=new CodeResume(device,scope); expect(b.href(chat)).toBeUndefined();expect(b.get('show-hidden')).toBeUndefined();
  b.set('show-hidden',false);
 }
 expect(a.href(chat)).toBe(chat.pathname+'?file=README.md');expect(a.get('show-hidden')).toBe(true);
});
test('diff choice updates the active tab and discards an obsolete linked range',()=>{
 const resume=new CodeResume(storage(),'scope');
 resume.recordRoute(new URL('?changes=working&root=project&diffPath=src%2Fa.ts&diffSide=before&diffLine=8',chat));
 const old=resume.activeTab()!;
 resume.recordRoute(new URL('?changes=working&root=project&diffPath=src%2Fb.ts',chat));
 expect(resume.activeTab()).toMatchObject({path:'src/b.ts',side:'after'});
 expect(resume.activeTab()?.linkedRange).toBeUndefined();
 expect(resume.href(chat)).toContain('diffPath=src%2Fb.ts');expect(resume.href(chat)).not.toContain('diffLine');
 resume.updatePlace(old.id,{firstVisibleLine:99});expect(resume.activeTab()?.firstVisibleLine).toBeUndefined();
});
test('storage prunes old scopes and rejects malformed routes without breaking navigation',()=>{
 const device=storage();
 for(let i=0;i<30;i++) new CodeResume(device,`scope-${i}`).recordRoute(file);
 expect(new CodeResume(device,'scope-0').activeTab()).toBeUndefined();expect(new CodeResume(device,'scope-29').activeTab()?.path).toBe('src/deep/file.ts');
 expect(codeResumeRoute(chat)).toBeUndefined();
 expect(restoreCodeRoute(chat,{tab:'files',params:[['file','../outside']]})).toBeUndefined();
 device.setItem('kemiri.code-resume.v1','broken');expect(new CodeResume(device,'scope-29').href(chat)).toBeUndefined();
});

test('kept files, preview and closed history survive reopening a coordinator',()=>{
 const device=storage(), resume=new CodeResume(device,'scope');
 const a=new URL('?file=src/a.ts&line=8-12',chat), b=new URL('?file=src/b.ts',chat), c=new URL('?file=src/c.ts',chat);
 resume.recordRoute(a);resume.keepActive();const first=resume.activeTab()!;
 resume.updatePlace(first.id,{firstVisibleLine:41,selection:{anchor:{line:45,column:1},head:{line:48,column:2}}});
 resume.recordRoute(b);resume.recordRoute(c);
 expect(resume.group().tabs.map(tab=>tab.path)).toEqual(['src/a.ts','src/c.ts']);
 const reopened=new CodeResume(device,'scope');
 expect(new URL(reopened.href(chat)!,chat).searchParams.get('file')).toBe('src/c.ts');
 reopened.recordRoute(a);
 expect(reopened.activeTab()).toMatchObject({id:first.id,kept:true,firstVisibleLine:41,linkedRange:{line:8,endLine:12},selection:{anchor:{line:45,column:1},head:{line:48,column:2}}});
 expect(reopened.group().tabs).toHaveLength(2);
 reopened.recordRoute(new URL('?file=src/a.ts&line=30',chat));
 expect(reopened.activeTab()?.firstVisibleLine).toBeUndefined();expect(reopened.activeTab()?.kept).toBe(true);
});
test('prepared tab switch preserves the whole group and a cancelled navigation does not change it',()=>{
 const resume=new CodeResume(storage(),'scope');
 const a=new URL('?file=src/a.ts',chat), b=new URL('?file=src/b.ts',chat);
 resume.recordRoute(a);resume.keepActive();const first=resume.activeTab()!;
 resume.recordRoute(b);const previous=resume.group();
 const next={...previous,activeTab:first.id,tabs:[first],mru:[first.id]};
 const cancel=resume.prepareNavigation(a.pathname+a.search,next);cancel();
 expect(resume.group()).toEqual(previous);
 resume.prepareNavigation(a.pathname+a.search,next);resume.recordRoute(a);
 expect(resume.group().tabs).toEqual([first]);
});
