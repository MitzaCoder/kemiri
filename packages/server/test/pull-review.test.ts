import { expect, test } from "bun:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { mkdtemp, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PullReviewService, placePullThread, quoteAtHunk } from "../src/pull-review.ts";
import { runHostCommand } from "../src/host-commands.ts";
import { createSetup, TestClient } from "./support.ts";
import { LEGACY_HARNESS_FEATURES, type PullReviewThread } from "@kemiri/protocol";

const fixture = join(import.meta.dir, "fixtures", "pull-requests", "gh");
async function syntheticRemote() {
	const root = await mkdtemp(join(tmpdir(), "pull-review-fixture-"));
	const work = join(root, "work"), remote = join(root, "remote.git"), data = join(root, "data");
	await mkdir(work);
	const git = (...args: string[]) => {
		const result = Bun.spawnSync(["git", ...args], { cwd: work, env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Sample author", GIT_AUTHOR_EMAIL: "sample@example.test", GIT_COMMITTER_NAME: "Sample author", GIT_COMMITTER_EMAIL: "sample@example.test" } });
		if (result.exitCode !== 0) throw new Error(`Synthetic Git failed: ${args[0]} ${result.stderr.toString()}`);
		return result.stdout.toString().trim();
	};
	const commit = async (files: Record<string,string>, title: string) => { for (const [path,text] of Object.entries(files)) await writeFile(join(work,path),text); git("add","."); git("commit","-m",title); return git("rev-parse","HEAD"); };
	git("init","-b","main");
	const base = await commit({ "menu.ts": "const items = [];\nconst limit = 3;\n", "base.txt": "original\n" }, "Base");
	git("checkout","-b","feature");
	const head = await commit({ "menu.ts": "const items = ['cake'];\nconst limit = 3;\n", "notes.txt": "Read the menu\n" }, "Add allergen filter");
	git("init","--bare",remote); git("push",remote,"main","feature");
	async function detail(base: string, head: string) {
		await writeFile(join(root,"pull-review.json"),JSON.stringify({ number:42,title:"Add allergen filter",bodyText:"Guests can filter their menu.",author:{login:"sample-reviewer"},state:"OPEN",reviewDecision:"REVIEW_REQUIRED",mergeable:"MERGEABLE",baseRefName:"main",headRefName:"feature",baseRefOid:base,headRefOid:head,
			commits:{nodes:[{commit:{statusCheckRollup:{contexts:{nodes:[{__typename:"CheckRun",name:"Unit tests",status:"COMPLETED",conclusion:"SUCCESS",detailsUrl:"https://example.test/check"}]}}}}]},
			reviewThreads:{pageInfo:{hasNextPage:false},nodes:[{id:"thread-open",path:"menu.ts",line:1,originalLine:1,diffSide:"RIGHT",isOutdated:false,isResolved:false,comments:{nodes:[{id:"comment-1",bodyText:"Should this include traces?",author:{login:"sample-reviewer"},createdAt:"2026-11-08T09:00:00Z",url:"https://github.com/example-org/bakery/pull/42",diffHunk:"@@ -1,2 +1,2 @@\n-const items = [];\n+const items = ['cake'];\n const limit = 3;"},{id:"reply-1",bodyText:"Yes, next revision.",author:{login:"sample-author"},createdAt:"2026-11-08T10:00:00Z",url:"https://github.com/example-org/bakery/pull/42"}]}},{id:"thread-old",path:"menu.ts",line:null,originalLine:2,diffSide:"RIGHT",isOutdated:true,isResolved:true,comments:{nodes:[{id:"comment-2",bodyText:"Keep the limit.",author:{login:"sample-reviewer"},createdAt:"2026-11-08T09:00:00Z",url:"https://github.com/example-org/bakery/pull/42",diffHunk:"@@ -1,2 +1,2 @@\n-const items = [];\n+const items = ['cake'];\n const limit = 3;"}]}}]}}));
	}
	await detail(base,head);
	const run: typeof runHostCommand = (command,args,options) => { expect(command).toBe("gh");expect(options.timeoutMs).toBeGreaterThan(0);return runHostCommand(fixture,args,{...options,cwd:root}); };
	return { root, work, remote, data, base, head, git, commit, detail, run, close:()=>rm(root,{recursive:true,force:true}) };
}
const links = async () => ({ jiraSite:null, jiraProjects:[], githubRepos:["example-org/bakery"] });
const source = {kind:"pull" as const,ref:"https://github.com/example-org/bakery/pull/42"};

test("private Git copy reads tracked files, pins reviewed commits, and excludes rebase-only changes", async () => {
	const fixture = await syntheticRemote(); let now = Date.now();
	try {
		let review = new PullReviewService({dataDir:fixture.data,links,run:fixture.run,remote:()=>fixture.remote,now:()=>now});
		const first = await review.get("project", "#42");
		expect(first.account).toBe("sample-account");expect(first.version).toMatchObject({head:fixture.head,base:fixture.base});
		expect(first.files.map(file=>file.path)).toEqual(["menu.ts","notes.txt"]);expect(first.checks[0]).toMatchObject({name:"Unit tests",state:"SUCCESS"});
		const file = await review.file({type:"pull-review.file",id:"file",projectId:"project",source,account:first.account,version:first.version,mode:"all",path:"menu.ts"});
		expect(file.before?.text).toContain("const items = []");expect(file.after?.text).toContain("cake");expect(file.threads.map(thread=>thread.line)).toEqual([1,2]);expect(file.threads[0]?.thread.comments).toHaveLength(2);
		const note=first.files.find(file=>file.path==="notes.txt")!;
		const menu=first.files.find(file=>file.path==="menu.ts")!;
		await review.setViewed({type:"pull-review.viewed",id:"view-menu",projectId:"project",source,account:first.account,version:first.version,path:menu.path,contentHash:menu.contentHash!,viewed:true});
		await review.setViewed({type:"pull-review.viewed",id:"view",projectId:"project",source,account:first.account,version:first.version,path:note.path,contentHash:note.contentHash!,viewed:true});
		await review.remember({type:"pull-review.remember",id:"remember",projectId:"project",source,account:first.account,version:first.version});
		fixture.git("checkout","main"); const nextBase=await fixture.commit({"base.txt":"new base only\n"},"Base update");
		fixture.git("checkout","feature"); fixture.git("reset","--hard",nextBase); const nextHead=await fixture.commit({"menu.ts":"const items = ['cake','bread'];\nconst limit = 3;\n","notes.txt":"Read the menu\n"},"Rebased menu");
		fixture.git("push","--force",fixture.remote,"main","feature");await fixture.detail(nextBase,nextHead);now+=30_001;
		review = new PullReviewService({dataDir:fixture.data,links,run:fixture.run,remote:()=>fixture.remote,now:()=>now});
		const current=await review.get("project",source.ref);expect(current.reviewed?.head).toBe(fixture.head);expect(current.sinceMode).toBe("replayed");expect(current.sinceFiles?.map(file=>file.path)).toEqual(["menu.ts"]);
		expect(current.viewed).toContainEqual({path:note.path,contentHash:note.contentHash!});expect(current.files.find(file=>file.path===note.path)?.contentHash).toBe(note.contentHash);
		expect(current.files.find(file=>file.path===menu.path)?.contentHash).not.toBe(menu.contentHash);
		expect(current.viewed.some(mark=>mark.path===menu.path)).toBe(false);
		const since=await review.file({type:"pull-review.file",id:"since",projectId:"project",source,account:current.account,version:current.version,mode:"since",path:"menu.ts"});expect(since.before?.text).toContain("['cake']");expect(since.after?.text).toContain("bread");
		await expect(review.file({type:"pull-review.file",id:"bad",projectId:"project",source,account:current.account,version:first.version,mode:"all",path:"menu.ts"})).rejects.toThrow("version changed");
		await expect(review.get("project","https://github.com/example-org/other/pull/42")).rejects.toThrow("without this project");
		// An appended commit compares the two heads directly.
		await review.remember({type:"pull-review.remember",id:"remember-next",projectId:"project",source,account:current.account,version:current.version});
		const appended = await fixture.commit({"notes.txt":"Read the new menu\n"},"Append note");fixture.git("push",fixture.remote,"feature");await fixture.detail(nextBase,appended);now+=30_001;
		const appendReview=await review.get("project",source.ref);expect(appendReview.sinceMode).toBe("range");expect(appendReview.sinceFiles?.map(file=>file.path)).toEqual(["notes.txt"]);
		// Both the author and the new base edit the same line. Preserve the earlier file, not conflict markers.
		fixture.git("checkout","main");const conflictingBase=await fixture.commit({"menu.ts":"const items = ['tea'];\nconst limit = 3;\n"},"Conflicting base");
		fixture.git("checkout","feature");fixture.git("reset","--hard",conflictingBase);const conflictingHead=await fixture.commit({"menu.ts":"const items = ['cake','bread','tea'];\nconst limit = 3;\n","notes.txt":"Read the new menu\n"},"Resolve conflict");
		fixture.git("push","--force",fixture.remote,"main","feature");await fixture.detail(conflictingBase,conflictingHead);now+=30_001;
		const conflict=await review.get("project",source.ref);expect(conflict.sinceMode).toBe("conflicts");expect(conflict.sinceFiles?.find(row=>row.path==="menu.ts")?.replayConflict).toBe(true);
		const conflictFile=await review.file({type:"pull-review.file",id:"conflict",projectId:"project",source,account:conflict.account,version:conflict.version,mode:"since",path:"menu.ts"});expect(conflictFile.before?.text).toContain("['cake','bread']");expect(conflictFile.after?.text).toContain("'tea'");expect(conflictFile.before?.text).not.toContain("<<<<<<<");
		expect(fixture.git("status","--porcelain")).toBe("");
	} finally { await fixture.close(); }
});

test("outdated threads relocate only on an unambiguous original line",()=>{
	const thread:PullReviewThread={id:"t",path:"menu.ts",side:"before",line:null,originalLine:4,quote:"same",outdated:true,resolved:true,comments:[],truncated:false};
	expect(quoteAtHunk("@@ -4,2 +4,1 @@\n-same\n next","before",4)).toBe("same");
	expect(placePullThread(thread,"same\nnext",false).line).toBe(1);expect(placePullThread(thread,"same\nsame",false).line).toBeNull();expect(placePullThread(thread,"changed",false).line).toBeNull();
});

test("only negotiated pull-diffs clients can open a private review",async()=>{
	const fixture=await syntheticRemote();
	try {
		expect(LEGACY_HARNESS_FEATURES).not.toContain("pull-diffs");const setup=await createSetup({githubReviews:{run:fixture.run,remote:()=>fixture.remote}});
		const old=await TestClient.open(setup.server);await old.hello();const client=await TestClient.open(setup.server);await client.request({type:"hello",protocolVersion:1,client:{name:"fixture",features:["pull-requests","pull-diffs"]}});
		const added=await client.request({type:"projects.add",path:setup.projectDir});if(added.type!=="projects.add")throw Error("No project");const projectId=added.project.id;
		await client.request({type:"projects.configure",projectId,links:await links()});
		expect((await old.request({type:"pull-review.get",projectId,source})).type).toBe("error");const response=await client.request({type:"pull-review.get",projectId,source});expect(response.type).toBe("pull-review.get");client.close();old.close();
	} finally {await fixture.close();}
});


test("explicit pre-read uses the first worker model, verifies quotes and keeps dispositions private", async () => {
 const fixture = await syntheticRemote(); let now = Date.now();
 try {
  const setup = await createSetup({ githubReviews: { run:fixture.run, remote:()=>fixture.remote }, now:()=>now });
  const client = await TestClient.open(setup.server);
  await client.request({type:"hello",protocolVersion:1,client:{name:"fixture",features:["pull-requests","pull-diffs","pull-review-notes"]}});
  const added = await client.request({type:"projects.add",path:setup.projectDir}); if(added.type!=="projects.add") throw Error("No project");
  const projectId = added.project.id;
  await client.request({type:"projects.configure",projectId,links:await links(),workerModels:[{provider:"faux",modelId:"faux-1"}]});
  const opened = await client.request({type:"pull-review.get",projectId,source}); if(opened.type!=="pull-review.get") throw Error("No review");
  const target = {type:"pull-review.notes" as const, projectId,source,account:opened.review.account,version:opened.review.version};
  const get = async () => { const reply=await client.request({...target,action:"get"}); if(reply.type!=="pull-review.notes") throw Error(JSON.stringify(reply)); return reply; };
  expect((await get()).read).toBeNull(); expect(setup.faux.state.callCount).toBe(0);
  const report = {summary:"Adds a menu item.",risks:[{path:"menu.ts",reason:"Check item behavior."}],notes:[{path:"menu.ts",side:"after",line:1,quote:"const items = ['cake'];",comment:"Add a test for the new item."},{path:"menu.ts",side:"after",line:2,quote:"const limit = 3;",comment:"Confirm the limit applies."}]};
  setup.faux.setResponses([(context) => {
   expect(context.messages.find(message=>message.role==="system")?.toolsAdded?.map(tool=>tool.name)).toEqual(["read_changed_file"]);
   return fauxAssistantMessage([fauxToolCall("read_changed_file",{path:"menu.ts"}),fauxToolCall("read_changed_file",{path:"../outside"}),fauxToolCall("write",{path:"menu.ts",content:"changed"})],{stopReason:"toolUse"});
  }, (context) => {
   const reads = context.messages.filter(message=>message.role==="toolResult");
   expect(reads).toHaveLength(3);expect(reads.map(message=>message.isError)).toEqual([false,true,true]);
   return fauxAssistantMessage(JSON.stringify(report));
  }]);
  const start = await client.request({...target,action:"start"});expect(start).toMatchObject({type:"pull-review.notes",read:{status:"running"}});
  await client.request({...target,action:"start"});
  let ready=await get();for(let i=0;i<100 && ready.read?.status==="running";i++){await Bun.sleep(20);ready=await get();}
  expect(ready.read).toMatchObject({status:"ready",summary:report.summary,risks:report.risks});expect(setup.faux.state.callCount).toBe(2);
  const notes=ready.read!.notes;expect(notes).toHaveLength(2);
  await client.request({...target,action:"accept",noteId:notes[0]!.id});await client.request({...target,action:"dismiss",noteId:notes[1]!.id});
  expect((await get()).read?.notes.map(note=>note.status)).toEqual(["accepted","dismissed"]);
  fixture.git("checkout","feature");const head=await fixture.commit({"menu.ts":"const items = ['bread'];\nconst limit = 3;\n"},"New push");fixture.git("push",fixture.remote,"feature");await fixture.detail(fixture.base,head);now+=30_001;
  expect((await get()).stale).toBe(true);expect((await client.request({...target,action:"accept",noteId:notes[0]!.id})).type).toBe("error");
  const refreshed=await client.request({type:"pull-review.get",projectId,source});if(refreshed.type!=="pull-review.get")throw Error("No refresh");
  setup.faux.setResponses([fauxAssistantMessage([fauxToolCall("read_changed_file",{path:"menu.ts"})],{stopReason:"toolUse"}),fauxAssistantMessage(JSON.stringify(report))]);
  await client.request({...target,version:refreshed.review.version,action:"start"});
  let failed=await get();for(let i=0;i<100 && failed.read?.status==="running";i++){await Bun.sleep(20);failed=await get();}
  expect(failed.read).toMatchObject({status:"failed",notes:[]});
  expect(fixture.git("status","--porcelain")).toBe("");client.close();
 } finally { await fixture.close(); }
});
