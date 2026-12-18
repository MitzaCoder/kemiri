import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { mkdirSync, chmodSync, closeSync, fsyncSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import type { FailedRelease } from "@kemiri/protocol";
import { compareReleaseVersions } from "../../protocol/src/release-versions.ts";

const FAILED_PHASES: readonly string[] = ["self_test", "checking", "probation", "rollback"];

/** Keep only well-formed entries: one damaged record must not lose the others or disable update notices. */
export function validFailedVersions(raw: unknown): Record<string, FailedRelease> {
	const result: Record<string, FailedRelease> = {};
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return result;
	for (const [version, entry] of Object.entries(raw)) {
		const value = entry as Partial<FailedRelease> | null;
		if (compareReleaseVersions(version, version) !== 0 || !value || typeof value.failedAt !== "string" || !FAILED_PHASES.includes(value.phase as string) ||
			typeof value.code !== "string" || typeof value.summary !== "string") continue;
		result[version] = { failedAt: value.failedAt, phase: value.phase!, code: value.code.slice(0, 80), summary: value.summary.slice(0, 500) };
	}
	return result;
}

export function writeJsonAtomicSync(path: string, value: unknown): void {
	const temporary = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.incoming`;
	const fd = openSync(temporary, "wx", 0o600);
	try {
		writeFileSync(fd, JSON.stringify(value, null, 2));
		fsyncSync(fd);
	} catch (error) {
		try { closeSync(fd); } catch { /* Already closed. */ }
		try { unlinkSync(temporary); } catch { /* Already removed. */ }
		throw error;
	}
	closeSync(fd);
	try { chmodSync(temporary, 0o600); renameSync(temporary, path); }
	catch (error) { try { unlinkSync(temporary); } catch { /* Already removed. */ } throw error; }
}

/** The file is only written while no server runs, so the service's in-memory copy cannot overwrite it. */
export function readFailedVersions(file: string): Record<string, FailedRelease> {
	try { return validFailedVersions((JSON.parse(readFileSync(file, "utf8")) as { failedVersions?: unknown }).failedVersions); }
	catch { return {}; }
}

/**
 * Record a failed release in `release-updates.json` from the supervisor, between stopping one server and starting the
 * next. An unreadable file is left alone (the service already fails closed on it) and reported by returning false.
 */
export function recordFailedVersion(file: string, version: string, failure: Omit<FailedRelease, "failedAt">, now = Date.now()): boolean {
	let saved: Record<string, unknown>;
	try {
		saved = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
		if (!saved || typeof saved !== "object" || Array.isArray(saved)) return false;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
		saved = { enabled: null, dismissedVersion: null, nextCheckAt: 0, etag: null, stable: null, pilot: null };
	}
	mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
	const failed = validFailedVersions(saved.failedVersions);
	failed[version] ??= { failedAt: new Date(now).toISOString(), ...failure };
	saved.failedVersions = failed;
	writeJsonAtomicSync(file, saved);
	return true;
}
