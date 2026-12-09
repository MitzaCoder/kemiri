import { expect,test } from 'bun:test';
import { diffTabFromUrl,diffTabHref,diffTabIdentity,fileTabHref } from '../src/lib/code/code-tab-route.js';
import { CodeResume } from '../src/lib/code/code-resume.js';
const base=new URL('https://example.test/b/demo/projects/sample?task=T4&changes=T1&part=T2');
const url=(href:string)=>new URL(href,base);
const sha='a'.repeat(40),other='b'.repeat(40);
const diff=(path:string)=>url(diffTabHref(base,{path}));
test('active diff address round trips review scope, comparison and linked side without a file route',()=>{
 const target=url(diffTabHref(base,{path:'src/a.ts',line:5,endLine:8,side:'before',versions:{before:sha,after:other}}));
 expect(diffTabFromUrl(target)).toEqual({path:'src/a.ts',line:5,endLine:8,side:'before',versions:{before:sha,after:other}});
 expect(target.searchParams.get('part')).toBe('T2');expect(target.searchParams.get('task')).toBe('T4');
 const file=url(fileTabHref(target,{root:{kind:'project'},path:'src/a.ts'}));
 expect([...file.searchParams.keys()]).toEqual(['task','file']);
});
test('identity distinguishes review, per-commit and compared versions but not line or side',()=>{
 const first=diff('src/a.ts');const linked=url(diffTabHref(base,{path:'src/a.ts',line:19,side:'before'}));
 expect(diffTabIdentity(first)).toBe(diffTabIdentity(linked));
 for(const href of [diffTabHref(base,{path:'src/a.ts',commitHash:sha}),diffTabHref(base,{path:'src/a.ts',versions:{before:sha,after:other}}),diffTabHref(url('?changes=T3'),{path:'src/a.ts'})])expect(diffTabIdentity(url(href))).not.toBe(diffTabIdentity(first));
 expect(diffTabFromUrl(url('?changes=T1&diffPath=../outside'))).toBeUndefined();
});
function resume(){const values=new Map<string,string>();return new CodeResume({getItem:key=>values.get(key)??null,setItem:(key,value)=>{values.set(key,value);}},'test');}
test('a kept source and kept diff survive a preview walk, with independent position and side',()=>{
 const saved=resume();const source=url(fileTabHref(base,{root:{kind:'project'},path:'src/a.ts'}));saved.recordRoute(source);saved.keepActive();
 const a=url(diffTabHref(base,{path:'src/a.ts',line:7,side:'before'}));saved.recordRoute(a);saved.keepActive();const active=saved.activeTab()!;saved.updatePlace(active.id,{firstVisibleLine:14,side:'before'});
 saved.recordRoute(diff('src/b.ts'));saved.recordRoute(diff('src/c.ts'));
 expect(saved.group().tabs.map(tab=>tab.path)).toEqual(['src/a.ts','src/a.ts','src/c.ts']);
 saved.recordRoute(a);expect(saved.activeTab()).toMatchObject({id:active.id,kept:true,firstVisibleLine:14,side:'before'});
});
test('tour steps share an identity; another file keeps the tour at its latest step',()=>{
 const saved=resume();saved.recordRoute(url('?tour=demo&step=s1&file=src/a.ts&line=3'));const id=saved.activeTab()!.id;
 saved.recordRoute(url('?tour=demo&step=s2&file=src/b.ts&line=5'));expect(saved.activeTab()?.id).toBe(id);
 saved.recordRoute(url('?file=src/c.ts'));expect(saved.group().tabs).toHaveLength(2);expect(saved.group().tabs[0]).toMatchObject({id,kept:true,path:'src/b.ts'});
 expect(saved.group().tabs[0]?.route.params).toContainEqual(['step','s2']);
});
