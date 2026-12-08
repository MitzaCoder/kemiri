import { expect, test } from 'bun:test';
import { isCodeTour, type CodeTour } from '@kemiri/protocol';
import { validateCodeTour, validateProjectTour } from '../src/code-tours.ts';
import { ArtifactStore } from '../src/artifacts.ts';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tour: CodeTour = { format: 'kemiri.tour/1', title: 'Send a note', summary: 'Follow a note', method: 'reading', commit: 'a'.repeat(40), lanes: [{id:'browser',label:'Browser'},{id:'server',label:'Server'}], path: [
 {id:'send',title:'Send',body:'Send a note.',lane:'browser',at:{path:'send.ts',lines:[1,2],expect:'function send'},arrive:{kind:'start'},sides:[{kind:'detour',title:'Read the draft',rejoin:'send',path:[{id:'draft',title:'Draft',body:'Read it.',at:{path:'send.ts',lines:[3,3],expect:'const draft'}}]}]},
 {id:'receive',title:'Receive',body:'Receive a note.',lane:'server',at:{path:'receive.ts',lines:[1,1],expect:'function receive'},arrive:{kind:'crosses',via:'receive('}},
] };
const reader = {read: async (_commit: string, path: string) => ({size:100,modifiedAt:'',text:path==='send.ts'?'function send() {\n receive(); }\nconst draft = "";':'function receive() {}',hash:'filehash'})};

test('tour schema accepts only reading; detours cannot contain side paths', () => {
 expect(isCodeTour(tour)).toBe(true);
 expect(isCodeTour({...tour,method:'trace'})).toBe(false);
 expect(isCodeTour({...tour,path:[]})).toBe(false);
 expect(isCodeTour({...tour,command:'run'})).toBe(false);
});
test('validator records pins and identifies exact via text without claiming execution', async () => {
 const saved = await validateCodeTour(tour,reader);
 expect(saved.base).toEqual({root:'project',commit:tour.commit,uncommitted:false});
 expect(saved.path[0]?.pin).toMatchObject({fileHash:'filehash',quote:'function send() {\n receive(); }'});
 expect(saved.path[1]?.arrive?.found).toBe(true);
 expect(saved.path[0]?.arrive?.found).toBe(false);
 expect(saved.path[0]?.sides?.[0]?.path[0]?.pin?.rangeHash).toHaveLength(64);
 expect(tour.base).toBeUndefined();
});
test('validator refuses wrong ranges, paths, expectations, lanes and via', async () => {
 for (const [mutate, message] of [
  [(t:CodeTour)=>{t.path[0]!.at!.lines=[3,2]},'Invalid anchor'],
  [(t:CodeTour)=>{t.path[0]!.at!.lines=[1,8]},'exceeds 3 lines'],
  [(t:CodeTour)=>{t.path[0]!.at!.path='../secret'},'Invalid anchor'],
  [(t:CodeTour)=>{t.path[0]!.at!.expect='not here'},'does not contain expect'],
  [(t:CodeTour)=>{t.path[1]!.arrive!.via='missing()'},'Step receive: via "missing()" is not in the preceding step send'],
  [(t:CodeTour)=>{t.path[1]!.lane='browser'},'crosses must change lanes'],
 ] as const) {const copy=structuredClone(tour);mutate(copy);await expect(validateCodeTour(copy,reader)).rejects.toThrow(message);}
});
test('artifact store validates staged bytes, preserves the source, and refuses bad saves', async () => {
 const dir = await mkdtemp(join(tmpdir(),'tour-test-'));
 try {
  const git = (...args:string[]) => {const result=Bun.spawnSync(['git','-C',dir,...args]);if(result.exitCode) throw new Error(result.stderr.toString());return result.stdout.toString().trim();};
  git('init');git('config','user.email','test@example.test');git('config','user.name','Test');
  await writeFile(join(dir,'send.ts'),(await reader.read('', 'send.ts')).text);await writeFile(join(dir,'receive.ts'),(await reader.read('','receive.ts')).text);await writeFile(join(dir,'.env'),'SYNTHETIC=not-a-secret');git('add','.');git('commit','-m','Fixture');
  const sourcePath=join(dir,'note.tour.json'), input=structuredClone({...tour,commit:git('rev-parse','HEAD')});
  await expect(validateProjectTour({...input,commit:'b'.repeat(40)},dir)).rejects.toThrow('No such commit');
  const missing=structuredClone(input);missing.path[0]!.at!.path='missing.ts';
  await expect(validateProjectTour(missing,dir)).rejects.toThrow('No file at this revision');
  const sensitive=structuredClone(input);sensitive.path[0]!.at={path:'.env',lines:[1,1],expect:'SYNTHETIC'};
  await expect(validateProjectTour(sensitive,dir)).rejects.toThrow('not readable non-sensitive text');
  await Bun.write(sourcePath,JSON.stringify(input));
  const store = new ArtifactStore({dataDir:join(dir,'store'),validateTour:(_project,input)=>validateProjectTour(input,dir)});
  const args={projectId:'p',sourcePath,threadId:'main',workerId:null,taskId:'T1'};
  const artifact=await store.save(args);
  expect(artifact.title).toBe(tour.title);
  expect((await Bun.file(store.filePath(artifact)).json()).base.commit).toBe(input.commit);
  expect(await Bun.file(sourcePath).json()).toEqual(input);
  input.path[1]!.arrive!.via='not there';await Bun.write(sourcePath,JSON.stringify(input));
  await expect(store.save(args)).rejects.toThrow('Tour refused: Step receive: via');
  expect((await store.list('p'))[0]?.version).toBe(1);
  await expect(store.save({...args,taskId:null})).rejects.toThrow('taskId');
 } finally {await rm(dir,{recursive:true,force:true});}
});
