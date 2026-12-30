import { randomUUID } from "node:crypto";
import { rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { offlineCommand, type PagePicture, renderArtifactPage } from "./artifact-page-renderer.ts";

const MAX_HTML_BYTES = 32 * 1024 * 1024;
const MAX_PENDING = 40;
/** A page that stayed blank is not drawn again on every view, and neither is one whose browser failed. */
const BLANK_RETRY_MS = 24 * 60 * 60 * 1000;
const FAILURE_RETRY_MS = 10 * 60 * 1000;
/** For lists: enough for the largest list card on a phone. */
const SMALL_WIDTH = 480;
const FILES = { small: ".kemiri-page-v2-small.webp", large: ".kemiri-page-v2.webp" };
const BLANK_FILE = ".kemiri-page-v2.blank";
/** Pictures made before the page's own frame was awaited. Many are white. */
const OLD_FILE = ".kemiri-preview-v1.webp";

export type PagePictureSize = keyof typeof FILES;
type Renderer = { render(html: string, scripts: boolean): Promise<PagePicture>; scriptsAllowed(): Promise<boolean> };

const chromium: Renderer = { render: renderArtifactPage, scriptsAllowed: async () => await offlineCommand() !== undefined };

export async function removePagePictures(source: string): Promise<void> {
	for (const name of [...Object.values(FILES), BLANK_FILE, OLD_FILE]) {
		const path = join(dirname(source), name);
		if (path !== source) await rm(path, { force: true });
	}
}

/** Deduplicated, single-lane backfill of requested versions. The WebPs live next to the bytes they were made from. */
export class ArtifactThumbnails {
	readonly #renderer: Renderer;
	readonly #now: () => number;
	readonly #pending = new Map<string, Promise<boolean>>();
	readonly #failed = new Map<string, number>();
	#tail: Promise<unknown> = Promise.resolve();

	constructor(renderer: Renderer = chromium, now = Date.now) { this.#renderer = renderer; this.#now = now; }

	async find(source: string, allowRender: boolean, size: PagePictureSize = "small"): Promise<string | undefined> {
		const preview = join(dirname(source), FILES[size]);
		if (await Bun.file(preview).exists()) return preview;
		if (!allowRender || await this.#recentlyUseless(source)) return undefined;
		let job = this.#pending.get(source);
		if (!job) {
			if (this.#pending.size >= MAX_PENDING) return undefined;
			job = this.#tail.then(() => this.#make(source)).finally(() => this.#pending.delete(source));
			this.#pending.set(source, job);
			this.#tail = job;
		}
		return await job ? preview : undefined;
	}

	/** Whether a request for the picture would now answer "none", so an app need not ask. Never draws. */
	async unavailable(source: string, bytes: number): Promise<boolean> {
		return bytes > MAX_HTML_BYTES || (!await Bun.file(join(dirname(source), FILES.large)).exists() && await this.#recentlyUseless(source));
	}

	async #recentlyUseless(source: string): Promise<boolean> {
		if ((this.#failed.get(source) ?? 0) > this.#now()) return true;
		const blank = await stat(join(dirname(source), BLANK_FILE)).catch(() => undefined);
		return blank !== undefined && this.#now() - blank.mtimeMs < BLANK_RETRY_MS;
	}

	async #make(source: string): Promise<boolean> {
		const dir = dirname(source);
		const partial = join(dir, `${FILES.large}.${randomUUID()}.part`);
		const put = async (name: string, bytes: Uint8Array) => {
			await Bun.write(partial, bytes, { createPath: false, mode: 0o600 });
			await rename(partial, join(dir, name));
		};
		try {
			if ((await Promise.all(Object.values(FILES).map(name => Bun.file(join(dir, name)).exists()))).every(Boolean)) return true;
			const file = Bun.file(source);
			if (!(await file.exists()) || file.size > MAX_HTML_BYTES) return false;
			// Read only a bounded immutable version, never use its location as a browser origin.
			const large = await this.#draw(await file.slice(0, MAX_HTML_BYTES).text());
			if (large) {
				await put(FILES.small, await new Bun.Image(large).resize(SMALL_WIDTH).webp({ quality: 78 }).bytes());
				await put(FILES.large, large);
				await rm(join(dir, BLANK_FILE), { force: true });
			} else await put(BLANK_FILE, new Uint8Array());
			await rm(join(dir, OLD_FILE), { force: true });
			return large !== undefined;
		} catch {
			// Missing browser, timed out, or the artifact was pruned/deleted.
			if (this.#failed.size >= 500) this.#failed.clear();
			this.#failed.set(source, this.#now() + FAILURE_RETRY_MS);
			return false;
		} finally {
			await rm(partial, { force: true }).catch(() => {});
		}
	}

	/** Undefined when the page is blank twice. Throws when that is not certain, because a drawing failed. */
	async #draw(html: string): Promise<Uint8Array | undefined> {
		const scripted = /<script|\son[a-z]+\s*=/i.test(html) && await this.#renderer.scriptsAllowed();
		let failure: unknown;
		// A script can also hang the page or clear it. Its second chance is what the page shows without scripts.
		for (const scripts of [scripted, false]) {
			try {
				const { bytes, blank } = await this.#renderer.render(html, scripts);
				if (!blank) return bytes;
			} catch (error) { failure = error; }
		}
		if (failure) throw failure;
		return undefined;
	}
}
