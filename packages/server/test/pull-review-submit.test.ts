import { expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PullReviewService } from "../src/pull-review.ts";
import { PullReviewSubmitService, patchContainsRange } from "../src/pull-review-submit.ts";
import { syntheticRemote, links, source } from "./fixtures/pull-requests/remote.ts";
import type { PullDraftItem, PullDraftSaveRequest, PullPreviewRequest, PullSubmitRequest, PullCancelRequest } from "@kemiri/protocol";
import { createSetup, TestClient } from "./support.ts";

async function setup(afterRequest?: (query:string) => Promise<void>) {
 const fixture=await syntheticRemote();let now=Date.now();let callback:(()=>void)|undefined;
 const config=join(fixture.root,"pull-submit-fixture.json"),callsPath=join(fixture.root,"pull-submit-calls.jsonl");await writeFile(config,"{}");
 const reader=new PullReviewService({dataDir:fixture.data,links,run:fixture.run,remote:()=>fixture.remote,now:()=>now});
 const run:typeof fixture.run = async (command,args,options)=>{
  const response=await fixture.run(command,args,options);
  if(options.stdin)await afterRequest?.(JSON.parse(options.stdin).query);
  return response;
 };
 const options={dataDir:fixture.data,reader,requireProject:async(id:string)=>{if(!["project","other"].includes(id))throw Error("Unknown project");},run,now:()=>now,schedule:(fn:()=>void,delay:number)=>{expect(delay).toBe(10_000);callback=fn;return ()=>{callback=undefined;};}};
 const service=new PullReviewSubmitService(options);const review=await reader.get("project",source.ref);const target={projectId:"project",source,account:review.account,version:review.version};
 const calls=async()=>{try{return (await readFile(callsPath,"utf8")).trim().split("\n").filter(Boolean).map(line=>JSON.parse(line));}catch{return [];}};
 const mutations=async()=>(await calls()).filter(c=>c.query?.startsWith("mutation"));
 const settings=async(value:Record<string,unknown>)=>writeFile(config,JSON.stringify({...JSON.parse(await readFile(config,"utf8")),...value}));
 const advance=async()=>{now+=10_000;const fn=callback;callback=undefined;fn?.();return service.get(target);};
 const items:PullDraftItem[]=[{kind:"line",id:"line",anchor:{path:"menu.ts",side:"after",startLine:1,endLine:2,quote:"const items = ['cake'];\nconst limit = 3;"},body:"Please include bread.",suggestion:"const items = ['cake','bread'];\nconst limit = 3;"},{kind:"reply",id:"reply",threadId:"thread-open",body:"Yes, please."},{kind:"resolve",id:"resolve",threadId:"thread-open",resolved:true},{kind:"line",id:"outside",anchor:{path:"menu.ts",side:"after",startLine:3,endLine:3,quote:""},body:"Keep the newline."}];
 const save=(expectedRevision=0,chosen=items):PullDraftSaveRequest=>({type:"pull-review.save-draft",id:"save",...target,expectedRevision,items:chosen,summary:"Please address these notes.",verdict:"REQUEST_CHANGES"});
 const previewReq=(revision:number):PullPreviewRequest=>({type:"pull-review.preview",id:"preview",...target,expectedRevision:revision});
 const submitReq=(previewId:string,submissionId="submit-1"):PullSubmitRequest=>({type:"pull-review.submit",id:"submit",...target,previewId,submissionId});
 const cancelReq=(submissionId="submit-1"):PullCancelRequest=>({type:"pull-review.cancel",id:"cancel",...target,submissionId});
 return {fixture,service,options,reader,review,target,items,save,previewReq,submitReq,cancelReq,calls,mutations,settings,advance,close:async()=>{await service.stop();await fixture.close();}};
}

