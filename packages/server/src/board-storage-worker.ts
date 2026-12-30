import { configureServerSettings } from "./server-settings.ts";
import { parentPort, workerData } from "node:worker_threads";
import type { Artifact, ArtifactTaskFacts, ArtifactsTrailResponse, ProjectAttention, ProjectActivity } from "@kemiri/protocol";
import { maintainBoardStorage, type BoardMaintenance } from "./board-checkpoint.ts";
import { readArtifactBoardFacts, readArtifactTrail, readRequestPartIds } from "./artifact-board-facts.ts";
import { readStoredAttention } from "./sidebar-attention-migration.ts";

import { LowDiskSpaceError } from "./errors.ts";
import { openSessionStorage, setSessionUpgradeObserver } from "./session-schema.ts";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";

export type BoardStorageRequest = { path: string } & (
	| { type: "maintenance"; overview?: boolean }
	| { type: "attention"; now: number; activity?: ProjectActivity }
	| { type: "request-parts"; taskId: string }
	| { type: "artifact-tasks"; projectId: string; taskIds: readonly string[]; now: number }
	| { type: "artifact-trail"; projectId: string; artifact: Artifact; now: number }
	/** The erase and rewrite of a closed store with a deleted coordinator's data (`store-scrubs.ts`). */
	| { type: "scrub" }
	| { type: "scrub-closed-log" }
	| { type: "copy-log"; copy: string }
	| { type: "project-inventory" }
);

export type BoardStorageResults = {
	maintenance: BoardMaintenance;
	attention: ProjectAttention;
	"request-parts": string[];
	"artifact-tasks": ArtifactTaskFacts[];
	"artifact-trail": Omit<ArtifactsTrailResponse, "id" | "type" | "artifact">;
	scrub: undefined;
	"scrub-closed-log": undefined;
	"copy-log": undefined;
	"project-inventory": import("./project-inventory.ts").ProjectInventory;
};

async function dispatch(request: BoardStorageRequest): Promise<BoardStorageResults[BoardStorageRequest["type"]]> {
	switch (request.type) {
		case "maintenance": {
			const maintained = await maintainBoardStorage(request.path);
			if (request.overview) {
				const storage = await openSessionStorage(request.path);
				try { await (await import("./overview-records.ts")).backfillOverviewRecords(storage); } finally { await storage.close(BACKGROUND_CONTEXT); }
			}
			return maintained;
		}
		case "attention": return readStoredAttention(request.path, request.now, request.activity);
		case "request-parts": return readRequestPartIds(request.path, request.taskId);
		case "artifact-tasks": return readArtifactBoardFacts(request.path, request.projectId, request.taskIds, request.now);
		case "artifact-trail": return readArtifactTrail(request.path, request.projectId, request.artifact, request.now);
		case "scrub": return void (await import("./coordinator-scrub.ts")).scrubSessionFile(request.path);
		case "scrub-closed-log": return void (await import("./scrub-backend.ts")).compactClosedLog(request.path);
		case "project-inventory": return (await import("./project-inventory.ts")).readProjectInventory(request.path);
		case "copy-log": return void (await import("./scrub-backend.ts")).copyLog(request.path, request.copy);
	}
}

if (parentPort) {
	try {
		const { request, stateNamespace, sqliteTmpDir } = workerData as { request: BoardStorageRequest; stateNamespace?: string; sqliteTmpDir?: string };
		// Transfer only the on-disk namespace and the temporary volume to check before compaction.
		configureServerSettings({ KEMIRI_STATE_NAMESPACE: stateNamespace, SQLITE_TMPDIR: sqliteTmpDir });
		// The server's update ledger lives in the main thread; tell it what this thread upgraded or failed to open.
		if (workerData.observe) setSessionUpgradeObserver(upgrade => {
			// Do not commit the migration until its ledger entry is durable on the main thread.
			const ack = new Int32Array(new SharedArrayBuffer(4));
			parentPort!.postMessage({ upgrade, ack });
			Atomics.wait(ack, 0, 0, 30_000);
			if (Atomics.load(ack, 0) !== 1) throw new Error("Could not record the session upgrade");
		});
		parentPort.postMessage({ result: await dispatch(request) });
	} catch (error) {
		parentPort.postMessage({ error: error instanceof Error ? error.message : String(error),
			...(error instanceof LowDiskSpaceError ? { shortage: error.shortage } : {}) });
	}
}
