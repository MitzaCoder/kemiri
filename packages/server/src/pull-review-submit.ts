import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { PullDraft, PullDraftItem, PullDraftSaveRequest, PullDraftGetRequest, PullDraftState, PullPreviewRequest, PullSubmitRequest, PullCancelRequest, PullReviewPreview, PullReviewSubmission, PullReviewVersion, PullReviewPostItem, PullReviewSnapshot } from "@kemiri/protocol";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import { runHostCommand, type RunCommand } from "./host-commands.ts";
import { ServerError } from "./errors.ts";
import type { PullReviewService } from "./pull-review.ts";

const HOLD_MS = 10_000;
const sameVersion = (a: PullReviewVersion, b: PullReviewVersion) => a.head === b.head && a.base === b.base;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const bad = (message: string) => new ServerError("bad_request", message);
const PREFLIGHT = `query($owner: String!, $name: String!, $number: Int!) { viewer { login } repository(owner:$owner,name:$name) { nameWithOwner pullRequest(number:$number) { id number headRefOid baseRefOid state author {login} reviews(first:100,states:[PENDING]) {pageInfo {hasNextPage} nodes {id author {login}}} reviewThreads(first:100) {pageInfo {hasNextPage} nodes {id path isResolved viewerCanResolve viewerCanUnresolve comments(first:100) {pageInfo {hasNextPage} nodes {id bodyText author {login} updatedAt}}}} } } }`;
const ADD = `mutation($input: AddPullRequestReviewInput!) { addPullRequestReview(input:$input) { pullRequestReview { id state url } } }`;
const REPLY = `mutation($input: AddPullRequestReviewCommentInput!) { addPullRequestReviewComment(input:$input) { comment { id url } } }`;
const PUBLISH = `mutation($input: SubmitPullRequestReviewInput!) { submitPullRequestReview(input:$input) { pullRequestReview { id state url } } }`;
const DELETE = `mutation($input: DeletePullRequestReviewInput!) { deletePullRequestReview(input:$input) { pullRequestReview { id state } } }`;
const RESOLVE = `mutation($input: ResolveReviewThreadInput!) { resolveReviewThread(input:$input) { thread { id isResolved } } }`;
const UNRESOLVE = `mutation($input: UnresolveReviewThreadInput!) { unresolveReviewThread(input:$input) { thread { id isResolved } } }`;
const VIEWER = `query { viewer { login } }`;
const PENDING = `query($owner: String!, $name: String!, $number: Int!) { viewer { login } repository(owner:$owner,name:$name) { pullRequest(number:$number) { id reviews(first:100,states:[PENDING]) { pageInfo {hasNextPage} nodes {author {login} commit {oid}} } } } }`;
const RECOVER = `query($id:ID!) {viewer {login} node(id:$id) { ... on PullRequestReview {id state url commit {oid} pullRequest {id} } } }`;

