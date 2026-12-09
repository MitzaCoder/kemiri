import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { applySqliteMigrations, SQLITE_MIGRATIONS } from "@earendil-works/pi-durable/storage/sqlite";
import { openNodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";
import { ensureSessionSchema, openSessionStorage } from "../src/session-schema.ts";
import { openStorageReadOnly } from "../src/request-backfill.ts";
import { createSetup } from "./support.ts";

async function legacy(path: string, kind = "example"): Promise<void> {
	const adapter = await openNodeSqliteDatabase(path);
	await applySqliteMigrations(adapter, SQLITE_MIGRATIONS.slice(0, 2));
	await adapter.close();
	const db = new DatabaseSync(path);
	try {
		db.prepare("INSERT INTO tasks VALUES (1, 1, ?, 'terminal', 0, 0, '{}')").run(JSON.stringify(kind));
	} finally { db.close(); }
}

function snapshot(path: string) {
	const db = new DatabaseSync(path, { readOnly: true });
	try {
		return { version: db.prepare("SELECT version FROM durable_schema").get()?.version, kind: db.prepare("SELECT kind FROM tasks").get()?.kind };
	} finally { db.close(); }
}

async function copies(path: string): Promise<string[]> {
	return (await readdir(dirname(path))).filter(name => name.includes(".schema-2-") && name.endsWith(".backup")).map(name => join(dirname(path), name));
}

async function fixture(run: (path: string) => Promise<void>) {
	const root = await mkdtemp(join(tmpdir(), "session-schema-"));
	try { await run(join(root, "session.sqlite")); } finally { await rm(root, { recursive: true, force: true }); }
}

test("schema 2 is backed up before migration, including committed WAL data; reopening does not copy again", () => fixture(async path => {
	await legacy(path);
	const writer = new DatabaseSync(path);
	writer.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; UPDATE tasks SET kind='\"new committed value\"'");
	try {
		await ensureSessionSchema(path);
		const backups = await copies(path);
		expect(backups).toHaveLength(1);
		expect(snapshot(backups[0]!)).toEqual({ version: 2, kind: '"new committed value"' });
		expect(snapshot(path)).toEqual({ version: 3, kind: "new committed value" });
		const storage = await openSessionStorage(path);
		await storage.close(BACKGROUND_CONTEXT);
		expect(await copies(path)).toEqual(backups);
	} finally { writer.close(); }
}));

test("insufficient free space leaves schema 2 unchanged with no partial backup", () => fixture(async path => {
	await legacy(path);
	await expect(ensureSessionSchema(path, () => 0)).rejects.toThrow("not enough free disk space");
	expect(snapshot(path)).toEqual({ version: 2, kind: '"example"' });
	expect(await copies(path)).toEqual([]);
}));

for (const kind of ["bad\u0000kind", "bad\ud800kind"]) test(`invalid indexed string ${JSON.stringify(kind)} is reported and preserved in schema 2`, () => fixture(async path => {
	await legacy(path, kind);
	await expect(ensureSessionSchema(path)).rejects.toThrow("tasks.kind: 1 row(s), e.g. IDs 1");
	expect(snapshot(path)).toEqual({ version: 2, kind: JSON.stringify(kind) });
	expect(snapshot((await copies(path))[0]!)).toEqual(snapshot(path));
}));

test("startup converts closed and archived project stores without opening their Harnesses", async () => {
	const setup = await createSetup({ terminals: false });
	const other = join(setup.root, "other");
	await import("node:fs/promises").then(fs => fs.mkdir(other));
	const closed = await setup.server.manager.store.add(setup.projectDir);
	const archived = await setup.server.manager.store.add(other);
	await setup.server.manager.store.update(archived.id, { archived: true });
	const paths = [closed, archived].map(project => setup.server.manager.store.sessionPath(project.id));
	for (const path of paths) await legacy(path);
	const server = await setup.restart();
	for (let attempt = 0; attempt < 150 && paths.some(path => snapshot(path).version !== 3); attempt++) await Bun.sleep(20);
	for (const path of paths) {
		expect(snapshot(path).version).toBe(3);
		expect(snapshot((await copies(path))[0]!).version).toBe(2);
	}
	expect((await server.manager.list()).filter(project => project.state === "open")).toHaveLength(0);
});

test("read-only access to a schema 2 store first takes a rollback copy and converts it", () => fixture(async path => {
	await legacy(path);
	const storage = await openStorageReadOnly(path);
	try { expect(await storage.scanConversations({ order: "ascending" }, 1, undefined, BACKGROUND_CONTEXT)).toMatchObject({ items: [] }); }
	finally { await storage.close(BACKGROUND_CONTEXT); }
	expect(snapshot(path).version).toBe(3);
	expect(snapshot((await copies(path))[0]!).version).toBe(2);
}));
