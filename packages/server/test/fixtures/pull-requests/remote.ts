import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runHostCommand } from "../../../src/host-commands.ts";
const fixture = join(import.meta.dir, "gh");
export async function syntheticRemote() {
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
	const base = await commit({ "menu.ts": "const items = [];\nconst limit = 3;\n", "base.txt": "original\n", "unread.txt": "An unchanged blob not needed by the diff.\n" }, "Base");
	git("checkout","-b","feature");
	const head = await commit({ "menu.ts": "const items = ['cake'];\nconst limit = 3;\n", "notes.txt": "Read the menu\n" }, "Add allergen filter");
	git("init","--bare",remote); git("--git-dir",remote,"config","uploadpack.allowFilter","true"); git("--git-dir",remote,"config","uploadpack.allowReachableSHA1InWant","true"); git("push",remote,"main","feature");
	async function detail(base: string, head: string) {
		await writeFile(join(root,"pull-review.json"),JSON.stringify({ number:42,title:"Add allergen filter",bodyText:"Guests can filter their menu.",author:{login:"sample-reviewer"},state:"OPEN",reviewDecision:"REVIEW_REQUIRED",mergeable:"MERGEABLE",baseRefName:"main",headRefName:"feature",baseRefOid:base,headRefOid:head,
			commits:{nodes:[{commit:{statusCheckRollup:{contexts:{nodes:[{__typename:"CheckRun",name:"Unit tests",status:"COMPLETED",conclusion:"SUCCESS",detailsUrl:"https://example.test/check"}]}}}}]},
			reviewThreads:{pageInfo:{hasNextPage:false},nodes:[{id:"thread-open",path:"menu.ts",line:1,originalLine:1,diffSide:"RIGHT",isOutdated:false,isResolved:false,comments:{nodes:[{id:"comment-1",bodyText:"Should this include traces?",author:{login:"sample-reviewer"},createdAt:"2026-11-08T09:00:00Z",url:"https://github.com/example-org/bakery/pull/42",diffHunk:"@@ -1,2 +1,2 @@\n-const items = [];\n+const items = ['cake'];\n const limit = 3;"},{id:"reply-1",bodyText:"Yes, next revision.",author:{login:"sample-author"},createdAt:"2026-11-08T10:00:00Z",url:"https://github.com/example-org/bakery/pull/42"}]}},{id:"thread-old",path:"menu.ts",line:null,originalLine:2,diffSide:"RIGHT",isOutdated:true,isResolved:true,comments:{nodes:[{id:"comment-2",bodyText:"Keep the limit.",author:{login:"sample-reviewer"},createdAt:"2026-11-08T09:00:00Z",url:"https://github.com/example-org/bakery/pull/42",diffHunk:"@@ -1,2 +1,2 @@\n-const items = [];\n+const items = ['cake'];\n const limit = 3;"}]}}]}}));
	}
	await detail(base,head);
	const run: typeof runHostCommand = (command,args,options) => { if(command!=="gh"||options.timeoutMs<=0)throw Error("Expected a bounded fake gh call");return runHostCommand(fixture,args,{...options,cwd:root}); };
	return { root, work, remote, data, base, head, git, commit, detail, run, close:()=>rm(root,{recursive:true,force:true}) };
}
export const links = async () => ({ jiraSite:null, jiraProjects:[], githubRepos:["example-org/bakery"] });
export const source = {kind:"pull" as const,ref:"https://github.com/example-org/bakery/pull/42"};

