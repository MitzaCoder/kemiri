import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RequestLogStore } from "../src/request-log-store.ts";
import { copyLog } from "../src/scrub-backend.ts";

test("a live request log is replaced by its compact copy only when nothing was written since", async () => {
	const directory = await mkdtemp(join(tmpdir(), "aiki-test-"));
	const file = join(directory, "requests.sqlite"), copy = `${file}.scrubbed`;
	const log = RequestLogStore.open(file);
	try {
		const write = (project: string) => log.finishBackfill(project, [], 1, null);
		write("first");
		let stamp = log.writeStamp();
		copyLog(file, copy);
		write("written-during-the-copy");
		expect(log.replaceFile(copy, stamp)).toBe(false);
		stamp = log.writeStamp();
		copyLog(file, copy);
		expect(log.replaceFile(copy, stamp)).toBe(true);
		write("after");
		for (const project of ["first", "written-during-the-copy", "after"]) expect(log.backfill(project)).toBeDefined();
	} finally { log.close(); }
	expect((await readFile(file)).includes("written-during-the-copy")).toBe(true);
	await rm(directory, { recursive: true, force: true });
});
