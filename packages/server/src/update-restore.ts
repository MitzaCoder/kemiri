import { chmodSync, closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { VETO_MARKER } from "./session-markers.ts";
import { openNodeSqliteReadOnly } from "./sqlite-readonly.ts";
import { fingerprintStoreFile, sameFingerprint } from "./store-fingerprint.ts";
import { backupDigest, type LedgerStore, type UpdateLedger } from "./update-ledger.ts";

export type StoreVerdict = {
	store: LedgerStore;
	/** `unchanged`: no durable data was written since the upgrade. `written`: it was. `unknown`: it could not be told. */
	state: "unchanged" | "written" | "unknown";
	detail: string;
};
export type LedgerAssessment = {
	verdicts: StoreVerdict[];
	/** Stores with proven writes. Unverifiable stores are counted separately and never treated as lossless. */
	writesSinceUpgrade: number;
	unverified: number;
	/** True when every migrated store can be put back without losing any work (also when none were migrated). */
	lossless: boolean;
};

function describe(error: unknown): string { return error instanceof Error ? error.message : String(error); }

/** Compare each migrated store with the fingerprint taken when its upgrade committed. The server must be stopped. */
export function assessLedger(ledger: UpdateLedger | undefined, read: (path: string) => ReturnType<typeof fingerprintStoreFile> = fingerprintStoreFile): LedgerAssessment {
	const verdicts: StoreVerdict[] = [];
	for (const store of ledger?.stores ?? []) {
		if (!existsSync(store.path)) { verdicts.push({ store, state: "unknown", detail: "The store file is missing." }); continue; }
		if (!store.baseline || typeof store.baseline !== "object") { verdicts.push({ store, state: "unknown", detail: "No fingerprint was taken when it was upgraded." }); continue; }
		try {
			const now = read(store.path);
			verdicts.push(sameFingerprint(store.baseline, now)
				? { store, state: "unchanged", detail: "Nothing was written since the upgrade." }
				: { store, state: "written", detail: "Durable session records changed since the upgrade." });
		} catch (error) { verdicts.push({ store, state: "unknown", detail: `Could not read it: ${describe(error)}` }); }
	}
	const writesSinceUpgrade = verdicts.filter(verdict => verdict.state === "written").length;
	const unverified = verdicts.filter(verdict => verdict.state === "unknown").length;
	return { verdicts, writesSinceUpgrade, unverified, lossless: writesSinceUpgrade === 0 && unverified === 0 };
}

function syncPath(path: string): void {
	const fd = openSync(path, "r");
	try { fsyncSync(fd); } finally { closeSync(fd); }
}

function checkBackup(path: string, fromSchema: number | null): void {
	const db = openNodeSqliteReadOnly(path);
	try {
		const check = db.prepare("PRAGMA quick_check").get() as { quick_check?: string } | undefined;
		if (check?.quick_check !== "ok") throw new Error(`${basename(path)} failed its integrity check`);
		const version = (db.prepare("SELECT version FROM durable_schema WHERE singleton = 1").get() as { version?: number } | undefined)?.version;
		if (fromSchema !== null && version !== fromSchema) throw new Error(`${basename(path)} is schema ${version ?? "unknown"}, expected ${fromSchema}`);
	} finally { db.close(); }
}

const SIDE_FILES = ["", "-wal", "-shm", "-journal", ".upgrade-error"];

/**
 * Put the pre-upgrade copies back. Verifies every copy and stages every restored file first, so a bad copy changes nothing.
 * The upgraded files (with their sidecars) are moved to `quarantineDir`, never deleted, and the copies stay where they are.
 */
export function restoreStores(stores: readonly LedgerStore[], dataDir: string, quarantineDir: string): string[] {
	const staged: { store: LedgerStore; restored: string }[] = [];
	try {
		for (const store of stores) {
			checkBackup(store.backup, store.fromSchema);
			const restored = `${store.path}.restoring-${process.pid}`;
			rmSync(restored, { force: true });
			copyFileSync(store.backup, restored);
			staged.push({ store, restored });
			if (!store.backupDigest || backupDigest(restored) !== store.backupDigest) throw new Error("Rollback copy changed since upgrade");
			chmodSync(restored, 0o600);
			syncPath(restored);
			checkBackup(restored, store.fromSchema);
			for (const side of ["-wal", "-shm", "-journal"]) rmSync(restored + side, { force: true });
		}
	} catch (error) {
		for (const entry of staged) rmSync(entry.restored, { force: true });
		throw error;
	}
	const done: string[] = [];
	for (const { store, restored } of staged) {
		mkdirSync(quarantineDir, { recursive: true, mode: 0o700 });
		const target = mkdtempSync(join(quarantineDir, (relative(dataDir, dirname(store.path)).replaceAll("/", "_") || "store") + "-"));
		for (const side of SIDE_FILES) {
			const file = store.path + side;
			if (existsSync(file)) renameSync(file, join(target, basename(file)));
		}
		renameSync(restored, store.path);
		syncPath(dirname(store.path));
		done.push(store.path);
	}
	return done;
}

/** Remove the `.upgrade-error` markers an attempt created, but only files that are exactly Kemiri's marker. */
export function removeAttemptMarkers(ledger: UpdateLedger | undefined): string[] {
	const removed: string[] = [];
	for (const path of ledger?.markers ?? []) {
		const marker = `${path}.upgrade-error`;
		try {
			if (readFileSync(marker, "utf8") === VETO_MARKER) { rmSync(marker); removed.push(marker); }
		} catch { /* Already gone or not ours. */ }
	}
	return removed;
}
