import { applyImmutable, type Op } from "@earendil-works/chord/delta";
import { openNodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";
import { lstat, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { WorkerRecord, WorkersState } from "./workers.ts";

/** Older releases pruned done workers even with a retained workspace. Recover only the last durable record of
 * each missing name from the surviving worker document revision chain. Missing history is not a release proof.
 * This uses the same base/delta format as board checkpointing, but opens the database strictly read-only. */
export async function readForgottenWorkspaceRecords(sessionPath: string, kind: string, owner: number,
 paths: ReadonlyMap<string, string>, signal: AbortSignal): Promise<WorkerRecord[]> {
 if (!paths.size) return [];
 const database = await openNodeSqliteDatabase(sessionPath, { mode: "read-only" });
 try {
  const records = await database.transaction(async tx => {
   const document = await tx.get<{ id: number }>("SELECT id FROM documents WHERE kind = ? AND scope_kind = 'conversation' AND owner_id = ? AND retired_at IS NULL", JSON.stringify(kind), owner);
   if (!document) return [];
   let state: WorkersState | undefined;
   let seq = -1, version = -1;
   const last = new Map<string, WorkerRecord>();
   for (;;) {
    signal.throwIfAborted();
    const rows = await tx.all<{ seq: number; version: number; kind: string; content: string }>("SELECT seq, version, kind, content FROM document_revisions WHERE document_id = ? AND seq > ? ORDER BY seq LIMIT 64", document.id, seq);
    for (const row of rows) {
     if (row.kind === "base") { state = JSON.parse(row.content); version = row.version; }
     else if (row.kind === "delta" && state && version === row.version) state = applyImmutable(state, JSON.parse(row.content) as Op[]);
     else throw new Error("Invalid worker revision chain");
     if (!state?.workers) throw new Error("Missing worker history");
     for (const id of paths.keys()) if (state.workers[id]) last.set(id, state.workers[id]);
     seq = row.seq;
    }
    if (rows.length < 64) break;
    await Bun.sleep(0); // Let other requests run while reading a large history.
   }
   return [...last.values()].filter(record => !state?.workers[record.id] && record.status === "done" && record.isolation === "workspace" && record.workspacePath === paths.get(record.id));
  });
  const verified: WorkerRecord[] = [];
  for (const record of records) {
   signal.throwIfAborted();
   // A newly created directory with a reused name is not the historical worker's workspace.
   const path = record.workspacePath!;
   const marker = await lstat(join(path, ".jj")).catch(() => undefined);
   if (marker?.isDirectory() && marker.birthtimeMs > 0 && Math.floor(marker.birthtimeMs) <= Date.parse(record.updatedAt) && await realpath(path).catch(() => undefined) === path) verified.push(record);
  }
  return verified;
 } finally { await database.close(); }
}
