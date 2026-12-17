import { expect, test } from "bun:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { mkdtemp, mkdir, rm, stat, writeFile, readFile, readdir, rename } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PullReviewService, placePullThread, quoteAtHunk } from "../src/pull-review.ts";
import { runHostCommand } from "../src/host-commands.ts";
import { createSetup, TestClient } from "./support.ts";
import { LEGACY_HARNESS_FEATURES, type PullReviewThread } from "@kemiri/protocol";

import { syntheticRemote, links, source } from "./fixtures/pull-requests/remote.ts";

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

test("a failed private fetch returns a clear error and can be retried", async () => {
	const fixture = await syntheticRemote();
	try {
		let remote = join(fixture.root, "missing.git"), metadataTimesOut = false;
		const review = new PullReviewService({ dataDir: fixture.data, links, remote: () => remote, run: async (command, args, options) => metadataTimesOut
			? { exitCode: null, stdout: "", stderr: "", missing: false }
			: fixture.run(command, args, options) });
		await expect(review.get("project", source.ref)).rejects.toThrow("Could not fetch the private Git copy");
		remote = fixture.remote;
		expect((await review.get("project", source.ref)).version.head).toBe(fixture.head);
		metadataTimesOut = true;
		expect((await review.get("project", source.ref, "refresh")).error).toContain("last read version");
		metadataTimesOut = false;
		// Background lookups respect the failed-read cooldown; an explicit retry does not.
		expect((await review.get("project", source.ref)).error).not.toBeNull();
		expect((await review.get("project", source.ref, "retry-error")).error).toBeNull();
	} finally { await fixture.close(); }
});

test("private fetch and repair work without newer Git fetch flags", async () => {
	const fixture = await syntheticRemote();
	const path = process.env.PATH!;
	try {
		// Run real Git but reject newer flags, including --refetch (unavailable on Git 2.34).
		const git = Bun.which("git")!;
		await writeFile(join(fixture.root, "git"), `#!/bin/sh
for arg do
 case "$arg" in --refetch|--no-write-fetch-head) exit 129;; esac
done
exec "${git}" "$@"
`, { mode: 0o700 });
		process.env.PATH = `${fixture.root}:${path}`;
		const clone = join(fixture.root, "clone");
		fixture.git("clone", "--no-local", "--single-branch", "--branch", "main", fixture.remote, clone);
		const review = new PullReviewService({dataDir:fixture.data,links,run:fixture.run,remote:()=>fixture.remote,projectPath:async()=>clone});
		const first = await review.get("project", source.ref);
		await rm(clone, { recursive: true });
		const file = await review.file({ type:"pull-review.file", id:"file", projectId:"project", source, account:first.account, version:first.version, mode:"all", path:"menu.ts" });
		expect(file.before?.text).toContain("const items = []");
		expect(file.after?.text).toContain("cake");
	} finally { process.env.PATH = path; await fixture.close(); }
});

function privateGitDir(data: string) {
	return join(data, "pull-reviews", createHash("sha256").update("example-org/bakery").digest("hex"));
}

async function privateObjects(fixture: Awaited<ReturnType<typeof syntheticRemote>>) {
	const packDir = join(privateGitDir(fixture.data), "objects", "pack");
	const packed = (await readdir(packDir)).filter(name => name.endsWith(".idx")).flatMap(name => fixture.git("verify-pack", "-v", join(packDir, name)).split("\n").map(line => line.split(" ")[0]!));
	const objectDir = join(privateGitDir(fixture.data), "objects");
	const loose = (await Promise.all((await readdir(objectDir)).filter(name => /^[0-9a-f]{2}$/.test(name)).map(async prefix => (await readdir(join(objectDir, prefix))).map(suffix => prefix + suffix)))).flat();
	return [...packed, ...loose];
}

