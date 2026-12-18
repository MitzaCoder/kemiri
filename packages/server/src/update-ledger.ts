import { createHash } from "node:crypto";
import { closeSync, openSync, readSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { SessionUpgradeEvent } from "./session-schema.ts";
import type { StoreFingerprint } from "./store-fingerprint.ts";
import { writeJsonAtomicSync } from "./update-failures.ts";

export const LEDGER_FILE = "self-update-ledger.json";

export type LedgerStore = {
	path: string;
	backup: string;
	backupDigest?: string;
	/** Schema version before the upgrade; null for a store that had no version table. */
	fromSchema: number | null;
	/** Fingerprint of the user data right after the upgrade; null when it could not be read. */
	baseline: StoreFingerprint | null;
	migratedAt: string;
};
/**
 * What a release being checked changed in the stores, written by that server for the supervisor that may have to undo it.
 * Lives next to the recovery journal and goes away when the release is kept or the return has finished.
 */
export type UpdateLedger = {
	schemaVersion: 1;
	attempt: string;
	toVersion: string;
	stores: LedgerStore[];
	/** `.upgrade-error` markers this attempt created. They are removed on a return; a kept release keeps them. */
	markers: string[];
	/** Stores whose open failed, with or without a marker. */
	failedOpens: string[];
};

/** A different but equally valid SQLite database must never stand in for the original rollback copy. */
export function backupDigest(path: string): string {
	const hash = createHash("sha256");
	const buffer = Buffer.alloc(128 * 1024);
	const file = openSync(path, "r");
	try {
		for (;;) {
			const size = readSync(file, buffer, 0, buffer.length, null);
			if (!size) return hash.digest("hex");
			hash.update(buffer.subarray(0, size));
		}
	} finally { closeSync(file); }
}

export function readLedger(root: string): UpdateLedger | undefined {
	try {
		const raw = JSON.parse(readFileSync(join(root, LEDGER_FILE), "utf8")) as UpdateLedger;
		if (raw.schemaVersion === 1 && typeof raw.attempt === "string" && Array.isArray(raw.stores) && Array.isArray(raw.markers) && Array.isArray(raw.failedOpens) &&
			raw.markers.every(path => typeof path === "string") && raw.stores.every(store => typeof store?.path === "string" && typeof store.backup === "string" &&
				store.backup.startsWith(store.path + ".") && store.backup.endsWith(".backup") && typeof store.backupDigest === "string")) return raw;
	} catch { /* No ledger, or one a crash left unreadable: the supervisor then treats stores as unverified. */ }
	return undefined;
}
export function ledgerFilePresent(root: string): boolean { return existsSync(join(root, LEDGER_FILE)); }
export function removeLedger(root: string): void { rmSync(join(root, LEDGER_FILE), { force: true }); }

/** Records upgrade events synchronously, so a ledger on disk is never behind the store changes that happened. */
export class LedgerWriter {
	readonly #root: string;
	#ledger: UpdateLedger;
	constructor(root: string, attempt: string, toVersion: string) {
		this.#root = root;
		const existing = readLedger(root);
		if (ledgerFilePresent(root) && (!existing || existing.attempt !== attempt || existing.toVersion !== toVersion)) throw new Error("Unverified session upgrade ledger");
		this.#ledger = existing ?? { schemaVersion: 1, attempt, toVersion, stores: [], markers: [], failedOpens: [] };
	}
	record(event: SessionUpgradeEvent): void {
		if (event.kind === "migrated") {
			this.#ledger.stores = this.#ledger.stores.filter(store => store.path !== event.path);
			this.#ledger.stores.push({ path: event.path, backup: event.backup, backupDigest: backupDigest(event.backup), fromSchema: event.fromSchema, baseline: event.baseline, migratedAt: new Date().toISOString() });
		} else {
			if (!this.#ledger.failedOpens.includes(event.path)) this.#ledger.failedOpens.push(event.path);
			if (event.marker && !this.#ledger.markers.includes(event.path)) this.#ledger.markers.push(event.path);
		}
		writeJsonAtomicSync(join(this.#root, LEDGER_FILE), this.#ledger);
	}
}