test("private draft, switch, exact preview and Undo send no mutations; second device cannot overwrite",async()=>{const f=await setup();try{
 expect((await f.service.get(f.target)).posting).toBe(false);const saved=await f.service.save(f.save());expect(saved.draft.items).toEqual(f.items);expect(saved.draft.revision).toBe(1);expect(await f.mutations()).toEqual([]);
 await expect(f.service.save(f.save())).rejects.toThrow("another device");await expect(f.service.preview(f.previewReq(1))).rejects.toThrow("posting reviews to GitHub is off".replace(/^p/,"P"));
 expect(await f.service.posting("project",true)).toBe(true);expect(await f.service.posting("other")).toBe(false);
 const preview=await f.service.preview(f.previewReq(1));expect(preview.account).toBe("sample-account");expect(preview.verdict).toBe("REQUEST_CHANGES");expect(preview.items[0]?.body).toBe("Please include bread.\n\n```suggestion\nconst items = ['cake','bread'];\nconst limit = 3;\n```");expect(preview.items[1]?.location).toBe("menu.ts · after 1 · Should this include traces?");expect(preview.items[2]?.location).toBe(preview.items[1]?.location);expect(preview.items[3]?.notice).toContain("Outside GitHub");expect(preview.summary).toContain("Keep the newline.");expect(await f.mutations()).toEqual([]);
 const held=await f.service.submit(f.submitReq(preview.id),"fixture-device",()=>true);expect(held.submission?.state).toBe("holding");expect(await f.mutations()).toEqual([]);await expect(f.service.save(f.save(1))).rejects.toThrow("submission is in progress");
 const undone=await f.service.cancel(f.cancelReq());expect(undone.submission?.state).toBe("cancelled");expect(undone.draft.items).toEqual(f.items);await f.advance();expect(await f.mutations()).toEqual([]);
 }finally{await f.close();}});