for (const layout of ["git", "worktree", "jj"] as const) test(`review borrows local ${layout} objects without modifying the project and recovers after pruning`, async () => {
	const fixture = await syntheticRemote();
	try {
		const clone = join(fixture.root, "clone");
		fixture.git("clone", "--no-local", "--single-branch", "--branch", "main", fixture.remote, clone);
		let project = clone, store = join(clone, ".git");
		if (layout === "worktree") {
			project = join(fixture.root, "worktree");
			fixture.git("-C", clone, "worktree", "add", "--detach", project);
		} else if (layout === "jj") {
			// A non-colocated Git-backed jj repository uses an internal bare Git store.
			store = join(clone, ".jj", "repo", "store", "git");
			await mkdir(join(clone, ".jj", "repo", "store"), { recursive: true });
			await rename(join(clone, ".git"), store);
			fixture.git("--git-dir", store, "config", "core.bare", "true");
		}
		const local = (...args: string[]) => fixture.git("--git-dir", store, ...args);
		const refs = local("show-ref"), counts = local("count-objects", "-v"), config = await readFile(join(store, "config"), "utf8");
		const review = new PullReviewService({ dataDir: fixture.data, links, run: fixture.run, remote: () => fixture.remote, projectPath: async () => project });
		const first = await review.get("project", source.ref);
		const privateDir = privateGitDir(fixture.data), alternate = join(privateDir, "objects", "info", "alternates");
		expect(await readFile(alternate, "utf8")).toBe(join(store, "objects") + "\n");
		const objects = await privateObjects(fixture);
		expect(objects.includes(fixture.head)).toBe(true);
		expect(objects.includes(fixture.base)).toBe(false);
		expect(local("show-ref")).toBe(refs);
		expect(local("count-objects", "-v")).toBe(counts);
		expect(await readFile(join(store, "config"), "utf8")).toBe(config);
		await review.remember({ type: "pull-review.remember", id: "remember", projectId: "project", source, account: first.account, version: first.version });
		// Simulate the old objects becoming unavailable after the local clone is removed or pruned.
		await rm(join(store, "objects"), { recursive: true });
		await mkdir(join(store, "objects"));
		const file = await review.file({ type: "pull-review.file", id: "file", projectId: "project", source, account: first.account, version: first.version, mode: "all", path: "menu.ts" });
		expect(file.before?.text).toContain("const items = []");
		expect(file.after?.text).toContain("cake");
		await expect(stat(alternate)).rejects.toThrow();
		const refreshed = await review.get("project", source.ref, "refresh");
		expect(refreshed.error).toBeNull();
		expect(refreshed.reviewed?.head).toBe(first.version.head);
	} finally { await fixture.close(); }
});

