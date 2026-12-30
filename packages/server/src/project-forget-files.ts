/** A service that is switched off still has its file from when it was on. These take a deleted project out of it. */
import { existsSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Artifact } from "@kemiri/protocol";
import { artifactCopyFolder } from "./artifact-copy.ts";
import { ARTIFACTS_DIR, ARTIFACTS_INDEX_FILE } from "./artifacts.ts";
import { readJsonFile, writeJsonFile } from "./fs-json.ts";
import { LEGACY_REQUEST_LOG_FILE, REQUEST_LOG_FILE, RequestLogStore } from "./request-log-store.ts";

type Row = { projectId?: string };
const without = (rows: unknown, projectId: string) => Array.isArray(rows) ? (rows as Row[]).filter(row => row.projectId !== projectId) : rows;

async function change(path: string, projectId: string, edit: (value: Record<string, any>) => void) {
	const value = await readJsonFile(path) as Record<string, any> | undefined;
	if (!value || !JSON.stringify(value).includes(projectId)) return;
	edit(value);
	await writeJsonFile(path, value, 0o600);
}

export const forgetInAdminFile = (dataDir: string, projectId: string) => change(join(dataDir, "admin", "requests.json"), projectId, value => {
	for (const key of ["requests", "projects"]) if (value[key] !== undefined) value[key] = without(value[key], projectId);
});

export const forgetInBrowserSettings = (dataDir: string, projectId: string) => change(join(dataDir, "browser", "settings.json"), projectId, value => { delete value.projects?.[projectId]; });

export const forgetInUsagePauses = (dataDir: string, projectId: string) => change(join(dataDir, "usage-drain-investigation.json"), projectId, value => {
	for (const incident of value.incidents ?? []) {
		incident.spenders = without(incident.spenders, projectId);
		if (incident.stopTargets) incident.stopTargets = without(incident.stopTargets, projectId);
		for (const key of ["question", "investigator"]) if (incident[key]?.projectId === projectId) delete incident[key];
	}
});

/** The request log while recording is off, or while its file could not be opened at start. */
export async function forgetInRequestLog(dataDir: string, projectId: string) {
	const file = join(dataDir, REQUEST_LOG_FILE);
	if (!existsSync(file)) return;
	const store = RequestLogStore.open(file);
	try { await store.forgetProject(projectId); } finally { store.close(); }
}

/** An early release's log, whose rows were copied into today's long ago, cannot be edited: it goes whole. */
export async function removeLegacyRequestLog(dataDir: string) {
	if (existsSync(join(dataDir, REQUEST_LOG_FILE))) for (const end of ["", "-wal", "-shm"]) await rm(join(dataDir, LEGACY_REQUEST_LOG_FILE + end), { force: true });
}

/** Copies that agents opened for reading, under the system's temporary folder. The project's artifact index names them. */
export async function forgetArtifactCopies(dataDir: string, projectId: string, projectFiles: string) {
	const index = await readJsonFile(join(projectFiles, ARTIFACTS_DIR, ARTIFACTS_INDEX_FILE)).catch(() => undefined) as { artifacts?: Artifact[] } | undefined;
	const copies = new Set((await readdir(tmpdir()).catch(() => [])).filter(name => name.startsWith("kemiri-artifact-read-")));
	if (!copies.size) return;
	for (const artifact of index?.artifacts ?? []) for (const { version } of artifact.versions ?? [artifact]) {
		const name = artifactCopyFolder(dataDir, projectId, artifact.id, version);
		if (copies.has(name)) await rm(join(tmpdir(), name), { recursive: true, force: true });
	}
}
