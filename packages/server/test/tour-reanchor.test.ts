import { expect, test } from 'bun:test';
import { HARNESS_FEATURES, type CodeTour } from '@kemiri/protocol';
import { createSetup, TestClient } from './support.ts';
import { join } from 'node:path';
import { readFile, writeFile, unlink } from 'node:fs/promises';

function git(root: string, ...args: string[]) {
 const result = Bun.spawnSync(['git', '-c', 'user.name=Example', '-c', 'user.email=example@example.test', '-c', 'commit.gpgsign=false', ...args], {cwd: root});
 if (result.exitCode) throw new Error(result.stderr.toString());
 return result.stdout.toString().trim();
}

test('re-anchor task artifact ranges by exact text: unchanged, moved, renamed, edited, deleted, ambiguous and hidden', async () => {
 const setup = await createSetup();
 const client = await TestClient.open(setup.server);
 try {
  const root=setup.projectDir;
  git(root,'init','-b','main');
  const files = ['unchanged.ts','shift.ts','rename.ts','edit.ts','delete.ts','duplicate.ts','protected.ts'];
  for (const name of files) await writeFile(join(root,name), `// ${name}\nfunction read() {\n  const value = "original";\n  return value;\n}\n`);
  git(root,'add','.');git(root,'commit','-m','Tour source');const commit=git(root,'rev-parse','HEAD');
  const project=await setup.server.manager.store.add(root);
  const tour:CodeTour={format:'kemiri.tour/1',method:'reading',title:'Read values',summary:'Read a value in each file.',commit,path:files.map((path,i)=>({id:`step${i}`,title:path,body:'Read a value.',at:{path,lines:[2,5],expect:'function read'},...(i===0 ? {arrive:{kind:'start'}} : {})}))};
  const sourcePath=join(setup.root,'values.tour.json');await Bun.write(sourcePath, JSON.stringify(tour));
  const artifact=await setup.server.artifacts.save({projectId:project.id,sourcePath,taskId:'T1',threadId:'main',workerId:null});
  const original=await readFile(setup.server.artifacts.filePath(artifact),'utf8');
  const source=await readFile(join(root,'shift.ts'),'utf8');
  await writeFile(join(root,'shift.ts'),'// inserted\n\n'+source);
  git(root,'mv','rename.ts','renamed.ts');
  await writeFile(join(root,'edit.ts'),(await readFile(join(root,'edit.ts'),'utf8')).replace('original','edited'));
  await unlink(join(root,'delete.ts'));
  await writeFile(join(root,'duplicate.ts'),'// duplicate\n\n'+source+'\n'+source);
  git(root,'mv','protected.ts','.env');
  git(root,'add','-A');git(root,'commit','-m','Changed code');const latest=git(root,'rev-parse','HEAD');
  const index=await readFile(join(root,'.git/index'));
  await client.hello();
  const expected=[
   {stepId:'step0',status:'unchanged',location:{path:'unchanged.ts',startLine:2,endLine:5}},
   {stepId:'step1',status:'moved',location:{path:'shift.ts',startLine:4,endLine:7}},
   {stepId:'step2',status:'moved',location:{path:'renamed.ts',startLine:2,endLine:5}},
   {stepId:'step3',status:'stale',reason:'edited',location:{path:'edit.ts',startLine:2,endLine:5}},
   {stepId:'step4',status:'stale',reason:'deleted'},
   {stepId:'step5',status:'stale',reason:'ambiguous'},
   {stepId:'step6',status:'stale',reason:'unavailable'},
  ];
  for (const rootSelector of [{kind:'project'}, {kind:'revision',commit:latest}]) {
   const reply=await client.request({type:'tour.reanchor',projectId:project.id,artifactId:artifact.id,root:rootSelector});
   expect(reply).toMatchObject({type:'tour.reanchor',taskId:'T1',matches:expected});
   if(reply.type!=='tour.reanchor') throw new Error(JSON.stringify(reply));
   expect(reply.matches[4]?.location).toBeUndefined();expect(reply.matches[6]?.location).toBeUndefined();
  }
  const pinned=await client.request({type:'tour.reanchor',projectId:project.id,artifactId:`${artifact.id}~1`,root:{kind:'revision',commit}});
  expect(pinned).toMatchObject({matches:files.map((_,i)=>({stepId:`step${i}`,status:'unchanged'}))});
  expect(await readFile(join(root,'.git/index'))).toEqual(index);
  expect(await readFile(setup.server.artifacts.filePath(artifact),'utf8')).toBe(original);
  expect((await setup.server.artifacts.list(project.id))[0]?.version).toBe(1);
  expect(await client.request({type:'tour.reanchor',projectId:project.id,artifactId:'unknown',root:{kind:'project'}})).toMatchObject({type:'error'});
 } finally {client.close();await setup.cleanup();}
});
test('re-anchor feature follows the project files switch', async () => {
 const setup=await createSetup({projectFiles:false,features:[...HARNESS_FEATURES]});const client=await TestClient.open(setup.server);
 try {const hello=await client.hello();expect(hello.type==='hello' && hello.features?.includes('tour-reanchor')).toBe(false);}
 finally {client.close();await setup.cleanup();}
});
