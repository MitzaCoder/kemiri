/** Isolated overview + popup proof for both clients. POST /question on the loopback control URL. */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux';
import { createSetup, TestClient } from '../test/support.ts';
import { openBoard, saveTask, askQuestion, BoardDoc } from '../src/board.ts';
import type { BoardTaskInput } from '@kemiri/protocol';

const setup = await createSetup({ terminals:false, allowedOrigins:(process.env.DEMO_ORIGINS ?? 'http://localhost:5210').split(',') });
const client = await TestClient.open(setup.server);
await client.hello();
const model = {provider:'faux',modelId:'faux-1'};
async function addProject(path: string, name: string) {
 const added = await client.request({type:'projects.add',path});
 if (added.type !== 'projects.add') throw Error('Could not create synthetic project');
 const projectId = added.project.id;
 await client.request({type:'projects.configure',projectId,name,coordinatorModel:model,workerModels:[model]});
 return {projectId,runtime:(await setup.server.manager.open(projectId)).runtime};
}
const bakery = await addProject(setup.projectDir,'Little bakery');
const apiPath = join(setup.root,'recipe-api'); await mkdir(apiPath);
const recipe = await addProject(apiPath,'Recipe API');
const working = await bakery.runtime.harness.commit(async tx => {
 const board = await openBoard(tx,bakery.runtime.conversation.id);
 const now = new Date().toISOString();
 const task = (title:string,status:BoardTaskInput['status'],parent:string|null=null) => saveTask(board,{task:{title,status,parent,description:'Synthetic bakery task.',acceptance:null,blockedBy:[],blockedReason:null,writeScopes:[],goal:'change'},author:'coordinator',now}).after.id;
 const question = task('Choose the sample box supplier','in_progress');
 askQuestion(board,{threadId:'main',taskId:question,text:'Paper boxes or reusable tins?',options:['Paper boxes','Reusable tins'],now});
 task('Review the new price labels','review');
 const request = task('Publish the spring preorder menu','in_progress');
 const part = task('Prepare the menu layout','in_progress',request);
 task('Photograph the spring pastries','todo',request);
 task('Renew the market permit','todo');
 return part;
},BACKGROUND_CONTEXT);
setup.faux.setResponses([async (_request:unknown,options?:{signal?:AbortSignal})=>{ await new Promise<void>(resolve=>options?.signal?.addEventListener('abort',()=>resolve(),{once:true})); return fauxAssistantMessage('Synthetic work ended.'); },...Array.from({length:20},()=>()=>fauxAssistantMessage('The answer is recorded.'))]);
const started = await bakery.runtime.threads.start({id:'menu-layout',title:'Menu layout',brief:'Synthetic held session; no tools.',model:null,thinkingLevel:null,onFinish:'record',startedBy:'main',scheduleId:null,taskId:working,key:'overview-demo-work'});
if (!started.ok) throw Error(started.message);
const control = Bun.serve({hostname:'127.0.0.1',port:0,async fetch(request) {
 if (request.method !== 'POST' || new URL(request.url).pathname !== '/question') return new Response(null,{status:404});
 const question = await recipe.runtime.harness.commit(async tx => {
  const doc = await tx.doc(BoardDoc,recipe.runtime.conversation.id);
  return askQuestion(doc,{threadId:'main',taskId:null,text:'Which units should the recipe import use?',options:['Grams','Cups'],now:new Date().toISOString()});
 },BACKGROUND_CONTEXT);
 recipe.runtime.board.noticeQuestion(question);
 return Response.json({id:question.id});
}});
await Bun.write(process.env.DEMO_OUTPUT ?? '/tmp/overview-mascots-demo.json',JSON.stringify({url:setup.server.url,projectId:bakery.projectId,control:control.url.origin,pid:process.pid}));
console.log('Overview mascot demo ready');
process.on('SIGTERM',async()=>{control.stop(true);client.close();await setup.cleanup();process.exit(0)});
await new Promise(()=>{});
