/** Release CI only. Set Bun's macOS library before importing any store module. */
import assert from "node:assert/strict";
import { Database } from "bun:sqlite";
import { join } from "node:path";

const expected = process.env.SQLITE_UPSTREAM_VERSION;
assert(expected && process.env.RUNNER_TEMP);
assert(Database.setCustomSQLite(join(process.env.RUNNER_TEMP, "upstream.dylib")), "Custom SQLite unavailable");
const db = new Database(":memory:");
const query = "SELECT sqlite_version() AS version";
assert.deepEqual(db.query(query).get(), { version: expected });
db.close();
const { DatabaseSync } = await import("node:sqlite");
const node = new DatabaseSync(":memory:");
console.log(`Upstream bun:sqlite ${expected}, node:sqlite ${node.prepare(query).get()?.version}`);
node.close();
