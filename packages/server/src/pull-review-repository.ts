import { mkdir, mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import { writeFileAtomic } from "./fs-json.ts";
import { join } from "node:path";
import { normalizeGithubRepo } from "@kemiri/protocol";
import { GitChanges } from "./project-changes.ts";
import { gitRepository, runVcsCommand, VcsCommandError } from "./task-changes.ts";
import { ServerError } from "./errors.ts";

const FETCH_MS = 60_000;
const REMOTE = "kemiri-review";
const HASH = /^[a-f0-9]{40}$/;

class PullReviewFetchError extends VcsCommandError {}

function missingObjectPossible(error: unknown) {
	return error instanceof VcsCommandError && error.reason === "failed" || error instanceof ServerError && error.code === "not_found";
}

/** Only a private review repository may use this transport or lazy-fetch missing blobs. */
export class PullReviewRepository {
	readonly #config: string[];
	readonly #alternates: string;
	readonly #disabledAlternates: string;
	readonly #checkedAlternates: string;
	#fetchDeadline = 0;
	#usingAlternates = false;
	constructor(readonly dir: string, readonly repo: string, readonly testRemote?: string) {
		const remote = testRemote ?? `https://github.com/${repo}.git`;
		const transport = testRemote === undefined ? ["protocol.https.allow=always", "credential.helper=", "credential.helper=!gh auth git-credential"] : ["protocol.file.allow=always"];
		this.#config = ["protocol.allow=never", ...transport, "core.hooksPath=/dev/null", "fetch.recurseSubmodules=false", "gc.auto=0", "maintenance.auto=false",
			`remote.${REMOTE}.url=${remote}`].flatMap(value => ["-c", value]);
		this.#alternates = join(dir, "objects", "info", "alternates");
		this.#disabledAlternates = `${this.#alternates}.disabled`;
		this.#checkedAlternates = `${this.#alternates}.checked`;
	}

	get usingAlternates() { return this.#usingAlternates; }

	reader(dir = this.dir, gitAlternates?: string): GitChanges {
		return new GitChanges(dir, { isolatedGitConfig: true, allowLazyFetch: !this.#usingAlternates, gitConfig: this.#gitConfig(), ...(gitAlternates ? { gitAlternates } : {}) });
	}

	#gitConfig() {
		return this.#usingAlternates ? this.#config : [...this.#config, "-c", `remote.${REMOTE}.promisor=true`, "-c", `remote.${REMOTE}.partialclonefilter=blob:none`];
	}

	async #git(args: string[], timeoutMs?: number, dir = this.dir) {
		return (await runVcsCommand("git", [`--git-dir=${dir}`, ...this.#gitConfig(), ...args], dir, undefined, false, { isolatedGitConfig: true, timeoutMs })).stdout.toString("utf8").trimEnd();
	}

	async #hasFile(path: string) {
		try { await stat(path); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; return false; }
	}

	async initialize(projectPath?: string) {
		await mkdir(this.dir, { recursive: true, mode: 0o700 });
		if (!(await this.#hasFile(join(this.dir, "HEAD")))) await runVcsCommand("git", ["init", "--bare", "--template=", this.dir], this.dir, undefined, false, { isolatedGitConfig: true });
		// Also upgrade an existing bare copy left empty by a failed fetch on an older backend.
		if (await this.#hasFile(this.#checkedAlternates) || await this.#hasFile(this.#disabledAlternates) || await this.#hasFile(this.#alternates)) return;
		try {
			if (!projectPath) return;
			const store = await gitRepository(projectPath, true);
			if (!store) return;
			const local = async (args: string[]) => (await runVcsCommand("git", [`--git-dir=${store}`, ...args], store, undefined, false, { isolatedGitConfig: true })).stdout.toString("utf8").trimEnd();
			const urls = (await local(["config", "--local", "--get-regexp", "^remote\\..*\\.url$"])).split("\n").map(line => line.slice(line.indexOf(" ") + 1));
			if (!urls.some(url => url === this.testRemote || /github\.com[:/]/i.test(url) && normalizeGithubRepo(url)?.toLowerCase() === this.repo.toLowerCase())) return;
			const objects = join(store, "objects");
			if (/[\r\n]/.test(objects) || await local(["rev-parse", "--show-object-format"]) !== "sha1" || !(await stat(objects)).isDirectory()) return;
			// Git negotiates using refs in the alternate repository as haves. Only the private copy is written.
			await writeFileAtomic(this.#alternates, `${objects}\n`, 0o600);
		} catch { /* A missing or inaccessible local clone is an optional optimization. */ }
		finally { await writeFileAtomic(this.#checkedAlternates, "", 0o600); }
	}

	async #fetch(refspecs: string[], dir = this.dir) {
		if (!refspecs.length) return;
		const remaining = this.#fetchDeadline - Date.now();
		if (remaining <= 0) throw new PullReviewFetchError("timeout");
		try {
			await this.#git([...(dir === this.dir ? [] : ["-c", "fetch.unpackLimit=1"]), "fetch", "--no-tags", "--no-recurse-submodules", "--no-auto-gc", ...(!this.#usingAlternates ? ["--filter=blob:none"] : []),
				"--", REMOTE, ...refspecs], remaining, dir);
		} catch (error) {
			if (error instanceof VcsCommandError) throw new PullReviewFetchError(error.reason, error.exitCode);
			throw error;
		}
	}

	async fetch(number: number, head: string, baseTip: string) {
		const reader = new GitChanges(this.dir, { isolatedGitConfig: true }), prefix = `refs/kemiri/pulls/${number}`;
		let present = true;
		for (const hash of [head, baseTip]) try { await reader.commit(hash); } catch { present = false; }
		if (!present) await this.#fetch([`+${head}:${prefix}/head`, `+${baseTip}:${prefix}/base-tip`]);
		await reader.commit(head); await reader.commit(baseTip);
		for (const [name, hash] of [["head", head], ["base-tip", baseTip]]) await this.#git(["update-ref", `${prefix}/${name}`, hash!]);
	}

	/** Refetch all pinned versions, not only the current pull, when borrowed objects disappear. */
	async #repair() {
		if (await this.#hasFile(this.#alternates)) await rename(this.#alternates, this.#disabledAlternates);
		this.#usingAlternates = false;
		// for-each-ref's objectname field reads refs even when their objects have gone missing.
		const pins = await this.#git(["for-each-ref", "--format=%(objectname) %(refname)", "refs/kemiri/pulls/"]);
		const refspecs = pins.split("\n").filter(Boolean).map(line => {
			const [hash, ref] = line.split(" ");
			if (!HASH.test(hash!) || !ref?.startsWith("refs/kemiri/pulls/")) throw new Error("Invalid private review pin");
			return `+${hash}:${ref}`;
		});
		if (refspecs.length) {
			// Git 2.34 lacks --refetch. Negotiating from the damaged store can omit
			// missing ancestors of locally present commits. Fetch into an empty bare
			// store instead, then install its promisor packs without changing any pins.
			const repair = await mkdtemp(join(this.dir, "repair-"));
			try {
				await runVcsCommand("git", ["init", "--bare", "--template=", repair], repair, undefined, false, { isolatedGitConfig: true });
				await this.#fetch(refspecs, repair);
				const packs = join(repair, "objects", "pack");
				// Publish the index last so an interrupted copy never exposes half a pack.
				const files = await readdir(packs);
				for (const name of files.sort((a,b) => Number(a.endsWith(".idx")) - Number(b.endsWith(".idx")))) {
					await rename(join(packs, name), join(this.dir, "objects", "pack", name));
				}
			} finally { await rm(repair, { recursive: true, force: true }); }
		}
		await rm(this.#disabledAlternates, { force: true });
	}

	/** Serialize callers outside this class so detaching an alternate cannot race another review read. */
	async withRecovery<T>(read: () => Promise<T>): Promise<T> {
		this.#fetchDeadline = Date.now() + FETCH_MS;
		try {
			this.#usingAlternates = await this.#hasFile(this.#alternates);
			if (await this.#hasFile(this.#disabledAlternates)) await this.#repair();
			try { return await read(); }
			catch (error) {
				if (!missingObjectPossible(error) || !this.#usingAlternates) throw error;
				// The link may have become stale, even if its target directory still exists.
				await this.#repair();
				return await read();
			}
		} catch (error) {
			if (error instanceof PullReviewFetchError) {
				if (error.reason === "timeout") throw new ServerError("harness_failed", "Fetching the private Git copy took too long. Try again.");
				throw new ServerError("harness_failed", "Could not fetch the private Git copy. Check GitHub access and retry.");
			}
			throw error;
		}
	}
}
