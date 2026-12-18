import { createHash } from "node:crypto";
import type { SqliteExecutor } from "@earendil-works/pi-durable/storage/sqlite";
import { openNodeSqliteReadOnly } from "./sqlite-readonly.ts";

/** Hash complete durable records, not lengths or counts. In particular board edits live in document revisions. */
export type StoreFingerprint = Record<string, string | number | null>;
const tables = ["entries", "submissions", "tasks", "conversations", "documents", "document_revisions"];

/** Use the same ordered queries inside the upgrade transaction and on the stopped store. Stream in bounded batches. */
function* digest(): Generator<string, StoreFingerprint, Record<string, unknown>[]> {
	const result: StoreFingerprint = {};
	for (const table of tables) {
		const hash = createHash("sha256");
		let cursor = "";
		for (;;) {
			const rows = yield `SELECT rowid AS position, * FROM ${table} ${cursor} ORDER BY rowid LIMIT 128`;
			for (const { position, ...row } of rows) hash.update(JSON.stringify(row));
			if (rows.length < 128) break;
			cursor = `WHERE rowid > ${Number(rows.at(-1)!.position)}`;
		}
		result[table] = hash.digest("hex");
	}
	return result;
}

export async function fingerprintUpgrade(tx: SqliteExecutor): Promise<StoreFingerprint> {
	const reader = digest();
	let step = reader.next();
	while (!step.done) step = reader.next(await tx.all(step.value));
	return step.value;
}

export function fingerprintStoreFile(path: string): StoreFingerprint {
	const db = openNodeSqliteReadOnly(path);
	try {
		db.exec("BEGIN");
		const reader = digest();
		let step = reader.next();
		while (!step.done) step = reader.next(db.prepare(step.value).all());
		return step.value;
	} finally { db.close(); }
}

export function sameFingerprint(a: StoreFingerprint, b: StoreFingerprint): boolean {
	return Object.keys(a).length === Object.keys(b).length && Object.keys(b).every(key => a[key] === b[key]);
}