type RemoteThread = { id: string; path: string; isResolved: boolean; viewerCanResolve: boolean; viewerCanUnresolve: boolean; comments: { pageInfo: { hasNextPage: boolean }; nodes: { id: string; bodyText: string; author?: {login: string}; updatedAt: string }[] } };
type RemotePull = { id: string; number: number; headRefOid: string; baseRefOid: string; state: string; author?: {login: string}; reviews: { pageInfo: { hasNextPage: boolean }; nodes: {id: string; author?: {login: string}}[] }; reviewThreads: {pageInfo: {hasNextPage: boolean}; nodes: RemoteThread[]} };
type RemoteState = { account: string; pull: RemotePull };
type ThreadInput = { path: string; line: number; side: "LEFT" | "RIGHT"; body: string; startLine?: number; startSide?: "LEFT" | "RIGHT" };
type PostingPlan = { projectId:string; preview: PullReviewPreview; pullId: string; baseTip: string; remoteFingerprint: string; threads: ThreadInput[]; replies: {id:string; inReplyTo:string; body:string}[]; resolves: {id:string; threadId:string; resolved:boolean}[] };
type RecordFile = { draft: PullDraft; plan: PostingPlan | null; submission: PullReviewSubmission | null; receipts: {submission:PullReviewSubmission;device?:string;projectId?:string}[]; pendingReviewId?: string; projectId?: string; device?: string; publishAttempted?: boolean };
type Target = Pick<PullDraftGetRequest,"projectId"|"source"|"account"|"version">;
type Options = { dataDir: string; reader: PullReviewService; requireProject: (id: string) => Promise<unknown>; run?: RunCommand; now?: () => number; schedule?: (callback: () => void, delay: number) => () => void };
const emptyDraft = (account: string, version: PullReviewVersion, revision = 0): PullDraft => ({ account, version, revision, items: [], summary: "", verdict: "COMMENT" });
const nonempty = (draft: PullDraft) => !!(draft.items.length || draft.summary.trim() || draft.verdict !== "COMMENT");
const locked = (record: RecordFile) => record.submission?.state === "holding" || record.submission?.state === "publishing" || record.submission?.state === "uncertain";
const quoted = (text: string) => text.split(/\r\n|\n|\r/).map(line=>`> ${line}`).join("\n");
function fence(text: string): string { const ticks = '`'.repeat(Math.max(3,...Array.from(text.matchAll(/`+/g),m=>m[0].length+1))); return `${ticks}\n${text}\n${ticks}`; }
/** GitHub accepts only lines in a single diff hunk. Do not infer positions from the local merge viewer. */
export function patchContainsRange(patch: string, side: "before"|"after", start: number, end: number): boolean {
	let before=0,after=0; let lines=new Set<number>();
	function contains() { for(let n=start;n<=end;n++) if(!lines.has(n))return false; return true; }
	for(const row of patch.split("\n")) {
		const header=/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
		if(header){if(contains())return true;lines=new Set();before=Number(header[1]);after=Number(header[2]);continue;}
		if(!before&&!after)continue;
		if(row.startsWith("-")||row.startsWith(" ")){if(side==="before")lines.add(before);before++;}
		if(row.startsWith("+")||row.startsWith(" ")){if(side==="after")lines.add(after);after++;}
	}
	return contains();
}

/** This service is reachable only through the negotiated app protocol. No agent tool calls it. */
export class PullReviewSubmitService {
	readonly #now:()=>number; readonly #run:RunCommand; readonly #schedule:NonNullable<Options["schedule"]>;
	#queues=new Map<string,Promise<unknown>>(); #holds=new Map<string,()=>void>(); #jobs=new Set<Promise<unknown>>(); #stopped=false;
	constructor(readonly options:Options){this.#now=options.now??Date.now;this.#run=options.run??runHostCommand;this.#schedule=options.schedule??((fn,ms)=>{const timer=setTimeout(fn,ms);return ()=>clearTimeout(timer);});}
	async #serial<T>(key:string, work:()=>Promise<T>):Promise<T>{const job=(this.#queues.get(key)??Promise.resolve()).catch(()=>undefined).then(work);this.#queues.set(key,job);try{return await job;}finally{if(this.#queues.get(key)===job)this.#queues.delete(key);}}
	#path(key:string){return join(this.options.dataDir,"pull-review-drafts",`${key}.json`);}
	async #write(path:string,record:unknown){await mkdir(join(this.options.dataDir,"pull-review-drafts"),{recursive:true,mode:0o700});await writeJsonFile(path,record,0o600);}
	async posting(projectId:string,enabled?:boolean):Promise<boolean>{await this.options.requireProject(projectId);const key=`posting-${digest(projectId)}`,path=this.#path(key);return this.#serial(key,async()=>{if(enabled!==undefined){await this.#write(path,{enabled});return enabled;}return (await readJsonFile(path) as {enabled?:boolean}|undefined)?.enabled===true;});}
	async #target(input:Target,fresh=false){const snapshot=await this.options.reader.get(input.projectId,input.source.ref,fresh ? "refresh" : "reuse");if(snapshot.account!==input.account)throw bad("The active GitHub account changed. Reopen the pull request.");if(fresh&&(snapshot.error||!sameVersion(snapshot.version,input.version)))throw bad("The pull request changed or GitHub is unavailable. Refresh and review the current head.");const key=digest([snapshot.account.toLowerCase(),snapshot.repo.toLowerCase(),snapshot.number]);return {snapshot,key,path:this.#path(key)};}
	async #record(path:string,snapshot:PullReviewSnapshot):Promise<RecordFile>{const saved=await readJsonFile(path) as RecordFile|undefined;return saved??{draft:emptyDraft(snapshot.account,snapshot.version),plan:null,submission:null,receipts:[]};}
	async #state(projectId:string,record:RecordFile):Promise<PullDraftState>{return {posting:await this.posting(projectId),draft:record.draft,submission:record.submission};}
	async get(input:Target):Promise<PullDraftState>{const {snapshot,key,path}=await this.#target(input);return this.#serial(key,async()=>{const record=await this.#record(path,snapshot);if(record.submission?.state==="holding"&&!this.#holds.has(key)){record.submission={...record.submission,state:"not-posted",message:"The backend restarted before publishing. Draft kept; submit again explicitly."};record.plan=null;await this.#write(path,record);}if((record.submission?.state==="publishing"||record.submission?.state==="uncertain")&&!this.#holds.has(key))await this.#recover(path,record,snapshot);if(!locked(record)&&!nonempty(record.draft)&&!sameVersion(record.draft.version,snapshot.version)){record.draft=emptyDraft(snapshot.account,snapshot.version,record.draft.revision+1);record.plan=null;await this.#write(path,record);}return this.#state(input.projectId,record);});}
	async save(input:PullDraftSaveRequest):Promise<PullDraftState>{const {snapshot,key,path}=await this.#target(input);return this.#serial(key,async()=>{const record=await this.#record(path,snapshot);if(locked(record))throw bad("A submission is in progress or needs confirmation on GitHub.");if(record.draft.revision!==input.expectedRevision)throw bad("The draft changed on another device. Reload it before editing.");if(!sameVersion(input.version,snapshot.version))throw bad("Refresh the PR before saving a draft.");if(nonempty(record.draft)&&!sameVersion(record.draft.version,input.version)&&input.items.length)throw bad("The draft belongs to an earlier head. Keep it or explicitly discard it before drafting on this head.");
		if(new Set(input.items.map(item=>item.id)).size!==input.items.length)throw bad("Duplicate draft item");if(JSON.stringify(input.items).length+input.summary.length>200_000)throw bad("The private draft is too large.");
		for(const item of input.items)await this.#validateItem(input,snapshot,item);
		record.draft={revision:record.draft.revision+1,account:snapshot.account,version:snapshot.version,items:input.items,summary:input.summary,verdict:input.verdict};record.plan=null;await this.#write(path,record);return this.#state(input.projectId,record);});}
	/** Explicit Use-note actions can append a user-approved draft item using the same revision and anchor checks. */
	async appendDraftItem(input:Target & {expectedRevision:number;item:PullDraftItem}):Promise<PullDraftState>{
		const before=await this.get(input);if(before.draft.revision!==input.expectedRevision)throw bad("The draft changed on another device. Reload it before editing.");
		return this.save({type:"pull-review.save-draft",id:"use-note",...input,items:[...before.draft.items,input.item],summary:before.draft.summary,verdict:before.draft.verdict});
	}

	/** Accepted agent notes enter through this same revision-checked save seam, never through submission. */
	async #validateItem(input:Target,snapshot:PullReviewSnapshot,item:PullDraftItem){if(item.kind!=="resolve"&&(!item.body.trim()&&!(item.kind==="line"&&item.suggestion!==undefined)))throw bad("Write a comment or suggestion before saving.");if(item.kind!=="line"){if(!snapshot.threads.some(thread=>thread.id===item.threadId))throw bad("This thread is no longer in the current read.");return;}
		const anchor=item.anchor;if(anchor.endLine<anchor.startLine||anchor.endLine-anchor.startLine>=100)throw bad("Choose a line or a range of fewer than 100 lines.");
		const read=await this.options.reader.file({type:"pull-review.file",id:"draft-anchor",...input,mode:"all",path:anchor.path});const text=read[anchor.side]?.text;if(read.sensitive||text===undefined)throw bad("This file side cannot be drafted on.");const lines=text.split(/\r\n|\n|\r/);if(anchor.endLine>lines.length||lines.slice(anchor.startLine-1,anchor.endLine).join("\n")!==anchor.quote)throw bad("The selected lines no longer match the reviewed file.");}
	async #graphql(query:string,variables:unknown):Promise<any>{const response=await this.#run("gh",["api","graphql","--input","-"],{timeoutMs:45_000,stdin:JSON.stringify({query,variables})});if(response.exitCode!==0)throw new Error("GitHub did not confirm the request");const json=JSON.parse(response.stdout);if(json.errors?.length||!json.data)throw new Error("GitHub did not confirm the request");return json.data;}
	async #remote(snapshot:PullReviewSnapshot):Promise<RemoteState>{const [owner,name]=snapshot.repo.split("/");const data=await this.#graphql(PREFLIGHT,{owner,name,number:snapshot.number});const pull=data.repository?.pullRequest as RemotePull|undefined;const account=data.viewer?.login;if(!pull||data.repository?.nameWithOwner.toLowerCase()!==snapshot.repo.toLowerCase()||pull.number!==snapshot.number||account!==snapshot.account||pull.headRefOid!==snapshot.version.head)throw bad("GitHub account or head changed. Refresh the pull request.");if(pull.reviews.pageInfo.hasNextPage||pull.reviews.nodes.some(review=>!review.author||review.author.login===account))throw bad("A pending GitHub review already exists. Finish or discard it on GitHub before submitting here.");return {account,pull};}
	#fingerprint(remote:RemoteState,items:PullDraftItem[]){const threadIds=new Set(items.filter(item=>item.kind!=="line").map(item=>item.threadId));return digest({account:remote.account,id:remote.pull.id,head:remote.pull.headRefOid,base:remote.pull.baseRefOid,state:remote.pull.state,threads:remote.pull.reviewThreads.nodes.filter(thread=>threadIds.has(thread.id))});}
	async preview(input:PullPreviewRequest):Promise<PullReviewPreview>{const {snapshot,key,path}=await this.#target(input,true);return this.#serial(key,async()=>{if(!await this.posting(input.projectId))throw bad("Posting reviews to GitHub is off in this project's settings.");const record=await this.#record(path,snapshot),draft=record.draft;if(locked(record))throw bad("A submission is in progress or needs confirmation on GitHub.");if(draft.revision!==input.expectedRevision||!sameVersion(draft.version,input.version)||!nonempty(draft))throw bad("The draft changed or is empty. Reload it and review the current head.");for(const item of draft.items)await this.#validateItem(input,snapshot,item);
		const remote=await this.#remote(snapshot);if(draft.verdict!=="COMMENT"&&(remote.pull.state!=="OPEN"||remote.pull.author?.login===draft.account))throw bad("This account cannot approve or request changes on this pull request.");
		const patches=new Map<string,string>();if(draft.items.some(item=>item.kind==="line")){const response=await this.#run("gh",["api","--method","GET",`repos/${snapshot.repo}/pulls/${snapshot.number}/files?per_page=100`,"--paginate","--slurp"],{timeoutMs:45_000});if(response.exitCode!==0)throw bad("Could not read GitHub's exact diff lines.");for(const page of JSON.parse(response.stdout) as {filename:string;patch?:string}[][])for(const file of page)if(file.patch)patches.set(file.filename,file.patch);}
		const plan:PostingPlan={projectId:input.projectId,preview:{id:crypto.randomUUID(),account:draft.account,url:snapshot.url,version:draft.version,revision:draft.revision,verdict:draft.verdict,summary:draft.summary,items:[],createdAt:new Date(this.#now()).toISOString()},pullId:remote.pull.id,baseTip:remote.pull.baseRefOid,remoteFingerprint:this.#fingerprint(remote,draft.items),threads:[],replies:[],resolves:[]};const summaryParts=[draft.summary];
		for(const item of draft.items){if(item.kind==="line"){const {anchor}=item;const location=`${anchor.path} · ${anchor.side} ${anchor.startLine}${anchor.endLine===anchor.startLine?"":`–${anchor.endLine}`}`;let body=item.body;const valid=patchContainsRange(patches.get(anchor.path)??"",anchor.side,anchor.startLine,anchor.endLine);let notice:string|undefined;if(item.suggestion!==undefined){if(valid&&anchor.side==="after"&&!item.suggestion.includes('```'))body=[body,`\`\`\`suggestion\n${item.suggestion}\n\`\`\``].filter(Boolean).join("\n\n");else{body=[body,`Proposed replacement:\n${fence(item.suggestion)}`].filter(Boolean).join("\n\n");notice="Suggestion becomes a text comment.";}}
			if(valid){const side=anchor.side==="after"?"RIGHT":"LEFT";plan.threads.push({path:anchor.path,line:anchor.endLine,side,body,...(anchor.startLine!==anchor.endLine?{startLine:anchor.startLine,startSide:side}:{})});plan.preview.items.push({id:item.id,kind:"line",location,body,...(notice?{notice}:{})});}else{const text=`**${location}**\n${quoted(anchor.quote)}\n\n${body}`;summaryParts.push(text);plan.preview.items.push({id:item.id,kind:"summary",location,body:text,notice:"Outside GitHub's diff. Included in the review summary with quoted lines."});}}
		else{const thread=remote.pull.reviewThreads.nodes.find(row=>row.id===item.threadId);if(!thread||thread.comments.pageInfo.hasNextPage)throw bad("A drafted thread could not be fully read. Reload it on GitHub.");const shown=snapshot.threads.find(row=>row.id===thread.id);const excerpt=(thread.comments.nodes[0]?.bodyText??"").replace(/\s+/g," ").trim().slice(0,80);const location=`${thread.path} · ${shown?.side??"line"} ${shown?.line??shown?.originalLine??"?"}${excerpt?` · ${excerpt}`:""}`;if(item.kind==="reply"){const parent=thread.comments.nodes[0];if(!parent)throw bad("The replied-to comment no longer exists.");plan.replies.push({id:item.id,inReplyTo:parent.id,body:item.body});plan.preview.items.push({id:item.id,kind:"reply",location,body:item.body,notice:`Reply to ${parent.author?.login??"unknown"}: ${parent.bodyText}`});}else{if(thread.isResolved===item.resolved){plan.preview.items.push({id:item.id,kind:"resolve",location,body:item.resolved?"Already resolved":"Already unresolved",notice:"No GitHub change needed."});continue;}if(item.resolved?!thread.viewerCanResolve:!thread.viewerCanUnresolve)throw bad("This account cannot change the thread's resolution.");if(plan.resolves.some(row=>row.threadId===item.threadId))throw bad("Only one resolution choice per thread.");plan.resolves.push({id:item.id,threadId:item.threadId,resolved:item.resolved});plan.preview.items.push({id:item.id,kind:"resolve",location,body:item.resolved?"Resolve thread":"Unresolve thread"});}}}
		plan.preview.summary=summaryParts.filter(Boolean).join("\n\n");if(!plan.threads.length&&!plan.replies.length&&!plan.preview.summary.trim()&&draft.verdict==="COMMENT")throw bad("Add a review comment or summary to publish with the thread changes.");
		const latest=await this.#remote(snapshot);if(this.#fingerprint(latest,draft.items)!==plan.remoteFingerprint)throw bad("GitHub changed while preparing the preview. Try again.");record.plan=plan;await this.#write(path,record);return plan.preview;});}
	async submit(input:PullSubmitRequest,device:string,authorized:()=>boolean):Promise<PullDraftState>{const {snapshot,key,path}=await this.#target(input);return this.#serial(key,async()=>{const record=await this.#record(path,snapshot);if(record.submission?.id===input.submissionId||record.receipts.some(receipt=>receipt.submission.id===input.submissionId))return this.#state(input.projectId,record);if(!authorized()||!await this.posting(input.projectId))throw bad("Posting is disabled or this device is no longer signed in.");if(locked(record)||!record.plan||record.plan.projectId!==input.projectId||record.plan.preview.id!==input.previewId||record.plan.preview.revision!==record.draft.revision||!sameVersion(record.plan.preview.version,input.version)||!sameVersion(snapshot.version,input.version))throw bad("The preview is stale. Open a fresh preview before submitting.");
		if(record.submission)record.receipts.push({submission:record.submission,...(record.device?{device:record.device}:{}),...(record.projectId?{projectId:record.projectId}:{})});record.submission={id:input.submissionId,preview:record.plan.preview,state:"holding",undoUntil:new Date(this.#now()+HOLD_MS).toISOString(),message:"Nothing has left this backend yet."};record.projectId=input.projectId;record.device=device;delete record.pendingReviewId;delete record.publishAttempted;await this.#write(path,record);
		const run=()=>{const job=this.#serial(key,()=>this.#publish(path,record.submission!.id,input,authorized)).finally(()=>{this.#holds.delete(key);this.#jobs.delete(job);});this.#jobs.add(job);void job.catch(()=>undefined);};this.#holds.set(key,this.#schedule(run,HOLD_MS));return this.#state(input.projectId,record);});}
	async cancel(input:PullCancelRequest):Promise<PullDraftState>{const {snapshot,key,path}=await this.#target(input);return this.#serial(key,async()=>{const record=await this.#record(path,snapshot);if(record.submission?.id!==input.submissionId)throw bad("This is not the current submission.");if(record.submission.state==="cancelled")return this.#state(input.projectId,record);if(record.submission.state!=="holding"||this.#now()>=Date.parse(record.submission.undoUntil))throw bad("The Undo window has ended.");this.#holds.get(key)?.();this.#holds.delete(key);record.submission={...record.submission,state:"cancelled",message:"Cancelled. Nothing posted; the draft is kept."};record.plan=null;await this.#write(path,record);return this.#state(input.projectId,record);});}
	async #publish(path:string,id:string,input:PullSubmitRequest,authorized:()=>boolean){const record=await readJsonFile(path) as RecordFile;if(record.submission?.id!==id||record.submission.state!=="holding"||!record.plan)return;const plan=record.plan;const finish=async(state:PullReviewSubmission["state"],message:string,extra:Partial<PullReviewSubmission>={})=>{record.submission={...record.submission!,...extra,state,message};if(state==="not-posted")record.plan=null;await this.#write(path,record);};
		try{if(this.#stopped||!authorized()||!await this.posting(input.projectId))throw bad("Posting was disabled or the device signed out.");const {snapshot}=await this.#target(input,true);const remote=await this.#remote(snapshot);if(this.#fingerprint(remote,record.draft.items)!==plan.remoteFingerprint)throw bad("GitHub changed after preview. Nothing posted; open a new preview.");}catch(error){await finish("not-posted",error instanceof Error?error.message:"GitHub unavailable; draft kept.");return;}
		await finish("publishing","Preparing the review on GitHub.");
		try{const added=await this.#graphql(ADD,{input:{pullRequestId:plan.pullId,commitOID:plan.preview.version.head,threads:plan.threads}});const pending=added.addPullRequestReview?.pullRequestReview;if(!pending?.id||pending.state!=="PENDING")throw new Error("Pending review was not confirmed");record.pendingReviewId=pending.id;await this.#write(path,record);
			for(const reply of plan.replies){const response=await this.#graphql(REPLY,{input:{pullRequestReviewId:pending.id,inReplyTo:reply.inReplyTo,body:reply.body}});if(!response.addPullRequestReviewComment?.comment?.id)throw new Error("Reply was not confirmed");}
			// Recheck head, account and the project switch immediately before the one visible publish.
			const [owner,name]=new URL(plan.preview.url).pathname.split("/").filter(Boolean);const data=await this.#graphql(PREFLIGHT,{owner,name,number:Number(new URL(plan.preview.url).pathname.split("/").at(-1))});if(!authorized()||!await this.posting(input.projectId)||data.viewer?.login!==plan.preview.account||data.repository?.pullRequest?.id!==plan.pullId||data.repository.pullRequest.headRefOid!==plan.preview.version.head||data.repository.pullRequest.baseRefOid!==plan.baseTip)throw new Error("The head, account or posting permission changed during preparation");
			record.publishAttempted=true;await this.#write(path,record);const result=await this.#graphql(PUBLISH,{input:{pullRequestReviewId:pending.id,event:plan.preview.verdict,body:plan.preview.summary}});const posted=result.submitPullRequestReview?.pullRequestReview;if(posted?.id!==pending.id||!["APPROVED","CHANGES_REQUESTED","COMMENTED"].includes(posted.state))throw new Error("Publish was not confirmed");
			const failedResolves:string[]=[];
			for(const [index,resolve] of plan.resolves.entries()) {
				// Publication succeeded. Never let a failed permission check turn the receipt
				// into an uncertain publish or let another account finish the remaining work.
				try {
					const {viewer}=await this.#graphql(VIEWER,{});
					if(viewer?.login!==plan.preview.account||!await this.posting(input.projectId)||!authorized()||this.#stopped)throw new Error("Posting permission changed");
				} catch {
					failedResolves.push(...plan.resolves.slice(index).map(row=>row.id));
					break;
				}
				try {
					const response=await this.#graphql(resolve.resolved?RESOLVE:UNRESOLVE,{input:{threadId:resolve.threadId}});
					if((resolve.resolved?response.resolveReviewThread:response.unresolveReviewThread)?.thread?.isResolved!==resolve.resolved)throw new Error("Resolution not confirmed");
				} catch { failedResolves.push(resolve.id); }
			}
			record.draft={...emptyDraft(record.draft.account,record.draft.version,record.draft.revision+1),items:record.draft.items.filter(item=>failedResolves.includes(item.id))};record.plan=null;await finish("posted",failedResolves.length?"Review posted. Some thread resolutions were not confirmed.":"Review posted to GitHub.",{url:posted.url,failedResolves});
			try{await this.options.reader.remember({type:"pull-review.remember",id:"submitted-review",projectId:input.projectId,source:input.source,account:input.account,version:input.version});await this.options.reader.get(input.projectId,input.source.ref,"refresh");}catch{/* Receipt is authoritative; a failed refresh cannot repost. */}
		}catch{if(record.pendingReviewId&&!record.publishAttempted){try{const deleted=await this.#graphql(DELETE,{input:{pullRequestReviewId:record.pendingReviewId}});if(!deleted.deletePullRequestReview)throw Error("Delete not confirmed");await finish("not-posted","Preparation failed. Pending review removed; draft kept.");return;}catch{/* Do not retry or delete a possibly submitted review. */}}await finish("uncertain","GitHub did not confirm the operation. Check the receipt on GitHub before retrying; the draft is kept.");}}
	async #recover(path:string,record:RecordFile,snapshot:PullReviewSnapshot){
		const {submission,plan}=record;
		if(!submission||!plan)return;
		let state:PullReviewSubmission["state"]="uncertain",message="Check GitHub before retrying. The draft is kept.",url:string|undefined;
		try {
			if(record.pendingReviewId){
				const data=await this.#graphql(RECOVER,{id:record.pendingReviewId});
				const node=data.node;
				if(data.viewer?.login===snapshot.account&&node?.id===record.pendingReviewId&&node.commit?.oid===submission.preview.version.head&&node.pullRequest?.id===plan.pullId&&["APPROVED","CHANGES_REQUESTED","COMMENTED","DISMISSED"].includes(node.state)){
					state="posted";url=node.url;message="GitHub confirms the review was posted. Thread resolutions may need checking.";
					const resolutionIds=new Set(plan.resolves.map(row=>row.id));
					record.draft={...emptyDraft(record.draft.account,record.draft.version,record.draft.revision+1),items:record.draft.items.filter(item=>resolutionIds.has(item.id))};
					record.plan=null;
				}
			} else if(!record.publishAttempted) {
				// ADD alone cannot publish. Do not adopt or delete a review by account/head:
				// a different client could have started it after the preflight.
				const [owner,name]=snapshot.repo.split("/");
				const data=await this.#graphql(PENDING,{owner,name,number:snapshot.number});
				const pull=data.repository?.pullRequest;
				const reviews=pull?.reviews;
				if(data.viewer?.login===submission.preview.account&&pull?.id===plan.pullId&&reviews?.pageInfo?.hasNextPage===false&&Array.isArray(reviews.nodes)){
					const pending=reviews.nodes.some((review:{author?:{login:string};commit?:{oid:string}})=>
						!review.author?.login||review.author.login===submission.preview.account&&(!review.commit?.oid||review.commit.oid===submission.preview.version.head));
					if(pending)message="Check the pending review on GitHub. Finish or discard it there, then reopen this draft.";
					else {
						state="not-posted";message="Kemiri did not publish this review. Draft kept. Check GitHub before submitting again.";
						record.plan=null;
					}
				}
			}
		} catch { /* A failed read is not evidence that the pending review disappeared. */ }
		record.submission={...submission,state,message,...(url?{url}:{})};
		await this.#write(path,record);
	}
	async stop(){this.#stopped=true;for(const cancel of this.#holds.values())cancel();this.#holds.clear();await Promise.allSettled(this.#jobs);}
}