test("a project without a matching clone initially fetches only commits and trees plus changed blobs", async () => {
	const fixture = await syntheticRemote();
	try {
		const unrelated = join(fixture.root, "unrelated");
		fixture.git("init", unrelated);
		fixture.git("-C", unrelated, "remote", "add", "origin", "https://github.com/example-org/unrelated.git");
		const review = new PullReviewService({ dataDir: fixture.data, links, run: fixture.run, remote: () => fixture.remote, projectPath: async () => unrelated });
		const first = await review.get("project", source.ref);
		const unread = fixture.git("rev-parse", `${fixture.head}:unread.txt`);
		expect((await privateObjects(fixture)).includes(unread)).toBe(false);
		await expect(stat(join(privateGitDir(fixture.data), "objects", "info", "alternates"))).rejects.toThrow();
		const result = await review.followUpFile({ projectId: "project", source, account: first.account, version: first.version }, "unread.txt");
		expect(result).toMatchObject({ text: "An unchanged blob not needed by the diff.\n" });
		expect((await privateObjects(fixture)).includes(unread)).toBe(true);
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


test("explicit pre-read, ask and follow-up use restricted model reads and keep drafts private", async () => {
 const fixture = await syntheticRemote(); let now = Date.now();
 try {
  await writeFile(join(fixture.root,"pull-fixture.json"),JSON.stringify({account:"sample-reviewer"}));
  const setup = await createSetup({ githubReviews: { run:fixture.run, remote:()=>fixture.remote }, now:()=>now });
  const client = await TestClient.open(setup.server);
  await client.request({type:"hello",protocolVersion:1,client:{name:"fixture",features:["pull-requests","pull-diffs","pull-review-notes","pull-review-submit"]}});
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
  const privateDraft=await client.request({...target,type:"pull-review.draft"});
  expect(privateDraft).toMatchObject({type:"pull-review.draft",state:{posting:false,draft:{revision:1,items:[{kind:"line",id:`agent-${notes[0]!.id}`,anchor:{path:"menu.ts",side:"after",startLine:1,endLine:1,quote:notes[0]!.quote},body:notes[0]!.comment}]}}});
  await client.request({...target,action:"accept",noteId:notes[0]!.id});
  expect(await client.request({...target,type:"pull-review.draft"})).toMatchObject({state:{draft:{revision:1,items:[{id:`agent-${notes[0]!.id}`}]}}});
  const callsBeforeAsk=setup.faux.state.callCount;
  const refused=await client.request({...target,action:"run-tests"});expect(refused).toMatchObject({testCheck:{state:"Refused",reason:expect.stringContaining("No pull request code was run")}});expect(setup.faux.state.callCount).toBe(callsBeforeAsk);
  const question="Explain the menu change";
  setup.faux.setResponses([(context)=>{expect(context.messages.find(message=>message.role==="system")?.toolsAdded?.map(tool=>tool.name)).toEqual(["read_changed_file"]);return fauxAssistantMessage([fauxToolCall("read_changed_file",{path:"menu.ts"}),fauxToolCall("read_changed_file",{path:"base.txt"})],{stopReason:"toolUse"});},context=>{expect(context.messages.filter(m=>m.role==="toolResult").map(m=>m.isError)).toEqual([false,true]);return fauxAssistantMessage(JSON.stringify({answer:"The menu includes cake.",citations:[report.notes[0]]}));}]);
  const chip={path:"menu.ts",source,side:"after" as const,startLine:1,endLine:1,quotedText:report.notes[0]!.quote};
  for(const bad of [{...chip,quotedText:"not the pinned code"},{...chip,path:"base.txt"},{...chip,source:{kind:"project" as const}}]) expect((await client.request({...target,action:"ask",question,codeAnchors:[bad]})).type).toBe("error");
  const asked=await client.request({...target,action:"ask",question,codeAnchors:[chip]});if(asked.type!=="pull-review.notes")throw Error(JSON.stringify(asked));expect(asked.answer).toMatchObject({question,answer:"The menu includes cake.",citations:[{path:"menu.ts",line:1,quote:report.notes[0]!.quote}]});
  const citation=asked.answer!.citations[0]!;
  const currentDraft=await client.request({...target,type:"pull-review.draft"});if(currentDraft.type!=="pull-review.draft")throw Error("No draft");
  expect(currentDraft.state.draft.items).toHaveLength(1); // answer is never auto-accepted
  const savedCitation=await client.request({...target,type:"pull-review.save-draft",expectedRevision:currentDraft.state.draft.revision,summary:"",verdict:"COMMENT",items:[...currentDraft.state.draft.items,{kind:"line",id:citation.id,anchor:{path:citation.path,side:citation.side,startLine:citation.line,endLine:citation.line,quote:citation.quote},body:citation.comment}]});expect(savedCitation).toMatchObject({state:{draft:{revision:2}}});
  setup.faux.setResponses([fauxAssistantMessage(JSON.stringify({answer:"Fabricated citation",citations:[report.notes[0]]}))]);
  expect((await client.request({...target,action:"ask",question})).type).toBe("error");
  fixture.git("checkout","feature");const head=await fixture.commit({"menu.ts":"const items = ['bread'];\nconst limit = 3;\n"},"New push");fixture.git("push",fixture.remote,"feature");await fixture.detail(fixture.base,head);
  const detailPath=join(fixture.root,"pull-review.json"), detail=await Bun.file(detailPath).json();
  detail.reviewThreads.nodes.push({...detail.reviewThreads.nodes[0],id:"thread-addressed",path:"base.txt"});
  detail.reviewThreads.nodes.push({...detail.reviewThreads.nodes[0],id:"thread-incomplete",comments:{...detail.reviewThreads.nodes[0].comments,pageInfo:{hasNextPage:true}}});
  await writeFile(detailPath,JSON.stringify(detail));now+=30_001;
  expect((await get()).stale).toBe(true);expect((await client.request({...target,action:"accept",noteId:notes[0]!.id})).type).toBe("error");
  const refreshed=await client.request({type:"pull-review.get",projectId,source});if(refreshed.type!=="pull-review.get")throw Error("No refresh");
  const countAfterPush=setup.faux.state.callCount;
  expect((await get()).followUps).toBeUndefined();expect(setup.faux.state.callCount).toBe(countAfterPush);
  setup.faux.setResponses([fauxAssistantMessage([fauxToolCall("read_changed_file",{path:"menu.ts"}),fauxToolCall("read_changed_file",{path:"base.txt"})],{stopReason:"toolUse"}),fauxAssistantMessage(JSON.stringify([{id:"thread:thread-incomplete",status:"looks addressed",reason:"Invented for an incomplete thread."},{id:"thread:thread-addressed",status:"looks addressed",reason:"The original text remains as requested."},{id:"thread:thread-open",status:"still open",reason:"Traces are not present."},{id:`note:${notes[0]!.id}`,status:"changed nearby",reason:"Cake changed to bread."}]))]);
  const followed=await client.request({...target,version:refreshed.review.version,action:"follow-up"});expect(followed).toMatchObject({followUps:[{id:"thread:thread-open",status:"still open"},{id:"thread:thread-addressed",status:"looks addressed"},{id:"thread:thread-incomplete",status:"not checked"},{id:`note:${notes[0]!.id}`,status:"changed nearby"}]});
  expect(await client.request({...target,version:refreshed.review.version,action:"get"})).toMatchObject({followUps:[{status:"still open"},{status:"looks addressed"},{status:"not checked"},{status:"changed nearby"}]});
  expect(await client.request({...target,version:refreshed.review.version,type:"pull-review.draft"})).toMatchObject({state:{draft:{revision:2}}});
  setup.faux.setResponses([fauxAssistantMessage([fauxToolCall("read_changed_file",{path:"menu.ts"})],{stopReason:"toolUse"}),fauxAssistantMessage(JSON.stringify(report))]);
  await client.request({...target,version:refreshed.review.version,action:"start"});
  let failed=await get();for(let i=0;i<100 && failed.read?.status==="running";i++){await Bun.sleep(20);failed=await get();}
  expect(failed.read).toMatchObject({status:"failed",notes:[]});
  expect(fixture.git("status","--porcelain")).toBe("");client.close();
 } finally { await fixture.close(); }
});