test("one exact-head review publishes pending line suggestions and replies, then resolves, with idempotent receipt",async()=>{const f=await setup();try{
 await f.service.posting("project",true);await f.service.save(f.save());const preview=await f.service.preview(f.previewReq(1));const request=f.submitReq(preview.id);await f.service.submit(request,"fixture-device",()=>true);await f.service.submit(request,"fixture-device",()=>true);expect(await f.mutations()).toEqual([]);
 const posted=await f.advance();expect(posted.submission?.state).toBe("posted");expect(posted.draft.items).toEqual([]);expect(posted.submission?.url).toContain("#pullrequestreview");
 const calls=await f.calls();expect(calls.filter(c=>c.kind==="rest")).toEqual([{kind:"rest",args:["api","--method","GET","repos/example-org/bakery/pulls/42/files?per_page=100","--paginate","--slurp"]}]);
 const mutations=await f.mutations();expect(mutations.map(c=>c.variables)).toEqual([
 {input:{pullRequestId:"PR_sample",commitOID:f.review.version.head,threads:[{path:"menu.ts",line:2,side:"RIGHT",body:preview.items[0]!.body,startLine:1,startSide:"RIGHT"}]}},
 {input:{pullRequestReviewId:"review-sample",inReplyTo:"comment-1",body:"Yes, please."}},
 {input:{pullRequestReviewId:"review-sample",event:"REQUEST_CHANGES",body:preview.summary}},
 {input:{threadId:"thread-open"}}
 ]);expect(mutations.map(c=>c.query.match(/\{ (\w+)\(input:/)[1])).toEqual(["addPullRequestReview","addPullRequestReviewComment","submitPullRequestReview","resolveReviewThread"]);
 await f.service.submit(request,"fixture-device",()=>true);expect(await f.mutations()).toHaveLength(4);
 expect((await f.reader.get("project",source.ref)).reviewed?.head).toBe(f.review.version.head);
 }finally{await f.close();}});

for(const failure of ["head","posting","account","device"] as const)test(`hold rechecks ${failure} before any GitHub mutation`,async()=>{const f=await setup();try{
 await f.service.posting("project",true);await f.service.save(f.save());const preview=await f.service.preview(f.previewReq(1));let authorized=true;await f.service.submit(f.submitReq(preview.id),"fixture-device",()=>authorized);
 if(failure==="head")await f.settings({headOverride:"a".repeat(40)});if(failure==="posting")await f.service.posting("project",false);if(failure==="account")await writeFile(join(f.fixture.root,"pull-fixture.json"),JSON.stringify({account:"different-account"}));if(failure==="device")authorized=false;
 const final=await f.advance().catch(()=>undefined);if(failure!=="account")expect(final?.submission?.state).toBe("not-posted");expect(await f.mutations()).toEqual([]);
 }finally{await f.close();}});

test("preparation failure deletes only its pending review; uncertain publish is recovered by read, never duplicate",async()=>{const f=await setup();try{
 await f.service.posting("project",true);await f.service.save(f.save());let preview=await f.service.preview(f.previewReq(1));await f.settings({failAt:"reply"});await f.service.submit(f.submitReq(preview.id),"fixture-device",()=>true);const failed=await f.advance();expect(failed.submission?.state).toBe("not-posted");expect(failed.draft.items).toEqual(f.items);expect((await f.mutations()).map(c=>c.variables)).toEqual([{input:{pullRequestId:"PR_sample",commitOID:f.review.version.head,threads:[{path:"menu.ts",line:2,side:"RIGHT",body:preview.items[0]!.body,startLine:1,startSide:"RIGHT"}]}},{input:{pullRequestReviewId:"review-sample",inReplyTo:"comment-1",body:"Yes, please."}},{input:{pullRequestReviewId:"review-sample"}}]);
 await f.settings({failAt:"publish-response"});preview=await f.service.preview(f.previewReq(1));await f.service.submit(f.submitReq(preview.id,"submit-2"),"fixture-device",()=>true);await f.advance();const recovered=await f.service.get(f.target);expect(recovered.submission?.state).toBe("posted");expect(recovered.draft.items).toEqual([f.items[2]]);expect((await f.mutations()).filter(c=>c.query.includes("submitPullRequestReview(input:")).length).toBe(1);
 }finally{await f.close();}});

test("a restart while holding never posts; new preview required",async()=>{const f=await setup();try{await f.service.posting("project",true);await f.service.save(f.save());const preview=await f.service.preview(f.previewReq(1));await f.service.submit(f.submitReq(preview.id),"fixture-device",()=>true);await f.service.stop();const restarted=new PullReviewSubmitService(f.options);try{const state=await restarted.get(f.target);expect(state.submission?.state).toBe("not-posted");expect(state.draft.items).toEqual(f.items);await expect(restarted.submit(f.submitReq(preview.id,"new-attempt"),"fixture-device",()=>true)).rejects.toThrow("preview is stale");expect(await f.mutations()).toEqual([]);}finally{await restarted.stop();}}finally{await f.close();}});

test("line ranges must be present in one GitHub hunk",()=>{const patch="@@ -1,2 +1,2 @@\n-a\n+b\n c\n@@ -5,1 +5,1 @@\n-d\n+e";expect(patchContainsRange(patch,"after",1,2)).toBe(true);expect(patchContainsRange(patch,"before",1,5)).toBe(false);expect(patchContainsRange(patch,"after",3,3)).toBe(false);});

test("legacy clients cannot change project posting setting",async()=>{const f=await syntheticRemote();try{const setup=await createSetup({githubReviews:{run:f.run,remote:()=>f.remote}});const old=await TestClient.open(setup.server);await old.hello();const modern=await TestClient.open(setup.server);await modern.request({type:"hello",protocolVersion:1,client:{name:"fixture",features:["pull-requests","pull-diffs","pull-review-submit"]}});const added=await modern.request({type:"projects.add",path:setup.projectDir});if(added.type!=="projects.add")throw Error("No project");const projectId=added.project.id;expect((await old.request({type:"pull-review.posting",projectId,enabled:true})).type).toBe("error");expect(await modern.request({type:"pull-review.posting",projectId})).toMatchObject({type:"pull-review.posting",enabled:false});expect(await modern.request({type:"pull-review.posting",projectId,enabled:true})).toMatchObject({type:"pull-review.posting",enabled:true});old.close();modern.close();}finally{await f.close();}});

for(const verdict of ["COMMENT","APPROVE"] as const)test(`${verdict} uses one exact verdict publish and an unresolved thread choice`,async()=>{const f=await setup();try{await f.service.posting("project",true);await f.service.save({...f.save(0,[{kind:"resolve",id:"unresolve",threadId:"thread-old",resolved:false}]),verdict,summary:"Review summary"});const preview=await f.service.preview(f.previewReq(1));await f.service.submit(f.submitReq(preview.id),"fixture-device",()=>true);const posted=await f.advance();expect(posted.submission?.state).toBe("posted");const mutations=await f.mutations();expect(mutations.map(c=>c.variables)).toEqual([{input:{pullRequestId:"PR_sample",commitOID:f.review.version.head,threads:[]}},{input:{pullRequestReviewId:"review-sample",event:verdict,body:"Review summary"}},{input:{threadId:"thread-old"}}]);expect(mutations[2].query).toContain("unresolveReviewThread(input:");}finally{await f.close();}});

for (const failAt of ["add", "add-response"]) test(`lost ${failAt} recovers an editable draft after restart without mutating GitHub`, async () => {
 const f=await setup();
 const restarted=new PullReviewSubmitService(f.options);
 try {
  await f.service.posting("project",true);
  await f.service.save(f.save());
  const preview=await f.service.preview(f.previewReq(1));
  await f.settings({failAt});
  await f.service.submit(f.submitReq(preview.id),"fixture-device",()=>true);
  await f.advance();
  await f.service.stop();
  const recovered=await restarted.get(f.target);
  expect(recovered.draft.items).toEqual(f.items);
  if(failAt==="add-response") {
   expect(recovered.submission?.state).toBe("uncertain");
   expect(recovered.submission?.message).toContain("pending review");
   // The reviewer discards the pending review on GitHub, not through an unconfirmed ID.
   await f.settings({pending:false});
  }
  expect((await restarted.get(f.target)).submission?.state).toBe("not-posted");
  await expect(restarted.submit(f.submitReq(preview.id,"retry"),"fixture-device",()=>true)).rejects.toThrow("preview is stale");
  expect((await restarted.save(f.save(1))).draft.revision).toBe(2);
  await restarted.preview(f.previewReq(2));
  expect(await f.mutations()).toHaveLength(1);
 } finally { await restarted.stop(); await f.close(); }
});

for(const change of ["device","posting","account"]) test(`thread mutations stop when ${change} changes between resolutions`, async () => {
 let authorized=true;
 const f=await setup(async query=>{
  if(!query.includes(" resolveReviewThread(input:"))return;
  if(change==="device")authorized=false;
  if(change==="posting")await f.service.posting("project",false);
  if(change==="account")await writeFile(join(f.fixture.root,"pull-fixture.json"),JSON.stringify({account:"other-account"}));
 });
 try {
  const remaining={kind:"resolve",id:"unresolve",threadId:"thread-old",resolved:false} as const;
  await f.service.posting("project",true);
  await f.service.save(f.save(0,[f.items[2]!,remaining]));
  const preview=await f.service.preview(f.previewReq(1));
  await f.service.submit(f.submitReq(preview.id),"fixture-device",()=>authorized);
  const final=await f.advance();
  expect((await f.mutations()).map(c=>c.variables.input.threadId).filter(Boolean)).toEqual(["thread-open"]);
  expect(final.submission).toMatchObject({state:"posted",failedResolves:[remaining.id]});
  expect(final.draft.items).toEqual([remaining]);
 } finally { await f.close(); }
});
