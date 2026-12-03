/** Isolated task mascot proof: a working request with blocked parts, Needs you, and a long list. */
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux';
import { createSetup, TestClient } from '../test/support.ts';
import { openBoard, saveTask, askQuestion } from '../src/board.ts';
import { activityTracking } from '../src/task-activity.ts';
import type { BoardTaskInput } from '@kemiri/protocol';
const setup = await createSetup({ allowedOrigins: (process.env.DEMO_ORIGINS ?? 'http://localhost:5210').split(','), terminals: false });
const client = await TestClient.open(setup.server);
process.on('SIGTERM', async () => { client.close(); await setup.cleanup(); process.exit(0); });
await client.hello();
const added = await client.request({ type: 'projects.add', path: setup.projectDir });
if (added.type !== 'projects.add') throw Error('Could not create demo project');
const projectId = added.project.id;
await client.request({ type:'projects.configure', projectId, name:'Little bakery', coordinatorModel:{provider:'faux',modelId:'faux-1'}, workerModels:[{provider:'faux',modelId:'faux-1'}] });
const { runtime } = await setup.server.manager.open(projectId);
const { live, steps } = await runtime.harness.commit(async tx => {
 const board = await openBoard(tx,runtime.conversation.id);
 const now = new Date().toISOString();
 const task = (title:string,status:BoardTaskInput['status'],parent:string|null=null,blockedBy:string[]=[] )=>
  saveTask(board,{task:{title,status,parent,blockedBy,description:'Synthetic bakery task.',acceptance:null,blockedReason:null,writeScopes:[],goal:'change'},author:'coordinator',now}).after.id;
 const failed=task('Check the print shop upload','in_progress');
 activityTracking(board,failed).deployFailure={text:'The print shop upload failed twice.',since:now,refs:[],targets:[],total:1};
 board.deployFeedConfigured=true;
 const question=task('Choose the sample box supplier','in_progress');
 askQuestion(board,{threadId:'main',taskId:question,text:'Paper boxes or reusable tins?',options:['Paper boxes','Reusable tins'],now});
 const steps=task('Approve the oven repair quote','review');
 task('Review the new price labels','review');
 const request=task('Publish the spring preorder menu','in_progress');
 const working=task('Prepare the menu layout','in_progress',request);
 for(const title of ['Photograph the spring pastries','Print the menu cards','Update the shop display','Publish the new prices','Notify the kitchen']) task(title,'todo',request,[working]);
 const live=[working];
 for(let i=1;i<=18;i++) live.push(task(`Check the sample order batch ${i}`,'in_progress'));
 for(let i=1;i<=48;i++) task(`Prepare the market checklist ${i}`,'todo');
 return {live,steps};
},BACKGROUND_CONTEXT);
await runtime.board.writeReport(change=>runtime.harness.commit(change,BACKGROUND_CONTEXT),{taskId:steps,sections:{steps:'Sign the quote and send it back.'},by:{author:'coordinator',threadId:null,workerId:null}},'mascot-demo-steps');
setup.faux.setResponses(Array.from({length:live.length+3},()=>async (_request:unknown,options?:{signal?:AbortSignal})=>{
 await new Promise<void>(resolve=>options?.signal?.addEventListener('abort',()=>resolve(),{once:true}));
 return fauxAssistantMessage('Synthetic work ended.');
}));
for(const [i,taskId] of live.entries()) {
 const result=await runtime.threads.start({id:`sample-${i}`,title:i===0?'Menu layout':`Sample batch ${i}`,brief:'Synthetic held session; no tools.',model:null,thinkingLevel:null,onFinish:'record',startedBy:'main',scheduleId:null,taskId,key:`mascot-demo-${i}`});
 if(!result.ok) throw Error(result.message);
}
await Bun.write(process.env.DEMO_OUTPUT ?? '/tmp/task-mascots-demo.json',JSON.stringify({url:setup.server.url,projectId,pid:process.pid}));
console.log('Task mascot demo ready');
await new Promise(()=>{});
